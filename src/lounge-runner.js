import {randomUUID} from 'node:crypto';
import {kstDate,kstInstant} from './schedule.js';
import {taskHash} from './task-ticket.js';
import {safeLoungeReason} from './automation-policy.js';
import {waitFor} from './async-work.js';
import {executionEvent} from './build-info.js';
import {cleanReceipt} from './workflow-store.js';
const PAIR_SIZE=2;
const READ_OBSTACLES=new Set(['mission_unavailable','mission_loading','progress_unavailable']);
const BLOCKING_REASONS=new Set(['manual_confirmation','challenge','forbidden','site_wait','network_error','mission_changed','ambiguous_control','ambiguous_panel','progress_conflict','outside_site']);
function checkPanel({total,missionMask,current,eligibleMask,successMask}){
 if(![6,7].includes(total)||missionMask!==(total===6?95:127)||!Number.isInteger(current)||current<0||current>total||
    ![eligibleMask,successMask].every(mask=>Number.isInteger(mask)&&mask>=0&&mask<=127&&!(mask&~missionMask)))throw Error('invalid_response');
 if((eligibleMask&successMask)||successMask.toString(2).replace(/0/g,'').length>current)throw Error('progress_conflict');
}
export class LoungeRunner{
 constructor({ledger,store,createPage,isManualOpen=()=>false,onChange=()=>{},onEvent=()=>{},now=Date.now,sleep=waitFor,random=Math.random}){Object.assign(this,{ledger,store,createPage,isManualOpen,onChange,onEvent,now,sleep,random});this.active=null;}
 get busy(){return !!this.active;}
 cancel(){this.active?.controller.abort();this.active?.page?.close();}
 manualOpened(site){if(site==='keymedi')this.cancel();}
 async run(date,scheduledAt){
  if(this.active||this.store.day(date).lounge)return false;
  const opensAt=kstInstant(date,'00:01:04'),closesAt=opensAt+20000,verifyAt=closesAt+12000,controller=new AbortController();
  const run={controller,page:null},lease=date+':'+randomUUID();
  const runId=randomUUID().replace(/-/g,''),emit=(phase,detail={})=>executionEvent(this.onEvent,{area:'automation',phase,site:'keymedi',kind:'lounge',runId,due:opensAt,...detail});
  const pacing=this.store.loungeSettings.pacing;
  let sentInPair=0;
  const row={pacing,pairWaits:0,pairWaitMs:0,status:'running',reason:'running',startedAt:this.now(),opensAt,alarmDelayMs:Math.max(0,this.now()-scheduledAt),eligibleMask:0,duplicateMask:0,attemptMask:0,sentMask:0,successMask:0};
  let fresh=false,refreshes=0,lastRefresh=0,reads=0,navigations=0,lastFreshObstacle;
  const valid=()=>!controller.signal.aborted&&!this.ledger.snapshot().paused&&this.store.features().lounge&&kstDate(this.now())===date&&this.now()<verifyAt&&!this.store.failed;
  const canRecover=()=>this.active===run&&valid()&&!run.page?.dialogResult&&row.attemptMask===0&&this.now()<closesAt;
  let periodMismatch=false;
  let saved='';const save=()=>{const signature=JSON.stringify(row);if(signature===saved)return;this.store.record(date,'lounge',row,this.now());saved=signature;this.onChange();};
  if(!valid())return false;
  this.active=run;
  try{
   save();
   emit('start',{startedAt:row.startedAt,delayMs:row.alarmDelayMs});
   if(this.isManualOpen('keymedi')){row.status='busy';row.reason='manual_view_open';return false;}
   if(!valid())return false;
   run.page=await this.createPage('keymedi',controller.signal,{purpose:'lounge',canRecover});const page=run.page;
   const authorize=()=>this.active===run&&valid()&&!page.dialogResult&&!this.isManualOpen('keymedi');
   const checkStop=result=>{
    if(page.dialogResult)throw Error(page.dialogResult.reason||'manual_confirmation');
    if(!valid())throw Error('cancelled');
    if(result?.status==='blocked'||BLOCKING_REASONS.has(result?.reason))throw Error(result.reason||'invalid_response');
   };
   const reload=async()=>{checkStop();const requestedAt=this.now();fresh=false;navigations++;await page.load('https://www.keymedi.com/drlounge');lastRefresh=this.now();if(requestedAt>=opensAt){fresh=true;refreshes++;}row.firstPageReadyAt??=this.now();};
   const recoverLogin=async inlineLogin=>{
    // The scheduler marks the credential worker itself as busy. The manager
    // checks actual manual windows while it owns the recovery.
    const recovery=canRecover()&&!this.isManualOpen('keymedi')?await page.recoverLoungeSession?.(inlineLogin):undefined;
    checkStop();
    if(recovery==='authenticated'&&canRecover()&&!this.isManualOpen('keymedi')){await reload();return true;}
    if(BLOCKING_REASONS.has(recovery))throw Error(recovery);
    row.status=row.attemptMask?'unknown':'login';row.reason='login_required';
    return false;
   };
   await reload();let openedVersion=-1,opens=0,lastOpen=0;
   while(valid()){
    checkStop();
    const now=this.now();
    if(['login','provider'].includes(page.route)){if(await recoverLogin(false)){openedVersion=-1;continue;}break;}
    if(now>=opensAt&&!fresh){await reload();openedVersion=-1;continue;}
    reads++;
    const expectedDocument={url:page.url,version:page.version};
    const result=await page.call('keymedi-lounge.js',[{mode:'inspect'}],{authorize,expectedDocument});
    checkStop(result);
    if(result.status==='login'){if(await recoverLogin(true)){openedVersion=-1;continue;}break;}
    if(result.status!=='ready'&&(result.status!=='waiting'||!READ_OBSTACLES.has(result.reason)))throw Error('invalid_response');
    if(fresh&&result.status==='waiting')lastFreshObstacle=result.reason;
    const observation=result.providerObservation;
    if(observation?.status==='observed'){
     row.providerObservation=observation;
     // A post-opening reload can still return yesterday's panel. A missing
     // observation on the next reload cannot clear a known date conflict.
     if(fresh&&observation.providerPeriodAt)periodMismatch=observation.providerPeriodAt.slice(0,10)!==date;
    }
    if(openedVersion!==page.version){openedVersion=page.version;opens=0;lastOpen=0;}
    if(!row.attemptMask&&result.status==='waiting'&&result.reason==='mission_unavailable'&&opens<2&&(!opens||now-lastOpen>=3000)){
     opens++;lastOpen=now;
     checkStop(await page.call('keymedi-lounge.js',[{mode:'open'}],{authorize,expectedDocument}));
     await this.sleep(150,controller.signal);continue;
    }
    if(result.status==='ready'&&fresh&&(periodMismatch||observation?.status==='pending')){
     lastFreshObstacle=periodMismatch?'date_mismatch':'mission_loading';
    }else if(result.status==='ready'){
     checkPanel(result);
     row.firstMissionReadAt??=this.now();
     if(fresh&&now>=opensAt){
      const {missionMask,total,current,eligibleMask,successMask}=result;
      if(row.missionMask!==undefined&&row.missionMask!==missionMask)throw Error('mission_changed');
      lastFreshObstacle=undefined;row.missionTotal=total;row.missionMask=missionMask;
      // A total alone cannot tell us which individual payments were confirmed.
      row.providerComplete=current;row.successMask|=successMask;row.eligibleMask|=eligibleMask;
      if(eligibleMask)row.firstEligibleAt??=this.now();
      if(current===total&&successMask===missionMask){row.status='complete';row.reason=row.sentMask?'confirmed':'already_complete';save();break;}
      if(current===total)lastFreshObstacle='provider_result_unconfirmed';
      row.duplicateMask|=eligibleMask&row.attemptMask;
      let next;
      if(current<total&&this.now()<closesAt){
       for(let slot=0;slot<7;slot++){
        const mask=1<<slot;
        if(!(eligibleMask&mask)||(mask&(row.attemptMask|row.successMask)))continue;
        const input={site:'keymedi',kind:'lounge',date,target:taskHash('keymedi|lounge'),slot,dueAt:opensAt,deadline:closesAt-1};
        if(this.ledger.consumed(input)){row.duplicateMask|=mask;continue;}
        next={input,mask};break;
       }
      }
      if(next){
       const {input,mask}=next;
       const canClaim=()=>authorize()&&page.version===expectedDocument.version&&page.url===expectedDocument.url&&this.now()>=opensAt&&this.now()<closesAt;
       if(!canClaim())throw Error('scope_changed');
       // A pair is two separately confirmed clicks. Never pre-authorize the
       // next mission or keep its button/slot across the cancellable wait.
       if(pacing==='pairs'&&sentInPair===PAIR_SIZE){
        const pausedAt=this.now(),epoch=this.ledger.snapshot().epoch;
        const delay=500+Math.floor(this.random()*501);
        row.pairWaits++;
        await this.sleep(delay,controller.signal);
        row.pairWaitMs+=Math.max(0,this.now()-pausedAt);
        checkStop();
        if(page.url!==expectedDocument.url||page.version!==expectedDocument.version||
           this.ledger.snapshot().epoch!==epoch||!authorize())throw Error('scope_changed');
        sentInPair=0;
        continue;
       }
       const ticket=this.ledger.reserve(input,this.now());if(!ticket)throw Error('duplicate_prevented');
       row.attemptMask|=mask;save();
       if(!canClaim()||!this.ledger.beginDispatch(ticket,this.now()))throw Error('scope_changed');
       row.firstClaimAt??=this.now();row.lastClaimAt=this.now();save();
       emit('dispatch',{attempted:true,attemptMask:row.attemptMask});
       let live=true;
       const authorizeOnce=()=>{
        if(!live||!canClaim())return false;
        live=false;return true;
       };
       try{
        if(!canClaim())throw Error('scope_changed');
        const reply=await page.call('keymedi-lounge.js',[{mode:'claim',mask,missionMask,date,lease,opensAt,closesAt,requireFreshDocument:true}],{authorize:authorizeOnce,expectedDocument});
        if(reply?.sentMask===mask){row.sentMask|=mask;sentInPair++;}
        checkStop(reply);
        if(reply?.status==='login')throw Error('login_required');
        if(reply?.status!=='ready'||![0,mask].includes(reply.sentMask))throw Error('invalid_response');
       }finally{
        live=false;
        // Never release a consumed slot, even on cancellation or lost replies.
        this.ledger.finish(ticket,'unknown',this.now());save();
       }
       // Re-read the current DOM immediately. Payment may still be pending.
       continue;
      }
      save();
      if(!row.attemptMask&&row.duplicateMask){lastFreshObstacle='duplicate_prevented';break;}
     }
    }
    // Keep the existing bounded opening/rollover reads. Once a claim has
    // started, only inspect the same page; a reload may interrupt its request.
    const allowRefresh=!row.attemptMask&&(row.providerComplete===undefined||row.providerComplete<row.missionTotal);
    if(allowRefresh&&now>=opensAt&&now<closesAt-3000&&this.now()-lastRefresh>=3000&&refreshes<3){await reload();openedVersion=-1;continue;}
    if(allowRefresh&&now>=closesAt&&this.now()-lastRefresh>=3000&&refreshes<4){await reload();openedVersion=-1;continue;}
    await this.sleep(now<opensAt?Math.min(400,opensAt-now):150,controller.signal);
   }
   if(row.status==='running'){
    row.status='unknown';
    row.reason=controller.signal.aborted?'cancelled':lastFreshObstacle??(row.attemptMask&~row.sentMask?'claim_not_authorized':row.attemptMask?'provider_result_unconfirmed':
     !fresh?'stale_document':row.providerComplete!==undefined?'no_target':'provider_result_unconfirmed');
   }
  }catch(error){
   const failure=run.page?.dialogResult?.reason??error.code??error.message;
   row.reason=safeLoungeReason(controller.signal.aborted?'cancelled':failure==='state_unavailable'?'storage_error':failure);
   row.status=BLOCKING_REASONS.has(row.reason)?'blocked':'unknown';
  }
  finally{
   run.page?.close();this.active=null;
   if(row.status==='running'){row.status='unknown';row.reason='cancelled';}
   row.reads=reads;row.navigations=navigations;row.finishedAt=this.now();save();
   emit('result',{...cleanReceipt(row,this.now()),reason:safeLoungeReason(row.reason),attempted:row.attemptMask!==0,
    evidence:row.status==='complete'?row.sentMask?'observed_after_pc_action':'existing_observed':'unconfirmed'});
  }
  return true;
 }
}
