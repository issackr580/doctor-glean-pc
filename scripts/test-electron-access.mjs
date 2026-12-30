import {app,BrowserWindow,session,shell,dialog,clipboard} from 'electron';
import {createServer} from 'node:http';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync,renameSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const here=fileURLToPath(new URL('../',import.meta.url));
const root=resolve(process.env.DOCTOR_GLEAN_PC_TEST_ROOT??here);
const load=name=>import(pathToFileURL(join(root,'src',name+'.js')));
const metadata=JSON.parse(readFileSync(join(root,'package.json')));
const baseline=metadata.version==='0.1.0-preview.35';
const temp=mkdtempSync(join(tmpdir(),'pc-access-'));
const {directory}= (await load('edition')).resolveEdition(metadata.doctorGleanEdition);
const data=join(temp,directory);
mkdirSync(join(data,'browser'),{recursive:true});
app.setPath('appData',temp);app.setPath('userData',data);app.setPath('sessionData',join(data,'browser'));
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
const fixture=name=>readFileSync(join(here,'test/fixtures/v168',name),'utf8');
const cases=JSON.parse(fixture('04_ACCEPTANCE.json'));
const date=cases.fixtureDefaults.date;
const report={version:metadata.version,network:{},runtime:{platform:process.platform,electron:process.versions.electron}};
let checks=0;
function equal(value,expected,label){assert.deepEqual(value,expected,label);checks++;}
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
async function until(fn,attempts=100){for(let i=0;i<attempts;i++){const value=await fn();if(value)return value;await sleep(50);}throw Error('fixture timeout');}
const html=body=>new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8'}});
async function attendance(){
 const {AutomationPage}=await load('automation-page'),{DailyRunner}=await load('daily-runner'),{WorkflowStore}=await load('workflow-store'),{LocalState}=await load('local-state'),{kstInstant}=await load('schedule');
 let elapsed=0;const now=()=>kstInstant(date,'10:00')+elapsed;
 for(const site of ['docple','hmp']){
  const partition='fixture-'+site,profile=session.fromPartition(partition),requests=[];
  await profile.protocol.handle('https',request=>{
   requests.push(request.method);
   if(site==='hmp')return html(fixture('hmp-login.html'));
   if(request.url.endsWith('/calendar'))return Response.json({data:{yearMonth:'202611',attendedDates:[date]}});
   return html(fixture('docple-november.html'));
  });
  if(site==='docple')await profile.cookies.set({url:'https://docple-plus.com',name:'accessToken',value:'synthetic'});
  const store=new WorkflowStore(join(temp,site+'-daily'),{now}),key=site==='docple'?'docple:attendance':'hmp:capsule';
  let firstLoad,redirects=0;
  const ledger=new LocalState(join(temp,site+'-ledger'));ledger.setPaused(false);
  const daily=new DailyRunner({store,now,sleep:async()=>{elapsed+=10000;await sleep(100);},ledger,createPage:async(id,signal)=>{
   const page=new AutomationPage(id,signal,{partition,sandbox:true});
   page.current.webContents.on('did-redirect-navigation',()=>redirects++);
   // Pin the renderer clock as well as the host clock for replay on future dates.
   await page.current.loadURL('about:blank');
   await page.current.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:"const RealDate=Date;globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:["+now()+"]));}static now(){return "+now()+";}};"});
   const open=page.load.bind(page);
   page.load=async url=>{await open(site==='hmp'?'https://www.hmp.co.kr/login/loginForm.hm':url);firstLoad=requests.length;};
   return page;
  }});
  await daily.run([key],{readOnly:true});
  const row=store.day(date).daily[key];
  report.network[site]={initialReads:firstLoad,additionalReads:requests.filter(r=>r==='GET').length-firstLoad,writes:requests.filter(r=>r!=='GET').length,redirects,status:row.status,reason:row.reason};
  equal(row.status,site==='hmp'?'login':'complete',site+' '+row.reason);equal(report.network[site].writes,0);equal(redirects,0);
  equal(report.network[site].additionalReads,site==='docple'&&baseline?1:0);
  if(!baseline)equal(row.reason,site==='hmp'?'hmp_login_before_claim':'docple_visible_receipt');
  if(site==='docple'&&!baseline){
   const page=new AutomationPage(site,new AbortController().signal,{partition,sandbox:true});
   await page.load('https://docple-plus.com/offerwall/attendance');
   const body=await page.current.webContents.executeJavaScript('document.body.innerHTML');
   const count=requests.length;equal(await page.hasDocpleReceipt(date),true);
   await page.current.webContents.executeJavaScript("document.querySelectorAll('section div div')[22].textContent='23 출석'");
   equal(await page.hasDocpleReceipt(date),true);
   for(const edit of ["document.querySelector('button').remove()","document.querySelector('button').disabled=false","document.querySelector('h2').innerText='2025년 11월 출석 달력'","document.querySelector('h2').innerText='12월 출석 달력'","document.querySelector('section').remove()","document.querySelectorAll('section div div')[22].innerText='23'","document.body.append('보안 확인')","document.querySelector('button').after(document.querySelector('button').cloneNode(true))","document.querySelectorAll('section div div')[23].innerText='출석'","document.querySelector('button').insertAdjacentHTML('beforebegin','<button>로그인</button>')"]){
    await page.current.webContents.executeJavaScript('document.body.innerHTML='+JSON.stringify(body)+';'+edit);
    equal(await page.hasDocpleReceipt(date),false,edit);
   }
   equal(requests.length,count);page.close();
  }
 }
}
async function popup(){
 const {electronCatalogPage}=await load('electron-catalog-page'),{siteById}=await load('security');
 const {initialSettings}=await import(pathToFileURL(join(root,'vendor/engine/core.js')));
 for(const site of ['doctorville','intermd']){
  const partition='popup-'+site,profile=session.fromPartition(partition);let reads=0;
  const target=siteById(site).loginUrl;
  await profile.protocol.handle('https',()=>{reads++;return html('<main>강의 목록</main><script>window.open('+JSON.stringify(target)+')</script>');});
  const page=electronCatalogPage(initialSettings().profiles[site],new AbortController().signal,{partition,sandbox:true});
  await page.open();let reply;
  for(let i=0;i<6;i++){await sleep(75);reply=await page.read(date,reply?.state);if(reply.done)break;}
  page.close();
  report.network[site]={reads,redirects:0,popupRecoverySignal:reply.status==='login',status:reply.status??'unconfirmed'};
  equal(reads,1);if(!baseline)equal(reply.status,'login',site);
  if(!baseline){
   const {CatalogRunner}=await load('catalog-runner'),{kstInstant}=await load('schedule');
   const callsBefore=reads;let recoveries=0,last;
   const runner=new CatalogRunner({now:()=>kstInstant(date,'09:00'),sleep:()=>sleep(75),
    store:{record:(_site,_date,row)=>{last=row;}},
    createPage:async(p,signal)=>electronCatalogPage(p,signal,{partition,sandbox:true}),
    recoverLogin:async()=>{recoveries++;return true;}});
   await runner.start(date,[site]);
   equal(recoveries,1);equal(reads-callsBefore,2);equal(last.status,'login');
   report.network[site].afterSyntheticRecovery={recoveries,listReads:reads-callsBefore,status:last.status};
  }
 }
}
async function expiredSessionDialogs(){
 const {electronCatalogPage}=await load('electron-catalog-page'),{CatalogRunner}=await load('catalog-runner'),{kstInstant}=await load('schedule');
 const {initialSettings}=await import(pathToFileURL(join(root,'vendor/engine/core.js')));
 const stale='장시간 이용하지 않아 로그인 세션이 만료되었습니다. 다시 로그인해 주세요.';
 const fixtures=[
  ['doctorville','alert','<script>alert('+JSON.stringify(stale)+')</script>'],
  ['intermd','confirm','<script>if(confirm('+JSON.stringify(stale)+'))fetch("/unexpected",{method:"POST"})</script>'],
  ['intermd','modal','<dialog open>로그인이 되어 있지 않습니다.</dialog>'],
 ];
 for(const [site,kind,notice] of fixtures){
  const partition='expired-'+kind,profile=session.fromPartition(partition);let gets=0,posts=0,recovered=0,last;
  const cards=site==='intermd'?'<div class="webinarItem--live"><h3 class="webinarItem__topic">합성 강의</h3><p class="webinarItem__date">'+date+' 13:00 ~ 15:00</p></div>':'<main><h1>라이브세미나</h1><a class="list_detail" href="/seminar/seminarDetail?seminarId=17"><strong class="tit">합성 강의</strong><span>'+date+'</span><div class="time"><span class="start">13:00</span> ~ 15:00</div></a></main>';
  await profile.protocol.handle('https',req=>{if(req.method==='GET')gets++;else posts++;return html('<meta charset="utf-8">'+cards+(recovered?'':notice));});
  const runner=new CatalogRunner({now:()=>kstInstant(date,'09:00'),sleep:()=>sleep(75),
   store:{record:(_id,_day,row)=>{last=row;}},
   createPage:async(p,signal)=>electronCatalogPage(p,signal,{partition,sandbox:true}),
   recoverLogin:async()=>{recovered++;return true;}});
  await runner.start(date,[site]);equal(recovered,1,kind);equal(gets,2,kind);equal(posts,0,kind);equal(last.events.length,1,kind);
  report.network[site][kind]={recovered,listReads:gets,posts,events:last.events.length};
 }
 const site='doctorville',partition='expired-barrier',profile=session.fromPartition(partition);
 await profile.protocol.handle('https',()=>html('<script>alert("추가 인증이 필요합니다. 다시 로그인하세요.")</script><div role="dialog">로그인이 필요합니다.</div>'));
 const page=electronCatalogPage(initialSettings().profiles[site],new AbortController().signal,{partition,sandbox:true});
 try{await page.open();const reply=await until(async()=>{const row=await page.read(date,null);return row.done&&row;});equal(reply.status,'blocked');}finally{page.close();}
}

