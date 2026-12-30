import {LoungeSettings,LoungeEvidence} from './lounge-settings.js';
import {automaticEntrySite} from './entry-support.js';
import {migrateEntryPolicy} from './hmp-policy.js';
import {docpleKey,validDocpleEvent} from './docple-policy.js';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {legacyEntryKey,officialEntryKey,officialIdentity,identityInvalid,bindIdentityCatalog,priorIdentityKeys} from './entry-identity.js';
import {snapshotIdentityState} from './identity-snapshot.js';
import {atomicJson,readJson} from './atomic-json.js';
import {kstDate,kstInstant} from './schedule.js';
import {DEFAULT_FEATURES,DAILY_TASKS,ENTRY_SITES,safeReason} from './automation-policy.js';
// Schema v2 validates the exact key set. Keep the retired flag false on disk
// for existing workflows and rollback, but never expose it as a setting.
const storedFeatures={...DEFAULT_FEATURES,morning:false};
const quizAnswers=answers=>Array.isArray(answers)&&answers.length>0&&answers.length<=20&&
 Array.from(answers).every(n=>Number.isInteger(n)&&n>=1&&n<=10);
const clone=value=>structuredClone(value);
const STATUSES=new Set(['idle','running','reserved','attempting','complete','pending','none','offday','scheduled','login','ended','unknown','blocked','busy','cancelled','network','clicked','manual_clicked','expired','not_open','target_missing','button_missing','ambiguous','not_registered','lecture_ended','wrong','success','stopped','missed']);
const validDate=value=>{try{kstInstant(value,'00:00');return true;}catch{return false;}};
const number=value=>Number.isSafeInteger(value)&&value>=0&&value<=1e15;
const hash=value=>createHash('sha256').update(value).digest('hex');
export function cleanReceipt(raw,now=Date.now()){
 const out={status:STATUSES.has(raw?.status)?raw.status:'unknown',reason:safeReason(raw?.reason),checkedAt:now};
 for(const key of ['attempted','confirmationAttempted','submitted','targetMatched','navigationObserved','dailyChecked','catalogChecked','playerObserved','watchObserved'])if(typeof raw?.[key]==='boolean')out[key]=raw[key];
 for(const key of ['slot','due','retryCount','reads','elapsedMs','navigations','candidateCards','titleMatches','scheduleMatches','matchedTargets','entryControls','attemptMask','sentMask','successMask','providerComplete','startedAt','opensAt','firstPageReadyAt','firstMissionReadAt','firstEligibleAt','firstClaimAt','lastClaimAt','finishedAt','alarmDelayMs','observedAt','missionTotal','missionMask'])if(number(raw?.[key]))out[key]=raw[key];
 const first=raw?.firstIssue;
 if(first&&number(first.at)&&number(first.until)&&typeof first.attempted==='boolean')out.firstIssue={at:first.at,until:first.until,attempted:first.attempted,reason:safeReason(first.reason)};
 for(const key of ['catalogRequestedAt','catalogStartedAt','catalogFinishedAt','catalogResumeAt','waitUntil'])if(number(raw?.[key]))out[key]=raw[key];
 const observed=raw?.providerObservation;
 if(observed?.status==='observed'&&number(observed.requestAt)&&number(observed.responseAt)&&observed.responseAt>=observed.requestAt){
  const filtered={status:'observed',requestAt:observed.requestAt,responseAt:observed.responseAt};
  for(const key of ['providerUpdatedAt','providerPeriodAt'])if(typeof observed[key]==='string'&&/^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(observed[key]))filtered[key]=observed[key];
  if(filtered.providerUpdatedAt)out.providerObservation=filtered;
 }
 if(['not_checked','no_video','requested','playing_observed','gesture_required','play_failed','inaccessible','not_ready','navigation_unconfirmed'].includes(raw?.playback))out.playback=raw.playback;
 return out;
}
// Optional entry metadata is outside the stable receipt schema. Older builds
// ignore this field, retaining their existing data and durable attempt format.
export function cleanEntryInspection(raw,now=Date.now()){
 const out={status:raw?.status==='ready'?'ready':STATUSES.has(raw?.status)?raw.status:'unknown',reason:safeReason(raw?.reason),checkedAt:now};
 for(const key of ['candidateCards','titleMatches','dateMatches','timeMatches','scheduleMatches','matchedTargets','entryControls','identifiedTargets','distinctIdentities','stateVariants'])if(number(raw?.[key]))out[key]=raw[key];
 for(const key of ['duplicateEquivalent','readOnly'])if(typeof raw?.[key]==='boolean')out[key]=raw[key];
 return out;
}
function valid(data){
 if(!data||![1,2].includes(data.schemaVersion)||Object.keys(data).sort().join('|')!=='days|entries|entrySites|features|schemaVersion'||!Array.isArray(data.entrySites)||data.entrySites.length>9||data.entrySites.some(id=>!ENTRY_SITES.includes(id))||new Set(data.entrySites).size!==data.entrySites.length||!data.features||Object.keys({morning:false,...data.features}).sort().join('|')!==Object.keys(storedFeatures).sort().join('|')||Object.values(data.features).some(value=>typeof value!=='boolean')||!data.days||Array.isArray(data.days)||!data.entries||Array.isArray(data.entries)||Object.keys(data.days).length>9||Object.keys(data.entries).length>400)return false;
 const receipt=row=>row&&typeof row==='object'&&!Array.isArray(row)&&number(row.checkedAt)&&JSON.stringify(cleanReceipt(row,row.checkedAt))===JSON.stringify(row);
 for(const [day,row] of Object.entries(data.days)){
  if(!validDate(day)||!row||typeof row!=='object'||!row.daily||Array.isArray(row.daily)||Object.keys(row).some(key=>!['daily','morning','lounge','quizAuto','survey'].includes(key))||Object.keys(row.daily).some(key=>!DAILY_TASKS.some(task=>task.key===key)))return false;
  if(Object.values(row.daily).some(value=>!receipt(value))||['morning','lounge','quizAuto','survey'].some(key=>row[key]!==undefined&&!receipt(row[key])))return false;
 }
 for(const [key,row] of Object.entries(data.entries))if(!/^[a-f0-9]{64}$/.test(key)||row?.key!==key||!ENTRY_SITES.includes(row.site)||!validDate(row.date)||typeof row.title!=='string'||row.title.length>800||!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)||!number(row.start)||!number(row.due)||!number(row.deadline)||!STATUSES.has(row.status)||!number(row.nextAt)||!number(row.slot)||row.slot>4||!number(row.retries)||row.retries>4||typeof row.entryAttempted!=='boolean'||!Array.isArray(row.attempts)||row.attempts.length>5||row.attempts.some(item=>!receipt(item))||row.receipt!==undefined&&!receipt(row.receipt)||row.preflight!==undefined&&!receipt(row.preflight)||row.lastStartedAt!==undefined&&!number(row.lastStartedAt)||row.executionFinishedAt!==undefined&&!number(row.executionFinishedAt)||row.executionVersion!==undefined&&!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(row.executionVersion)||row.sourceCommit!==undefined&&!/^[a-f0-9]{40}$/.test(row.sourceCommit))return false;
 for(const row of Object.values(data.entries))if(row.inspection!==undefined&&(!row.inspection||!number(row.inspection.checkedAt)||JSON.stringify(cleanEntryInspection(row.inspection,row.inspection.checkedAt))!==JSON.stringify(row.inspection)))return false;
 for(const row of Object.values(data.entries)){
  if(row.site==='hmp'&&(row.hmpRepeatSchema!==undefined&&![1,2].includes(row.hmpRepeatSchema)||row.hmpRepeatSchema===2&&(row.hmpTiming!=='start_0_25_35'||row.slot>2||!Array.isArray(row.hmpAttempts)||row.hmpAttempts.length>8)))return false;
  if(row.site!=='hmp'&&row.repeatSchema!==1&&row.schedulePairSchema!==1&&row.slot!==0)return false;
  if(row.site==='docple'&&(!validDocpleEvent(row)||row.key!==docpleKey(row)))return false;
  if(row.schedulePairSchema!==undefined&&(row.schedulePairSchema!==1||row.site==='hmp'||row.repeatSchema||!Array.isArray(row.schedulePlan)||row.schedulePlan.length!==2||row.scheduleSlot!==row.slot||row.slot>1||!Array.isArray(row.scheduleConsumed)||row.scheduleConsumed.some(s=>![0,1].includes(s))||new Set(row.scheduleConsumed).size!==row.scheduleConsumed.length||row.schedulePlan.some((p,i)=>p.slot!==i||!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time)||!['start','due','deadline'].every(k=>number(p[k])))))return false;
  if(row.repeatSchema!==undefined&&(row.repeatSchema!==1||!['whodadoc','dtalks'].includes(row.site)||row.slot>2))return false;
  if(row.repeatFirstEntryAt!==undefined&&!number(row.repeatFirstEntryAt))return false;
  if(row.scheduleIdentity!==undefined&&!/^[a-f0-9]{64}$/.test(row.scheduleIdentity))return false;
  if(row.entryClosesAt!==undefined&&!number(row.entryClosesAt))return false;
  if(row.scheduleChanges!==undefined&&(!Array.isArray(row.scheduleChanges)||!row.scheduleChanges.length||row.scheduleChanges.length>8||row.scheduleChanges.some(change=>!change||Object.keys(change).filter(key=>key!=='recovered').sort().join('|')!=='checkedAt|deadline|due|oldDeadline|oldDue|oldStart|oldTime|start|time'||change.recovered!==undefined&&change.recovered!==true||!/^([01]\d|2[0-3]):[0-5]\d$/.test(change.oldTime)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(change.time)||['checkedAt','oldStart','start','oldDue','due','oldDeadline','deadline'].some(key=>!number(change[key])))))return false;
 }
 return true;
}
export class WorkflowStore{
 constructor(file,{commit=atomicJson,snapshot=snapshotIdentityState,now=Date.now,policyConsumed=()=>false}={}){this.now=now;this.policyConsumed=policyConsumed;this.file=file;this.commit=commit;this.failed=false;this.selectionEpoch=0;this.data=readJson(file,{schemaVersion:2,features:{...storedFeatures},entrySites:ENTRY_SITES.filter(id=>!['docple','whodadoc','dtalks'].includes(id)),days:{},entries:{}},valid);snapshot(file);snapshotIdentityState(file,'before-entry-policy-v156');this.loungeSettings=new LoungeSettings(file);this.loungeEvidence=new LoungeEvidence(file);this.migrateEntryPolicies();
  // Keep the bounded answer cache separate from the strict workflow receipt
  // schema. A missing or malformed cache never invalidates user settings.
  this.answerFile=join(dirname(file),'doctorville-quiz-answer-v1.json');
  try{
   this.answer=readJson(this.answerFile,null,r=>r?.version===1&&validDate(r.date)&&
    number(r.checkedAt)&&kstDate(r.checkedAt)===r.date&&quizAnswers(r.answers),1024);
  }catch{this.answer=null;}
 }
 #save(next){
  const today=kstDate(this.now()),first=kstDate(this.now()-7*86400000);
  for(const day of Object.keys(next.days))if(day<first||day>today)delete next.days[day];
  for(const [id,row] of Object.entries(next.entries))if(row.date<first)delete next.entries[id];
  if(!valid(next))throw Error('storage_error');
  try{this.commit(this.file,next);this.data=next;}catch{this.failed=true;throw Error('storage_error');}
 }
 migrateEntryPolicies(){
  const next=clone(this.data);next.schemaVersion=2;let retired=false;
  next.features.morning=false;next.features.lounge=false;
  for(const day of Object.values(next.days)){
   const old=day.morning;
   if(old&&['scheduled','reserved','pending','running','attempting','unknown'].includes(old.status))
    day.morning=cleanReceipt({...old,status:'cancelled',reason:'cancelled'},old.checkedAt);
  }
  for(const [key,row] of Object.entries(next.entries)){
   const migrated=migrateEntryPolicy(row,this.now(),this.policyConsumed);
   retired||=migrated.policyClosed==='automatic_entry_retired'&&row.policyClosed!==migrated.policyClosed;
   next.entries[key]=migrated;
  }
  if(JSON.stringify(next)===JSON.stringify(this.data))return;
  if(retired)snapshotIdentityState(this.file,'before-auto-entry-trim');
  this.#save(next);
 }
 features(){const {morning,...features}=this.data.features;return {...features,lounge:this.loungeSettings.enabled};}
 saveLoungeConsent(value){this.loungeSettings.save(value);}
 recover(){
  const next=clone(this.data);let changed=false;
  for(const row of Object.values(next.days))for(const group of [row.daily,row])for(const [key,value] of Object.entries(group))if(['running','attempting'].includes(value?.status)){group[key]=cleanReceipt({...value,status:'unknown',reason:'unknown_result'},value.checkedAt);changed=true;}
  if(changed)this.#save(next);
 }
 setFeature(key,value){if(key==='lounge'&&value===false)return this.saveLoungeConsent(false);if(key==='lounge'||!Object.hasOwn(DEFAULT_FEATURES,key)||typeof value!=='boolean')throw Error('invalid_setting');const next=clone(this.data);next.features[key]=value;this.#save(next);if(key==='entry')this.selectionEpoch++;}
 entrySites(){return [...this.data.entrySites];}
 setEntrySites(ids){if(!Array.isArray(ids)||ids.some(id=>!ENTRY_SITES.includes(id))||new Set(ids).size!==ids.length)throw Error('invalid_setting');const next=clone(this.data);next.entrySites=[...new Set([...ids,...this.data.entrySites.filter(id=>!automaticEntrySite(id))])];this.#save(next);this.selectionEpoch++;}
 day(day=kstDate(this.now()),{includeAnswers=true}={}){
  const raw=this.data.days[day]??{daily:{}};const daily={};
  for(const task of DAILY_TASKS)if(raw.daily[task.key])daily[task.key]=cleanReceipt(raw.daily[task.key],raw.daily[task.key].checkedAt);
  const out={daily};for(const key of ['morning','lounge','quizAuto','survey'])if(raw[key])out[key]=cleanReceipt(raw[key],raw[key].checkedAt);
  if(out.lounge)out.lounge={...this.loungeEvidence.read(day,out.lounge),...this.loungeSettings.timingFor(out.lounge)};
  const quiz=out.quizAuto;
  if(includeAnswers&&this.answer?.date===day&&kstDate(this.now())===day&&quiz&&
    (quiz.status==='pending'&&quiz.reason==='api_read_only_ready'&&this.answer.checkedAt===quiz.checkedAt||
     quiz.status==='complete'&&this.answer.checkedAt<=quiz.checkedAt))quiz.answers=[...this.answer.answers];
  return out;
 }
 record(day,key,raw,now=Date.now()){
  if(!validDate(day)||!number(now)||!DAILY_TASKS.some(task=>task.key===key)&&!['lounge','quizAuto','survey'].includes(key))throw Error('invalid_task');
  const next=clone(this.data);next.days[day]??={daily:{}};if(key==='docple:attendance'){
   const old=next.days[day].daily[key];
   if(old?.status==='complete'&&(raw.status!=='complete'||raw.reason==='docple_visible_receipt'))return old;
   const priorIssue=old&&!old.firstIssue&&old.reason!=='claim_started'&&['unknown','login','blocked','network','busy'].includes(old.status)?{at:old.checkedAt,until:old.waitUntil??0,attempted:old.attempted===true,reason:old.reason}:undefined;
   const firstIssue=old?.firstIssue??priorIssue??(raw.reason!=='claim_started'&&['unknown','login','blocked','network','busy'].includes(raw.status)?{at:now,until:raw.waitUntil??0,attempted:!!raw.attempted,reason:raw.reason}:undefined);
   raw={...raw,attempted:old?.attempted===true||raw.attempted===true,firstIssue};
  }
  const row=cleanReceipt(raw,now);
  if(DAILY_TASKS.some(task=>task.key===key))next.days[day].daily[key]=row;else next.days[day][key]=row;
  this.#save(next);
  if(key==='lounge'){
   if(row.finishedAt)this.loungeSettings.recordTiming(raw);
   return this.loungeEvidence.record(day,row,raw);
  }
  if(key==='quizAuto'&&row.status==='pending'&&row.reason==='api_read_only_ready'&&row.submitted!==true&&
     kstDate(now)===day&&day===kstDate(this.now())&&quizAnswers(raw.answers)){
   this.answer={version:1,date:day,checkedAt:now,answers:[...raw.answers]};
   try{atomicJson(this.answerFile,this.answer,1024);}catch{/* Retain only in memory. */}
  }
  return row;
 }
 entries(day=kstDate(this.now()),site){return Object.values(this.data.entries).filter(row=>row.date===day&&(site===undefined||row.site===site)).map(clone);}
 entryByKey(key,day){
  const job=this.data.entries[key];
  return job&&job.key===key&&job.date===day?clone(job):undefined;
 }
 entryKey(event){if(identityInvalid(event))throw Error('invalid_event');const keys=priorIdentityKeys(this.entries(event.date),event);if(keys.length===1)return keys[0];if(event.site==='docple')return docpleKey(event);return officialEntryKey(event)??legacyEntryKey(event);}
 bindIdentities(site,date,events){const bound=bindIdentityCatalog(this.entries(date),events,site,date),next=clone(this.data);for(const row of bound.rows)next.entries[row.key]=row;if(JSON.stringify(next)!==JSON.stringify(this.data))this.#save(next);return bound.targets;}
 putEntry(row){const next=clone(this.data);next.entries[row.key]=clone(row);this.#save(next);}
 consumeDoctorvilleChannel(job){
  const row=this.data.entries[job.key];
  if(this.failed||!row||row.site!=='doctorville'||row.date!==job.date||row.slot!==job.slot||
     row.entryOwner!==job.entryOwner||!row.entryOwner||row.due!==job.due||row.deadline!==job.deadline||row.status!=='attempting'||row.entryAttempted!==true||row.doctorvilleChannelConsumed)return false;
  return this.updateEntry(job.key,{doctorvilleChannelConsumed:true});
 }
 updateEntry(key,change){const row=this.data.entries[key];if(!row)return false;const next=clone(this.data);next.entries[key]={...next.entries[key],...clone(change)};this.#save(next);return true;}
 diagnostics(){const from=kstDate(this.now()-6*86400000),through=kstDate(this.now());
  const docpleIssues=Object.entries(this.data.days).filter(([day,row])=>day>=from&&day<=through&&row.daily['docple:attendance']?.firstIssue).map(([date,row])=>({date,...row.daily['docple:attendance'].firstIssue}));
  const morningHandoffs=Object.entries(this.data.days).filter(([day,row])=>day>=from&&day<=through&&row.morning).map(([date,row])=>({date,...cleanReceipt(row.morning,row.morning.checkedAt)}));
  return {docpleIssues,morningHandoffs,features:this.features(),entrySites:this.entrySites(),automaticEntrySites:this.entrySites().filter(automaticEntrySite),today:this.day(through,{includeAnswers:false}),entries:this.entries().map(({key,site,date,time,status,due,deadline,nextAt,slot,retries,doctorvilleArrival,doctorvilleChannelConsumed,attempts,receipt,preflight,inspection,lastStartedAt,executionFinishedAt,executionVersion,sourceCommit,scheduleChanges,entryClosesAt,hmpRepeatSchema,hmpTiming,hmpAttempts,repeatSchema,repeatFirstEntryAt,schedulePairSchema,schedulePlan,scheduleSlot,scheduleConsumed})=>({key,site,date,time,status,due,deadline,nextAt,slot,retries,...(doctorvilleChannelConsumed===true?{doctorvilleChannelConsumed:true}:{}),...(['waiting_room','broadcast_room'].includes(doctorvilleArrival)?{doctorvilleArrival}:{}),attempts:attempts?.map(item=>cleanReceipt(item,item.checkedAt)),receipt:receipt?cleanReceipt(receipt,receipt.checkedAt):undefined,...(preflight?{preflight:cleanReceipt(preflight,preflight.checkedAt)}:{}),...(inspection?{inspection:cleanEntryInspection(inspection,inspection.checkedAt)}:{}),...(lastStartedAt!==undefined?{lastStartedAt,executionFinishedAt,executionVersion,...(sourceCommit?{sourceCommit}:{})}:{}),...(hmpRepeatSchema?{hmpRepeatSchema,hmpTiming,hmpAttempts:hmpAttempts?.map(r=>({hmpRepeatSchema:r.hmpRepeatSchema,slot:r.slot,due:r.due,at:r.at,entryAttempted:typeof r.entryAttempted==='boolean'?r.entryAttempted:undefined,status:STATUSES.has(r.status)?r.status:'unknown',playback:r.playback}))}:{}),...(repeatSchema?{repeatSchema,repeatFirstEntryAt}:{}),...(schedulePairSchema?{schedulePairSchema,schedulePlan:clone(schedulePlan),scheduleSlot,scheduleConsumed:[...scheduleConsumed]}:{}),...(scheduleChanges?{scheduleChanges:clone(scheduleChanges)}:{}),...(entryClosesAt?{entryClosesAt}:{})})),storageUnavailable:this.failed};}
}
