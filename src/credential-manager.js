import {kstDate} from './schedule.js';
import {automaticEntrySite} from './entry-support.js';
import {ActionFuses} from './action-fuses.js';
import {randomUUID} from 'node:crypto';
import {CredentialVault} from './credential-vault.js';
import {CredentialAttempts} from './credential-attempts.js';
import {CredentialRunner} from './credential-runner.js';
import {credentialSite,quickCredentialSite,credentialDetail,credentialInput,safeCredentialStatus,allowedCredentialPage} from './credential-policy.js';
import {join} from 'node:path';
import {inspectDocpleSession} from './credential-session.js';
import {allowedNavigation} from './security.js';
export class CredentialManager{
 #settingErrors=new Map();
 constructor({directory,applicationId,protect,createPage,automaticAllowed,isManualOpen,siteAvailable=()=>true,onChange=()=>{},onSettingsChange=()=>{},now=Date.now,developer=false}){
  this.onSettingsChange=onSettingsChange;
  Object.assign(this,{createPage,automaticAllowed,isManualOpen,siteAvailable,onChange,now});this.vault=new CredentialVault(join(directory,'credentials-v1.json'),applicationId,protect);this.attempts=new CredentialAttempts(join(directory,'credential-attempts-v1.json'),{developer});this.dailyFuses=new ActionFuses(join(directory,'credential-action-fuses-v1.json'));this.runner=new CredentialRunner({attempts:this.attempts,now});this.active=null;this.last=new Map();
 }
 get busy(){return !!this.active;}
 snapshot(){return {dailyLogin:this.dailyFuses.summary().ckd,vault:this.vault.snapshot(),settingErrors:[...this.#settingErrors.values()],attempts:this.attempts.snapshot(),active:this.active?{site:this.active.site,kind:this.active.kind}:null,results:[...this.last].map(([site,result])=>({site,...result}))};}
 cancel(site){if(this.active&&(!site||this.active.site===site)){this.active.controller.abort();this.active.page?.close();}}
 cancelRequest(site,requestId){
  const run=this.active;
  if(!run||run.automatic||run.site!==site||!requestId||run.requestId!==requestId||run.controller.signal.aborted)return false;
  this.cancel(site);return true;
 }
 #changeSetting(site,action,write){
  if(action!=='enable')this.cancel(site);
  try{write();}
  catch(error){
   if(error.message!=='storage_error')throw error;
   // The failed vault blocks every login now. Retire those grants before a
   // healthy restart can read the old account file and restore them.
   if(this.active?.automatic&&!this.active.controller.signal.aborted)this.cancel();
   const stopped=this.onSettingsChange(false);
   const result={ok:false,site,status:'storage_error',action,reason:stopped?.reason??'credential_storage_error'};
   this.#settingErrors.set(site,result);this.onChange();return result;
  }
  this.#settingErrors.delete(site);
  if(action==='remove')this.last.set(site,{status:'removed',at:this.now()});
  this.onSettingsChange(true);this.onChange();return {ok:true};
 }
 remove(site){return this.#changeSetting(site,'remove',()=>this.vault.remove(site));}
 setAutomatic(site,value){return this.#changeSetting(site,value?'enable':'disable',()=>this.vault.setAutomatic(site,value));}
 async #operation(site,kind,work,{signal,automatic=false,userInitiated=false,withinScope=()=>true,requestId,onStart}={}){
  if(!credentialSite(site))return {status:'blocked'};
  if(requestId!==undefined&&(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/.test(requestId)))return {status:'blocked'};
  if(!withinScope())return {status:'cancelled'};
  if(this.active||this.isManualOpen(site))return {status:'busy'};
  if(!this.vault.available())return {status:'storage_unavailable'};
  if(!this.siteAvailable(site)){
   const result={status:'site_wait',at:this.now(),kind,automatic,attempted:false,submitted:false};
   this.last.set(site,result);this.onChange();return result;
  }
  if(automatic&&(!this.automaticAllowed(site)||!this.vault.enabled(site)))return {status:'disabled'};
  const explicitQuick=kind==='recover'&&automatic&&userInitiated&&quickCredentialSite(site);
  const epoch=this.vault.epoch(site),date=kstDate(this.now());
  const decision=this.attempts.decision(site,this.now(),kind==='save',automatic,explicitQuick);
  if(decision!=='ready'&&!(explicitQuick&&decision==='disabled')&&!(kind==='recover'&&['cooldown','daily_limit'].includes(decision))){
   const result={status:decision,at:this.now(),attempted:false,submitted:false,retryAt:this.attempts.retryAt(site,this.now(),{automatic}),kind,automatic};
   const old=this.last.get(site);if(old?.submitted&&old.trace)result.previous={status:old.status,at:old.at,kind:old.kind,submitted:true,attempted:old.attempted===true,reads:old.reads,elapsedMs:old.elapsedMs,trace:old.trace};
   else if(old?.previous)result.previous=old.previous;
   this.last.set(site,result);this.onChange();return result;
  }
  const controller=new AbortController(),abort=()=>controller.abort();if(signal?.aborted)controller.abort();signal?.addEventListener('abort',abort,{once:true});
  const run={site,kind,automatic,controller,page:null,requestId};this.active=run;this.onChange();let result={status:'unknown'};
  try{
   if(controller.signal.aborted||!withinScope())return result={status:'cancelled'};
   onStart?.(site);
   run.page=await this.createPage(site,controller.signal,{validation:kind==='save',partition:'credential-validation-'+randomUUID()});
   const current=()=>!controller.signal.aborted&&withinScope()&&(!automatic||this.siteAvailable(site)&&this.automaticAllowed(site)&&this.vault.enabled(site)&&
    this.vault.epoch(site)===epoch&&kstDate(this.now())===date&&!this.isManualOpen(site));
   result=await work(run.page,controller.signal,current);
   if(automatic&&!current())result={...result,status:this.siteAvailable(site)?'cancelled':'site_wait'};
   if(!controller.signal.aborted&&!['authenticated','saved'].includes(result.status)&&!this.siteAvailable(site))result={...result,status:'site_wait'};
   if(kind==='recover'&&result.status==='authenticated'){
    await run.page.flushSession?.();
    if(automatic&&!current())result={...result,status:this.siteAvailable(site)?'cancelled':'site_wait'};
   }
  }catch(error){result={status:safeCredentialStatus(controller.signal.aborted?'cancelled':error.code??error.message)};}
  finally{run.page?.close();signal?.removeEventListener('abort',abort);if(this.active===run)this.active=null;this.last.set(site,{status:result.status,at:this.now(),kind,automatic,attempted:result.attempted===true,submitted:result.submitted===true,retryAt:this.attempts.retryAt(site,this.now(),{automatic}),...credentialDetail(result.detail),...(Array.isArray(result.trace)?{trace:result.trace}:{}),...(Number.isSafeInteger(result.reads)?{reads:result.reads,elapsedMs:result.elapsedMs}:{})});this.onChange();}
  return {...result,retryAt:this.attempts.retryAt(site,this.now(),{automatic})};
 }
 async save(site,id,password,automatic,{requestId,onStart}={}){
  let candidate={id,password};id='';password='';
  try{
   if(!credentialInput(candidate)||typeof automatic!=='boolean')return {status:'blocked'};
   return await this.#operation(site,'save',async(page,signal,allowed)=>{
    const result=await this.runner.run(site,page,{candidate,validation:true,signal,allowed});
    if(result.status!=='authenticated'||!result.submitted||!allowed())return result;
    if(!this.siteAvailable(site))return {...result,status:'site_wait'};
    this.vault.save(site,candidate,automatic,this.now());this.attempts.reset(site);return {...result,status:'saved'};
   },{requestId,onStart});
  }finally{candidate.id='';candidate.password='';candidate=null;}
 }
 async prepareCollection(site,signal,{userInitiated=false}={}){
  if(site!=='ckd'||!this.automaticAllowed(site)||!this.vault.enabled(site)||this.busy||this.isManualOpen(site))return;
  if(userInitiated){
   const epoch=this.vault.epoch(site),date=kstDate(this.now());
   const current=()=>!signal?.aborted&&this.vault.epoch(site)===epoch&&this.vault.enabled(site)&&
    this.automaticAllowed(site)&&!this.isManualOpen(site)&&kstDate(this.now())===date;
   if(!current())return {recoveryHandled:true,status:'cancelled'};
   let claimedAt,recorded=false,result={status:'unknown',submitted:false};
   const beforeSubmit=()=>{
    if(!current())return 'cancelled';
    const at=this.now();
    if(this.dailyFuses.failed)return 'storage_error';
    if(!this.dailyFuses.claimCkd(at))return 'daily_limit';
    claimedAt=at;
    return true;
   };
   try{
    result=await this.recover(site,{signal,automatic:true,userInitiated:true,beforeSubmit});
    if(!current())result={...result,status:'cancelled'};
   }finally{
    if(claimedAt!==undefined)recorded=this.dailyFuses.finishCkd(claimedAt,result,this.now());
   }
   const outcome={recoveryHandled:true,status:this.#catalogStatus(site,result)};
   // A login verified in the existing browser profile can continue the browser
   // catalog. Only this operation's durable lease and confirmed POST admit the API.
   if(recorded&&result.status==='authenticated'&&result.submitted===true){
    return {...outcome,authenticated:true,date,accountEpoch:epoch};
   }
   return outcome;
  }
  const epoch=this.vault.epoch(site),at=this.now();if(this.attempts.decision(site,at,false,true)!=='ready'||signal?.aborted||!this.dailyFuses.claimCkd(at))return;let result={status:'unknown',submitted:false};
  try{result=await this.recover(site,{signal,automatic:true,freshCollection:true});}finally{this.dailyFuses.finishCkd(at,result,this.now());}
  if(result.status==='authenticated'&&result.submitted===true&&!signal?.aborted&&this.vault.epoch(site)===epoch)return {authenticated:true,date:kstDate(this.now()),accountEpoch:epoch};
 }
 async prepareCatalogSession(site,signal,options={}){
  if(site==='ckd'){
   // A completed daily login cannot authorize another fresh login or API read.
   // Let the catalog request normal recovery only if the session has expired.
   const daily=this.dailyFuses.summary().ckd;
   if(options.userInitiated&&!this.dailyFuses.failed&&daily?.date===kstDate(this.now())&&
      daily.submitted&&daily.outcome==='authenticated')return;
   return this.prepareCollection(site,signal,options);
  }
  if(site==='whodadoc'&&options.userInitiated&&this.automaticAllowed(site)&&this.vault.enabled(site)){
   const epoch=this.vault.epoch(site),date=kstDate(this.now());
   const result=await this.recover(site,{automatic:true,userInitiated:true,signal});
   const prepared={recoveryHandled:true,status:this.#catalogStatus(site,result)};
   if(result.submitted&&result.detail==='post_login_password_form'){
    const previous=this.last.get(site);
    // This callback annotates the existing attempt. It never grants another submit.
    prepared.confirmCatalogSession=()=>{
     if(signal.aborted||kstDate(this.now())!==date||this.vault.epoch(site)!==epoch||!this.vault.enabled(site)||
        !this.automaticAllowed(site)||this.isManualOpen(site)||this.last.get(site)!==previous)return false;
     this.last.set(site,{...previous,catalogSessionConfirmed:true});this.onChange();return true;
    };
   }
   return prepared;
  }
 }
 #catalogStatus(site,result){
  if(result.status!=='disabled'||!this.automaticAllowed(site)||!this.vault.enabled(site))return result.status;
  return this.attempts.data.sites[site]?.disabled?'rejected':'already_submitted';
 }
 async recoverCatalog(site,signal,{since}={}){
  if(!this.vault.has(site))return {status:'not_saved'};
  if(!this.vault.available())return {status:'storage_unavailable'};
  if(this.attempts.failed)return {status:'storage_error'};
  if(!this.siteAvailable(site))return {status:'site_wait'};
  if(!this.automaticAllowed(site)||!this.vault.enabled(site))return {status:'disabled'};
  const newAttemptAllowed=()=>since===undefined||
   Number.isSafeInteger(since)&&since>0&&since<=this.now()&&kstDate(since)===kstDate(this.now())&&!this.attempts.reservedSince(site,since);
  if(!newAttemptAllowed())return {status:'already_submitted'};
  const result=await this.recover(site,{automatic:true,signal,beforeSubmit:()=>newAttemptAllowed()||'already_submitted'});
  return {...result,status:this.#catalogStatus(site,result)};
 }
 async recover(site,options={}){
  if(!this.vault.has(site))return {status:'not_saved'};
  return this.#operation(site,'recover',async(page,signal,allowed)=>this.runner.run(site,page,{readCredentials:()=>this.vault.read(site,{automatic:options.automatic===true}),automatic:options.automatic===true,userInitiated:options.userInitiated===true,beforeSubmit:options.beforeSubmit,freshCollection:site==='ckd'&&options.freshCollection===true,signal,allowed}),options);
 }
 async verifyPage(site,page){
  await page.ready?.();const input={site,mode:'verify',nonce:'readonly_session_123456789',pageTag:'1:'+Math.max(1,page.version),expectedUrl:page.url,diagnostics:false};
  let reply=await page.call('credential-login.js',[input]);
  if(site==='docple'&&['authenticated','unknown','login_required'].includes(reply.status)&&reply.evidence?.passwordShown!==true&&!reply.evidence?.barrierReason){
   const server=await inspectDocpleSession(page,{now:this.now});
   if(page.url===credentialSite('docple').entry||server.status==='authenticated'||server.status==='login_required')reply=server;
  }
  if(site==='dtalks'&&reply.status==='unknown'){
   const supplement=await page.call('credential-page-state.js',[{...input,validation:false}]);if(supplement.status==='authenticated')reply=supplement;
  }
  return safeCredentialStatus(reply.status);
 }
 wrapPage(site,page,{purpose='read',canRecover}={}){
  if(purpose==='lounge'&&site==='keymedi'){
   let tried=false;
   page.recoverLoungeSession=async(inlineLogin=false)=>{
    const withinScope=()=>!page.closed&&!page.signal.aborted&&canRecover?.()===true;
    if(tried||!withinScope())return;
    if(!allowedCredentialPage(site,page.url)&&!(inlineLogin&&page.url==='https://www.keymedi.com/drlounge'))return;
    if(!this.siteAvailable(site))return 'site_wait';
    if(!this.automaticAllowed(site)||!this.vault.enabled(site))return;
    tried=true;
    const result=await this.recover(site,{automatic:true,signal:page.signal,withinScope});
    return result.status;
   };
   return page;
  }
  const load=page.load.bind(page),call=page.call.bind(page);let recovering=false,tried=false,target='';
  const canTry=()=>!tried&&!recovering&&!page.closed&&!page.signal?.aborted&&
   (purpose!=='entry'||automaticEntrySite(site))&&(!canRecover||canRecover())&&
   (!page.dialogResult||page.dialogResult.status==='login'&&page.dialogResult.reason==='login_required');
  const recover=async()=>{
   if(!target||!canTry()||!this.vault.enabled(site))return false;
   if(!this.siteAvailable(site))throw Error('site_wait');
   if(!this.automaticAllowed(site))return false;
   const expired=page.dialogResult,epoch=this.vault.epoch(site);
   const withinScope=()=>!page.closed&&!page.signal?.aborted&&this.vault.epoch(site)===epoch&&
    (!canRecover||canRecover())&&(!page.dialogResult||page.dialogResult===expired);
   tried=true;recovering=true;
   try{
    const result=await this.recover(site,{automatic:true,signal:page.signal,withinScope});
    if(result.status==='site_wait')throw Error('site_wait');
    if(result.status!=='authenticated'||!withinScope()||!this.automaticAllowed(site)||!this.vault.enabled(site))return false;
    if(expired&&page.dialogResult===expired)page.dialogResult=null;
    await load(target);return withinScope()&&this.automaticAllowed(site)&&this.vault.enabled(site);
   }
   finally{recovering=false;}
  };
  page.resumeAfterLogin=async()=>allowedNavigation(site,page.url)&&
   (['login','provider'].includes(page.route)||page.dialogResult?.status==='login'||page.entryObstacle?.()?.status==='login')&&await recover();
  page.load=async url=>{
   if(purpose==='entry'&&!automaticEntrySite(site))throw Error('disabled');target=url;await load(url);
   if(!canTry()||!this.automaticAllowed(site)||!this.vault.enabled(site))return;
   if(site==='docple'&&await page.hasDocpleReceipt?.(kstDate(this.now())))return;
   const state=await this.verifyPage(site,page);if(state!=='login_required')return;
   await recover();
  };
  page.call=async(name,args,options)=>{
   if(name.startsWith('credential-')||options?.navigation)return call(name,args,options);
   const restored={status:'loading',reason:'document_loading',sessionRecovered:true,events:[]};
   try{
    const result=await call(name,args,options);
    return (result.status==='login'||result.reason==='login_required')&&await recover()?restored:result;
   }catch(error){
    if((error.code??error.message)==='page_changed'&&await page.resumeAfterLogin())return restored;
    throw error;
   }
  };return page;
 }
}
