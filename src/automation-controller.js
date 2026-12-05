import {automaticEntrySite} from './entry-support.js';
import {dailyTicket} from './task-ticket.js';
import {PcOptions} from './pc-options.js';
import {SurveyRunner} from './survey-runner.js';
import {dirname,join} from 'node:path';
import {WorkflowStore} from './workflow-store.js';
import {DailyRunner} from './daily-runner.js';
import {DoctorvilleQuizRunner} from './doctorville-quiz-runner.js';
import {EntryRunner} from './entry-runner.js';
import {LoungeRunner} from './lounge-runner.js';
import {DAILY_TASKS} from './automation-policy.js';
import {kstDate,kstInstant,nextLoungePreparation} from './schedule.js';
import {MorningSchedule} from './morning-schedule.js';
export class AutomationController{
 constructor({file,ledger,createPage,createInspectionPage,isManualOpen,catalog,catalogBusy,queueCatalog,yieldCatalog,morningRecoverySites=()=>null,morningCatalogQueued=()=>false,networkOnline=()=>true,onChange=()=>{},onEvent=()=>{},onError=()=>{},now=Date.now,traceEntry,observeEntry,medigateCounter,entryContextEpoch=()=>0,dataEnabledAt=()=>0,executionAllowed=()=>true,followupAllowed=()=>true,surveyAllowed=()=>false,surveyContext=()=>'',notifySurvey,options=new PcOptions(join(dirname(file),'pc-options-v1.json'))}){
  Object.assign(this,{ledger,createPage,isManualOpen,catalog,catalogBusy,queueCatalog,yieldCatalog,morningRecoverySites,morningCatalogQueued,networkOnline,onChange,onError,now,dataEnabledAt,executionAllowed,followupAllowed});this.store=new WorkflowStore(file,{now,policyConsumed:j=>Object.values(ledger.snapshot().jobs).some(r=>r.site==='hmp'&&r.target===j.key&&r.slot===j.slot&&r.dueAt===j.due)});this.options=options;this.active=null;this.pendingDaily=[];this.followupReads=[];this.pendingReadOnly=true;this.closed=false;
  this.morning=new MorningSchedule(join(dirname(file),'morning-schedule-v1.json'));this.store.recover();
  const common={ledger,store:this.store,createPage,createInspectionPage,isManualOpen,onChange:()=>{onChange();},onEvent,now};
  this.quiz=new DoctorvilleQuizRunner(common);
  this.daily=new DailyRunner({...common,quiz:this.quiz,shouldYield:()=>this.allowed()&&!!(this.entry.due(this.now())||this.entry.revisionDue())});
  this.survey=new SurveyRunner({file:join(dirname(file),'surveys-v1.json'),options,allowed:()=>true,onChange,now,
   canRead:()=>!this.sleeping&&this.allowed()&&!isManualOpen?.('doctorville')&&surveyAllowed(),context:surveyContext,
   catalog:date=>this.catalog(date).doctorville,jobs:date=>this.store.entries(date),createPage:createInspectionPage,notify:notifySurvey});
  this.daily.taskSelected=key=>this.options.snapshot().dailyKeys.includes(key);
  this.entry=new EntryRunner({...common,catalog,traceEntry,observeEntry,medigateCounter,contextEpoch:entryContextEpoch});this.entry.recover();this.lounge=new LoungeRunner(common);
  this.rearm();this.timer=setInterval(()=>this.tick(),250);this.timer.unref();
 }
 allowed(){return !this.closed&&this.executionAllowed()&&!this.ledger.snapshot().paused&&!this.store.failed&&!this.options.failed;}
 get busy(){return !!this.active||this.daily.busy||this.entry.busy||this.lounge.busy;}
 rearm(){this.boundary=this.now();this.morningAt=this.morning.next(this.now());this.loungeAt=nextLoungePreparation(this.now());}
 snapshot(){return {features:this.store.features(),entrySites:this.store.entrySites(),automaticEntrySites:this.store.entrySites().filter(automaticEntrySite),today:this.store.day(),entries:this.store.entries(),surveys:this.survey.snapshot(),surveySettings:this.survey.settings(),surveyStorageUnavailable:!!this.survey.failed,daily:this.daily.snapshot(),preflight:this.preflightProgress,active:this.active??'',queuedDaily:[...this.pendingDaily],nextMorning:this.store.features().morning?this.morningAt:0,nextLounge:this.store.features().lounge?this.loungeAt:0,storageUnavailable:this.store.failed||this.options.failed};}
 diagnostics(){return {...this.store.diagnostics(),storageUnavailable:this.store.failed||this.options.failed,surveys:this.survey.snapshot({diagnostics:true}),quizFuses:this.quiz.fuses.summary(),daily:this.daily.snapshot(),preflight:this.preflightProgress,active:this.active??'',queuedDaily:[...this.pendingDaily],nextMorning:this.morningAt,nextLounge:this.loungeAt};}
 setFeature(key,value){this.store.setFeature(key,value);if(!value){if(key==='entry')this.entry.cancel();if(key==='lounge')this.lounge.cancel();if(['dailyClaim','quizAuto','brand'].includes(key))this.daily.cancel();}this.rearm();if(key==='entry'&&value)this.entry.reserveCatalog(kstDate(this.now()),this.catalog(kstDate(this.now())));this.onChange();this.tick();}
 setEntrySites(ids){this.store.setEntrySites(ids);this.onChange();this.tick();}
 setSurveySettings(settings){this.survey.setSettings(settings);}
 async preflightEntry(key){
  if(this.closed||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||this.busy||this.catalogBusy())return {ok:false,reason:'busy'};
  this.active='preflight';this.onChange();
  try{return await this.entry.preflight(key);}
  finally{this.active=null;this.onChange();this.tick();}
 }
 async preflightUpcoming(){
  if(this.closed||this.busy||this.catalogBusy())return {ok:false,reason:'busy'};
  const now=this.now(),date=kstDate(now),keys=this.store.entries(date).filter(job=>automaticEntrySite(job.site)&&job.status==='reserved'&&job.start>now&&this.store.entrySites().includes(job.site)).sort((a,b)=>a.start-b.start).slice(0,40).map(job=>job.key);
  const controller=new AbortController();this.preflightBatch=controller;this.active='preflight';
  const timer=setTimeout(()=>{controller.abort();this.entry.cancel();},120000);timer.unref?.();
  const progress={running:true,total:keys.length,completed:0,skipped:0,ready:0,waiting:0,login:0,unresolved:0,reason:'running'};this.preflightProgress=progress;this.onChange();
  try{
   for(const key of keys){
    if(this.closed||controller.signal.aborted||kstDate(this.now())!==date||this.now()-now>=120000){progress.reason='cancelled';break;}
    // The normal scheduler cancels an active read. Also yield between pages,
    // before it can schedule another read ahead of an already due entry.
    if(this.allowed()&&this.store.features().entry&&this.entry.due(this.now())){progress.reason='entry_priority';break;}
    const result=await this.entry.preflight(key);
    if(controller.signal.aborted){progress.reason='cancelled';break;}
    if(result.ok){
     progress.completed++;const receipt=this.store.entries(date).find(job=>job.key===key)?.preflight;
     if(receipt?.status==='complete')progress.ready++;
     else if(receipt?.status==='not_open'&&receipt.targetMatched===true)progress.waiting++;
     else if(receipt?.status==='login')progress.login++;
     else progress.unresolved++;
    }else progress.skipped++;
    this.onChange();
   }
   if(progress.reason==='running')progress.reason='finished';
   return {ok:true};
  }finally{clearTimeout(timer);progress.running=false;this.preflightBatch=null;this.active=null;this.onChange();this.tick();}
 }
 requestDaily({readOnly=false,keys=DAILY_TASKS.map(task=>task.key)}={}){
  if(!readOnly&&!this.allowed())return {ok:false,reason:'paused'};
  if(readOnly&&this.pendingDaily.length&&!this.pendingReadOnly){this.followupReads=[...new Set([...this.followupReads,...keys])];this.onChange();return {ok:true};}
  if(!readOnly&&this.pendingDaily.length&&this.pendingReadOnly){this.followupReads=[...new Set([...this.followupReads,...this.pendingDaily])];this.pendingDaily=[];}
  this.pendingDaily=[...new Set([...this.pendingDaily,...keys])];this.pendingReadOnly=readOnly;this.onChange();this.tick();return {ok:true};
 }
 quick(morningAt){
  if(!this.allowed())return {ok:false,reason:'paused'};
  const date=kstDate(this.now());
  if(morningAt!==undefined)this.queueCatalog(date,morningAt);
  this.requestDaily();
  if(morningAt===undefined)this.queueCatalog(date,undefined,{userInitiated:true});
  return {ok:true};
 }
 catalogStarted(date,requestedAt,{morningRecovery=false}={}){
  const row=this.store.day(date).morning;
  if(!requestedAt||row?.catalogRequestedAt!==requestedAt||row.status==='cancelled')return;
  const now=this.now();
  if(!row.catalogStartedAt||morningRecovery&&!row.catalogResumeAt){
   this.store.record(date,'morning',{...row,catalogStartedAt:row.catalogStartedAt??now,...(morningRecovery?{catalogResumeAt:row.catalogResumeAt??now}:{})});
  }
 }
 cancelMorningCatalog(){
  const date=kstDate(this.now()),row=this.store.day(date).morning;
  if(row?.catalogRequestedAt&&(!row.catalogChecked||this.morningRecoverySites(date,row)?.length))this.store.record(date,'morning',{...row,status:'cancelled',reason:'cancelled'});
 }
 catalogSiteFinished(result){
  if(this.closed||!result||result.date!==kstDate(this.now()))return;
  this.entry.reserveCatalog(result.date,{[result.site]:result});
 }
 catalogFinished(date,ids,state,requestedAt,{morningRecovery=false,siteResultsApplied=false}={}){
  if(this.closed||date!==kstDate(this.now())||state.reason!=='finished')return;
  const results=this.catalog(date);
  if(!siteResultsApplied)this.entry.reserveCatalog(date,Object.fromEntries(ids.filter(id=>results[id]).map(id=>[id,results[id]])));
  if(ids.includes('doctorville'))this.survey.seed(date,results.doctorville);
  const morning=this.store.day(date).morning;
  if(morning?.catalogRequestedAt===requestedAt&&requestedAt&&morning.catalogStartedAt&&morning.status!=='cancelled'){
   const incomplete=(this.morningRecoverySites(date,morning)?.length??0)>0;
   const status=morning.dailyChecked?(incomplete?'unknown':'complete'):morning.status==='running'?'running':'unknown';
   this.store.record(date,'morning',{...morning,catalogFinishedAt:this.now(),catalogChecked:!incomplete,status,reason:incomplete?'list_unconfirmed':'finished'});
   if(!incomplete)this.finishedMorningCatalogAt=requestedAt;
  }
  if(!morningRecovery&&ids.includes('doctorville')&&this.allowed()&&this.store.features().quizAuto&&!this.ledger.consumed(dailyTicket({site:'doctorville',kind:'quiz'},date,0,this.now()))&&!['complete','wrong'].includes(this.store.day(date).quizAuto?.status)&&!this.pendingDaily.includes('doctorville:quiz'))this.requestDaily({keys:['doctorville:quiz']});
  this.onChange();this.tick();
 }
 manualOpened(site){this.daily.manualOpened(site);this.entry.manualOpened(site);this.lounge.manualOpened(site);if(site==='doctorville')this.survey.cancel();}
 cancel(reason='cancelled'){this.preflightBatch?.abort();this.pendingDaily=[];this.followupReads=[];this.pendingReadOnly=true;this.daily.cancel(reason);this.entry.cancel();this.lounge.cancel();this.survey.cancel();this.onChange();}
 suspended(){this.sleeping=true;this.cancel('suspended');this.rearm();}
 resumed(){this.sleeping=false;this.rearm();this.survey.rearm();this.tick();}
 async #work(kind,work,{priority=false}={}){
  if(this.active)return;this.active=kind;this.onChange();
  try{if(priority)this.yieldCatalog();await work();}
  catch(error){try{this.ledger.setPaused(true);}catch{}this.onError(error);}
  finally{this.active=null;this.onChange();if(!this.closed){queueMicrotask(()=>this.tick());}}
 }
 tick(){
  if(this.closed||this.sleeping||!this.executionAllowed())return;
  try{
   const now=this.now(),features=this.store.features();
   if(this.surveySeedDate!==kstDate(now)){this.surveySeedDate=kstDate(now);this.survey.seed(kstDate(now),this.catalog(kstDate(now)).doctorville);}
   const entry=this.allowed()&&features.entry?this.entry.due(now,this.active==='schedule'?this.entry.active?.job.key:undefined):null;
   const loungeDue=this.allowed()&&features.lounge&&now>=this.loungeAt&&now<this.loungeAt+60000+20000&&!this.store.day(kstDate(now)).lounge;
   if(this.active){
    if((entry||loungeDue||this.entry.revisionDue())&&this.active==='daily'&&!this.daily.claimPending)this.daily.cancel('entry_priority');
    if(entry&&this.active==='lounge')this.lounge.cancel();
    if((entry||loungeDue||this.entry.revisionDue())&&['survey','survey_reminder'].includes(this.active))this.survey.cancel();
    if(entry&&this.active==='prepare'||(entry||loungeDue)&&['preflight','schedule'].includes(this.active)){this.preflightBatch?.abort();this.entry.cancel();}return;
   }
   if(entry){
    const revision=!this.catalogBusy()&&this.entry.revisionDue(entry.key);
    if(revision)this.#work('schedule',()=>this.entry.reviseSchedule(revision.key));
    else this.#work('entry',()=>this.entry.run(entry),{priority:true});return;
   }
   if(loungeDue){const at=this.loungeAt;this.loungeAt=nextLoungePreparation(now+1000);this.#work('lounge',()=>this.lounge.run(kstDate(at),at),{priority:true});return;}
   if(features.lounge&&now>this.loungeAt+80000)this.loungeAt=nextLoungePreparation(now);
   if(this.allowed()&&features.morning&&this.morningAt&&now>=this.morningAt&&(this.networkOnline()||now>=kstInstant(kstDate(this.morningAt),'08:40'))){
    const date=kstDate(this.morningAt),missed=this.morningAt<=this.dataEnabledAt()||now>=kstInstant(date,'08:40');this.morningAt=this.morning.next(Math.max(now,kstInstant(date,'08:40')));
    if(!this.store.day(date).morning){this.store.record(date,'morning',{status:missed?'missed':'running',reason:missed?'missed':'scheduled',...(!missed?{catalogRequestedAt:now}:{})});if(!missed)this.quick(now);}
   }
   if(this.catalogBusy())return;
   if(this.allowed()&&features.morning&&this.networkOnline()){
    const date=kstDate(now),morning=this.store.day(date).morning;
    const at=morning?.catalogRequestedAt;
    if(at&&this.finishedMorningCatalogAt!==at&&!morning.catalogResumeAt&&morning.status!=='cancelled'&&!this.morningCatalogQueued(date,at)){
     const ids=this.morningRecoverySites(date,morning);
     if(ids?.length&&this.queueCatalog(date,at,{morningRecovery:true,ids}))return;
     if(ids?.length===0){
      if(!morning.catalogChecked)this.store.record(date,'morning',{...morning,catalogChecked:true,catalogFinishedAt:now,status:morning.dailyChecked?'complete':morning.status,reason:'finished'});
      this.finishedMorningCatalogAt=at;
     }
    }
   }
   const prep=this.allowed()&&features.entry?this.entry.prepareDue(now):null;
   if(prep){this.#work('prepare',()=>this.entry.run(prep,{prepare:true}));return;}
   const revision=this.allowed()&&features.entry?this.entry.revisionDue():null;
   if(revision){this.#work('schedule',()=>this.entry.reviseSchedule(revision.key));return;}
   if(!this.pendingDaily.length&&!this.followupReads.length&&this.allowed()&&features.dailyClaim&&this.options.snapshot().dailyKeys.includes('intermd:quiz')){
    const date=kstDate(now),quiz=this.store.day(date).daily['intermd:quiz'],due=this.morning.quizDue(date);
    if(due>this.dataEnabledAt()&&now>=due&&now<kstInstant(date,'08:20')&&quiz?.status==='scheduled'&&quiz.checkedAt<kstInstant(date,'08:00')&&this.followupAllowed()){
     const job={...dailyTicket({site:'intermd',kind:'quiz'},date,96,now),dueAt:due,deadline:kstInstant(date,'08:20')-1};
     if(!this.ledger.consumed(job)){
      const ticket=this.ledger.reserve(job,now);
      if(ticket&&this.ledger.beginDispatch(ticket,now)){
       this.#work('daily',async()=>{try{await this.daily.run(['intermd:quiz'],{readOnly:true});}finally{this.ledger.finish(ticket,'unknown',this.now());}});return;
      }
     }
    }
   }
   if(!this.pendingDaily.length&&this.followupReads.length){this.pendingDaily=this.followupReads;this.followupReads=[];this.pendingReadOnly=true;}
   if(this.pendingDaily.length){
    const keys=this.pendingDaily;this.pendingDaily=[];const readOnly=this.pendingReadOnly;this.pendingReadOnly=true;
    if(!readOnly&&!this.allowed())return;
    this.#work('daily',async()=>{
     const result=await this.daily.run(keys,{readOnly});
     if(result.reason==='entry_priority'){this.pendingDaily=[...new Set([result.key,...result.remaining,...this.pendingDaily])];this.pendingReadOnly=readOnly;}
     const morning=this.store.day().morning;
     if(!readOnly&&morning?.status==='running'&&result.reason!=='entry_priority'){
      const dailyChecked=result.reason==='finished';
      const catalogIncomplete=!morning.catalogChecked&&!!morning.catalogFinishedAt;
      const status=!dailyChecked||catalogIncomplete?'unknown':morning.catalogChecked?'complete':'running';
      this.store.record(kstDate(this.now()),'morning',{...morning,dailyChecked,status,reason:dailyChecked&&catalogIncomplete?'list_unconfirmed':result.reason});
     }
    });return;
   }
   const survey=this.survey.due(now);
   if(survey)this.#work(survey.phase,()=>this.survey.run(survey));

  }catch(error){try{this.ledger.setPaused(true);}catch{}this.onError(error);}
 }
 close(){this.closed=true;clearInterval(this.timer);this.cancel();}
}