async function sharedWait(){
 const {SiteWait,workerWait}=await load('site-wait'),resources=await load('hidden-resources');
 const file=join(temp,'wait');let now=Date.now(),gate=new SiteWait(file,{now:()=>now});
 let status=429,count=0;
 const server=createServer((req,res)=>{
  if(req.url==='/limit'){res.writeHead(status,{'Retry-After':'120'});res.end('wait');return;}
  if(req.url.startsWith('/list'))count++;
  res.end('fixture');
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const url='http://127.0.0.1:'+server.address().port+'/list';
 const wins=[1,2].map(i=>new BrowserWindow({show:false,webPreferences:{partition:'wait-window-'+i,sandbox:true}}));
 try{
  if(!baseline)for(const w of wins)resources.guardSession(w.webContents.session,{allowed:()=>gate.allowed('docple')});
  for(status of [429,503]){
   const trigger=new BrowserWindow({show:false,webPreferences:{partition:'trigger-'+status,sandbox:true}});
   const worker=workerWait(gate,'docple',new AbortController().signal,()=>0);
   resources.hiddenResources(trigger.webContents,{allowed:worker.allowed,response:details=>{
    // Only loopback is reachable. Translate the fixture origin at the provider boundary.
    if(details.url.endsWith('/limit'))worker.response({...details,url:'https://docple-plus.com/offerwall/attendance'});
   }});
   await trigger.loadURL(new URL('/limit',url).href).catch(()=>{});trigger.destroy();
   equal(gate.status('docple')?.until,now+120000);
   now+=20000;gate=new SiteWait(file,{now:()=>now});
   const before=count;await Promise.all(wins.map(w=>w.loadURL(url).catch(()=>{})));
   equal(count-before,baseline?2:0);
   now+=100000;const atExpiry=count;
   await wins[0].loadURL(url+'?new');
   report.network['wait'+status]={otherWindowReads:atExpiry-before,afterNewRequest:count-atExpiry,redirects:0};
   equal(count-atExpiry,1);
  }
 }finally{wins.forEach(w=>w.destroy());server.closeAllConnections();await new Promise(ok=>server.close(ok));}
}
async function mainIpc(){
 writeFileSync(join(data,'data-access-v1.json'),JSON.stringify({mode:'off'}));
 if(!baseline){
  const {CatalogStore}=await load('catalog-store'),{WorkflowStore}=await load('workflow-store'),{kstDate}=await load('schedule');
  const tasks=new WorkflowStore(join(data,'workflows-v1.json')),catalog=new CatalogStore(join(data,'catalog-v1.json'));
  const now=Date.now(),today=kstDate(now),tomorrow=kstDate(now+86400000);
  for(const key of ['keymedi:attendance','hmp:capsule'])tasks.record(today,key,{status:'complete',reason:'confirmed'},now-1000);
  // The most recent login challenge counts only for the day it was read.
  catalog.record('hmp',today,{status:'login',events:[]},now);
  catalog.record('keymedi',tomorrow,{status:'login',events:[]},now);
 }
 const {remotePreferences}=await load('security'),pref=remotePreferences('doctorville',metadata.doctorGleanEdition);
 let requests=0,external=0;
 const profile=session.fromPartition(pref.partition);
 await profile.protocol.handle('https',()=>{requests++;return html('<main>합성 목록</main>');});
 const docpleRequests=[];
 const monitoringApi='/monitoring?o=123&p=456';
 const monitoringQuota='60:error:organization:quota_exceeded';
 const loginApi='/api/season2/auth/login',sessionApi='/api/season2/auth/token/refresh',pageViewApi='/api/log/pageLogInsert';
 const docpleProfile=session.fromPartition(remotePreferences('docple',metadata.doctorGleanEdition).partition);
 const docpleWebRequests=docpleProfile.webRequest,installHeaders=docpleWebRequests.onHeadersReceived;
 let docpleHeaders;
 docpleWebRequests.onHeadersReceived=function(listener){docpleHeaders=listener;return installHeaders.call(this,listener);};
 await docpleProfile.protocol.handle('https',request=>{
  const {pathname}=new URL(request.url);
  docpleRequests.push(request.method+' '+pathname);
  if(pathname===pageViewApi||pathname==='/monitoring')return new Response('wait',{status:429,headers:{'Retry-After':'2'}});
  if(pathname===sessionApi)return new Response(null,{status:204});
  if(pathname===loginApi)return new Response('wait',{status:429,headers:{'Retry-After':'2'}});
  if(pathname==='/auth/login')return html('<form><input type="password"></form><div role="alert">로그인에 실패했습니다</div>');
  return html('<main>합성 강의 목록</main><a href="/logout">로그아웃</a>');
 });
 shell.openExternal=async()=>{external++;};
 const {SiteWait}=await load('site-wait');
 const gate=new SiteWait(join(data,'site-wait-v1.json'));
 gate.observe('doctorville',{url:'https://www.doctorville.co.kr/seminar/main',status:429,document:true,retryAfter:'120'});
 // The persisted wait must cover control startup and the preceding offline cases.
 gate.observe('docple',{url:'https://docple-plus.com/auth/login',status:429,document:true,retryAfter:'10'});
 await load('main');
 const control=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/ui/index.html')));
 const call=expr=>control.webContents.executeJavaScript('window.doctorGlean.'+expr);
 await until(()=>control.webContents.executeJavaScript('!!window.doctorGlean?.state'));
 const start=await call('state()');equal(start.paused,true);
 // Check both guards in order. Consent must not lift the separate network ban.
 if(!baseline){
  equal(start.terms.accepted,false);
  equal((await call("openSite('doctorville')")).reason,'terms_required');
  equal((await call("quickRun()")).reason,'terms_required');
  equal((await call("checkUpdate()")).reason,'terms_required');
  equal((await call('acceptTerms('+JSON.stringify(start.terms.revision)+')')).ok,true);
  equal((await call('state()')).dataAccess.mode,'off');
  const future=(await call('setDate('+JSON.stringify((await load('schedule')).kstDate(Date.now()+86400000))+')')).state;
  equal(future.results.keymedi.status,'login');
  equal(future.results.hmp,undefined);
  equal(future.sites.find(site=>site.id==='keymedi').session.authSource,'daily_receipt');
  equal(future.sites.find(site=>site.id==='hmp').session.authSource==='daily_receipt',false);
  const current=(await call('setDate('+JSON.stringify(start.today)+')')).state;
  equal(current.results.hmp.status,'login');
  equal(current.results.keymedi,undefined);
  equal(current.sites.find(site=>site.id==='keymedi').session.authSource,'daily_receipt');
  equal(requests,0);
 }
 const open=await call("openSite('doctorville')");
 if(baseline)await until(()=>requests>0);
 report.network.offAtStartup={siteReads:requests,redirects:0,open:open.ok};
 equal(requests,baseline?1:0);
 if(!baseline){
  for(const mode of ['off','wifi']){
   if(mode==='wifi')await call("setDataMode('wifi')");
   for(const action of ["openLogin('doctorville')","collectSite('doctorville',"+JSON.stringify(start.today)+")","recoverCredential('intermd')","checkDaily(true)","quickRun()","preflightUpcoming()","checkUpdate()","installUpdate()","openUpdatePage()"])equal((await call(action)).reason,'data_blocked',action);
   equal((await call('state()')).dataAccess.mode,mode);
   equal(external,0);equal(requests,0);
  }
  equal((await call("setDataMode('always')")).ok,true);equal((await call('state()')).paused,true);
  equal((await call('state()')).sites.find(s=>s.id==='doctorville').serverWait?.status,429);
  const after429=requests;
  equal((await call("openLogin('doctorville')")).reason,'site_wait');
  await call("collectSite('doctorville',"+JSON.stringify(start.today)+")");await sleep(300);
  equal(requests,after429);report.network.persisted429={additionalReads:requests-after429,status:429};
  const evaluate=code=>control.webContents.executeJavaScript(code);
  await until(()=>evaluate('document.querySelectorAll("#sites .site-name").length===10'));
  const openDocpleAccount=()=>evaluate(`(()=>{document.getElementById('tab-sites').click();
   const row=[...document.querySelectorAll('#sites .site')].find(el=>el.querySelector('.site-name').textContent.includes('닥플 플러스'));
   [...row.querySelectorAll('button')].find(button=>button.textContent==='계정 저장·복구').click();})()`);
  await openDocpleAccount();
  // Check before clicking: a successful click can also disable a busy form.
  equal(await evaluate(`(()=>{const button=document.getElementById('credential-manual-login');
   const initial=[button.hidden,button.disabled];button.click();return initial;})()`),[false,true]);
  equal(docpleRequests.length,0);
  await until(()=>evaluate(`document.getElementById('credential-dialog').open&&!document.getElementById('credential-manual-login').disabled`),300);
  equal(docpleRequests.length,0);
  await evaluate("document.getElementById('credential-manual-login').click()");
  await until(()=>docpleRequests.length>0);
  const manual=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='https://docple-plus.com/auth/login'));
  try{
   await until(()=>evaluate("!document.getElementById('credential-dialog').open"));
   await until(()=>manual.webContents.executeJavaScript("document.readyState==='complete' && !!document.querySelector('input[type=password]')"));
   equal(docpleRequests,['GET /auth/login']);
   await openDocpleAccount();
   equal(await evaluate("document.getElementById('credential-manual-login').hidden"),false);
   await evaluate("document.getElementById('credential-manual-login').click()");
   await until(()=>evaluate("!document.getElementById('credential-dialog').open"));
   equal(BrowserWindow.getAllWindows().filter(w=>w.webContents.session===docpleProfile).map(w=>w.id),[manual.id]);
   equal(docpleRequests,['GET /auth/login']);
   equal((await call("selectSites(['docple'])")).ok,true);
   equal(await call("finishLogin('docple')"),{ok:false,reason:'login_required'});
   equal(manual.isDestroyed(),false);
   equal((await call('state()')).pendingQueries,[]);
   equal(docpleRequests,['GET /auth/login']);
   equal((await call('checkUpdate()')).status,'unsupported');
   const savedReport=JSON.parse((await call('previewReport()')).text);
   equal(savedReport.update,{status:'unsupported'});
   equal(savedReport.serverWait.find(row=>row.site==='docple').active,false);
   equal(savedReport.serverWait.find(row=>row.site==='docple').source,'login_document');
   // Custom protocol responses omit Chromium's header callback. Deliver the
   // fixture response through the callback installed on the app's actual session.
   for(const [path,statusCode] of [[monitoringApi,429],[pageViewApi,429],[sessionApi,204],[loginApi,429]]){
    await manual.webContents.executeJavaScript(`fetch(${JSON.stringify(path)},{method:'POST'}).then(()=>{}).catch(()=>{})`);
    docpleHeaders({url:'https://docple-plus.com'+path,method:'POST',resourceType:'xhr',statusCode,
     responseHeaders:statusCode===429?{'Retry-After':['2']}:undefined,webContentsId:manual.webContents.id},()=>{});
    if(path===monitoringApi){
     // A bare Retry-After from the same route is still a site-wide restriction.
     const snapshot=JSON.parse((await call('previewReport()')).text);
     const hold=snapshot.serverWait.find(row=>row.site==='docple');
     equal([hold.status,hold.active],[429,true]);
     equal(snapshot.docpleMonitoringWait??null,null);
     equal(await call("finishLogin('docple')"),{ok:false,reason:'site_wait'});
     await until(()=>Date.now()>=hold.until);
    }
    if(path===pageViewApi){
     const event=JSON.parse((await call('previewReport()')).text).serverWait.find(row=>row.site==='docple');
     equal([event.operation,event.context,event.status],['page_view','manual_browser',429]);
     equal(await call("finishLogin('docple')"),{ok:false,reason:'site_wait'});
     await until(()=>Date.now()>=event.until);
    }
   }
   equal(await call("finishLogin('docple')"),{ok:false,reason:'site_wait'});
   equal(manual.isDestroyed(),false);
   equal(docpleRequests,['GET /auth/login','POST /monitoring','POST '+pageViewApi,'POST '+sessionApi,'POST '+loginApi]);
   const loginReport=JSON.parse((await call('previewReport()')).text),waitReport=loginReport.serverWait.find(row=>row.site==='docple');
   equal([waitReport.context,waitReport.method,waitReport.source,waitReport.operation,waitReport.active],['manual_browser','POST','site_api','login',true]);
   equal(loginReport.docpleManualAuthResponses.map(({operation,status})=>[operation,status]),[['session_refresh',204],['login',429]]);
   equal(JSON.stringify(loginReport.docpleManualAuthResponses).includes('/api/'),false);
   await until(()=>Date.now()>=waitReport.until);
   await manual.loadURL('https://docple-plus.com/');
   equal(await call("finishLogin('docple')"),{ok:true,queryStarted:true});
   equal(manual.isDestroyed(),true);
   await until(()=>docpleRequests.includes('GET /webinar'));
   equal(docpleRequests,['GET /auth/login','POST /monitoring','POST '+pageViewApi,'POST '+sessionApi,'POST '+loginApi,'GET /','GET /webinar']);
  }finally{docpleWebRequests.onHeadersReceived=installHeaders;if(!manual.isDestroyed())manual.destroy();}
  const {CredentialManager}=await load('credential-manager'),proto=CredentialManager.prototype,{save,recover}=proto;
  let admittedRefresh,admittedLogin,validationRequests;
  proto.save=async function(id){
   let receiveHeaders;
   app.prependOnceListener('session-created',fresh=>{
    const web=fresh.webRequest,original=web.onHeadersReceived;
    web.onHeadersReceived=function(listener){
     receiveHeaders=listener;
     web.onHeadersReceived=original;
     return original.call(web,listener);
    };
   });
   const page=await this.createPage(id,new AbortController().signal,{validation:true,partition:'synthetic-docple-validation'});
   const requests=[];
   const validation=page.root.webContents.session;
   await validation.protocol.handle('https',request=>{
    const url=new URL(request.url);requests.push(request.method+' '+url.pathname);
    if(url.pathname==='/monitoring')return new Response('quota',{status:429,headers:{'Retry-After':'60','X-Sentry-Rate-Limits':monitoringQuota}});
    if(url.pathname===pageViewApi)return new Response('wait',{status:429,headers:{'Retry-After':'2'}});
    if(url.pathname===loginApi||url.pathname===sessionApi)return new Response(null,{status:204});
    return html('<form><input type="password"></form>');
   });
   try{
    await page.load('https://docple-plus.com/auth/login');
    const read=path=>page.root.webContents.executeJavaScript(`fetch(${JSON.stringify(path)},{method:'POST'}).then(r=>r.status).catch(()=>0)`);
    equal(await read(pageViewApi),0);
    equal(await read(monitoringApi),429);
    receiveHeaders({url:'https://docple-plus.com'+monitoringApi,method:'POST',resourceType:'xhr',statusCode:429,
     responseHeaders:{'retry-after':['60'],'x-sentry-rate-limits':[monitoringQuota]},webContentsId:page.root.webContents.id},()=>{});
    equal(await read(monitoringApi),0);
    admittedRefresh=await read(sessionApi);
    admittedLogin=await read(loginApi);
    validationRequests=requests.slice();
    if(!admittedLogin)return {status:'site_wait'};
    await page.load('https://docple-plus.com/offerwall/attendance');
    equal(await read(pageViewApi),429);
    return {status:'cancelled'};
   }finally{page.close();await validation.protocol.unhandle('https');}
  };
  let saveResult;
  try{saveResult=await call("saveCredential('docple','synthetic','synthetic',false)");}
  finally{proto.save=save;}
  equal([admittedRefresh,admittedLogin],[204,204],'refresh/login after a scoped monitoring quota');
  equal(validationRequests,['GET /auth/login','POST /monitoring','POST '+sessionApi,'POST '+loginApi]);
  equal(saveResult.status,'cancelled');
  const validationReport=JSON.parse((await call('previewReport()')).text);
  equal(validationReport.docpleValidationPageViewsOmitted,1);
  const first=validationReport.docpleValidationTraffic.first429;
  equal([first.scope,first.operation,first.status],['monitoring','monitoring',429]);
  equal(validationReport.docpleMonitoringWait.active,true);
  equal((await call('state()')).docpleValidationLimit,null);
  equal(validationReport.serverWait.some(row=>row.site==='docple'&&row.active),false);
  equal(/o=123|p=456|quota_exceeded/.test(JSON.stringify(validationReport)),false);
  // The persistent manual partition shares the telemetry deadline with
  // credential validation even when this window opens after the response.
  equal((await call("openLogin('docple')")).ok,true);
  const later=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='https://docple-plus.com/auth/login'));
  try{
   await until(()=>later.webContents.executeJavaScript("document.readyState==='complete'"));
   const before=docpleRequests.length;
   equal(await later.webContents.executeJavaScript(`fetch(${JSON.stringify(monitoringApi)},{method:'POST'}).then(r=>r.status).catch(()=>0)`),0);
   equal(docpleRequests.length,before);
  }finally{later.close();}
  await until(()=>later.isDestroyed());
  let recoveries=0;
  // Substitute the successful save result because Linux does not have DPAPI.
  // The trusted app IPC still owns the post-save decision.
  proto.save=async()=>({status:'saved',attempted:true,submitted:true});
  proto.recover=async()=>{recoveries++;return {status:'not_saved'};};
  const vault=(await load('credential-vault')).CredentialVault.prototype,enabled=vault.enabled,prompt=dialog.showMessageBox;
  vault.enabled=site=>['docple','doctorville','intermd'].includes(site);
  dialog.showMessageBox=async()=>({response:1});
  try{
   equal((await call("setPaused(false,['docple:login','doctorville:login'],"+(await call('state()')).resume.epoch+")")).ok,true);
   await call("saveCredential('intermd','synthetic','synthetic',true)");
   equal(recoveries,0);
   equal((await call("saveCredential('docple','synthetic','synthetic',true)")).profileStatus,'deferred');
   equal(recoveries,0);
   equal((await call("saveCredential('doctorville','synthetic','synthetic',true)")).profileStatus,'not_saved');
   equal(recoveries,1);
  }finally{vault.enabled=enabled;dialog.showMessageBox=prompt;proto.save=save;proto.recover=recover;await call('setPaused(true)');}
  equal((await evaluate("window.doctorGleanDeveloper.setEnabled(true)")).ok,true);
  await validationLimitReport(call);
  await revokedDiagnosticReports(call,evaluate,'usage');
  await revokedDiagnosticReports(call,evaluate);
  await rejectedCredential(call,remotePreferences);
  await credentialCancellation(call);
  await credentialConsent(call,evaluate);
  await pendingResumeChoices(call,evaluate);
  await failedDataRestriction(call,evaluate,remotePreferences);
  await failedSurveyOptout(call,evaluate);
  await usageRecovery(call,evaluate);
  await reportPreviewCases(call,evaluate);
  await diagnosticRecovery(evaluate);
 }
}

