import {randomUUID} from 'node:crypto';
import {MedigateCountPages} from './medigate-counter.js';
import {bindPowerEvents} from './power-events.js';
import {guardSession} from './hidden-resources.js';
import {dailyTicket} from './task-ticket.js';
import {docpleTodayReceipt} from './docple-receipt.js';
import {describeDocpleRequest} from './docple-request-diagnostics.js';
import {isDocpleMonitoringUrl,isDocpleMonitoringRequest} from './docple-monitoring-quota.js';
import {DataAccess} from './data-access.js';
import {SiteWait,workerWait,observeSiteResponse,docple429Scope} from './site-wait.js';
import {updateBrowserPage} from './update-policy.js';
import {NativeCatalogRead} from './native-catalog.js';
import {configureUsage,changeUsage,flushUsage,resourceUse,trackPage} from './resource-use.js';
import {app,BrowserWindow,Menu,Tray,nativeImage,ipcMain,session,dialog,clipboard,powerMonitor,safeStorage,net,shell,Notification,webContents} from 'electron';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {readFileSync,mkdirSync} from 'node:fs';
import {release} from 'node:os';
import {snapshotIdentityState} from './identity-snapshot.js';
import {LocalState} from './local-state.js';
import {SITES} from './sites.js';
import {siteById,allowedNavigation,allowedPopup,remotePreferences,trustedControl} from './security.js';
import {kstDate} from './schedule.js';
import {kstInstant} from './schedule.js';
import {PcTerms} from './pc-terms.js';
import {ResumeSelection,resumeChoices} from './resume-selection.js';
import {CatalogStore} from './catalog-store.js';
import {CatalogRunner} from './catalog-runner.js';
import {electronCatalogPage} from './electron-catalog-page.js';
import {BUILD_INFO} from './build-info.js';
import {formatPcSchedule} from './catalog-format.js';
import {resolveEdition} from './edition.js';
import {createDeveloperTools} from './developer-tools.js';
import {inspectLoginPage,safeLoginState,loadFailure,sessionWithDailyEvidence,loginFinishMessage} from './login-status.js';
import {CatalogQueue} from './catalog-queue.js';
import {AutomationController} from './automation-controller.js';
import {AutomationPage} from './automation-page.js';
import {pageRole} from './page-role.js';
import {DAILY_TASKS} from './automation-policy.js';
import {watchManualEntry} from './manual-entry-watch.js';
import {automaticEntrySite} from './entry-support.js';
import {DoctorvilleApplicationNotices,doctorvilleApplicationTargets} from './doctorville-applications.js';
import {CredentialManager} from './credential-manager.js';
import {credentialSite,credentialDetail,safeCredentialStatus,docpleAuthOperation,docplePageViewRequest,allowedCredentialPage} from './credential-policy.js';
import {credentialPageState} from './credential-page-state.js';
import {manualLoadRecovery} from './site-load-policy.js';
import {RuntimeFaults,faultNotice} from './runtime-faults.js';
import {PcUpdater} from './update-manager.js';
import {downloadPrivateUpdate,registerPrivateUpdateInstaller} from './private-update.js';
import {electronPatchDownload} from './update-electron-download.js';
import {RegistrationController,RegistrationStore,registrationKey,catalogRegistrationOffers} from './registration.js';
import {pcEntryPage,pcEntrySource} from './entry-page.js';
import {doctorvilleDetailNavigation} from './automation-policy.js';
import {boundedWork,waitFor} from './async-work.js';
import {ReportPreview,writeReportFile} from './report-preview.js';
import {recentDiagnostics} from './recent-diagnostics.js';
import {PcOptions} from './pc-options.js';
import {canRegisterEntry} from './execution-presentation.js';
import {windowsStartup,WINDOWS_STARTUP_ARGUMENT} from './windows-startup.js';

const metadata=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const VERSION=metadata.version,EDITION=resolveEdition(metadata.doctorGleanEdition);
const PROCESS_STARTED_AT=Math.floor(Date.now()-process.uptime()*1000);
app.setName(EDITION.name);
const dataDirectory=join(app.getPath('appData'),EDITION.directory),browserDirectory=join(dataDirectory,'browser');
mkdirSync(browserDirectory,{recursive:true,mode:0o700});
if(app.getPath('userData')!==dataDirectory)app.setPath('userData',dataDirectory);
if(app.getPath('sessionData')!==browserDirectory)app.setPath('sessionData',browserDirectory);
if(process.platform==='win32')app.setAppUserModelId(EDITION.appId);
const startup=windowsStartup({app,edition:EDITION,platform:process.platform,executable:process.execPath});
let openControlOnStart=!startup.isLoginLaunch(process.argv);
const dataAccess=new DataAccess(join(dataDirectory,'data-access-v1.json'));
app.commandLine.appendSwitch('disable-background-networking');
const requestSites=new Map(SITES.flatMap(site=>site.hosts.map(host=>[host,site.id])));
requestSites.set('api.keymedi.com','keymedi');
function requestSite(raw){
 try{const url=new URL(raw);if(url.protocol==='https:')return requestSites.get(url.hostname)??(allowedNavigation('doctorville',raw)?'doctorville':undefined);}catch{}
}
const networkSessions=new Set(),registeredSessions=new WeakSet();
function* liveNetworkSessions(){
 for(const ref of networkSessions){const profile=ref.deref();if(profile)yield profile;else networkSessions.delete(ref);}
}
const configureNetwork=(profile,id,{omitDocplePageView=false,validationTrace,signal}={})=>{
 if(!registeredSessions.has(profile)){registeredSessions.add(profile);networkSessions.add(new WeakRef(profile));}
 guardSession(profile,{
  allowed:request=>{
   if(!dataAccess.allowed())return false;
   if(!siteWait)return true;
   const destinationSite=requestSite(request.url);
   const allowed=[id,destinationSite].every(site=>{
    if(!site||siteWait.allowed(site))return true;
    const hold=siteWait.status(site);
    return hold?.manual===true&&siteWait.clockTrusted(Date.now())&&Date.now()>=hold.until&&[...manualOwners].some(([w,owner])=>owner===site&&!w.isDestroyed()&&w.webContents.id===request.webContentsId);
   });
   if(!allowed)return false;
   if(destinationSite==='docple'&&isDocpleMonitoringUrl(request.url)&&!siteWait.monitoringAllowed())return false;
   if(omitDocplePageView&&request.webContentsId>0&&docplePageViewRequest(request.url,request.method)&&['xhr','fetch'].includes(request.resourceType)){
    const contents=webContents.fromId(request.webContentsId);
    if(contents?.session===profile&&allowedCredentialPage('docple',contents.getURL())&&
      (!request.frame||request.frame===contents.mainFrame)){
     if(validationTrace&&!signal.aborted&&!validationTrace.closedAt)validationTrace.omittedPageViews++;
     docpleValidationPageViewsOmitted=Math.min(10000,docpleValidationPageViewsOmitted+1);
     return false;
    }
   }
   return true;
  },
  response:(details,worker)=>{
   if(validationTrace&&!signal.aborted&&!validationTrace.closedAt&&details.webContentsId>0&&!details.fromCache){
    observeDocpleValidationResponse(validationTrace,details);
   }
   const site=requestSite(details.url)??id;
   if(!site||!siteWait||worker&&site===id||details.fromCache)return;
   if(!(details.webContentsId>0)&&!(site==='docple'&&details.statusCode===429&&isDocpleMonitoringUrl(details.url)))return;
   const {statusCode:status}=details;
   const limited=[403,429,503].includes(status),operation=site==='docple'&&docpleAuthOperation(details.url,details.method);
   if(!limited&&!operation)return;
   const manual=[...manualOwners].some(([window,owner])=>owner===site&&!window.isDestroyed()&&window.webContents.id===details.webContentsId);
   if(limited)observeSiteResponse(siteWait,site,details,manual?'manual_browser':worker?'background_browser':undefined);
   if(manual&&operation&&Number.isInteger(status)&&status>=100&&status<=599){
    docpleManualAuthResponses.set(operation,{operation,status,at:Date.now()});notify();
   }
  }
 });
 if(!dataAccess.allowed())profile.enableNetworkEmulation({offline:true});
};
app.on('session-created',profile=>configureNetwork(profile));
const controlUrl=new URL('../ui/index.html',import.meta.url).href;
let medigateCountPages;
let control,tray,state,catalog,collector,catalogQueue,automation,credentials,registration,developerTools,preload,updater,pcOptions,quitting=false,viewDate=kstDate();
const reportPreview=new ReportPreview();
let usageRevision=0;
function usageGuard(){
 const revision=usageRevision;
 return ()=>revision===usageRevision;
}
const loginVisits=new WeakMap();
const manualSurveyKeys=new WeakMap();
const registrationWindows=new Map();
const siteWindows=new Map(),remoteWindows=new Set(),configuredSessions=new Set();
const manualOwners=new Map();
const siteSessions=new Map(),navigationVersions=new WeakMap(),loadRequests=new WeakMap(),closingWindows=new WeakSet(),flushingSessions=new Map();
const docpleManualAuthResponses=new Map();
let docpleValidationPageViewsOmitted=0;
let docpleValidationTraffic=null;
function observeDocpleValidationResponse(trace,details){
 const status=details.statusCode;
 if(!Number.isInteger(status)||status<100||status>599)return;
 const description=describeDocpleRequest(details.url,details.method,details.resourceType);
 if(!description)return;
 const method=['GET','POST','HEAD','OPTIONS'].includes(details.method)?details.method:'other';
 const row={...description,method,status,at:Date.now(),phase:trace.phase};
 trace.completedResponses=Math.min(10000,trace.completedResponses+1);
 if(status===429){
  row.scope=docple429Scope(details,row.at);
  const headerNames=Object.keys(details.responseHeaders??{}).map(key=>key.toLowerCase());
  if(description.operation==='monitoring'){
   row.monitoringTransportMatched=isDocpleMonitoringRequest(details);
   row.sentryQuotaHeaderPresent=headerNames.includes('x-sentry-rate-limits');
  }
  const retryAfterPresent=headerNames.includes('retry-after');
  const limit={...row,retryAfterPresent};
  trace.first429??=limit;
  if(row.scope==='site')trace.firstSite429??=limit;
 }
 if(EDITION.developer){
  trace.lastResponses.push(row);
  if(trace.lastResponses.length>12)trace.lastResponses.shift();
 }
}
const sessionState=id=>siteSessions.get(id)??{load:'not_opened',login:'not_confirmed',save:'not_requested',route:'other',checkedAt:0,lastError:''};
const runtimeFaults=new RuntimeFaults({onFault:fault=>{
 try{developerTools?.event({area:'process',phase:'fault',site:'',...fault,appVersion:VERSION,sourceCommit:BUILD_INFO.sourceCommit});}catch{}
 // Stop new dispatches before cancelling workers. Never clear attempt records.
 try{state?.setPaused(true);}catch{}
 for(const stop of [()=>catalogQueue?.clear(),()=>collector?.cancel(),()=>automation?.cancel(),()=>credentials?.cancel(),()=>registration?.cancel()])try{stop();}catch{}
 try{if(tray&&!tray.isDestroyed())updateTray();notify();}catch{}
}});
runtimeFaults.install();
const effectiveSession=(id,todayResults,daily)=>sessionWithDailyEvidence(id,sessionState(id),todayResults[id],daily);
function sessionChange(id,change){siteSessions.set(id,{...sessionState(id),...change,...(change.login&&change.login!=='authenticated'?{authSource:''}:{})});notify();}
const browserEvents=[];
function browserEvent(site,kind){
  browserEvents.push({site,kind,at:Date.now()});if(browserEvents.length>30)browserEvents.shift();
  developerTools?.event({area:'browser',phase:kind,site});notify();
}
function validQueryDate(date,today=kstDate()){try{kstInstant(date,'00:00');return date>=today&&date<=kstDate(kstInstant(today,'00:00')+7*86_400_000);}catch{return false;}}
function notify(){if(control&&!control.isDestroyed())control.webContents.send('pc:changed');}
function buildState(){
 const today=kstDate();
 if(!validQueryDate(viewDate,today))viewDate=today;
 // Clone each date at most once per refresh. Even when browsing a future
 // schedule, login evidence still comes from today's catalog and receipts.
 const results=catalog.view(viewDate).results,selected=new Set(catalog.selected());
 const todayResults=viewDate===today?results:catalog.siteStatuses(today);
 const tasks=automation?.snapshot();
 return {
  terms:terms.snapshot(),resume:resumeSelection.snapshot(),
  version:VERSION,processStartedAt:PROCESS_STARTED_AT,appName:EDITION.name,applicationId:EDITION.appId,edition:EDITION.id,date:viewDate,today,
  maxDate:kstDate(kstInstant(today,'00:00')+7*86_400_000),paused:state.paused,
  sites:SITES.map(({id,name,loginUrl})=>({id,name,serverWait:siteWait?.status(id),open:[...manualOwners.values()].includes(id),loginEntry:!!loginUrl,session:effectiveSession(id,todayResults,tasks?.today.daily),catalog:true,selected:selected.has(id)})),
  collection:collector.snapshot(),results,scheduleUpdating:catalogQueue.updating(viewDate,selected),
  doctorvilleApplications:doctorvilleApplicationOffers().map(({id,date,time,title})=>({id,date,time,title})),
  doctorvilleApplicationsCheckedAt:doctorvilleOffersOwner===doctorvilleCatalogOwner()?doctorvilleApplicationsCheckedAt:0,
  pendingQueries:catalogQueue?.snapshot()??[],docpleValidationLimit:docpleValidationTraffic?.firstSite429??null,
  siteWaitUntrusted:!!siteWait&&!siteWait.clockTrusted(Date.now()),dataAccess:dataAccess.snapshot(),usage:resourceUse(),options:pcOptions?.snapshot(),credentials:credentials?.snapshot(),update:updater?.snapshot(),
  medigateCounterPage:medigateCountPages?.get(today.slice(0,7)),automationAvailable:true,automation:tasks,registration:registrationState(results),dailyTasks:DAILY_TASKS.map(({key,label,site})=>({key,label,site})),
 };
}

