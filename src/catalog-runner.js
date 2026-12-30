import {boundedWork} from './async-work.js';
import {initialSettings} from '../vendor/engine/core.js';
import {kstDate,kstInstant} from './schedule.js';
import {DoctorvilleApplicationRefresh,doctorvilleApplicationPageSignature} from './doctorville-applications.js';

const PROFILES=initialSettings().profiles;
const LOGIN_OUTCOMES={
 not_saved:['login','credential_not_saved'],disabled:['login','credential_disabled'],
 already_submitted:['login','credential_unconfirmed'],unknown:['login','credential_unconfirmed'],
 login_required:['login','credential_unconfirmed'],pending:['login','credential_unconfirmed'],stale:['login','credential_unconfirmed'],
 probe_unready:['login','credential_unconfirmed'],busy:['login','credential_wait'],
 cooldown:['login','credential_wait'],daily_limit:['login','credential_wait'],
 manual:['blocked','credential_confirmation'],challenge:['blocked','credential_confirmation'],
 blocked:['blocked','credential_confirmation'],rejected:['blocked','credential_rejected'],
 storage_error:['review','storage_error'],storage_unavailable:['review','storage_error'],
 network_error:['review','network_error'],time_limit:['review','time_limit'],cancelled:['review','cancelled'],
};
const REASONS=new Set(['redirect_limit','connection_context_changed','network_error','time_limit','cancelled','invalid_response','date_mismatch','navigation_changed','action_rejected','storage_error','suspended','entry_priority','application_exit','site_wait']);
function waitingForDtalksCalendar(id,date,reply){
 const calendar=reply.diagnostics;
 return id==='dtalks'&&reply.status==='loading'&&reply.coverage===true&&!reply.events.length&&
  calendar?.stopReason==='selected_month_calendar'&&calendar.calendarStatus==='waiting'&&calendar.calendarDate===date;
}
const boundCatalog=(promise,signal,ms)=>boundedWork(promise,signal,ms,(code,error)=>{
 const safe=code==='network_error'&&REASONS.has(error?.code)?error.code:code;
 return Object.assign(Error(safe),{code:safe,...(['dns_error','offline','time_limit','certificate_error','load_failed','navigation_cancelled'].includes(error?.failure)?{failure:error.failure}:{})});
});
function wait(ms,signal){return new Promise(resolve=>{
 if(signal.aborted){resolve();return;}
 const abort=()=>{clearTimeout(timer);resolve();};
 const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
 signal.addEventListener('abort',abort,{once:true});
});}