async function revokedDiagnosticReports(call,evaluate,scope='diagnostics'){
 const show=dialog.showSaveDialog,write=clipboard.writeText,files=[join(temp,scope+'.txt'),join(temp,scope+'.json')];
 const dev=action=>evaluate('window.doctorGleanDeveloper.'+action);
 const opened=Promise.withResolvers(),choice=Promise.withResolvers();
 let dialogs=0,copies=0;
 try{
  if(scope==='usage'){
   equal((await call('usage("start")')).ok,true);
   (await load('resource-use')).resourceCount('apiBodyBytes',123);
  }
  const preview=await call('previewReport()'),token=JSON.stringify(preview.token);
  const traffic=JSON.parse(preview.text).docpleValidationTraffic;
  equal(traffic.initiatorCandidates.length>0,true);
  clipboard.writeText=()=>{copies++;};
  dialog.showSaveDialog=async()=>{
   const filePath=files[dialogs++];
   if(dialogs===2)opened.resolve();
   await choice.promise;
   return {canceled:false,filePath};
  };
  const saving=call('exportReport('+token+')'),exporting=dev('export()');
  await opened.promise;
  if(scope==='usage'){
   equal(JSON.parse(preview.text).resourceUse.apiBodyBytes,123);
   equal((await call('usage("delete")')).ok,true);
  }else{
   equal((await dev('clear()')).ok,true);
   equal((await dev('setEnabled(true)')).ok,true);
  }
  choice.resolve();
  equal((await saving).reason,'preview_expired');
  equal((await exporting).ok,false);
  equal((await call('copyReport('+token+')')).reason,'preview_expired');
  equal(copies,0);
  equal(files.some(file=>existsSync(file)),false);
  const snapshot=JSON.parse((await call('previewReport()')).text),fresh=snapshot.docpleValidationTraffic;
  if(scope==='usage'){
   equal(snapshot.resourceUse.apiBodyBytes,0);
   equal(fresh.initiatorCandidates,traffic.initiatorCandidates);
  }else{
   equal(fresh.initiatorCandidates,undefined);
   equal(fresh.firstConfirmedInitiator,undefined);
  }
  equal(fresh.firstSite429,traffic.firstSite429);
  equal(fresh.lastResponses,traffic.lastResponses);
 }finally{choice.resolve();dialog.showSaveDialog=show;clipboard.writeText=write;}
}

