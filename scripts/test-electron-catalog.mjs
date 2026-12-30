// Executed by Electron with synthetic HTTPS handlers. Never uses real accounts.
import {app,BrowserWindow,Tray,Notification,session,dialog,clipboard,powerMonitor,shell as desktopShell} from 'electron';
import {mkdtempSync,mkdirSync,renameSync,rmdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {kstDate,kstInstant} from '../src/schedule.js';
import {resolveEdition} from '../src/edition.js';
import {weekendCases} from './electron-weekend-cases.mjs';
import {loungeSettingsCases} from './electron-lounge-settings-cases.mjs';
import {WorkflowStore,cleanReceipt} from '../src/workflow-store.js';
import {CatalogStore} from '../src/catalog-store.js';
import {SurveyRunner} from '../src/survey-runner.js';
import {PcOptions} from '../src/pc-options.js';

const application=resolve(process.env.DOCTOR_GLEAN_PC_TEST_ROOT??fileURLToPath(new URL('../',import.meta.url)));
const appMetadata=JSON.parse(readFileSync(join(application,'package.json'),'utf8')),edition=resolveEdition(appMetadata.doctorGleanEdition);
const temporary=process.env.DOCTOR_GLEAN_PC_TEST_APP_DATA??mkdtempSync(join(tmpdir(),'doctor-glean-electron-catalog-'));
const dataDirectory=join(temporary,edition.directory),browserDirectory=join(dataDirectory,'browser');
mkdirSync(browserDirectory,{recursive:true});app.setPath('appData',temporary);app.setPath('userData',dataDirectory);app.setPath('sessionData',browserDirectory);
const resultFile=new URL('../verification/electron-edition-'+edition.id+'.json',import.meta.url);
const modes={doctorville:'normal',keymedi:'normal',whodadoc:'normal',dtalks:'entry-error'},requests=[],checks=[];
const applicationNotices=[];
Notification.isSupported=()=>true;
Notification.prototype.show=function(){applicationNotices.push(this.title);};
let registrationPosted=false,registrationDurable=false,registrationPostCount=0,hmpRegistered=false,hmpRegistrationPosts=0,hmpRegistrationDurable=false;
let trayMenu;
const setContextMenu=Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu=function(menu){trayMenu=menu;return setContextMenu.call(this,menu);};
const windowMenus=new WeakMap(),setMenu=BrowserWindow.prototype.setMenu;
BrowserWindow.prototype.setMenu=function(menu){windowMenus.set(this,menu);return setMenu.call(this,menu);};
const today=kstDate(),tomorrow=kstDate(Date.parse(today+'T12:00:00+09:00')+86_400_000);
const later=kstDate(kstInstant(today,'12:00')+14*86_400_000);
const yesterday=kstDate(kstInstant(today,'00:00')-1);
// Keep synthetic enrollment open regardless of the developer's daytime clock.
const syntheticClock='23:50';
const loungeMarker=join(dataDirectory,'lounge-settings-v1.json');
assert.ok(!existsSync(loungeMarker),'catalog needs a fresh synthetic edition profile');
const seededStore=new WorkflowStore(join(dataDirectory,'workflows-v1.json')),seededEvent={site:'doctorville',date:today,time:syntheticClock,title:'합성 닥터빌 강의 1'},seededKey=seededStore.entryKey(seededEvent),seededStart=kstInstant(today,syntheticClock);
seededStore.putEntry({key:seededKey,...seededEvent,start:seededStart,due:seededStart-3000000,deadline:seededStart+600000,nextAt:seededStart-3000000,status:'reserved',slot:0,retries:0,attempts:[],entryAttempted:false,scheduleChanges:[{oldTime:'23:40',time:syntheticClock,oldStart:seededStart-600000,start:seededStart,oldDue:seededStart-3600000,due:seededStart-3000000,oldDeadline:seededStart,deadline:seededStart+600000,checkedAt:Date.now()-300000}]});
const historicalEvent={site:'hmp',date:today,time:'00:00',title:'합성 이전 실행 강의'},historicalAt=Date.now()-120000;
seededStore.putEntry({key:seededStore.entryKey(historicalEvent),...historicalEvent,start:kstInstant(today,'00:00'),due:kstInstant(today,'00:00'),deadline:kstInstant(today,'00:00')+90000,nextAt:0,status:'clicked',slot:4,retries:0,entryAttempted:true,attempts:Array.from({length:5},(_,slot)=>cleanReceipt({status:'clicked',attempted:true,slot,playback:'inaccessible'},historicalAt+slot))});
const previousStart=kstInstant(yesterday,'18:00');
const previousLecture={site:'doctorville',date:yesterday,time:'18:00',title:'합성 전날 강의',url:'https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=701'};
const previousReceipt=cleanReceipt({status:'clicked',reason:'clicked',attempted:true,navigationObserved:true},previousStart+1000);
seededStore.putEntry({...previousLecture,key:seededStore.entryKey(previousLecture),start:previousStart,due:previousStart,deadline:previousStart+60_000,nextAt:0,status:'clicked',slot:0,retries:0,entryAttempted:true,doctorvilleArrival:'waiting_room',receipt:previousReceipt,attempts:[previousReceipt]});
seededStore.record(today,'quizAuto',{status:'pending',reason:'api_read_only_ready',submitted:false,answers:[2,1,3]});
seededStore.record(yesterday,'doctorville:attendance',{status:'complete',reason:'confirmed'},previousStart);
// Restore the on-disk shape of a preview.62 user without changing the other seeded receipts.
const legacyWorkflow=JSON.parse(readFileSync(seededStore.file,'utf8'));
legacyWorkflow.features.lounge=true;
writeFileSync(seededStore.file,JSON.stringify(legacyWorkflow));
rmSync(loungeMarker,{force:true});
const previousResult={status:'ok',coverage:true,events:[previousLecture]};
new CatalogStore(join(dataDirectory,'catalog-v1.json')).record('doctorville',yesterday,previousResult,previousStart);
const seededSurvey=new SurveyRunner({file:join(dataDirectory,'surveys-v1.json'),options:new PcOptions(join(dataDirectory,'pc-options-v1.json')),allowed:()=>true,now:()=>previousStart});
seededSurvey.seed(yesterday,{...previousResult,stale:false});
const check=(name,condition)=>{assert.ok(condition,name);checks.push(name);};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,ms=25_000){const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await pause(80);}throw Error('wait_timeout');}
const doctorCards=`<main><h1>라이브세미나</h1><ul>${[today,tomorrow].map((date,i)=>`<li><a class="list_detail" href="/seminar/seminarDetail?seminarId=${i+1}"><strong class="tit">합성 닥터빌 강의 ${i+1}</strong><span>${date}</span><div class="time"><span class="start">${syntheticClock}</span> ~ 23:59</div></a></li>`).join('')}</ul></main>`;
const laterApplications=`<main><h1>라이브세미나</h1><ul>${[91,92].map(id=>`<li><div><a class="list_detail" href="/seminar/seminarDetail?seminarId=${id}"><strong class="tit">합성 이후 강의 ${id}</strong><span>${later}</span><div class="time"><span class="start">18:00</span> ~ 19:00</div></a><button>신청하기</button>${id===92?'<span>정원초과</span>':''}</div></li>`).join('')}</ul></main>`;
function keyCard(id,date,reward=true){return `<div data-gtm-event-name="content_click" data-gtm-content-category="메디 TV_메디TV Live" data-gtm-content-title="합성 키메디 강의 ${id}"><p>${date}(월) ${syntheticClock} ~ ${date}(월) 23:59</p><p>합성 강연자</p><div class="_3daYPVTCXASH39HyfXlu1A==">${reward?'<svg width="20" height="20"></svg>':''}</div></div>`;}
const keyCards='<main>'+keyCard(1,today)+keyCard(2,tomorrow)+keyCard(3,today,false)+'</main>';
const shell=body=>'<!doctype html><html><head><meta charset="utf-8"></head><body>'+body+'</body></html>';
const login='<form><label>합성 로그인 <input type="password"></label><button type="button" id="synthetic-login">로그인</button></form>';