function diagnosticSnapshot(){
 const snapshot=state.snapshot(),now=Date.now(),date=kstDate(now),dayStart=kstInstant(date,'00:00');
 const todayResults=catalog.siteStatuses(date),daily=automation?.store.day(date).daily;
 const {status,reason,version}=updater?.snapshot()??{};
 return {appName:EDITION.name,applicationId:EDITION.appId,edition:EDITION.id,appVersion:VERSION,build:BUILD_INFO,exportedAt:now,processStartedAt:PROCESS_STARTED_AT,date,automationPaused:snapshot.paused,
  runtime:{platform:process.platform,arch:process.arch,electron:process.versions.electron,chromium:process.versions.chrome,osRelease:release()},runtimeFaults:runtimeFaults.snapshot(),dataAccess:dataAccess.snapshot(),siteWaitUntrusted:!!siteWait&&!siteWait.clockTrusted(Date.now()),resourceUse:resourceUse(),
  update:{status,reason,version},
  stage:'automation',automationAvailable:true,collection:collector.snapshot(),selectedCatalogSites:catalog.selected(),pendingQueries:catalogQueue?.snapshot()??[],sites:catalog.diagnostics(viewDate),automation:automation?.diagnostics(),
  serverWait:SITES.flatMap(({id})=>{
   const wait=siteWait?.status(id);if(!wait)return [];
   const active=wait.manual||wait.until>now;
   return active||wait.at>=dayStart&&wait.at<=now?[{site:id,status:wait.status,manual:wait.manual,until:wait.until,observedAt:wait.at,source:wait.source??'unknown',context:wait.context,method:wait.method,operation:wait.operation,active}]:[];
  }),
  docpleMonitoringWait:siteWait?.monitoringStatus()??null,
  docpleManualAuthResponses:[...docpleManualAuthResponses.values()],
  docpleValidationPageViewsOmitted,docpleValidationTraffic:developerTools?.validationReport?.(docpleValidationTraffic)??docpleValidationTraffic,
  recentActivity:recentDiagnostics(now,{catalog,workflows:automation.store,survey:automation.survey}),
  siteSessions:SITES.map(({id})=>({site:id,open:[...manualOwners.values()].includes(id),...effectiveSession(id,todayResults,daily)})),credentials:credentials?.snapshot(),registration:registration?.store.snapshot(),browserEvents:[...browserEvents],developerDiagnostics:developerTools?.status(),
  attempts:Object.values(snapshot.jobs).map(({site,kind,date,slot,state,updatedAt})=>({site,kind,date,slot,state,updatedAt}))};
}
function registrationState(results){
 if(!registration)return undefined;
 const entries={},lectures={},lectureKeys={};for(const job of automation?.store.entries()??[])entries[job.key]=registration.store.status(job);
 for(const row of Object.values(results))for(const event of row.events)lectures[event.id]=registration.store.status(event);
 for(const {event,key} of currentCatalogOffers(results.hmp))lectureKeys[event.id]=key;
 return {active:registration.active?.job.site??'',storageUnavailable:registration.store.failed,entries,lectures,lectureKeys};
}
function currentCatalogOffers(row){
 if(!row||row.date!==viewDate||!catalog.selected().includes('hmp')||catalogQueue.updating(viewDate,['hmp']))return [];
 return catalogRegistrationOffers(row,catalogSelectionEpoch,credentials.vault.epoch('hmp'));
}
function registrationFinished(target){
 if(quitting)return;
 automation?.entry.registrationConfirmed(target);
 if(dataAccess.allowed()&&validQueryDate(target.date))catalogQueue?.request(target.date,[target.site]);
 notify();
}
function registrationWindowClosed(window,site){
 for(const [key,owner] of registrationWindows){
  if(owner.site!==site)continue;
  if(owner.window===window){
   owner.window=null;
   registration?.cancel(site);
  }
  // Even a blank provider popup owns this profile. A catalog request made
  // before the last child closes would be rejected as manual_view_open.
  if(owner.window||[...manualOwners.values()].includes(site))continue;
  registrationWindows.delete(key);
  if(!owner.context.current())continue;
  try{
   if(owner.confirmed)registrationFinished(owner.confirmed);
   else if(validQueryDate(owner.date))catalogQueue?.request(owner.date,[site]);
  }catch(error){operationError(error,'control');}
 }
}
function createRegistrationPage(job,signal,{check,context,allowed}){
 const previous=registrationWindows.get(job.key);
 let window=previous?.window;
 if(previous&&(!window||window.isDestroyed()||previous.closing||!previous.context.current()))throw Error('manual_view_open');
 if([...manualOwners].some(([other,site])=>site===job.site&&other!==window))throw Error('manual_view_open');
 if(!window){
  window=new BrowserWindow({width:1100,height:820,show:false,parent:control,title:siteById(job.site).name,autoHideMenuBar:false,webPreferences:prepareSession(job.site)});
  const owner={window,context,site:job.site,date:job.date};
  registrationWindows.set(job.key,owner);siteWindows.set(job.site,window);hardenSiteWindow(window,job.site);browserEvent(job.site,'window_opened');
  window.setTitle(siteById(job.site).name+' · 강의 신청 · 완료 후 상단의 신청 마침을 눌러 주세요');
  const changed=()=>dialog.showMessageBox(window,{type:'info',message:'작업을 중지했거나 조회 설정이 바뀌었어요. 이 창을 닫고 관리 창에서 신청 상태를 다시 확인해 주세요.'});
  window.setMenu(Menu.buildFromTemplate([
   {id:'finish-registration',label:'신청 마침 · 상태 확인',click:async()=>{try{
    if(!dataAccess.allowed()||owner.closing||window.isDestroyed())return;
    if(!context.current())return await changed();
    const result=await check();
    if(owner.closing||window.isDestroyed()||context.network.aborted)return;
    if(!context.current())return await changed();
    if(result.ok&&result.status==='confirmed'){
     const saved=await finishSiteLogin(job.site);
     if(!saved.ok&&!window.isDestroyed()){
      if(!context.current())return await changed();
      await dialog.showMessageBox(window,{type:'warning',message:loginFinishMessage(saved.reason)||'신청 완료를 확인했지만 로그인 정보를 저장하지 못했어요. 저장 공간을 확인한 뒤 신청 마침을 다시 눌러 주세요.'});
     }
    }
    else await dialog.showMessageBox(window,{type:'info',message:'선택한 강의의 신청 완료 상태를 확인하지 못했어요. 사이트에서 최종 신청을 마친 뒤 다시 확인해 주세요.'});
   }catch{}}},
   {id:'open-login',label:'로그인 화면',click:()=>{registration?.cancel(job.site);navigateSite(window,job.site,siteById(job.site).loginUrl);}},
  ]));
  window.on('close',()=>{
   // Stop before the pending page can submit during the session flush.
   if(owner.closing)return;
   owner.closing=true;registration?.cancel(job.site);
  });
 }
 const contents=window.webContents,alive=()=>{if(!allowed()||window.isDestroyed())throw Error('cancelled');};
 const page={
  get url(){return window.isDestroyed()?'':contents.getURL();},get version(){return navigationVersions.get(window)??0;},
  async load(url){alive();if(url!==siteById(job.site).url&&!doctorvilleDetailNavigation(page.url,url))throw Error('policy_rejected');window.show();window.focus();await boundedWork(window.loadURL(url),signal,30000);alive();},
  async ready(){for(let i=0;i<125;i++){alive();if(!contents.isLoadingMainFrame()&&page.url!=='about:blank')return;await waitFor(80,signal);}throw Error('time_limit');},
  async call(target,mode,binding){
   await page.ready();alive();const url=page.url,version=page.version;
   if(['login','provider'].includes(pageRole(url)))return {status:'login',reason:'login_required'};
   if(!allowedNavigation(job.site,url)||mode==='click'&&(!binding||binding.url!==url||binding.version!==version))throw Error('page_changed');
   const code=`(()=>{if(location.href!==${JSON.stringify(url)})return null;return JSON.stringify((${pcEntrySource()})(${JSON.stringify(target)},${JSON.stringify('registration-'+mode)}));})()`;
   let encoded;try{encoded=await boundedWork(contents.executeJavaScriptInIsolatedWorld(1002,[{code}]),signal,10000);}catch(error){if(mode==='click'&&!signal.aborted&&!window.isDestroyed()&&page.version!==version)return {status:'unconfirmed'};throw error;}
   alive();if(mode!=='click'&&(page.version!==version||page.url!==url))throw Error('page_changed');
   if(typeof encoded!=='string'||encoded.length>32000)throw Error('invalid_response');return JSON.parse(encoded);
  },close(){},
 };return page;
}