async function usageRecovery(call,evaluate){
 const {UsageMeter,resourceCount,flushUsage}=await load('resource-use');
 const file=join(data,'usage-v1.json');
 const click=id=>evaluate(`document.getElementById('usage-${id}').click();void 0`);
 const label=(id,word)=>until(()=>evaluate(`document.getElementById('usage-${id}').textContent.includes('${word}')`));
 for(const action of ['stop','delete']){
  const button=action==='stop'?'toggle':'delete';
  await click('toggle');await label('status','KST');
  resourceCount('apiBodyBytes',4751);flushUsage();
  equal((await call('state()')).usage.apiBodyBytes,4751);
  renameSync(file,file+'.old');mkdirSync(file);
  try{
   await click(button);await label(button,'다시');
   equal((await call('state()')).usage.storageError,action);
   equal(await evaluate('document.getElementById("usage-toggle").disabled'),action==='delete');
   equal((await call('usage("start")')).ok,false);
  }finally{rmdirSync(file);renameSync(file+'.old',file);}
  const restored=new UsageMeter(file).view();
  equal(restored.enabled,false);
  equal(restored.storageError,action);
  await click(button);await label('status','기록 꺼짐');
  const current=new UsageMeter(file).view();
  equal(current.storageError,'');equal(current.enabled,false);
  equal(current.apiBodyBytes,action==='delete'?0:4751);
 }
}

