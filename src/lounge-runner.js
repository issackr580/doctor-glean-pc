import {randomUUID} from 'node:crypto';
import {kstDate,kstInstant} from './schedule.js';
import {taskHash} from './task-ticket.js';
import {safeReason} from './automation-policy.js';
import {waitFor} from './async-work.js';
import {executionEvent} from './build-info.js';
import {cleanReceipt} from './workflow-store.js';
const READ_OBSTACLES=new Set(['mission_unavailable','mission_loading','progress_unavailable','mission_changed','manual_confirmation','ambiguous_control','ambiguous_panel','progress_conflict','outside_site']);
export class LoungeRunner{
 constructor({ledger,store,createPage,isManualOpen=()=>false,onChange=()=>{},onEvent=()=>{},now=Date.now,sleep=waitFor}){Object.assign(this,{ledger,store,createPage,isManualOpen,onChange,onEvent,now,sleep});this.active=null;}
 get busy(){return !!this.active;}
 cancel(){this.active?.controller.abort();this.active?.page?.close();}
 manualOpened(site){if(site==='keymedi')this.cancel();}
 async run(date,scheduledAt){
  if(this.active||this.store.day(date).lounge)return false;
  const opensAt=kstInstant(date,'00:01:04'),closesAt=opensAt+20000,verifyAt=closesAt+12000,controller=new AbortController();
  const run={controller,page:null},lease=date+':'+randomUUID();this.active=run;
  const runId=randomUUID().replace(/-/g,''),emit=(phase,detail={})=>executionEvent(this.onEvent,{area:'automation',phase,site:'keymedi',kind:'lounge',runId,due:opensAt,...detail});
  const row={status:'running',reason:'running',startedAt:this.now(),opensAt,alarmDelayMs:Math.max(0,this.now()-scheduledAt),attemptMask:0,sentMask:0,successMask:0};
  let fresh=false,refreshes=0,lastRefresh=0,lastSent=0,reads=0,navigations=0,lastFreshObstacle;
  const valid=()=>!controller.signal.aborted&&!this.ledger.snapshot().paused&&this.store.features().lounge&&kstDate(this.now())===date&&this.now()<verifyAt&&!this.store.failed;
  const canRecover=()=>valid()&&row.attemptMask===0&&this.now()<closesAt;
  let periodMismatch=false;
  let saved='';const save=()=>{const signature=JSON.stringify(row);if(signature===saved)return;this.store.record(date,'lounge',row,this.now());saved=signature;this.onChange();};
  try{
   if(!valid())return false;
   save();
   emit('start',{startedAt:row.startedAt,delayMs:row.alarmDelayMs});
   if(this.isManualOpen('keymedi')){row.status='busy';row.reason='manual_view_open';return false;}
   run.page=await this.createPage('keymedi',controller.signal,{purpose:'lounge',canRecover});const page=run.page;
   const reload=async()=>{const requestedAt=this.now();fresh=false;navigations++;await page.load('https://www.keymedi.com/drlounge');lastRefresh=this.now();if(requestedAt>=opensAt){fresh=true;refreshes++;}row.firstPageReadyAt??=this.now();};
   const recoverLogin=async inlineLogin=>{
    // The scheduler marks the credential worker itself as busy. The manager
    // checks actual manual windows while it owns the recovery.
    const recovery=canRecover()&&!this.isManualOpen('keymedi')?await page.recoverLoungeSession?.(inlineLogin):undefined;
    if(recovery==='authenticated'&&canRecover()&&!this.isManualOpen('keymedi')){await reload();return true;}
    if(valid()&&row.attemptMask===0){
     row.status=recovery==='site_wait'?'blocked':'login';row.reason=recovery==='site_wait'?'site_wait':'login_required';
    }
    return false;
   };
   await reload();let openedVersion=-1,opens=0,lastOpen=0;
   while(valid()){
    const now=this.now();
    if(['login','provider'].includes(page.route)){if(await recoverLogin(false)){openedVersion=-1;continue;}break;}
    if(now>=opensAt&&!fresh){await reload();openedVersion=-1;continue;}
    reads++;
    const result=await page.call('keymedi-lounge.js',[{mode:'inspect'}]);
    if(!valid())break;
    if(result.status==='login'){if(await recoverLogin(true)){openedVersion=-1;continue;}break;}
    if(fresh&&now>=opensAt&&['waiting','blocked'].includes(result.status)&&READ_OBSTACLES.has(result.reason))lastFreshObstacle=result.reason;
    const observation=result.providerObservation;
    if(observation?.status==='observed'){
     row.providerObservation=observation;
     // A post-opening reload can still return yesterday's panel. A missing
     // observation on the next reload cannot clear a known date conflict.
     if(fresh&&observation.providerPeriodAt)periodMismatch=observation.providerPeriodAt.slice(0,10)!==date;
    }
    if(openedVersion!==page.version){openedVersion=page.version;opens=0;lastOpen=0;}
    if(result.status==='waiting'&&result.reason==='mission_unavailable'&&opens<2&&(!opens||now-lastOpen>=3000)){opens++;lastOpen=now;await page.call('keymedi-lounge.js',[{mode:'open'}]);await this.sleep(150,controller.signal);continue;}
    if(result.status==='ready'&&fresh&&(periodMismatch||observation?.status==='pending')){
     lastFreshObstacle=periodMismatch?'date_mismatch':'mission_loading';
    }else if(result.status==='ready'){
     const missionMask=result.missionMask??(result.total===7?127:0);
     if(![6,7].includes(result.total)||missionMask!==(result.total===6?95:127)||!Number.isInteger(result.current)||result.current<0||result.current>result.total||!Number.isInteger(result.eligibleMask)||result.eligibleMask<0||result.eligibleMask>127||!Number.isInteger(result.successMask)||result.successMask<0||result.successMask>127)throw Error('invalid_response');
     if((result.eligibleMask&~missionMask)||(result.successMask&~missionMask))throw Error('invalid_response');
     row.firstMissionReadAt??=this.now();row.missionTotal=result.total;row.missionMask=missionMask;
     if(fresh&&now>=opensAt){lastFreshObstacle=undefined;row.providerComplete=result.current;row.successMask=result.current===result.total?missionMask:(result.successMask??0)&127;}
     if(fresh&&now>=opensAt&&row.providerComplete===result.total){row.status='complete';row.reason=row.sentMask?'confirmed':'already_complete';save();break;}
     const mask=(result.eligibleMask??0)&missionMask&~row.attemptMask;
     if(fresh&&mask&&now>=opensAt&&now<closesAt){
      const inputs=[];let safeMask=0;
      for(let slot=0;slot<7;slot++)if(mask&(1<<slot)){
       const input={site:'keymedi',kind:'lounge',date,target:taskHash('keymedi|lounge'),slot,dueAt:opensAt,deadline:closesAt-1};
       if(!this.ledger.consumed(input)){inputs.push(input);safeMask|=1<<slot;}
      }
      if(inputs.length){
       const tickets=this.ledger.reserveBatch(inputs,this.now());if(!tickets)throw Error('duplicate_prevented');
       row.firstEligibleAt??=this.now();row.attemptMask|=safeMask;save();
       if(!valid()||this.now()>=closesAt||!this.ledger.beginDispatchBatch(tickets,this.now()))throw Error('scope_changed');
       row.firstClaimAt??=this.now();row.lastClaimAt=this.now();save();
       emit('dispatch',{attempted:true,attemptMask:row.attemptMask});
       const reply=await page.call('keymedi-lounge.js',[{mode:'claim',mask:safeMask,lease,opensAt,closesAt,requireFreshDocument:true}]);
       row.sentMask|=(reply.sentMask??0)&safeMask;lastSent=this.now();
       for(const ticket of tickets)this.ledger.finish(ticket,'unknown',this.now());save();
      }
     }
     save();
    }else if(result.status==='blocked'&&now<opensAt){row.status='blocked';row.reason=safeReason(result.reason);break;}
    if(now>=opensAt&&now<closesAt-3000&&this.now()-lastRefresh>=3000&&this.now()-lastSent>=3000&&refreshes<3){await reload();openedVersion=-1;continue;}
    if(now>=closesAt&&this.now()-lastRefresh>=3000&&refreshes<4){await reload();openedVersion=-1;continue;}
    await this.sleep(now<opensAt?Math.min(400,opensAt-now):150,controller.signal);
   }
   if(row.status==='running'){
    row.status='unknown';
    row.reason=controller.signal.aborted?'cancelled':row.attemptMask?'provider_result_unconfirmed':
     lastFreshObstacle??(!fresh?'stale_document':row.providerComplete!==undefined?'no_target':'provider_result_unconfirmed');
   }
  }catch(error){row.status='unknown';row.reason=safeReason(controller.signal.aborted?'cancelled':error.code??error.message);}
  finally{run.page?.close();this.active=null;if(row.status==='running'){row.status='unknown';row.reason='cancelled';}row.reads=reads;row.navigations=navigations;row.finishedAt=this.now();save();emit('result',{...cleanReceipt(row,this.now()),attempted:row.attemptMask!==0,evidence:row.status==='complete'?row.attemptMask?'observed_after_pc_action':'existing_observed':'unconfirmed'});}
  return true;
 }
}
