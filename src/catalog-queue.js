import {quickCredentialSite} from './credential-policy.js';

/** Login completion and the read-only part of a quick check share this queue. */
export class CatalogQueue {
 #hasAccountContext;
 constructor({start,busy,onChange=()=>{},context=()=>0,accountContext,resultValid=()=>false,now=Date.now,validDate}){
  this.#hasAccountContext=accountContext!==undefined;
  Object.assign(this,{start,busy,onChange,context,accountContext:accountContext??context,resultValid,now,validDate});this.running=new Map();this.recent=new Map();this.pending=new Map();this.generation=0;this.automaticGeneration=0;
 }
 request(date,ids,options={}){
  if(options.morningAt!==undefined||options.morningRecovery)return false;
  const {automatic=false,joinRunning=automatic,userInitiated=false,userInitiatedSites=[],quickRecoverySites=[],observedQuickSites=[],fullDoctorvilleApplications=false}=options;
  if(this.disposed||!this.validDate(date))return false;
  let queued=false;
  for(const id of ids){
   const scope=this.context(id),current=this.running.get(id),cached=this.recent.get(id),age=this.now()-(cached?.at??0);
   const full=id==='doctorville'&&fullDoctorvilleApplications;
   const requested=userInitiated||userInitiatedSites.includes(id);
   const quick=(requested||quickRecoverySites.includes(id))&&quickCredentialSite(id),account=this.accountContext(id);
   const runningSame=current?.date===date&&(!full||current.fullDoctorvilleApplications)&&
    (quick?current.quick&&current.account===account:requested&&current.userInitiated?current.account===account:current.scope===scope);
   const freshAutomatic=!full&&automatic&&cached?.date===date&&cached.scope===scope&&age>=0&&age<60000&&this.resultValid(date,id)&&(!quick||cached.quick);
   if(joinRunning&&runningSame||freshAutomatic)continue;
   queued=true;
   // A replacement account cannot inherit a previous manual request's priority.
   const pending=this.pending.get(id),old=this.#hasAccountContext&&pending?.account!==account?undefined:pending;
   this.pending.set(id,{date,scope,account,
    userInitiated:requested||old?.userInitiated===true&&old.date===date&&old.account===account,
    quick:quick||old?.quick===true&&old.date===date&&old.account===account,
    observedQuick:observedQuickSites.includes(id)||old?.observedQuick===true&&old.date===date&&old.account===account,retried:false,
    automatic:automatic&&!(old?.date===date&&!old.automatic),fullDoctorvilleApplications:full||old?.date===date&&old.scope===scope&&old.fullDoctorvilleApplications===true});
  }
  this.onChange();this.pump();return queued;
 }
 pump(){
  if(this.disposed||this.starting||this.busy()||!this.pending.size)return;
  for(const [id,item] of this.pending){
   const scope=this.context(id);
   // A cookie refresh alone need not cancel a manual login follow-up.
   // A known change of saved account invalidates every kind of request.
   const userBatch=item.userInitiated||item.quick;
   const accountChanged=(this.#hasAccountContext||userBatch)&&item.account!==this.accountContext(id);
   if(!this.validDate(item.date)||accountChanged||item.automatic&&!userBatch&&item.scope!==scope){
    this.pending.delete(id);continue;
   }
   if(userBatch)item.scope=scope;
  }
  const date=this.pending.values().next().value?.date;
  // If every request expired, no batch will start to announce the empty queue.
  if(!date){this.onChange();return;}
  const batch=[...this.pending].filter(([,item])=>item.date===date),generation=this.generation,automaticGeneration=this.automaticGeneration;
  this.starting=true;
  for(const [id,item] of batch){this.pending.delete(id);this.running.set(id,item);this.recent.delete(id);}
  this.onChange();
  const launch=async()=>{
   try{
    // A later site can change accounts while the first one is reading.
    // Keep the original owners even when clear() runs before cancel().
    const owners=new Map(batch);
    const result=await this.start(date,batch.map(([id])=>id),
     {fullDoctorvilleApplications:batch.some(([,item])=>item.fullDoctorvilleApplications),quickRecoverySites:batch.filter(([,item])=>item.quick).map(([site])=>site),
      userInitiatedSites:batch.filter(([,item])=>item.userInitiated).map(([site])=>site),
      observedQuickSites:batch.filter(([,item])=>item.observedQuick).map(([site])=>site),
      accountCurrent:id=>!this.#hasAccountContext||owners.get(id)?.account===this.accountContext(id),
      quickRecoveryCurrent:id=>!this.disposed&&generation===this.generation&&automaticGeneration===this.automaticGeneration&&
       this.running.get(id)?.account===this.accountContext(id)});
    if(result===false)throw Error('collection_busy');
    // An interrupted batch can leave valid old snapshots at sites it never reached.
    const completed=batch.slice(0,result?.completed??batch.length);
    if(generation===this.generation)for(const [id,item] of completed)if(item.scope===this.context(id)&&this.resultValid(date,id))this.recent.set(id,{date,scope:item.scope,quick:item.quick,at:this.now()});
   }catch(error){
    if(error.message==='collection_busy'&&generation===this.generation&&!this.disposed&&this.validDate(date)){
     for(const [id,item] of batch)if(!item.retried&&!this.pending.has(id)&&(!item.automatic||automaticGeneration===this.automaticGeneration))this.pending.set(id,{...item,retried:true});
    }
   }finally{
    this.running.clear();this.starting=false;this.onChange();
    if(this.pending.size&&!this.disposed){clearTimeout(this.timer);this.timer=setTimeout(()=>this.pump(),250);this.timer.unref?.();}
   }
  };
  void launch();
 }
 invalidateAutomatic(){
  this.automaticGeneration++;
  for(const [id,item] of this.pending)if(item.automatic)this.pending.delete(id);
  this.onChange();
 }
 clear({keepRunning=false}={}){
  this.recent.clear();if(!keepRunning)this.running.clear();this.generation++;clearTimeout(this.timer);
  this.pending.clear();
  this.onChange();
 }
 snapshot(){return [...this.pending].map(([site,{date}])=>({site,date}));}
 // A batch owns every requested site, including the ones after the current page.
 updating(date,sites){
  for(const site of sites)if(this.pending.get(site)?.date===date||this.running.get(site)?.date===date)return true;
  return false;
 }
 close(){this.disposed=true;this.clear();}
}