async function diagnosticRecovery(evaluate){
 const file=join(data,'developer-diagnostics-v1.json');
 const button=label=>`[...document.querySelectorAll('#panel-settings button')].find(b=>b.textContent===${JSON.stringify(label)})`;
 const click=label=>evaluate(button(label)+'.click();void 0');
 const ready=label=>until(()=>evaluate(button(label)+'?.disabled===false'));
 const status=()=>evaluate('window.doctorGleanDeveloper.status()');
 await evaluate('document.getElementById("tab-settings").click();void 0');
 await click('회차 목록 새로고침');
 for(const [action,label,retry] of [['disable','진단 끄기','진단 끄기 다시 저장'],['clear','진단 삭제','진단 삭제 다시 시도']]){
  await ready('진단 끄기');
  equal((await status()).enabled,true);
  renameSync(file,file+'.old');mkdirSync(file);
  try{
   await click(label);await ready(retry);
   equal((await status()).storageError,action);
   equal((await status()).enabled,false);
   equal(await evaluate('!!'+button('7일 진단 켜기')),false);
  }finally{rmdirSync(file);renameSync(file+'.old',file);}
  equal(JSON.parse(readFileSync(file)).until>0,true);
  await click(retry);await ready('7일 진단 켜기');
  equal((await status()).unavailable,false);
  equal((await status()).enabled,false);
  equal(JSON.parse(readFileSync(file)).events,[]);
  if(action==='disable')await click('7일 진단 켜기');
 }
}

