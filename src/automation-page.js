import {DocpleRequestInitiators} from './docple-request-initiator.js';
import {docpleTodayReceipt} from './docple-receipt.js';
import {hiddenResources,observeResourceBytes,enableObservedNetwork} from './hidden-resources.js';
import {resourceCount} from './resource-use.js';
import {keymediLoungePage} from './keymedi-lounge-page.js';
import {hmpEntrySource} from './hmp-browser.js';
import {automaticEntrySite} from './entry-support.js';
import {BrowserWindow} from 'electron';
import {entryDialogObstacle} from './entry-dialog.js';
import {readFileSync} from 'node:fs';
import {allowedNavigation,allowedPopup} from './security.js';
import {pageRole} from './page-role.js';
import {waitFor,boundedWork as bounded} from './async-work.js';
import {credentialPageState} from './credential-page-state.js';
import {isCredentialRequest,bareDoctorvilleProvider} from './credential-policy.js';
import {credentialProviderLanding} from './credential-provider-landing.js';
import {doctorvilleQuizRead} from './doctorville-quiz-read.js';
import {doctorvilleQuizPage} from './doctorville-quiz-page.js';
import {credentialDocpleSession} from './credential-session-page.js';
import {pcEntrySource} from './entry-page.js';
import {officialIdentity,identityInvalid} from './entry-identity.js';
import {randomUUID} from 'node:crypto';
import {doctorvilleDetailNavigation} from './automation-policy.js';
import {doctorvilleSurveySource} from './doctorville-survey-page.js';
import {doctorvilleSurveyId} from './survey-policy.js';
const assets=new Map();
const NAMES=new Set(['daily.js','auto-entry.js','pc-entry.js','keymedi-lounge.js','doctorville-quiz-read.js','doctorville-quiz-journey.js','doctorville-quiz-page.js','credential-login.js','credential-keymedi-proof.js','credential-background-keymedi-proof.js','credential-page-state.js','credential-docple-session.js']);
const failure=code=>Object.assign(Error(code),{code});
const destinationKind=raw=>{try{const u=new URL(raw);return u.protocol==='http:'?'insecure':u.protocol==='https:'?'unapproved_https':'other_scheme';}catch{return 'invalid';}};
const networkKind=code=>code===-105?'dns':code===-7||code===-118?'timeout':code<=-200&&code>=-299?'tls':[-100,-101,-102,-106,-109,-111,-130].includes(code)?'connection':'other';
const dtalksLoginRedirect=raw=>{try{const u=new URL(raw);return u.origin==='http://www.dtalks.kr'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.pathname==='/login.do'&&u.searchParams.getAll('backUrl').length<=1&&[...u.searchParams.keys()].every(k=>k==='backUrl');}catch{return false;}};
export class AutomationPage{
 constructor(site,signal,preferences,{purpose,traffic,surveyRead,onDocple429Initiator,onDialog=()=>({accept:false,status:'unknown',reason:'manual_confirmation'}),onDiagnostic=()=>{},externalEntryAllowed=()=>false}={}){
  this.lounge=purpose==='lounge'&&site==='keymedi';
  if(surveyRead&&(site!=='doctorville'||!['survey','survey_reminder'].includes(surveyRead.phase)||typeof surveyRead.id!=='string'||!/^[1-9]\d{0,9}$/.test(surveyRead.id)))throw failure('policy_rejected');
  Object.assign(this,{site,signal,preferences,traffic,surveyRead,onDialog,onDiagnostic,externalEntryAllowed});this.onDocple429Initiator=site==='docple'?onDocple429Initiator:undefined;this.navigationBlocks=new WeakMap();this.pendingLoads=new WeakMap();this.secureLoginFallbackUsed=false;this.entryDispatchArmed=false;this.windows=[];this.generation=0;this.popupAllowed=false;this.focusPopup=false;this.closed=false;this.dialogResult=null;this.dialogs=0;
  this.runtime={navigationBlocked:0,popupDenied:0,mainFrameFailures:0,consoleErrors:0,credentialRequestObservationSupported:['doctorville','dtalks','whodadoc','hmp','docple'].includes(site),credentialNetworkEnabled:false,credentialRequests:0,credentialResponses:0,credentialHttpStatus:0,credentialNetworkFailures:0};this.root=this.#create();this.current=this.root;this.abort=()=>this.close();signal.addEventListener('abort',this.abort,{once:true});
 }
 #diagnostic(stage,detail={}){if(!this.closed&&!this.signal.aborted)try{this.onDiagnostic(stage,{...detail,pageGeneration:this.generation});}catch{}}
 #create(){
  const window=new BrowserWindow({show:false,width:1100,height:1800,autoHideMenuBar:true,webPreferences:{...this.preferences,backgroundThrottling:false,
   ...(this.surveyRead?{autoplayPolicy:'document-user-activation-required'}:{})}});
  try{this.#guard(window);return window;}catch{window.destroy();throw failure('worker_closed');}
 }
 #guard(window){
  this.windows.push(window);const contents=window.webContents;
  const survey=this.surveyRead?{...this.surveyRead,document:url=>this.allowsEntryNavigation(url)}:undefined;
  const resources=hiddenResources(contents,this.traffic,undefined,survey);if(this.entryDispatchArmed)resources.entry(this.entryFrameAllowed);window.once('closed',resources.close);
  const guard=(event,url)=>{const target=typeof url==='string'?url:event.url;if(!this.allowsEntryNavigation(target)){this.runtime.navigationBlocked=Math.min(1000,this.runtime.navigationBlocked+1);this.navigationBlocks.set(contents,(this.navigationBlocks.get(contents)??0)+1);const load=this.pendingLoads.get(contents);if(load&&this.site==='dtalks'&&dtalksLoginRedirect(target))load.secureLoginRedirect=true;event.preventDefault();this.#diagnostic('navigation_blocked',{destinationKind:destinationKind(target)});}};
  let surveyRedirects=0;
  contents.on('will-navigate',(event,url)=>{if(survey)event.preventDefault();else guard(event,url);});
  contents.on('will-redirect',(event,url,_inPlace,main)=>{
   if((main??event.isMainFrame)===false)return;
   if(survey){resourceCount('redirects',1,survey.phase);if(++surveyRedirects>1){event.preventDefault();return;}}
   guard(event,url);
  });
  contents.on('will-attach-webview',event=>event.preventDefault());
  contents.on('did-start-navigation',(event,_url,inPlace,main)=>{if((main??event.isMainFrame)&&!(inPlace??event.isInPlace)){this.generation++;this.#diagnostic('page_started',{mainFrame:true});}});
  contents.on('did-finish-load',()=>this.#diagnostic('page_finished',{mainFrame:true}));
  contents.on('render-process-gone',()=>this.#diagnostic('renderer_gone'));
  contents.on('did-fail-load',(_event,code,_description,_url,main)=>{if(main!==false&&code!==-3){this.runtime.mainFrameFailures=Math.min(1000,this.runtime.mainFrameFailures+1);this.#diagnostic('network_error',{mainFrame:true,networkKind:networkKind(code)});}});
  contents.on('console-message',(event,details)=>{const level=typeof details==='number'?details:details?.level??event.level;if(level==='error'||level===3)this.runtime.consoleErrors=Math.min(1000,this.runtime.consoleErrors+1);});
  contents.setWindowOpenHandler(({url})=>{
   if(this.lounge){this.dialogResult??={status:'blocked',reason:'manual_confirmation'};return {action:'deny'};}
   if((!this.traffic||this.traffic.allowed())&&(!this.channelAuthorized||this.channelAuthorized()&&this.current===window)&&this.popupAllowed&&this.windows.length<3&&(allowedPopup(this.site,url,contents.getURL())||this.entryDispatchArmed&&!this.entryFrameAllowed&&this.externalEntryAllowed(this.site,url)))return {action:'allow',overrideBrowserWindowOptions:{show:false,width:1100,height:1800,webPreferences:{...this.preferences,backgroundThrottling:false}}};this.runtime.popupDenied=Math.min(1000,this.runtime.popupDenied+1);return {action:'deny'};});
  contents.on('did-create-window',child=>{try{this.#guard(child);if(this.focusPopup&&(this.site!=='doctorville'||!this.entryDispatchArmed||this.current===window))this.current=child;this.#diagnostic('popup_opened',{popup:true});}catch{child.destroy();this.dialogResult={status:'unknown',reason:'worker_closed'};}});
  // Browser dialogs are read only to fixed classifications, never logged raw.
  // Unknown confirmations are dismissed; only a task-specific original claim
  // confirmation can be accepted by the host's callback.
  contents.debugger.attach('1.3');contents.debugger.sendCommand('Page.enable').catch(()=>{});observeResourceBytes(contents,survey?.phase);
  if(this.credentialNetwork||this.onDocple429Initiator)enableObservedNetwork(contents).catch(()=>{this.runtime.credentialNetworkEnabled=false;});
  // Only this dedicated worker observes lounge failures. Keep request IDs,
  // never payloads or addresses. A late failure also blocks the next dispatch.
  if(this.lounge){
   const pending=new Set(),siteURL=raw=>{try{const u=new URL(raw);return u.protocol==='https:'&&/(^|\.)keymedi\.com$/.test(u.hostname);}catch{return false;}};
   const stop=reason=>{this.dialogResult??={status:'blocked',reason};};
   contents.debugger.on('message',(_event,method,p)=>{
    if(this.closed||this.signal.aborted||this.dialogResult)return;
    if(method==='Network.requestWillBeSent'){
     if(['Document','XHR','Fetch','Preflight'].includes(p.type)&&siteURL(p.request.url))pending.add(p.requestId);
    }else if(method==='Network.responseReceived'&&siteURL(p.response.url)||
             method==='Network.responseReceivedExtraInfo'&&pending.has(p.requestId)){
     const status=p.response?.status??p.statusCode;
     if(status===429||status===403)stop(status===429?'site_wait':'forbidden');
     else if(pending.has(p.requestId)&&status>=500)stop('network_error');
    }else if(method==='Network.loadingFailed'&&pending.delete(p.requestId))stop('network_error');
    else if(method==='Network.loadingFinished')pending.delete(p.requestId);
   });
  }
  let topFrame='';
  const requests=new Set(),response=status=>{this.runtime.credentialResponses=Math.min(1000,this.runtime.credentialResponses+1);if(Number.isInteger(status)&&status>=100&&status<=599)this.runtime.credentialHttpStatus=status;};
  const initiators=this.onDocple429Initiator?new DocpleRequestInitiators():null;
  contents.debugger.on('message',(_event,method,params)=>{
   if(initiators&&!this.closed&&!this.signal.aborted){
    const detail=initiators.observe(method,params);
    if(detail)this.onDocple429Initiator(detail);
   }
   if(this.credentialDialog&&this.credentialNetwork){
    if(method==='Network.requestWillBeSent'){
     if(requests.has(params.requestId)&&params.redirectResponse){response(params.redirectResponse.status);requests.delete(params.requestId);}
     if(params.request?.method==='POST'&&isCredentialRequest(this.site,params.request.url)){this.runtime.credentialRequests=Math.min(1000,this.runtime.credentialRequests+1);if(requests.size<10)requests.add(params.requestId);}
    }else if(method==='Network.responseReceived'&&requests.has(params.requestId)){response(params.response?.status);requests.delete(params.requestId);}
    else if(method==='Network.loadingFailed'&&requests.has(params.requestId)){this.runtime.credentialNetworkFailures=Math.min(1000,this.runtime.credentialNetworkFailures+1);requests.delete(params.requestId);}
   }
   if(method==='Page.frameNavigated'&&!params.frame.parentId)topFrame=params.frame.id;
   if(method!=='Page.javascriptDialogOpening')return;
   const obstacle=params.url===contents.getURL()&&allowedNavigation(this.site,params.url)?entryDialogObstacle(params.message):{status:'blocked',reason:'manual_confirmation'};
   this.lastEntryDialog={...obstacle,generation:this.generation};
   this.#diagnostic('dialog_observed',obstacle);
   if(this.lounge){
    const challenge=/captcha|보안문자|인증번호|추가인증|본인인증|캡차/i.test(params.message.replace(/\s+/g,''));
    this.dialogResult??={status:'blocked',reason:challenge?'challenge':'manual_confirmation'};
    contents.debugger.sendCommand('Page.handleJavaScriptDialog',{accept:false}).catch(()=>{});
    return;
   }
   this.dialogs++;let decision={accept:false,status:'unknown',reason:'manual_confirmation'};
   if((!this.traffic||this.traffic.allowed())&&!this.closed&&!this.signal.aborted&&this.dialogs<=5&&allowedNavigation(this.site,contents.getURL()))try{
    if(this.credentialDialog&&this.waitingForLoginForm&&params.frameId===topFrame&&['alert','confirm'].includes(params.type)&&obstacle.status==='login')decision={accept:false};
    else decision=this.credentialDialog?{accept:false,status:/비밀번호.*(?:틀|오류|일치하지)|아이디.*(?:틀|오류|일치하지)|invalid.*(?:password|credential)/i.test(params.message)?'rejected':/captcha|보안문자|인증번호|추가인증/i.test(params.message)?'challenge':'manual',reason:'site_dialog'}:this.onDialog(params.message,params.type)??decision;
   }catch{}
   if(decision.status)this.dialogResult={status:decision.status,reason:decision.reason};
   contents.debugger.sendCommand('Page.handleJavaScriptDialog',{accept:decision.accept===true}).catch(()=>{});
  });
 }
 get url(){return this.current&&!this.current.isDestroyed()?this.current.webContents.getURL():'';}
 get route(){return pageRole(this.url);}
 get version(){return this.generation;}
 diagnostics(){return {...this.runtime};}
 entryObstacle(){const d=this.lastEntryDialog;return !this.entryDispatchArmed&&d?.generation===this.generation&&['login','not_registered'].includes(d.status)?{status:d.status,reason:d.reason}:null;}
 async enableCredentialDiagnostics(){
  this.credentialNetwork=true;
  await Promise.all(this.windows.map(async window=>{try{await bounded(enableObservedNetwork(window.webContents),this.signal,5000);this.runtime.credentialNetworkEnabled=true;}catch{this.runtime.credentialNetworkEnabled=false;}}));
 }
 #alive(){if(this.traffic&&!this.traffic.allowed())throw failure('site_wait');if(this.closed||this.signal.aborted||!this.current||this.current.isDestroyed()||this.surveyRead&&!this.surveyRead.current())throw failure('cancelled');}
 async load(url){
  if(this.waitingForLoginForm&&!this.url){
   this.#alive();
   // Start observing the top frame before the login form's first inline alert.
   await bounded(this.current.loadURL('about:blank'),this.signal,5000);
   await bounded(this.current.webContents.debugger.sendCommand('Page.enable'),this.signal,5000);
  }
  if(this.lounge){
   this.#alive();
   if(this.dialogResult)throw failure(this.dialogResult.reason);
   if(!this.current.webContents.getURL())await bounded(this.current.loadURL('about:blank'),this.signal,2000);
   try{await bounded(enableObservedNetwork(this.current.webContents),this.signal,2000);}catch{throw failure('network_error');}
  }
  if(this.lounge&&url==='https://www.keymedi.com/drlounge'&&!this.loungeObserverInstalled){
   this.#alive();
   const source=readFileSync(new URL('../vendor/direction161/keymedi-lounge.js',import.meta.url),'utf8');
   try{await bounded(this.current.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:'('+source+')({mode:"observe_start"})'}),this.signal,2000);this.loungeObserverInstalled=true;}catch{/* Observation is optional. */}
  }
  this.#alive();if(this.surveyRead?!this.allowsEntryNavigation(url):!allowedNavigation(this.site,url))throw failure('policy_rejected');const window=this.current,contents=window.webContents,blockedBefore=this.navigationBlocks.get(contents)??0,context={secureLoginRedirect:false};this.pendingLoads.set(contents,context);
  const loading=window.loadURL(url).catch(async error=>{
   if(error.errno!==-3||this.signal.aborted||(this.navigationBlocks.get(contents)??0)>blockedBefore)throw error;
   const until=Date.now()+15000;let version=this.version,stableAt=Date.now();
   while(Date.now()<until){
    this.#alive();if(contents.isDestroyed())throw error;
    if(version!==this.version){version=this.version;stableAt=Date.now();}
    if(!contents.isLoadingMainFrame()&&allowedNavigation(this.site,contents.getURL())&&Date.now()-stableAt>=400)return;
    await waitFor(80,this.signal);
   }throw error;
  });
  try{
   await bounded(loading,this.signal,45000);this.#alive();if((this.navigationBlocks.get(contents)??0)>blockedBefore)throw failure('policy_rejected');
  }catch(error){
   if(!this.signal.aborted&&!this.closed&&this.traffic&&!this.traffic.allowed())throw failure('site_wait');
   // Discard the insecure Location and its return query entirely. This is one
   // new, fixed HTTPS GET, only for the original read-only catalog load. Never
   // upgrade arbitrary URLs or replay credential/entry POSTs.
   if(!this.closed&&!this.signal.aborted&&context.secureLoginRedirect&&!this.secureLoginFallbackUsed&&!this.entryDispatchArmed&&!this.credentialNetwork&&url==='https://www.dtalks.kr/websim/vodList.do'){
    this.secureLoginFallbackUsed=true;this.#diagnostic('login_fallback',{readOnly:true});await AutomationPage.prototype.load.call(this,'https://www.dtalks.kr/login.do');return;
   }
   if(!this.signal.aborted&&(this.navigationBlocks.get(contents)??0)>blockedBefore)throw failure('policy_rejected');throw error;
  }finally{if(this.pendingLoads.get(contents)===context)this.pendingLoads.delete(contents);}
  await bounded(this.current.webContents.debugger.sendCommand('Page.enable'),this.signal,10000);
 }
 armEntryDispatch({providerOnly=false}={}){
  if(!automaticEntrySite(this.site))throw failure('disabled');
  this.dispatchDocument=this.entryBinding();this.entryDispatchArmed=true;this.entryArmedAt??=Date.now();
  this.entryFrameAllowed=providerOnly?url=>allowedNavigation(this.site,url):undefined;
  for(const window of this.windows)if(!window.isDestroyed())hiddenResources(window.webContents).entry(this.entryFrameAllowed);
 }
 allowsEntryNavigation(url){return this.surveyRead?doctorvilleSurveyId(url)===this.surveyRead.id:allowedNavigation(this.site,url)||this.entryDispatchArmed&&!this.entryFrameAllowed&&this.externalEntryAllowed(this.site,url);}
 async doctorvilleArrival(job,authorize,consume){
  if(this.site!=='doctorville'||job.site!==this.site||!this.entryDispatchArmed||!officialIdentity(job)||this.channelFollowed)return;
  this.channelFollowed=true;
  const until=Math.min(this.entryArmedAt+10000,job.deadline);
  const active=()=>!this.closed&&!this.signal.aborted&&Date.now()<until&&authorize()&&(!this.traffic||this.traffic.allowed())&&!this.dialogResult;
  this.channelAuthorized=active;
  const expectedId=officialIdentity(job).id;
  const input={site:this.site,key:job.key,url:job.url,lectureIdentity:job.lectureIdentity,due:job.due,deadline:until};
  const key='doctorville-channel.js';
  if(!assets.has(key))assets.set(key,readFileSync(new URL('../vendor/direction169/doctorville-channel.js',import.meta.url),'utf8'));
  let consumed=false;
  while(active()){
   const win=this.current,url=this.url,version=this.version;
   if(!win||win.isDestroyed()||!this.windows.includes(win))return;
   const bound=()=>active()&&this.current===win&&this.version===version&&this.url===url&&!win.isDestroyed();
   const inspect=async mode=>{
    if(!bound())return;
    const script=`(()=>{if(location.href!==${JSON.stringify(url)}||Date.now()>=${until})return null;const state=(${assets.get(key)})(${JSON.stringify(input)},${JSON.stringify(mode)}).status;if(state==='unknown'&&[...document.querySelectorAll('[aria-modal="true"],[role="dialog"],[role="alertdialog"],dialog[open],input[type="password"]')].some(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})))return 'obstacle';return state;})()`;
    return bounded(win.webContents.executeJavaScriptInIsolatedWorld(1003,[{code:script}]),this.signal,Math.max(1,until-Date.now()));
   };
   if(url!=='about:blank'&&!win.webContents.isLoadingMainFrame()){
    if(!allowedNavigation(this.site,url))return;
    const target=new URL(url);
    if(!['/seminar/seminarDetail','/seminar/broadcastSeminarPopup'].includes(target.pathname)||
       target.searchParams.getAll('seminarId').length!==1||target.searchParams.get('seminarId')!==expectedId){
     if(this.dispatchDocument?.url!==url||this.dispatchDocument.version!==version)return;
     await waitFor(Math.min(200,Math.max(1,until-Date.now())),this.signal);continue;
    }
    const outcome=await inspect('doctorville_channel_inspect');
    if(!bound())continue;
    if(outcome==='obstacle'&&!consumed)return;
    if(outcome==='waiting_room'||outcome==='broadcast_room')return outcome;
    if(outcome==='channel_ready'&&!consumed){
     if(!consume()||!bound())return;
     consumed=true;
     await inspect('doctorville_channel_confirm');
     continue;
    }
   }
   await waitFor(Math.min(200,Math.max(1,until-Date.now())),this.signal);
  }
 }
 allowPopups(focus=false){this.popupAllowed=true;this.focusPopup=focus;}
 async ready(){
  const until=Date.now()+10000;
  for(;;){
   this.#alive();
   // A focused popup can have an empty URL before its first navigation starts.
   const url=this.url;
   if(url&&url!=='about:blank'&&!this.current.webContents.isLoadingMainFrame())return {url,version:this.version};
   if(Date.now()>=until)throw failure('time_limit');
   await waitFor(80,this.signal);
  }
 }
 entryBinding(){return this.lastEntryBinding?{...this.lastEntryBinding}:undefined;}
 async hasDocpleReceipt(date){
  if(this.site!=='docple'||this.closed||this.signal.aborted||this.current?.isDestroyed())return false;
  const contents=this.current.webContents,url=this.url,version=this.version;
  if(!/^https:\/\/docple-plus\.com\/offerwall\/attendance\/?$/.test(url))return false;
  const ok=await bounded(contents.executeJavaScriptInIsolatedWorld(1003,[{code:'('+docpleTodayReceipt+')('+JSON.stringify(date)+')'}]),this.signal,3000);
  return ok===true&&!this.closed&&!this.signal.aborted&&this.url===url&&this.version===version;
 }
 async call(name,args,{navigation=false,expectedDocument,authorize}={}){
  const lounge=name==='keymedi-lounge.js';
  if(lounge){
   const mode=args?.[0]?.mode;
   if(!this.lounge||navigation||args?.length!==1||!['inspect','open','claim'].includes(mode)||
      mode!=='inspect'&&(!expectedDocument||typeof authorize!=='function'))throw failure('policy_rejected');
  }
  authorize??=()=>true;
  if(this.surveyRead){
   const {id,phase}=this.surveyRead;
   const {url,version}=await this.ready();
   if(name!=='doctorville-survey.js'||navigation||args?.length!==2||args[0]!==id||args[1]!==url||doctorvilleSurveyId(url)!==id||this.dialogResult||!authorize())throw failure('scope_changed');
   resourceCount('domReads',1,phase);
   const code='('+doctorvilleSurveySource+')('+JSON.stringify(id)+','+JSON.stringify(url)+')';
   const answer=await bounded(this.current.webContents.executeJavaScriptInIsolatedWorld(1003,[{code}]),this.signal,8000);
   this.#alive();if(this.version!==version||this.url!==url||!authorize())throw failure('page_changed');
   return answer;
  }
  if(name==='daily.js'&&this.site==='docple'&&args[0]?.kind==='attendance'&&!args[0].phase&&!args[0].action&&await this.hasDocpleReceipt(args[0].date))return {status:'complete',reason:'docple_visible_receipt'};
  await this.ready();
  if(lounge&&args[0].mode!=='inspect'){
   // Flush already observed network failures on the same debugger channel
   // before authorizing another action. Never wait for pending payouts.
   const state=await bounded(this.current.webContents.debugger.sendCommand('Runtime.evaluate',{expression:'document.readyState'}),this.signal,2000);
   if(state.result?.value!=='complete')throw failure('page_changed');
  }
  const landing=name==='credential-provider-landing.js';
  if(landing){
   const input=args?.[0],keys=['site','mode','nonce','pageTag','expectedUrl','diagnostics','backgroundRecovery','backgroundSubmitted'];
   if(this.site!=='doctorville'||!bareDoctorvilleProvider(this.url)||navigation||args?.length!==1||!input||Object.keys(input).some(key=>!keys.includes(key))||input.site!=='doctorville'||input.mode!=='verify'||input.backgroundRecovery!==true||input.backgroundSubmitted!==false)throw failure('policy_rejected');
  }else if((name!=='pc-registration.js'&&!NAMES.has(name))||!allowedNavigation(this.site,this.url))throw failure('policy_rejected');
  const quizRead=name==='doctorville-quiz-read.js';
  if(quizRead&&(this.site!=='doctorville'||navigation||args?.length!==1||args[0]?.mode!=='read'||args[0].expectedUrl!==this.url))throw failure('policy_rejected');
  if(name==='pc-registration.js'&&(args?.length!==2||args[0]?.site!==this.site||args[1]!=='inspect'||navigation))throw failure('policy_rejected');
  // This credential-prefixed session read cannot dispatch an attendance action.
  // It retains native document binding and bypasses the recovery wrapper itself.
  if(name==='credential-docple-session.js'&&(this.site!=='docple'||args?.[0]?.site!=='docple'||args[0].mode!=='verify'||args[0].kind!=='attendance'||args[0].autoClaim!==false||args[0].attempted!==false||args[0].phase!==undefined||args[0].action!==undefined||navigation))throw failure('policy_rejected');
  if(['auto-entry.js','pc-entry.js'].includes(name)&&!automaticEntrySite(this.site))throw failure('disabled');
  if(name==='pc-entry.js'&&(args?.[0]?.site!==this.site||!['preflight','inspect','click','schedule-inspect'].includes(args?.[1])||navigation&&args[1]!=='click'))throw failure('policy_rejected');
  if(name==='pc-entry.js'&&args[1]==='schedule-inspect'&&(this.site!=='doctorville'||!doctorvilleDetailNavigation('https://www.doctorville.co.kr/seminar/main',this.url)||navigation))throw failure('policy_rejected');
  const entry=['auto-entry.js','pc-entry.js'].includes(name),official=entry&&officialIdentity(args?.[0]);
  if(entry&&identityInvalid(args?.[0]))throw failure('policy_rejected');
  if(official&&!['preflight','inspect','click','schedule-inspect','open_target','open_catalog','entry_probe','playback_start','playback_probe'].includes(args?.[1]))throw failure('policy_rejected');
  const assetKey=(this.site==='hmp'&&name==='auto-entry.js'?'hmp/':'')+(official&&name==='auto-entry.js'?'identity/'+name:name);
  if(quizRead&&!assets.has(assetKey))assets.set(assetKey,doctorvilleQuizRead.toString());
  if(!assets.has(assetKey))assets.set(assetKey,name==='pc-registration.js'?`(job)=>(${pcEntrySource()})(job,'registration-inspect')`:landing?credentialProviderLanding.toString():name==='pc-entry.js'?pcEntrySource():name==='credential-page-state.js'?credentialPageState.toString():name==='credential-docple-session.js'?credentialDocpleSession.toString():name==='doctorville-quiz-page.js'?doctorvilleQuizPage.toString():readFileSync(new URL('../vendor/'+(name==='keymedi-lounge.js'?'direction161/':official&&name==='auto-entry.js'?'identity/':name.startsWith('credential-')?'credentials/':'automation/')+name,import.meta.url),'utf8'));
  if(this.site==='hmp'&&name==='auto-entry.js'&&!assets.get(assetKey).includes("key:'hmp:2:'"))assets.set(assetKey,hmpEntrySource(assets.get(assetKey)));
  const contents=this.current.webContents,url=this.url,version=this.version;
  const credential=name.startsWith('credential-'),reading=credential&&['probe','verify','cancel'].includes(args?.[0]?.mode);
  // A read may wait across a POST redirect, but its caller must bind a fresh
  // request after that wait. Never deliver secrets into a replacement document.
  if(credential&&(args?.[0]?.expectedUrl!==url||args?.[0]?.pageTag!=='1:'+Math.max(1,version)))return {status:reading?'loading':'stale',submitted:false,documentChanged:true};
  if(expectedDocument&&(expectedDocument.url!==url||expectedDocument.version!==version))throw failure('page_changed');
  const nonce=randomUUID().replaceAll('-','');
  const binding=entry?`if(${JSON.stringify(!!expectedDocument)}&&window.__pcEntryDocument!==${JSON.stringify(expectedDocument?.tag??'')})return JSON.stringify({value:{status:'blocked',reason:'page_changed'},tag:''});window.__pcEntryDocument??=${JSON.stringify(nonce)};`:'';
  const result=lounge?`(${keymediLoungePage})(${JSON.stringify(args[0])},${assets.get(assetKey)})`:`(${assets.get(assetKey)})(...${JSON.stringify(args)})`;
  const script=quizRead?`(async()=>JSON.stringify(await ${result}))()`:
   `(()=>{if(location.href!==${JSON.stringify(url)})return null;${binding}return JSON.stringify(${entry?'{value:'+result+',tag:window.__pcEntryDocument}':result});})()`;
  let encoded;
  this.#alive();
  if(lounge&&this.dialogResult)throw failure(this.dialogResult.reason);
  if(!authorize())throw failure('scope_changed');
  try{encoded=await bounded(entry||quizRead?contents.executeJavaScriptInIsolatedWorld(quizRead?1004:1003,[{code:script}]):contents.executeJavaScript(script,false),this.signal,10000);}
  catch(error){if(navigation&&!this.closed&&!this.signal.aborted&&this.version!==version)return {status:'unknown',reason:'navigation_unconfirmed',navigationObserved:true};throw error;}
  // A 429 may close the shared traffic gate while the original handler is
  // running. Preserve its returned click bit, then terminate via dialogResult.
  if(lounge&&args[0].mode==='claim'&&!this.signal.aborted&&!this.closed&&this.traffic&&!this.traffic.allowed())
   this.dialogResult??={status:'blocked',reason:'site_wait'};
  else this.#alive();
  if(!navigation&&(this.version!==version||this.url!==url)){if(reading)return {status:'loading',submitted:false,documentChanged:true};throw failure('page_changed');}
  if(typeof encoded!=='string'||encoded.length>500000)throw failure('invalid_response');
  let value;try{value=JSON.parse(encoded);}catch{throw failure('invalid_response');}
  if(entry){if(typeof value.tag==='string'&&/^[a-f0-9]{32}$/.test(value.tag))this.lastEntryBinding={url,version,tag:value.tag};else this.lastEntryBinding=undefined;value=value.value;}
  if(!value||typeof value!=='object'||Array.isArray(value))throw failure('invalid_response');
  // Feed a fresh explicit login obstacle through the existing saved-account
  // recovery wrapper. A dialog alone never authenticates or authorizes a click.
  return entry&&args?.[1]==='inspect'?(this.entryObstacle()??value):value;
 }
 async flushSession(){
  this.#alive();const profile=this.current.webContents.session;
  await bounded(profile.cookies.flushStore().then(()=>profile.flushStorageData()),this.signal,3000);
 }
 close(){
  if(this.closed)return;if(this.entryArmedAt)resourceCount('entryWindowLifetimeMs',Math.max(0,Date.now()-this.entryArmedAt));this.closed=true;this.signal.removeEventListener('abort',this.abort);
  for(const window of this.windows)if(!window.isDestroyed()){try{if(window.webContents.debugger.isAttached())window.webContents.debugger.detach();}catch{}window.destroy();}
 }
}
