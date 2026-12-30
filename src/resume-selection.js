import {atomicJson,readJson} from './atomic-json.js';
import {lstatSync,unlinkSync,writeFileSync} from 'node:fs';
import {SITES} from './sites.js';
import {automaticEntrySite} from './entry-support.js';
import {DAILY_TASKS,dailyTaskEnabled} from './automation-policy.js';

const policy='pc-resume-2026-12-23-v1';
const knownKeys=new Set([
 ...SITES.flatMap(({id})=>[id+':catalog',id+':login',...(automaticEntrySite(id)?[id+':entry']:[])]),
 ...DAILY_TASKS.map(task=>task.key),'doctorville:survey','keymedi:lounge',
]);
const notices=new Map([
 ['doctorville','닥터빌은 회사가 승인하지 않은 자동화 수단의 접근과 이용을 금지합니다. (2026.12.23 시행)'],
 ['keymedi','키메디는 사전 승인 없는 프로그램 이용과 부당한 포인트 적립을 제한하는 약관을 공지했습니다. (2027.01.05 시행)'],
]);

// A resume decision can narrow configured behavior. It cannot turn a feature on.
export function resumeChoices({store,options,survey},catalog,vault){
 const features=store.features(),daily=options.snapshot().dailyKeys,entries=store.entrySites();
 const selected=catalog.selected(),settings=survey.settings(),choices=[];
 for(const {id,name} of SITES){
  const add=(kind,label)=>choices.push({key:id+':'+kind,site:id,name,label,warning:notices.has(id)});
  if(features.entry&&automaticEntrySite(id)&&entries.includes(id))add('entry','강의 자동 입장');
  if(selected.includes(id))add('catalog','오늘 한 번에 실행 시 강의 조회');
  if(vault.enabled(id))add('login','저장 계정 자동 로그인');
  for(const task of DAILY_TASKS){
   if(task.site!==id||!daily.includes(task.key))continue;
   if(dailyTaskEnabled(task,features))add(task.kind,task.key==='doctorville:quiz'?'퀴즈 정답 확인 · 직접 제출':task.label);
  }
  if(id==='doctorville'&&(settings.mode!=='off'||settings.reminder))add('survey','설문 확인·알림');
  if(id==='keymedi'&&features.lounge)add('lounge','자정 포인트');
 }
 return choices;
}

function selection(keys,choices){
 if(!Array.isArray(keys)||!keys.length||keys.length>choices.length||new Set(keys).size!==keys.length)return null;
 const rows=choices.filter(row=>keys.includes(row.key));
 return rows.length===keys.length?rows:null;
}
function warningFor(rows){
 const warnings=[...new Set(rows.map(row=>notices.get(row.site)).filter(Boolean))];
 if(!warnings.length)return '';
 return [...warnings,'약관 위반 시 이용 제한, 참여 이력 무효, 포인트 회수, 손해배상 등의 불이익이 생길 수 있습니다.',
  '앱에서 확인해도 사이트의 허가가 생기지 않습니다. 허용 범위를 직접 확인하고 본인의 판단과 책임으로 이용해 주세요.',
  '선택한 작업 · '+rows.filter(row=>row.warning).map(row=>row.name+' '+row.label).join(', ')].join('\n\n');
}

// A locked JSON destination can still leave its directory writable. Never
// follow or remove an unexpected object at the edition's stop marker path.
function stopMarker(path){
 try{
  const info=lstatSync(path,{throwIfNoEntry:false});
  return !info?'absent':info.isFile()&&info.size===0?'paused':'unavailable';
 }catch{return 'unavailable';}
}