async function reportPreviewCases(call,evaluate){
 const originalSave=dialog.showSaveDialog,originalCopy=clipboard.writeText;
 const file=join(temp,'preview-synthetic.txt');
 const click=id=>evaluate('document.getElementById("report'+id+'").click();void 0');
 const opened=()=>evaluate('document.getElementById("report-dialog").open');
 const visible=word=>until(()=>evaluate('document.getElementById("report-status").textContent.includes('+JSON.stringify(word)+')'));
 const preview=()=>evaluate('document.getElementById("report-preview").value');
 try{
  const first=await call('previewReport()');
  const choice=Promise.withResolvers(),started=Promise.withResolvers();
  dialog.showSaveDialog=()=>{started.resolve();return choice.promise;};
  const saving=call('exportReport('+JSON.stringify(first.token)+')');
  await started.promise;
  await click('');await until(opened);
  choice.resolve({canceled:false,filePath:file});
  equal((await saving).reason,'preview_expired');
  equal(existsSync(file),false);
  const shown=await preview();
  equal(shown.length>0,true);
  clipboard.writeText=async()=>{throw Error('synthetic clipboard refusal');};
  await click('-copy');await visible('복사하지 못했어요');
  let copied;
  clipboard.writeText=async text=>{copied=text;};
  await click('-copy');await visible('복사했어요');
  equal(copied===shown,true);
  dialog.showSaveDialog=async()=>({canceled:true});
  await click('-save');await visible('취소');
  dialog.showSaveDialog=async()=>({canceled:false,filePath:temp});
  await click('-save');await visible('저장하지 못했어요');
  equal(await opened(),true);
  dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
  await click('-save');await until(async()=>!await opened());
  equal(readFileSync(file,'utf8')===shown,true);
  equal(await preview(),'');
  await click('');await until(opened);
  await evaluate('document.getElementById("report-dialog").requestClose();void 0');
  equal(await opened(),false);
  equal(await preview(),'');
 }finally{dialog.showSaveDialog=originalSave;clipboard.writeText=originalCopy;}
}

async function rejectedCredential(call,remotePreferences){
 const profile=session.fromPartition(remotePreferences('intermd',metadata.doctorGleanEdition).partition);
 const release=Promise.withResolvers(),requests=[];
 await profile.protocol.handle('https',async request=>{
  requests.push(request.method);await release.promise;
  return html('<main>합성 강의 목록</main>');
 });
 try{
  equal((await call("collectSite('intermd',"+JSON.stringify((await call('state()')).date)+")")).ok,true);
  await until(()=>requests.length);
  equal((await call("recoverCredential('intermd')")).status,'not_saved');
  equal((await call('state()')).collection.running,true,'a missing account cannot cancel the active catalog');
  equal((await call("saveCredential('intermd','','',false)")).ok,false);
  equal((await call('state()')).collection.running,true);
  equal(requests,['GET']);
 }finally{
  await call('cancelCollection()');release.resolve();await profile.protocol.unhandle('https');
 }
}

async function credentialCancellation(call){
 const vault=(await load('credential-vault')).CredentialVault.prototype;
 const runner=(await load('credential-runner')).CredentialRunner.prototype;
 const available=vault.available,run=runner.run;
 const release=Promise.withResolvers();
 const old='be6ba259-0dc3-446b-9c89-10830240ee99',current='a12e0f4b-884e-4aae-afd2-fde4a015469e';
 let signal;
 vault.available=()=>true;
 runner.run=async(_site,_page,options)=>{
  signal=options.signal;
  await release.promise;
  return {status:signal.aborted?'cancelled':'unknown'};
 };
 const saving=call("saveCredential('intermd','synthetic','synthetic',false,'"+current+"')");
 try{
  await until(()=>signal);
  await call("cancelCredential('intermd','"+old+"')");
  equal(signal.aborted,false,'a previous dialog cannot stop the current request');
  await call("cancelCredential('intermd')");
  equal(signal.aborted,false);
  equal(JSON.stringify(await call('state()')).includes(current),false);
  equal((await call("cancelCredential('intermd','"+current+"')")).ok,true);
  equal(signal.aborted,true);
 }finally{
  release.resolve();await saving;
  vault.available=available;runner.run=run;
 }
 equal((await saving).status,'cancelled');
}

async function credentialConsent(call,evaluate){
 const vault=(await load('credential-vault')).CredentialVault.prototype;
 const manager=(await load('credential-manager')).CredentialManager.prototype;
 const available=vault.available,save=manager.save,choices=[],release=Promise.withResolvers();
 // Exercise the actual dialog and IPC, with no DPAPI operation or login.
 vault.available=()=>true;
 manager.save=async(site,_id,_password,automatic)=>{
  choices.push([site,automatic]);
  if(choices.length===1)await release.promise;
  return {status:'saved'};
 };
 const ready=()=>evaluate('document.getElementById("credential-dialog").open&&!document.getElementById("credential-save").disabled');
 try{
  await call('setPaused(true)');
  await evaluate(`document.getElementById('tab-sites').click();
   [...document.querySelector('#sites input[data-site="hmp"]').closest('.site').querySelectorAll('button')]
    .find(b=>b.textContent==='계정 저장·복구').click();void 0`);
  await until(ready);
  await evaluate(`document.getElementById('credential-id').value='synthetic-first';
   document.getElementById('credential-password').value='synthetic';
   document.getElementById('credential-new-automatic').click();
   document.getElementById('credential-form').requestSubmit()`);
  await until(()=>choices.length===1);
  equal(await evaluate('document.getElementById("credential-new-automatic").checked'),false);
  await evaluate(`document.getElementById('credential-id').value='synthetic-next';
   document.getElementById('credential-password').value='synthetic';void 0`);
  release.resolve();await until(ready);
  equal(await evaluate('document.getElementById("credential-id").value==="synthetic-next"'),true);
  await evaluate('document.getElementById("credential-form").requestSubmit()');
  await until(()=>choices.length===2);await until(ready);
  equal(choices,[['hmp',true],['hmp',false]]);
 }finally{
  release.resolve();vault.available=available;manager.save=save;
  await evaluate('document.getElementById("credential-close").click();void 0');
  await call('setPaused(true)');
 }
}

async function pendingResumeChoices(call,evaluate){
 const before=await call('state()');
 equal(before.paused,true);
 const selected=()=>evaluate(`[...document.querySelectorAll('#resume-choices input:checked')].map(input=>input.value)`);
 const has=key=>evaluate(`!!document.querySelector('#resume-choices input[value="${key}"]')`);
 try{
  await call('selectDaily(["hmp:capsule","docple:attendance"])');
  await call('setFeature("dailyClaim",true)');
  await until(()=>evaluate(`document.querySelector('#standard-features input').checked&&document.querySelectorAll('#daily-selection input:checked').length===2`));
  await evaluate(`document.getElementById('tab-automation').click();
   document.getElementById('resume').click();
   for(const key of ['hmp:capsule','docple:attendance'])document.querySelector('#resume-choices input[value="'+key+'"]').click();void 0`);
  equal((await selected()).length,2);
  // A prior daily edit can reach the control after the dialog was opened.
  await call('selectDaily(["docple:attendance","doctorville:attendance"])');
  await until(()=>has('doctorville:attendance'));
  equal(await has('hmp:capsule'),false);
  equal(await selected(),['docple:attendance']);
  await call('selectDaily(["docple:attendance","hmp:capsule"])');
  await until(()=>has('hmp:capsule'));
  equal(await selected(),['docple:attendance']);
  equal(await evaluate('document.getElementById("resume-dialog").open'),true);
  const after=await call('state()');
  equal(after.resume.epoch,before.resume.epoch);equal(after.paused,true);equal(after.resume.active,[]);
 }finally{
  await evaluate('document.getElementById("resume-cancel").click();void 0');
  await call('setFeature("dailyClaim",'+JSON.stringify(before.automation.features.dailyClaim)+')');
  await call('selectDaily('+JSON.stringify(before.options.dailyKeys)+')');
 }
}

