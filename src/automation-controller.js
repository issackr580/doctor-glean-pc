import {loungeReport} from './lounge-settings.js';
import {automaticEntrySite} from './entry-support.js';
import {upcomingPreflight} from './execution-presentation.js';
import {dailyTicket} from './task-ticket.js';
import {PcOptions} from './pc-options.js';
import {SurveyRunner} from './survey-runner.js';
import {dirname,join} from 'node:path';
import {WorkflowStore} from './workflow-store.js';
import {DailyRunner} from './daily-runner.js';
import {DoctorvilleQuizRunner} from './doctorville-quiz-runner.js';
import {EntryRunner} from './entry-runner.js';
import {LoungeRunner} from './lounge-runner.js';
import {DAILY_TASKS,dailyTaskEnabled,taskByKey} from './automation-policy.js';
import {kstDate,kstInstant,nextLoungePreparation} from './schedule.js';
import {IntermdFollowupSchedule} from './morning-schedule.js';
export class AutomationController{
 #dailyDate;
 #dailyEpoch;
 #automaticReads=[];
 #cancelledBatches=0;
 #surveySettingsFailed=false;
 #preflight;
 constructor({file,ledger,permitted=()=>true,createPage,createInspectionPage,isManualOpen,catalog,catalogBusy,queueCatalog,yieldCatalog,onChange=()=>{},onEvent=()=>{},onError=()=>{},now=Date.now,traceEntry,observeEntry,medigateCounter,entryContextEpoch=()=>0,dataEnabledAt=()=>0,executionAllowed=()=>true,followupAllowed=()=>true,surveyAllowed=()=>false,surveyContext=()=>'',notifySurvey,options=new PcOptions(join(dirname(file),'pc-options-v1.json'))}){
  Object.assign(this,{ledger,permitted,createPage,isManualOpen,catalog,catalogBusy,queueCatalog,yieldCatalog,onChange,onError,now,dataEnabledAt,executionAllowed,followupAllowed});this.store=new WorkflowStore(file,{now,policyConsumed:j=>Object.values(ledger.snapshot().jobs).some(r=>r.site==='hmp'&&r.target===j.key&&r.slot===j.slot&&r.dueAt===j.due)});this.options=options;this.active=null;this.pendingDaily=[];this.followupReads=[];this.closed=false;
  this.quizSchedule=new IntermdFollowupSchedule(join(dirname(file),'morning-schedule-v1.json'));this.store.recover();
  const common={ledger,store:this.store,createPage,createInspectionPage,isManualOpen,onChange:()=>{onChange();},onEvent,now};
  this.quiz=new DoctorvilleQuizRunner(common);
  this.daily=new DailyRunner({...common,quiz:this.quiz,shouldYield:()=>this.allowed()&&this.store.features().entry&&!!(this.entry.due(this.now())||this.entry.revisionDue())});
  this.survey=new SurveyRunner({file:join(dirname(file),'surveys-v1.json'),options,allowed:()=>true,onChange,now,
   canRead:()=>!this.sleeping&&this.allowed()&&permitted('doctorville:survey')&&!isManualOpen?.('doctorville')&&surveyAllowed(),context:surveyContext,
   catalog:date=>this.catalog(date).doctorville,jobs:date=>this.store.entries(date),createPage:createInspectionPage,notify:notifySurvey});
  this.daily.taskSelected=key=>permitted(key)&&dailyTaskEnabled(taskByKey(key),this.store.features())&&this.options.snapshot().dailyKeys.includes(key);
  this.entry=new EntryRunner({...common,entryAllowed:id=>permitted(id+':entry'),catalog,traceEntry,observeEntry,medigateCounter,contextEpoch:entryContextEpoch});this.entry.recover();this.lounge=new LoungeRunner(common);
  this.#alignDailyQueue(this.now());this.rearm();this.timer=setInterval(()=>this.tick(),250);this.timer.unref();
 }
 get storageUnavailable(){return this.store.failed||this.options.failed||this.store.loungeSettings.disableFailed||this.#surveySettingsFailed;}
 allowed(){return !this.closed&&this.executionAllowed()&&!this.ledger.snapshot().paused&&!this.storageUnavailable;}
 get busy(){return !!this.active||this.daily.busy||this.entry.busy||this.lounge.busy;}
 rearm(){this.loungeAt=nextLoungePreparation(this.now());}
 loungeState(){
  const settings=this.store.loungeSettings.snapshot(),paused=!!this.sleeping||!this.allowed()||!this.permitted('keymedi:lounge');
  const scheduled=settings.enabled&&!paused&&this.loungeAt>0;
  return {loungeSettings:{...settings,paused,scheduled},nextLounge:scheduled?this.loungeAt:0};
 }
 enableLounge(){this.store.saveLoungeConsent(true);this.rearm();this.onChange();this.tick();}
 snapshot(){return {features:this.store.features(),entrySites:this.store.entrySites(),automaticEntrySites:this.store.entrySites().filter(automaticEntrySite),today:this.store.day(),entries:this.store.entries(),surveys:this.survey.snapshot(),surveySettings:this.survey.settings(),surveyStorageUnavailable:!!this.survey.failed,surveySettingsFailed:this.#surveySettingsFailed,daily:this.daily.snapshot(),preflight:this.preflightProgress,active:this.active??'',queuedDaily:this.queuedDaily,...this.loungeState(),storageUnavailable:this.storageUnavailable};}
 diagnostics(){return {...this.store.diagnostics(),storageUnavailable:this.storageUnavailable,surveys:this.survey.snapshot({diagnostics:true}),quizFuses:this.quiz.fuses.summary(),daily:this.daily.snapshot(),preflight:this.preflightProgress,active:this.active??'',queuedDaily:this.queuedDaily,...this.loungeState(),lounge:{...loungeReport(this.store.day().lounge),evidenceUnavailable:!!(this.store.loungeEvidence.unavailable||this.store.loungeSettings.timingUnavailable)}};}
 setFeature(key,value){if(key==='lounge'&&value===false)this.lounge.cancel();this.store.setFeature(key,value);if(!value){if(key==='entry')this.entry.cancel();if(['dailyClaim','quizAuto','brand'].includes(key))this.daily.cancelAutomatic();}this.rearm();if(key==='entry'&&value)this.entry.reserveCatalog(kstDate(this.now()),this.catalog(kstDate(this.now())));this.onChange();this.tick();}
 setEntrySites(ids){this.store.setEntrySites(ids);this.onChange();this.tick();}
 setSurveySettings(settings){
  if(this.#surveySettingsFailed)throw Error('storage_error');
  try{this.survey.setSettings(settings);}
  catch(error){
   // The saved settings may still authorize an unwanted read after restart.
   // Only a failed settings write needs the IPC's durable stop and resume guard.
   if(error.message==='storage_error')this.#surveySettingsFailed=true;
   throw error;
  }
 }
 async preflightEntry(key){
  if(this.closed||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||this.busy||this.catalogBusy())return {ok:false,reason:'busy'};
  this.active='preflight';this.onChange();
  try{return await this.entry.preflight(key);}
  finally{this.active=null;this.onChange();this.tick();}
 }
 get preflightProgress(){
  // A response or state request can cross midnight before the scheduler ticks.
  if(this.#preflight?.date===kstDate(this.now()))return this.#preflight.progress;
 }
 async preflightUpcoming(){
  if(this.closed||this.busy||this.catalogBusy())return {ok:false,reason:'busy'};
  const now=this.now(),date=kstDate(now),deadline=now+120000,sites=this.store.entrySites();
  const selectionEpoch=this.store.selectionEpoch,ledgerEpoch=this.ledger.snapshot().epoch;
  // A queued reservation belongs to the account and schedule seen when the user
  // requested the batch. A later page must not adopt a replacement account.
  const targets=this.store.entries(date).filter(job=>upcomingPreflight(job,sites,now))
   .sort((a,b)=>a.start-b.start).slice(0,40).map(job=>({job,accountEpoch:this.entry.contextEpoch(job.site),selectionEpoch,ledgerEpoch,deadline}));
  const controller=new AbortController();this.preflightBatch=controller;this.active='preflight';
  const current=()=>!this.closed&&!controller.signal.aborted&&kstDate(this.now())===date&&this.now()<deadline&&this.store.selectionEpoch===selectionEpoch&&this.ledger.snapshot().epoch===ledgerEpoch;
  const timer=setTimeout(()=>{controller.abort();this.entry.cancel();},Math.max(0,deadline-this.now()));timer.unref?.();
  const progress={running:true,total:targets.length,completed:0,skipped:0,ready:0,waiting:0,login:0,unresolved:0,reason:'running'};
  this.#preflight={date,progress};this.onChange();
  try{
   for(const target of targets){
    if(!current()){progress.reason='cancelled';break;}
    // The normal scheduler cancels an active read. Also yield between pages,
    // before it can schedule another read ahead of an already due entry.
    if(this.allowed()&&this.store.features().entry&&this.entry.due(this.now())){progress.reason='entry_priority';break;}
    const {ok,receipt}=await this.entry.preflight(target.job.key,target);
    if(!current()){progress.reason='cancelled';break;}
    if(ok&&receipt&&this.entry.contextEpoch(target.job.site)===target.accountEpoch){
     progress.completed++;
     if(receipt.status==='complete')progress.ready++;
     else if(receipt.status==='not_open'&&receipt.targetMatched===true)progress.waiting++;
     else if(receipt.status==='login')progress.login++;
     else progress.unresolved++;
    }else progress.skipped++;
    this.onChange();
   }
   if(progress.reason==='running')progress.reason='finished';
   return {ok:true};
  }finally{clearTimeout(timer);progress.running=false;this.preflightBatch=null;this.active=null;this.onChange();this.tick();}
 }
 // Keep status checks out of the action queue, including across entry interruptions.
 get queuedDaily(){return [...new Set([...this.pendingDaily,...this.followupReads,...this.#automaticReads])];}
 #alignDailyQueue(now){
  const date=kstDate(now),epoch=this.ledger.activeEpoch;
  if(this.#dailyDate!==date)this.followupReads=[];
  if(this.#dailyDate!==date||this.#dailyEpoch!==epoch){this.pendingDaily=[];this.#automaticReads=[];}
  this.#dailyDate=date;this.#dailyEpoch=epoch;
 }
 #enqueueDaily(keys,{readOnly,automatic},front=false){
  const merge=pending=>[...new Set(front?[...keys,...pending]:[...pending,...keys])];
  if(!readOnly)this.pendingDaily=merge(this.pendingDaily);
  else{
   // A manual check supersedes only matching follow-ups. Other sites still require their grant.
   if(automatic)this.#automaticReads=merge(this.#automaticReads);
   else this.followupReads=merge(this.followupReads);
   this.#automaticReads=this.#automaticReads.filter(key=>!this.followupReads.includes(key));
  }
 }
 requestDaily({readOnly=false,automatic=false,keys=DAILY_TASKS.map(task=>task.key)}={}){
  if(!readOnly||automatic){
   if(!this.allowed())return {ok:false,reason:'paused'};
   keys=keys.filter(key=>this.daily.taskSelected(key));
  }
  if(!keys.length)return {ok:false,reason:'no_selection'};
  this.#alignDailyQueue(this.now());
  this.#enqueueDaily(keys,{readOnly,automatic});
  this.onChange();this.tick();return {ok:true};
 }
 quick(){
  // A stale scheduler call carrying a timestamp must never become a user gesture.
  if(arguments.length)return {ok:false,reason:'cancelled'};
  if(!this.allowed())return {ok:false,reason:'paused'};
  const date=kstDate(this.now());
  const daily=this.requestDaily();
  const catalog=this.queueCatalog(date,{userInitiated:true});
  return daily.ok||catalog?{ok:true}:{ok:false,reason:'no_selection'};
 }
 catalogSiteFinished(result){
  if(this.closed||!result||result.date!==kstDate(this.now()))return;
  this.entry.reserveCatalog(result.date,{[result.site]:result});
 }
 catalogFinished(date,ids,state,options={}){
  if(!options||typeof options!=='object'||options.morningRecovery)return;
  const {siteResultsApplied=false}=options;
  if(this.closed||date!==kstDate(this.now())||state.reason!=='finished')return;
  const results=this.catalog(date);
  if(!siteResultsApplied)this.entry.reserveCatalog(date,Object.fromEntries(ids.filter(id=>results[id]).map(id=>[id,results[id]])));
  const doctor=results.doctorville;
  if(ids.includes('doctorville')&&doctor?.status!=='blocked'&&doctor?.reason!=='site_wait'&&!doctor?.inspection?.catalogIssue){
   this.survey.seed(date,results.doctorville);
   const quiz=this.store.day(date).quizAuto;
   if(this.allowed()&&this.permitted('doctorville:quiz')&&this.store.features().quizAuto&&!quiz?.answers&&!['complete','wrong'].includes(quiz?.status)&&
      !this.ledger.consumed(dailyTicket({site:'doctorville',kind:'quiz'},date,0,this.now()))&&
      !this.pendingDaily.includes('doctorville:quiz'))this.requestDaily({keys:['doctorville:quiz']});
  }
  this.onChange();this.tick();
 }
 manualOpened(site){this.daily.manualOpened(site);this.entry.manualOpened(site);this.lounge.manualOpened(site);if(site==='doctorville')this.survey.cancel();}
 cancel(reason='cancelled'){this.#cancelledBatches++;this.preflightBatch?.abort();this.pendingDaily=[];this.followupReads=[];this.#automaticReads=[];this.daily.cancel(reason);this.entry.cancel();this.lounge.cancel();this.survey.cancel();this.onChange();}
 suspended(){this.sleeping=true;this.cancel('suspended');this.rearm();}
 resumed(){this.sleeping=false;this.rearm();this.survey.rearm();this.tick();}
 async #work(kind,work,{priority=false}={}){
  if(this.active)return;this.active=kind;this.onChange();
  try{if(priority)this.yieldCatalog();await work();}
  catch(error){try{this.ledger.setPaused(true);}catch{}this.onError(error);}
  finally{this.active=null;this.onChange();if(!this.closed){queueMicrotask(()=>this.tick());}}
 }
 tick(){
  if(this.closed||this.sleeping)return;
  try{
   const now=this.now(),previous=this.#dailyDate;
   this.#alignDailyQueue(now);
   // Refresh the open window's local dates even when all network activity is disabled.
   if(previous!==this.#dailyDate)this.onChange();
   if(!this.executionAllowed())return;
   const features=this.store.features();
   if(this.surveySeedDate!==kstDate(now)){this.surveySeedDate=kstDate(now);this.survey.seed(kstDate(now),this.catalog(kstDate(now)).doctorville);}
   const entry=this.allowed()&&features.entry?this.entry.due(now,this.active==='schedule'?this.entry.active?.job.key:undefined):null;
   const loungeDue=this.allowed()&&features.lounge&&this.permitted('keymedi:lounge')&&now>=this.loungeAt&&now<this.loungeAt+60000+20000&&!this.store.day(kstDate(now)).lounge;
   if(this.active){
    const urgent=entry||loungeDue||(features.entry&&this.allowed()&&this.entry.revisionDue());
    if(urgent&&this.active==='daily'&&!this.daily.claimPending)this.daily.cancel('entry_priority');
    if(entry&&this.active==='lounge')this.lounge.cancel();
    if(urgent&&['survey','survey_reminder'].includes(this.active))this.survey.cancel();
    if(entry&&this.active==='prepare'||(entry||loungeDue)&&['preflight','schedule'].includes(this.active)){this.preflightBatch?.abort();this.entry.cancel();}return;
   }
   if(entry){
    const revision=!this.catalogBusy()&&this.entry.revisionDue(entry.key);
    if(revision)this.#work('schedule',()=>this.entry.reviseSchedule(revision.key));
    else this.#work('entry',()=>this.entry.run(entry),{priority:true});return;
   }
   if(loungeDue){const at=this.loungeAt;this.loungeAt=nextLoungePreparation(now+1000);this.#work('lounge',()=>this.lounge.run(kstDate(at),at),{priority:true});return;}
   if(features.lounge&&now>this.loungeAt+80000)this.loungeAt=nextLoungePreparation(now);
   if(this.catalogBusy())return;
   const prep=this.allowed()&&features.entry?this.entry.prepareDue(now):null;
   if(prep){this.#work('prepare',()=>this.entry.run(prep,{prepare:true}));return;}
   const revision=this.allowed()&&features.entry?this.entry.revisionDue():null;
   if(revision){this.#work('schedule',()=>this.entry.reviseSchedule(revision.key));return;}
   const queued=this.pendingDaily.length||this.followupReads.length||this.#automaticReads.length;
   if(!queued&&this.allowed()&&features.dailyClaim&&this.daily.taskSelected('intermd:quiz')){
    const date=kstDate(now),quiz=this.store.day(date).daily['intermd:quiz'],due=this.quizSchedule.quizDue(date);
    if(due>this.dataEnabledAt()&&now>=due&&now<kstInstant(date,'08:20')&&quiz?.status==='scheduled'&&quiz.checkedAt<kstInstant(date,'08:00')&&this.followupAllowed()){
     const job={...dailyTicket({site:'intermd',kind:'quiz'},date,96,now),dueAt:due,deadline:kstInstant(date,'08:20')-1};
     if(!this.ledger.consumed(job)){
      const ticket=this.ledger.reserve(job,now);
      if(ticket&&this.ledger.beginDispatch(ticket,now)){
       this.#work('daily',async()=>{try{await this.daily.run(['intermd:quiz'],{readOnly:true,automatic:true});}finally{this.ledger.finish(ticket,'unknown',this.now());}});return;
      }
     }
    }
   }
   if(queued){
    const readOnly=!this.pendingDaily.length,automatic=!readOnly||!this.followupReads.length;
    let keys;
    if(!readOnly){keys=this.pendingDaily;this.pendingDaily=[];}
    else if(automatic){keys=this.#automaticReads;this.#automaticReads=[];}
    else{keys=this.followupReads;this.followupReads=[];}
    if(automatic&&!this.allowed())return;
    const epoch=this.#dailyEpoch,date=this.#dailyDate,generation=this.#cancelledBatches;
    this.#work('daily',async()=>{
     const result=await this.daily.run(keys,{readOnly,automatic});
     if(result.reason!=='entry_priority'||generation!==this.#cancelledBatches||date!==kstDate(this.now()))return;
     if(automatic&&(!this.allowed()||this.ledger.activeEpoch!==epoch))return;
     const remaining=result.key?[result.key,...result.remaining]:result.remaining;
     this.#enqueueDaily(remaining,{readOnly,automatic},true);
    });return;
   }
   const survey=this.survey.due(now);
   if(survey)this.#work(survey.phase,()=>this.survey.run(survey));

  }catch(error){try{this.ledger.setPaused(true);}catch{}this.onError(error);}
 }
 close(){this.closed=true;clearInterval(this.timer);this.cancel();}
}