export class ResumeSelection {
 #marker;
 #keys=new Set();
 #pending=false;
 #epoch;
 constructor(file,ledger,choices){
  this.file=file;this.ledger=ledger;this.choices=choices;this.#marker=file+'.paused';
  // A restart needs both records to agree. Invalidate the selection independently
  // of the ledger, including stops issued by the tray and background workers.
  ledger.onPause(epoch=>{
   this.#keys.clear();this.#epoch=undefined;
   try{atomicJson(this.file,{policy,epoch,keys:[],warned:false},8192);}
   catch(error){
    try{writeFileSync(this.#marker,'',{flag:'wx',mode:0o600,flush:true});}catch{}
    // The marker is additional protection. Older versions only read the two
    // JSON files, so keep reporting failure to invalidate the selection.
    throw error;
   }
  });
  const {paused,epoch}=ledger.snapshot();
  if(paused)return;
  if(stopMarker(this.#marker)!=='absent'){
   try{ledger.setPaused(true);}
   catch(error){if(!ledger.pauseSaveError||!ledger.snapshot().paused)throw error;}
   return;
  }
  // Legacy unpaused state and a stale/missing decision must not run old jobs.
  try{
   const row=readJson(file,null,r=>r?.policy===policy&&r.epoch===epoch,8192);
   const keys=row?.keys;
   if(Array.isArray(keys)&&keys.length<=knownKeys.size&&new Set(keys).size===keys.length&&
      keys.every(key=>knownKeys.has(key))&&row.warned===keys.some(key=>notices.has(key.split(':')[0]))){
    if(this.#retainEnabled(new Set(keys),epoch))return;
   }
  }catch{}
  ledger.setPaused(true);
 }
 #retainEnabled(keys,epoch){
  const rows=this.choices().filter(row=>keys.has(row.key));
  if(!rows.length)return false;
  // Retire disabled grants on disk too. Re-enabling a setting cannot renew consent.
  if(rows.length<keys.size){
   atomicJson(this.file,{policy,epoch,keys:rows.map(row=>row.key),warned:rows.some(row=>notices.has(row.site))},8192);
  }
  this.#keys=new Set(rows.map(row=>row.key));this.#epoch=epoch;
  return true;
 }
 reconcile(stop=()=>this.ledger.setPaused(true)){
  // A stop can be effective only in memory. Retry both durable records even
  // when the active epoch was already cleared by the first failed write.
  if(this.ledger.storageUnavailable)return stop();
  if(this.ledger.activeEpoch!==this.#epoch)return;
  try{
   if(this.#retainEnabled(this.#keys,this.#epoch))return;
  }catch{
   // A failed write must not leave the old scope usable, even after restart.
   const result=stop();
   return result?.ok===false?result:{ok:false,reason:'selection_storage_error'};
  }
  return stop();
 }
 allows(key){return this.ledger.activeEpoch===this.#epoch&&this.#keys.has(key);}
 snapshot(){
  const {paused,epoch}=this.ledger.snapshot();
  return {epoch,choices:this.choices(),active:paused||epoch!==this.#epoch?[]:[...this.#keys],pauseSaveError:this.ledger.pauseSaveError};
 }
 async resume(keys,epoch,current,confirm){
  const valid=()=>{
   const state=this.ledger.snapshot();
   return state.paused&&state.epoch===epoch&&current();
  };
  if(this.#pending||!valid())return {ok:false,reason:'scope_changed'};
  const rows=selection(keys,this.choices());
  if(!rows)return {ok:false,reason:'invalid_setting'};
  const selected=rows.map(row=>row.key),warning=warningFor(rows);
  this.#pending=true;
  try{
   if(warning&&(await confirm(warning))!==true)return {ok:false,reason:'cancelled'};
   if(!valid()||!selection(selected,this.choices()))return {ok:false,reason:'scope_changed'};
   const marker=stopMarker(this.#marker);
   if(marker==='unavailable')return {ok:false,reason:'stop_marker_error'};
   // Commit scope first. A failed or interrupted second write leaves the ledger paused.
   atomicJson(this.file,{policy,epoch:epoch+1,keys:selected,warned:!!warning},8192);
   if(marker==='paused'){
    try{unlinkSync(this.#marker);}catch{return {ok:false,reason:'stop_marker_error'};}
   }
   this.ledger.setPaused(false);
   this.#keys=new Set(selected);this.#epoch=epoch+1;
   return {ok:true};
  }finally{this.#pending=false;}
 }
}