async function failedDataRestriction(call,evaluate,remotePreferences){
 const file=join(data,'data-access-v1.json'),pending=file+'.pending';
 const profile=session.fromPartition(remotePreferences('hmp',metadata.doctorGleanEdition).partition);
 let reads=0;
 await profile.protocol.handle('https',()=>{reads++;return html('<input id="draft" value="synthetic">');});
 equal((await call("selectSites(['hmp'])")).ok,true);
 const epoch=(await call('state()')).resume.epoch;
 equal((await call("setPaused(false,['hmp:catalog'],"+epoch+")")).ok,true);
 let menu;
 const setMenu=BrowserWindow.prototype.setMenu;
 BrowserWindow.prototype.setMenu=function(value){
  if(this.webContents.session===profile)menu=value;
  return setMenu.call(this,value);
 };
 try{equal((await call("openSite('hmp')")).ok,true);}
 finally{BrowserWindow.prototype.setMenu=setMenu;}
 const manual=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.session===profile));
 await until(()=>manual.webContents.executeJavaScript('!!document.getElementById("draft")'));
 equal(await evaluate(`(()=>{
  const select=document.getElementById('data-mode');
  const notice=document.getElementById(select.getAttribute('aria-describedby')).textContent;
  return select.value==='always'&&['Wi-Fi','모두 끄기','통신을 차단','사이트 창','다시 시작','먼저 저장'].every(word=>notice.includes(word));
 })()`),true,'both restrictions explain the restart and unsaved work before a selection');
 const original=reads;
 const flush=profile.cookies.flushStore,started=Promise.withResolvers(),release=Promise.withResolvers();
 profile.cookies.flushStore=()=>{started.resolve();return release.promise;};
 const finishing=call("finishLogin('hmp')");
 await started.promise;
 // Reject both atomic replacements. Preserve the exact pre-failure setting
 // to check what a fresh process would load before and after a local retry.
 renameSync(file,file+'.old');mkdirSync(file);mkdirSync(pending);
 let reply;
 try{reply=await call("setDataMode('off')");}
 finally{
  rmdirSync(file);rmdirSync(pending);renameSync(file+'.old',file);
  profile.cookies.flushStore=flush;release.resolve();
 }
 equal((await finishing).reason,'data_blocked','a delayed login finish must retain the offline form');
 const {DataAccess}=await load('data-access');
 const current=await call('state()');
 equal(current.dataAccess.allowed,false);
 equal(new DataAccess(file).allowed(),true);
 equal(reply.reason,'data_storage_error');
 equal(current.paused,true);
 equal(current.resume.active,[]);
 equal(JSON.parse(readFileSync(join(data,'state-v1.json'))).paused,true);
 equal((await call("setPaused(false,['hmp:catalog'],"+current.resume.epoch+")")).reason,'data_storage_error');
 equal((await call("openSite('hmp')")).reason,'data_blocked');
 menu.getMenuItemById('finish-login').click();
 await until(()=>manual.isDestroyed()||manual.getTitle().includes('데이터'));
 equal(manual.isDestroyed(),false);
 let loads=0;
 const loadURL=manual.loadURL;
 manual.loadURL=function(...args){loads++;return loadURL.apply(this,args);};
 try{
  menu.getMenuItemById('open-login').click();
  menu.items.find(item=>item.label==='다시 열기').click();
  equal(loads,0);
 }finally{manual.loadURL=loadURL;}
 equal(await manual.webContents.executeJavaScript('document.getElementById("draft").value==="synthetic"'),true);
 equal(await manual.webContents.executeJavaScript("fetch('/blocked').then(()=>true,()=>false)"),false);
 await until(()=>evaluate('!document.getElementById("data-mode-retry").hidden'));
 equal(await evaluate('document.getElementById("data-mode-status").textContent.includes("다시 시작")'),true);
 await evaluate('document.getElementById("data-mode-retry").click()');
 await until(async()=>(await call('state()')).dataAccess.reason==='data_off');
 equal(new DataAccess(file).allowed(),false);
 equal((await call('state()')).paused,true);
 equal((await call('state()')).pendingQueries,[]);
 equal(reads,original);
 equal((await call("setDataMode('always')")).ok,true);
 equal(await manual.webContents.executeJavaScript("fetch('/restored').then(r=>r.ok,()=>false)"),true);
 equal((await call('state()')).paused,true);
 equal(reads,original+1);
 await lateLoginFinish(call,profile,manual,()=>reads);
 manual.destroy();
 await until(()=>evaluate(`document.querySelector('#sites [data-site="hmp"]')?.closest('.site').querySelector('.site-actions button').textContent==='사이트 열기'`));
}

async function lateLoginFinish(call,profile,manual,reads){
 const {CredentialManager}=await load('credential-manager');
 const recover=CredentialManager.prototype.recover,flush=profile.cookies.flushStore;
 const date=(await call('state()')).date;
 const changes={
  stop:()=>call('setPaused(true)'),
  date:async()=>{
   const other=(await call('state()')).maxDate;
   await call('setDate('+JSON.stringify(other)+')');
   await call('setDate('+JSON.stringify(date)+')');
  },
  account:()=>call("removeCredential('hmp')"),
  document:()=>manual.loadURL(manual.webContents.getURL()),
 };
 CredentialManager.prototype.recover=async()=>({status:'authenticated'});
 try{
  for(const action of ['finishLogin','recoverCredential']){
   for(const [name,change] of Object.entries(changes)){
    if(action==='recoverCredential'&&name==='document')continue;
    const release=Promise.withResolvers(),started=Promise.withResolvers();
    profile.cookies.flushStore=()=>{started.resolve();return release.promise;};
    const result=call(action+"('hmp')");
    await started.promise;
    try{await change();}finally{release.resolve();}
    const requests=reads(),reply=await result;
    equal(reply.ok,false,'late '+action+' after '+name);
    if(action==='recoverCredential')equal(reply.status,'cancelled');
    const snapshot=await call('state()');
    equal(manual.isDestroyed(),false);
    equal(snapshot.pendingQueries,[]);
    equal(snapshot.collection.running,false);
    equal(reads(),requests);
   }
  }
 }finally{profile.cookies.flushStore=flush;CredentialManager.prototype.recover=recover;}
}