async function flushProfile(id){
 if(flushingSessions.has(id))return flushingSessions.get(id);
 const work=(async()=>{
  sessionChange(id,{save:'saving'});let timer;
  try{
   const profile=session.fromPartition(remotePreferences(id,EDITION.id).partition);
   await Promise.race([profile.cookies.flushStore().then(()=>profile.flushStorageData()),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('flush_timeout')),3000);})]);
   sessionChange(id,{save:'flushed'});browserEvent(id,'session_flushed');return true;
  }catch{sessionChange(id,{save:'failed'});browserEvent(id,'session_flush_failed');return false;}
  finally{clearTimeout(timer);}
 })();
 flushingSessions.set(id,work);try{return await work;}finally{flushingSessions.delete(id);}
}
function armLoginVisit(window,id){
 if(window.isDestroyed()||!dataAccess.allowed())return;
 if(!['doctorville','intermd'].includes(id)||!resumeSelection.allows(id+':catalog')||!credentials.vault.enabled(id)||state.snapshot().paused||!catalog.selected().includes(id))return;
 loginVisits.set(window,{selection:catalogSelectionEpoch,day:kstDate(),date:viewDate,account:credentials.vault.epoch(id),epoch:state.snapshot().epoch,expires:Date.now()+150000});
}
async function continueLoginVisit(window,id,url,version){
 const visit=loginVisits.get(window);
 const valid=()=>visit&&Date.now()<visit.expires&&visit.selection===catalogSelectionEpoch&&visit.day===kstDate()&&visit.date===viewDate&&validQueryDate(viewDate)&&state.snapshot().epoch===visit.epoch&&!state.snapshot().paused&&credentials.vault.epoch(id)===visit.account&&credentials.vault.enabled(id)&&dataAccess.allowed()&&siteWait.allowed(id)&&catalog.selected().includes(id)&&!window.isDestroyed()&&loginVisits.get(window)===visit&&window.webContents.getURL()===url&&navigationVersions.get(window)===version&&[...manualOwners].filter(([,owner])=>owner===id).every(([w])=>loginVisits.get(w)===visit);
 if(!valid()||visit.pending||!siteById(id).hosts.includes(new URL(url).hostname)||['login','provider'].includes(pageRole(url)))return;
 visit.pending=true;
 try{
  if(!await flushProfile(id)||!valid())return;
  for(const [w,owner] of manualOwners)if(owner===id&&loginVisits.get(w)===visit){loginVisits.delete(w);closingWindows.add(w);w.destroy();}
  catalogQueue.request(visit.date,[id]);showControl();
 }finally{visit.pending=false;}
}
async function inspectSession(window,id){
 if(window.isDestroyed())return;
 const contents=window.webContents,url=contents.getURL(),version=navigationVersions.get(window);
 if(!allowedNavigation(id,url))return;
 let timer;try{
  const probe='(()=>{const state=('+inspectLoginPage.toString()+')();if('+JSON.stringify(id==='dtalks')+'&&state==="not_confirmed"){const reply=('+credentialPageState.toString()+')('+JSON.stringify({site:id,mode:'verify',expectedUrl:url,validation:false})+');if(reply.status==="authenticated")return "authenticated";}return state;})()';
  const value=await Promise.race([contents.executeJavaScript(probe,false),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('probe_timeout')),3000);})]);
  if(!window.isDestroyed()&&contents.getURL()===url&&navigationVersions.get(window)===version){
   const login=safeLoginState(value),route=pageRole(url);
   sessionChange(id,{login,route,checkedAt:Date.now()});if(login==='authenticated')await continueLoginVisit(window,id,url,version);
   return {login,route,url,version};
  }
 }catch{}finally{clearTimeout(timer);}
}
function navigateSite(window,id,url,allowLoginFallback=true){
 if(window.isDestroyed()||!dataAccess.allowed())return;
 const network=dataAccess.controller.signal;
 if(!allowedNavigation(id,url)){sessionChange(id,{lastError:'navigation_blocked'});browserEvent(id,'navigation_blocked');return;}
 const request=(loadRequests.get(window)??0)+1;loadRequests.set(window,request);
 sessionChange(id,{load:'loading',lastError:'',login:'loading'});
 if(window.isMinimized())window.restore();window.show();window.focus();
 window.loadURL(url).catch(error=>{
  if(network.aborted||window.isDestroyed()||loadRequests.get(window)!==request)return;
  const recovery=manualLoadRecovery(id,url,error,allowLoginFallback);if(recovery==='aborted')return;
  if(recovery==='login'){browserEvent(id,'login_fallback');navigateSite(window,id,siteById(id).loginUrl,false);return;}
  const reason=loadFailure(error.errno);sessionChange(id,{load:'failed',lastError:reason,login:'not_confirmed'});
  const page='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{font:18px system-ui;padding:40px;color:#193d35}p{line-height:1.8}</style><h1>사이트를 열지 못했어요</h1><p>이 창 위쪽의 「다시 열기」 또는 「로그인 화면」을 눌러 주세요.</p><p>문제가 계속되면 관리 창에서 오류보고를 저장해 주세요.</p>';
  window.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(page)).catch(()=>{});
 });
}
// Session persistence may finish after a stop, a pause for sleep or a round
// trip through another date. Those earlier actions must not enqueue new reads.
function loginReadContext(site){
 const network=dataAccess.controller.signal,generation=catalogQueue.generation,day=kstDate(),date=viewDate;
 const account=site&&credentials.vault.epoch(site);
 const current=()=>!quitting&&!network.aborted&&dataAccess.allowed()&&generation===catalogQueue.generation&&
  day===kstDate()&&date===viewDate&&validQueryDate(date)&&(!site||credentials.vault.epoch(site)===account);
 return {date,network,current};
}
async function finishSiteLogin(id){
 if(!siteById(id))return {ok:false,reason:'invalid_site'};
 if(!dataAccess.allowed())return {ok:false,reason:'data_blocked'};
 const context=loginReadContext(id);
 const windows=[...manualOwners].filter(([,owner])=>owner===id).map(([window])=>window);
 const documents=windows.map(window=>({url:window.webContents.getURL(),version:navigationVersions.get(window)}));
 const invalidated=()=>{
  if(context.network.aborted)return 'data_blocked';
  if(!context.current())return 'login_context_changed';
  if([...manualOwners.values()].filter(owner=>owner===id).length!==windows.length||windows.some((window,i)=>
   window.isDestroyed()||manualOwners.get(window)!==id||window.webContents.getURL()!==documents[i].url||
   navigationVersions.get(window)!==documents[i].version))return 'login_unconfirmed';
  return '';
 };
 for(const window of windows)loginVisits.delete(window);
 const inspections=await Promise.all(windows.map(async window=>{await observeDocple(window,id);return inspectSession(window,id);}));
 const changed=invalidated();if(changed)return {ok:false,reason:changed};
 const checkDocple=()=>{
  if(!siteWait.allowed(id))return 'site_wait';
  if(!windows.length||windows.some((window,i)=>{
   const result=inspections[i];
   return !result||result.login==='loading'||window.webContents.isLoadingMainFrame()||window.webContents.getURL()!==result.url||navigationVersions.get(window)!==result.version;
  }))return 'login_unconfirmed';
  if(!inspections.some(result=>result.login==='authenticated'&&result.route!=='login')&&inspections.some(result=>result.login==='login_required'||result.route==='login'))return 'login_required';
  return '';
 };
 if(id==='docple'){const reason=checkDocple();if(reason)return {ok:false,reason};}
 // The action acknowledges the user's login step; it is not authentication proof.
 const saved=await flushProfile(id);
 const obsolete=invalidated();if(obsolete)return {ok:false,reason:obsolete};
 if(!saved)return {ok:false,reason:'session_storage_error'};
 if(id==='docple'){const reason=checkDocple();if(reason)return {ok:false,reason};}
 // Registration owns its follow-up for the lecture date. The closed event
 // may run synchronously inside destroy() or after this function returns.
 const registrationClosing=[...registrationWindows.values()].some(owner=>owner.site===id&&owner.context.current());
 for(const window of windows)if(!window.isDestroyed()){closingWindows.add(window);window.destroy();}
 showControl();
 if(!registrationClosing&&catalog.selected().includes(id))catalogQueue.request(context.date,[id]);
 automation?.requestDaily({readOnly:true,keys:DAILY_TASKS.filter(task=>task.site===id&&pcOptions.snapshot().dailyKeys.includes(task.key)&&automation.store.day().daily[task.key]?.status==='login').map(task=>task.key)});
 return {ok:true,queryStarted:registrationClosing||catalog.selected().includes(id)};
}

