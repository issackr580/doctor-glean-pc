import {DAILY_TASKS,taskByKey,actionAllowed,dailyDialog,safeReason} from './automation-policy.js';
import {dailyTicket} from './task-ticket.js';
import {kstDate,kstInstant} from './schedule.js';
import {waitFor} from './async-work.js';
import {randomUUID} from 'node:crypto';
import {executionEvent} from './build-info.js';
import {cleanReceipt} from './workflow-store.js';
export class DailyRunner{
 constructor({ledger,store,createPage,createInspectionPage,readDocpleAttendance,isManualOpen=()=>false,quiz,onChange=()=>{},onEvent=()=>{},shouldYield=()=>false,taskSelected=()=>true,now=Date.now,sleep=waitFor}){Object.assign(this,{ledger,store,createPage,createInspectionPage,readDocpleAttendance,isManualOpen,quiz,onChange,onEvent,shouldYield,taskSelected,now,sleep});this.active=null;this.last={running:false,reason:'idle',key:'',progress:''};}
 snapshot(){return {...this.last};}
 get busy(){return !!this.active;}
 get claimPending(){return !!this.active?.claimSent;}
 cancel(reason='cancelled'){const run=this.active;if(!run)return;run.reason=reason;run.controller.abort();run.page?.close();}
 cancelAutomatic(){if(this.active?.automatic)this.cancel();}
 manualOpened(site){if(this.active?.site===site)this.cancel('manual_view_open');}
 async run(keys=DAILY_TASKS.map(task=>task.key),{readOnly=false,automatic=false}={}){
  if(this.active)throw Error('operation_unavailable');
  const date=kstDate(this.now()),controller=new AbortController(),run={date,controller,page:null,site:'',key:'',claimSent:false,remaining:[...new Set(keys)].filter(key=>taskByKey(key)),reason:'finished'};
  run.automatic=!readOnly||automatic;
  this.active=run;const began=this.now(),epoch=this.ledger.activeEpoch;let completed=0;
  const allowed=()=>this.active===run&&!controller.signal.aborted&&date===kstDate(this.now())&&!this.store.failed&&
   (!run.automatic||epoch!==null&&epoch===this.ledger.activeEpoch);
  const publish=progress=>{this.last={running:true,date,key:run.key,site:run.site,completed,total:keys.length,reason:'running',progress,readOnly};this.onChange(this.snapshot());};
  try{
   while(run.remaining.length&&allowed()){
    if(this.now()-began>540000)throw Error('time_limit');
    // Between tasks there is no in-flight key to retry. Only the untouched queue remains.
    if(this.shouldYield()){run.key='';run.site='';run.reason='entry_priority';break;}
    const key=run.remaining.shift(),task=taskByKey(key);run.key=key;run.site=task.site;run.claimSent=false;
    const features=this.store.features();if(run.automatic&&!this.taskSelected(key))continue;
    // The brand list has no passive receipt. Its recommendation opens a
    // tracked detail page, so a status check must leave both rounds alone.
    const brand=task.kind.startsWith('brand');
    if(brand&&(!features.brand||readOnly||this.ledger.snapshot().paused))continue;
    if(key==='intermd:quiz'&&![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())&&this.now()<kstInstant(date,'08:00')){
     if(this.store.day(date).daily[key]?.status!=='complete')this.store.record(date,key,{status:'scheduled',reason:'intermd_quiz_before_open'},this.now());
     completed++;continue;
    }
    if(this.isManualOpen(task.site)){
     const context=this.receiptContext?.(task.site);
     const observed=key==='docple:attendance'&&this.taskSelected(key)&&await this.readOpenDocpleAttendance?.(date);
     if(!allowed())break;
     if(context!==this.receiptContext?.(task.site)){completed++;continue;}
     if(observed&&this.taskSelected(key))this.store.record(date,key,{status:'complete',reason:'docple_visible_receipt',attempted:this.ledger.consumed(dailyTicket(task,date,0,this.now()))},this.now());
     else this.store.record(date,key,{status:'busy',reason:'manual_view_open'});
     completed++;continue;
    }
    const day=this.store.day(date),old=day.daily[key];
    if(key==='doctorville:quiz'&&(old?.submitted||day.quizAuto?.submitted||['complete','wrong'].includes(day.quizAuto?.status))){completed++;continue;}
    if(!readOnly&&(old?.status==='complete'||brand&&['ended','none'].includes(old?.status))&&task.kind!=='quiz'){completed++;continue;}
    if(key==='keymedi:brand2'){
     const first=this.store.day(date).daily['keymedi:brand1'];
     if(first?.status!=='complete'||first.reason!=='brand_reward_success'){
      const ended=first?.status==='ended',limit=first?.status==='none'||first?.reason==='brand_reward_final';
      this.store.record(date,key,{status:ended?'ended':limit?'none':'unknown',reason:ended?'brand_previous_no_banner':limit?'brand_daily_limit':'brand_previous_unconfirmed',attempted:false});completed++;continue;
     }
    }
    let receipt={status:'unknown',reason:'unknown_result'},taskBegan=this.now(),staleReceipt=false,reads=0,navigations=0,tickets=[],claimAt=0;
    const runId=randomUUID().replace(/-/g,''),emit=(phase,detail={})=>executionEvent(this.onEvent,{area:'automation',phase,site:task.site,kind:task.kind,runId,readOnly,...detail});emit('start');
    const mayAct=()=>!readOnly&&this.taskSelected(key)&&!this.ledger.snapshot().paused&&(brand?this.store.features().brand:this.store.features().dailyClaim)&&allowed();
    publish(task.label+' 확인 중');
    try{
     if(key==='docple:attendance'&&this.readDocpleAttendance&&!this.ledger.snapshot().paused&&this.taskSelected(key)){
      const context=this.receiptContext?.(task.site);
      const current=()=>allowed()&&!this.isManualOpen(task.site)&&this.taskSelected(key)&&
       !this.ledger.snapshot().paused&&context===this.receiptContext?.(task.site);
      const result=await this.readDocpleAttendance(date,controller.signal,{remainingMs:540000-(this.now()-began),current});
      if(!current()){staleReceipt=true;receipt={status:'unknown',reason:'scope_changed'};continue;}
      if(result?.restricted){receipt={status:'unknown',reason:'site_wait'};continue;}
      if(result?.abandoned){receipt={status:'unknown',reason:'scope_changed'};continue;}
      const consumed=this.ledger.consumed(dailyTicket(task,date,0,this.now()));
      if(result?.status==='complete'||result?.status==='pending'&&!mayAct()&&!consumed&&!old?.attempted){
       receipt={...result,attempted:consumed};continue;
      }
     }
     const create=readOnly&&this.createInspectionPage?this.createInspectionPage:this.createPage;
     const quizAllowed=()=>!readOnly&&this.taskSelected(key)&&!this.ledger.snapshot().paused&&this.store.features().quizAuto&&allowed();
     const quizTask=task.key==='doctorville:quiz';
     const canRecover=()=>!run.claimSent&&(quizTask?quizAllowed():mayAct())&&this.now()-taskBegan<(quizTask?95000:45000);
     let authorizeClaim=()=>false;
     run.page=await create(task.site,controller.signal,{canRecover,onDialog:message=>dailyDialog(task,message,run.claimSent&&authorizeClaim())});
     const page=run.page;
     if(task.key==='doctorville:quiz'&&quizAllowed()){
      receipt=await this.quiz.run(page,date,{signal:controller.signal,allowed:quizAllowed,onProgress:publish});
     }else{
      await page.load(task.url);const menuMarkers=new Set();
      while(allowed()&&this.now()-taskBegan<150000){
       if((page.dialogResult?.status==='login'||['login','provider'].includes(page.route))&&await page.resumeAfterLogin?.())continue;
       if(page.dialogResult){receipt=page.dialogResult;break;}
       if(['login','provider'].includes(page.route)){receipt={status:'login',reason:'login_required'};break;}
       const brandSlot=task.kind==='brand2'?1:0,primary=dailyTicket(task,date,brandSlot,this.now()),confirmation=dailyTicket(task,date,1,this.now());
       const request={site:task.site,kind:task.kind,date,autoClaim:!quizTask&&mayAct(),attempted:this.ledger.consumed(primary),confirmationAttempted:task.key==='keymedi:attendance'&&this.ledger.consumed(confirmation),checkId:date+':'+taskBegan};
       const context=this.receiptContext?.(task.site);
       const inspected={url:page.url,version:page.version};
       reads++;const reply=await page.call('daily.js',[request]);
       if(brand&&!run.claimSent&&(!mayAct()||context!==this.receiptContext?.(task.site))){staleReceipt=true;receipt={status:'unknown',reason:'scope_changed'};break;}
       if(reply.reason==='docple_visible_receipt'&&(!allowed()||!this.taskSelected(key)||this.ledger.snapshot().paused||context!==this.receiptContext?.(task.site))){staleReceipt=true;receipt={status:'unknown',reason:'scope_changed'};break;}
       receipt={...reply,reason:safeReason(reply.reason)};
       // A status-only check can observe a manual completion made after the
       // answer read. Keep the confirmed answer but retire the manual prompt.
       if(quizTask&&reply.reason==='today_quiz_visual'&&['complete','failed'].includes(reply.status)&&allowed()){
        receipt={status:reply.status==='complete'?'complete':'wrong',reason:reply.status==='complete'?'already_participated':reply.reason,submitted:false};
        this.store.record(date,'quizAuto',receipt,this.now());break;
       }
       if(reply.status==='action'){
        if(!actionAllowed(task,page.url,reply.action)){receipt={status:'unknown',reason:'policy_rejected'};break;}
        const claim=reply.action.type!=='navigate';let ticket=null;
        const current=()=>mayAct()&&context===this.receiptContext?.(task.site);
        if(claim){
         if(!current()){receipt={status:'pending',reason:readOnly?'read_only':'scope_changed'};break;}
         if(inspected.url!==page.url||inspected.version!==page.version)throw Error('page_changed');
         const input=reply.action.type==='claim_confirm'?confirmation:primary;
         ticket=this.ledger.reserve(input,this.now());if(!ticket||!this.ledger.beginDispatch(ticket,this.now())){receipt={status:'unknown',reason:'duplicate_prevented'};break;}
         tickets.push(ticket);run.claimSent=true;claimAt=this.now();
         this.store.record(date,key,{status:'unknown',reason:'claim_started',attempted:true,confirmationAttempted:reply.action.type==='claim_confirm'});
         if(reply.action.type==='claim_confirm')page.allowPopups(false);
         emit('dispatch',{attempted:true});
        }else{
         const marker=JSON.stringify([page.url,reply.action.selector,reply.action.label]);if(menuMarkers.has(marker)||++navigations>3){receipt={status:'unknown',reason:'task_limit'};break;}menuMarkers.add(marker);
        }
        // Page readiness and a native confirmation can both outlive the original grant.
        if(claim)authorizeClaim=()=>ticket.epoch===this.ledger.activeEpoch&&current();
        const authorize=claim?authorizeClaim:brand?current:allowed;
        if(!authorize())throw Error('scope_changed');
        const options={navigation:true,expectedDocument:inspected,authorize};
        const execution=await page.call('daily.js',[{...request,phase:'execute',action:reply.action,allowClaim:claim,...(claim?reply.action.type==='claim_confirm'?{confirmationAttempted:false}:{attempted:false}:{})}],options);
        if(claim&&execution.executed===false){this.ledger.releaseUnexecuted(ticket,false);tickets=tickets.filter(t=>t!==ticket);run.claimSent=tickets.length>0;receipt={status:'unknown',reason:execution.reason};break;}
        await this.sleep(600,controller.signal);continue;
       }
       if(['complete','none','offday','scheduled','login','failed'].includes(reply.status)){break;}
       if(reply.status==='pending'&&!run.claimSent){if(request.attempted||request.confirmationAttempted)receipt={status:'unknown',reason:'duplicate_prevented'};break;}
       if(brand&&!run.claimSent){
        if(reply.reason==='brand_control_ambiguous')break;
        if(reply.reason==='brand_recommendation_unavailable'&&this.now()-taskBegan>=30000){
         receipt=navigations?{status:'unknown',reason:'navigation_unconfirmed'}:{status:'ended',reason:reply.reason,attempted:false};break;
        }
       }
       if(claimAt&&this.now()-claimAt>=45000||!claimAt&&this.now()-taskBegan>=45000)break;
       await this.sleep(900,controller.signal);
      }
     }
    }catch(error){receipt={status:'unknown',reason:safeReason(controller.signal.aborted?run.reason==='finished'?'cancelled':run.reason:error.code??error.message)};}
    finally{
     if(run.claimSent&&receipt.status==='login')receipt={status:'unknown',reason:'provider_result_unconfirmed'};
     for(const ticket of tickets)this.ledger.finish(ticket,receipt.status==='complete'?'confirmed':'unknown',this.now());
     emit('result',{...cleanReceipt(receipt,this.now()),attempted:receipt.submitted===true||tickets.length>0,elapsedMs:Math.max(0,this.now()-taskBegan),evidence:receipt.status==='complete'?receipt.submitted===true||tickets.length>0?'observed_after_pc_action':'existing_observed':'unconfirmed'});
     receipt={...receipt,attempted:receipt.attempted===true||receipt.submitted===true||tickets.length>0||old?.attempted===true,reads,navigations,elapsedMs:Math.max(0,this.now()-taskBegan)};
     if(key==='docple:attendance'&&receipt.reason==='site_wait')receipt.waitUntil=this.siteWait?.status('docple')?.until??0;
     if(key==='hmp:capsule'&&receipt.status==='login'&&!receipt.attempted&&!this.ledger.consumed(dailyTicket(task,date,0,this.now())))receipt.reason='hmp_login_before_claim';
     if(!staleReceipt)this.store.record(date,key,receipt,this.now());run.claimSent=false;run.page?.close();run.page=null;completed++;publish(task.label+' 확인 종료');
    }
   }
  }finally{
   run.page?.close();if(this.active===run)this.active=null;
   this.last={running:false,date,key:run.key,site:run.site,completed,total:keys.length,reason:controller.signal.aborted?run.reason==='finished'?'cancelled':run.reason:run.reason,progress:'오늘 출석·퀴즈 확인 종료',readOnly,remaining:[...run.remaining]};this.onChange(this.snapshot());
  }
  return this.snapshot();
 }
}
