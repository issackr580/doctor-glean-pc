import {existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {atomicJson,readJson} from './atomic-json.js';

// This revision belongs to the risk notice, not to a particular app release.
// Never infer consent from a legacy feature bit, an old alarm or a receipt.
const valid=s=>s?.revision===1&&typeof s.enabled==='boolean'&&s.consented===s.enabled&&
 typeof s.noticePending==='boolean'&&!(s.enabled&&s.noticePending)&&Object.keys(s).length===4;
const validMode=value=>value==='sequential'||value==='pairs';
const validRun=r=>validMode(r?.pacing)&&Number.isSafeInteger(r.startedAt)&&r.startedAt>0&&
 Number.isInteger(r.pairWaits)&&r.pairWaits>=0&&r.pairWaits<=(r.pacing==='pairs'?3:0)&&
 Number.isSafeInteger(r.pairWaitMs)&&r.pairWaitMs>=0&&Object.keys(r).length===4;
const validPacing=s=>validMode(s?.mode)&&Array.isArray(s.runs)&&s.runs.length<=8&&s.runs.every(validRun)&&Object.keys(s).length===2;
export class LoungeSettings{
 constructor(file){
  const dir=dirname(file);
  this.path=join(dir,'lounge-settings-v1.json');
  // preview.63 validates the exact keys of the consent and mission files.
  // Timing preferences never grant consent and never replace a receipt.
  this.pacingPath=join(dir,'lounge-pacing-v1.json');
  this.timing={mode:'sequential',runs:[]};
  this.failed=false;
  this.state={revision:1,enabled:false,consented:false,noticePending:false};
  try{
   this.timing=readJson(this.pacingPath,this.timing,validPacing,2048);
   const previous=readJson(this.path,null,valid,512);
   if(previous)this.state=previous;
   else this.write({...this.state,noticePending:existsSync(file)||['pc-terms','pc-options','credentials','state','catalog'].some(name=>existsSync(join(dir,name+'-v1.json')))});
  }catch{this.failed=true;}
 }
 write(next){
  if(this.failed||!valid(next))throw Error('storage_error');
  try{atomicJson(this.path,next,512);this.state=next;}
  catch{this.failed=true;throw Error('storage_error');}
 }
 get enabled(){return !this.failed&&this.state.enabled&&this.state.consented;}
 // A failed opt-out leaves the previous consent on disk. A fresh or unreadable
 // file has no known consent and still disables only this feature.
 get disableFailed(){return this.failed&&this.state.enabled;}
 get pacing(){return this.timing.mode;}
 setPacing(mode){
  if(!validMode(mode))throw Error('invalid_setting');
  if(this.failed)throw Error('storage_error');
  const next={...this.timing,mode};
  atomicJson(this.pacingPath,next,2048);
  this.timing=next;
 }
 recordTiming({startedAt,pacing,pairWaits,pairWaitMs}){
  const run={startedAt,pacing,pairWaits,pairWaitMs};
  if(this.failed||!validRun(run))return;
  const next={mode:this.pacing,runs:[run,...this.timing.runs].slice(0,8)};
  try{atomicJson(this.pacingPath,next,2048);this.timing=next;}
  catch{this.timingUnavailable=true;}
 }
 timingFor(row){return this.timing.runs.find(run=>run.startedAt===row.startedAt);}
 snapshot(){return {enabled:this.enabled,consented:this.enabled,noticePending:this.state.noticePending,storageUnavailable:this.failed,pacing:this.pacing,...(this.disableFailed?{disableFailed:true}:{})};}
 dismissNotice(){if(this.state.noticePending)this.write({...this.state,noticePending:false});}
 save(enabled){
  if(typeof enabled!=='boolean')throw Error('invalid_setting');
  this.write({...this.state,enabled,consented:enabled,noticePending:!enabled&&this.state.noticePending});
 }
}

// The old workflow schema accepts only its exact receipt keys. Keep additional
// observations out of that file, never use them as authority to try a mission.
const extraReasons=new Set(['forbidden','challenge','invalid_response']);
const missionBits=n=>Number.isInteger(n)&&n>=0&&n<=127;
export class LoungeEvidence{
 constructor(file){
  this.path=join(dirname(file),'lounge-missions-v1.json');
  try{this.rows=readJson(this.path,{},o=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length<=8&&
   Object.entries(o).every(([day,v])=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isSafeInteger(v?.checkedAt)&&missionBits(v.eligibleMask)&&missionBits(v.duplicateMask)&&
   (extraReasons.has(v.reason)||v.reason===undefined)&&Object.keys(v).every(k=>['checkedAt','eligibleMask','duplicateMask','reason'].includes(k))),4096);}
  catch{this.rows={};this.unavailable=true;}
 }
 record(day,row,raw){
  if(!missionBits(raw.eligibleMask)||!missionBits(raw.duplicateMask))return row;
  const detail={checkedAt:row.checkedAt,eligibleMask:raw.eligibleMask,duplicateMask:raw.duplicateMask};
  if(extraReasons.has(raw.reason))detail.reason=raw.reason;
  this.rows[day]=detail;
  for(const d of Object.keys(this.rows).sort().slice(0,-8))delete this.rows[d];
  if(!this.unavailable)try{atomicJson(this.path,this.rows,4096);}catch{this.unavailable=true;}
  return {...row,...detail};
 }
 read(day,row){
  const detail=this.rows[day];
  return detail?.checkedAt===row.checkedAt?{...row,...detail}:row;
 }
}

export function loungeReport(row){
 const known=row?.eligibleMask!==undefined,missions=[];
 for(let slot=0;slot<7;slot++){
  const bit=1<<slot;
  if(!(row?.missionMask&bit))continue;
  const attempted=!!(row.attemptMask&bit),confirmed=known?!!(row.successMask&bit):null;
  missions.push({slot,eligible:known?!!(row.eligibleMask&bit):null,attempted,clicked:!!(row.sentMask&bit),
   confirmed,duplicateExcluded:known?!!(row.duplicateMask&bit):null,unconfirmed:attempted&&!confirmed});
 }
 return {started:!!row?.startedAt,result:row?.status??'idle',reason:row?.reason??'',total:row?.missionTotal??null,
  pacing:row?.pacing??null,pairWaits:row?.pairWaits??null,pairWaitMs:row?.pairWaitMs??null,
  eligibleCount:known&&row.missionMask?missions.filter(m=>m.eligible).length:null,missions};
}