function stopAutomation({selectionEmpty=false}={}){
  try{state.setPaused(true);return {ok:true};}
  catch(error){
    const unsafe=error.message==='pause_not_saved';
    dialog.showMessageBox({
      type:'warning',title:'전체 중지 저장 확인',message:'현재 자동 실행은 중지했어요.',
      detail:unsafe?'중지 상태와 재개 선택을 모두 저장하지 못했어요. 다시 시작하면 이전 작업이 자동 실행될 수 있어요. 앱을 종료하기 전에 저장 공간과 폴더 권한을 확인하고 전체 중지를 다시 눌러 주세요.':
        '이전 재개 선택은 해제했지만 실행 기록을 저장하지 못했어요. 저장 공간과 폴더 권한을 확인하고 전체 중지를 다시 눌러 주세요.',
    }).catch(()=>{});
    return {ok:false,reason:unsafe?'pause_not_saved':'state_unavailable'};
  }
  finally{
    if(selectionEmpty){
      // Retiring a permission must not interrupt a separate manual request.
      catalogQueue.invalidateAutomatic();
    }else{
      catalogQueue.clear();collector.cancel();automation?.cancel();credentials?.cancel();registration?.cancel();
    }
    updateTray();notify();
  }
}
function showAutomationSettings(){
  showControl();
  const window=control;
  if(window.isMinimized())window.restore();
  const open=()=>{if(!window.isDestroyed())window.webContents.send('pc:automation-settings');};
  if(window.webContents.isLoadingMainFrame())window.webContents.once('did-finish-load',open);
  else open();
}
function updateTray(){
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:EDITION.name+' 열기',click:showControl},
    {enabled:terms.accepted,label:'자동 실행 설정 열기',click:showAutomationSettings},
    {enabled:terms.accepted,label:'전체 중지',click:()=>{try{stopAutomation();}catch(error){operationError(error,'control');}}},
    {type:'separator'},
    {label:'프로그램 종료',click:()=>app.quit()},
  ]));
}
function operationError(error,origin='automation'){
  const fault=runtimeFaults.record(origin,error);
  dialog.showMessageBox(faultNotice(fault)).catch(()=>{});
}
function showControl(){
  if(control&&!control.isDestroyed()){control.show();control.focus();return;}
  control=new BrowserWindow({
    width:780,height:760,minWidth:600,minHeight:500,title:EDITION.name,
    autoHideMenuBar:true,backgroundColor:'#f7faf9',
    webPreferences:{preload,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,navigateOnDragDrop:false},
  });
  control.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  control.webContents.on('will-navigate',event=>event.preventDefault());
  control.webContents.on('will-attach-webview',event=>event.preventDefault());
  control.webContents.on('did-start-loading',()=>{controlGeneration++;loungeApproval=null;});
  control.on('hide',()=>{
    controlGeneration++;loungeApproval=null;
    if(!control.webContents.isDestroyed())control.webContents.send('pc:lounge-reset');
  });
  control.on('close',event=>{if(!quitting){event.preventDefault();control.hide();}});
  const window=control;
  window.loadURL(controlUrl).catch(error=>{if(!quitting&&control===window&&!window.isDestroyed())operationError(error,'control');});
}
let siteWait,terms,resumeSelection,controlGeneration=0;
function workerTraffic(id,signal){dataAccess.require();return workerWait(siteWait,id,signal,()=>credentials?.vault.epoch(id)??0);}
const profileEpochs=new Map();
app.on('web-contents-created',(_event,contents)=>trackPage(contents,'all'));
function prepareSession(id){
  dataAccess.require();
  const preferences=remotePreferences(id,EDITION.id);
  const profile=session.fromPartition(preferences.partition);
  if(!configuredSessions.has(id)){
    configureNetwork(profile,id);
    profile.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    profile.setPermissionCheckHandler(()=>false);
    profile.on('will-download',event=>event.preventDefault());
    profile.on('cookie-changed',()=>profileEpochs.set(id,(profileEpochs.get(id)??0)+1));
    profile.cookies.on('changed',()=>profileEpochs.set(id,(profileEpochs.get(id)??0)+1));
    configuredSessions.add(id);
  }
  return preferences;
}
async function readOpenDocpleReceipt(window,id){
 const permitted=()=>id==='docple'&&resumeSelection.allows('docple:attendance')&&!window.isDestroyed()&&dataAccess.allowed()&&!state.snapshot().paused&&pcOptions.snapshot().dailyKeys.includes('docple:attendance')&&manualOwners.get(window)===id;
 if(!permitted())return;
 const contents=window.webContents,url=contents.getURL(),version=navigationVersions.get(window),date=kstDate(),profile=profileEpochs.get(id),account=credentials.vault.epoch(id),epoch=state.snapshot().epoch,selection=attendanceSelectionEpoch;
 if(!/^https:\/\/docple-plus\.com\/offerwall\/attendance\/?$/.test(url))return;
 try{
  const ok=await boundedWork(contents.executeJavaScriptInIsolatedWorld(1003,[{code:'('+docpleTodayReceipt+')('+JSON.stringify(date)+')'}]),new AbortController().signal,3000);
  return ok===true&&permitted()&&kstDate()===date&&contents.getURL()===url&&navigationVersions.get(window)===version&&profileEpochs.get(id)===profile&&credentials.vault.epoch(id)===account&&state.snapshot().epoch===epoch&&selection===attendanceSelectionEpoch;
 }catch{}
}
async function observeDocple(window,id){
 const date=kstDate();
 if(!await readOpenDocpleReceipt(window,id)||date!==kstDate())return;
 const old=automation.store.day(date).daily['docple:attendance'];
 if(old?.status==='complete')return;
 try{
  automation.store.record(date,'docple:attendance',{status:'complete',reason:'docple_visible_receipt',attempted:old?.attempted===true||state.consumed(dailyTicket({site:id,kind:'attendance'},date,0))});
  notify();
 }catch(error){operationError(error,'control');}
}
let attendanceSelectionEpoch=0,catalogSelectionEpoch=0;
const surveyContext=()=>[kstDate(),credentials?.vault.epoch('doctorville'),profileEpochs.get('doctorville')??0,state?.snapshot().epoch].join('/');
function hardenSiteWindow(window,id){
  if(remoteWindows.has(window))return;
  if(id==='doctorville')collector?.doctorvilleRefresh.invalidate();
  remoteWindows.add(window);manualOwners.set(window,id);notify();
  const contents=window.webContents;
  if(automaticEntrySite(id))watchManualEntry(window,id,{jobs:()=>automation?.store.entries(undefined,id)??[],accountEpoch:()=>credentials.vault.epoch(id),surveyScope:url=>{
   const key=manualSurveyKeys.get(window)??null;
   return dataAccess.allowed()&&automation?.survey.wantsObservation(url,key)?surveyContext()+'/'+(key??''):null;
  },onSurvey:(url,raw)=>automation?.survey.observe(url,raw,manualSurveyKeys.get(window)??null),onClick:(key,scope)=>{
   if(automation?.entry.controlAction(key,scope,'manual'))browserEvent(id,'manual_entry_observed');
  }});
  window.setTitle(siteById(id).name+' · 로그인 후 상단의 「로그인 마침」을 눌러 주세요');
  contents.on('page-title-updated',event=>event.preventDefault());
  window.setAutoHideMenuBar(false);
  window.setMenu(Menu.buildFromTemplate([
    ...(id==='docple'?[
     {label:'출석 달력 열기',click:()=>navigateSite(window,id,credentialSite(id).entry)},
     {label:'지금 열린 달력에서 오늘 출석 확인',click:()=>observeDocple(window,id)},
    ]:[]),
    {id:'finish-login',label:'로그인 마침 · 선택한 사이트 조회',click:()=>finishSiteLogin(id).then(result=>{
     if(result.ok||window.isDestroyed())return;
     const notice=loginFinishMessage(result.reason);
     if(notice)window.setTitle(siteById(id).name+' · '+notice);
     else if(result.reason==='session_storage_error')return dialog.showMessageBox(window,{type:'error',message:'사이트의 세션 저장 요청을 마치지 못했어요. 이 창을 유지하고 다시 시도해 주세요.'});
    }).catch(()=>{})},
    {id:'open-login',label:'로그인 화면',enabled:!!siteById(id).loginUrl,click:()=>{armLoginVisit(window,id);navigateSite(window,id,siteById(id).loginUrl);}},
    {label:'다시 열기',click:()=>navigateSite(window,id,siteById(id).url)},
  ]));
  contents.on('did-start-navigation',(event,_url,inPlace,main)=>{
    if((main??event.isMainFrame)&&!(inPlace??event.isInPlace)&&allowedNavigation(id,typeof _url==='string'?_url:event.url)){navigationVersions.set(window,(navigationVersions.get(window)??0)+1);sessionChange(id,{load:'loading',login:'loading',lastError:''});}
  });
  const navigation=(event,url)=>{
    const target=typeof url==='string'?url:event.url;
    if(!dataAccess.allowed()){event.preventDefault();return;}
    if(!allowedNavigation(id,target)){event.preventDefault();sessionChange(id,{lastError:'navigation_blocked'});browserEvent(id,'navigation_blocked');}
  };
  contents.on('did-navigate-in-page',(_event,_url,main)=>{if(main!==false){void observeDocple(window,id);if(loginVisits.has(window))void inspectSession(window,id);}});
  contents.on('did-finish-load',()=>{
    if(!allowedNavigation(id,contents.getURL()))return;
    sessionChange(id,{load:'ready'});browserEvent(id,'document_ready');void observeDocple(window,id);void inspectSession(window,id);
    const visit=loginVisits.get(window),version=navigationVersions.get(window);
    if(visit)for(const delay of [600,2000])setTimeout(()=>{if(!window.isDestroyed()&&loginVisits.get(window)===visit&&navigationVersions.get(window)===version)void inspectSession(window,id);},delay).unref();
  });
  contents.on('did-fail-load',(_event,code,_description,_url,main)=>{
    if(main!==false&&code!==-3){sessionChange(id,{load:'failed',login:'not_confirmed',lastError:loadFailure(code)});browserEvent(id,'document_load_failed');}
  });
  contents.on('render-process-gone',()=>{sessionChange(id,{load:'failed',login:'not_confirmed',lastError:'renderer_stopped'});browserEvent(id,'document_load_failed');});
  contents.on('will-navigate',navigation);
  contents.on('will-redirect',(event,url,_inPlace,isMainFrame)=>{
    // A redirected embedded video is not a top-level control navigation.
    const main=typeof isMainFrame==='boolean'?isMainFrame:event.isMainFrame;
    if(main!==false)navigation(event,url);
  });
  contents.on('will-attach-webview',event=>event.preventDefault());
  contents.setWindowOpenHandler(({url})=>{
    if(!dataAccess.allowed()||siteWait.status(id)?.until>Date.now()||!allowedPopup(id,url,contents.getURL())||remoteWindows.size>=12){sessionChange(id,{lastError:'popup_blocked'});browserEvent(id,'popup_blocked');return {action:'deny'};}
    return {action:'allow',overrideBrowserWindowOptions:{show:true,width:1100,height:820,autoHideMenuBar:false,webPreferences:prepareSession(id)}};
  });
  contents.on('did-create-window',child=>{if(loginVisits.has(window))loginVisits.set(child,loginVisits.get(window));if(manualSurveyKeys.has(window))manualSurveyKeys.set(child,manualSurveyKeys.get(window));hardenSiteWindow(child,id);child.show();child.focus();});
  window.on('close',event=>{
    if(quitting||closingWindows.has(window))return;
    event.preventDefault();
    observeDocple(window,id).then(()=>inspectSession(window,id)).finally(()=>flushProfile(id)).finally(()=>{if(!window.isDestroyed()){closingWindows.add(window);window.close();}});
  });
  window.on('closed',()=>{
    remoteWindows.delete(window);
    manualOwners.delete(window);notify();
    if(siteWindows.get(id)===window)siteWindows.delete(id);
    registrationWindowClosed(window,id);
    if(!quitting&&!manualOwners.size)showControl();
  });
}
function openSite(id,login=false,{surveyKey,url:targetUrl}={}){
  dataAccess.require();if(siteWait.status(id)?.until>Date.now())throw Error('site_wait');
  const site=siteById(id);if(!site)throw Error('invalid_site');
  const existing=siteWindows.get(id);
  if(id==='docple'&&!login&&!targetUrl&&existing&&!existing.isDestroyed()){
    if(existing.isMinimized())existing.restore();
    existing.show();existing.focus();return;
  }
  if(collector.snapshot().running&&collector.snapshot().site===id)collector.cancel();
  automation?.manualOpened(id);
  credentials?.cancel(id);registration?.cancel(id);
  if(existing&&!existing.isDestroyed()){
    if(existing.isMinimized())existing.restore();existing.show();existing.focus();
    if(targetUrl){if(surveyKey)manualSurveyKeys.set(existing,surveyKey);else manualSurveyKeys.delete(existing);navigateSite(existing,id,targetUrl);}
    else if(login&&site.loginUrl){armLoginVisit(existing,id);navigateSite(existing,id,site.loginUrl);}
    return;
  }
  let window;try{window=new BrowserWindow({width:1100,height:820,show:false,parent:control,title:site.name,autoHideMenuBar:false,webPreferences:prepareSession(id)});}
  catch{sessionChange(id,{load:'failed',login:'not_confirmed',lastError:'window_unavailable'});browserEvent(id,'window_open_failed');throw Error('window_unavailable');}
  siteWindows.set(id,window);hardenSiteWindow(window,id);
  browserEvent(id,'window_opened');
  if(login)armLoginVisit(window,id);
  if(surveyKey)manualSurveyKeys.set(window,surveyKey);
  navigateSite(window,id,targetUrl??(login&&site.loginUrl?site.loginUrl:site.url));
}
function openSurvey(key){
 const url=automation.survey.target(key);if(!url)return {ok:false};
 openSite('doctorville',false,{surveyKey:key,url});return {ok:true};
}
let doctorvilleNotices,doctorvilleOffers=[],doctorvilleApplicationsCheckedAt=0;
const doctorvilleCatalogOwner=()=>[credentials?.vault.epoch('doctorville'),profileEpochs.get('doctorville')??0].join('/');
let doctorvilleOffersOwner;
function doctorvilleApplicationOffers(){
 if(!catalog.selected().includes('doctorville')||doctorvilleOffersOwner!==doctorvilleCatalogOwner())return [];
 const today=kstDate();
 return doctorvilleOffers.filter(event=>event.date>today);
}
function openDoctorvilleApplication(id){
 if(typeof id!=='string'||!/^\d{1,10}$/.test(id))return {ok:false};
 const target=doctorvilleApplicationOffers().find(event=>event.id===id);
 if(!target)return {ok:false};
 openSite('doctorville',false,{url:target.url});
 return {ok:true};
}
function notifyDoctorvilleApplications(row,observed,{reused=false,checkedAt=0}={}){
 if(row?.site!=='doctorville'||!catalog.selected().includes(row.site)||quitting)return;
 if(reused)return;
 doctorvilleOffersOwner=doctorvilleCatalogOwner();
 doctorvilleApplicationsCheckedAt=checkedAt;
 doctorvilleOffers=row.stale||!['ok','review'].includes(row.status)||!['list_read','list_unconfirmed'].includes(row.reason)?[]:doctorvilleApplicationTargets(observed);
 if(!doctorvilleOffers.length||!Notification.isSupported())return;
 try{
  doctorvilleNotices??=new DoctorvilleApplicationNotices(join(dataDirectory,'doctorville-application-notices-v1.json'));
  const targets=doctorvilleNotices.accept(doctorvilleOffers);
  if(!targets.length)return;
  const [first]=targets;
  const notification=new Notification({title:'닥터빌 신청 가능 강의 '+targets.length+'개',
   body:first.date.slice(5).replace('-','/')+' '+first.time+' '+first.title+(targets.length>1?' 외 '+(targets.length-1)+'개':'')});
  notification.once('click',()=>{
   if(quitting)return;
   try{if(targets.length===1&&!updater?.guarded&&openDoctorvilleApplication(first.id).ok)return;}catch{}
   showControl();
  });
  notification.show();
 }catch(error){runtimeFaults.record('control',error);}
}
function notifySurvey({key,title,phase,minutesLeft}){
 if(quitting||!Notification.isSupported())return false;
 try{
  const notification=new Notification({title:phase==='survey_reminder'?'닥터빌 설문 마감 임박':'닥터빌 설문 참여 가능',body:title+' · '+(minutesLeft===0?'곧 마감':'약 '+minutesLeft+'분 남음')});
  notification.once('click',()=>{if(quitting)return;try{if(!updater?.guarded&&openSurvey(key).ok)return;}catch{}showControl();});
  notification.show();return true;
 }catch{return false;}
}
function registerIPC(channel,handler){
  ipcMain.handle(channel,async(event,...args)=>{
    if(!trustedControl(event,control,controlUrl))throw Error('not_allowed');
    if(!terms.accepted&&!['pc:state','pc:windows-startup','pc:quit','pc:update-ready','pc:accept-terms'].includes(channel))return {ok:false,reason:'terms_required'};
    if(remoteChannels.has(channel)&&!dataAccess.allowed())return {ok:false,reason:'data_blocked'};
    if(updater?.guarded&&!['pc:state','pc:windows-startup','pc:quit','pc:update-check','pc:update-install','pc:update-ready','pc:accept-terms'].includes(channel))return {ok:false,reason:'busy'};
    try{return await handler(...args);}
    catch(error){
      if(error.message==='storage_error'&&automation?.storageUnavailable){
        const stopped=stopAutomation();
        return stopped.ok?{ok:false,reason:'automation_storage_error'}:stopped;
      }
      return {ok:false,reason:['invalid_selection','invalid_date','retention_limit','collection_busy','window_unavailable','data_blocked','site_wait'].includes(error.message)?error.message:'operation_unavailable'};
    }
  });
}
const remoteChannels=new Set('update-check update-install update-page collect collect-site daily quick-run survey-open doctorville-application doctorville-applications-refresh credential-save credential-recover entry-preflight entry-preflight-upcoming registration-request open-site open-login finish-login'.split(' ').map(k=>'pc:'+k));
let loungeApproval=null;
function visibleControl(){return !!control&&!control.isDestroyed()&&control.isVisible()&&!control.isMinimized();}
// A settings change can retire a grant, never create one or renew a pending approval.
function syncResume(saved=true){
  controlGeneration++;
  const result=resumeSelection.reconcile(()=>stopAutomation({selectionEmpty:true}));
  if(result?.reason==='selection_storage_error'){
    dialog.showMessageBox({type:'warning',title:'자동 실행 중지',message:saved?
      '변경 사항은 저장했지만 재개 목록을 갱신하지 못해 자동 실행을 중지했어요.':
      '계정 설정과 재개 목록을 저장하지 못해 자동 실행을 중지했어요.',
      detail:'저장 공간과 폴더 권한을 확인한 뒤 필요한 작업을 다시 선택해 주세요.'}).catch(()=>{});
  }
  return result;
}
function ipc(){
  registerIPC('pc:accept-terms',revision=>{
   const pending=!terms.accepted;
   if(!terms.accept(revision))return {ok:false,reason:'terms_not_saved'};
   if(pending){updateTray();automation.tick();notify();}
   return {ok:true};
  });
  registerIPC('pc:data-mode',mode=>{
   const before=dataAccess.allowed();
   try{dataAccess.set(mode);}
   catch(error){
    if(error.message!=='storage_error')throw error;
    // Persist a separate stop even if neither network setting can be written.
    const stopped=stopAutomation();
    return stopped.ok?{ok:false,reason:'data_storage_error'}:stopped;
   }
   finally{
    if(before&&!dataAccess.allowed()){
     for(const profile of liveNetworkSessions()){profile.enableNetworkEmulation({offline:true});void profile.closeAllConnections().catch(()=>{});}
     if(!dataAccess.failed){
      catalogQueue.clear();collector.cancel();automation.cancel();credentials.cancel();registration.cancel();
     }
     // On a failed save, keep the user's manual forms offline for recovery.
     // A successful transition still tears down the network service on restart.
     for(const window of BrowserWindow.getAllWindows()){
      if(window===control||window.isDestroyed()||dataAccess.failed&&manualOwners.has(window))continue;
      window.destroy();
     }
     if(!dataAccess.failed){
      if(startup.isLoginLaunch(process.argv))app.relaunch({args:process.argv.slice(1).filter(arg=>arg!==WINDOWS_STARTUP_ARGUMENT)});
      else app.relaunch();
      setImmediate(()=>app.quit());
     }
    }
    if(!before&&dataAccess.allowed()){
     for(const profile of liveNetworkSessions())profile.disableNetworkEmulation();
     automation.rearm();catalogQueue.pump();
    }
    notify();
   }
   return {ok:true};
  });
  registerIPC('pc:update-check',()=>updater.check());
  registerIPC('pc:update-install',()=>updater.install());
  if(EDITION.developer)registerPrivateUpdateInstaller({register:registerIPC,updater,owner:()=>control,allowed:()=>dataAccess.allowed()});
  registerIPC('pc:update-ready',()=>{updater.acknowledgeBoot().catch(()=>{});return {ok:true};});
  registerIPC('pc:update-page',async()=>{
   const page=updateBrowserPage(updater.snapshot(),EDITION.id);
   if(!page)return {ok:false};
   await shell.openExternal(page);return {ok:true};
  });
  developerTools.register();
  registerIPC('pc:state',()=>buildState());
  registerIPC('pc:windows-startup',()=>startup.snapshot());
  registerIPC('pc:set-windows-startup',value=>startup.set(value));
  registerIPC('pc:set-date',date=>{
    if(!validQueryDate(date))return {ok:false,reason:'invalid_date'};
    catalogSelectionEpoch++;catalogQueue.clear();collector.cancel();viewDate=date;notify();return {ok:true,state:buildState()};
  });
  registerIPC('pc:select-sites',ids=>{
    catalogSelectionEpoch++;catalogQueue.clear();collector.cancel();catalog.select(ids);syncResume();notify();return {ok:true,state:buildState()};
  });
  registerIPC('pc:collect',date=>{
    if(date!==viewDate||!validQueryDate(date))return {ok:false,reason:'invalid_date'};
    if(collector.snapshot().running)return {ok:false,reason:'collection_busy'};
    catalogQueue.request(viewDate,catalog.selected());
    return {ok:true};
  });
  registerIPC('pc:usage',action=>{
   const ok=changeUsage(action);
   // Stop retains the same counters. Delete discards them even on a failed
   // write and a successful new recording replaces them with a fresh set.
   if(action==='delete'||action==='start'&&ok)usageRevision++;
   return {ok};
  });
  registerIPC('pc:confirm-site-wait',(id,at,revision)=>{const ok=siteWait.acknowledge(id,at,revision);notify();return {ok};});
  registerIPC('pc:collect-site',(id,date)=>{
    if(!SITES.some(site=>site.id===id))return {ok:false,reason:'invalid_site'};
    if(date!==viewDate||!validQueryDate(date))return {ok:false,reason:'invalid_date'};
    catalogQueue.request(viewDate,[id],{joinRunning:true});return {ok:true};
  });
  registerIPC('pc:cancel-collection',()=>{catalogQueue.clear();collector.cancel();return {ok:true};});
  registerIPC('pc:daily-selection',keys=>{attendanceSelectionEpoch++;catalogQueue.invalidateAutomatic();automation.daily.cancelAutomatic();pcOptions.selectDaily(keys);syncResume();notify();return {ok:true};});
  registerIPC('pc:memo',(date,text)=>{if(!validQueryDate(date))return {ok:false};pcOptions.memo(date,text);notify();return {ok:true};});
  registerIPC('pc:medigate-counter-page',(url,month)=>{
    const current=kstDate().slice(0,7);
    if(month!==current)return {ok:false,reason:'invalid_date'};
    medigateCountPages.set(current,url);automation.manualOpened('medigate');notify();return {ok:true};
  });
  registerIPC('pc:entry-hosts',rows=>{if(automation.busy||remoteWindows.size||credentials.busy||collector.snapshot().running)return {ok:false,reason:'busy'};pcOptions.hosts(rows);notify();return {ok:true};});
  registerIPC('pc:survey-skip',(key,value)=>({ok:automation.survey.skip(key,value)}));
  registerIPC('pc:survey-open',openSurvey);
  registerIPC('pc:survey-settings',settings=>{automation.setSurveySettings(settings);syncResume();return {ok:true};});
  registerIPC('pc:copy-schedule',async(date,expectedMemo)=>{
    if(date!==viewDate||!validQueryDate(date))return {ok:false,reason:'invalid_date'};
    const sites=catalog.selected();
    if(catalogQueue.updating(date,sites))return {ok:false,reason:'catalog_busy'};
    // The renderer can opt into its last displayed saved memo. Never copy
    // a draft, arbitrary renderer text, or a later edit it has not seen.
    const memo=expectedMemo===undefined?undefined:pcOptions.snapshot().memos[date];
    if(expectedMemo!==memo)return {ok:false,reason:'memo_changed'};
    const schedule=formatPcSchedule(date,sites,catalog.view(date).results,automation.store.day(date).quizAuto);
    await clipboard.writeText(schedule+(memo?'\n\n메모: '+memo:''));
    return {ok:true};
  });
  registerIPC('pc:pause',async(value,keys,epoch)=>{
    if(value===true)return {...stopAutomation(),state:buildState()};
    if(value!==false)return {ok:false,reason:'invalid_setting'};
    if(state.pauseSaveError)return {ok:false,reason:state.pauseSaveError};
    if(dataAccess.failed)return {ok:false,reason:'data_storage_error'};
    if(automation.storageUnavailable)return {ok:false,reason:'automation_storage_error'};
    const generation=controlGeneration;
    const current=()=>visibleControl()&&generation===controlGeneration&&!quitting&&terms.accepted&&!updater.guarded&&!automation.storageUnavailable&&!dataAccess.failed;
    const result=await resumeSelection.resume(keys,epoch,current,async detail=>{
      const {response}=await dialog.showMessageBox(control,{
        type:'warning',title:'자동 실행 재개 전 확인',message:'자동화 제한 공지가 있는 사이트가 포함되어 있습니다.',
        detail,buttons:['취소','허용 범위와 위험을 확인하고 재개'],defaultId:0,cancelId:0,noLink:true,
      });
      return response===1;
    });
    if(!result.ok)return result;
    automation.resumed();updateTray();notify();return {ok:true,state:buildState()};
  });
  registerIPC('pc:lounge-notice',()=>{
    if(!visibleControl())return {ok:false};
    automation.store.loungeSettings.dismissNotice();notify();return {ok:true};
  });
  registerIPC('pc:lounge-pacing',mode=>{
    if(!visibleControl()||automation.active==='lounge'||automation.lounge.busy)return {ok:false};
    automation.store.loungeSettings.setPacing(mode);
    notify();return {ok:true};
  });
  registerIPC('pc:lounge-prepare',()=>{
    loungeApproval=null;
    const settings=automation.store.loungeSettings.snapshot();
    if(!visibleControl()||settings.enabled||settings.storageUnavailable)return {ok:false};
    loungeApproval=randomUUID();return {ok:true,token:loungeApproval};
  });
  registerIPC('pc:lounge-cancel',()=>{loungeApproval=null;return {ok:true};});
  registerIPC('pc:lounge-save',token=>{
    const expected=loungeApproval;loungeApproval=null;
    if(!expected||expected!==token||!visibleControl())return {ok:false};
    try{automation.enableLounge();syncResume();return {ok:true};}finally{notify();}
  });
  registerIPC('pc:set-feature',(key,value)=>{
    if(key==='lounge'){
      if(value!==false)return {ok:false,reason:'invalid_setting'};
      loungeApproval=null;
    }
    automation.setFeature(key,value);syncResume();if(!value&&key==='dailyClaim')catalogQueue.invalidateAutomatic();return {ok:true,state:buildState()};});
  registerIPC('pc:set-entry-sites',ids=>{automation.setEntrySites(ids);syncResume();return {ok:true,state:buildState()};});
  registerIPC('pc:daily',readOnly=>{if(typeof readOnly!=='boolean')return {ok:false,reason:'invalid_setting'};return automation.requestDaily({readOnly});});
  registerIPC('pc:quick-run',()=>automation.quick());
  const credentialReply=(result,kind)=>({ok:['saved','authenticated'].includes(result.status),status:safeCredentialStatus(result.status),kind,submitted:result.submitted===true,attempted:result.attempted===true,...credentialDetail(result.detail),...(Number.isSafeInteger(result.retryAt)?{retryAt:result.retryAt}:{})});
  const refreshCredentialProfile=async(site,result,context,automatic=false)=>{
   if(result.status!=='authenticated')return result;
   const current=()=>context.current()&&(!automatic||resumeSelection.allows(site+':login'));
   if(!current())return {...result,status:'cancelled'};
   const saved=await flushProfile(site);
   if(!current())return {...result,status:'cancelled'};
   if(!saved)return {...result,status:'storage_error'};
   sessionChange(site,{login:'authenticated',authSource:'verified_profile',checkedAt:Date.now(),lastError:''});
   if(catalog.selected().includes(site)&&(!automatic||resumeSelection.allows(site+':catalog')))catalogQueue.request(context.date,[site],{automatic});
   const daily=automation.store.day().daily;
   const keys=DAILY_TASKS.filter(task=>task.site===site&&(!automatic||resumeSelection.allows(task.key))&&pcOptions.snapshot().dailyKeys.includes(task.key)&&
    (daily[task.key]?.status==='login'||task.key==='docple:attendance'&&daily[task.key]?.status!=='complete')).map(task=>task.key);
   if(keys.length)automation.requestDaily({readOnly:true,automatic,keys});
   return result;
  };
  // A rejected or busy account request must not interrupt a running site task.
  const prepareCredential=id=>{if(collector.snapshot().running&&collector.snapshot().site===id)collector.cancel();automation.manualOpened(id);registration?.cancel(id);};
  registerIPC('pc:credential-save',async(site,id,password,automatic,requestId)=>{
   // A successful save changes the vault epoch. Bind recovery to the new account.
   const context=loginReadContext();
   try{
    const saved=await credentials.save(site,id,password,automatic,{requestId,onStart:prepareCredential});id='';password='';if(saved.status!=='saved')return credentialReply(saved,'save');
    syncResume();
    let profileStatus='not_checked';
    if(context.current()&&automatic&&!state.snapshot().paused&&resumeSelection.allows(site+':login')){
     if(site==='docple')profileStatus='deferred';
     else{
      const recovery=loginReadContext(site),recovered=await credentials.recover(site,{automatic:true});
      profileStatus=(await refreshCredentialProfile(site,recovered,recovery,true)).status;
     }
    }
    return {...credentialReply(saved,'save'),profileStatus};
   }finally{id='';password='';}
  });
  registerIPC('pc:credential-recover',async(site,requestId)=>{
   const context=loginReadContext(site);
   const result=await credentials.recover(site,{requestId,onStart:prepareCredential});
   return credentialReply(await refreshCredentialProfile(site,result,context),'recover');
  });
  registerIPC('pc:credential-automatic',(site,value)=>credentials.setAutomatic(site,value));
  registerIPC('pc:credential-remove',site=>credentials.remove(site));
  registerIPC('pc:credential-cancel',(site,requestId)=>({ok:credentials.cancelRequest(site,requestId)}));
  for(const action of ['cancel','retry','manual']){
   registerIPC('pc:entry-'+action,(key,scope)=>automation.entry.controlAction(key,scope,action)?{ok:true}:{ok:false,reason:'entry_changed'});
  }
  registerIPC('pc:entry-preflight',(key,scope)=>automation.entry.currentAction(key,scope)?
   automation.preflightEntry(key):{ok:false,reason:'entry_changed'});
  registerIPC('pc:entry-preflight-upcoming',()=>automation.preflightUpcoming());
  registerIPC('pc:registration-request',(source,key,scope,readOnly)=>{
   if(typeof readOnly!=='boolean')return {ok:false,reason:'invalid_registration'};
   const current=source==='entry'?()=>!!automation.entry.currentAction(key,scope):
    ()=>currentCatalogOffers(catalog.view(viewDate).results.hmp).some(offer=>offer.key===key);
   return registration.request(source,key,{readOnly,current});
  });
  registerIPC('pc:doctorville-application',openDoctorvilleApplication);
  registerIPC('pc:doctorville-applications-refresh',()=>{
   if(!validQueryDate(viewDate)||!catalog.selected().includes('doctorville'))return {ok:false};
   if(!siteWait.allowed('doctorville'))return {ok:false,reason:'site_wait'};
   if([...manualOwners.values()].includes('doctorville'))return {ok:false,reason:'busy'};
   catalogQueue.request(viewDate,['doctorville'],{joinRunning:true,fullDoctorvilleApplications:true});
   return {ok:true};
  });
  registerIPC('pc:quit',()=>{setImmediate(()=>app.quit());return {ok:true};});
  registerIPC('pc:open-site',id=>{
    if(!siteById(id))return {ok:false,reason:'invalid_site'};
    openSite(id);return {ok:true};
  });
  registerIPC('pc:open-login',id=>{
    if(!siteById(id)?.loginUrl)return {ok:false,reason:'invalid_site'};
    openSite(id,true);return {ok:true};
  });
  registerIPC('pc:finish-login',id=>finishSiteLogin(id));
  registerIPC('pc:report-preview',()=>{
    const retained=developerTools?.reportGuard?.(),sameUsage=usageGuard();
    return reportPreview.freeze(JSON.stringify({...diagnosticSnapshot(),...developerTools?.reportDetails?.()},null,2)+'\n',()=>sameUsage()&&(!retained||retained()));
  });
  registerIPC('pc:report-dismiss',token=>({ok:reportPreview.dismiss(token)}));
  registerIPC('pc:report-copy',async token=>{
    const text=reportPreview.text(token);
    if(text===null)return {ok:false,reason:'preview_expired'};
    try{await clipboard.writeText(text);return {ok:true};}
    catch{return {ok:false,reason:'copy_failed'};}
  });
  registerIPC('pc:export-report',async token=>{
    if(token!==undefined&&reportPreview.text(token)===null)return {ok:false,reason:'preview_expired'};
    const result=await dialog.showSaveDialog(control,{title:'오류보고 저장',defaultPath:`doctor-glean-pc-${kstDate()}.txt`,filters:[{name:'텍스트 파일',extensions:['txt']}]});
    if(result.canceled||!result.filePath)return {ok:true,cancelled:true};
    const retained=developerTools?.reportGuard?.(),sameUsage=usageGuard();
    const text=token===undefined?JSON.stringify({...diagnosticSnapshot(),...developerTools?.reportDetails?.()},null,2)+'\n':reportPreview.text(token);
    if(text===null)return {ok:false,reason:'preview_expired'};
    const valid=token===undefined?()=>sameUsage()&&(!retained||retained()):()=>reportPreview.text(token)!==null;
    return await writeReportFile(result.filePath,text,valid)?{ok:true}:{ok:false,reason:'preview_expired'};
  });
}

