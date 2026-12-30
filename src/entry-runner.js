import {discoverMedigatePage,initialMedigatePage,readMedigateCounter} from './medigate-counter.js';
import {resourceCount} from './resource-use.js';
import {medigateCountConfirmed,automaticEntrySite,hmpLedgerSlot,legacyHmpConsumed,legacyHmpOverlap} from './entry-support.js';
import {validHmpCheckpoint,hmpHistory,nextHmpCheckpoint} from './hmp-policy.js';
import {attachCheckpoints,nextCheckpoint} from './entry-checkpoints.js';
import {siteById,allowedNavigation} from './security.js';
import {entrySchedule,safeReason,doctorvilleDetailNavigation} from './automation-policy.js';
import {cleanReceipt,cleanEntryInspection} from './workflow-store.js';
import {kstDate,kstInstant} from './schedule.js';
import {waitFor} from './async-work.js';
import {createHash,randomUUID} from 'node:crypto';
import {BUILD_INFO,executionEvent} from './build-info.js';
import {catalogEntryReference} from './entry-reference.js';
import {canPreflightEntry} from './execution-presentation.js';
import {catalogScheduleRevision,confirmedRevisionTiming,detailIdentity} from './entry-revision.js';
import {createEntryJob} from './entry-job.js';
import {registrationKey} from './registration.js';
import {canonicalIdentity,officialIdentity,parseOfficialIdentity,identityRunnable,duplicateIdentityKeys,sameWorker,sameReceiptOwner,sameEntryTarget,priorIdentityKeys,rebookIdentity,nextIdentityEntry} from './entry-identity.js';
const navigable=(site,raw)=>{try{const u=new URL(raw);return allowedNavigation(site,raw)&&!/(?:login|logout|regist|apply|enroll|payment|order|cart|token|auth|session|password|email|ticket|delete|withdraw)/i.test(decodeURIComponent(u.pathname+u.search));}catch{return false;}};
function hasDispatch(site,row){
 return !!row&&(row.attempted===true||row.entryAttempted===true||['clicked','manual_clicked'].includes(row.status)||medigateCountConfirmed(site,row));
}
function dispatchedSlot(job){
 // A later checkpoint shares the key and carries the earlier receipts.
 // The old Hanmi +10 and current +25 checkpoints even share a slot number.
 const sent=r=>(hasDispatch(job.site,r)||r?.status==='attempting'||r?.status==='unknown'&&r.attempted!==false&&r.entryAttempted!==false)&&
  (r.slot===undefined||r.slot===job.slot)&&(job.site!=='hmp'||r.due===undefined||r.due===job.due);
 return sent(job.receipt)||job.attempts?.some(sent)||job.hmpAttempts?.some(sent);
}
function attemptHistory(job,receipt){
 // Older files can have only the last receipt. Carry that proof forward
 // when the next checkpoint replaces it, without counting it twice.
 const attempts=job.attempts?.length?[...job.attempts]:hasDispatch(job.site,job.receipt)?[job.receipt]:[];
 if(receipt)attempts.push(receipt);
 if(attempts.length>5){
  const read=attempts.findIndex(row=>!hasDispatch(job.site,row));
  attempts.splice(read<0?0:read,1);
 }
 return attempts;
}
export class EntryRunner{
 constructor({ledger,store,entryAllowed=()=>true,createPage,createInspectionPage,catalog=()=>({}),contextEpoch=()=>0,medigateCounter,isManualOpen=()=>false,onChange=()=>{},onEvent=()=>{},now=Date.now,sleep=waitFor,traceEntry=()=>({}),observeEntry=()=>{}}){Object.assign(this,{ledger,store,entryAllowed,createPage,createInspectionPage,catalog,contextEpoch,medigateCounter,isManualOpen,onChange,onEvent,now,sleep,traceEntry,observeEntry});this.active=null;this.revisions=new Map();this.revisionWaits=new Map();if('policyConsumed' in store)store.policyConsumed=job=>legacyHmpConsumed(ledger,job);store.migrateEntryPolicies?.();}
 #trace(job,kind){let trace;try{trace=this.traceEntry(job,kind);}catch{}return {event:(phase,detail)=>{try{trace?.event?.(phase,{...detail,identityMode:canonicalIdentity(job)?'official':'legacy'});}catch{}},finish:(...args)=>{try{trace?.finish?.(...args);}catch{}}};}
 #observe(job,phase,detail){try{this.observeEntry(job,phase,detail);}catch{}}
 async #catalogDetail(job,page,trace,checkRead,reference){
  const ref=reference??catalogEntryReference(job,this.catalog(job.date));
  trace.event('inspect',{targetSource:'catalog',catalogReference:!ref?'missing':ref.status==='navigate'?(ref.scheduleChanged?'schedule_changed':'matched'):ref.status==='ambiguous'?'ambiguous':'unsafe',readOnly:true});
  if(!ref)return {used:false};
  if(ref.status!=='navigate')return {used:false,reply:ref};
  checkRead();
  if(['login','provider'].includes(page.route)){
   const resumed=await page.resumeAfterLogin?.();
   checkRead();
   if(!resumed)return {used:false,reply:{status:'login',reason:'login_required'}};
  }
  if(!doctorvilleDetailNavigation(page.url,ref.url))return {used:false,reply:{status:'blocked',reason:'policy_rejected'}};
  trace.event('target_open_requested',{status:'navigate',reason:'read_only',readOnly:true,targetSource:'catalog'});
  this.emit('open_detail',job,{reason:'read_only',readOnly:true});
  checkRead();
  await page.load(ref.url);
  checkRead();
  const exact=page.url===ref.url;
  trace.event('target_open_response',{status:exact?'detail_opened':'target_missing',readOnly:true,targetSource:'catalog'});
  if(!exact&&!['login','provider'].includes(page.route))return {used:true,reply:{status:'blocked',reason:'policy_rejected'}};
  return {used:true};
 }
 emit(phase,job,detail={}){executionEvent(this.onEvent,{area:'automation',phase,kind:'entry',site:job.site,key:job.key,slot:job.slot,due:job.due,...detail});}
 get busy(){return !!this.active;}
 entriesForDisplay(date){
  // A change of account, permission or owner invalidates late writes. Only a
  // current entry worker (including the detached Medigate watch) is still live.
  return this.store.entries(date).map(job=>{
   const actions=this.#actions(job);
   if(actions)job.actions=actions;
   else if(this.#conflict(job))job.attemptConflict=true;
   if(job.status==='reserved'&&!job.attemptConflict&&this.isManualOpen(job.site))job.manualBusy=true;
   if(!['running','attempting'].includes(job.status))return job;
   const live=run=>run?.kind==='entry'&&sameWorker(run.job,job);
   return live(this.active)||live(this.medigateWatch)?job:{...job,interrupted:true};
  });
 }
 cancel(){this.active?.controller.abort();this.active?.page?.close();this.#cancelMedigate();}
 #cancelMedigate(){this.medigateWatch?.controller.abort();this.medigateWatch?.page?.close();}
 manualOpened(site){
  if(this.active?.job.site===site){this.active.controller.abort();this.active.page?.close();}
  if(site==='medigate')this.#cancelMedigate();
 }
 #revision(job,results=this.catalog(job?.date)){
  if(!job||!this.entryAllowed(job.site)||!identityRunnable(job.site==='doctorville'&&job.identityBlock==='identity_conflict'?{...job,identityBlock:undefined}:job,this.store.entries(job.date))||!this.store.features().entry||!this.store.entrySites().includes(job.site))return null;
  const proposal=this.#attempted(job)?null:catalogScheduleRevision(job,results,this.now());return proposal?{...proposal,selectionEpoch:this.store.selectionEpoch,accountEpoch:this.contextEpoch(job.site),ledgerEpoch:this.ledger.epoch}:null;
 }
 #currentRevision(proposal){
  const job=this.store.entries().find(row=>row.key===proposal.key);
  if(!job||JSON.stringify(job)!==proposal.before)return null;
  const current=this.#revision(job);
  return current&&current.catalogAt===proposal.catalogAt&&current.identity===proposal.identity&&current.job.time===proposal.job.time&&current.selectionEpoch===proposal.selectionEpoch&&current.accountEpoch===proposal.accountEpoch&&current.ledgerEpoch===proposal.ledgerEpoch?current:null;
 }
 revisionDue(key){
  if(this.ledger.paused||this.store.failed||!this.createInspectionPage)return null;
  const pending=[];
  for(const [id,proposal] of this.revisions){
   const current=this.#currentRevision(proposal);if(!current){this.revisions.delete(id);continue;}
   const wait=this.revisionWaits.get(id),same=wait?.signature===this.#revisionSignature(current);
   if((!same||wait.until<=this.now())&&(!key||id===key)&&!this.isManualOpen(current.job.site))pending.push(current);
  }
  const now=this.now();pending.sort((a,b)=>{const started=a.job.start<=now,other=b.job.start<=now;return started!==other?(started?-1:1):started?b.job.start-a.job.start:a.job.start-b.job.start;});
  return pending[0]??null;
 }
 #revisionSignature(proposal){return JSON.stringify([proposal.identity,proposal.reference.url,proposal.job.date,proposal.job.time,proposal.selectionEpoch,proposal.accountEpoch,proposal.ledgerEpoch]);}
 async reviseSchedule(key){
  if(this.active)return {ok:false,reason:'busy'};
  const proposal=this.revisionDue(key);if(!proposal)return {ok:false,reason:'scope_changed'};
  this.revisions.delete(key);
  const original=this.store.entries().find(job=>job.key===key),controller=new AbortController(),run={job:original,kind:'schedule',controller,page:null};this.active=run;
  const began=this.now(),trace=this.#trace(original,'prepare');let reply={},reads=0,updated=false,result={status:'unknown',reason:'scope_changed',attempted:false};
  const rejected=reason=>{result={status:reason==='cancelled'?'cancelled':'blocked',reason,attempted:false};return {ok:false,reason};};
  // A verified detail can recover a past reservation. Its authority comes
  // from the current proposal, including the catalog and account generations.
  let inspectUntil=Infinity;
  const checkRead=()=>{
   if(controller.signal.aborted)throw Error('cancelled');
   const current=!this.store.failed&&!this.isManualOpen(original.site)&&!this.ledger.paused&&this.#currentRevision(proposal);
   if(!current)throw Error('scope_changed');
   if(this.now()>inspectUntil)throw Error('time_limit');
   return current;
  };
  this.emit('preflight',original,{readOnly:true,reason:'scope_changed'});this.onChange();
  try{
   checkRead();
   run.page=await this.createInspectionPage(original.site,controller.signal,{onDiagnostic:(phase,detail)=>{if(this.active===run&&!controller.signal.aborted)trace.event(phase,detail);}});
   checkRead();
   await run.page.load(siteById(original.site).url);
   checkRead();
   await run.page.ready?.();
   checkRead();
   if(['login','provider'].includes(run.page.route)){reply={status:'login',reason:'login_required'};return {ok:false,reason:reply.reason};}
   const detail=await this.#catalogDetail(proposal.job,run.page,trace,checkRead,proposal.reference);
   if(!detail.used||detail.reply){reply=detail.reply??{status:'blocked',reason:'policy_rejected'};return {ok:false,reason:reply.reason};}
   const observedAt=this.now();inspectUntil=observedAt+8000;
   let fingerprint='',stable=0;
   while(reads<21&&this.now()<=inspectUntil){
    checkRead();
    await run.page.ready?.();
    checkRead();
    if(run.page.url!==proposal.reference.url||['login','provider'].includes(run.page.route)){reply={status:'blocked',reason:'policy_rejected'};break;}
    const generation=run.page.version;
    const sameDocument=()=>run.page.version===generation&&run.page.url===proposal.reference.url;
    reply=await run.page.call('pc-entry.js',[proposal.job,'schedule-inspect'],{authorize:()=>{checkRead();return sameDocument();}});reads++;
    checkRead();
    if(!sameDocument())return rejected('scope_changed');
    trace.event('inspect',{...reply,readOnly:true,pageGeneration:run.page.version});
    const next=JSON.stringify([reply.status,reply.reason,reply.targetMatched,reply.dateMatches,reply.observedTime,reply.endsAt,reply.scheduleMatches,reply.matchedTargets,reply.entryControls]);
    stable=next===fingerprint?stable+1:1;fingerprint=next;
    const exact=reply.targetMatched===true&&reply.dateMatches===1&&typeof reply.observedTime==='string'&&reply.scheduleMatches===1&&reply.matchedTargets===1;
    if(exact&&stable>=2&&['ready','not_open'].includes(reply.status)){
     const current=checkRead();
     const now=this.now(),job=confirmedRevisionTiming(original,reply,now);if(!job)return rejected('scope_changed');
     const changed=!job.unchanged,change={oldTime:original.time,time:job.time,oldStart:original.start,start:job.start,oldDue:original.due,due:job.due,oldDeadline:original.deadline,deadline:job.deadline,checkedAt:now,...(job.recovered?{recovered:true}:{})};
     result={...reply,status:reply.status==='ready'?'complete':reply.status,attempted:false,reads,elapsedMs:Math.max(0,now-began)};
     this.store.updateEntry(key,{status:'reserved',identityBlock:undefined,time:job.time,start:job.start,due:job.due,deadline:job.deadline,nextAt:job.nextAt,entryClosesAt:job.entryClosesAt,scheduleIdentity:current.identity,...(changed?{scheduleChanges:[...(original.scheduleChanges??[]),change].slice(-8)}:{}),preflight:cleanReceipt(result,now),inspection:cleanEntryInspection({...reply,timeMatches:1,readOnly:true},now)});
     updated=true;if(changed)trace.event('schedule_updated',{status:'reserved',reason:'scope_changed',readOnly:true,oldTime:original.time,confirmedTime:job.time});return {ok:true,changed};
    }
    if(['login','blocked','ambiguous','not_registered','lecture_ended'].includes(reply.status))break;
    if(stable>=3&&this.now()-observedAt>=1600&&reply.status==='target_missing')break;
    await this.sleep(400,controller.signal);
   }return {ok:false,reason:safeReason(reply.reason)};
  }catch(error){
   if(!this.store.failed&&(error.code??error.message)==='scope_changed')return rejected(controller.signal.aborted?'cancelled':'scope_changed');
   const reason=(error.code??error.message)==='time_limit'?'time_limit':'network_error';
   result={status:controller.signal.aborted?'cancelled':this.store.failed?'blocked':'network',reason:controller.signal.aborted?'cancelled':this.store.failed?'storage_error':reason,attempted:false};if(this.store.failed)throw error;return {ok:false,reason:result.reason};
  }
  finally{
   if(!updated&&result.status==='unknown')result={...reply,status:reply.status??'unknown',reason:safeReason(reply.reason??'scope_changed'),attempted:false};
   trace.finish({...result,readOnly:true});
   // Failed reads do not consume an entry attempt. Recheck later without
   // letting a catalog timestamp refresh create a tight preparation loop.
   // A changed observed detail/time/account/selection bypasses this wait.
   if(!updated&&!controller.signal.aborted&&!this.store.failed&&['target_missing','button_missing','not_open','network'].includes(result.status)){
    const current=this.#currentRevision(proposal);
    if(current){this.revisions.set(key,current);this.revisionWaits.set(key,{signature:this.#revisionSignature(current),until:this.now()+(current.job.start-this.now()>600000?300000:60000)});if(this.revisionWaits.size>40)this.revisionWaits.delete(this.revisionWaits.keys().next().value);}
   }else this.revisionWaits.delete(key);
   if(controller.signal.aborted&&!this.revisions.has(key)&&JSON.stringify(this.store.entries().find(job=>job.key===key))===proposal.before)this.revisions.set(key,proposal);
   run.page?.close();this.active=null;this.emit('result',original,{...cleanReceipt(result,this.now()),readOnly:true});this.onChange();
  }
 }
 reserveCatalog(date,results){
  this.store.migrateEntryPolicies?.();if(!this.store.features().entry||date!==kstDate(this.now()))return;
  const selected=this.store.entrySites();
  const hmp=results.hmp;
  if(hmp?.stale===false&&hmp.pending!==true&&['ok','review'].includes(hmp.status)&&Number.isSafeInteger(hmp.checkedAt)&&hmp.checkedAt<=this.now()&&kstDate(hmp.checkedAt)===date){
   for(const old of this.store.entries(date).filter(j=>j.site==='hmp'&&j.hmpRepeatSchema===2&&j.status==='reserved')){
    if(this.#attempted(old))continue;
    const rows=hmp.events??[],matches=rows.filter(e=>sameEntryTarget(old,e)),eligible=rows.filter(e=>entrySchedule(e,kstInstant(date,'00:00'))&&e.time===old.time);
    const gone=hmp.coverage===true&&!matches.length,changed=matches.some(e=>e.time!==old.time||e.lectureEnded===true||['not_registered','closed'].includes(e.registrationStatus)),ambiguous=new Set(eligible.map(e=>this.store.entryKey(e))).size>1;
    if(gone||changed||ambiguous)this.store.updateEntry(old.key,{status:ambiguous?'ambiguous':changed&&matches.some(e=>e.lectureEnded)?'lecture_ended':'cancelled',nextAt:0,policyClosed:gone?'hmp_target_removed':ambiguous?'hmp_target_ambiguous':'hmp_target_changed'});
   }
  }
  for(const [site,result] of Object.entries(results)){
   if(!automaticEntrySite(site)||!selected.includes(site)||result.stale||result.pending||!['ok','review'].includes(result.status)||!Array.isArray(result.events))continue;
   const targets=this.store.bindIdentities(site,date,result.events);
   const hmpGroups=new Map();for(const event of result.events)if(site==='hmp'&&entrySchedule(event,this.now())){const ids=hmpGroups.get(event.time)??new Set();ids.add(this.store.entryKey(event));hmpGroups.set(event.time,ids);}
   for(const target of targets){
    const event=target.event,key=target.key??this.store.entryKey(event),prior=this.store.entries(date).find(j=>j.key===key);
    const registrationKnown=site==='doctorville'&&!target.blocked&&officialIdentity(event)&&
     result.events.filter(row=>sameEntryTarget(row,event)).length===1;
    const unavailable=registrationKnown&&['not_registered','closed'].includes(event.registrationStatus);
    if(prior){
     if(this.#conflict(prior)){this.revisions.delete(key);continue;}
     if(unavailable){
      if(prior.status==='reserved'&&prior.entryAttempted===false&&!this.#consumed(prior)){
       this.store.updateEntry(key,{status:event.registrationStatus==='closed'?'stopped':'not_registered',nextAt:0});
      }
      this.revisions.delete(key);continue;
     }
     if(registrationKnown&&event.registrationStatus==='registered')this.registrationConfirmed(event);
     const timing=entrySchedule(event,this.now()),peers=result.events.filter(e=>sameEntryTarget(event,e));
     if(!target.blocked&&site!=='doctorville'&&new Set(peers.map(e=>e.time)).size===1&&timing){const pair=attachCheckpoints(prior,{...event,...timing},this.now());if(pair)this.store.updateEntry(key,pair);}
     const proposal=this.#revision(this.store.entries(date).find(j=>j.key===key),results);
     if(proposal&&(this.revisions.has(key)||this.revisions.size<40))this.revisions.set(key,proposal);else this.revisions.delete(key);continue;
    }
    const job=createEntryJob(event,this.now());if(!job||site==='hmp'&&(target.blocked||hmpGroups.get(event.time)?.size!==1))continue;
    job.key=key;
    if(unavailable){
     if(event.registrationStatus==='not_registered')this.store.putEntry({...job,status:'not_registered',nextAt:0});
     continue;
    }
    if(target.blocked){job.status='ambiguous';job.identityBlock=target.blocked;job.scheduleUpdateReason=target.blocked;job.nextAt=0;}
    const reference=catalogEntryReference(event,results);if(reference?.status==='navigate')job.scheduleIdentity=detailIdentity(reference.url);
    this.store.putEntry(job);this.emit('scheduled',job,{status:job.status});this.#observe(job,'reservation_observed',{status:job.status});
    const proposal=this.#revision(job,results);if(proposal&&this.revisions.size<40)this.revisions.set(key,proposal);
   }
  }this.onChange();
 }
 recover(){
  for(const job of this.store.entries())if(['attempting','running'].includes(job.status)&&!dispatchedSlot(job))this.#finish(job,{status:'unknown',reason:'unknown_result',attempted:job.entryAttempted===true});
 }
 due(now=this.now(),excludeKey){
  if(this.medigateWatch&&!this.medigateWatch.current())this.#cancelMedigate();
  this.store.migrateEntryPolicies?.();
  const selected=this.store.entrySites().filter(this.entryAllowed);
  const all=this.store.entries(kstDate(now)),jobs=all.filter(job=>identityRunnable(job,all)&&selected.includes(job.site)&&job.status==='reserved');
  for(const job of jobs)if(now>job.deadline&&!this.revisions.has(job.key)&&!(this.active?.kind==='schedule'&&this.active.job.key===job.key)){
   // Only the native Hanmi ledger alone has a defined expiry path. #finish
   // records it as unknown, never as proof of a missed +25 click.
   if(dispatchedSlot(job)||legacyHmpOverlap(this.ledger,job)||job.site!=='hmp'&&this.#consumed(job))continue;
   this.#finish(job,{status:'expired',reason:'expired',attempted:false});
  }
  // The controller ticks again immediately when a worker returns. Don't
  // launch a worker that already has to yield to a site window or account.
  return nextIdentityEntry(this.store.entries(kstDate(now)),now,{date:kstDate(now),readyOnly:true,selected:selected.filter(site=>site!=='medigate'||!this.medigateWatch),excludeKey,
   available:job=>!this.isManualOpen(job.site)&&!this.#attempted(job)});
 }
 prepareDue(now=this.now()){
  if(!this.entryAllowed('hmp')||!this.store.entrySites().includes('hmp')||this.isManualOpen('hmp'))return null;
  const jobs=this.store.entries(kstDate(now));
  return jobs.find(job=>job.site==='hmp'&&job.status==='reserved'&&job.slot===0&&job.entryAttempted===false&&
   now>=job.prepAt&&now<job.start&&(job.prepNextAt??0)<=now&&validHmpCheckpoint(job)&&identityRunnable(job,jobs)&&!this.#attempted(job))??null;
 }
 #attempted(job,ticket){
  if(job.entryAttempted!==false||['attempting','clicked','complete','manual_clicked'].includes(job.status))return true;
  // The dispatcher's own synchronous reservation precedes beginDispatch.
  return dispatchedSlot(job)||!ticket&&this.ledger.entryRecorded(job,hmpLedgerSlot(job))||legacyHmpOverlap(this.ledger,job);
 }
 #conflict(job){
  return (job.status==='reserved'||job.entryAttempted===false&&!['attempting','clicked','complete','manual_clicked','cancelled','lecture_ended','stopped'].includes(job.status))&&this.#attempted(job);
 }
 #actions(job){
  if(!job||['cancelled','expired','lecture_ended'].includes(job.status)||this.#attempted(job))return;
  const scope=createHash('sha256').update(JSON.stringify([job.key,job.date,job.time,job.slot,job.start,job.due,job.deadline,
   job.scheduleRevision,job.status,job.entryOwner,job.receipt?.checkedAt,job.retries,this.contextEpoch(job.site),
   registrationKey(job),canonicalIdentity(job)])).digest('hex');
  const retry=automaticEntrySite(job.site)&&['login','busy','network','target_missing','button_missing','not_open','unknown'].includes(job.status)&&this.now()<=job.deadline;
  return {scope,manual:job.status!=='unknown',retry};
 }
 currentAction(key,scope){
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||typeof scope!=='string')return;
  const actions=this.#actions(this.store.entryByKey(key,kstDate(this.now())));
  return actions?.scope===scope?actions:undefined;
 }
 controlAction(key,scope,action){
  const actions=this.currentAction(key,scope);
  if(!actions)return false;
  if(action==='retry')return actions.retry&&this.retryJob(key);
  if(action==='manual')return actions.manual&&this.cancelJob(key,true);
  return action==='cancel'&&this.cancelJob(key);
 }
 cancelJob(key,manual=false){
  const job=this.store.entryByKey(key,kstDate(this.now()));
  if(!job||this.#attempted(job)||job.status==='cancelled'||manual&&job.status==='unknown')return false;
  if(this.active?.job.key===key){this.active.controller.abort();this.active.page?.close();}
  const status=manual?'manual_clicked':'cancelled';
  this.store.updateEntry(key,{status,...(manual?{entryAttempted:true}:{}),nextAt:0,attempts:attemptHistory(job),receipt:cleanReceipt({status,reason:status},this.now())});
  this.#observe(job,'state_observed',{status});this.onChange();return true;
 }
 manualCandidate(candidate){const keys=priorIdentityKeys(this.store.entries(candidate.date),candidate);if(keys.length!==1||!this.cancelJob(keys[0],true))return false;candidate.key=keys[0];return true;}
 #consumed(job){return this.ledger.consumed({site:job.site,kind:'entry',date:job.date,target:job.key,slot:hmpLedgerSlot(job),dueAt:job.due,deadline:job.deadline});}
 retryJob(key){
  const job=this.store.entries(kstDate(this.now())).find(row=>row.key===key);if(!job||!automaticEntrySite(job.site)||!validHmpCheckpoint(job)||this.#attempted(job)||this.active?.job.key===key||!identityRunnable(job,this.store.entries(job.date))||['running','lecture_ended'].includes(job.status)||this.now()>job.deadline)return false;
  if(job.status==='cancelled'){const row=this.catalog(job.date)[job.site];if(!row||row.stale||row.pending||!['ok','review'].includes(row.status))return false;const targets=(row.events??[]).filter(e=>e.date===job.date&&sameEntryTarget(job,e)&&e.time===job.time&&!e.historyOnly);if(targets.length!==1)return false;const candidate=rebookIdentity(job,targets[0],this.now());if(!candidate)return false;this.store.updateEntry(key,candidate);this.onChange();return true;}
  this.store.updateEntry(key,{status:'reserved',nextAt:Math.max(job.due,this.now()),retries:0});this.onChange();return true;
 }
 registrationConfirmed(target){
  const job=this.store.entries(target.date).find(row=>row.site===target.site&&row.date===target.date&&row.time===target.time&&sameEntryTarget(row,target));
  if(!job||job.date!==kstDate(this.now())||!this.store.features().entry||!this.store.entrySites().includes(job.site)||job.status!=='not_registered'||job.entryAttempted||this.now()>job.deadline)return false;
  const input={site:job.site,kind:'entry',date:job.date,target:job.key,slot:hmpLedgerSlot(job),dueAt:job.due,deadline:job.deadline};if(this.ledger.consumed(input))return false;
  return this.retryJob(job.key);
 }
 #finish(job,raw){
  const current=this.store.entries(job.date).find(row=>row.key===job.key);if(!automaticEntrySite(job.site)||!sameWorker(job,current)||!sameReceiptOwner(job,current)||current&&['cancelled','manual_clicked'].includes(current.status))return;
  // A crash can leave only the durable dispatch grant. It proves neither
  // a click nor a safe miss, so don't assert attempted:false on recovery.
  if(raw.attempted===false&&this.#consumed(job))raw={status:'unknown',reason:'unknown_result'};
  const now=this.now(),receipt=cleanReceipt({...raw,slot:job.slot,due:job.due},now),attempts=attemptHistory(job,receipt);
  const next=medigateCountConfirmed(job.site,receipt)?null:nextCheckpoint(job,receipt,now);if(next){this.store.updateEntry(job.key,{...next,attempts,receipt,executionFinishedAt:now});this.onChange();return;}
  if(job.site==='hmp'&&job.hmpRepeatSchema===2){
   const history=hmpHistory(job,{...receipt,attempted:raw.attempted},now),continueAllowed=!this.ledger.paused&&this.entryAllowed('hmp')&&this.store.features().entry&&this.store.entrySites().includes('hmp')&&!this.isManualOpen('hmp')&&raw.reason!=='scope_changed';
   const next=continueAllowed?nextHmpCheckpoint(job,{...receipt,status:raw.status??receipt.status},now,history):null;
   if(next){this.store.updateEntry(job.key,{...next,attempts,receipt,executionFinishedAt:now});this.onChange();return;}
   this.store.updateEntry(job.key,{hmpAttempts:history});
  }
  this.store.updateEntry(job.key,{status:receipt.status,receipt,attempts,executionFinishedAt:receipt.checkedAt,nextAt:0,entryAttempted:raw.attempted===true||job.entryAttempted===true});this.onChange();
 }
 #unexecuted(job,receipt){
  const current=this.store.entries(job.date).find(row=>row.key===job.key);if(!sameWorker(job,current)||['cancelled','manual_clicked','clicked','unknown'].includes(current.status)||this.#consumed(job))return;
  const now=this.now();
  if(job.site!=='hmp'&&['not_open','button_missing','target_missing','network','busy'].includes(receipt.status)&&job.retries<4){
   const nextAt=job.site==='doctorville'&&now<job.start-300000?job.start-300000:now+120000;
    if(nextAt<=job.deadline){const checked=cleanReceipt({...receipt,retryCount:job.retries+1},this.now());this.store.updateEntry(job.key,{status:'reserved',nextAt,retries:job.retries+1,receipt:checked,executionFinishedAt:checked.checkedAt,attempts:attemptHistory(job,checked),entryAttempted:false});
     const proposal=this.#revision(this.store.entries(job.date).find(row=>row.key===job.key));
     if(proposal&&(this.revisions.has(job.key)||this.revisions.size<40))this.revisions.set(job.key,proposal);
     this.emit('retry',job,checked);this.#observe(job,'retry_scheduled',{status:'reserved',retryCount:job.retries+1});this.onChange();return;}
  }
  this.#finish(job,{...receipt,attempted:false});
 }
 async preflight(key,target){
  const job=target?.job??this.store.entryByKey(key,kstDate(this.now()));
  if(!job||job.key!==key||!automaticEntrySite(job.site)||!validHmpCheckpoint(job)||!this.createInspectionPage||this.active||this.isManualOpen(job.site))return {ok:false,reason:'busy'};
  if(!canPreflightEntry(job)||this.#attempted(job))return {ok:false,reason:'duplicate_prevented'};
  const {selectionEpoch=this.store.selectionEpoch,accountEpoch=this.contextEpoch(job.site),ledgerEpoch=this.ledger.epoch}=target??{};
  const readOwner=()=>{
   if(job.date!==kstDate(this.now())||this.store.selectionEpoch!==selectionEpoch||this.contextEpoch(job.site)!==accountEpoch||this.ledger.epoch!==ledgerEpoch)return false;
   const current=this.store.entryByKey(key,job.date);
   return sameWorker(job,current)&&job.entryOwner===current.entryOwner&&registrationKey(job)===registrationKey(current)&&
    current.status===job.status&&canPreflightEntry(current)&&!this.#attempted(current);
  };
  const controller=new AbortController(),run={job,controller,page:null};
  const deadline=target?Math.min(target.deadline,job.start):Infinity;
  const currentRead=()=>!controller.signal.aborted&&this.now()<deadline&&readOwner();
  const checkRead=()=>{if(!currentRead())throw Error('cancelled');};
  if(!currentRead())return {ok:false,reason:'cancelled'};
  this.active=run;
  const began=this.now(),runId=randomUUID().replace(/-/g,'');let receipt,reply={},reads=0,trace,failed=false,saved=false;
  this.emit('preflight',job,{runId,status:'running',readOnly:true});this.onChange();
  try{
   trace=this.#trace(job,'preflight');checkRead();
   run.page=await this.createInspectionPage(job.site,controller.signal,{onDiagnostic:(phase,detail)=>{if(this.active===run&&!controller.signal.aborted)trace.event(phase,detail);}});
   checkRead();await run.page.load(siteById(job.site).url);
   let observedAt=this.now(),fingerprint='',stable=0,detailRead=false;
   // A loaded document can still be hydrating its catalog or redirecting to
   // login. Re-read only; never turn this observation into credential recovery.
   while(reads<21&&this.now()-observedAt<=8000){
    checkRead();
    await run.page.ready?.();
    checkRead();
    if(['login','provider'].includes(run.page.route)){reply={status:'login',reason:'login_required'};break;}
    try{reply=await run.page.call('pc-entry.js',[job,'preflight']);reads++;}
    catch(error){if(controller.signal.aborted)throw error;if(!['page_changed','navigation_changed'].includes(error.code??error.message))throw error;reply={status:'not_open',reason:'page_changed'};reads++;}
    checkRead();
    const next=JSON.stringify([reply.status,reply.reason,reply.targetMatched,reply.candidateCards,reply.titleMatches,reply.scheduleMatches,reply.entryControls]);
    trace.event('inspect',{...reply,readOnly:true,pageGeneration:run.page.version});
    stable=next===fingerprint?stable+1:1;fingerprint=next;
    if(!detailRead&&stable>=2&&job.site==='doctorville'&&reply.status==='target_missing'&&(canonicalIdentity(job)?reply.identityMatches:reply.titleMatches)>0&&reply.dateMissingCards===(canonicalIdentity(job)?reply.identityMatches:reply.titleMatches)){
     detailRead=true;const detail=await this.#catalogDetail(job,run.page,trace,checkRead);
     if(detail.reply){reply=detail.reply;break;}
     if(detail.used){observedAt=this.now();fingerprint='';stable=0;continue;}
    }
    if(['login','blocked','not_registered','lecture_ended'].includes(reply.status))break;
    if(stable>=2&&['ready','ambiguous'].includes(reply.status)||stable>=2&&reply.status==='not_open'&&reply.targetMatched===true)break;
    if(reads>=21||this.now()-observedAt>=8000)break;
    await this.sleep(400,controller.signal);
   }
   checkRead();
   receipt=cleanReceipt({...reply,status:reply.status==='ready'?'complete':reply.status,attempted:false,reads,elapsedMs:Math.max(0,this.now()-began)},this.now());
  }catch{
   failed=true;
   const cancelled=!currentRead();
   if(cancelled)reply={};
   receipt=cleanReceipt({status:cancelled?'cancelled':'network',reason:cancelled?'cancelled':'network_error',attempted:false},this.now());
  }finally{
   trace?.finish({...receipt,readOnly:true});
   try{
    // A scheduler interruption at the lecture start is itself a recordable cancellation.
    const interrupted=controller.signal.aborted&&receipt.status==='cancelled'&&readOwner();
    if(interrupted||currentRead())saved=this.store.updateEntry(job.key,{preflight:receipt,inspection:cleanEntryInspection({...reply,status:receipt.status==='complete'?'ready':receipt.status,reason:receipt.reason,readOnly:true},this.now())});
    const evidence=saved?{...receipt,dateMatches:reply?.dateMatches,timeMatches:reply?.timeMatches}:{status:'cancelled',reason:'cancelled',attempted:false};
    this.emit('result',job,{...evidence,runId,readOnly:true});
   }
   finally{run.page?.close();this.active=null;this.onChange();}
  }
  if(!saved||failed)return {ok:false,reason:saved?receipt.reason:'cancelled'};
  // Count only this read's committed receipt. The entry may still contain an older one.
  return target?{ok:true,receipt}:{ok:true};
 }
 async #counter(url,month,signal,allowed,limit){
  let reader;
  try{
   if(!allowed()||limit<=0)return null;
   reader=await this.createInspectionPage('medigate',signal);
   return await readMedigateCounter(reader,url,month,signal,allowed,limit);
  }catch{return null;}
  finally{reader?.close();}
 }
 async #medigateBaseline(job,page,signal,allowed,observedUrl){
  const month=job.date.slice(0,7),owner=this.medigateCounter.epoch(),saved=this.medigateCounter.page(month)||observedUrl;
  const current=()=>allowed()&&this.medigateCounter.allowed()&&this.medigateCounter.epoch()===owner;
  let url=saved;
  if(!url)try{url=await discoverMedigatePage(page,month,signal);}catch{}
  url ||= initialMedigatePage(month);
  if(!url||!current())return null;
  const count=await this.#counter(url,month,signal,current,Math.min(6000,job.deadline-this.now()));
  return count!==null&&current()?{count,url,month,owner}:null;
 }
 async #medigateResult(baseline,job,signal,allowed){
  const started=this.now(),deadline=Math.min(job.deadline,started+240000);
  const current=()=>allowed()&&this.medigateCounter.allowed()&&this.medigateCounter.epoch()===baseline.owner&&this.now()<deadline;
  for(const offset of [2000,200000,215000,230000]){
   if(started+offset>=deadline||!current())break;
   await this.sleep(Math.max(0,started+offset-this.now()),signal);
   if(!current())break;
   const count=await this.#counter(baseline.url,baseline.month,signal,current,Math.min(6000,deadline-this.now()));
   if(!current()||count===null||count<baseline.count)break;
   if(count>baseline.count)return {status:'complete',reason:'confirmed',attempted:true};
  }
  return {status:'unknown',reason:'provider_result_unconfirmed',attempted:true};
 }
 async run(job,{prepare=false}={}){
  if(this.active||job?.site==='medigate'&&this.medigateWatch||!automaticEntrySite(job?.site)||!this.entryAllowed(job.site)||!validHmpCheckpoint(job))return false;
  const controller=new AbortController(),run={job,kind:prepare?'prepare':'entry',controller,page:null};this.active=run;const began=this.now(),runId=randomUUID().replace(/-/g,'');let ticket=null,detached=false,dispatched=false,started=false,rescheduled=false,liveCatalogRead=false,receipt={status:'unknown',reason:'unknown_result'},adapter='auto-entry.js',trace;
  const emit=(phase,detail={})=>this.emit(phase,job,{runId,...detail});
  const ownerEpoch=this.ledger.epoch,selectionEpoch=this.store.selectionEpoch,accountEpoch=this.contextEpoch(job.site);
  const sameScope=()=>{
   const rows=this.store.entries(job.date),current=rows.find(j=>j.key===job.key),{paused,epoch}=this.ledger;
   const markers=current&&(dispatched?current.entryAttempted===true&&current.status==='attempting':!this.#attempted(current,ticket));
   return automaticEntrySite(job.site)&&this.entryAllowed(job.site)&&validHmpCheckpoint(job)&&!legacyHmpOverlap(this.ledger,job)&&!!markers&&sameWorker(job,current)&&!current.identityBlock&&!duplicateIdentityKeys(rows).has(job.key)&&!controller.signal.aborted&&!paused&&epoch===ownerEpoch&&this.store.selectionEpoch===selectionEpoch&&this.contextEpoch(job.site)===accountEpoch&&this.store.features().entry&&this.store.entrySites().includes(job.site)&&!['cancelled','manual_clicked','clicked','unknown','not_registered','stopped'].includes(current.status)&&job.date===kstDate(this.now())&&!this.store.failed;
  };
  const allowed=()=>sameScope()&&!this.isManualOpen(job.site);
  // Apply the original inspection window at each navigation and document
  // boundary. Settling a dispatched ticket still uses its own evidence rules.
  const windowFailure=()=>{
   const now=this.now();
   if(prepare?now>=job.start:now>job.deadline)return 'expired';
   return now-began>=45000?'time_limit':'';
  };
  const canInspect=()=>allowed()&&!windowFailure();
  const checkRead=()=>{
   if(!allowed())throw Error('scope_changed');
   const failure=windowFailure();
   if(failure)throw Error(failure);
   return true;
  };
  const canRecover=()=>!prepare&&!dispatched&&this.now()>=job.due&&sameScope()&&!windowFailure();
  let medigateDetail;
  const medigateDetailChanged=page=>medigateDetail&&parseOfficialIdentity('medigate',page.url)?.id!==medigateDetail.lectureIdentity.id;
  const nativeJob=()=>({...job,...medigateDetail,due:prepare&&job.site!=='hmp'?job.prepAt:job.due,deadline:prepare&&job.site!=='hmp'?job.start-1:job.deadline,...(liveCatalogRead?{requireDoctorDetail:true}:{}),...(job.site==='hmp'?{hmpRepeatSchema:2,hmpSlot:job.slot,...(prepare?{hmpPreparation:true}:{})}:{})});
  const finalize=()=>{
   const prepared=prepare&&receipt.status==='ready'&&receipt.targetMatched===true;
   if(prepared)receipt={...receipt,status:'complete',attempted:false};
   trace?.finish({...receipt,attempted:dispatched,readOnly:prepare});
   let diagnostics={};try{diagnostics=run.page?.diagnostics?.()??{};}catch{}
   emit('result',{...cleanReceipt({...receipt,attempted:dispatched,elapsedMs:Math.max(0,this.now()-began)},this.now()),readOnly:prepare,navigationBlocked:diagnostics.navigationBlocked,popupDenied:diagnostics.popupDenied,mainFrameFailures:diagnostics.mainFrameFailures});
   try{
    if(ticket&&dispatched)this.ledger.finish(ticket,medigateCountConfirmed(job.site,receipt)&&allowed()?'confirmed':'unknown',this.now());
    if(!started||rescheduled)return;
    const now=this.now();
    if(prepare){
     if(!allowed())return;
     const prepNextAt=prepared?job.start:Math.min(job.start,now+60000);
     this.store.updateEntry(job.key,{prepNextAt,preflight:cleanReceipt({...receipt,attempted:false},now)});
     if(receipt.status==='lecture_ended')this.#finish(job,receipt);
    }else if(dispatched){
     this.#finish(job,{...(allowed()?receipt:{status:'unknown',reason:'scope_changed'}),attempted:true,elapsedMs:Math.max(0,now-began)});
    }else if(allowed())this.#unexecuted(job,{...receipt,elapsedMs:Math.max(0,now-began)});
   }
   finally{run.page?.close();if(this.active===run)this.active=null;if(this.medigateWatch===run)this.medigateWatch=null;this.onChange();}
  };
  try{
   if(!allowed())return false;
   started=true;
   trace=this.#trace(job,prepare?'prepare':'entry');
   if(!prepare){this.store.updateEntry(job.key,{entryOwner:runId,lastStartedAt:began,executionVersion:BUILD_INFO.version,...(BUILD_INFO.sourceCommit?{sourceCommit:BUILD_INFO.sourceCommit}:{})});job.entryOwner=runId;}
   emit('start',{startedAt:began,delayMs:Math.max(0,began-job.due),readOnly:prepare});
   if(this.isManualOpen(job.site)){receipt={status:'busy',reason:'manual_view_open'};return false;}
   if(!prepare)this.store.updateEntry(job.key,{status:'running'});
   checkRead();
   run.page=await this.createPage(job.site,controller.signal,{purpose:'entry',canRecover,onDiagnostic:(phase,detail)=>{if(this.active===run&&!controller.signal.aborted)trace.event(phase,detail);}});
   const page=run.page;
   const load=async url=>{checkRead();await page.load(url);checkRead();};
   await load(siteById(job.site).url);
   let navigations=0,detailOpened=false,pcDetailRead=false,changeSignature='';
   let medigateEventUrl;
   if(job.site==='medigate'&&this.medigateCounter&&!this.medigateCounter.page(job.date.slice(0,7))){
    try{medigateEventUrl=await discoverMedigatePage(page,job.date.slice(0,7),controller.signal);}catch{}
   }
   // Keep the verified detail authoritative when the list still has an old
   // clock or omits the end time needed by a live recovery.
   if(job.site==='doctorville'&&!prepare&&job.scheduleIdentity){
    const reference=catalogEntryReference(job,this.catalog(job.date));
    if(reference?.status==='navigate'&&detailIdentity(reference.url)===job.scheduleIdentity){
     const detail=await this.#catalogDetail(job,page,trace,checkRead,reference);
     if(detail.reply){receipt=detail.reply;return false;}
     if(detail.used){pcDetailRead=true;detailOpened=true;navigations++;}
    }
   }
   while(canInspect()){
    if(['login','provider'].includes(page.route)){if(await page.resumeAfterLogin?.())continue;receipt={status:'login',reason:'login_required'};break;}
    if(medigateDetailChanged(page)){receipt={status:'blocked',reason:'detail_required'};break;}
    let reply=await page.call(pcDetailRead?'pc-entry.js':'auto-entry.js',[{...nativeJob(),detailOpened},'inspect'],{authorize:checkRead});
    checkRead();adapter=pcDetailRead?'pc-entry.js':'auto-entry.js';
    const obstacle=page.entryObstacle?.();if(obstacle?.status==='login'&&await page.resumeAfterLogin?.())continue;if(obstacle)reply=obstacle;
    const medigateLink=job.site==='medigate'&&reply.status==='navigate';
    // Doctorville's original reader can find an old clock in a title or end
    // time. Every result, including ready, must cross the strict PC reader.
    if(!pcDetailRead&&(job.site==='doctorville'||medigateLink||['medigate','keymedi','hmp','bluepharm'].includes(job.site)&&['target_missing','button_missing','ambiguous'].includes(reply.status))){
     checkRead();
     const supplement=await page.call('pc-entry.js',[nativeJob(),'inspect'],{authorize:checkRead});
     checkRead();
     emit('inspect',{...cleanReceipt(supplement,this.now()),reader:'pc',dateMatches:supplement.dateMatches,timeMatches:supplement.timeMatches,duplicateEquivalent:supplement.duplicateEquivalent});
     this.store.updateEntry(job.key,{inspection:cleanEntryInspection({...supplement,readOnly:false},this.now())});
     trace.event('inspect',{...supplement,reader:'pc',pageGeneration:page.version});
     if(job.site==='doctorville'&&!prepare&&!liveCatalogRead&&(canonicalIdentity(job)?supplement.identityMatches:supplement.titleMatches)>0&&supplement.dateMissingCards===(canonicalIdentity(job)?supplement.identityMatches:supplement.titleMatches)&&['target_missing','navigate'].includes(supplement.status)){
      const detail=await this.#catalogDetail(job,page,trace,checkRead);
      if(detail.reply){receipt=detail.reply;break;}
      if(detail.used){pcDetailRead=true;detailOpened=true;navigations++;continue;}
     }
     if(job.site==='doctorville'||medigateLink||supplement.status==='ready'){reply=supplement;adapter='pc-entry.js';}
     else if(['target_missing','button_missing'].includes(reply.status)&&supplement.status==='navigate'&&supplement.reason==='read_only'){reply=supplement;adapter='pc-entry.js';}
     else if(['target_missing','button_missing'].includes(reply.status)&&supplement.status==='target_missing'&&supplement.titleMatches>0){reply=supplement;adapter='pc-entry.js';}
    }
    if(job.site!=='doctorville'&&reply.status==='schedule_changed'&&reply.targetMatched===true&&reply.matchedTargets===1&&reply.observedDate===job.date){
     const signature=JSON.stringify([page.version,page.url,reply.observedTime]);
     if(signature!==changeSignature){changeSignature=signature;await this.sleep(400,controller.signal);continue;}
     const timing=entrySchedule({...job,time:reply.observedTime},kstInstant(job.date,'00:00'));
     const pair=timing&&attachCheckpoints({...job,status:'reserved',entryAttempted:false},{time:reply.observedTime,...timing},this.now());
     if(pair&&allowed()){this.store.updateEntry(job.key,pair);Object.assign(job,pair);if(job.nextAt>this.now()){rescheduled=true;receipt={status:'not_open',reason:'opens_later',attempted:false};break;}continue;}
    }else changeSignature='';
    receipt={...reply,reason:safeReason(reply.reason)};emit('inspect',{...cleanReceipt(receipt,this.now()),reader:adapter==='pc-entry.js'?'pc':'original'});
    trace.event('inspect',{...reply,reader:adapter==='pc-entry.js'?'pc':'original',pageGeneration:page.version});
    if(prepare)break;
    if(job.site==='doctorville'&&pcDetailRead&&!liveCatalogRead&&reply.status==='target_missing'&&reply.reason==='title_unmatched'&&reply.titleMatches===0&&doctorvilleDetailNavigation(siteById(job.site).url,page.url)){
     // A cached detail is a read hint, not a reason to keep reading a stale
     // identity. Re-read the original list once and use only its current exact
     // title/date/start and observed detail link. Never retry a submitted click.
     liveCatalogRead=true;pcDetailRead=false;detailOpened=false;
     if(++navigations>3){receipt={status:'blocked',reason:'policy_rejected'};break;}
     trace.event('target_open_requested',{status:'navigate',reason:'read_only',targetSource:'live_catalog',readOnly:true});
     await load(siteById(job.site).url);
     trace.event('target_open_response',{status:'detail_opened',targetSource:'live_catalog',readOnly:true});
     continue;
    }
    if(reply.status==='navigate'){
     const detail=job.site==='doctorville';
     if(++navigations>3||!navigable(job.site,reply.url)||detail&&(job.site!=='doctorville'||pcDetailRead||!doctorvilleDetailNavigation(page.url,reply.url)||job.scheduleIdentity&&!canonicalIdentity(job)&&detailIdentity(reply.url)!==job.scheduleIdentity)){receipt={status:'blocked',reason:'policy_rejected'};break;}
     if(detail){pcDetailRead=true;detailOpened=true;emit('open_detail',cleanReceipt(receipt,this.now()));}
     if(job.site==='medigate'){
      const observed=parseOfficialIdentity('medigate',reply.url),expected=officialIdentity(job),origin=new URL(page.url);
      if(pcDetailRead||adapter!=='pc-entry.js'||reply.reason!=='read_only'||!/^\/symposium\/?$/.test(origin.pathname)||origin.search||origin.hash||!observed||expected&&expected.id!==observed.id){receipt={status:'blocked',reason:'policy_rejected'};break;}
      medigateDetail={url:reply.url,lectureIdentity:observed};pcDetailRead=true;detailOpened=true;
      emit('open_detail',cleanReceipt(receipt,this.now()));
     }
     trace.event('target_open_requested',{status:'navigate'});
     await load(reply.url);
     if(medigateDetailChanged(page)&&!['login','provider'].includes(page.route)){
      receipt={status:'blocked',reason:'detail_required'};trace.event('target_open_response',receipt);break;
     }
     trace.event('target_open_response',{status:'detail_opened'});continue;
    }
    if(reply.status==='open_catalog'){
     if(detailOpened){receipt={status:'button_missing',reason:'no_target'};break;}
     checkRead();
     await page.call('auto-entry.js',[nativeJob(),'open_catalog'],{navigation:true,authorize:checkRead});await this.sleep(500,controller.signal);continue;
    }
    if(reply.status==='open_target'){
     emit('open_detail',cleanReceipt(receipt,this.now()));
     if(detailOpened){receipt={status:'button_missing',reason:'no_target'};break;}
     trace.event('target_open_requested',{status:'open_target'});checkRead();
     const opened=await page.call('auto-entry.js',[{...nativeJob(),detailOpened:false},'open_target'],{navigation:true,authorize:checkRead});
     trace.event('target_open_response',opened);detailOpened=true;if(job.site==='doctorville')pcDetailRead=true;await this.sleep(600,controller.signal);continue;
    }
    if(reply.status==='ready'){
     if(reply.targetMatched!==true){receipt={status:'ambiguous',reason:'no_target'};break;}
     if(job.entryClosesAt&&(!Number.isSafeInteger(reply.endsAt)||reply.endsAt<=this.now())){receipt={status:'lecture_ended',reason:'lecture_ended'};break;}
     const documentBinding=page.entryBinding?.();
     const baseline=job.site==='medigate'&&this.medigateCounter?
      await this.#medigateBaseline(job,page,controller.signal,canInspect,medigateEventUrl):null;
     checkRead();
     if(job.site==='medigate'&&this.medigateCounter&&!this.medigateCounter.allowed()){
      receipt={status:'blocked',reason:'site_wait',attempted:false};break;
     }
     const input={site:job.site,kind:'entry',date:job.date,target:job.key,slot:hmpLedgerSlot(job),dueAt:job.due,deadline:job.deadline};
     ticket=this.ledger.reserve(input,this.now());if(!ticket||!canInspect()||!this.ledger.beginDispatch(ticket,this.now())){receipt={status:'unknown',reason:'duplicate_prevented'};break;}
     this.store.updateEntry(job.key,{status:'attempting',entryAttempted:true});page.allowPopups(true);const before=page.version,beforeUrl=page.url;dispatched=true;
     page.armEntryDispatch?.({providerOnly:job.site==='medigate'&&!!this.medigateCounter});
     resourceCount('entryDispatches');emit('dispatch',{attempted:true,targetMatched:true});
     trace.event('click_requested',{attempted:true,targetMatched:true});
     let executed;
     try{executed=await page.call(adapter,[nativeJob(),'click'],{navigation:true,expectedDocument:documentBinding,authorize:()=>canInspect()&&this.ledger.snapshot().jobs[ticket.key]?.state==='attempting'&&this.ledger.epoch===ticket.epoch});}
     catch(error){if(!baseline||!allowed())throw error;executed={status:'unknown'};}
     trace.event('click_response',executed);
     receipt={...reply,status:executed.status==='clicked'?'clicked':'unknown',reason:executed.status==='clicked'?'clicked':'navigation_unconfirmed',attempted:true};
     if(job.site==='medigate'&&this.medigateCounter){
      if(!['clicked','unknown'].includes(executed.status)){receipt={...receipt,reason:safeReason(executed.reason)};break;}
      if(!baseline){receipt={...receipt,status:'unknown',reason:'provider_result_unconfirmed'};break;}
      run.current=()=>allowed()&&this.medigateCounter.allowed()&&this.medigateCounter.epoch()===baseline.owner;
      this.medigateWatch=run;this.active=null;detached=true;
      void this.#medigateResult(baseline,job,controller.signal,allowed).then(result=>{receipt={...receipt,...result};},
       ()=>{receipt={...receipt,status:'unknown',reason:'provider_result_unconfirmed'};}).finally(finalize).catch(()=>{try{this.ledger.setPaused(true);}catch{}});
      return true;
     }
     await this.sleep(800,controller.signal);receipt.navigationObserved=(page.version!==before||page.url!==beforeUrl)&&(allowedNavigation(job.site,page.url)||page.allowsEntryNavigation?.(page.url)===true);
     if(job.site==='doctorville'&&allowed()&&canonicalIdentity(job)&&page.doctorvilleArrival){
      const currentAttempt=()=>allowed()&&this.now()<=job.deadline&&this.ledger.snapshot().jobs[ticket.key]?.state==='attempting';
      try{
       const arrival=await page.doctorvilleArrival(job,currentAttempt,()=>currentAttempt()&&this.store.consumeDoctorvilleChannel(job));
       if(currentAttempt()&&['waiting_room','broadcast_room'].includes(arrival)){
        this.store.updateEntry(job.key,{doctorvilleArrival:arrival});
        receipt.navigationObserved=true;
       }
      }catch{/* The initial entry remains consumed even if its popup closed or changed. */}
     }
     trace.event('navigation_observed',{navigationObserved:receipt.navigationObserved,pageGeneration:page.version});
     if(job.site==='keymedi'&&receipt.status==='clicked'){
      receipt.playback=receipt.navigationObserved?'not_ready':'navigation_unconfirmed';
      const url=page.url,version=page.version;
      const current=()=>allowed()&&this.now()<=job.deadline&&page.url===url&&page.version===version&&allowedNavigation('keymedi',url);
      if(receipt.navigationObserved&&current())try{
       // Use only the existing post-click document and its original player.
       // These reads do not navigate, dispatch, or start playback.
       const check=mode=>page.call('auto-entry.js',[nativeJob(),mode],{authorize:current});
       if((await check('entry_probe')).status==='player_observed'&&current()){
        receipt.playerObserved=true;
        const sample=await check('playback_probe');
        if(sample.status==='playing_observed'&&current())receipt.playback='playing_observed';
        else if(sample.status==='not_checked'&&current()){
         await this.sleep(1200,controller.signal);
         if(current()&&(await check('playback_probe')).status==='playing_observed'&&current())receipt.playback='playing_observed';
        }
        trace.event('playback_observed',{status:receipt.playback});
       }
      }catch{/* The original entry remains consumed if the observation fails. */}
     }
     if(job.site==='hmp'){
      receipt.playback='navigation_unconfirmed';
      if(receipt.navigationObserved&&allowed()){const playback=await page.call('auto-entry.js',[nativeJob(),'playback_start']);receipt.playback=playback.status;await this.sleep(1200,controller.signal);if(allowed()){receipt.playback=(await page.call('auto-entry.js',[nativeJob(),'playback_probe'])).status;trace.event('playback_observed',{playback:receipt.playback});}}
     }
     break;
    }
    if(['login','blocked','ambiguous','invalid','lecture_ended','not_registered'].includes(reply.status))break;
    if(this.now()-began>=8000)break;await this.sleep(900,controller.signal);
   }
  }catch(error){
   const code=error.code??error.message;
   const status=dispatched?'unknown':controller.signal.aborted?'cancelled':code==='expired'?'expired':code==='scope_changed'?'unknown':['policy_rejected','site_wait'].includes(code)?'blocked':'network';
   receipt={status,reason:safeReason(controller.signal.aborted?'cancelled':code),attempted:dispatched};
  }
  finally{
   if(!detached)finalize();
  }
  return true;
 }
}
