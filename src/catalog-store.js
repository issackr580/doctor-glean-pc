import {resourceCount} from './resource-use.js';
import {readFileSync,statSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {SITES} from '../vendor/engine/core.js';
import {allowedNavigation,siteById} from './security.js';
import {validDocpleEvent} from './docple-policy.js';
import {kstInstant} from './schedule.js';
import {officialIdentity,identityInvalid} from './entry-identity.js';

const IDS=new Set(SITES.map(s=>s.id));
const STATUSES=new Set(['ok','review','login','blocked','error','cancelled','busy']);
const REASONS=new Set(['redirect_limit','connection_context_changed','site_wait','list_read','list_unconfirmed','login_required','credential_not_saved','credential_disabled','credential_unconfirmed','credential_wait','credential_confirmation','credential_rejected','security_check','network_error','time_limit','cancelled','manual_view_open','invalid_response','date_mismatch','navigation_changed','action_rejected','storage_error','suspended','entry_priority','application_exit']);
const MAX_BYTES=4_194_304;
const STOP_REASONS=new Set(['bluepharm_active_lists_read','bluepharm_active_lists_unconfirmed','doctorville_list_exhausted','hmp_list_exhausted','after_target_date','past_target_date','current_list_only','whodadoc_date_checked','selected_month_calendar','docple_list_exhausted']);
function inspectResult(raw){
 const d=raw?.diagnostics??raw?.inspection??{},out={stopReason:STOP_REASONS.has(d.stopReason)?d.stopReason:'unclassified',listStatus:['checked','read'].includes(d.listDetails?.status??d.listStatus)?d.listDetails?.status??d.listStatus:'unknown'};
 for(const key of ['rows','totalRows','undated','untimed','untitled','pages','expansions','unknown','reads','elapsedMs'])if(Number.isSafeInteger(d[key])&&d[key]>=0&&d[key]<=1000000)out[key]=d[key];
 if(['unexpected_route','reward_layout','unmatched_detail','card_fields'].includes(d.catalogIssue))out.catalogIssue=d.catalogIssue;
 if(typeof d.clientScriptChanged==='boolean')out.clientScriptChanged=d.clientScriptChanged;
 if(['provider','login','catalog','daily','lounge','brand','quiz','home','other'].includes(d.pageRole))out.pageRole=d.pageRole;
 if(['dns_error','offline','time_limit','certificate_error','load_failed','navigation_cancelled'].includes(d.failure))out.failure=d.failure;
 if(typeof d.calendarAgreement==='boolean')out.calendarAgreement=d.calendarAgreement;
 if(['after_target_date','past_target_date'].includes(d.dateBoundary))out.dateBoundary=d.dateBoundary;
 for(const key of ['currentListRead','startDatesRead','calendarChecked','calendarEmpty'])if(typeof d[key]==='boolean')out[key]=d[key];
 if(['checked','unconfirmed','waiting'].includes(d.calendarStatus))out.calendarStatus=d.calendarStatus;
 if(['selected_day_cell','complete_weekday_month','complete_weekday_grid','calendar_day_unconfirmed'].includes(d.calendarReason))out.calendarReason=d.calendarReason;
 if(/^\d{4}-\d{2}-\d{2}$/.test(d.calendarDate))out.calendarDate=d.calendarDate;
 if(/^\d{4}-\d{2}$/.test(d.calendarMonth))out.calendarMonth=d.calendarMonth;
 if(['intermd_cards','sem_tit','calendar_items','generic','docple_live_cards'].includes(d.cardLayout))out.cardLayout=d.cardLayout;
 for(const [key,source] of [['more','continuationMore'],['pagers','continuationPages']]){const n=d.continuation?.[key]??d[source];if(Number.isSafeInteger(n)&&n>=0&&n<=1000)out[source]=n;}
 const ambiguous=d.continuation?.ambiguous??d.continuationAmbiguous;if(typeof ambiguous==='boolean')out.continuationAmbiguous=ambiguous;
 return out;
}
function scopeOf(inspection,coverage,site,date){
 if(site==='bluepharm'&&inspection.stopReason==='bluepharm_active_lists_read'&&inspection.listStatus==='checked')return 'ongoing_recruiting';
 if(site==='docple'&&coverage&&inspection.stopReason==='docple_list_exhausted'&&inspection.listStatus==='checked'&&inspection.unknown===0)return 'list_checked';
 if(coverage&&['doctorville_list_exhausted','hmp_list_exhausted'].includes(inspection.stopReason)&&inspection.listStatus==='checked')return 'list_checked';
 if(coverage&&inspection.stopReason==='whodadoc_date_checked'&&inspection.listStatus==='checked')return 'date_range_checked';
 if(coverage&&inspection.calendarAgreement===true&&inspection.unknown===0)return 'calendar_checked';
 if(coverage&&inspection.dateBoundary===inspection.stopReason&&['after_target_date','past_target_date'].includes(inspection.stopReason))return 'date_range_checked';
 if(['dtalks','bluepharm'].includes(site)&&coverage&&(site==='bluepharm'||inspection.stopReason==='selected_month_calendar')&&inspection.calendarChecked===true&&inspection.calendarStatus==='checked'&&inspection.calendarDate===date&&inspection.calendarMonth===date.slice(0,7))return 'calendar_checked';
 const fields=inspection.rows>0&&inspection.undated===0&&inspection.untimed===0&&inspection.untitled===0;
 if(fields&&inspection.currentListRead===true&&inspection.stopReason==='current_list_only'&&(site==='hmp'&&inspection.listStatus==='read'||site==='intermd'&&inspection.cardLayout==='intermd_cards'))return 'current_list_checked';
 if(fields&&site==='bluepharm'&&inspection.startDatesRead===true&&inspection.cardLayout==='sem_tit'&&inspection.continuationMore===0&&inspection.continuationPages===0&&inspection.continuationAmbiguous===false)return 'current_list_checked';
 return inspection.stopReason==='current_list_only'?'current_page':'unconfirmed';
}
const validDate=date=>{try{kstInstant(date,'00:00');return true;}catch{return false;}};
const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const finishedList=(status,reason)=>['ok','review'].includes(status)&&['list_read','list_unconfirmed'].includes(reason);

function cleanEvent(site,date,event){
 if(!event||event.site!==site||event.date!==date||typeof event.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(event.time)||typeof event.title!=='string')return null;
 const title=event.title.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim();
 if(!title||title.length>800)return null;
 if(identityInvalid(event))return null;
 const lectureIdentity=officialIdentity(event);
 let url='';
 if(event.url){
  if(!allowedNavigation(site,event.url)||!siteById(site).hosts.includes(new URL(event.url).hostname))return null;
  const parsed=new URL(event.url);
  for(const key of [...parsed.searchParams.keys()])if(/token|auth|session|password|email|code|ticket/i.test(key))parsed.searchParams.delete(key);
  parsed.hash='';url=parsed.href;
 }
 if(site==='docple'&&!validDocpleEvent(event))return null;
 const id=site==='docple'?String(event.id):typeof event.id==='string'&&/^[a-f0-9]{64}$/.test(event.id)?event.id:sha(JSON.stringify([site,date,event.time,title,String(event.id??'').slice(0,2000)]));
 const out={site,date,time:event.time,title,id,url,advanced:event.advanced===true};
 if(lectureIdentity)out.lectureIdentity=lectureIdentity;
 if(['doctorville','hmp','docple'].includes(site)){
  out.registrationStatus=['registered','not_registered','closed','unknown'].includes(event.registrationStatus)?event.registrationStatus:'unknown';
  out.lectureEnded=event.lectureEnded===true;
  if(site!=='doctorville')out.hmpWatchAvailable=event.hmpWatchAvailable===true;
 }
 return out;
}

export function sanitiseResult(site,date,raw,now=Date.now()){
 if(!IDS.has(site)||!validDate(date)||!Number.isSafeInteger(now)||now<0)throw Error('invalid_catalog_request');
 const valid=raw&&typeof raw==='object'&&Array.isArray(raw.events)&&raw.events.length<=500;
 let status=valid&&STATUSES.has(raw.status)?raw.status:'review';
 let reason=REASONS.has(raw?.reason)?raw.reason:status==='ok'?'list_read':status==='login'?'login_required':status==='blocked'?'security_check':'list_unconfirmed';
 let rejected=0;const seen=new Set(),events=[],docpleRows=new Map(),docpleConflicts=new Set();
 if(valid)for(const row of raw.events){
  const event=cleanEvent(site,date,row);
  if(!event){rejected++;continue;}
  if(site==='docple'){const signature=JSON.stringify([event.date,event.time,event.title,event.registrationStatus]),old=docpleRows.get(event.id);if(old&&old!==signature)docpleConflicts.add(event.id);else docpleRows.set(event.id,signature);}
  const key=JSON.stringify([event.id,event.date,event.time,event.title]);
  if(!seen.has(key)){events.push(event);seen.add(key);}
 }
 if(docpleConflicts.size){rejected+=docpleConflicts.size;for(let i=events.length-1;i>=0;i--)if(docpleConflicts.has(events[i].id))events.splice(i,1);}
 if(!valid||rejected){status='review';reason='invalid_response';}
 events.sort((a,b)=>a.time.localeCompare(b.time)||a.title.localeCompare(b.title));
 const finished=finishedList(status,reason),coverage=valid&&finished&&raw.coverage===true,inspection=inspectResult(raw);
 return {site,date,status,reason,coverage,scope:finished?scopeOf(inspection,coverage,site,date):'unconfirmed',inspection,events,checkedAt:now,stale:false};
}

function persist(file,data){
 const raw=JSON.stringify(data,null,2)+'\n';if(Buffer.byteLength(raw)>MAX_BYTES)throw Error('catalog_unavailable');
 mkdirSync(dirname(file),{recursive:true,mode:0o700});const temporary=file+'.'+randomUUID()+'.tmp';let fd;
 try{fd=openSync(temporary,'wx',0o600);writeFileSync(fd,raw,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(temporary,file);}
 finally{if(fd!==undefined)try{closeSync(fd);}catch{}try{unlinkSync(temporary);}catch{}}
}

function validate(data){
 if(!data||data.schemaVersion!==1||Object.keys(data).sort().join('|')!=='schemaVersion|selected|snapshots'||!Array.isArray(data.selected)||!data.selected.length||data.selected.length>10||data.selected.some(id=>!IDS.has(id))||new Set(data.selected).size!==data.selected.length||!data.snapshots||typeof data.snapshots!=='object'||Array.isArray(data.snapshots)||Object.keys(data.snapshots).length>8)return false;
 for(const [date,snapshot] of Object.entries(data.snapshots)){
  if(!validDate(date)||snapshot?.date!==date||!snapshot.results||typeof snapshot.results!=='object'||Array.isArray(snapshot.results)||Object.keys(snapshot.results).length>10)return false;
  for(const [site,row] of Object.entries(snapshot.results)){
   if(!IDS.has(site)||row?.site!==site||row.date!==date||!STATUSES.has(row.status)||!REASONS.has(row.reason)||typeof row.coverage!=='boolean'||typeof row.stale!=='boolean'||!Number.isSafeInteger(row.checkedAt)||row.checkedAt<0||!Array.isArray(row.events)||row.events.length>500)return false;
   if(row.events.some(event=>!cleanEvent(site,date,event)))return false;
  }
 }
 return true;
}

export class CatalogStore{
 #file;#commit;#data;
 constructor(file,{commit=persist}={}){
  this.#file=file;this.#commit=commit;this.#data={schemaVersion:1,selected:['doctorville','keymedi'],snapshots:{}};
  try{
   if(statSync(file).size>MAX_BYTES)throw Error('catalog_unavailable');
   const data=JSON.parse(readFileSync(file,'utf8'));if(!validate(data))throw Error('catalog_unavailable');
   // Saved files are still projected to the same allowlist before returning.
   this.#data={schemaVersion:1,selected:[...data.selected],snapshots:{}};
   for(const [date,snapshot] of Object.entries(data.snapshots)){
    const results={};for(const [site,row] of Object.entries(snapshot.results)){
     const clean=sanitiseResult(site,date,row,row.checkedAt);clean.stale=row.stale;
     if(Number.isSafeInteger(row.previousCheckedAt))clean.previousCheckedAt=row.previousCheckedAt;
     if(site==='dtalks'&&row.lastFailure&&REASONS.has(row.lastFailure.reason)&&Number.isSafeInteger(row.lastFailure.checkedAt))clean.lastFailure={reason:row.lastFailure.reason,checkedAt:row.lastFailure.checkedAt,inspection:inspectResult(row.lastFailure)};
     results[site]=clean;
    }
    this.#data.snapshots[date]={date,results};
   }
  }catch(error){if(error.code!=='ENOENT')throw Error('catalog_unavailable');}
 }
 #save(next){try{this.#commit(this.#file,next);this.#data=next;}catch{throw Error('catalog_unavailable');}}
 selected(){return [...this.#data.selected];}
 select(ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>10||ids.some(id=>!IDS.has(id))||new Set(ids).size!==ids.length)throw Error('invalid_selection');
  const next=clone(this.#data);next.selected=[...ids];this.#save(next);
 }
 view(date){if(!validDate(date))throw Error('invalid_date');return clone(this.#data.snapshots[date]??{date,results:{}});}
 siteStatuses(date){
  if(!validDate(date))throw Error('invalid_date');
  const results=this.#data.snapshots[date]?.results??{};
  return Object.fromEntries(Object.entries(results).map(([id,{status,checkedAt}])=>[id,{status,checkedAt}]));
 }
 record(site,date,raw,now=Date.now()){
  const fresh=sanitiseResult(site,date,raw,now),old=this.#data.snapshots[date]?.results[site];
  // A normal partial list can replace older rows. A failed read can also
  // report "review", but cannot establish that unseen lectures disappeared.
  const finishedRead=finishedList(fresh.status,fresh.reason);
  if(site==='dtalks'){
   if(['login','blocked','error','review'].includes(fresh.status)&&!fresh.coverage)fresh.lastFailure={reason:fresh.reason,checkedAt:fresh.checkedAt,inspection:fresh.inspection};
   else if(old?.lastFailure)fresh.lastFailure=clone(old.lastFailure);
  }
  // A partial month grid may contain genuine rows while omitting other sessions.
  // Only a completed, date-bound inventory can retire a cached Dtalks row.
  if(site==='dtalks'&&old?.events.length){
   const d=raw?.diagnostics,proof=d?.dtalksSchedule;
   const starts=[...new Set(fresh.events.map(e=>e.time))].sort();
   const authoritative=raw.done===true&&finishedRead&&fresh.scope==='calendar_checked'&&fresh.coverage&&
    d?.calendarDate===date&&d.calendarMonth===date.slice(0,7)&&d.stopReason==='selected_month_calendar'&&
    d.calendarChecked===true&&d.calendarStatus==='checked'&&d.calendarEmpty===(fresh.events.length===0)&&
    proof?.schemaVersion===1&&proof.targetDate===date&&proof.unresolvedRows===0&&Array.isArray(proof.starts)&&
    starts.length===proof.starts.length&&starts.every((time,index)=>time===proof.starts[index]);
   if(!authoritative){
    const same=e=>JSON.stringify([e.time,e.title]),seen=new Set(fresh.events.map(same));
    const retained=old.events.filter(e=>!seen.has(same(e)));
    if(retained.length){
     fresh.events=[...fresh.events,...clone(retained)].sort((a,b)=>a.time.localeCompare(b.time)||a.title.localeCompare(b.title));
     if(fresh.events.length>500)fresh.events=clone(old.events);
     fresh.stale=true;fresh.previousCheckedAt=old.previousCheckedAt??old.checkedAt;
     fresh.coverage=false;fresh.scope='unconfirmed';
    }
   }
  }
  // An interrupted read may contain just the first page. Keep unobserved
  // same-day rows for display while treating the combined list as stale.
  if(!finishedRead&&fresh.events.length&&old?.events.length&&!fresh.stale){
   const identity=event=>event.lectureIdentity?JSON.stringify(event.lectureIdentity):event.id;
   const seen=new Set(fresh.events.map(identity));
   const retained=old.events.filter(event=>!seen.has(identity(event)));
   if(retained.length){
    const combined=[...fresh.events,...clone(retained)];
    fresh.events=(combined.length<=500?combined:clone(old.events)).sort((a,b)=>a.time.localeCompare(b.time)||a.title.localeCompare(b.title));
    fresh.stale=true;fresh.previousCheckedAt=old.previousCheckedAt??old.checkedAt;
    fresh.coverage=false;fresh.scope='unconfirmed';
   }
  }
  const verifiedEmpty=finishedRead&&(fresh.scope==='ongoing_recruiting'||fresh.coverage&&(fresh.status==='ok'||['list_checked','date_range_checked','calendar_checked'].includes(fresh.scope)));
  if(!fresh.events.length&&!verifiedEmpty&&old?.events.length){fresh.events=clone(old.events);fresh.stale=true;fresh.previousCheckedAt=old.previousCheckedAt??old.checkedAt;}
  const next=clone(this.#data);next.snapshots[date]??={date,results:{}};next.snapshots[date].results[site]=fresh;
  const keep=new Set([date,...Object.keys(next.snapshots).filter(day=>day!==date).sort().reverse().slice(0,7)]);
  for(const day of Object.keys(next.snapshots))if(!keep.has(day))delete next.snapshots[day];
  try{this.#save(next);}
  catch(error){
   // Never publish uncommitted rows. Invalidate the old result now and include
   // that fact in the next successful save, even if it is for a different site.
   if(old)Object.assign(old,{status:'error',reason:'storage_error',stale:true,coverage:false,scope:'unconfirmed',
    previousCheckedAt:old.previousCheckedAt??old.checkedAt});
   throw Object.assign(error,{code:'catalog_unavailable'});
  }
  resourceCount('catalogResults');if(fresh.coverage&&!fresh.stale)resourceCount('catalogComplete');return clone(fresh);
 }
 diagnostics(date){return Object.values(this.view(date).results).map(({site,status,reason,coverage,scope,inspection,checkedAt,stale,events,lastFailure})=>({...lastFailure&&{lastFailure},site,status,reason,coverage,scope,inspection,checkedAt,stale,eventCount:events.length}));}
}
