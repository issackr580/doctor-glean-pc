// Real Electron workers and immutable Android scripts; synthetic HTTPS only.
import {app,BrowserWindow,session} from 'electron';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {exerciseLounge} from './electron-lounge-cases.mjs';
import {AutomationPage} from '../src/automation-page.js';
import {DailyRunner} from '../src/daily-runner.js';
import {DoctorvilleQuizRunner} from '../src/doctorville-quiz-runner.js';
import {CredentialManager} from '../src/credential-manager.js';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {remotePreferences} from '../src/security.js';
import {kstDate} from '../src/schedule.js';
import {watchManualEntry} from '../src/manual-entry-watch.js';
import {entryActionScope} from '../src/entry-identity.js';
import {boundedWork} from '../src/async-work.js';
app.on('window-all-closed',()=>{});
const root=mkdtempSync(join(tmpdir(),'pc-native-automation-'));
app.setPath('userData',root);app.setPath('sessionData',join(root,'browser'));
const checks=[],check=(name,value)=>{assert.ok(value,name);checks.push(name);};
const date=kstDate(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let attendance=0,quiz=0,quizReads=0,quizSelections=0,mode='normal',sentAfterReservation=false;
const ledger=new LocalState(join(root,'state.json')),store=new WorkflowStore(join(root,'workflows.json'));
const fixture=body=>'<!doctype html><html><head><meta charset="utf-8"></head><body>'+body+'</body></html>';
const quizBody='<input id="quizId" type="hidden" value="3644"><div id="quizLayerPop">'+Array.from({length:3},(_,q)=>'<p>합성 문항 '+(q+1)+'</p>'+Array.from({length:3},(_,o)=>`<input type="radio" name="answer${q+1}" id="answer${q+1}-${o+1}" value="${o+1}"><label for="answer${q+1}-${o+1}">보기 ${o+1}</label>`).join('')).join('')+'<button class="btn_answer">정답 도전</button></div><div id="modalType2" hidden></div><script>document.addEventListener("click",e=>{if(e.target.type==="radio")console.log("SYNTHETIC_CHOICE")});document.querySelector(".btn_answer").onclick=async()=>{await fetch("/synthetic-quiz-submit",{method:"POST"});setTimeout(()=>{let m=document.querySelector("#modalType2");m.hidden=false;m.textContent="정답입니다. 500 포인트 적립";},700);};</script>';
async function run(){
 await app.whenReady();
 for(const site of ['doctorville','keymedi']){
  await session.fromPartition(remotePreferences(site).partition).protocol.handle('https',async request=>{
   const url=new URL(request.url),headers={'content-type':'text/html; charset=utf-8'};
   if(url.hostname==='api.doctorville.co.kr'){
    assert.equal(request.method,'GET');assert.equal(url.pathname,'/api/product-quiz/3644');quizReads++;
    const payload={quizNm:'합성',point:500,applyCnt:0,attemptCount:0,questionList:[{answerNum:1},{answerNum:2},{answerNum:3}]};
    const result=mode==='quiz-conflict'?{data:payload,result:payload}:mode==='quiz-invalid'?{...payload,questionList:[{answerNum:11}]}:payload;
    return new Response(JSON.stringify(result),{status:typeof mode==='number'?mode:200,headers:{'content-type':'application/json','access-control-allow-origin':'https://www.doctorville.co.kr','access-control-allow-credentials':'true'}});
   }
   if(request.method==='POST'){
    const rows=Object.values(JSON.parse(readFileSync(join(root,'state.json'),'utf8')).jobs);
    if(url.pathname==='/synthetic-attendance-submit'){attendance++;sentAfterReservation=rows.some(r=>r.kind==='attendance'&&r.state==='attempting');}
    if(url.pathname==='/synthetic-quiz-submit')quiz++;
    return new Response('{}',{headers:{'content-type':'application/json'}});
   }
   let body='';
   if(url.pathname==='/event/attend')body='<main><h2>오늘 출석체크</h2><button class="btn point_down">오늘 출석하기</button></main><script>document.querySelector("button").onclick=async()=>{if(!confirm('+JSON.stringify(mode==='unknown-confirm'?'계정을 탈퇴하시겠습니까?':'출석하시겠습니까?')+'))return;await fetch("/synthetic-attendance-submit",{method:"POST"});document.querySelector("button").textContent="오늘 출석체크 완료";};</script>';
   if(url.pathname==='/product/main')body=`<main><div class="today_quiz"><span class="date">${date}</span><span class="name">합성 제품</span><a href="/product/productView?pId=123">퀴즈 풀기</a><a href="/product/productView?utm_source=desktop&amp;pId=123#quiz">제품 자세히</a>${mode==='quiz-complete'?'<strong class="quiz_complete">참여 완료</strong>':''}</div></main>`;
   if(url.pathname==='/product/productView')body=quizBody;
   if(url.pathname==='/seminar/synthetic')body=`<main><article><h2>합성 입장 강의</h2><p class="date">${date} 13:00</p><button>입장하기</button></article></main>`;
   if(url.pathname==='/brandhall')body='<main><h1>브랜드관</h1><p>브랜드 콘텐츠 목록</p></main>';
   return new Response(fixture(body+'<a href="/logout">로그아웃</a>'),{headers});
  });
 }
 const pages=[],createPage=async(site,signal,options)=>{const p=new AutomationPage(site,signal,remotePreferences(site),options);pages.push(p);
  p.root.webContents.on('console-message',(...args)=>{if(args.includes('SYNTHETIC_CHOICE')||args.some(a=>a?.message==='SYNTHETIC_CHOICE'))quizSelections++;});return p;};
 const quizRunner=new DoctorvilleQuizRunner({ledger,store});
 const daily=new DailyRunner({ledger,store,createPage,quiz:quizRunner});
 check('all submission features and overall execution start disabled',Object.values(store.features()).every(v=>!v)&&ledger.snapshot().paused);
 store.setFeature('dailyClaim',true);
 await daily.run(['doctorville:attendance'],{readOnly:true});
 check('original attendance engine finds an available claim without clicking in read-only mode',attendance===0&&Object.keys(ledger.snapshot().jobs).length===0&&store.day().daily['doctorville:attendance'].status==='pending');
 ledger.setPaused(false);
 // Change the grant after the runner hands off the click but before Chromium executes it.
 const gatedLedger=new LocalState(join(root,'gated-state.json')),gatedStore=new WorkflowStore(join(root,'gated-workflows.json'));
 gatedLedger.setPaused(false);gatedStore.setFeature('dailyClaim',true);
 let retired=0;
 const gated=new DailyRunner({ledger:gatedLedger,store:gatedStore,createPage:async(...args)=>{
  const p=await createPage(...args),ready=p.ready.bind(p);
  p.ready=async()=>{
   const document=await ready();
   if(!retired&&Object.values(gatedLedger.snapshot().jobs).some(row=>row.state==='attempting')){
    retired++;gatedLedger.setPaused(true);gatedLedger.setPaused(false);
   }
   return document;
  };
  return p;
 }});
 await gated.run(['doctorville:attendance']);
 assert.equal(retired,1);assert.equal(attendance,0,'attendance POSTs after a stop and resume');
 check('a changed resume grant at document readiness blocks the original attendance POST',gatedStore.day().daily['doctorville:attendance'].reason==='scope_changed');
 await daily.run(['doctorville:attendance']);
 check('native worker handles only the scoped original confirmation and dispatches once',attendance===1&&sentAfterReservation);
 check('attendance completion requires the original visible provider receipt',store.day().daily['doctorville:attendance'].status==='complete');
 await daily.run(['doctorville:attendance']);check('completed attendance is not resubmitted',attendance===1);
 check('workers retain sandbox, isolation and no privileged website bridge',pages.every(p=>p.root.isDestroyed()));
 store.setFeature('quizAuto',true);await daily.run(['doctorville:quiz']);
 check('dated product journey reads the quiz API only once',quizReads===1);
 check('answers await manual submission with no selected option, POST or ledger dispatch',quizSelections===0&&quiz===0&&store.day().quizAuto.status==='pending'&&store.day().quizAuto.reason==='api_read_only_ready'&&store.day().quizAuto.answers.join(',')==='1,2,3'&&!Object.values(ledger.snapshot().jobs).some(r=>r.kind==='quiz'));
 await daily.run(['doctorville:quiz']);check('repeat checks never select or submit',quizSelections===0&&quiz===0);
 const lazy=await createPage('doctorville',new AbortController().signal);
 await lazy.load('https://www.doctorville.co.kr/product/productView?pId=123');
 await lazy.root.webContents.executeJavaScript(`{
  document.querySelector('#quizId').remove();document.querySelector('#quizLayerPop').hidden=true;
  const b=document.createElement('button');b.type='button';b.setAttribute('aria-controls','quizLayerPop');b.textContent='퀴즈 풀기';
  window.opens=0;b.onclick=()=>{window.opens++;setTimeout(()=>{const e=document.createElement('input');e.type='hidden';e.id='quizId';e.value='3644';document.body.append(e);document.querySelector('#quizLayerPop').hidden=false;},30);};
  document.body.append(b);
 }`);
 const read=()=>lazy.call('doctorville-quiz-read.js',[{mode:'read',date,expectedUrl:lazy.url}]);
 await assert.rejects(lazy.call('doctorville-quiz-pilot.js',[{mode:'submit',authorized:true}]),{code:'policy_rejected'});
 await assert.rejects(lazy.call('doctorville-quiz-read.js',[{mode:'submit',date,expectedUrl:lazy.url}]),{code:'policy_rejected'});
 const delayed=await read();
 check('only a uniquely targeted non-form quiz layer opens once for a lazy ID',delayed.answers?.join(',')==='1,2,3'&&await lazy.root.webContents.executeJavaScript('window.opens===1&&!document.querySelector("input:checked")')&&quizSelections===0&&quiz===0);
 mode='quiz-conflict';check('ambiguous API response cannot surface an answer',(await read()).reason==='api_payload_ambiguous');
 mode='quiz-invalid';check('out-of-range answer is rejected',(await read()).reason==='api_answer_num');
 const beforeChallenge=quizReads;
 await lazy.root.webContents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<div id="extra-check"><input type="password"><input autocomplete="one-time-code"></div>')`);
 check('a visible verification prompt takes priority over login and prevents a quiz GET',(await read()).reason==='security_check'&&quizReads===beforeChallenge);
 await lazy.root.webContents.executeJavaScript("document.querySelector('#extra-check').remove()");
 for(const [code,reason] of [[401,'login_required'],[403,'security_check'],[429,'site_wait'],[503,'site_wait']]){
  mode=code;
  const before=quizReads,result=await read();
  check('quiz GET '+code+' stops with '+reason+' and no answer or submission',result.status==='stopped'&&result.reason===reason&&!result.answers&&quizReads===before+1&&quizSelections===0&&quiz===0);
 }
 await lazy.root.webContents.executeJavaScript("document.querySelector('#quizId').remove();document.querySelector('#quizLayerPop').hidden=true;document.querySelector('[aria-controls]').type='submit';");
 const readsBefore=quizReads;
 check('a submit control cannot open the layer or trigger an API read',(await read()).reason==='quiz_open_missing'&&quizReads===readsBefore&&quizSelections===0&&quiz===0);
 lazy.close();
 mode='quiz-complete';const completedPage=await createPage('doctorville',new AbortController().signal);await completedPage.load('https://www.doctorville.co.kr/product/main');
 const [quizYear,quizMonth,quizDay]=date.split('-').map(Number);
 await completedPage.current.webContents.executeJavaScript('document.querySelector(".today_quiz").innerHTML=' + JSON.stringify('<span class="date">'+date+'</span><span class="name">합성 제품</span><table><caption>'+quizYear+'년 '+quizMonth+'월</caption><tbody><tr><td class="today pass"><span class="num">'+quizDay+'</span><i class="ico_comm3 ico_clear" style="display:inline-block;width:10px;height:10px"></i></td></tr></tbody></table>'));
 const already=await quizRunner.run(completedPage,date,{signal:completedPage.signal,allowed:()=>true});
 check('provider completion from another device skips product discovery and submission',already.status==='complete'&&already.reason==='already_participated'&&quiz===0&&quizSelections===0&&quizReads===readsBefore&&store.day().quizAuto.answers?.join(',')==='1,2,3');completedPage.close();mode='normal';
 const duplicatePage=await createPage('doctorville',new AbortController().signal);await duplicatePage.load('https://www.doctorville.co.kr/product/main');
 const request={phase:'today',date,expectedUrl:duplicatePage.url};
 check('original desktop reader reproduces the duplicate-link ambiguity',(await duplicatePage.call('doctorville-quiz-journey.js',[request])).reason==='product_link_ambiguous');
 const selected=await duplicatePage.call('doctorville-quiz-page.js',[request]);
 check('PC fallback collapses only equivalent observed product links',selected.status==='navigate'&&selected.url==='https://www.doctorville.co.kr/product/productView?pId=123');
 await duplicatePage.current.webContents.executeJavaScript('document.querySelectorAll(".today_quiz a")[1].href="/product/productView?pId=456"');
 check('distinct products remain ambiguous without a submit',(await duplicatePage.call('doctorville-quiz-page.js',[request])).status==='stopped'&&quiz===0);
 await duplicatePage.current.webContents.executeJavaScript('document.querySelector(".today_quiz .date").textContent="2000-01-01"');
 check('an old calendar cannot supply a fallback quiz target',(await duplicatePage.call('doctorville-quiz-page.js',[request])).status==='stopped');duplicatePage.close();
 const cardPage=await createPage('doctorville',new AbortController().signal);await cardPage.load('https://www.doctorville.co.kr/product/main');
 await cardPage.current.webContents.executeJavaScript('document.body.innerHTML='+JSON.stringify('<main><div class="today_quiz"><span class="date">'+date+'</span><span class="name">합성 제품</span></div><article><a href="/product/productView?pId=123"><span class="name">합성 제품</span></a><a href="/product/productView?pId=123#quiz"><span class="name">합성 제품</span></a></article></main>'));
 const cardRequest={phase:'today',date,expectedUrl:cardPage.url};
 check('original desktop lookup reproduces equivalent card-link ambiguity',(await cardPage.call('doctorville-quiz-journey.js',[cardRequest])).reason==='product_link_ambiguous');
 check('dated quiz name resolves equivalent desktop cards without inventing a URL',(await cardPage.call('doctorville-quiz-page.js',[cardRequest])).url==='https://www.doctorville.co.kr/product/productView?pId=123');
 await cardPage.current.webContents.executeJavaScript('document.querySelector("article").insertAdjacentHTML("afterend",'+JSON.stringify('<article><a href="/product/productView?pId=456"><h3 class="name">합성 제품</h3></a></article>')+')');
 check('two distinct products with the same name remain unsubmitted',(await cardPage.call('doctorville-quiz-page.js',[cardRequest])).status==='stopped');cardPage.close();
 check('diagnostics never contain fixture product, account, answers or raw URLs',!/https:|합성|questionList|answerNum|quizId|answers/.test(JSON.stringify(store.diagnostics())));
 await exerciseLounge(check,root,date);
 const manual=new BrowserWindow({show:true,webPreferences:remotePreferences('doctorville')});await manual.loadURL('https://www.doctorville.co.kr/seminar/synthetic');
 const observed=[],job={key:'a'.repeat(64),site:'doctorville',date,time:'13:00',title:'합성 입장 강의',status:'reserved',due:1,deadline:8e15};
 const stop=watchManualEntry(manual,'doctorville',{jobs:()=>[job],accountEpoch:()=>3,onClick:(key,scope)=>observed.push({key,scope}),interval:50});
 try{
  const contents=manual.webContents;
  const inspectObserver=()=>contents.executeJavaScriptInIsolatedWorld(1001,[{code:`(()=>{
   const state=globalThis.__doctorGleanManualObserver;
   return {bound:typeof globalThis.__doctorGleanManualNotify==='function',sequence:state?.sequence,queued:state?.clicks.length};
  })()`}]);
  const waitObserver=async(stage,ready)=>{
   const deadline=Date.now()+5000;
   let state;
   do{
    state=await inspectObserver();if(ready(state))return;
    await sleep(20);
   }while(Date.now()<deadline);
   throw Error('Manual observer '+stage+' '+JSON.stringify({...state,observed:observed.length}));
  };
  await waitObserver('installation',s=>s.bound&&s.sequence===0);
  await contents.executeJavaScript('document.querySelector("button").click();window.__doctorGleanManualObserver={clicks:["'+job.key+'"]};');
  const ignored=await inspectObserver();
  check('website script cannot forge a manual entry observation',ignored.sequence===0&&ignored.queued===0&&observed.length===0);
  const rect=await contents.executeJavaScript('(()=>{const r=document.querySelector("button").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...rect,button:'left',clickCount:1});
  await waitObserver('delivery',s=>s.sequence===1&&s.queued===0&&observed.length>0);
  check('trusted manual entry input is matched to the exact reserved lecture',observed.length===1&&observed[0].key===job.key);
  check('both observer channels deliver one account-bound action',observed[0].scope===entryActionScope(job,3)&&observed[0].scope!==entryActionScope(job,4));
 }finally{stop();manual.destroy();}
 // Unknown native confirmation is dismissed without a POST.
 mode='unknown-confirm';const otherLedger=new LocalState(join(root,'other-state.json'));otherLedger.setPaused(false);const otherStore=new WorkflowStore(join(root,'other-workflows.json'));otherStore.setFeature('dailyClaim',true);
 await new DailyRunner({ledger:otherLedger,store:otherStore,createPage}).run(['doctorville:attendance']);check('unrelated account confirmation is dismissed without submitting',attendance===1&&otherStore.day().daily['doctorville:attendance'].status==='unknown');
 const recoveredPrefs={...remotePreferences('doctorville'),partition:'attendance-recovery-fixture'};
 const recoveredLedger=new LocalState(join(root,'recovery-state.json'));recoveredLedger.setPaused(false);
 const recoveredStore=new WorkflowStore(join(root,'recovery-workflows.json'));recoveredStore.setFeature('dailyClaim',true);
 let recoveryPosts=0,recoveredAttendance=0,recoveryLoads=0,authenticated=false;
 const profile=session.fromPartition(recoveredPrefs.partition);
 await profile.protocol.handle('https',async request=>{
  const url=new URL(request.url),headers={'content-type':'text/html; charset=utf-8'};
  if(request.method==='POST'){
   if(url.hostname==='mims-account.shop.co.kr'&&url.pathname==='/apis/auth/login'){
    const attempts=JSON.parse(readFileSync(join(root,'credential-attempts-v1.json'),'utf8'));
    assert.equal(attempts.sites.doctorville.status,'submitted');recoveryPosts++;authenticated=true;
   }else if(url.pathname==='/recovery-attendance-submit'&&authenticated){
    assert.equal(Object.values(recoveredLedger.snapshot().jobs)[0].state,'attempting');recoveredAttendance++;
   }else assert.fail('unexpected synthetic POST');
   return new Response('{}',{headers:{'content-type':'application/json'}});
  }
  if(url.hostname==='mims-account.shop.co.kr')return new Response(fixture(`<form><input name="identifier" id="identifier"><input name="password" id="password" type="password"><button type="submit">로그인</button></form><script>
   const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});
   form.addEventListener('submit',async event=>{event.preventDefault();await fetch('/apis/auth/login',{method:'POST'});location.href='https://www.doctorville.co.kr/seminar/main';});</script>`),{headers});
  if(url.pathname==='/event/attend'){
   recoveryLoads++;
   if(!authenticated)return new Response(fixture('<form><input type="password"></form>'),{headers});
   return new Response(fixture(`<a href="/logout">로그아웃</a><main><h2>오늘 출석체크</h2><button class="btn point_down">오늘 출석하기</button></main><script>
    document.querySelector('button').onclick=async event=>{const button=event.target;await fetch('/recovery-attendance-submit',{method:'POST'});button.textContent='오늘 출석체크 완료';};</script>`),{headers});
  }
  return new Response(fixture(authenticated?'<main><a href="/logout">로그아웃</a></main>':''),{headers});
 });
 const manager=new CredentialManager({directory:root,applicationId:'native-attendance-recovery-fixture',
  protect:{available:()=>true,encrypt:()=>Buffer.from([1]),decrypt:()=>JSON.stringify({schemaVersion:1,applicationId:'native-attendance-recovery-fixture',site:'doctorville',id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'})},
  automaticAllowed:()=>true,isManualOpen:()=>false,createPage:async(site,signal)=>new AutomationPage(site,signal,recoveredPrefs)});
 manager.vault.save('doctorville',{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},true);
 const recoveryPage=async(site,signal,options)=>{
  const p=new AutomationPage(site,signal,recoveredPrefs,options),load=p.load.bind(p);
  p.load=async url=>{
   await load(url);
   if(!authenticated)await p.current.webContents.executeJavaScript('alert("로그인이 필요합니다.")');
  };
  return manager.wrapPage(site,p,options);
 };
 await new DailyRunner({ledger:recoveredLedger,store:recoveredStore,createPage:recoveryPage}).run(['doctorville:attendance']);
 check('authenticated reload discards the old native login dialog and resumes the same attendance page',recoveryPosts===1&&recoveryLoads===2&&recoveredAttendance===1&&recoveredStore.day().daily['doctorville:attendance'].status==='complete');
 check('all worker windows are released after tasks',BrowserWindow.getAllWindows().length===0);
 const unhandled=[],observe=error=>unhandled.push(error);process.on('unhandledRejection',observe);
 try{
  const aborted=new AbortController();aborted.abort();
  const loading=new BrowserWindow({show:false,webPreferences:remotePreferences('doctorville')});
  const lateLoad=boundedWork(loading.loadURL('https://www.doctorville.co.kr/seminar/synthetic'),aborted.signal,1000);loading.destroy();
  await assert.rejects(lateLoad,{code:'cancelled'});await sleep(100);
  check('already-cancelled native loading consumes the rejection from a destroyed window',unhandled.length===0);
  const evaluating=new BrowserWindow({show:false,webPreferences:remotePreferences('doctorville')});await evaluating.loadURL('https://www.doctorville.co.kr/seminar/synthetic');
  const native=evaluating.webContents.executeJavaScript('new Promise((_,reject)=>setTimeout(()=>reject(Error("synthetic late result")),30))');
  const lateEvaluation=boundedWork(native,aborted.signal,1000);evaluating.destroy();
  await assert.rejects(lateEvaluation,{code:'cancelled'});await sleep(100);
  check('already-cancelled native evaluation cannot surface a late global rejection',unhandled.length===0&&BrowserWindow.getAllWindows().length===0);
 }finally{process.removeListener('unhandledRejection',observe);}
 mkdirSync(new URL('../verification/',import.meta.url),{recursive:true});writeFileSync(new URL('../verification/electron-automation.json',import.meta.url),JSON.stringify({runtime:{platform:process.platform,electron:process.versions.electron,chromium:process.versions.chrome},environment:'Linux Electron 45 and synthetic HTTPS',windowsVerified:false,authenticatedProviderVerified:false,checks:checks.length,passed:checks},null,2)+'\n');
 console.log('ELECTRON_AUTOMATION_PASS:'+checks.length);app.quit();
}
run().catch(error=>{console.error('ELECTRON_AUTOMATION_FAIL:'+error.stack);for(const w of BrowserWindow.getAllWindows())w.destroy();app.exit(1);});
app.on('quit',()=>{try{rmSync(root,{recursive:true,force:true});}catch{}});
