import {kstDate} from './schedule.js';
import {randomUUID} from 'node:crypto';
import {credentialSite,quickCredentialSite,allowedCredentialPage,safeCredentialStatus,bareDoctorvilleProvider,settlingDoctorvilleProvider} from './credential-policy.js';
import {waitFor} from './async-work.js';
import {credentialObservation,recordCredentialObservation} from './credential-diagnostics.js';
import {inspectDocpleSession} from './credential-session.js';
import {siteById} from './security.js';
const terminal=new Set(['challenge','rejected','blocked','stale']);
export class CredentialRunner{
 constructor({attempts,now=Date.now,sleep=waitFor}){Object.assign(this,{attempts,now,sleep});}
 async run(site,page,{candidate,readCredentials,validation=false,automatic=false,freshCollection=false,userInitiated=false,beforeSubmit,signal,allowed=()=>true,onChange=()=>{}}){
  const policy=credentialSite(site),nonce=randomUUID().replace(/-/g,''),began=this.now();let attempted=false,submitted=false,at=0,usedProbe=false,reads=0,ready=0,lastVersion=-1,status='unknown',manualSince=0,submittedVersion=-1,refreshed=false,settledReads=0;
  const quickSession=userInitiated&&automatic&&!validation&&quickCredentialSite(site);
  let freshLogout=false,whodadocResultChecked=false,resultDetail;
  let failureCode,providerRead=false,providerWaits=0,lastUrl='',docpleHomeChecked=false;
  const trace=[],observe=(phase,reply)=>recordCredentialObservation(trace,credentialObservation(site,page,phase,reply,this.now()-began));
  const live=()=>!signal.aborted&&(!freshCollection||kstDate(this.now())===kstDate(began))&&allowed()&&!page.closed&&this.now()-began<90000&&(!attempted||this.now()-at<(validation?45000:20000));
  // The original background proof rejects candidate-validation fields, even
  // validation:false. Keep candidate validation and saved recovery distinct.
  const request=mode=>({site,mode,nonce,pageTag:'1:'+Math.max(1,page.version),expectedUrl:page.url,diagnostics:true,...(validation?{validation:true,validationSubmitted:submitted}:{backgroundRecovery:true,backgroundSubmitted:submitted,...(freshCollection?{ckdFreshCollection:true}:{})})});
  const verify=async()=>{
   page.setValidationPhase?.('verify');
   await page.ready?.();
   const input={...request('verify'),revealCkdMenu:submitted};let reply=await page.call('credential-login.js',[input]),phase='verify';reads++;
   if(site==='keymedi'&&submitted&&reply.status==='unknown'){
    const name=validation?'credential-keymedi-proof.js':'credential-background-keymedi-proof.js';
    reply=await page.call(name,[{...input,serverProbeStart:false,serverProbeAvailable:!usedProbe},reply]);
    if(!usedProbe&&reply.evidence?.serverProbeOutcome==='ready'){usedProbe=true;reply=await page.call(name,[{...input,serverProbeStart:true,serverProbeAvailable:false},reply]);}
    phase='provider';
   }
   if(site==='doctorville'&&submitted&&reply.status==='unknown'&&allowedCredentialPage(site,page.url)){
    const supplement=await page.call('credential-page-state.js',[input]);
    reply={...reply,...(supplement.status==='manual'?{status:'manual',detail:supplement.detail}:{}),evidence:{...reply.evidence,...supplement.evidence}};phase='provider';
   }
   if(site==='hmp'&&submitted&&['unknown','login_required'].includes(reply.status)&&!reply.evidence?.barrierReason){
    const supplement=await page.call('credential-page-state.js',[input]);
    reply={...reply,...(supplement.status==='manual'?{status:'manual'}:{}),evidence:{...reply.evidence,...supplement.evidence}};phase='provider';
   }
   if(site==='docple'&&['authenticated','unknown','login_required'].includes(reply.status)&&reply.evidence?.passwordShown!==true&&!reply.evidence?.barrierReason){
    const server=await inspectDocpleSession(page,{signal,now:this.now,sleep:this.sleep,allowed,nonce});
    if(page.url===policy.entry||['authenticated','login_required'].includes(server.status)){reply={...server};phase='provider';}
   }
   if(site==='dtalks'&&submitted&&reply.status==='unknown'){
    const state=page.diagnostics?.(),actual=state?.credentialNetworkEnabled===true&&state.credentialRequests>0&&state.credentialResponses>0&&state.credentialHttpStatus>=200&&state.credentialHttpStatus<400;
    const supplement=await page.call('credential-page-state.js',[{...input,dtalksProtectedRead:refreshed,dtalksAuthResponse:actual}]);
    reply={...reply,...(supplement.status==='authenticated'?{status:'authenticated'}:{}),evidence:{...reply.evidence,...supplement.evidence}};phase='provider';
   }
   const network=page.diagnostics?.();
   if(submitted&&['unknown','loading'].includes(reply.status)&&network?.credentialNetworkEnabled===true&&network.credentialResponses>0&&network.credentialHttpStatus>=500){reply={...reply,status:'network_error'};phase='provider';}
   observe(phase,reply);
   return reply;
  };
  page.credentialDialog=true;page.waitingForLoginForm=automatic&&!validation;
  try{
   if(!policy||!live())return {status:'cancelled',attempted:false,submitted:false};
   // Use the same reviewed, encoded provider entry as the working manual
   // login window. The snapshot route/query and all credential checks remain.
   let quickLoginOpened=false;
   try{await page.load(quickSession?policy.entry:site==='doctorville'?siteById(site).loginUrl:policy.url);}
   catch(error){
    if(!quickSession||site!=='whodadoc'||error.code!=='policy_rejected'||!live()||page.dialogResult)throw error;
    quickLoginOpened=true;
    observe('refresh',{status:'loading'});await page.load(policy.url);
   }
   await page.enableCredentialDiagnostics?.();observe('open',{status:'ready'});
   if(quickSession&&!allowedCredentialPage(site,page.url)){
    const existing=await verify();
    if(page.dialogResult)return {status:safeCredentialStatus(page.dialogResult.status),attempted,submitted,reads,trace};
    if(!live())return {status:'cancelled',attempted,submitted,reads,trace};
    if(existing.status==='authenticated')return {status:'authenticated',attempted,submitted,reads,trace,elapsedMs:this.now()-began};
    if(!['unknown','loading','login_required'].includes(existing.status)||existing.evidence?.barrierReason){
     return {status:safeCredentialStatus(existing.status),attempted,submitted,reads,trace};
    }
    if(!allowedCredentialPage(site,page.url)){
     if(quickLoginOpened||existing.status==='loading'||page.url!==policy.entry||existing.evidence?.passwordShown===true){
      return {status:safeCredentialStatus(existing.status),attempted,submitted,reads,trace};
     }
     const permit=this.attempts.decision(site,this.now(),false,true,true);
     if(permit!=='ready')return {status:permit,attempted,submitted,reads,trace};
     await page.load(policy.url);
    }
   }
   while(live()){
    await page.ready?.();if(!live())break;
    if(page.dialogResult){status=safeCredentialStatus(page.dialogResult.status);break;}
    // The fixed login route can send a saved profile to the home page without
    // showing a form. Verify its protected calendar once. Never fill home or
    // consider the redirect itself an authenticated session.
    if(site==='docple'&&!validation&&!attempted&&!docpleHomeChecked&&page.url==='https://docple-plus.com/'){
     docpleHomeChecked=true;observe('refresh',{status:'loading'});await page.load(policy.entry);continue;
    }
    if(site==='doctorville'&&(!validation||submitted)&&settlingDoctorvilleProvider(page.url)){
     // A provider SPA can replace its route before its asynchronous SSO flow
     // reaches the site. Observe only; no script, secret, navigation or POST.
     ready=0;lastVersion=-1;lastUrl='';
     if(providerWaits<20){providerWaits++;observe('provider',{status:'loading',evidence:{providerSettling:true}});await this.sleep(400,signal);continue;}
    }
    if(site==='doctorville'&&!validation&&!attempted&&!providerRead&&bareDoctorvilleProvider(page.url)){
     providerRead=true;
     const landing=await page.call('credential-provider-landing.js',[request('verify')]);reads++;observe('provider',landing);
     if(landing.status!=='ready'){status=landing.status==='loading'?'probe_unready':safeCredentialStatus(landing.status);break;}
     // Restore only the site's own fixed GET flow; never fill this provider
     // landing, clear its storage, follow its links or replay a submitted login.
     observe('refresh',{status:'loading'});await page.load(policy.entry);continue;
    }
    let reply;
    if(attempted||site==='docple'&&docpleHomeChecked&&page.url===policy.entry){
     reply=await verify();
     if(!attempted&&reply.status!=='authenticated'){status=safeCredentialStatus(reply.status);break;}
    }
    else{page.setValidationPhase?.('probe');reply=await page.call('credential-login.js',[request('probe')]);reads++;observe('probe',reply);}
    if(!attempted&&!validation&&site==='dtalks'&&['unknown','manual'].includes(reply.status)&&!reply.evidence?.barrierReason){
     const supplement=await page.call('credential-page-state.js',[{...request('verify'),validation:false}]);
     if(supplement.status==='authenticated')reply=supplement;observe('provider',supplement);
    }
    status=safeCredentialStatus(reply.status);onChange(status);
    // Do not close a Docple login worker on a transient SPA logout label.
    // Read the original protected calendar before declaring the profile ready.
    if(site==='docple'&&status==='authenticated'&&reply.evidence?.authEvidenceSource==='docple_server_calendar')refreshed=true;
    if(site==='docple'&&status==='authenticated'&&!refreshed){
     if(validation&&(!attempted||!submitted)){status='manual';break;}
     refreshed=true;observe('refresh',{status:'loading'});await page.load(policy.entry);
     reply=await verify();status=safeCredentialStatus(reply.status);
     if(status!=='authenticated'){if(terminal.has(status)||['manual','network_error','login_required'].includes(status))break;await this.sleep(350,signal);continue;}
    }
    if(status==='authenticated'&&site==='ckd'&&freshCollection&&!submitted&&!freshLogout){
     freshLogout=true;const logout=await page.call('credential-login.js',[request('ckd_logout')],{navigation:true,authorize:live});
     if(!live()||logout.status!=='pending'){status='probe_unready';break;}
     ready=0;lastVersion=-1;await this.sleep(400,signal);continue;
    }
    if(status==='authenticated'){
     if(validation&&(!attempted||!submitted)){status='manual';break;}
     return {status,attempted,submitted,reads,trace,elapsedMs:Math.max(0,this.now()-began)};
    }
    if(terminal.has(status)||attempted&&['manual','network_error'].includes(status))break;
    if(attempted){
     // A legacy POST can finish on a blank result document while the server
     // session is already established. Read the fixed protected catalog once;
     // never replay its POST or treat a destination alone as authentication.
     const evidence=reply.evidence;
     // The original Whodadoc handler can choose a destination which navigation
     // policy blocks. Keep that policy; re-read only its fixed PC entry once,
     // after a real auth response and this operation's single submission ACK.
     const native=page.diagnostics?.();
     // HMP's original POST can leave its result document with conflicting
     // form markup. That document is never authentication proof. Re-read the
     // fixed protected catalog once after a real successful auth response;
     // explicit password changes/challenges still stop before this branch.
     if(site==='hmp'&&submitted&&!refreshed&&['unknown','login_required'].includes(status)&&evidence?.observed===true&&!evidence.barrierReason&&evidence.hmpLoginResult===true&&evidence.hmpAdditionalStep===false&&evidence.logoutSameOrigin===true&&evidence.loginShown===false&&page.version!==submittedVersion&&native?.credentialNetworkEnabled===true&&native.credentialRequests===1&&native.credentialResponses>0&&native.credentialHttpStatus>=200&&native.credentialHttpStatus<400){
      refreshed=true;observe('refresh',{status:'loading'});await page.load(policy.entry);continue;
     }
     if(site==='whodadoc'&&submitted&&!refreshed&&['unknown','login_required'].includes(status)&&evidence?.observed===true&&!evidence.barrierReason&&native?.credentialNetworkEnabled===true&&native.credentialRequests===1&&native.credentialResponses>0&&native.credentialHttpStatus>=200&&native.credentialHttpStatus<400&&this.now()-at>=1200){
      let readEntry=native.navigationBlocked>0;
      const changedResult=!validation&&page.version!==submittedVersion&&page.url.startsWith('https://hcp.whodadoc.com/')&&!allowedCredentialPage(site,page.url);
      if(changedResult&&evidence.passwordShown===true){
       // A different document can ask for a password or another account step.
       // Leave it alone and let a transient rendering settle as before.
       readEntry=false;
       if(this.now()-at>4000){
        const form=await page.call('credential-page-state.js',[request('verify')]);
        if(!live()||page.dialogResult)continue;
        if(form.status!=='manual'){await this.sleep(350,signal);continue;}
        status='manual';
        resultDetail=form.detail==='post_login_password_change'?form.detail:'post_login_password_form';
        break;
       }
      }else if(changedResult&&!readEntry&&!whodadocResultChecked&&status==='unknown'&&evidence.passwordShown===false&&evidence.loginShown===false&&evidence.logoutShown===false&&page.url!==policy.entry){
       whodadocResultChecked=true;
       const result=await page.call('credential-page-state.js',[request('verify')]);
       readEntry=result.evidence?.whodadocEmptyResult===true;
      }
      if(readEntry&&live()&&!page.dialogResult){refreshed=true;observe('refresh',{status:'loading'});await page.load(policy.entry);continue;}
     }
     if(site==='docple'&&submitted&&!refreshed&&status==='unknown'&&evidence?.observed===true&&evidence.loginShown===false&&evidence.passwordShown===false&&this.now()-at>=1200){
      refreshed=true;observe('refresh',{status:'loading'});await page.load(policy.entry);continue;
     }
     if(site==='dtalks'&&submitted&&!refreshed&&status==='unknown'&&page.version!==submittedVersion&&!allowedCredentialPage(site,page.url)&&evidence?.observed===true&&evidence.loginShown===false&&evidence.passwordShown===false&&evidence.logoutShown===false){
      settledReads++;
      if(settledReads>=2&&this.now()-at>=1200){refreshed=true;observe('refresh',{status:'loading'});await page.load(policy.entry);settledReads=0;continue;}
     }else settledReads=0;
     if(status==='login_required'&&this.now()-at>4000)break;await this.sleep(350,signal);continue;
    }
    if(status==='ready'&&allowedCredentialPage(site,page.url)){
     ready=lastVersion===page.version&&lastUrl===page.url?ready+1:1;lastVersion=page.version;lastUrl=page.url;
     if(ready<2){await this.sleep(250,signal);continue;}
     if(!live()){status='cancelled';break;}
     if(beforeSubmit){
      const decision=this.attempts.decision(site,this.now(),validation,automatic,userInitiated);
      if(decision!=='ready'){status=decision;break;}
      const checked=beforeSubmit();if(checked!==true){status=safeCredentialStatus(checked);break;}
     }
     const permit=this.attempts.reserve(site,this.now(),{validation,automatic,userInitiated});if(permit!=='ready'){status=permit;break;}
     page.waitingForLoginForm=false;attempted=true;at=this.now();submittedVersion=page.version;onChange('submitted');
     page.allowPopups?.(true);
     // call() waits for Chromium before it injects the form action. The
     // original document and consent must still be current at that boundary.
     const dispatch={navigation:true,authorize:live,expectedDocument:{url:lastUrl,version:lastVersion}};
     // Secrets are decrypted only after a current ready probe and durable lease.
     let credentials=null;
     try{
      if(!live()){status='cancelled';break;}
      if(page.version!==lastVersion||page.url!==lastUrl){status='stale';break;}
      credentials=candidate??readCredentials();if(!credentials||!live()){status='cancelled';break;}
      page.setValidationPhase?.('dispatch');
      reply=await page.call('credential-login.js',[{...request('fill'),id:credentials.id,password:credentials.password}],dispatch);
      submitted=reply.submitted===true;observe('fill',reply);
     }finally{if(credentials&&credentials!==candidate){credentials.id='';credentials.password='';}credentials=null;}
     if(reply.status==='pending')for(let i=0;i<3&&live()&&!submitted;i++){
      await this.sleep(200,signal);
      if(!live())break;
      if(page.version!==lastVersion||page.url!==lastUrl){reply={status:'stale'};break;}
      reply=await page.call('credential-login.js',[request('submit')],dispatch);
      submitted=reply.submitted===true;observe('submit',reply);if(reply.status!=='pending')break;
     }
     if(terminal.has(reply.status)||['manual','pending'].includes(reply.status)){status=safeCredentialStatus(reply.status);break;}
     await this.sleep(400,signal);continue;
    }
    if(status==='manual'||status==='login_required'){
     manualSince||=this.now();if(this.now()-manualSince>(allowedCredentialPage(site,page.url)?12000:5000))break;
    }else manualSince=0;
    await this.sleep(350,signal);
   }
   if(!live())status=signal.aborted||!allowed()?'cancelled':'time_limit';
  }catch(error){
   failureCode=signal.aborted?'cancelled':error.code??error.message;
   if(failureCode==='scope_changed')status=allowed()?'time_limit':'cancelled';
   else status=!attempted&&failureCode==='policy_rejected'?'blocked':safeCredentialStatus(failureCode);
  }
  finally{
   page.waitingForLoginForm=false;page.credentialDialog=false;
   // Candidate authentication cannot unlock an older saved account. Only the
   // manager's successful encrypted replacement changes this to "saved".
   if(attempted)this.attempts.finish(site,validation&&status==='authenticated'?'pending':status,this.now());
   observe('finish',{status,failure:failureCode});
  }
  if(trace.some(row=>row.clientValidationError))resultDetail='input_format';
  return {status,attempted,submitted,...(resultDetail?{detail:resultDetail}:{}),reads,trace,elapsedMs:Math.max(0,this.now()-began)};
 }
}