/** Host-owned bounded collection. No page result may schedule a submit task. */
export class CatalogRunner{
 constructor({online=()=>true,context=()=>0,gate,store,createPage,isManualOpen=()=>false,recoverLogin=async()=>false,prepareCollection=async()=>{},nativeRead=async()=>null,onResult=()=>{},onStoredResult=()=>{},onChange=()=>{},now=Date.now,sleep=wait,elapsed=()=>performance.now()}){
  Object.assign(this,{online,context,gate,store,createPage,isManualOpen,recoverLogin,prepareCollection,nativeRead,onResult,onStoredResult,onChange,now,sleep,elapsed});this.active=null;this.last={running:false,date:kstDate(now()),site:'',reason:'idle'};
  this.doctorvilleRefresh=new DoctorvilleApplicationRefresh();
 }
 suspend(){this.sleeping=true;if(this.active)this.active.interrupted=true;}
 resume(){this.sleeping=false;}
 snapshot(){return structuredClone(this.last);}
 remainingSites(){const run=this.active;return run?run.ids.slice(run.completed).filter(run.accountCurrent):[];}
 quickResumeOptions(){
  const run=this.active;
  if(!run)return {};
  const remaining=this.remainingSites().filter(id=>run.quickRecoveryCurrent(id));
  const quickRecoverySites=remaining.filter(id=>run.quickSites.has(id));
  const userInitiatedSites=remaining.filter(id=>run.userSites.has(id));
  return {quickRecoverySites,...(userInitiatedSites.length?{userInitiatedSites}:{}),
   observedQuickSites:remaining.filter(id=>run.startedQuick.has(id))};
 }
 get fullDoctorvilleApplications(){return this.active?.fullDoctorvilleApplications===true;}
 #publish(run,extra={}){
  if(this.active!==run)return;
  this.last={running:true,date:run.date,site:run.site,completed:run.completed,total:run.ids.length,reason:'reading',...extra};
  this.onChange(this.snapshot());
 }
 #owns(run){return this.active===run&&!run.controller.signal.aborted;}
 #partial(run){
  if(!run.site||!run.accountCurrent(run.site))return;
  return run.lastRead?.events?.length?run.lastRead:run.partialRead;
 }
 cancel(reason='cancelled'){
  const run=this.active;if(!run)return;
  if(!REASONS.has(reason))reason='cancelled';
  this.active=null;run.controller.abort();try{run.page?.close();run.page=null;}catch{}
  try{
   const partial=this.#partial(run);
   for(const id of run.ids.slice(run.completed))this.store.record(id,run.date,{...(id===run.site?partial:null),status:'cancelled',coverage:false,events:id===run.site?partial?.events??[]:[],reason},this.now());
  }catch{
   // A failed cancellation record must not prevent the caller from stopping other workers.
   reason='storage_error';
  }finally{
   this.last={running:false,date:run.date,site:run.site,reason,completed:run.completed,total:run.ids.length};this.onChange(this.snapshot());
  }
 }
 async start(date,ids,{fullDoctorvilleApplications=false,quickRecoverySites=[],userInitiatedSites=[],observedQuickSites=[],accountCurrent=()=>true,quickRecoveryCurrent=()=>true}={}){
  const today=kstDate(this.now()),max=kstDate(kstInstant(today,'00:00')+7*86_400_000);
  kstInstant(date,'00:00');
  if(date<today||date>max||!Array.isArray(ids)||!ids.length||ids.length>10||ids.some(id=>!Object.hasOwn(PROFILES,id))||new Set(ids).size!==ids.length)throw Error('invalid_catalog_request');
  if(this.active)throw Error('collection_busy');
  const run={date,ids:[...ids],quickSites:new Set(quickRecoverySites),userSites:new Set(userInitiatedSites),startedQuick:new Set(observedQuickSites),accountCurrent,quickRecoveryCurrent,fullDoctorvilleApplications,controller:new AbortController(),site:'',completed:0,page:null,lastRead:null,began:this.elapsed(),deadline:this.now()+720000};
  this.active=run;this.#publish(run);
  try{
   for(const id of run.ids){
    if(!this.#owns(run))return;
    if(kstDate(this.now())!==today){this.cancel('date_mismatch');return;}
    if(this.now()>=run.deadline||this.elapsed()-run.began>=720_000){this.cancel(this.sleeping?'suspended':!this.online()?'connection_context_changed':'time_limit');return;}
    run.site=id;run.lastRead=null;run.partialRead=null;this.#publish(run);
    if(this.isManualOpen(id)){this.store.record(id,date,{status:'busy',reason:'manual_view_open',events:[]},this.now());run.completed++;continue;}
    const profile={...PROFILES[id],networkPatienceMs:45000},began=this.elapsed();let previous=null,recoveryAttempted=false,timedOut=false,partialOwner,dtalksRecheckDeferred=false;
    const wallDeadline=this.now()+Math.min(720000-(this.elapsed()-run.began),({keymedi:240000,hmp:180000}[id]??150000));
    const remaining=()=>Math.min(run.deadline-this.now(),wallDeadline-this.now(),720000-(this.elapsed()-run.began),({keymedi:240000,hmp:180000}[id]??150000)-(this.elapsed()-began));
    const siteController=new AbortController(),abortSite=()=>siteController.abort(),siteTimer=setTimeout(()=>{timedOut=true;siteController.abort();},Math.max(1,remaining()));
    siteTimer.unref?.();run.controller.signal.addEventListener('abort',abortSite,{once:true});
    try{
     const checkWait=()=>{if(this.gate&&!this.gate.allowed(id))throw Object.assign(Error(),{code:'site_wait'});};
     let checkpoint=null,applicationOwner;
     const applicationPages=new Map(),applicationSignatures=[];
     const assertCurrent=()=>{
      if(!this.#owns(run)||!accountCurrent(id)||this.isManualOpen(id))throw Object.assign(Error(),{code:'cancelled'});
      if(siteController.signal.aborted||remaining()<=0)throw Object.assign(Error(),{code:'time_limit'});
      if(kstDate(this.now())!==today)throw Object.assign(Error(),{code:'date_mismatch'});
      checkWait();
     };
     const ready=async()=>{
      while(this.sleeping||!this.online()){
       run.interrupted=true;
       if(siteController.signal.aborted||!this.#owns(run)||remaining()<=0)throw Object.assign(Error(),{code:'time_limit'});
       await this.sleep(Math.min(300,remaining()),siteController.signal);
      }
      assertCurrent();
      if(!run.interrupted)return false;
      run.interrupted=false;
      if(run.page&&(!checkpoint||checkpoint.owner!==this.context(id)||!await run.page.canContinue?.(checkpoint.document)))throw Object.assign(Error(),{code:'connection_context_changed'});
      assertCurrent();
      if(checkpoint&&checkpoint.owner!==this.context(id))throw Object.assign(Error(),{code:'connection_context_changed'});
      if(this.sleeping||!this.online()||run.interrupted)return ready();
      // Keep the open date and any completed recheck. Time spent offline is
      // not evidence that an empty calendar finished loading.
      if(checkpoint?.waitingForEmptyCalendar&&previous)previous={...previous,calendarSignature:'',calendarObserved:0,calendarReads:0};
      return true;
     };
     let retried=false;
     const retryRead=async owner=>{
      if(retried||remaining()<=2000||
         this.context(id)!==owner||!quickRecoveryCurrent(id))return false;
      retried=true;
      await this.sleep(2000,siteController.signal);
      await ready();checkQuickOwner();
      return this.context(id)===owner&&quickRecoveryCurrent(id);
     };
     const readNative=async()=>{
      await ready();
      const owner=this.context(id);
      const current=()=>this.#owns(run)&&remaining()>0&&!run.interrupted&&!this.sleeping&&this.online()&&
       kstDate(this.now())===today&&!this.isManualOpen(id)&&accountCurrent(id)&&this.context(id)===owner;
      const result=await this.nativeRead(profile,date,siteController.signal,{remainingMs:remaining(),current});
      const interrupted=run.interrupted;
      await ready();
      if(result?.restricted)throw Object.assign(Error(),{code:'site_wait'});
      if(id==='docple'&&current()&&(result?.abandoned||interrupted)&&await retryRead(owner))return readNative();
      if(result?.abandoned||interrupted||!current())throw Object.assign(Error(),{code:'cancelled'});
      if(result?.done===true){
       const saved=this.store.record(id,date,result,this.now());
       this.onStoredResult(saved);return true;
      }
      return false;
     };
     const userInitiated=run.quickSites.has(id),tracked=userInitiated||run.userSites.has(id);
     const checkQuickOwner=()=>{if(tracked&&!quickRecoveryCurrent(id))throw Object.assign(Error(),{code:'cancelled'});};
     await ready();checkQuickOwner();
     const resuming=tracked&&run.startedQuick.has(id);
     if(userInitiated)run.startedQuick.add(id);
     const prepared=resuming?null:await boundCatalog(this.prepareCollection(id,siteController.signal,{userInitiated}),siteController.signal,remaining());
     recoveryAttempted=resuming||prepared?.recoveryHandled===true;
     let recoveryOutcome=prepared?.status;
     await ready();checkQuickOwner();
     if(await readNative()){run.completed++;this.#publish(run);continue;}
     if(remaining()<=0)throw Object.assign(Error(),{code:'time_limit'});
     await ready();run.page=await this.createPage(profile,siteController.signal);
     if(!this.#owns(run)){run.page?.close();return;}
     await ready();
     const openOwner=this.context(id);
     try{
      await boundCatalog(run.page.open(),siteController.signal,remaining());
     }catch(error){
      // These readers already tried the original login page after a failed GET.
      if(['dtalks','whodadoc'].includes(id))throw error;
      if(error.code!=='network_error'||!['dns_error','offline','time_limit','load_failed'].includes(error.failure))throw error;
      run.page.close();run.page=null;
      if(!await retryRead(openOwner))throw error;
      run.page=await this.createPage(profile,siteController.signal);
      await ready();checkQuickOwner();
      if(this.context(id)!==openOwner)throw error;
      await boundCatalog(run.page.open(),siteController.signal,remaining());
     }
     let confirmCatalogSession=prepared?.confirmCatalogSession;
     for(let step=0;step<240&&this.#owns(run);step++){
      if(kstDate(this.now())!==today)throw Object.assign(Error(),{code:'date_mismatch'});
      if(this.elapsed()-run.began>720_000||this.elapsed()-began>({keymedi:240_000,hmp:180_000}[id]??150_000))throw Object.assign(Error(),{code:'time_limit'});
      if(this.isManualOpen(id))throw Object.assign(Error(),{code:'cancelled'});
      await ready();checkQuickOwner();const before=run.page.checkpoint?.(),owner=this.context(id);const reply=await run.page.read(date,previous);
      if(!this.#owns(run))return;
      if(kstDate(this.now())!==today){this.cancel('date_mismatch');return;}
      if(this.elapsed()-run.began>720_000||this.elapsed()-began>({keymedi:240_000,hmp:180_000}[id]??150_000))throw Object.assign(Error(),{code:'time_limit'});
      if(!reply||typeof reply!=='object'||!Array.isArray(reply.events))throw Object.assign(Error(),{code:'invalid_response'});
      if(run.interrupted||this.sleeping||!this.online()){await ready();continue;}
      assertCurrent();checkQuickOwner();
      // The original reader asks for one empty-calendar reload at about 45s.
      // Give the same document one final read for late cards before replacing it.
      if(id==='dtalks'&&!dtalksRecheckDeferred&&before?.url&&reply.action?.kind==='navigate'&&reply.action.url===before.url&&
       previous?.emptyReloaded!==true&&reply.state?.emptyReloaded===true&&!reply.events.length&&remaining()>3000){
       dtalksRecheckDeferred=true;
       await this.sleep(3000,siteController.signal);continue;
      }
      // The reader can report 'loading' while discovering the webinar menu
      // on a fully loaded home document. Check before its first navigation.
      if(confirmCatalogSession&&(reply.status!=='loading'||run.page.checkpoint?.())){
       if(!['blocked','login'].includes(reply.status)){
        const confirmed=await boundCatalog(run.page.whodadocSessionAuthenticated(),siteController.signal,remaining());
        await ready();checkQuickOwner();
        if(confirmed&&this.context(id)===owner)confirmCatalogSession();
       }
       confirmCatalogSession=null;
      }
      if(['doctorville','keymedi'].includes(id)&&reply.done&&(reply.status==='blocked'||reply.status==='review'&&reply.diagnostics?.catalogIssue)){
       if(id==='doctorville')this.doctorvilleRefresh.invalidate();
       // Leave the last known list for display only. Do not schedule from an
       // incomplete layout or reuse a previous application signature.
       this.store.record(id,date,{...reply,events:[],coverage:false},this.now());
       break;
      }
      if(id==='doctorville'&&owner===this.context(id)){
       if(applicationOwner!==owner){applicationOwner=owner;applicationPages.clear();applicationSignatures.length=0;}
       const pageIndex=reply.state?.pages;
       if(Number.isSafeInteger(pageIndex)&&pageIndex>=0&&pageIndex<=8&&Array.isArray(reply.applicationRows)&&reply.applicationRows.length<=500) {
        applicationPages.set(pageIndex,reply.applicationRows);
       }
       if(pageIndex===applicationSignatures.length&&reply.applicationContinuation){
        applicationSignatures.push(doctorvilleApplicationPageSignature(reply.applicationRows,reply.applicationContinuation));
        const boundary=this.doctorvilleRefresh.reuse({owner,now:this.now(),date,signatures:applicationSignatures,forced:fullDoctorvilleApplications});
        if(boundary){
         const diagnostics={...reply.diagnostics,stopReason:boundary,dateBoundary:boundary,currentListRead:true};
         const saved=this.store.record(id,date,{...reply,status:'review',done:true,coverage:true,diagnostics},this.now());
         this.onStoredResult(saved);
         this.onResult(saved,[],{reused:true});
         break;
        }
       }
      }
      if(reply.status==='login'){
       if(!recoveryAttempted){
        recoveryAttempted=true;
        if(tracked)run.startedQuick.add(id);
        run.page.close();run.page=null;
        this.#publish(run,{reason:'recovering_login'});
        const result=await boundCatalog(this.recoverLogin(id,siteController.signal),siteController.signal,remaining());
        if(!this.#owns(run))return;
        await ready();checkQuickOwner();
        recoveryOutcome=result?.status;
        if(result===true||recoveryOutcome==='authenticated'){
         recoveryOutcome='login_required';
         if(id==='docple'&&await readNative())break;
         run.page=await this.createPage(profile,siteController.signal);
         this.#publish(run);assertCurrent();
         await boundCatalog(run.page.open(),siteController.signal,remaining());previous=null;continue;
        }
       }
       if(recoveryOutcome==='site_wait')throw Object.assign(Error(),{code:'site_wait'});
       const [status,reason]=Object.hasOwn(LOGIN_OUTCOMES,recoveryOutcome)?LOGIN_OUTCOMES[recoveryOutcome]:['login',reply.reason];
       this.store.record(id,date,{...reply,status,reason,events:reply.events.length?reply.events:run.partialRead?.events??[]},this.now());
       if(id==='doctorville')this.doctorvilleRefresh.invalidate();
       break;
      }
      const after=run.page.checkpoint?.();
      const waiting=waitingForDtalksCalendar(id,date,reply);
      const waitingResumable=waiting&&reply.diagnostics.dtalksSchedule?.unresolvedRows===0;
      checkpoint=reply.state&&!reply.action&&(waitingResumable||!['loading','login','blocked'].includes(reply.status))&&
       before&&after&&before.url===after.url&&before.version===after.version&&owner===this.context(id)?{document:after,owner,waitingForEmptyCalendar:waitingResumable}:null;
      if(reply.status==='blocked'&&!reply.events.length&&run.partialRead?.events.length){
       this.store.record(id,date,{...reply,events:run.partialRead.events},this.now());
       break;
      }
      previous=reply.state??previous;run.lastRead=reply;
      if(reply.events.length){run.partialRead=reply;partialOwner=owner;}
      this.#publish(run,{observed:Math.min(reply.events.length,400)});
      if(reply.done===true){
       const saved=this.store.record(id,date,reply,this.now());
       if(owner===this.context(id)){
        this.onStoredResult(saved);
        const pageCount=reply.state?.pages;
        const pages=Array.isArray(reply.applicationRows)&&applicationOwner===owner?Array.from(applicationPages.values()):[];
        const complete=id==='doctorville'&&saved?.coverage===true&&!saved.stale&&saved.scope==='list_checked'&&
         Number.isSafeInteger(pageCount)&&pages.length===pageCount+1;
        const checkedAt=id==='doctorville'?this.doctorvilleRefresh.finish({owner,now:this.now(),signatures:applicationSignatures,pages,complete}):0;
        this.onResult(saved,pages.flat(),{complete,checkedAt});
       }
       break;
      }
      if(reply.action){await ready();checkpoint=null;}
      if(reply.action&&!await run.page.act(reply.action,previous))throw Object.assign(Error(),{code:'action_rejected'});
      if(!this.#owns(run))return;
      if(step===239)throw Object.assign(Error(),{code:'time_limit'});
      const delay=reply.action?700:waiting?3000:1000;
      await this.sleep(Math.min(delay,remaining()),siteController.signal);
     }
    }catch(error){
     if(!this.#owns(run))return;
     if(id==='doctorville')this.doctorvilleRefresh.invalidate();
     // Do not retry a failed commit as a network error or dispatch the unsaved rows.
     if(error?.code==='catalog_unavailable')throw error;
     const timedOutReason=this.sleeping?'suspended':!this.online()?'network_error':'time_limit';
     const reason=timedOut||error.code==='time_limit'?timedOutReason:REASONS.has(error.code)?error.code:'network_error';
     const failure=reason==='network_error'&&!this.online()?'offline':error.failure;
     const partial=this.#partial(run);
     const saved=this.store.record(id,date,{...partial,status:'review',coverage:false,reason,events:partial?.events??[],diagnostics:{...(partial?.diagnostics??{}),failure}},this.now());
     if(partial?.events?.length&&partialOwner===this.context(id))this.onStoredResult(saved);
    }finally{clearTimeout(siteTimer);run.controller.signal.removeEventListener('abort',abortSite);siteController.abort();try{run.page?.close();}catch{}run.page=null;}
    if(!this.#owns(run))return;
    run.completed++;this.#publish(run);
   }
  }catch{
   if(this.#owns(run))this.last={running:false,date,site:run.site,reason:'storage_error',completed:run.completed,total:ids.length};
  }finally{
   if(this.active===run){
    this.active=null;try{run.page?.close();}catch{}
    if(this.last.running)this.last={running:false,date,site:'',reason:'finished',completed:run.completed,total:ids.length};
    this.onChange(this.snapshot());
   }
  }
 }
}
