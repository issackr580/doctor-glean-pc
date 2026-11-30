import {quickCredentialSite} from './credential-policy.js';

/** Login completion and the read-only part of a quick check share this queue. */
export class CatalogQueue {
 constructor({start,busy,onChange=()=>{},context=()=>0,accountContext=context,resultValid=()=>false,now=Date.now,validDate}){
  Object.assign(this,{start,busy,onChange,context,accountContext,resultValid,now,validDate});this.running=new Map();this.recent=new Map();this.pending=new Map();this.generation=0;this.automaticGeneration=0;
 }
 request(date,ids,{automatic=false,morningAt,joinRunning=automatic,morningRecovery=false,userInitiated=false,userInitiatedSites=[],quickRecoverySites=[],observedQuickSites=[],fullDoctorvilleApplications=false}={}){
  if(this.disposed||!this.validDate(date))return false;
  let queued=false;
  for(const id of ids){
   const scope=this.context(id),current=this.running.get(id),cached=this.recent.get(id),age=this.now()-(cached?.at??0);
   const full=id==='doctorville'&&fullDoctorvilleApplications;
   const requested=userInitiated||userInitiatedSites.includes(id);
   const quick=(requested||quickRecoverySites.includes(id))&&quickCredentialSite(id),account=this.accountContext(id);
   const runningSame=current?.date===date&&(!full||current.fullDoctorvilleApplications)&&
    (quick?current.quick&&current.account===account:requested&&current.userInitiated?current.account===account:current.scope===scope);
   const freshAutomatic=!full&&!morningRecovery&&automatic&&cached?.date===date&&cached.scope===scope&&age>=0&&age<60000&&this.resultValid(date,id)&&(!quick||cached.quick);
   if(joinRunning&&runningSame||freshAutomatic)continue;
   queued=true;const old=this.pending.get(id);
   this.pending.set(id,{date,scope,account,
    userInitiated:requested||old?.userInitiated===true&&old.date===date&&old.account===account,
    morningRecovery:morningRecovery||old?.date===date&&old.morningRecovery===true,quick:quick||old?.quick===true&&old.date===date&&old.account===account,
    observedQuick:observedQuickSites.includes(id)||old?.observedQuick===true&&old.date===date&&old.account===account,morningAt:morningAt??(old?.date===date?old.morningAt:undefined),retried:false,
    automatic:automatic&&!(old?.date===date&&!old.automatic),fullDoctorvilleApplications:full||old?.date===date&&old.scope===scope&&old.fullDoctorvilleApplications===true});
  }
  this.onChange();this.pump();return queued;
 }
 pump(){
  if(this.disposed||this.starting||this.busy()||!this.pending.size)return;
  for(const [id,item] of this.pending){
   const scope=this.context(id);
   // The morning batch may wait while a site refreshes cookies during an
   // earlier task. Start on the live profile for the same saved account.
   const accountBound=item.userInitiated||item.quick||!!item.morningAt;
   if(!this.validDate(item.date)||(accountBound?item.account!==this.accountContext(id):item.automatic&&item.scope!==scope)){
    this.pending.delete(id);continue;
   }
   if(accountBound)item.scope=scope;
  }
  const date=this.pending.values().next().value?.date;if(!date)return;
  const batch=[...this.pending].filter(([,item])=>item.date===date),generation=this.generation,automaticGeneration=this.automaticGeneration;
  this.starting=true;
  for(const [id,item] of batch){this.pending.delete(id);this.running.set(id,item);this.recent.delete(id);}
  this.onChange();
  const launch=async()=>{
   try{
    const result=await this.start(date,batch.map(([id])=>id),batch.find(([,item])=>item.morningAt)?.[1].morningAt,
     {fullDoctorvilleApplications:batch.some(([,item])=>item.fullDoctorvilleApplications),quickRecoverySites:batch.filter(([,item])=>item.quick).map(([site])=>site),
      userInitiatedSites:batch.filter(([,item])=>item.userInitiated).map(([site])=>site),
      morningLoginTimes:Object.fromEntries(batch.filter(([,item])=>item.morningAt).map(([site,item])=>[site,item.morningAt])),
      morningRecoverySites:batch.filter(([,item])=>item.morningRecovery).map(([site])=>site),
      observedQuickSites:batch.filter(([,item])=>item.observedQuick).map(([site])=>site),
      quickRecoveryCurrent:id=>!this.disposed&&generation===this.generation&&automaticGeneration===this.automaticGeneration&&
       this.running.get(id)?.account===this.accountContext(id)});
    if(result===false)throw Error('collection_busy');
    if(generation===this.generation)for(const [id,item] of batch)if(item.scope===this.context(id)&&this.resultValid(date,id))this.recent.set(id,{date,scope:item.scope,quick:item.quick,at:this.now()});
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
 invalidateAutomatic({keepMorning=false}={}){
  this.automaticGeneration++;
  for(const [id,item] of this.pending)if(item.automatic&&(!keepMorning||!item.morningAt))this.pending.delete(id);
  this.onChange();
 }
 hasMorning(date,at){return [...this.pending.values(),...this.running.values()].some(item=>item.date===date&&item.morningAt===at);}
 morningWork(date){
  const jobs=[...this.running].filter(([,item])=>item.date===date&&item.morningAt);
  return {morningAt:jobs[0]?.[1].morningAt,morningRecoverySites:jobs.filter(([,item])=>item.morningRecovery).map(([id])=>id)};
 }
 clear({keepRunning=false,keepMorning=false}={}){
  this.recent.clear();if(!keepRunning)this.running.clear();this.generation++;clearTimeout(this.timer);
  for(const [id,item] of this.pending)if(!keepMorning||!item.morningAt)this.pending.delete(id);
  this.onChange();
 }
 snapshot(){return [...this.pending].map(([site,{date}])=>({site,date}));}
 close(){this.disposed=true;this.clear();}
}