async function run(){
await app.whenReady();
let delayedCatalog,delayedApplication;
for(const id of ['doctorville','keymedi','whodadoc','dtalks','hmp']){
 const profile=session.fromPartition(`persist:doctor-glean-pc-${edition.id}-v1-${id}`);
 await profile.protocol.handle('https',async request=>{
  const address=new URL(request.url);
  requests.push({site:id,method:request.method,path:address.pathname,page:address.searchParams.get('page')});
  if(id==='doctorville'&&request.method==='POST'&&new URL(request.url).pathname==='/synthetic-registration'){
   registrationPostCount++;registrationDurable=Object.values(JSON.parse(readFileSync(join(dataDirectory,'registration-attempts-v1.json'),'utf8')).rows).some(row=>row.site==='doctorville'&&row.date===today&&row.time===syntheticClock&&row.attempted===true);registrationPosted=true;return new Response('{}',{headers:{'content-type':'application/json'}});
  }
  if(id==='hmp'&&request.method==='POST'&&new URL(request.url).pathname==='/synthetic-hmp-registration'){
   hmpRegistrationPosts++;hmpRegistrationDurable=Object.values(JSON.parse(readFileSync(join(dataDirectory,'registration-attempts-v1.json'),'utf8')).rows).some(row=>row.site==='hmp'&&row.time==='23:59'&&row.attempted);hmpRegistered=true;return new Response('{}');
  }
  if(request.method!=='GET')return new Response('not allowed',{status:405});
  if(id==='hmp'&&modes.hmp==='registration-offline')return Response.error();
  if(id==='hmp'&&delayedApplication){
   delayedApplication.waiting=true;
   await delayedApplication.promise;
  }
  if(id==='hmp'&&modes.hmp==='registration')return new Response(shell(`<div class="area"><div class="top"><span class="date">${today}</span><span class="time">23:59 ~ 23:59</span></div><div class="subject"><strong>합성 한미 신청 강의</strong></div>${hmpRegistered?'<span>신청완료</span>':`<button onclick="event.preventDefault();event.stopPropagation();fetch('/synthetic-hmp-registration',{method:'POST'}).then(()=>this.outerHTML='<span>신청완료</span>')">신청하기</button>`}</div><a href="/logout">로그아웃</a>`),{headers:{'content-type':'text/html; charset=utf-8'}});
  if(id==='hmp'&&modes.hmp==='agenda'){
   const cards=['12:40','13:40'].map(time=>`<div class="area"><div class="top"><span class="date">${today}</span><span class="time">${time} ~ 14:00</span></div><div class="subject"><strong>합성 점심 강의 ${time}</strong></div><button>신청하기</button></div>`);
   return new Response(shell(cards.join('')+'<a href="/logout">로그아웃</a>'),{headers:{'content-type':'text/html; charset=utf-8'}});
  }
  if(id==='dtalks'&&(modes.dtalks==='all-error'||modes.dtalks==='entry-error'&&new URL(request.url).pathname!=='/login.do'))return Response.error();
  if(id==='dtalks'&&modes.dtalks==='calendar')return new Response(shell(`<div class="calendar_wrap"><div class="btn_month_wrap active"><span class="date_txt">${today.slice(0,7).replace('-','.')}</span></div><div class="calendar_box active"><div class="calendar_grid"><div class="day" data-date="${today}"><div class="day_txt">${Number(today.slice(8))}</div><div class="day_box"><div class="time">13:00</div><div class="memo">합성 디톡스 강의</div></div></div></div></div></div>`),{headers:{'content-type':'text/html; charset=utf-8'}});
  const applications=address.searchParams.get('page')==='2'?laterApplications:
   doctorCards.replace('</a></li>','</a><button>신청하기</button></li>').replace('</a></li></ul>','<span>신청완료</span></a></li></ul>').replace('</main>','<div class="pagination"><span aria-current="page">1</span><a href="/seminar/main?page=2">2</a></div></main>');
  const doctorReady=modes.doctorville==='registration'?doctorCards.replaceAll('</a>',registrationPosted?'<span>신청완료</span></a>':`<button onclick="event.preventDefault();event.stopPropagation();fetch('/synthetic-registration',{method:'POST'}).then(()=>this.outerHTML='<span>신청완료</span>')">신청하기</button></a>`):modes.doctorville==='entry-ready'?doctorCards.replaceAll('</a>','<button onclick="fetch(\'/synthetic-entry\',{method:\'POST\'})">입장하기</button></a>'):modes.doctorville==='application-catalog'?applications:doctorCards;
  const ready=(id==='doctorville'?doctorReady:id==='keymedi'?keyCards:'<main>웨비나</main>')+'<a href="/logout">로그아웃</a>';
  const body=modes[id]==='login'?login:`<script>document.write(localStorage.getItem('synthetic-login')==='ready'?${JSON.stringify(ready)}:${JSON.stringify(login)});const b=document.getElementById('synthetic-login');if(b)b.onclick=()=>{localStorage.setItem('synthetic-login','ready');location.reload();};</script>`;
  const response=new Response(shell(body),{headers:{'content-type':'text/html; charset=utf-8'}});
  if(id==='doctorville'&&delayedCatalog){
   delayedCatalog.waiting=true;
   return delayedCatalog.promise.then(()=>response);
  }
  return response;
 });
}
const report=join(temporary,'report-'+edition.id+'.txt'),developerReport=join(temporary,'developer-report.json'),entryReport=join(temporary,'entry-report.txt'),openedPages=[];
dialog.showSaveDialog=async(_window,options)=>({canceled:false,filePath:options?.defaultPath?.includes('entry-report')?entryReport:options?.defaultPath?.includes('developer-diagnostics')?developerReport:report});
desktopShell.openExternal=async url=>{openedPages.push(url);};
const exitTimer=setTimeout(()=>{console.error('ELECTRON_CATALOG_TIMEOUT');app.exit(2);},270_000);
// Only this synthetic main process moves forward, after all real-time cases finish.
const wallClock=Date.now;
let offset=0;
Date.now=()=>wallClock()+offset;
try{
 await import(pathToFileURL(join(application,'src/main.js')));
 const control=await until(()=>BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/ui/index.html')));
 await until(()=>control.webContents.executeJavaScript('typeof window.doctorGlean?.state==="function"'));
 const evaluate=script=>control.webContents.executeJavaScript(script);
 const collect=date=>evaluate('window.doctorGlean.collect('+JSON.stringify(date)+')');
 const collectSite=(id,date)=>evaluate('window.doctorGlean.collectSite('+JSON.stringify(id)+','+JSON.stringify(date)+')');
 const state=()=>evaluate('window.doctorGlean.state()');
 await until(()=>evaluate("document.querySelector('#terms').open"));
 const locked=await state();
 check('terms take priority over the upgrade notice and block lounge settings IPC',
   !locked.automation.features.lounge&&!locked.automation.loungeSettings.scheduled&&
   await evaluate("!document.querySelector('#lounge-notice').open&&!document.querySelector('#lounge-warning').open")&&
   (await evaluate('window.doctorGlean.prepareLounge()')).reason==='terms_required'&&
   (await evaluate("window.doctorGlean.saveLounge('invalid')")).reason==='terms_required'&&
   (await evaluate('window.doctorGlean.dismissLoungeNotice()')).reason==='terms_required');
 check('new terms explain account and point risk and require explicit consent',
   !locked.terms.accepted&&await evaluate("['공식 서비스','포인트 회수','자동화 허가'].every(t=>document.querySelector('#terms').textContent.includes(t))"));
 check('unaccepted terms block one-click, direct query, enabling automation and stale consent',
   (await evaluate('window.doctorGlean.quickRun()')).reason==='terms_required'&&
   (await collect(today)).reason==='terms_required'&&
   (await evaluate('window.doctorGlean.setPaused(false)')).reason==='terms_required'&&
   !(await evaluate("window.doctorGlean.acceptTerms('outdated')")).ok&&requests.length===0);
 check('startup can acknowledge an update while consent remains pending',
   (await evaluate('window.doctorGlean.updateReady()')).ok&&!(await state()).terms.accepted);
 await evaluate("document.querySelector('#terms-accept').click()");
 await until(()=>evaluate("!document.querySelector('#terms').open"));
 const initial=await state();
 check('consent preserves pause, entries and account settings',initial.terms.accepted&&initial.paused===locked.paused&&
  initial.automation.entries.some(row=>row.key===seededKey&&row.status==='reserved')&&
  JSON.stringify(initial.automation.entrySites)===JSON.stringify(locked.automation.entrySites)&&
  JSON.stringify(initial.options)===JSON.stringify(locked.options)&&requests.length===0);
 check('same-day quiz answer appears with direct participation instructions',
   await evaluate("document.querySelector('#quiz-answer').textContent.includes('2, 1, 3 · 직접 선택·제출')"));
 check('obsolete morning feature cannot be enabled by a legacy IPC call',
   !(await evaluate("window.doctorGlean.setFeature('morning',true)")).ok&&!('morning' in initial.automation.features));
 check('control preload and real IPC ready',initial.sites.length===10);
 check('application version comes from its package',initial.version===appMetadata.version);
 check('automatic features are available but initially disabled',initial.automationAvailable&&initial.paused&&Object.values(initial.automation.features).every(value=>!value));
 await until(()=>evaluate('document.querySelectorAll("#features input").length===5'));
 check('control offers feature settings and a visible full quit button',await evaluate('!!document.querySelector("#quit")&&document.querySelectorAll("#entry-sites input").length===9'));
 check('Docple catalog and entry start opt-in while existing attendance choice remains',!initial.sites.find(s=>s.id==='docple').selected&&!initial.automation.entrySites.includes('docple')&&initial.options.dailyKeys.includes('docple:attendance'));
 check('date memo is saved only for its chosen date',(await evaluate(`window.doctorGlean.saveMemo(${JSON.stringify(today)},'SYNTHETIC_LOCAL_MEMO')`)).ok&&(await state()).options.memos[today]==='SYNTHETIC_LOCAL_MEMO');
 check('exact external entry host settings reject credential hosts',(await evaluate('window.doctorGlean.setEntryHosts([{host:"entry.example.com",http:false}])')).ok&&!(await evaluate('window.doctorGlean.setEntryHosts([{host:"www.keymedi.com",http:true}])')).ok&&(await state()).options.entryHosts[0].host==='entry.example.com');
 check('daily task selection is independent from catalog and entry',(await evaluate('window.doctorGlean.selectDaily(["doctorville:attendance"])')).ok&&(await state()).options.dailyKeys.length===1&&(await state()).automation.entrySites.length===6);
 await evaluate(`window.doctorGlean.selectDaily(${JSON.stringify(initial.options.dailyKeys)})`);
 // Issue both clicks in one renderer turn, before either IPC response can redraw the controls.
 const catalogChoices=s=>s.sites.filter(site=>site.catalog&&site.selected).map(site=>site.id);
 for(const [group,original,read,restore] of [
  ['daily-selection',initial.options.dailyKeys,s=>s.options.dailyKeys,'selectDaily'],
  ['entry-sites',initial.automation.automaticEntrySites,s=>s.automation.automaticEntrySites,'setEntrySites'],
 ]){
  const selector='#'+group+' input:checked:not(:disabled)';
  await until(()=>evaluate(`document.querySelectorAll('${selector}').length===${original.length}`));
  const saved=await evaluate(`(async()=>{
   const [first,second]=document.querySelectorAll('${selector}');
   first.click();second.click();
   return window.doctorGlean.state();
  })()`);
  check(group+' saves both rapid deselections before the next refresh',
   read(saved).length===original.length-2&&read(saved).every(key=>original.includes(key))&&saved.paused);
  await evaluate(`window.doctorGlean.${restore}(${JSON.stringify(original)})`);
  await until(()=>evaluate(`document.querySelectorAll('${selector}').length===${original.length}`));
 }
 // The initial catalog has only two sites and must never be empty. Replace one with Hanmi.
 const replacedSites=await evaluate(`(async()=>{
  document.querySelector('#sites input[data-site="doctorville"]').click();
  document.querySelector('#sites input[data-site="hmp"]').click();
  return window.doctorGlean.state();
 })()`);
 check('two rapid changes replace one catalog selection and preserve the other',
  JSON.stringify(catalogChoices(replacedSites).sort())==='["hmp","keymedi"]'&&replacedSites.paused);
 await evaluate(`window.doctorGlean.selectSites(${JSON.stringify(catalogChoices(initial))})`);
 await until(()=>evaluate(`document.querySelector('#sites input[data-site="doctorville"]').checked&&!document.querySelector('#sites input[data-site="hmp"]').checked`));
 check('edition metadata and application ID match',initial.edition===edition.id&&initial.applicationId===edition.appId&&initial.appName===edition.name);
 check('manual login retry gap matches the built edition while automatic and daily caps remain',initial.credentials.attempts.policy.manualGapMs===(edition.developer?3000:10000)&&initial.credentials.attempts.policy.automaticWindowLimit===3&&initial.credentials.attempts.policy.dailyLimit===10);
 check('another edition did not supply cached results',Object.keys(initial.results).length===0);
 const hasDeveloper=await evaluate('typeof window.doctorGleanDeveloper!=="undefined"');
 check('developer bridge matches the built edition',hasDeveloper===edition.developer);
 check('update page cannot be opened before an explicit check',!(await evaluate('window.doctorGlean.openUpdatePage()')).ok&&openedPages.length===0);
 const update=await evaluate('window.doctorGlean.checkUpdate()');
 check('button updates are disabled on the unsupported synthetic Linux runtime',update.status==='unsupported');
 if(edition.developer){await evaluate('window.doctorGlean.openUpdatePage("https://foreign.invalid/")');check('developer cannot open an unsigned update page or supplied URL',openedPages.length===0);}
 check('renderer supplied update arguments cannot select a URL, local file or executable',(await evaluate('window.doctorGlean.installUpdate("https://foreign.invalid/", "/tmp/private")')).status==='failed'&&openedPages.length===0);
 check('only developer control exposes the official patch ZIP chooser',await evaluate('typeof window.doctorGleanDeveloper?.installUpdateZip==="function"')===edition.developer);
 check('rendered control can acknowledge readiness without supplying a nonce, path or process',(await evaluate('window.doctorGlean.updateReady("untrusted", "/tmp/private", 1)')).ok===true);
 check('agenda is the only panel visible when the app opens',await evaluate(`!document.querySelector('#panel-agenda').hidden &&
  ['automation','sites','settings'].every(name=>document.getElementById('panel-'+name).hidden) &&
  document.querySelector('#schedule-title').textContent==='오늘 강의'`));
 // Hold the real queue without starting a collector or a second worker.
 const beforePending=requests.length;
 const checkCopyHeld=async phase=>{
  const marker='SYNTHETIC_UNCHANGED_'+phase;
  await clipboard.writeText(marker);
  await until(()=>evaluate('document.getElementById("copy").disabled'));
  const direct=await evaluate('window.doctorGlean.copySchedule('+JSON.stringify(today)+')');
  check('the '+phase+' query keeps old results out of the system clipboard',
   !direct.ok&&direct.reason==='catalog_busy'&&(await clipboard.readText())===marker&&
   await evaluate('document.getElementById("copy").textContent.includes("조회 후")'));
 };
 powerMonitor.emit('suspend');
 try{
  await evaluate("document.querySelector('#collect').click()");
  await until(async()=>(await state()).pendingQueries.length===2);
  await until(()=>evaluate("document.querySelector('#cancel').getClientRects().length>0"));
  check('pending-only queries expose the stop-all control before any traffic',
   !(await state()).collection.running&&requests.length===beforePending&&
   await evaluate("document.querySelector('#cancel').getAttribute('aria-description').includes('모든 날짜와 사이트')"));
  await checkCopyHeld('queued');
  await evaluate("document.querySelector('#cancel').click()");
  await until(async()=>!(await state()).pendingQueries.length&&await evaluate("document.querySelector('#cancel').hidden"));
 }finally{powerMonitor.emit('resume');}
 const resumed=await state();
 check('resuming after cancelling the entire queue starts no query',
  !resumed.pendingQueries.length&&!resumed.collection.running&&!Object.keys(resumed.results).length&&requests.length===beforePending);
 check('cancelling the queued read restores schedule copy',await evaluate('!document.getElementById("copy").disabled'));
 await loungeSettingsCases({control,evaluate,state,check,until,requests});
 await evaluate(`document.getElementById('tab-agenda').focus();
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));void 0`);
 check('keyboard navigation opens automation and retains tab focus',await evaluate(`document.activeElement.id==='tab-automation' &&
  !document.getElementById('panel-automation').hidden && document.getElementById('panel-agenda').hidden`));
 const capsuleIndex=initial.dailyTasks.findIndex(task=>task.key==='hmp:capsule');
 const dailyInputs="document.querySelectorAll('#daily-selection input')";
 const capsule=`${dailyInputs}[${capsuleIndex}]`;
 await until(()=>evaluate(`${capsule}.checked`));
 const beforeToggle=requests.length;
 control.focus();control.webContents.focus();
 await evaluate(`${capsule}.focus();${capsule}.dataset.focusTest='old';void 0`);
 for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Space'});
 await until(()=>evaluate(`!document.querySelector('[data-focus-test]')&&!${capsule}.checked`));
 check('Space keeps focus on the saved daily option after the automatic refresh',
  !(await state()).options.dailyKeys.includes('hmp:capsule')&&await evaluate(`document.activeElement===${capsule}`));
 for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Tab'});
 await until(()=>evaluate(`document.activeElement===${dailyInputs}[${capsuleIndex+1}]`));
 check('Tab advances to the next daily option without starting any requests',(await state()).paused&&requests.length===beforeToggle);
 await evaluate(`window.doctorGlean.selectDaily(${JSON.stringify(initial.options.dailyKeys)})`);
 await until(()=>evaluate(`${capsule}.checked`));
 await evaluate(`document.getElementById('tab-agenda').click();document.getElementById('query-date').focus();void 0`);
 for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Backspace'});
 await until(()=>evaluate(`!document.getElementById('query-date-feedback').hidden`));
 await evaluate(`document.querySelector('#daily-selection input').dataset.focusTest='old';window.doctorGlean.selectDaily(${JSON.stringify(initial.options.dailyKeys)})`);
 await until(()=>evaluate(`!document.querySelector('[data-focus-test]')`));
 check('clearing one date segment survives unrelated refreshes without changing the agenda or starting a request',
  (await state()).date===today&&requests.length===beforeToggle&&await evaluate(`
   document.activeElement.id==='query-date'&&!document.activeElement.value&&document.querySelector('#copy').disabled&&
   document.querySelector('#collect').disabled&&!document.querySelector('#today').disabled&&
   document.querySelector('#previous-day').disabled&&document.querySelector('#next-day').disabled`));
 for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Escape'});
 await until(()=>evaluate(`document.getElementById('query-date-feedback').hidden`));
 check('Escape restores the displayed date and its actions',await evaluate(`
  document.getElementById('query-date').value===${JSON.stringify(today)}&&
  !document.querySelector('#copy').disabled&&!document.querySelector('#collect').disabled`));
 const steps=direction=>evaluate(`(()=>{
  const step=document.getElementById(${JSON.stringify(direction+'-day')});
  for(let i=0;i<9;i++)step.click();
  return step.disabled&&document.getElementById('copy').disabled&&document.getElementById('collect').disabled;
 })()`);
 const dateReady=date=>until(()=>evaluate(`
  document.getElementById('query-date').value===${JSON.stringify(date)}&&
  document.getElementById('memo-date').dateTime===${JSON.stringify(date)}&&
  !document.getElementById('collect').disabled&&!document.getElementById('copy').disabled`));
 const atEnd=await steps('next');
 await dateReady(initial.maxDate);
 check('rapid next-day clicks stop at the last date and never run a query',
  atEnd&&(await state()).date===initial.maxDate&&requests.length===beforeToggle);
 const atStart=await steps('previous');
 await dateReady(today);
 check('rapid previous-day clicks stop at today without a site request',
  atStart&&(await state()).date===today&&requests.length===beforeToggle);
 await evaluate(`document.getElementById('tab-settings').click();void 0`);
 check('settings exposes update and reporting controls and edition-specific diagnostics',await evaluate(`
  ['#report','#update-check'].every(id=>document.querySelector(id).getClientRects().length>0) &&
   (!!document.querySelector('#entry-report-select')===${edition.developer})`));
 await evaluate(`(()=>{
  const memo=document.querySelector('#date-memo');
  memo.closest('details').open=true;memo.focus();memo.value='SYNTHETIC_LOCAL_MEMO_EDIT';
  memo.dispatchEvent(new Event('input'));
  return window.doctorGlean.setDate(${JSON.stringify(tomorrow)});
 })()`);
 await until(()=>evaluate(`document.querySelector('#query-date').value===${JSON.stringify(tomorrow)}`));
 check('changing date while editing never offers the old draft as the new day’s memo',await evaluate(`
  document.querySelector('#memo-date').dateTime===${JSON.stringify(tomorrow)} &&
  document.querySelector('#date-memo').value==='' && document.querySelector('#save-memo').disabled`));
 await evaluate(`window.doctorGlean.setDate(${JSON.stringify(today)})`);
 await until(()=>evaluate(`document.querySelector('#query-date').value===${JSON.stringify(today)}`));
 check('returning to the original date restores the edit without saving it',
  await evaluate(`document.querySelector('#date-memo').value==='SYNTHETIC_LOCAL_MEMO_EDIT'`) &&
  (await state()).options.memos[today]==='SYNTHETIC_LOCAL_MEMO');
 await evaluate(`document.querySelector('#save-memo').click();void 0`);
 await until(async()=>(await state()).options.memos[today]==='SYNTHETIC_LOCAL_MEMO_EDIT');
 check('explicit memo save leaves the other date untouched',!Object.hasOwn((await state()).options.memos,tomorrow));
 await evaluate(`document.querySelector('#date-memo').closest('details').open=false;void 0`);
 const month=today.slice(0,7),previousMonth=kstDate(kstInstant(month+'-01','00:00')-1).slice(0,7);
 const counterUrl='https://www.medigate.net/event/20261205092020307';
 await evaluate(`(()=>{
  const input=document.querySelector('#medigate-counter-page');
  input.closest('details').open=true;input.value=${JSON.stringify(counterUrl)};
  input.dispatchEvent(new Event('input'));document.querySelector('#save-medigate-counter-page').click();
 })()`);
 await until(async()=>(await state()).medigateCounterPage===counterUrl);
 const setCounter=(url,period)=>evaluate(`window.doctorGlean.setMedigateCounterPage(${JSON.stringify(url)},${JSON.stringify(period)})`);
 check('a stale month cannot replace or clear the saved Medigate event URL',
  !(await setCounter('https://www.medigate.net/event/20261103092020307',previousMonth)).ok &&
  !(await setCounter('',previousMonth)).ok && !(await setCounter('')).ok && (await state()).medigateCounterPage===counterUrl);
 check('current month still requires an official Medigate URL and accepts an explicit clear',
  !(await setCounter(counterUrl+'?invalid=1',month)).ok && (await state()).medigateCounterPage===counterUrl &&
  (await setCounter('',month)).ok && (await state()).medigateCounterPage==='');
 {
  const file=join(dataDirectory,'medigate-counter-pages-v1.json'),before=requests.length;
  const broken=JSON.stringify({[previousMonth]:'invalid'});
  writeFileSync(file,broken);
  check('a damaged month prevents replacing the other stored pages',
   !(await setCounter(counterUrl,month)).ok&&readFileSync(file,'utf8')===broken);
  const nextYear=Number(month.slice(0,4))+1;
  const laterPages=JSON.stringify(Object.fromEntries(Array.from({length:12},(_,i)=>[nextYear+'-'+String(i+1).padStart(2,'0'),counterUrl])));
  writeFileSync(file,laterPages);
  await evaluate(`(()=>{
   const input=document.getElementById('medigate-counter-page');
   input.value=${JSON.stringify(counterUrl)};input.dispatchEvent(new Event('input'));
   document.getElementById('save-medigate-counter-page').click();
  })()`);
  await until(()=>evaluate(`document.getElementById('medigate-counter-feedback').textContent.includes('12개월')`));
  check('an out-of-window month retains the unsaved address, the file and the retry action',
   readFileSync(file,'utf8')===laterPages&&await evaluate(`document.getElementById('medigate-counter-page').value===${JSON.stringify(counterUrl)}&&!document.getElementById('save-medigate-counter-page').disabled`));
  writeFileSync(file,JSON.stringify({[previousMonth]:counterUrl}));
  await evaluate(`document.getElementById('save-medigate-counter-page').click();void 0`);
  await until(async()=>(await state()).medigateCounterPage===counterUrl);
  check('retry merges the recovered month without refreshing sites',
   JSON.parse(readFileSync(file,'utf8'))[previousMonth]===counterUrl&&(await setCounter('',month)).ok&&requests.length===before);
 }
 await evaluate(`document.querySelector('#medigate-counter-page').closest('details').open=false;void 0`);
 await until(()=>evaluate(`document.getElementById('windows-startup-status').textContent.includes('Windows 실행판')`));
 check('Windows startup setting is disabled and does not write on the Linux control',await evaluate(`(async()=>{
  const input=document.getElementById('windows-startup');
  return input.disabled&&!input.checked&&(await window.doctorGlean.windowsStartup()).status==='unsupported'&&
   !(await window.doctorGlean.setWindowsStartup(true)).ok&&
   (await window.doctorGlean.setWindowsStartup({path:'foreign.exe'})).reason==='invalid_setting';
 })()`));
 const beforeSurveySettings=requests.length;
 check('survey opening and deadline notifications default to off',await evaluate(`
  document.getElementById('survey-mode').value==='off' && document.getElementById('survey-delay').value==='60' && !document.getElementById('survey-reminder').checked`));
 await evaluate(`document.getElementById('survey-reminder').checked=true; document.getElementById('survey-reminder').dispatchEvent(new Event('change')); void 0`);
 await until(async()=>(await state()).automation.surveySettings.reminder);
 check('turning on the independent deadline option leaves opening off and makes zero requests',
  (await state()).automation.surveySettings.mode==='off'&&requests.length===beforeSurveySettings);
 check('trusted IPC rejects unknown survey modes',!(await evaluate(`window.doctorGlean.surveySettings({mode:'other',delay:60,reminder:true})`)).ok);
 await evaluate(`window.doctorGlean.surveySettings({mode:'off',delay:60,reminder:false})`);
 await evaluate(`document.getElementById('tab-sites').click();void 0`);
 check('site controls are visible from the account tab',await evaluate(`document.querySelector('#sites button').getClientRects().length>0`));
 const hanmiSelect=`document.querySelector('#sites input[data-site="hmp"]')`;
 const hanmiOpen=`${hanmiSelect}.closest('.site').querySelector('.site-actions button')`;
 control.focus();control.webContents.focus();
 await evaluate(`${hanmiSelect}.focus();void 0`);
 for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Tab'});
 await until(()=>evaluate(`document.activeElement===${hanmiOpen}`));
 const beforeFocusRefresh=requests.length;
 await evaluate(`document.activeElement.dataset.focusTest='old';window.doctorGlean.selectSites(${JSON.stringify(catalogChoices(initial))})`);
 await until(()=>evaluate(`!document.querySelector('[data-focus-test]')`));
 check('keyboard focus remains on the Hanmi open button after a full site-list refresh with no new requests',
  await evaluate(`document.activeElement===${hanmiOpen}`)&&requests.length===beforeFocusRefresh);
 await evaluate('[...document.querySelectorAll("#sites button")].find(b=>b.textContent==="계정 저장·복구").click()');
 check('account settings open in the local control dialog',await evaluate('document.querySelector("#credential-dialog").open'));
 await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
 writeFileSync(new URL('../verification/account-settings-'+edition.id+'.png',import.meta.url),(await control.webContents.capturePage()).toPNG());
 check('Linux cannot fall back to plaintext account storage',!initial.credentials.vault.available&&initial.credentials.vault.backend==='unavailable'&&await evaluate('document.querySelector("#credential-save").disabled'));
 check('unavailable account storage offers no editable credential or new recovery consent fields',
  await evaluate('document.getElementById("credential-form").hidden&&["credential-id","credential-password","credential-new-automatic"].every(id=>document.getElementById(id).disabled)'));
 await evaluate('document.querySelector("#credential-id").value="SYNTHETIC_ACCOUNT";document.querySelector("#credential-password").value="SYNTHETIC_PASSWORD";document.querySelector("#credential-close").click()');
 check('closing account settings clears both fields',await evaluate('document.querySelector("#credential-id").value===""&&document.querySelector("#credential-password").value===""'));
 await evaluate(`document.getElementById('tab-agenda').focus();document.getElementById('tab-agenda').click();void 0`);
 const protectedSave=await evaluate('window.doctorGlean.saveCredential("hmp","SYNTHETIC_ACCOUNT","SYNTHETIC_PASSWORD",true)');
 check('credential IPC refuses save when Windows protection is unavailable',!protectedSave.ok&&protectedSave.status==='storage_unavailable'&&!existsSync(join(dataDirectory,'credentials-v1.json')));
 check('untrusted credential site names are rejected',(await evaluate('window.doctorGlean.recoverCredential("__proto__")')).ok===false);
 for(const id of ['whodadoc','dtalks','hmp']){
  const prior=new Set(BrowserWindow.getAllWindows());
  check(id+' open action acknowledged',(await evaluate(`window.doctorGlean.openSite(${JSON.stringify(id)})`)).ok);
  const window=await until(()=>BrowserWindow.getAllWindows().find(w=>!prior.has(w)));
  check(id+' manual window is visible before login',window.isVisible());
  if(id==='dtalks'){
   await until(()=>window.webContents.executeJavaScript('!!document.querySelector("input[type=password]")'));
   check('a failed Dtalks catalog automatically opens only its fixed login screen',window.webContents.getURL()==='https://www.dtalks.kr/login.do');
   modes.dtalks='all-error';await evaluate('window.doctorGlean.openLogin("dtalks")');
   await until(()=>window.webContents.executeJavaScript('document.body?.innerText.includes("사이트를 열지 못했어요")'));
   check('failed catalog and login keep a visible retry window',window.isVisible());
   modes.dtalks='entry-error';await evaluate('window.doctorGlean.openLogin("dtalks")');
   await until(()=>window.webContents.executeJavaScript('!!document.querySelector("input[type=password]")'));
   check('fixed Dtalks login entry still recovers after both targets failed',window.webContents.getURL()==='https://www.dtalks.kr/login.do');
  }else if(id==='whodadoc'){
   await until(()=>window.webContents.executeJavaScript('!!document.querySelector("input[type=password]")'));
   window.minimize();await evaluate('window.doctorGlean.openSite("whodadoc")');
   check('reopening a minimized Whodadoc window restores it',!window.isMinimized()&&window.isVisible());
  }else{
   await until(()=>window.webContents.executeJavaScript('!!document.querySelector("input[type=password]")'));
   const item=windowMenus.get(window).getMenuItemById('open-login');
   check('HMP manual login menu has a real fixed credential entry',item.enabled===true);
   item.click();await until(()=>window.webContents.getURL()==='https://www.hmp.co.kr/login/loginForm.hm');
   check('HMP native login menu navigates without a global runtime fault',window.isVisible());
  }
  check(id+' window offers visible login actions',window.isMenuBarVisible());
  window.close();await until(async()=>!(await state()).sites.find(s=>s.id===id).open);
  if(id==='hmp'){assert.doesNotThrow(()=>windowMenus.get(window).getMenuItemById('open-login').click());check('late native menu callbacks do nothing after their window closes',window.isDestroyed());}
 }
 if(edition.developer){
  check('developer recorder starts disabled',!(await evaluate('window.doctorGleanDeveloper.status()')).enabled);
  await evaluate('window.doctorGleanDeveloper.export()');
  const disabled=JSON.parse(readFileSync(developerReport,'utf8'));
  check('disabled recorder export still includes current site and browser diagnostics',disabled.events.length===0&&disabled.currentState.siteSessions.length===10&&disabled.currentState.browserEvents.some(e=>e.site==='dtalks'&&e.kind==='document_load_failed'));
  check('disabled export does not contain session values or URLs',!/https:|synthetic-login|outside.example/.test(JSON.stringify(disabled)));
  check('developer opt-in succeeds',(await evaluate('window.doctorGleanDeveloper.setEnabled(true)')).ok);
 }else check('distribution creates no developer diagnostic journal',!existsSync(join(dataDirectory,'developer-diagnostics-v1.json')));
 for(const id of ['doctorville','keymedi']){
  await evaluate(`window.doctorGlean.openSite(${JSON.stringify(id)})`);
  const window=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control&&w.webContents.getURL().includes(id==='doctorville'?'doctorville.co.kr':'keymedi.com')));
  await until(()=>window.webContents.executeJavaScript('!!document.getElementById("synthetic-login")'));
  const powers=await window.webContents.executeJavaScript('({node:typeof require,bridge:typeof doctorGlean,process:typeof process})');
  check(id+' website has no Node or app bridge',powers.node==='undefined'&&powers.bridge==='undefined'&&powers.process==='undefined');
  if(id==='doctorville'){
   await window.webContents.executeJavaScript('location.href="https://outside.example.invalid/"');await pause(100);
   check('manual site cannot navigate to an unrelated origin',window.webContents.getURL().includes('doctorville.co.kr'));
   await window.webContents.executeJavaScript('window.open("about:blank","synthetic-login-popup");void 0');
   const popup=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==window&&w!==control));
   check('blank named login popup is shown',popup.isVisible()&&popup.webContents.getURL()==='about:blank');
   const boundary=await popup.webContents.executeJavaScript('({node:typeof require,bridge:typeof doctorGlean})');
   check('blank login popup has no privileged bridge',boundary.node==='undefined'&&boundary.bridge==='undefined');
   await popup.webContents.executeJavaScript('location.href="https://outside.example.invalid/"');await pause(150);
   check('blank popup cannot escape to an unrelated origin',popup.webContents.getURL()==='about:blank');
   popup.close();await until(()=>popup.isDestroyed());
  }
  await window.webContents.executeJavaScript('document.getElementById("synthetic-login").click()');
  await until(()=>window.webContents.executeJavaScript('!document.querySelector("input[type=password]")'));
  await until(async()=>(await state()).sites.find(site=>site.id===id).session.login==='authenticated');
  check(id+' visible logout confirms login without reading a password',(await state()).sites.find(site=>site.id===id).session.login==='authenticated');
  if(id==='doctorville'){
   await evaluate('window.doctorGlean.openSite("keymedi")');
   check('finish login flushes the session and starts one-site query',(await evaluate('window.doctorGlean.finishLogin("doctorville")')).ok);
   await until(async()=>{const s=await state();return !s.collection.running&&s.results.doctorville?.events.length===1;});
   const finished=await state();
   check('finishing Doctorville leaves another manual login window open',finished.sites.find(s=>s.id==='keymedi').open&&!finished.sites.find(s=>s.id==='doctorville').open);
   check('session storage acknowledgement is visible',finished.sites.find(s=>s.id==='doctorville').session.save==='flushed');
  }else{window.close();await until(async()=>!(await state()).sites.find(site=>site.id===id).open);}
 }
 await evaluate('window.doctorGlean.selectDaily([])');
 check('the former one-click unpause no longer enables earlier settings',
  !(await evaluate('window.doctorGlean.setPaused(false)')).ok&&(await state()).paused);
 await evaluate("document.getElementById('tab-automation').click();document.getElementById('resume').click()");
 check('status-only button describes its wider read scope before any tasks are checked',
  await evaluate(`document.querySelector('#daily-check').getAttribute('aria-describedby')==='daily-scope'&&
   !document.querySelector('#daily-selection input:checked')&&
   /선택과 관계없이.*출석·캡슐·퀴즈.*브랜드관은 제외.*제출하지 않아요/.test(document.querySelector('#daily-scope').textContent)`));
 check('resume starts empty and explicitly labels notice sites',await evaluate(`
  document.getElementById('resume-dialog').open&&document.getElementById('resume-apply').disabled&&
  document.querySelectorAll('#resume-choices input:checked').length===0&&document.querySelectorAll('#resume-choices .warning').length===2`));
 const prompt=dialog.showMessageBox,risks=[];
 try{
  dialog.showMessageBox=async(owner,options)=>{risks.push(options);return {response:risks.length===1?0:1};};
  await evaluate(`for(const key of ['doctorville:catalog','keymedi:catalog'])document.querySelector('#resume-choices input[value="'+key+'"]').click();
   document.getElementById('resume-apply').click()`);
  await until(async()=>risks.length===1&&await evaluate("!document.getElementById('resume-apply').disabled"));
  check('declining the native warning preserves full stop',risks[0].defaultId===0&&risks[0].cancelId===0&&
   ['닥터빌','키메디','포인트 회수'].every(v=>risks[0].detail.includes(v))&&(await state()).paused);
  await evaluate("document.getElementById('resume-apply').click()");
  await until(async()=>!(await state()).paused);
  check('confirmation grants just the selected catalog operations',risks.length===2&&
    (await state()).resume.active.join(',')==='doctorville:catalog,keymedi:catalog');
 }finally{dialog.showMessageBox=prompt;}
 await evaluate("document.getElementById('tab-agenda').click()");
 const requestsBeforeQuick=requests.length;
 await until(()=>evaluate("document.querySelector('#quick-scope').textContent.includes('키메디')"));
 check('quick button describes the two resumed catalogs before the click without implying a claim',
  await evaluate(`(()=>{
   const info=document.querySelector('#quick-scope'),quick=document.querySelector('#quick');
   return info.getClientRects().length>0&&quick.getAttribute('aria-describedby')===info.id&&
    quick.title===info.textContent&&/강의 조회.*닥터빌.*키메디/.test(info.textContent)&&!/수령|로그인/.test(info.textContent);
  })()`));
 await evaluate("document.querySelector('#quick').click()");
 await until(()=>requests.slice(requestsBeforeQuick).some(r=>r.site==='keymedi'));
 const done=await until(async()=>{const s=await state();return !s.collection.running&&s.collection.reason==='finished'&&!s.pendingQueries.length&&s.results.doctorville&&s.results.keymedi?s:null;},40_000);
 check('user quick button starts the selected query after acceptance',done.date===today&&!done.paused);
 await evaluate('window.doctorGlean.setPaused(true)');
 await evaluate(`window.doctorGlean.selectDaily(${JSON.stringify(initial.options.dailyKeys)})`);
 for(const id of ['doctorville','keymedi']){
  check(id+' login session shared with hidden reader',done.results[id].events.length===1);
  check(id+' only selected day collected',done.results[id].events.every(row=>row.date===today));
 }
 check('Keymedi requires P/M reward',done.results.keymedi.events[0].title==='합성 키메디 강의 1');
 await until(()=>evaluate(`document.querySelectorAll('#lectures article').length===2`));
 await until(()=>evaluate(`document.getElementById('run-state').textContent==='자동 실행 중지'`));
 check('the paused agenda no longer announces a running quick check after completion',
  await evaluate(`!document.getElementById('message').textContent.includes('오늘 확인을 시작')`));
 control.setContentSize(780,760);
 await pause(150);
 const layout=await evaluate(`({
  times:[...document.querySelectorAll('.agenda-time time')].map(e=>e.textContent),
  rows:[...document.querySelectorAll('.agenda-row')].map(e=>({top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom})),
  height:innerHeight
 })`);
 writeFileSync(new URL('../verification/agenda-'+edition.id+'.png',import.meta.url),(await control.webContents.capturePage()).toPNG());
 const expectedTimes=[...new Set(['doctorville','keymedi'].flatMap(id=>done.results[id].events.map(e=>e.time)))].sort();
 check('default viewport shows both lectures together under their start times '+JSON.stringify(layout),
  JSON.stringify(layout.times)===JSON.stringify(expectedTimes)&&layout.rows.length===2&&
  layout.rows.every(row=>row.top>0&&row.bottom<layout.height)&&layout.rows[0].top<layout.height/2);
 control.setContentSize(600,500);
 await pause(150);
 const narrow=await evaluate(`({width:document.documentElement.clientWidth, contentWidth:document.documentElement.scrollWidth, height:innerHeight,
  firstLectureBottom:document.querySelector('#lectures .agenda-row').getBoundingClientRect().bottom})`);
 check('minimum viewport has no horizontal overflow and keeps a lecture in view '+JSON.stringify(narrow),
  narrow.contentWidth===narrow.width&&narrow.firstLectureBottom<narrow.height);
 check('both day buttons flank the native date picker at minimum width',await evaluate(`(()=>{
  const [prev,input,next]=['previous-day','query-date','next-day'].map(id=>document.getElementById(id).getBoundingClientRect());
  return prev.width>=32&&next.width>=32&&prev.right<=input.left&&next.left>=input.right&&
   Math.abs(prev.top-input.top)<1&&Math.abs(next.top-input.top)<1;
 })()`));
 writeFileSync(new URL('../verification/agenda-narrow-'+edition.id+'.png',import.meta.url),(await control.webContents.capturePage()).toPNG());
 control.setContentSize(780,760);
 await evaluate(`window.doctorGlean.setDate(${JSON.stringify(tomorrow)})`);
 await until(()=>evaluate(`document.querySelector('#schedule-title').textContent==='선택일 강의'`));
 check('an unread date does not inherit a completed query from today',await evaluate(`(()=>{
  const status=document.getElementById('progress').textContent;
  return status.includes('미조회 2곳')&&!status.includes('조회 종료')&&!document.getElementById('message').textContent.includes('강의 조회를 마쳤어요');
 })()`));
 check('the memo option stays hidden for a date without a saved memo',
  await evaluate('document.getElementById("copy-memo-option").hidden'));
 const copyMarker='SYNTHETIC_CLIPBOARD_BEFORE_DATE_CHANGE';
 await clipboard.writeText(copyMarker);
 const staleCopy=await evaluate(`window.doctorGlean.copySchedule(${JSON.stringify(today)})`);
 const undatedCopy=await evaluate('window.doctorGlean.copySchedule()');
 check('a stale or missing agenda date cannot overwrite the clipboard',
  [staleCopy,undatedCopy].every(reply=>reply.ok===false&&reply.reason==='invalid_date')&&(await clipboard.readText())===copyMarker);
 const beforeStaleQuery=requests.length;
 const staleQueries=await Promise.all([collect(today),collectSite('hmp',today),collect(),collectSite('doctorville')]);
 check('neither a stale nor a missing agenda date can start a site or batch query',
  staleQueries.every(reply=>!reply.ok&&reply.reason==='invalid_date')&&requests.length===beforeStaleQuery&&!(await state()).scheduleUpdating);
 check('Today immediately blocks copying until the agenda refreshes',await evaluate(`
  document.getElementById('today').click();document.getElementById('copy').disabled`));
 await until(()=>evaluate(`document.querySelector('#schedule-title').textContent==='오늘 강의'`));
 check('Today button restores the selected Korean date and cached lectures',await until(()=>evaluate(`
  document.getElementById('query-date').value===${JSON.stringify(today)} && document.querySelectorAll('#lectures article').length===2`)));

 // In this temporary Linux profile the vault is empty. A successful remove
 // still advances the real per-site account generation through the IPC.
 const beforeAccountChange=requests.length;
 delayedCatalog=Promise.withResolvers();
 try{
  await collect(today);
  await until(()=>delayedCatalog.waiting);
  await checkCopyHeld('running');
  await clipboard.writeText(copyMarker);
  check('the second account changes while the first site still owns the catalog',
   (await state()).collection.site==='doctorville'&&(await evaluate('window.doctorGlean.removeCredential("keymedi")')).ok);
 }finally{delayedCatalog.resolve();delayedCatalog=undefined;}
 const changedAccount=await until(async()=>{const s=await state();return !s.collection.running&&!s.pendingQueries.length?s:null;});
 check('a prior manual batch does not open or read Keymedi under a different account',
  changedAccount.results.keymedi.reason==='cancelled'&&changedAccount.results.keymedi.stale&&
  requests.slice(beforeAccountChange).some(row=>row.site==='doctorville')&&
  !requests.slice(beforeAccountChange).some(row=>row.site==='keymedi'));
 // Hold the first response until the second window has actually loaded. A
 // finish request during its first navigation is intentionally rejected.
 delayedCatalog=Promise.withResolvers();
 try{
  await collect(today);
  await until(()=>delayedCatalog.waiting);
  await evaluate('window.doctorGlean.openSite("keymedi")');
  await until(async()=>{
   const site=(await state()).sites.find(row=>row.id==='keymedi');
   return site.open&&site.session.load==='ready'&&site.session.login==='authenticated';
  });
  check('opening another login window does not cancel an ongoing site query',(await state()).collection.running&&(await state()).collection.site==='doctorville');
  const finished=await evaluate('window.doctorGlean.finishLogin("keymedi")');
  check('finishing another login queues its query instead of cancelling the owner',finished.ok&&finished.queryStarted&&(await state()).pendingQueries.some(row=>row.site==='keymedi'));
 }finally{delayedCatalog.resolve();delayedCatalog=undefined;}
 await until(async()=>{const s=await state();return !s.collection.running&&!s.pendingQueries.length&&s.results.keymedi?.events.length===1;},40000);
 check('queued login query completes after the original query',(await state()).collection.reason==='finished');
 await pause(250);
 control.setSize(800,1320);await pause(250);
 await control.webContents.executeJavaScript('window.scrollTo(0,0)');
 writeFileSync(new URL('../verification/catalog-preview-'+edition.id+'.png',import.meta.url),(await control.webContents.capturePage()).toPNG());
 await evaluate('document.getElementById("copy").click();void 0');
 await until(async()=>(await clipboard.readText())!==copyMarker);
 check('real clipboard receives compact schedule',(await clipboard.readText()).includes(syntheticClock.replace(':','')+' 닥빌 키메'));
 check('the rendered date supplies its own saved memo',(await clipboard.readText()).endsWith('메모: SYNTHETIC_LOCAL_MEMO_EDIT'));
 check('clipboard starts with today’s confirmed answers',(await clipboard.readText()).startsWith('닥터빌 퀴즈 정답 2, 1, 3\n\n$ '));
 check('copy omits deselected sites',!(await clipboard.readText()).includes('미확인: 한미'));
 const withMemo=await clipboard.readText();
 check('the saved memo is visibly included by default',await evaluate(
  '!document.getElementById("copy-memo-option").hidden&&document.getElementById("copy-memo").checked'));
 await evaluate('document.getElementById("copy-memo").click();document.getElementById("copy").click()');
 await until(async()=>(await clipboard.readText())!==withMemo);
 const withoutMemo=await clipboard.readText();
 check('excluding a saved memo preserves the date, quiz and every schedule line',
  withoutMemo===withMemo.split('\n\n메모: ')[0]&&(await state()).options.memos[today]==='SYNTHETIC_LOCAL_MEMO_EDIT');
 const obsolete=await evaluate(`window.doctorGlean.copySchedule(${JSON.stringify(today)},'SYNTHETIC_LOCAL_MEMO')`);
 check('an old or arbitrary memo cannot replace the clipboard',
  !obsolete.ok&&obsolete.reason==='memo_changed'&&(await clipboard.readText())===withoutMemo);
 await evaluate('document.getElementById("copy-memo").click()');
 modes.doctorville='entry-ready';
 const entryBefore=(await state()).automation.entries.find(row=>row.key===seededKey);
 const entryScope=async()=>(await state()).automation.entries.find(row=>row.key===seededKey).actions.scope;
 const preflightEntry=scope=>evaluate('window.doctorGlean.preflightEntry('+JSON.stringify(seededKey)+','+JSON.stringify(scope)+')');
 const requestEntry=(scope,readOnly)=>evaluate('window.doctorGlean.requestRegistration("entry",'+JSON.stringify(seededKey)+','+JSON.stringify(scope)+','+readOnly+')');
 const oldScope=await entryScope(),beforeEntryAccountChange=requests.length;
 await evaluate('window.doctorGlean.removeCredential("doctorville")');
 check('stale entry actions cannot load a new account or submit a registration',
  oldScope!==await entryScope()&&(await preflightEntry(oldScope)).reason==='entry_changed'&&
  (await requestEntry(oldScope,false)).reason==='entry_changed'&&requests.length===beforeEntryAccountChange&&BrowserWindow.getAllWindows().length===1);
 const preflight=await preflightEntry(await entryScope());
 const checked=(await state()).automation.entries.find(row=>row.key===seededKey);
 check('real control IPC provides a read-only entry preflight',preflight.ok&&checked.preflight?.status==='complete'&&!checked.preflight.attempted);
 check('preflight preserves the reservation and never dispatches its provider button',checked.status===entryBefore.status&&checked.attempts.length===0&&requests.every(request=>request.method==='GET'));
 check('control shows entry evidence and the read-only inspection result',await evaluate('document.getElementById("entry-results").textContent.includes("실제 클릭 없음")'));
 check('control shows the previous and verified start without replacing execution evidence',await evaluate('document.getElementById("entry-results").textContent.includes("23:40 → 23:50 · 예약 갱신")'));
 modes.doctorville='login';await preflightEntry(await entryScope());
 check('preflight reports login need without credential submission',(await state()).automation.entries.find(row=>row.key===seededKey).preflight.status==='login'&&requests.every(request=>request.method==='GET'));
 modes.doctorville='normal';
 check('control separates retained clicks from this app session',await evaluate('document.getElementById("entry-results").textContent.includes("이번 프로그램 실행 후 PC 클릭 0회 · 시작 전 기록 5회")'));
 {
  const before=(await state()).automation,original=before.entries.find(job=>job.key===seededKey).preflight;
  const firstRequest=requests.length;
  delayedCatalog=Promise.withResolvers();
  const pending=preflightEntry(await entryScope());
  try{
   await until(()=>delayedCatalog.waiting);
   await evaluate('window.doctorGlean.setEntrySites([])');
  }finally{delayedCatalog.resolve();delayedCatalog=undefined;}
  const response=await pending;
  await until(()=>evaluate(`[...document.querySelectorAll('#entry-results button')].some(b=>b.textContent==='사전 검사 · 클릭 없음'&&!b.disabled)`));
  const changed=await state(),job=changed.automation.entries.find(row=>row.key===seededKey);
  check('deselection during a pending inspection preserves the last receipt without any dispatch',
   !response.ok&&response.reason==='cancelled'&&job.preflight.checkedAt===original.checkedAt&&job.preflight.status==='login'&&
   job.status==='reserved'&&!job.entryAttempted&&requests.slice(firstRequest).every(row=>row.method==='GET'));
  check('no selected sites disables batch inspection while leaving direct inspection available',
   !changed.automation.automaticEntrySites.length&&await evaluate(`[...document.querySelectorAll('#entry-results button')].some(b=>b.textContent.startsWith('예정 예약 일괄')&&b.disabled)`));
  await evaluate('window.doctorGlean.setEntrySites('+JSON.stringify(before.automaticEntrySites)+')');
 }
 const batchResult=await evaluate('window.doctorGlean.preflightUpcoming()');
 check('batch inspection IPC and visible action remain read-only',batchResult.ok&&(await state()).automation.preflight.running===false&&requests.every(r=>r.method==='GET')&&await evaluate('document.getElementById("entry-results").textContent.includes("예정 예약 일괄 사전 검사")'));
 check('batch UI distinguishes processed counts from eligibility outcomes',await evaluate('document.getElementById("entry-results").textContent.includes("버튼 확인")&&document.getElementById("entry-results").textContent.includes("로그인 필요")'));
 const beforeReportRequests=requests.length;
 const frozenReport=await evaluate('window.doctorGlean.previewReport()');
 check('report preview exposes the sanitized bytes before export',typeof frozenReport.text==='string'&&!frozenReport.text.includes('SYNTHETIC_LOCAL_MEMO'));
 await evaluate(`window.doctorGlean.exportReport(${JSON.stringify(frozenReport.token)})`);
 const diagnostic=readFileSync(report,'utf8');
 check('report save matches the preview byte for byte',diagnostic===frozenReport.text);
 check('ordinary error reports add opt-in entry evidence only in developer builds',edition.developer?Array.isArray(JSON.parse(diagnostic).entryJournal?.records):!Object.hasOwn(JSON.parse(diagnostic),'entryJournal'));
 check('report omits raw session, URLs and lecture titles',!/synthetic-login|https:|합성 .*강의/.test(diagnostic));
 check('report includes bounded collection counts',JSON.parse(diagnostic).sites.length===2);
 const recent=JSON.parse(diagnostic).recentActivity;
 const [latest,previous]=recent.days;
 check('report retains both Korea calendar days with previous catalog, daily, entry and survey results',
  latest.date===today&&previous.date===yesterday&&previous.sites[0]?.eventCount===1&&previous.daily['doctorville:attendance']?.status==='complete'&&
  previous.entries[0]?.receipt?.navigationObserved===true&&previous.entries[0]?.doctorvilleArrival==='waiting_room'&&previous.surveys.length===1);
 check('report includes only sanitized recent results and does not make a request',
  recent.surveySettings.mode==='off'&&recent.surveySettings.reminder===false&&requests.length===beforeReportRequests&&
  !JSON.stringify(recent).includes(seededStore.entryKey(previousLecture))&&!JSON.stringify(recent).includes('seminarId'));
 check('blocked navigation is diagnosable without its URL',JSON.parse(diagnostic).browserEvents.some(row=>row.kind==='navigation_blocked')&&!diagnostic.includes('outside.example.invalid'));
 if(edition.developer){
  const policies=await evaluate('window.doctorGleanDeveloper.policyCheck()');
  check('developer policy probe remains an offline check',policies.scope==='offline_policy'&&policies.checks.every(row=>row.passed));
  await evaluate('window.doctorGleanDeveloper.export()');
  const exported=JSON.parse(readFileSync(developerReport,'utf8'));
  check('developer opt-in records collection milestones',exported.events.some(row=>row.area==='collection'));
  check('developer opt-in also records the entry preflight timeline',exported.events.some(row=>row.area==='automation'&&row.phase==='preflight'&&row.readOnly===true));
  check('developer journal excludes URLs and lecture titles',!/https:|합성 .*강의|outside.example.invalid|synthetic-login/.test(JSON.stringify(exported)));
  const records=await evaluate('window.doctorGleanDeveloper.entryList()');
  check('real preflight callbacks produce bounded PC-owned entry records',records.records.length>0&&exported.entryJournal.records.some(r=>r.kind==='preflight'&&r.events.some(e=>e.stage==='page_finished')&&r.events.some(e=>e.stage==='work_finished')));
  const selected=records.records[0].executionId;
  const preview=await evaluate('window.doctorGleanDeveloper.entryPreview('+JSON.stringify(selected)+')');
  const saved=await evaluate('window.doctorGleanDeveloper.entrySave('+JSON.stringify(preview.token)+')'),copied=await evaluate('window.doctorGleanDeveloper.entryCopy('+JSON.stringify(preview.token)+')');
  check('native focus save and copy acknowledge their frozen token',saved.ok&&copied.ok);
  check('native file matches the frozen selected preview bytes',readFileSync(entryReport,'utf8')===preview.text);
  check('native clipboard matches the frozen selected preview bytes',await clipboard.readText()===preview.text);
  check('selected preview contains exactly the chosen execution',JSON.parse(preview.text).recordCount===1&&JSON.parse(preview.text).records[0].executionId===selected);
  check('focus report exports no internal key or unselected activity',!preview.text.includes(seededKey)&&!preview.text.includes('currentState')&&!preview.text.includes('https:'));
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="회차 목록 새로고침").click()');await until(()=>evaluate('document.querySelector("#entry-report-select").options.length>0'));
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="선택 회차 미리보기").click()');await until(()=>evaluate('document.querySelector("#entry-report-preview").value.length>0'));
  check('developer UI presents sanitized text before enabling focus export',await evaluate('document.querySelector("#entry-report-preview").readOnly&&[...document.querySelectorAll("button")].find(b=>b.textContent==="미리본 보고서 저장").disabled===false'));
  check('a developer selection change immediately clears the preview and disables exports',await evaluate(`(()=>{
   const select=document.getElementById('entry-report-select');
   select.selectedIndex=-1;select.dispatchEvent(new Event('change'));
   const locked=label=>[...document.querySelectorAll('button')].find(button=>button.textContent===label).disabled;
   return !document.getElementById('entry-report-preview').value&&!document.getElementById('entry-report-summary').textContent&&
    locked('미리본 보고서 저장')&&locked('미리본 보고서 복사');
  })()`));
 }else check('distribution report has no developer recorder state',!Object.hasOwn(JSON.parse(diagnostic),'developerDiagnostics'));
 check('single-site catalog action rejects arbitrary destinations',!(await collectSite('https://outside.example.invalid',today)).ok);
 const beforeDtalks=await state();modes.dtalks='calendar';
 await collectSite('dtalks',today);
 const dtalksDone=await until(async()=>{const s=await state();return !s.collection.running&&s.results.dtalks?.checkedAt?s:null;});
 check('real Dtalks calendar reader retains checked date evidence through storage and IPC',dtalksDone.results.dtalks.scope==='calendar_checked'&&dtalksDone.results.dtalks.inspection.calendarDate===today&&dtalksDone.results.dtalks.events.length===1);
 check('retrying one site does not change selection or rerun previously checked sites',JSON.stringify(dtalksDone.sites.filter(s=>s.selected).map(s=>s.id))===JSON.stringify(beforeDtalks.sites.filter(s=>s.selected).map(s=>s.id))&&dtalksDone.results.doctorville.checkedAt===beforeDtalks.results.doctorville.checkedAt&&dtalksDone.results.keymedi.checkedAt===beforeDtalks.results.keymedi.checkedAt);
 modes.doctorville='login';modes.keymedi='login';
 await collect(today);
 const failed=await until(async()=>{const s=await state();return !s.collection.running&&s.results.keymedi.status==='login'?s:null;});
 check('failed refresh keeps same-day cached rows',failed.results.doctorville.stale&&failed.results.keymedi.stale);
 check('failed login not rewritten as success',failed.results.keymedi.status==='login');
 await evaluate(`window.doctorGlean.setDate(${JSON.stringify(tomorrow)})`);
 check('date switch never shows another day cache',Object.keys((await state()).results).length===0);
 modes.doctorville='normal';modes.keymedi='normal';
 await evaluate('window.doctorGlean.setFeature("dailyClaim",true)');
 check('resume one daily task before a separate manual query',
  (await evaluate("window.doctorGlean.setPaused(false,['hmp:capsule'],"+(await state()).resume.epoch+")")).ok);
 await until(()=>evaluate("document.querySelector('#quick-scope').textContent.includes('한미 캡슐')"));
 check('one resumed capsule grant names its possible claim and no lecture lookup',
  await evaluate(`/수령 가능.*한미 캡슐/.test(document.querySelector('#quick').title)&&
   !document.querySelector('#quick-scope').textContent.includes('강의 조회')`));
 await collect(tomorrow);
 await until(async()=>{const s=await state();return s.collection.running;});
 await evaluate('window.doctorGlean.setFeature("dailyClaim",false)');
 const manualQuery=await state();
 check('retiring the last grant preserves the manual catalog request',manualQuery.paused&&manualQuery.collection.running);
 await evaluate('window.doctorGlean.cancelCollection()');
 await pause(1200);
 check('cancelled collection cannot become finished later',(await state()).collection.reason==='cancelled');
 check('hidden worker windows released',BrowserWindow.getAllWindows().length===1);
 modes.doctorville='application-catalog';
 await evaluate('window.doctorGlean.setDate('+JSON.stringify(today)+')');
 const listReadStart=requests.length,noticeStart=applicationNotices.length;
 let applicationsCheckedAt=0;
 for(let round=0;round<2;round++){
  const before=(await state()).results.doctorville?.checkedAt??0;
  await collectSite('doctorville',today);
  await until(async()=>{const s=await state();return !s.collection.running&&s.results.doctorville?.checkedAt>before;});
  if(round===0)applicationsCheckedAt=(await state()).doctorvilleApplicationsCheckedAt;
 }
 const doctorvilleReads=requests.slice(listReadStart).filter(r=>r.site==='doctorville');
 const reusedApplications=await state();
 check('Doctorville checks both pages initially and only the first on an unchanged second read',doctorvilleReads.length===3&&
  doctorvilleReads.filter(r=>r.page==='2').length===1&&doctorvilleReads.every(r=>r.method==='GET'&&r.path==='/seminar/main'));
 check('Doctorville first-page reuse keeps the selected-day scope and prior notification inventory',applicationsCheckedAt>0&&
  reusedApplications.results.doctorville.scope==='date_range_checked'&&reusedApplications.results.doctorville.events.length===1&&
  reusedApplications.doctorvilleApplicationsCheckedAt===applicationsCheckedAt&&applicationNotices.length===noticeStart+1&&
  JSON.stringify(reusedApplications.doctorvilleApplications.map(e=>[e.id,e.date]))===JSON.stringify([['91',later]]));
 const forcedBefore=requests.length;
 await evaluate('document.getElementById("doctorville-applications").open=true;document.getElementById("doctorville-applications-refresh").click()');
 await until(async()=>{const s=await state();return !s.collection.running&&s.doctorvilleApplicationsCheckedAt>applicationsCheckedAt;});
 check('Doctorville explicit refresh visits the next page without resending a notification',requests.slice(forcedBefore).filter(r=>r.site==='doctorville').map(r=>r.page).join(',')===',2'&&applicationNotices.length===noticeStart+1);
 const apply='document.querySelector("#doctorville-application-list button")';
 await until(()=>evaluate('!!('+apply+')'));
 check('Doctorville application rejects renderer-provided URLs without loading either site',!(await evaluate('window.doctorGlean.openDoctorvilleApplication("https://invalid.example/")')).ok);
 await evaluate('('+apply+').click()');
 const original=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control&&w.webContents.getURL().endsWith('seminarId=91')));
 check('Doctorville agenda opens the original unregistered detail and performs no submission',original.isVisible()&&registrationPostCount===0&&requests.slice(listReadStart).filter(r=>r.path==='/seminar/seminarDetail').length===1);
 original.close();await until(()=>BrowserWindow.getAllWindows().length===1);
 await evaluate('window.doctorGlean.setDate('+JSON.stringify(tomorrow)+')');
 control.close();check('closing control retains resident app',!control.isDestroyed());
 check('synthetic protocol only made catalog GET requests',requests.every(request=>request.method==='GET'));
 control.show();modes.doctorville='registration';await preflightEntry(await entryScope());
 await until(()=>evaluate('[...document.querySelectorAll("#entry-results button")].some(b=>b.textContent==="신청하기")'));
 check('missing registration exposes a real control action',(await state()).automation.entries.find(r=>r.key===seededKey).preflight.status==='not_registered');
 check('registration IPC rejects arbitrary targets before opening a provider',!(await evaluate('window.doctorGlean.requestRegistration("url","https://foreign.invalid/")')).ok&&registrationPostCount===0);
 const entryLedger=()=>existsSync(join(dataDirectory,'state-v1.json'))?readFileSync(join(dataDirectory,'state-v1.json'),'utf8'):null;
 const ledgerBeforeRegistration=entryLedger();
 const missingStatus=await requestEntry(await entryScope(),true);
 check('a status check without a previous receipt cannot apply even when an application is offered',
  missingStatus.status==='unconfirmed'&&registrationPostCount===0&&!(await state()).registration.entries[seededKey]);
 await evaluate('[...document.querySelectorAll("#entry-results button")].find(b=>b.textContent==="신청하기").click()');
 await until(async()=>{const s=await state();return !s.registration.active&&s.registration.entries[seededKey]?.state==='confirmed';});
 const applicationWindow=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control));
 check('explicit application is durable before exactly one native provider POST',registrationPostCount===1&&registrationDurable);
 check('application uses a visible isolated site window',applicationWindow.isVisible()&&await applicationWindow.webContents.executeJavaScript('typeof require==="undefined"&&typeof doctorGlean==="undefined"'));
 check('registration confirmation is not an entry click or a cleared attempt ledger',entryLedger()===ledgerBeforeRegistration&&!(await state()).automation.entries.find(r=>r.key===seededKey).entryAttempted);
 const checkedRegistration=await requestEntry(await entryScope(),true);
 check('the same application action becomes a read-only status check',checkedRegistration.status==='confirmed'&&registrationPostCount===1);
 const finishRegistration=windowMenus.get(applicationWindow).getMenuItemById('finish-registration');finishRegistration.click();
 await until(async()=>{const s=await state();return BrowserWindow.getAllWindows().length===1&&!s.collection.running&&!s.pendingQueries.length;});
 check('finishing a confirmed application preserves its reservation',registrationPostCount===1&&(await state()).automation.entries.find(r=>r.key===seededKey).status===entryBefore.status);
 check('registration state is scoped to this edition',existsSync(join(dataDirectory,'registration-attempts-v1.json')));
 modes.hmp='agenda';await evaluate('window.doctorGlean.setDate('+JSON.stringify(today)+')');await evaluate('window.doctorGlean.selectSites(["doctorville","keymedi","hmp"])');await collectSite('hmp',today);
 await until(async()=>{const s=await state();return !s.scheduleUpdating&&s.results.hmp?.events.length===2;},40000);
 await until(()=>evaluate('!document.getElementById("copy").disabled&&document.getElementById("lectures").textContent.includes("13:40")'));
 await evaluate('document.getElementById("copy").click()');
 const copiedStarts=await until(async()=>{const text=await clipboard.readText();return text.includes('한미(')?text:null;});
 check('the clipboard preserves both exact Hanmi starts from the rendered agenda',
  copiedStarts.includes('1240 한미(미신청)')&&copiedStarts.includes('1340 한미(미신청)')&&!copiedStarts.includes('1310 한미'));
 modes.hmp='registration';await collectSite('hmp',today);
 const hmpCatalog=await until(async()=>{const s=await state();return !s.collection.running&&s.results.hmp?.events.some(e=>e.registrationStatus==='not_registered')?s:null;},40000);
 const originalKey=hmpCatalog.registration.lectureKeys[hmpCatalog.results.hmp.events.find(e=>e.registrationStatus==='not_registered').id];
 const catalogFile=join(dataDirectory,'catalog-v1.json');
 const applicationButton='[...document.querySelectorAll("#lectures article")].find(row=>row.textContent.includes("합성 한미 신청 강의"))?.querySelector("button")';
 await until(()=>evaluate(applicationButton+'?.disabled===false'));
 const beforeDateEdit=requests.length;
 await evaluate(`(()=>{
  const input=document.getElementById('query-date');
  input.value='';input.dispatchEvent(new Event('change'));
  ${applicationButton}.click();
 })()`);
 check('a partial date edit cannot open an application for the previous date',
  await evaluate(applicationButton+'.disabled')&&requests.length===beforeDateEdit&&BrowserWindow.getAllWindows().length===1);
 await evaluate("document.getElementById('query-date').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
 check('restoring the same date restores the existing application control',
  await evaluate(applicationButton+'.disabled===false')&&(await state()).date===today);
 renameSync(catalogFile,catalogFile+'.old');mkdirSync(catalogFile);
 try{
  await collectSite('hmp',today);
  const failed=await until(async()=>{const s=await state();return !s.collection.running&&s.collection.reason==='storage_error'?s:null;},40000);
  await until(()=>evaluate(applicationButton+'?.disabled'));
  check('failed storage keeps previous HMP lectures visible without enabling an application',
   failed.results.hmp.stale&&failed.results.hmp.reason==='storage_error'&&failed.results.hmp.events.length===hmpCatalog.results.hmp.events.length);
  const before=requests.length,denied=await evaluate('window.doctorGlean.requestRegistration("catalog",'+JSON.stringify(originalKey)+')');
  check('an earlier HMP application key cannot open a page or send a request after a failed save',
   denied.reason==='registration_unavailable'&&requests.length===before&&hmpRegistrationPosts===0&&BrowserWindow.getAllWindows().length===1);
  await evaluate(`window.doctorGlean.copySchedule(${JSON.stringify(today)})`);
  check('copied schedule marks the previous HMP list as unconfirmed after a failed save',(await clipboard.readText()).includes('저장된 목록: 한미'));
 }finally{rmdirSync(catalogFile);renameSync(catalogFile+'.old',catalogFile);}
 await collectSite('hmp',today);
 await until(async()=>{const s=await state();return !s.collection.running&&!s.results.hmp.stale&&await evaluate(applicationButton+'?.disabled===false');},40000);
 const catalogOffer=async()=>{
  const s=await state(),event=s.results.hmp.events.find(e=>e.registrationStatus==='not_registered');
  return s.registration.lectureKeys[event.id];
 };
 const refreshedOffer=await catalogOffer(),beforeStaleOffer=requests.length;
 const requestOffer=key=>evaluate('window.doctorGlean.requestRegistration("catalog",'+JSON.stringify(key)+')');
 check('a replaced listing cannot use an earlier application button',
  refreshedOffer!==originalKey&&(await requestOffer(originalKey)).reason==='registration_unavailable');
 await evaluate('window.doctorGlean.removeCredential("hmp")');
 const currentOffer=await catalogOffer();
 check('the same listing under a new account rejects the old button before opening a page',
  currentOffer!==refreshedOffer&&(await requestOffer(refreshedOffer)).reason==='registration_unavailable'&&
  requests.length===beforeStaleOffer&&hmpRegistrationPosts===0&&BrowserWindow.getAllWindows().length===1);
 check('unregistered HMP catalog offers application before creating an entry reservation',!hmpCatalog.automation.entries.some(e=>e.site==='hmp'&&e.time==='23:59')&&await evaluate('[...document.querySelectorAll("#lectures article")].some(row=>row.textContent.includes("합성 한미 신청 강의")&&[...row.querySelectorAll("button")].some(b=>b.textContent==="신청하기"))'));
 await evaluate('window.doctorGlean.setFeature("entry",true)');
 // Keep the visible, unconfirmed application open, then stop during its
 // native close handler. A late flush cannot grant a new collection.
 modes.hmp='registration-offline';
 const offlineApplication=await requestOffer(currentOffer);
 const offlineWindow=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control));
 const cookies=offlineWindow.webContents.session.cookies,flush=cookies.flushStore;
 const started=Promise.withResolvers(),releaseFlush=Promise.withResolvers();
 cookies.flushStore=()=>{started.resolve();return releaseFlush.promise;};
 let beforeClose;
 try{
  offlineWindow.close();await started.promise;
  beforeClose=requests.length;
  await evaluate('window.doctorGlean.setPaused(true)');
 }finally{cookies.flushStore=flush;releaseFlush.resolve();}
 await until(()=>offlineWindow.isDestroyed());
 const afterClose=await state();
 check('a stop during registration close keeps the pending session flush from starting a new read',
  !offlineApplication.ok&&hmpRegistrationPosts===0&&!afterClose.collection.running&&!afterClose.pendingQueries.length&&requests.length===beforeClose);
 modes.hmp='registration';
 // A native close is asynchronous. The initial GET may complete before
 // cookies are flushed, but it must not cause a new application click.
 delayedApplication=Promise.withResolvers();
 const opening=requestOffer(await catalogOffer());
 const hold=Promise.withResolvers();
 let saving=false;
 try{
  await until(()=>delayedApplication.waiting);
  const pendingWindow=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control));
  cookies.flushStore=()=>{saving=true;return hold.promise;};
  pendingWindow.close();await until(()=>saving);
  delayedApplication.resolve();
  const stopped=await opening;
  check('closing a loading HMP application prevents the original button click before the native window is destroyed',
   stopped.reason==='cancelled'&&!pendingWindow.isDestroyed()&&hmpRegistrationPosts===0);
 }finally{cookies.flushStore=flush;hold.resolve();delayedApplication.resolve();delayedApplication=undefined;}
 await until(async()=>{const s=await state();return BrowserWindow.getAllWindows().length===1&&!s.collection.running&&!s.pendingQueries.length;});
 await evaluate('[...document.querySelectorAll("#lectures article")].find(row=>row.textContent.includes("합성 한미 신청 강의")).querySelector("button").click()');
 await until(async()=>{const s=await state();return !s.registration.active&&Object.values(s.registration.lectures).some(r=>r?.site==='hmp'&&r.state==='confirmed');});
 check('HMP catalog uses its fixed lecture identity and one durable original POST',hmpRegistrationPosts===1&&hmpRegistrationDurable);
 const hmpApplication=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control)),beforeFinish=requests.length;
 await hmpApplication.webContents.executeJavaScript('void window.open("about:blank")');
 const popup=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==control&&w!==hmpApplication));
 windowMenus.get(hmpApplication).getMenuItemById('finish-registration').click();
 await until(async()=>{const s=await state();return BrowserWindow.getAllWindows().length===1&&!s.collection.running&&!s.pendingQueries.length&&s.automation.entries.some(e=>e.site==='hmp'&&e.time==='23:59');},40000);
 check('fresh HMP enrollment creates a normal unattempted reservation without entering the lecture',(await state()).automation.entries.some(e=>e.site==='hmp'&&e.time==='23:59'&&e.status==='reserved'&&!e.entryAttempted)&&hmpRegistrationPosts===1);
 const followups=requests.slice(beforeFinish).filter(row=>row.site==='hmp');
 check('HMP enrollment waits for the last site popup to close before the catalog refresh',
  popup.isDestroyed()&&(await state()).results.hmp.reason!=='manual_view_open');
 check('finishing HMP registration makes one status read and one catalog read with no second submit',
  followups.length===2&&followups.every(row=>row.method==='GET')&&hmpRegistrationPosts===1);
 const nextEntry=(await state()).automation.entries.find(row=>row.site==='hmp'&&row.time==='23:59');
 const targetArgs=JSON.stringify(nextEntry.key)+','+JSON.stringify(nextEntry.actions.scope);
 const previousKey=JSON.stringify(seededStore.entryKey(historicalEvent));
 const beforeEdits=requests.length;
 check('reservation edits require the current target and cannot replace a recorded click or reset a pending job',
  !(await evaluate(`window.doctorGlean.cancelEntry(${previousKey},${JSON.stringify(nextEntry.actions.scope)})`)).ok&&
  !(await evaluate(`window.doctorGlean.cancelEntry(${JSON.stringify(nextEntry.key)})`)).ok&&
  !(await evaluate(`window.doctorGlean.retryEntry(${targetArgs})`)).ok);
 const manualRecord=`[...document.querySelectorAll('#entry-results article')].find(row=>row.textContent.includes('합성 한미 신청 강의'))`;
 await until(()=>evaluate(`!!${manualRecord}`));
 await evaluate(`[...${manualRecord}.querySelectorAll('button')].find(b=>b.textContent==='직접 입장했어요').click()`);
 await until(async()=>(await state()).automation.entries.find(row=>row.key===nextEntry.key)?.status==='manual_clicked');
 check('a delayed cancel leaves a newly recorded manual entry intact and makes no requests',
  !(await evaluate(`window.doctorGlean.cancelEntry(${targetArgs})`)).ok&&requests.length===beforeEdits&&
  (await state()).automation.entries.find(row=>row.key===nextEntry.key).status==='manual_clicked');
 await evaluate('window.doctorGlean.setFeature("entry",false)');
 // Exercise both stop controls on the temporary profile. A directory at the
 // destination rejects atomic replacement even on a privileged test runner.
 const trayStop=()=>trayMenu.items.find(item=>item.label==='전체 중지').click();
 const resumeHmp=async()=>evaluate("window.doctorGlean.setPaused(false,['hmp:catalog'],"+(await state()).resume.epoch+")");
 const decision=join(dataDirectory,'resume-selection-v1.json'),ledgerPath=join(dataDirectory,'state-v1.json');
 const savedPrompt=dialog.showMessageBox;
 try{
  const warnings=[];
  dialog.showMessageBox=async options=>{warnings.push(options);return {response:0};};
  for(const fromTray of [false,true]){
   check('HMP selection allowed without a risk prompt '+fromTray,(await resumeHmp()).ok&&warnings.length===0);
   check('an explicit new approval clears the previous stop marker '+fromTray,!existsSync(decision+'.paused'));
   const epoch=(await state()).resume.epoch;
   const files=[ledgerPath,decision];
   for(const path of files){renameSync(path,path+'.saved');mkdirSync(path);}
   try{
    if(fromTray)trayStop();
    else check('management IPC reports both failed writes',(await evaluate('window.doctorGlean.setPaused(true)')).reason==='pause_not_saved');
    const stopped=await state();
    check('locked stop files leave an independent empty stop marker '+fromTray,
     readFileSync(decision+'.paused').length===0);
    check('dual failure stops active work and warns of restart risk '+fromTray,stopped.paused&&!stopped.resume.active.length&&
     stopped.resume.epoch!==epoch&&warnings.length===1&&warnings.pop().detail.includes('다시 시작하면'));
    await until(()=>evaluate("document.querySelector('#pause-warning').getClientRects().length>0"));
    check('the stop warning persists outside the native dialog and blocks a fresh resume '+fromTray,
     stopped.resume.pauseSaveError==='pause_not_saved'&&(await resumeHmp()).reason==='pause_not_saved'&&
     await evaluate(`document.querySelector('#pause-warning').textContent.includes('다시 시작하면')&&
      document.querySelector('#resume').disabled&&document.querySelector('#run-state').textContent.includes('저장 오류')`));
   }finally{
    for(const path of files){rmdirSync(path);renameSync(path+'.saved',path);}
   }
   if(fromTray)trayStop();
   else await evaluate('window.doctorGlean.setPaused(true)');
   check('retry persists full stop and retires the old approval '+fromTray,
    JSON.parse(readFileSync(ledgerPath,'utf8')).paused&&JSON.parse(readFileSync(decision,'utf8')).keys.length===0);
   await until(()=>evaluate("document.querySelector('#pause-warning').hidden&&!document.querySelector('#resume').disabled"));
   check('successful stop retry clears the restart warning and leaves the marker until resume '+fromTray,
    !(await state()).resume.pauseSaveError&&existsSync(decision+'.paused'));
  }
  await evaluate('window.doctorGlean.setFeature("dailyClaim",true)');
  check('an enabled daily task can be selected alongside a catalog query',
   (await evaluate("window.doctorGlean.setPaused(false,['hmp:catalog','hmp:capsule'],"+(await state()).resume.epoch+")")).ok);
  await evaluate('window.doctorGlean.setFeature("dailyClaim",false)');
  await evaluate('window.doctorGlean.setFeature("dailyClaim",true)');
  const reduced=await state();
  check('restoring a feature does not restore its former approval in memory or on disk',
   !reduced.paused&&reduced.resume.active.join(',')==='hmp:catalog'&&JSON.parse(readFileSync(decision,'utf8')).keys.join(',')==='hmp:catalog');
  await evaluate('window.doctorGlean.setFeature("dailyClaim",false)');
  await evaluate('window.doctorGlean.selectSites(["doctorville","keymedi"])');
  check('removing the last active selection pauses automation and clears the saved decision',
   (await state()).paused&&JSON.parse(readFileSync(decision,'utf8')).keys.length===0);
  await evaluate('window.doctorGlean.selectSites(["doctorville","keymedi","hmp"])');
  for(const both of [false,true]){
   await evaluate('window.doctorGlean.setFeature("dailyClaim",true)');
   check('resume before a failed scope reduction '+both,
    (await evaluate("window.doctorGlean.setPaused(false,['hmp:catalog','hmp:capsule'],"+(await state()).resume.epoch+")")).ok);
   const files=both?[decision,ledgerPath]:[decision];
   for(const path of files){renameSync(path,path+'.saved');mkdirSync(path);}
   try{
    const saved=await evaluate('window.doctorGlean.setFeature("dailyClaim",false)');
    check('saved settings and a separate stop warning survive a failed decision write '+both,
     saved.ok&&!saved.state.automation.features.dailyClaim&&saved.state.paused&&!saved.state.resume.active.length&&warnings.length===1&&
     (both?warnings.pop().detail.includes('다시 시작하면'):warnings.pop().message.includes('재개 목록')));
   }finally{
    for(const path of files){rmdirSync(path);renameSync(path+'.saved',path);}
   }
   trayStop();
  }
  for(const change of ['hide','settings','restore','stop']){
   let answer;
   dialog.showMessageBox=()=>new Promise(resolve=>{answer=resolve;});
   const pending=evaluate("window.doctorGlean.setPaused(false,['doctorville:catalog','hmp:catalog'],"+(await state()).resume.epoch+")");
   await until(()=>answer);
   check('no concurrent resume during warning '+change,!(await resumeHmp()).ok);
   if(change==='hide'){control.hide();control.show();}
   if(change==='settings')await evaluate('window.doctorGlean.selectSites(["hmp","keymedi"])');
   if(change==='restore'){
    await evaluate('window.doctorGlean.selectSites(["hmp","keymedi"])');
    await evaluate('window.doctorGlean.selectSites(["doctorville","keymedi","hmp"])');
   }
   if(change==='stop')trayStop();
   answer({response:1});
   check('stale approval cannot resume mixed selection after '+change,!(await pending).ok&&(await state()).paused);
   if(change==='settings')await evaluate('window.doctorGlean.selectSites(["doctorville","keymedi","hmp"])');
  }
 }finally{dialog.showMessageBox=savedPrompt;}
 // Emit only the monitor event: the real fatal/default behavior is covered in
 // a separate Node subprocess, so the synthetic suite never hides a popup.
 const exceptionHandlers=process.listenerCount('uncaughtException'),rejectionHandlers=process.listenerCount('unhandledRejection');
 await evaluate('window.doctorGlean.openSite("doctorville")');
 const retainedManual=await until(()=>BrowserWindow.getAllWindows().find(window=>window!==control));
 check('HMP alone resumes after a new selection',
  (await evaluate(`window.doctorGlean.setPaused(false,['hmp:catalog'],${(await state()).resume.epoch})`)).ok&&!(await state()).paused);
 const beforeFault=JSON.parse(readFileSync(join(dataDirectory,'state-v1.json'),'utf8'));
 const fault=TypeError('SYNTHETIC_PRIVATE_ACCOUNT https://private.invalid/?token=SECRET');
 fault.stack='TypeError: private\n    at synthetic ('+pathToFileURL(join(application,'src/main.js')).href+':90:7)';
 process.emit('uncaughtExceptionMonitor',fault,'unhandledRejection');
 const afterFault=await state(),savedFault=JSON.parse(readFileSync(join(dataDirectory,'state-v1.json'),'utf8'));
 check('runtime monitoring pauses automatic dispatch durably and retains the manual window',afterFault.paused&&savedFault.paused&&!retainedManual.isDestroyed()&&retainedManual.isVisible());
 check('runtime fault handling preserves all external attempt records',JSON.stringify(beforeFault.jobs)===JSON.stringify(savedFault.jobs));
 check('runtime monitoring leaves default exception and rejection handlers intact',process.listenerCount('uncaughtException')===exceptionHandlers&&process.listenerCount('unhandledRejection')===rejectionHandlers);
 await evaluate('window.doctorGlean.exportReport()');
 const faultReport=JSON.parse(readFileSync(report,'utf8')),faultRows=faultReport.runtimeFaults.events;
 check('ordinary reports identify the safe fault kind and app source position',faultRows.length===1&&faultRows[0].origin==='unhandled_rejection'&&faultRows[0].code==='type_error'&&faultRows[0].source==='src/main.js'&&faultRows[0].line===90);
 check('fault reports omit private error text, absolute paths and URLs',!/SYNTHETIC_PRIVATE|private\.invalid|SECRET|file:|workspace|Users/.test(JSON.stringify(faultReport)));
 if(edition.developer){
  await evaluate('window.doctorGleanDeveloper.export()');
  const persistedFault=JSON.parse(readFileSync(developerReport,'utf8')).events.find(row=>row.phase==='fault');
  check('opt-in developer journal persists safe fault rows with execution version',persistedFault?.code==='type_error'&&persistedFault.appVersion===appMetadata.version&&persistedFault.source==='src/main.js');
 }else check('ordinary fault reporting creates no distribution developer journal',!existsSync(join(dataDirectory,'developer-diagnostics-v1.json')));
 await evaluate('window.doctorGlean.finishLogin("doctorville")');
 await evaluate('window.doctorGlean.cancelCollection()');
 await until(()=>BrowserWindow.getAllWindows().length===1);
 await weekendCases({application,temporary,check});
 check('weekend acceptance releases all synthetic provider windows',BrowserWindow.getAllWindows().length===1);
 await evaluate(`window.doctorGlean.setDate(${JSON.stringify(today)})`);
 await until(()=>evaluate(`document.getElementById('memo-date').dateTime===${JSON.stringify(today)}`));
 await evaluate(`(()=>{
  const input=document.getElementById('date-memo');
  input.value='SYNTHETIC_OVERNIGHT';input.dispatchEvent(new Event('input'));
 })()`);
 const beforeMidnight=requests.length;
 offset=kstInstant(tomorrow,'00:01')-wallClock();
 await until(()=>evaluate(`document.getElementById('query-date').min===${JSON.stringify(tomorrow)}`),5000);
 check('an idle control follows KST midnight without a focus change or site request',
  requests.length===beforeMidnight&&await evaluate(`document.getElementById('query-date').value===${JSON.stringify(tomorrow)} &&
   document.getElementById('memo-date').dateTime===${JSON.stringify(tomorrow)} &&
   document.getElementById('medigate-month').dateTime===${JSON.stringify(tomorrow.slice(0,7))}`));
 check('the new day starts without showing the previous preflight batch in the control or its report',
  !(await state()).automation.preflight&&
  !JSON.parse((await evaluate('window.doctorGlean.previewReport()')).text).automation.preflight&&
  await evaluate(`document.getElementById('entry-results').textContent.includes('예정 예약을 최대 40건')`));
 check('midnight keeps the expired memo available for copying without saving it',
  await evaluate(`document.getElementById('date-memo').value==='' && document.getElementById('save-memo').disabled &&
   !document.getElementById('expired-memo').hidden && document.getElementById('expired-memo-text').value==='SYNTHETIC_OVERNIGHT'`) &&
  (await state()).options.memos[today]!=='SYNTHETIC_OVERNIGHT');
 {
  // These failures intentionally make the automation store unusable until a restart.
  // Exercise each store independently in the two packaged control windows.
  await evaluate('window.doctorGlean.selectSites(["hmp"])');
  assert.equal((await resumeHmp()).ok,true);
  const broken=join(dataDirectory,edition.developer?'workflows-v1.json':'pc-options-v1.json');
  const previous=readFileSync(broken);
  let rejected;
  renameSync(broken,broken+'.saved');mkdirSync(broken);
  try{
   rejected=await evaluate(edition.developer?'window.doctorGlean.setFeature("dailyClaim",false)':
    `window.doctorGlean.saveMemo(${JSON.stringify(tomorrow)},"SYNTHETIC_REJECTED")`);
  }finally{rmdirSync(broken);renameSync(broken+'.saved',broken);}
  const stopped=await state();
  check('a failed settings write durably retires the current grant and preserves the previous data',
   rejected.reason==='automation_storage_error'&&stopped.paused&&stopped.automation.storageUnavailable&&
   !stopped.resume.active.length&&readFileSync(broken).equals(previous)&&
   JSON.parse(readFileSync(join(dataDirectory,'state-v1.json'),'utf8')).paused&&
   JSON.parse(readFileSync(join(dataDirectory,'resume-selection-v1.json'),'utf8')).keys.length===0);
  check('restoring file access cannot resume the failed process or silently grant the previous choice',
   (await resumeHmp()).reason==='automation_storage_error'&&(await state()).paused&&requests.length===beforeMidnight);
  await until(()=>evaluate(`document.getElementById('resume').disabled`),5000);
  check('storage failure guidance leaves the full stop action available',await evaluate(`
   !document.getElementById('stop').disabled&&document.getElementById('run-state').textContent.includes('저장 오류')&&
   document.getElementById('resume-summary').textContent.includes('전체 중지')`)&&
   (await evaluate('window.doctorGlean.setPaused(true)')).ok);
 }
 mkdirSync(new URL('../verification/',import.meta.url),{recursive:true});
 writeFileSync(resultFile,JSON.stringify({schemaVersion:1,edition:edition.id,version:appMetadata.version,runtime:{platform:process.platform,electron:process.versions.electron,chromium:process.versions.chrome},environment:'Linux Electron 45 with virtual X display and synthetic HTTPS',osSandboxVerified:false,windowsVerified:false,authenticatedProviderVerified:false,checks:checks.length,passed:checks,requests:requests.length},null,2)+'\n');
 console.log('ELECTRON_CATALOG_PASS:'+checks.length);
 clearTimeout(exitTimer);app.quit();
}catch(error){console.error('ELECTRON_CATALOG_FAIL:'+error.stack);clearTimeout(exitTimer);for(const window of BrowserWindow.getAllWindows())window.destroy();app.exit(1);}
finally{offset=0;Date.now=wallClock;}
app.on('quit',()=>{if(!process.env.DOCTOR_GLEAN_PC_TEST_APP_DATA)try{rmSync(temporary,{recursive:true,force:true});}catch{}});
}
run().catch(error=>{console.error('ELECTRON_CATALOG_FAIL:'+error.stack);app.exit(1);});
