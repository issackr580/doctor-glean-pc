import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {session} from 'electron';
import {AutomationPage} from '../src/automation-page.js';
import {LoungeRunner} from '../src/lounge-runner.js';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {kstInstant} from '../src/schedule.js';
import {remotePreferences} from '../src/security.js';

export async function exerciseLounge(check,root,date){
 const names=['개원·경영','마케팅','세무·법무','의료기기','금융','어벤져스 Pack','브랜드 스테이션'];
 const partition='pc-lounge-synthetic',address='https://www.keymedi.com/drlounge';
 const opensAt=kstInstant(date,'00:01:04'),closesAt=opensAt+20000;
 let size=7,loads=0,posts=0,metrics,held;
 const delayed=Promise.withResolvers();
 const respond=(body,options)=>{
  const response=new Response(body,options);
  if(metrics){
   metrics.responseBytes+=Buffer.byteLength(body);
   if(response.status>=300&&response.status<400)metrics.redirects++;
  }
  return response;
 };
 await session.fromPartition(partition).protocol.handle('https',async request=>{
  if(request.method==='POST'){
   posts++;
   if(metrics){
    assert.equal(new URL(request.url).pathname,'/synthetic-mission');
    const limited=++metrics.post===2&&held;
    if(limited)await held.promise;
    return respond('{}',{status:limited?429:200});
   }
   if(new URL(request.url).pathname==='/delayed')return delayed.promise;
   const code=Number(new URL(request.url).pathname.slice(1));
   return code===0?Response.error():new Response('{}',{status:code});
  }
  assert.equal(request.url,address);loads++;
  if(metrics)metrics.get++;
  const rows=names.map((n,i)=>size===6&&i===5?'':`<dl><dt>${n} 체험하기</dt><dd><button data-slot="${i}">포인트 받기</button></dd></dl>`).join('');
  return respond(`<!doctype html><meta charset="utf-8"><main><section><h3>미션 보기</h3><div id="progress">0 / ${size}</div>${rows}</section></main>
   <script>
    Date.now=()=>${opensAt+100};
    Object.defineProperty(performance,'timeOrigin',{value:${opensAt+1}});
    window.clicks=[];window.bs=[...document.querySelectorAll('button')];
    for(const b of bs)b.onclick=()=>{
     clicks.push(Number(b.dataset.slot));
     const settle=()=>{
      b.disabled=true;b.textContent='성공';
      document.querySelector('#progress').textContent=clicks.length+' / ${size}';
     };
     if(${!!metrics})window.receipt=fetch('/synthetic-mission',{method:'POST'}).then(async r=>{
      await r.text();if(r.ok)settle();return r.status;
     });
     else settle();
    };
   </script>`,{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const create=(_site,signal,options)=>new AutomationPage('keymedi',signal,{...remotePreferences('keymedi'),partition},options);

 // Run through the real scheduler worker, file ledger, page owner and DOM.
 for(size of [6,7]){
  const direct=await exercisePacing('sequential');
  const paired=await exercisePacing('pairs');
  assert.deepEqual(direct,paired);
  check(size+' mission pacing preserves one document, one POST per mission, response bytes and zero redirects',
   direct.get===1&&direct.post===size&&direct.responseBytes>0&&direct.redirects===0);
 }
 await exercisePacing('pairs','confirm');
 await exercisePacing('pairs','429');
 metrics=held=undefined;

 async function exercisePacing(pacing,scenario='ok'){
  const dir=join(root,'lounge-'+size+'-'+pacing+'-'+scenario);
  const file=join(dir,'state.json'),ledger=new LocalState(file);
  ledger.setPaused(false);
  const store=new WorkflowStore(join(dir,'workflows.json'));
  store.saveLoungeConsent(true);
  if(pacing==='pairs')store.loungeSettings.setPacing(pacing);
  metrics={get:0,post:0,redirects:0,responseBytes:0};
  held=scenario==='429'?Promise.withResolvers():undefined;
  const before=loads,steps=[],slots=size===6?[0,1,2,3,4,6]:[0,1,2,3,4,5,6];
  let now=opensAt+100,claims=0,contents;
  const sleep=async ms=>{
   assert.equal(ms,750);
   assert.equal(Object.keys(ledger.snapshot().jobs).length,claims);
   steps.push('pause');now+=ms;
   if(held){
    // Deliver the actual Chromium response between pairs, before another ticket.
    held.resolve();
    assert.equal(await contents.executeJavaScript('window.receipt'),429);
   }
  };
  const runner=new LoungeRunner({ledger,store,now:()=>now,random:()=>0.5,sleep,createPage:(...args)=>{
   const page=create(...args),call=page.call.bind(page);
   contents=page.root.webContents;
   page.call=async(name,inputs,options)=>{
    const {mode,mask}=inputs[0];
    steps.push(mode);
    if(mode==='claim'){
     const jobs=Object.values(JSON.parse(readFileSync(file,'utf8')).jobs);
     assert.deepEqual(jobs.filter(job=>job.state==='attempting').map(job=>1<<job.slot),[mask]);
     assert.equal(jobs.length,++claims);
    }
    const result=await call(name,inputs,options);
    if(mode==='claim'){
     assert.deepEqual(await contents.executeJavaScript('clicks'),slots.slice(0,claims));
     if(!held||claims!==2)assert.equal(await contents.executeJavaScript('window.receipt'),200);
     if(scenario==='confirm'&&claims===1)
      await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<dialog open>확인</dialog>')`);
    }
    return result;
   };return page;
  }});
  await runner.run(date,opensAt);
  const row=new WorkflowStore(join(dir,'workflows.json')).day(date).lounge;
  assert.equal(row.pacing,pacing);
  assert.equal(row.pairWaits,steps.filter(step=>step==='pause').length);
  assert.equal(row.pairWaitMs,now-opensAt-100);
  console.log('LOUNGE_FIXTURE',JSON.stringify({size,pacing,scenario,claims,reads:row.reads,waitMs:row.pairWaitMs,...metrics}));
  if(scenario==='confirm'){
   check('a confirmation after the first click blocks the second ticket even inside a pair',
    row.status==='blocked'&&row.reason==='manual_confirmation'&&row.attemptMask===1&&row.sentMask===1&&
    Object.keys(ledger.snapshot().jobs).length===1&&claims===1&&metrics.post===1&&metrics.get===1&&now===opensAt+100);
   return;
  }
  if(scenario==='429'){
   assert.equal(row.reason,'site_wait');
   check('429 while waiting after two clicks prevents the third ticket, click and POST',
    row.status==='blocked'&&row.attemptMask===3&&row.sentMask===3&&row.successMask===1&&
    Object.keys(ledger.snapshot().jobs).length===2&&claims===2&&metrics.post===2&&metrics.get===1&&now===opensAt+850);
   return;
  }
  const expected=['inspect'];
  for(let i=1;i<=size;i++){
   expected.push('claim','inspect');
   if(pacing==='pairs'&&i%2===0&&i<size)expected.push('pause','inspect');
  }
  assert.deepEqual(steps,expected);
  check(size+' '+pacing+' claims each follow an individual saved ticket and fresh read without reload',
   row.status==='complete'&&row.sentMask===(size===6?95:127)&&row.successMask===row.sentMask&&loads-before===1);
  await runner.run(date,opensAt);
  check(size+' '+pacing+' settled missions cannot run twice',loads-before===1&&metrics.post===size);
  return metrics;
 }
 size=7;
 const visit=async run=>{
  const p=create('keymedi',new AbortController().signal,{purpose:'lounge',onDialog:()=>({accept:true})});
  try{
   await p.load(address);
   const js=source=>p.root.webContents.executeJavaScript(source);
   const inspect=()=>p.call('keymedi-lounge.js',[{mode:'inspect'}]);
   const claim=(mask,overrides={},authorize=()=>true)=>p.call('keymedi-lounge.js',[{mode:'claim',mask,missionMask:127,date,lease:'fixture',opensAt,closesAt,requireFreshDocument:true,...overrides}],{authorize,expectedDocument:{url:p.url,version:p.version}});
   await run({p,js,inspect,claim});
  }finally{p.close();}
 };
 await visit(async({p,js,inspect,claim})=>{
  check('hidden worker is visible to the site but exposes no Node or control bridge',await js("typeof require==='undefined'&&typeof doctorGlean==='undefined'&&typeof process==='undefined'&&document.visibilityState==='visible'"));
  assert.equal((await inspect()).eligibleMask,127);
  await assert.rejects(p.call('keymedi-lounge.js',[{mode:'claim',mask:1}]),{code:'policy_rejected'});
  await assert.rejects(claim(1,{},()=>false),{code:'scope_changed'});
  for(const input of [{mask:127},{missionMask:95},{date:'1999-01-01'},{requireFreshDocument:false},{opensAt:opensAt+10},{closesAt:opensAt+1}])assert.equal((await claim(1,input)).sentMask,0);
  check('a batch, revoked consent, mismatched layout, expired or stale document cannot click',await js('clicks.length===0'));
  await js(`bs[0].onclick=()=>{clicks.push(0);bs[1].setAttribute('aria-disabled','true');window.pending=fetch('/delayed',{method:'POST'}).then(()=>window.paid=true)};
   bs[2].disabled=true;bs[3].textContent='체험하기';bs[4].parentElement.insertAdjacentHTML('afterbegin','<div>미달성</div>');
   bs[5].parentElement.inert=true;true`);
  assert.equal((await inspect()).eligibleMask,67);
  assert.equal((await claim(1)).sentMask,1);
  for(const bit of [1,2,4,8,16,32])assert.equal((await claim(bit)).sentMask,0);
  check('pending claim is consumed, disabled, changed, unachieved and experience controls are skipped',await js('clicks.join() === "0"'));
  assert.equal((await claim(64)).sentMask,64);
  const result=await inspect();
  check('next eligible claim may complete before prior payment and proves only its own success',result.current===2&&result.successMask===64&&await js('!window.paid&&clicks.join()==="0,6"'));
  delayed.resolve(new Response('{}'));await js('window.pending');
  await js('document.querySelector("#progress").textContent="7 / 7"');
  const aggregate=await inspect();
  check('aggregate count alone never confirms an individual reward or permits another click',aggregate.successMask===64&&aggregate.eligibleMask===0);
  await assert.rejects(p.load('https://outside.example.invalid/'));
  check('automation worker rejects an unrelated origin',true);
 });
 await visit(async({js,inspect,claim})=>{
  for(const [html,reason] of [['<dialog open>확인</dialog>','manual_confirmation'],['<div role="alertdialog">확인</div>','manual_confirmation'],['<input autocomplete="one-time-code">','challenge'],['<span>추가 인증</span>','challenge'],['<div class="captcha">challenge</div>','challenge']]){
   await js('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(html)+')');
   assert.equal((await inspect()).reason,reason);assert.equal((await claim(1)).reason,reason);
   await js('document.body.lastElementChild.remove()');
  }
  await js('bs[1].parentElement.insertAdjacentHTML("beforeend","<button>포인트 받기</button>")');
  assert.equal((await claim(1)).reason,'ambiguous_control');
  await js('document.querySelector("dt").textContent="다른 항목"');
  check('confirmation, challenge, CAPTCHA and ambiguous or changed rows block the entire panel',(await claim(1)).reason==='mission_changed'&&await js('clicks.length===0'));
 });
 await visit(async({js,p,claim})=>{
  await js("bs[0].onclick=()=>{clicks.push(0);window.accepted=confirm('합성 확인')};true");
  assert.equal((await claim(1)).sentMask,1);
  await assert.rejects(claim(2),{code:'manual_confirmation'});
  check('native confirmation stops further actions without accepting',p.dialogResult?.reason==='manual_confirmation'&&await js('!window.accepted&&clicks.join()==="0"'));
 });
 for(const [code,reason] of [[403,'forbidden'],[429,'site_wait'],[0,'network_error']])await visit(async({js,p,claim})=>{
  const before=posts;
  await js(`bs[0].onclick=()=>{clicks.push(0);window.pending=fetch('/${code}',{method:'POST'}).then(r=>r.status,()=>0)};true`);
  assert.equal((await claim(1)).sentMask,1);
  assert.equal(await js('window.pending'),code);
  await assert.rejects(claim(2),{code:reason});
  check('first-party '+reason+' stops the next mission with one original request',p.dialogResult?.reason===reason&&posts-before===1&&await js('clicks.join()==="0"'));
 });
}
