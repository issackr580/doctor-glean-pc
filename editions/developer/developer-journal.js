import {readFileSync,statSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {safeRuntimeFault} from '../../src/runtime-faults.js';
import {cleanEntryEvent,entryMeta,entryRecords} from './entry-report.js';

const DAY=86_400_000,WINDOW=7*DAY,MAX_BYTES=4_194_304,MAX_EVENTS=2000;
const AREAS=new Set(['collection','browser','control','process','automation']);
const PHASES=new Set(['start','finish','phase','document_ready','document_load_failed','navigation_blocked','popup_blocked','window_opened','window_open_failed','login_fallback','session_flushed','session_flush_failed','enable','disable','scheduled','inspect','open_detail','dispatch','result','retry','preflight','suspend','resume','quit','fault']);
const SITES=new Set(['','doctorville','keymedi','hmp','intermd','whodadoc','medigate','ckd','bluepharm','dtalks','docple']);
const REASONS=new Set(['idle','reading','finished','cancelled','suspended','date_mismatch','time_limit','storage_error','manual_view_open']);
const kstDay=at=>new Date(at+9*3_600_000).toISOString().slice(0,10);
const number=value=>Number.isSafeInteger(value)&&value>=0&&value<=1_000_000_000_000_000;
function clean(input,now){
 if(input?.area==='entry'){const row=cleanEntryEvent(input);return row&&row.at<=now?{area:'entry',...row}:null;}
 if(!input||!AREAS.has(input.area)||!PHASES.has(input.phase)||!SITES.has(input.site??'')||!number(input.at)||input.at>now)return null;
 const out={area:input.area,phase:input.phase,site:input.site??'',at:input.at};
 for(const key of ['completed','total','heapUsedKb','rssKb'])if(number(input[key]))out[key]=input[key];
 if(REASONS.has(input.reason))out.reason=input.reason;
 if(input.area==='process'&&input.phase==='fault'){
  const fault=safeRuntimeFault(input);if(!fault)return null;Object.assign(out,fault);
  if(typeof input.sourceCommit==='string'&&/^[a-f0-9]{40}$/.test(input.sourceCommit))out.sourceCommit=input.sourceCommit;
  if(typeof input.appVersion==='string'&&/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(input.appVersion)&&input.appVersion.length<80)out.appVersion=input.appVersion;
 }
 if(input.area==='automation'){
  for(const key of ['key','sourceCommit','runId'])if(typeof input[key]==='string'&&new RegExp(key==='key'?'^[a-f0-9]{64}$':key==='sourceCommit'?'^[a-f0-9]{40}$':'^[a-f0-9]{32}$').test(input[key]))out[key]=input[key];
  if(typeof input.appVersion==='string'&&input.appVersion.length<80&&/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(input.appVersion))out.appVersion=input.appVersion;
  if(['entry','attendance','capsule','quiz','brand1','brand2','lounge'].includes(input.kind))out.kind=input.kind;
  if(['reserved','running','ready','complete','pending','none','offday','scheduled','login','ended','unknown','blocked','busy','cancelled','network','clicked','manual_clicked','expired','not_open','target_missing','button_missing','ambiguous','not_registered','lecture_ended','wrong','success','stopped','missed','navigate','open_target','detail_opened','already_attempted'].includes(input.status))out.status=input.status;
  for(const key of ['slot','due','startedAt','elapsedMs','delayMs','retryCount','candidateCards','titleMatches','dateMatches','timeMatches','scheduleMatches','matchedTargets','entryControls','navigationBlocked','popupDenied','mainFrameFailures','attemptMask','sentMask','successMask','providerComplete'])if(number(input[key]))out[key]=input[key];
  for(const key of ['attempted','submitted','targetMatched','navigationObserved','readOnly','duplicateEquivalent'])if(typeof input[key]==='boolean')out[key]=input[key];
  if(['original','pc'].includes(input.reader))out.reader=input.reader;
  if(['not_checked','no_video','requested','playing_observed','gesture_required','play_failed','inaccessible','not_ready','navigation_unconfirmed'].includes(input.playback))out.playback=input.playback;
  if(['existing_observed','observed_after_pc_action','unconfirmed'].includes(input.evidence))out.evidence=input.evidence;
  if(typeof input.reason==='string'&&/^[a-z][a-z0-9_]{0,79}$/.test(input.reason)){
   const known=new Set(['entry_ready','clicked','navigation_unconfirmed','duplicate_prevented','entry_control_missing','registered_button_missing','title_unmatched','schedule_unmatched','duplicate_target','login_required','manual_view_open','network_error','cancelled','unknown_result','read_only','opens_later','before_window','target_card','target_card_opened','target_card_unconfirmed','detail_already_opened','policy_rejected','already_participated','today_status','mission_changed','expired','not_registered','lecture_ended','hmp_target','hmp_ended','hmp_schedule_unmatched','hmp_title_unmatched','hmp_duplicate_target','hmp_unavailable']);
   if(known.has(input.reason))out.reason=input.reason;
  }
 }
 return out;
}
function persist(file,data){
 const raw=JSON.stringify(data)+'\n';if(Buffer.byteLength(raw)>MAX_BYTES)throw Error('diagnostics_unavailable');
 mkdirSync(dirname(file),{recursive:true,mode:0o700});const temporary=file+'.'+randomUUID()+'.tmp';let fd;
 try{fd=openSync(temporary,'wx',0o600);writeFileSync(fd,raw,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(temporary,file);}
 finally{if(fd!==undefined)try{closeSync(fd);}catch{}try{unlinkSync(temporary);}catch{}}
}
export class DeveloperJournal{
 #file;#data={schemaVersion:1,startedAt:0,until:0,events:[]};#commit;#storageError='';#writeFailures=0;
 #prunedRevision=0;
 constructor(file,{commit=persist}={}){
  this.#file=file;this.#commit=commit;
  try{
   const marker=file+'.pending';
   if(statSync(marker).size>128)throw Error();
   const {action}=JSON.parse(readFileSync(marker,'utf8'));
   this.#storageError=['disable','clear'].includes(action)?action:'read';
   return;
  }catch(error){if(error.code!=='ENOENT'){this.#storageError='read';return;}}
  try{
   if(statSync(file).size>MAX_BYTES)throw Error();
   const raw=JSON.parse(readFileSync(file,'utf8'));
   if(raw.schemaVersion!==1||!number(raw.startedAt)||!number(raw.until)||raw.until>raw.startedAt+WINDOW||!Array.isArray(raw.events)||raw.events.length>7*MAX_EVENTS)throw Error();
   this.#data={schemaVersion:1,startedAt:raw.startedAt,until:raw.until,events:raw.events};
  }catch(error){if(error.code!=='ENOENT')this.#storageError='read';}
 }
 #pruned(now){
  const first=kstDay(Math.max(0,now-6*DAY)),last=kstDay(now),events=[];const count=new Map();
  for(const input of this.#data.events){
   const row=clean(input,now);if(!row)continue;
   const day=kstDay(row.at);if(day<first||day>last||(count.get(day)??0)>=MAX_EVENTS)continue;
   count.set(day,(count.get(day)??0)+1);events.push(row);
  }
  return {...this.#data,events};
 }
 #save(next,action='write'){
  const marker=this.#file+'.pending',stopping=action!=='write';
  if(stopping){
   // Both actions erase the journal. Do not expose old events on a failed write.
   this.#data=next;
   try{persist(marker,{action});}catch{} // The journal itself might still be writable.
  }
  try{
   this.#commit(this.#file,next);
   if(stopping)try{unlinkSync(marker);}catch(error){if(error.code!=='ENOENT')throw error;}
   this.#storageError='';this.#data=next;return true;
  }catch{this.#storageError=action;this.#writeFailures++;return false;}
 }
 status(now=Date.now()){
  const next=this.#pruned(now);
  if(next.events.length<this.#data.events.length)this.#prunedRevision++;
  if(!this.#storageError&&JSON.stringify(next.events)!==JSON.stringify(this.#data.events))this.#save(next);
  return {enabled:!this.#storageError&&now>=this.#data.startedAt&&now<this.#data.until,startedAt:this.#data.startedAt,until:this.#data.until,eventCount:next.events.length,dailyLimitReached:next.events.filter(row=>kstDay(row.at)===kstDay(now)).length>=MAX_EVENTS,writeFailures:this.#writeFailures,unavailable:!!this.#storageError,storageError:this.#storageError};
 }
 reportGuard(){
  const {enabled}=this.status(),revision=this.#prunedRevision;
  // New events may arrive while the picker is open. Removing old events
  // at Korea midnight must also retire reports that still contain them.
  return ()=>!enabled||(this.status().enabled&&this.#prunedRevision===revision);
 }
 setEnabled(value,now=Date.now()){
  if(typeof value!=='boolean'||!number(now))return false;
  if(this.#storageError&&(value||this.#storageError!=='disable'))return false;
  const next=this.#pruned(now);next.startedAt=value?now:next.startedAt;next.until=value?now+WINDOW:0;if(!value)next.events=[];
  return this.#save(next,value?'write':'disable');
 }
 event(input,now=Date.now()){
  if(!this.status(now).enabled)return;
  const row=clean({...input,at:now},now);if(!row)return;
  const next=this.#pruned(now),day=kstDay(now);
  if(row.area==='automation'&&row.kind==='entry'&&row.phase==='inspect'){
   const previous=next.events.findLast(e=>e.area===row.area&&e.phase===row.phase&&e.key===row.key&&e.runId===row.runId&&e.reader===row.reader);
   const meaningful=value=>{const {at,elapsedMs,heapUsedKb,rssKb,...rest}=value;return JSON.stringify(rest);};
   if(previous&&meaningful(previous)===meaningful(row))return;
  }
  if(next.events.filter(event=>kstDay(event.at)===day).length>=MAX_EVENTS)return;
  next.events.push(row);this.#save(next);
 }
 export(now=Date.now()){
  const status=this.status(now),next=this.#pruned(now);return {schemaVersion:1,scope:'developer_opt_in_local_only',memoryScope:'electron_main_process_only',status,retainedKoreaCalendarDays:7,maxEventsPerDay:MAX_EVENTS,events:status.enabled?next.events.filter(row=>row.area!=='entry'):[],entryJournal:status.enabled?entryRecords(next.events):entryRecords([])};
 }
 entry(job,kind,phase,detail={},now=Date.now()){
  if(!this.status(now).enabled)return;
  const meta=entryMeta(job,kind);if(!meta)return;
  const old=this.#pruned(now).events.filter(row=>row.area==='entry'&&row.reference===meta.reference&&row.slot===meta.slot&&(row.hmpRepeatSchema??1)===(meta.hmpRepeatSchema??1)&&row.entryKind===kind&&row.date===meta.date);
  const last=old.at(-1),executionId=last?.executionId??randomUUID();
  const attemptIndex=phase==='work_started'?Math.min(1000,(last?.attemptIndex??0)+1):last?.attemptIndex??0;
  const row=cleanEntryEvent({...detail,...meta,executionId,phase,attemptIndex,at:now});if(!row)return;
  const meaningful=value=>{const {at,elapsedMs,...rest}=value;return JSON.stringify(rest);};
  const comparable=phase==='inspect'?old.findLast(e=>e.phase===phase&&e.owner===row.owner&&e.reader===row.reader):last;
  if(comparable&&meaningful(row)===meaningful(cleanEntryEvent(comparable)))return;
  this.event({area:'entry',...row},now);return executionId;
 }
 clear(){
  return this.#save({schemaVersion:1,startedAt:0,until:0,events:[]},'clear');
 }
}