async function failedSurveyOptout(call,evaluate){
 const file=join(data,'surveys-v1.json'),prompt=dialog.showMessageBox;
 const settings={mode:'active',delay:60,reminder:true};
 equal((await call("surveySettings("+JSON.stringify(settings)+")")).ok,true);
 const epoch=(await call('state()')).resume.epoch;
 dialog.showMessageBox=async()=>({response:1});
 try{equal((await call("setPaused(false,['doctorville:survey'],"+epoch+")")).ok,true);}
 finally{dialog.showMessageBox=prompt;}
 renameSync(file,file+'.old');mkdirSync(file);
 let reply;
 try{reply=await call("surveySettings({mode:'off',delay:60,reminder:true})");}
 finally{rmdirSync(file);renameSync(file+'.old',file);}
 equal(reply.reason,'automation_storage_error');
 const current=await call('state()');
 equal(current.paused,true);
 equal(current.automation.surveySettingsFailed,true);
 equal(current.resume.active,[]);
 equal(JSON.parse(readFileSync(file)).settings,settings);
 equal(JSON.parse(readFileSync(join(data,'state-v1.json'))).paused,true);
 equal(JSON.parse(readFileSync(join(data,'resume-selection-v1.json'))).keys,[]);
 equal((await call("setPaused(false,['doctorville:survey'],"+current.resume.epoch+")")).reason,'automation_storage_error');
 await until(()=>evaluate('document.getElementById("survey-status").textContent.includes("이전 설정")'));
 equal(await evaluate('["survey-mode","survey-delay","survey-reminder"].every(id=>document.getElementById(id).disabled)'),true);
}

async function validationLimitReport(call){
 const origin='https://docple-plus.com';
 const unknown='/api/config/synthetic-private-bootstrap?session=private-query-fixture';
 const chunk='/_next/static/chunks/123-ab12cd34.js';
 const refresh='/api/season2/auth/token/refresh';
 const pageView='/api/log/pageLogInsert';
 const requests=[];
 let profile,receiveHeaders,original,webRequests;
 const {CredentialVault}=await load('credential-vault');
 const available=CredentialVault.prototype.available;
 function install(created){
  profile=created;
  webRequests=profile.webRequest;
  original=webRequests.onHeadersReceived;
  webRequests.onHeadersReceived=function(listener){
   receiveHeaders=listener;
   return original.call(this,listener);
  };
  // Both POSTs start before either receives a response. Custom HTTPS handlers
  // do not forward headers, so replay them on the actual session callback.
  let arrived=0,notifyBoth,headersDelivered;
  const bothStarted=new Promise(resolve=>{notifyBoth=resolve;});
  async function deliverHeaders(){
   await bothStarted;
   // Chromium delivers DevTools messages asynchronously. Wait for the
   // diagnostic candidate from the real script before replaying headers.
   await until(async()=>{
    const snapshot=JSON.parse((await call('previewReport()')).text);
    return snapshot.docpleValidationTraffic?.initiatorCandidates?.some(row=>row.operation==='other_api');
   });
   const contents=BrowserWindow.getAllWindows().find(w=>w.webContents.session===profile).webContents;
   for(const target of [unknown,refresh]){
    receiveHeaders({url:origin+target,method:'POST',resourceType:'xhr',webContentsId:contents.id,
     statusCode:429,responseHeaders:{'Retry-After':['60']}},()=>{});
   }
  }
  profile.protocol.handle('https',async request=>{
   const path=request.url.slice(origin.length);
   requests.push(request.method+' '+path);
   if(path==='/auth/login')return html('<main>합성 로그인 준비</main><script src="'+chunk+'"></script>');
   if(path===chunk){
    const script=`fetch(${JSON.stringify(pageView)},{method:'POST'}).catch(()=>{}).then(()=>{
      for(const url of ${JSON.stringify([unknown,refresh])})fetch(url,{method:'POST'}).catch(()=>{});
     });`;
    return new Response(script,{headers:{'Content-Type':'text/javascript'}});
   }
   if(![unknown,refresh].includes(path))return html('<main>합성 화면</main>');
   if(++arrived===2)notifyBoth();
   headersDelivered??=deliverHeaders();
   await headersDelivered;
   return new Response('wait',{status:429,headers:{'Retry-After':'60'}});
  });
 }
 // Linux has no Windows DPAPI. Enable entering validation only. No
 // credential reaches the fixture, and the original vault save stays intact.
 CredentialVault.prototype.available=()=>true;
 app.prependOnceListener('session-created',install);
 try{
  const action="saveCredential('docple','synthetic','synthetic',false)";
  const result=await call(action);
  equal([result.status,result.attempted,result.submitted],['site_wait',false,false]);
  equal(requests.slice().sort(),['GET /auth/login','GET '+chunk,'POST '+unknown,'POST '+refresh].sort());
  const saved=JSON.parse((await call('previewReport()')).text);
  const traffic=saved.docpleValidationTraffic;
  equal(traffic.omittedPageViews,1);
  equal(traffic.completedResponses>=2,true);
  const first=traffic.first429;
  equal([first.operation,first.status,first.method,first.retryAfterPresent],['other_api',429,'POST',true]);
  equal(first.scope,'site');
  equal(traffic.firstSite429,first);
  equal((await call('state()')).docpleValidationLimit,first);
  equal(['opening','probe'].includes(first.phase),true);
  equal(first.at>=traffic.startedAt,true);
  equal(/^v1-[a-f0-9]{16}$/.test(first.routeCode),true);
  const initiating=traffic.initiatorCandidates?.find(row=>row.operation==='other_api');
  equal(initiating?.routeCode,first.routeCode);
  equal(/^js1-[a-f0-9]{16}$/.test(initiating?.scriptCode),true);
  equal(traffic.lastResponses.filter(x=>x.status===429).map(x=>x.operation),['other_api','session_refresh']);
  const latest=saved.serverWait.find(x=>x.site==='docple');
  equal([latest.status,latest.operation,latest.active],[429,'session_refresh',true]);
  equal(/synthetic-private-bootstrap|private-query-fixture|123-ab12cd34/.test(JSON.stringify(saved)),false);
  const count=requests.length;
  equal((await call(action)).status,'site_wait');
  equal((await call("openLogin('docple')")).reason,'site_wait');
  equal(requests.length,count);
  const after=JSON.parse((await call('previewReport()')).text);
  equal(after.docpleValidationTraffic,traffic);
 }finally{
  app.removeListener('session-created',install);
  CredentialVault.prototype.available=available;
  if(profile){webRequests.onHeadersReceived=original;await profile.protocol.unhandle('https');}
 }
}

app.on('window-all-closed',()=>{});
async function run(){
 try{
  await app.whenReady();
  await attendance();await popup();if(!baseline&&metadata.version!=='0.1.0-preview.36')await expiredSessionDialogs();await sharedWait();await mainIpc();
  report.checks=checks;
  const dir=join(here,'verification');mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,baseline?'access-baseline.json':'electron-access.json'),JSON.stringify(report,null,2)+'\n');
  console.log('ELECTRON_ACCESS_PASS:'+checks);app.exit(0);
 }catch(e){console.error(e);app.exit(1);}
}
void run();