if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',(_event,argv)=>{
   if(startup.isLoginLaunch(argv))return;
   openControlOnStart=true;
   if(tray&&!quitting)showControl();
  });
  app.on('before-quit',()=>{
    quitting=true;
    // A temporary write lock may have cleared since the last full stop.
    if(state?.pauseSaveError)try{state.setPaused(true);}catch{}
    try{flushUsage();developerTools?.event({area:'process',phase:'quit',site:''});registration?.cancel();catalogQueue?.close();automation?.close();credentials?.cancel();collector?.cancel('application_exit');developerTools?.close();}catch{}
  });
  app.on('window-all-closed',()=>{});
  app.on('quit',()=>runtimeFaults.close());
  app.whenReady().then(()=>{
    try{
      snapshotIdentityState(join(app.getPath('userData'),'workflows-v1.json'));snapshotIdentityState(join(app.getPath('userData'),'workflows-v1.json'),'before-entry-policy-v156');snapshotIdentityState(join(app.getPath('userData'),'workflows-v1.json'),'before-network-v168');
      configureUsage(join(dataDirectory,'usage-v1.json'),VERSION);siteWait=new SiteWait(join(dataDirectory,'site-wait-v1.json'));
      state=new LocalState(join(app.getPath('userData'),'state-v1.json'));
      updater=new PcUpdater({context:{appPath:app.getAppPath(),executable:process.execPath,edition:EDITION.id,currentVersion:VERSION,electronVersion:process.versions.electron,platform:process.platform,arch:process.arch,channel:VERSION.includes('-preview.')?'preview':'stable'},
       fetch:(url,options)=>{dataAccess.require();return net.fetch(url,{...options,signal:AbortSignal.any([options.signal,dataAccess.controller.signal])});},publicDownload:(target,progress)=>{dataAccess.require();return electronPatchDownload(target,progress,dataAccess.controller.signal);},privateDownload:(target,progress,onLogin)=>{dataAccess.require();return downloadPrivateUpdate(target,progress,{parent:control,onLogin,signal:dataAccess.controller.signal});},
       isBusy:()=>!dataAccess.allowed()||!!automation?.busy||!!automation?.entry.medigateWatch||!!credentials?.busy||!!registration?.active||!!collector?.snapshot().running||manualOwners.size>0||remoteWindows.size>0||!state.snapshot().paused&&automation?.store.features().entry&&!!automation?.store.entries().some(job=>resumeSelection?.allows(job.site+':entry')&&job.status==='reserved'&&job.deadline>=Date.now()&&(job.nextAt??job.due)<=Date.now()+120000),
       onChange:()=>{notify();if(!updater?.guarded){catalogQueue?.pump();automation?.tick();}},quit:()=>app.quit()});
      if(updater.waitForHelper){app.quit();return;}
      terms=new PcTerms(join(dataDirectory,'pc-terms-v1.json'));
      pcOptions=new PcOptions(join(dataDirectory,'pc-options-v1.json'));
      catalog=new CatalogStore(join(app.getPath('userData'),'catalog-v1.json'));
      developerTools=createDeveloperTools({directory:dataDirectory,register:registerIPC,notify,edition:EDITION,version:VERSION,build:{sourceCommit:BUILD_INFO.sourceCommit,electronVersion:process.versions.electron,chromiumVersion:process.versions.chrome},copy:text=>clipboard.writeText(text),
        policy:{allowedNavigation,remotePreferences},snapshot:diagnosticSnapshot,usageGuard,save:async(defaultPath,content,valid=()=>true)=>{
          const selected=await dialog.showSaveDialog(control,{title:'개발자 진단 저장',defaultPath,filters:[{name:'진단 파일',extensions:[defaultPath.endsWith('.txt')?'txt':'json']}]});
          if(selected.canceled||!selected.filePath)return {ok:true,cancelled:true};
          const text=typeof content==='string'?content:JSON.stringify(content,null,2)+'\n';
          return {ok:await writeReportFile(selected.filePath,text,valid)};
        }});
      if(developerTools.available!==EDITION.developer)throw Error('edition_mismatch');
      developerTools.event({area:'process',phase:'start',site:''});
      preload=fileURLToPath(new URL('./'+developerTools.preloadName,import.meta.url));
      credentials=new CredentialManager({directory:dataDirectory,applicationId:EDITION.appId,developer:EDITION.developer,onSettingsChange:syncResume,
       protect:{available:()=>process.platform==='win32'&&safeStorage.isEncryptionAvailable(),encrypt:text=>safeStorage.encryptString(text),decrypt:bytes=>safeStorage.decryptString(bytes)},
       siteAvailable:id=>siteWait.allowed(id),automaticAllowed:id=>terms.accepted&&dataAccess.allowed()&&resumeSelection.allows(id+':login')&&siteWait.allowed(id)&&!state.snapshot().paused&&!updater.guarded,isManualOpen:id=>[...manualOwners.values()].includes(id),
       createPage:async(id,signal,{validation,partition}={})=>{
        dataAccess.require();const prefs=validation?{...remotePreferences(id,EDITION.id),partition}:prepareSession(id);
        const traffic=workerTraffic(id,signal);
        let validationTrace=null,validationProfile;
        if(validation){
         validationProfile=session.fromPartition(partition);
         if(id==='docple'){
          validationTrace={startedAt:Date.now(),closedAt:0,phase:'opening',completedResponses:0,
           omittedPageViews:0,first429:null,...(EDITION.developer?{lastResponses:[]}:{})};
          docpleValidationTraffic=validationTrace;
         }
         configureNetwork(validationProfile,id,{omitDocplePageView:id==='docple',validationTrace,signal});
         validationProfile.setPermissionRequestHandler((_c,_p,callback)=>callback(false));
         validationProfile.setPermissionCheckHandler(()=>false);
         validationProfile.on('will-download',event=>event.preventDefault());
        }
        const onDocple429Initiator=validationTrace?developerTools?.observeValidation?.(validationTrace,signal):undefined;
        const page=new AutomationPage(id,signal,{...prefs,disableDialogs:true},{traffic,onDocple429Initiator});
        if(validationTrace)page.setValidationPhase=phase=>{validationTrace.phase=phase;};
        if(validationProfile){
         const close=page.close.bind(page);
         let cleaned=false;
         page.close=()=>{
          if(validationTrace&&!validationTrace.closedAt)validationTrace.closedAt=Date.now();
          close();
          if(cleaned)return;
          cleaned=true;
          validationProfile.clearStorageData().catch(()=>{});
          validationProfile.clearCache().catch(()=>{});
         };
        }
        return page;
       },onChange:()=>{notify();if(!credentials?.busy)queueMicrotask(()=>{catalogQueue?.pump();automation?.tick();});}});
      const nativeCatalog=new NativeCatalogRead({gate:siteWait,sessionOwner:id=>session.fromPartition(prepareSession(id).partition),accountEpoch:id=>credentials.vault.epoch(id),profileEpoch:id=>profileEpochs.get(id)??0});
      collector=new CatalogRunner({online:()=>net.isOnline(),context:id=>credentials.vault.epoch(id)+':'+(profileEpochs.get(id)??0),gate:siteWait,store:catalog,createPage:(profile,signal)=>electronCatalogPage(profile,signal,prepareSession(profile.id),workerTraffic(profile.id,signal)),
        prepareCollection:async(id,signal,options)=>{
         const prepared=await credentials.prepareCatalogSession(id,signal,options);
         if(signal.aborted)return;
         if(id==='ckd')nativeCatalog.admitCkd(prepared);
         const verified=()=>sessionChange(id,{login:'authenticated',authSource:'verified_profile',checkedAt:Date.now(),lastError:''});
         if(prepared?.recoveryHandled&&prepared.status==='authenticated')verified();
         if(prepared?.confirmCatalogSession){
          const confirm=prepared.confirmCatalogSession;
          return {...prepared,confirmCatalogSession:()=>{if(confirm())verified();}};
         }
         return prepared;
        },nativeRead:(...args)=>nativeCatalog.read(...args),
        recoverLogin:async(id,signal,options)=>{
         const result=await credentials.recoverCatalog(id,signal,options);
         if(result.status==='authenticated'&&!signal.aborted)sessionChange(id,{login:'authenticated',authSource:'verified_profile',checkedAt:Date.now(),lastError:''});
         return result;
        },
        onResult:notifyDoctorvilleApplications,onStoredResult:result=>{
         try{automation?.catalogSiteFinished(result);}catch(error){operationError(error);}
        },
        isManualOpen:id=>[...manualOwners.values()].includes(id)||credentials.active?.site===id,onChange:snapshot=>{developerTools.observe(snapshot);notify();if(!snapshot.running)queueMicrotask(()=>catalogQueue?.pump());}});
      catalogQueue=new CatalogQueue({accountContext:id=>credentials.vault.epoch(id),context:id=>credentials.vault.epoch(id)+':'+(profileEpochs.get(id)??0),resultValid:(date,id)=>{const row=catalog.view(date).results[id];return row?.coverage===true&&!row.stale&&row.status==='ok';},start:async(date,ids,options)=>{
       await collector.start(date,ids,options);
       const result=collector.snapshot();
       automation?.catalogFinished(date,ids,result,{siteResultsApplied:true});
       return result;
      },busy:()=>!terms.accepted||!dataAccess.allowed()||updater.guarded||collector.sleeping||collector.snapshot().running||!!automation?.busy||credentials.busy,validDate:validQueryDate,onChange:notify});
      medigateCountPages=new MedigateCountPages(join(dataDirectory,'medigate-counter-pages-v1.json'));
      automation=new AutomationController({permitted:key=>resumeSelection?.allows(key)===true,file:join(dataDirectory,'workflows-v1.json'),dataEnabledAt:()=>dataAccess.enabledAt??0,options:pcOptions,followupAllowed:()=>net.isOnline()&&siteWait.allowed('intermd')&&!credentials.busy&&![...manualOwners.values()].includes('intermd'),ledger:state,executionAllowed:()=>terms.accepted&&dataAccess.allowed()&&!updater.guarded,
       surveyAllowed:()=>net.isOnline()&&Notification.isSupported()&&!credentials.busy&&!registration?.active&&siteWait.allowed('doctorville'),surveyContext,notifySurvey,
       entryContextEpoch:site=>credentials.vault.epoch(site),medigateCounter:{
        allowed:()=>dataAccess.allowed()&&!updater.guarded&&net.isOnline()&&siteWait.allowed('medigate'),
        epoch:()=>credentials.vault.epoch('medigate')+':'+(profileEpochs.get('medigate')??0),page:month=>medigateCountPages.get(month),
       },createPage:(site,signal,options)=>credentials.wrapPage(site,new AutomationPage(site,signal,prepareSession(site),{...options,traffic:workerTraffic(site,signal),externalEntryAllowed:(id,url)=>pcOptions.allowsEntry(id,url)}),options),
       createInspectionPage:(site,signal,options)=>new AutomationPage(site,signal,prepareSession(site),{...options,traffic:workerTraffic(site,signal),externalEntryAllowed:(id,url)=>pcOptions.allowsEntry(id,url)}),onEvent:event=>developerTools.event(event),traceEntry:(job,kind)=>developerTools.traceEntry(job,kind),observeEntry:(...args)=>developerTools.observeEntry(...args),
       isManualOpen:id=>[...manualOwners.values()].includes(id)||credentials.active?.site===id,catalog:date=>catalog.view(date).results,catalogBusy:()=>collector.snapshot().running||credentials.busy,
       queueCatalog:(date,{userInitiated=false}={})=>{
        const sites=catalog.selected().filter(id=>resumeSelection.allows(id+':catalog'));
        if(!sites.length)return false;
        viewDate=date;
        catalogQueue.request(date,sites,{automatic:true,userInitiated});
        return true;
       },
       yieldCatalog:()=>{
        const current=collector.snapshot();if(!current.running)return;
        catalogQueue.request(current.date,collector.remainingSites(),{fullDoctorvilleApplications:collector.fullDoctorvilleApplications,...collector.quickResumeOptions()});
        collector.cancel('entry_priority');
       },
       onChange:()=>{notify();if(!automation?.busy)queueMicrotask(()=>catalogQueue?.pump());},onError:operationError});
      resumeSelection=new ResumeSelection(join(dataDirectory,'resume-selection-v1.json'),state,()=>resumeChoices(automation,catalog,credentials.vault));
      automation.daily.readDocpleAttendance=(date,signal,options)=>{
       if(!dataAccess.allowed()||updater.guarded||!net.isOnline())return {abandoned:true};
       return nativeCatalog.readAttendance(date,signal,{...options,current:()=>options.current()&&dataAccess.allowed()&&!updater.guarded&&net.isOnline()});
      };
      automation.daily.siteWait=siteWait;
      automation.daily.readOpenDocpleAttendance=async date=>{
       if(date!==kstDate())return false;
       for(const [window,id] of manualOwners)if(id==='docple'&&await readOpenDocpleReceipt(window,id))return date===kstDate();
       return false;
      };
      automation.daily.receiptContext=site=>[credentials.vault.epoch(site),profileEpochs.get(site)??0,state.snapshot().epoch,attendanceSelectionEpoch].join('/');
      registration=new RegistrationController({store:new RegistrationStore(join(dataDirectory,'registration-attempts-v1.json')),
       resolve:(source,key)=>{
        if(source==='entry'){const job=automation.entry.entriesForDisplay().find(row=>row.key===key);return canRegisterEntry(job)?job:null;}
        return currentCatalogOffers(catalog.view(viewDate).results.hmp).find(offer=>offer.key===key)?.event??null;
       },createPage:createRegistrationPage,readContext:loginReadContext,
       createInspectionPage:(job,signal)=>{
        const page=new AutomationPage(job.site,signal,prepareSession(job.site),{traffic:workerTraffic(job.site,signal)});return {get url(){return page.url;},get version(){return page.version;},load:url=>page.load(url),ready:()=>page.ready(),call:(target,mode)=>{if(mode!=='inspect')throw Error('policy_rejected');return page.call('pc-registration.js',[target,'inspect']);},close:()=>page.close()};
       },isBusy:()=>automation.busy||credentials.busy||collector.snapshot().running,
       onConfirmed:target=>{
        const owner=registrationWindows.get(registrationKey(target));
        if(owner){if(owner.context.current())owner.confirmed=target;}
        else if(![...manualOwners.values()].includes(target.site))registrationFinished(target);
       },onChange:notify});
    }
    catch(error){
      const notice=faultNotice(runtimeFaults.record('startup',error),{startup:true});dialog.showErrorBox(notice.title,notice.message);
      app.quit();return;
    }
    ipc();
    bindPowerEvents(powerMonitor,{collector,automation,onSuspend:()=>{developerTools.event({area:'process',phase:'suspend',site:''});registration.cancel();catalogQueue.clear({keepRunning:true});credentials.cancel();},onResume:()=>{catalogQueue.pump();developerTools.event({area:'process',phase:'resume',site:''});}});
    tray=new Tray(nativeImage.createFromPath(fileURLToPath(new URL('../ui/tray.png',import.meta.url))));
    tray.setToolTip(EDITION.name);tray.on('double-click',showControl);updateTray();
    if(dataAccess.failed&&!state.snapshot().paused)stopAutomation();
    if(!terms.accepted||openControlOnStart||updater.guarded||dataAccess.failed||state.pauseSaveError)showControl();
  }).catch(()=>app.quit());
}
