import {medigateCountCases} from './electron-medigate-count.mjs';
// Real Chromium DOM and the PC host boundary; synthetic providers only.
import {app,session,BrowserWindow} from 'electron';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {syntheticEntryClock} from './electron-entry-clock.mjs';
import {portingCases} from './electron-porting-cases.mjs';
import {parseOfficialIdentity} from '../src/entry-identity.js';
import {id148Cases} from './electron-id148-cases.mjs';
import {nov11Cases} from './electron-nov11-cases.mjs';
import {nov06Cases} from './electron-nov06-cases.mjs';
import {v156Cases} from './electron-v156-cases.mjs';
import {AutomationPage} from '../src/automation-page.js';
import {EntryRunner} from '../src/entry-runner.js';
import {WorkflowStore,cleanReceipt} from '../src/workflow-store.js';
import {LocalState} from '../src/local-state.js';
import {remotePreferences} from '../src/security.js';
import {kstDate,kstInstant} from '../src/schedule.js';
import {atomicJson} from '../src/atomic-json.js';
import {CatalogPage} from '../src/catalog-page.js';
import {initialSettings} from '../vendor/engine/core.js';
import {CatalogStore} from '../src/catalog-store.js';
app.on('window-all-closed',()=>{});
const root=mkdtempSync(join(tmpdir(),'pc-entry-electron-'));app.setPath('userData',root);app.setPath('sessionData',join(root,'browser'));
const date=kstDate(),checks=[],check=(name,value)=>{assert.ok(value,name);checks.push(name);},shell=body=>'<!doctype html><html><meta charset="utf-8"><body>'+body+'</body></html>';
const title='합성 입장 검증',key='a'.repeat(64),clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false}).format(Date.now());
const job=site=>({key,site,date,time:clock,title,due:Date.now()-1000,deadline:Date.now()+600000,slot:0,...(site==='hmp'?{start:kstInstant(date,clock),due:kstInstant(date,clock),deadline:kstInstant(date,clock)+90000,hmpRepeatSchema:2,hmpTiming:'start_0_25_35',hmpAttempts:[],hmpSlot:0}:{})});
// The synthetic provider observes the ledger when Chromium delivers the
// POST. Preserve the real post-click wait before finalizing the ledger.
const waitForDispatchWindow=ms=>new Promise(resolve=>setTimeout(resolve,ms===800?ms:0));
async function inspect(site,body,options={}){
 const partition='pc-entry-'+randomUUID(),prefs={...remotePreferences(site),partition};let posts=0;
 await session.fromPartition(partition).protocol.handle('https',request=>{
  if(request.method!=='GET'){posts++;return new Response('{}',{headers:{'content-type':'application/json'}});}
  return new Response(shell(body),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const controller=new AbortController(),page=site==='hmp'?syntheticEntryClock(new AutomationPage(site,controller.signal,prefs),()=>kstInstant(date,clock)+1000):new AutomationPage(site,controller.signal,prefs),urls={doctorville:'https://www.doctorville.co.kr/seminar/main',medigate:'https://new.medigate.net/symposium',keymedi:'https://www.keymedi.com/meditv/live',hmp:'https://www.hmp.co.kr/symposium/schedulerequest/scheduleList.hm',intermd:'https://www.intermd.co.kr/webinar/list.do',bluepharm:'https://bluepharmkorea.co.kr/'};
 await page.load(options.url??urls[site]);
 try{if(options.work)return await options.work(page,()=>posts);return await page.call('pc-entry.js',[{...job(site),...options.job},options.mode??'preflight']);}
 finally{page.close();}
}
const doctor=(extra='',when=date,at=clock)=>`<a class="list_detail" href="/seminar/seminarDetail?seminarId=11"><strong class="tit">${title}</strong>${extra}<span>${when}</span><div class="time"><span class="start">${at}</span> ~ 23:59</div><button onclick="window.syntheticClicks=(window.syntheticClicks||0)+1">입장하기</button></a>`;
const medi=(id=11,extra='')=>`<article><h3>${title}</h3><p class="date">${date} ${clock} ~ 23:59</p><a href="/symposium/${id}${extra}">상세보기</a><button onclick="window.syntheticClicks=(window.syntheticClicks||0)+1">입장하기</button></article>`;
async function catalog(page,site){
 const reader=new CatalogPage(initialSettings().profiles[site],{snapshot:()=>({url:page.url,version:page.version,loading:false}),load:url=>page.load(url),evaluate:script=>page.current.webContents.executeJavaScript(script,false),close(){}},page.signal);
 let previous,result;
 for(let i=0;i<18;i++){
  result=await reader.read(date,previous);previous=result.state;
  if(result.done)return result;
  if(result.action)await reader.act(result.action,previous);
  await new Promise(resolve=>setTimeout(resolve,600));
 }return result;
}
async function run(){
 await app.whenReady();
 await id148Cases({root,date,title,clock,check,inspect,job,catalog});
 const corrected=doctor('<span class="detail_date" hidden>2020-01-01</span>');
 await inspect('doctorville',corrected,{work:async page=>{
  const original=await page.call('auto-entry.js',[job('doctorville'),'inspect']);check('original Doctorville reader reproduces a title match with rejected hidden old date',original.titleMatches>0&&original.scheduleMatches===0);
  const result=await page.call('pc-entry.js',[job('doctorville'),'inspect']);check('PC Doctorville reader binds the rendered date and start time in the same card',result.status==='ready'&&result.targetMatched&&result.dateMatches===1);
  const before=await page.current.webContents.executeJavaScript('window.syntheticClicks||0');check('inspection never executes the provider button',before===0);
 }});
 for(const [name,body] of [['different date',doctor('', '2020-01-01')],['end time only',doctor('',date,'00:00')],['duplicate cards',doctor()+doctor()],['login form',doctor()+'<input type="password">']]){
  const result=await inspect('doctorville',body);check('Doctorville rejects '+name,result.status!=='ready');
 }
 const bareDoctor=`<a class="list_detail" href="/seminar/seminarDetail?seminarId=11"><strong class="tit">${title}</strong>${date.replaceAll('-','.')}<div class="time"><span class="start">${clock}</span> ~ 23:59</div><button>입장하기</button></a>`;
 await inspect('doctorville',bareDoctor,{work:async(page,posts)=>{
  const c=await catalog(page,'doctorville'),r=await page.call('pc-entry.js',[job('doctorville'),'preflight']);
  check('Doctorville collector and entry reader both bind bare date text beside inline elements',c.events.some(e=>e.title===title&&e.time===clock)&&r.status==='ready'&&posts()===0);
 }});
 const datedTitle=title+' '+date,headingOnly=bareDoctor.replace(`<strong class="tit">${title}</strong>${date.replaceAll('-','.')}`,`<h3>${datedTitle}</h3>`);
 check('Doctorville never borrows its date from an alternate title heading',(await inspect('doctorville',headingOnly,{job:{title:datedTitle}})).status!=='ready');
 check('Doctorville dedicated start also accepts a hyphenated month/day',(await inspect('doctorville',bareDoctor.replace(date.replaceAll('-','.'),date.slice(5)))).status==='ready');
 for(const [name,body] of [
  ['conflicting visible dates',bareDoctor.replace('<div class="time">','<span>2020-01-01</span><div class="time">')],
  ['missing start',bareDoctor.replace(clock,'00:00')],
  ['duplicate starts',bareDoctor.replace('</div><button>',`<span class="start">${clock}</span></div><button>`)],
 ])check('Doctorville dedicated schedule rejects '+name,(await inspect('doctorville',body)).status!=='ready');
 // Only the content relationship comes from a reported PC list layout.
 // These synthetic classes/handlers are not a copy of authenticated HTML.
 const listWeekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()];
 const listDate=`${date.slice(5).replace('-','/')} ${listWeekday}요일`;
 const listCard=(heading=title,id=31)=>`<a class="list_detail" href="/seminar/seminarDetail?seminarId=${id}"><div class="time"><span class="start">${clock}</span><span>~23:59</span></div><div><strong class="tit">${heading}</strong><span>신청완료</span><button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button></div></a>`;
 const dayGroup=(label=listDate,content=listCard())=>`<section><div>${label}</div><div>${content}</div></section>`;
 const sharedList=dayGroup(undefined,listCard('다른 합성 강의',30)+listCard()+listCard('별도 합성 강의',32));
 await inspect('doctorville',sharedList,{work:async(page,posts)=>{
  const c=await catalog(page,'doctorville'),r=await page.call('pc-entry.js',[job('doctorville'),'preflight']);
  check('Doctorville collector recognizes the synthetic shared-date list before entry inspection',c.events.some(e=>e.title===title&&e.time===clock));
  check('Doctorville shared list date binds the same lecture in preflight without submitting',r.status==='ready'&&r.sharedDateCards===1&&posts()===0);
  check('Doctorville shared-date registration inspection remains read-only',(await page.call('pc-registration.js',[job('doctorville'),'inspect'])).status==='registered'&&posts()===0);
  await page.current.webContents.executeJavaScript("document.querySelector('section>div').textContent='2020-01-01'");
  check('Doctorville rechecks a changed group date immediately before its original entry handler',(await page.call('pc-entry.js',[job('doctorville'),'click'],{navigation:true})).status!=='clicked'&&posts()===0);
 }});
 const listRows=(first=listDate,gap='')=>`<ul><li><div>${first}</div><div>${listCard('다른 합성 강의',30)}</div></li>${gap}<li><div style="min-height:1px"></div><div>${listCard()}</div></li></ul>`;
 check('Doctorville contiguous two-column rows can share their visible date',(await inspect('doctorville',listRows())).status==='ready');
 for(const [name,body] of [
  ['wrong group date',dayGroup('2020-01-01')],
  ['wrong group weekday',dayGroup(date+'('+('일월화수목금토일'[new Date(date+'T00:00:00Z').getUTCDay()+1])+')')],
  ['hidden group date',dayGroup(`<span hidden>${listDate}</span>`)],
  ['unrelated global heading',`<h2>${listDate}</h2><main>${listCard()}</main>`],
  ['separate section date',dayGroup(undefined,listCard('다른 합성 강의',30))+`<section>${listCard()}</section>`],
  ['hidden intervening row',listRows(undefined,'<li hidden>다른 날짜 영역</li>')],
  ['unrelated intervening row',listRows(undefined,'<li>다른 목록 영역</li>')],
  ['conflicting own date',dayGroup(undefined,listCard().replace('<div class="time">','<span>2020-01-01</span><div class="time">'))],
  ['duplicate matching cards',dayGroup(undefined,listCard()+listCard())],
 ])await inspect('doctorville',body,{work:async(page,posts)=>{
  const r=await page.call('pc-entry.js',[job('doctorville'),'preflight']);
  check('Doctorville shared list date rejects '+name,r.status!=='ready'&&posts()===0);
 }});
 const anotherDate=dayGroup('2020-01-01',listCard(title,29));
 check('Doctorville same-title lectures on different days resolve only inside the matching date group',(await inspect('doctorville',anotherDate+sharedList)).status==='ready');
 for(const [name,body,field] of [
  ['missing date',listCard(),'dateMissingCards'],
  ['different date',dayGroup('2020-01-01'),'dateMismatchCards'],
  ['conflicting dates',dayGroup(undefined,listCard().replace('<div class="time">','<span>2020-01-01</span><div class="time">')),'dateConflictCards'],
  ['invalid date',dayGroup('2020-02-30'),'dateInvalidCards'],
  ['missing start',dayGroup(undefined,listCard().replace('class="start"','class="other"')),'startInvalidCards'],
  ['different start',dayGroup(undefined,listCard().replace(`<span class="start">${clock}</span>`,`<span class="start">${clock==='00:00'?'00:01':'00:00'}</span>`)),'startMismatchCards'],
 ])check('Doctorville diagnostics distinguish '+name+' without retaining raw text',(await inspect('doctorville',body))[field]===1);
 // Screenshot-observed content relationships, with synthetic titles and no
 // claim about the authenticated site's CSS classes or private handlers.
 const detailUrl='https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=17',detailWeekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()];
 const detailHeader=(action='<button>입장하기</button>',schedule=date+'('+detailWeekday+') '+clock+' ~ 23:59',heading=title,extra='')=>`<main><section><figure>합성 이미지</figure><div><strong>${heading}</strong><div>${schedule}</div><p>합성 강연자</p><span>100 / 200명</span>${extra}${action}</div></section><section><h3>세미나 소개</h3><p>자료 안내 2020-01-01</p></section></main>`;
 // The protocol callback runs while the original list navigation is outstanding.
 for(const scenario of ['normal','withdrawn','expired','late_read','attempt_during_read']){
  const dir=join(root,'entry-scope-'+scenario),partition='scope-'+randomUUID(),site='doctorville';
  let now=kstInstant(date,'10:00'),lists=0,details=0,posts=0,bytes=0,inspections=0;
  const ledger=new LocalState(join(dir,'state.json')),store=new WorkflowStore(join(dir,'workflows.json'),{now:()=>now});
  ledger.setPaused(false);store.setFeature('entry',true);
  const catalog={doctorville:{site,date,status:'review',stale:false,checkedAt:now,events:[{site,date,time:'12:20',title,url:detailUrl}]}};
  const profile=session.fromPartition(partition);
  await profile.protocol.handle('https',request=>{
   if(request.method!=='GET'){posts++;return new Response('{}');}
   const detail=request.url===detailUrl;
   if(detail)details++;
   else{
    lists++;
    if(scenario==='withdrawn'){
     const enabled=store.entrySites();store.setEntrySites([]);store.setEntrySites(enabled);
    }
    if(scenario==='expired')now=kstInstant(date,'12:30')+1;
    if(scenario==='attempt_during_read'){
     const [current]=store.entries(date);
     store.updateEntry(current.key,{receipt:cleanReceipt({status:'unknown',attempted:true,slot:current.slot,due:current.due},now)});
    }
   }
   const body=shell(detail?detailHeader(`<button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button>`,date+' 12:20 ~ 13:30'):'<main>합성 목록</main>');
   bytes+=Buffer.byteLength(body);return new Response(body,{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const runner=new EntryRunner({ledger,store,now:()=>now,catalog:()=>catalog,sleep:waitForDispatchWindow,createPage:async(id,signal)=>{
   const page=syntheticEntryClock(new AutomationPage(id,signal,{...remotePreferences(id),partition}),()=>now);
   const call=page.call.bind(page);
   page.call=async(name,args,options)=>{
    const reply=await call(name,args,options);
    if(args[1]==='inspect'){
     inspections++;
     if(scenario==='late_read')now+=45001;
    }
    return reply;
   };
   return page;
  }});
  runner.reserveCatalog(date,catalog);
  now=kstInstant(date,'11:30');
  const target=runner.due();
  assert.ok(target?.scheduleIdentity);
  await runner.run(target);
  const expectedDetail=scenario==='normal'||scenario==='late_read',expectedClicks=scenario==='normal'?1:0;
  const attempts=Object.keys(ledger.snapshot().jobs).length;
  console.log('ENTRY_SCOPE:'+JSON.stringify({scenario,lists,details,bytes,inspections,posts,attempts}));
  check('entry scope '+scenario+' reads only the authorized pages',lists===1&&details===Number(expectedDetail)&&inspections===Number(expectedDetail));
  check('entry scope '+scenario+' preserves the dispatch budget',posts===expectedClicks&&attempts===expectedClicks);
  if(scenario==='attempt_during_read'){
   const [held]=runner.entriesForDisplay(date);
   runner.recover();
   const [saved]=new WorkflowStore(join(dir,'workflows.json'),{now:()=>now}).entries(date);
   check('late attempt evidence survives restart and blocks further reads on that slot',
    held.attemptConflict&&saved.receipt?.attempted===true&&saved.receipt.status==='unknown'&&runner.due()===null);
  }
  if(scenario==='withdrawn'){
   const [interrupted]=runner.entriesForDisplay();
   check('withdrawn entry needs attention and cannot be restarted by a stale retry',
    interrupted.interrupted&&store.entries()[0].status==='running'&&!runner.retryJob(target.key)&&runner.due()===null);
  }
  await profile.protocol.unhandle('https');
 }
 await inspect('doctorville',detailHeader(),{url:detailUrl,work:async(page,posts)=>{
  const r=await page.call('pc-entry.js',[job('doctorville'),'preflight']);check('Doctorville detail binds a plain strong title and one complete header schedule without CSS guesses',r.status==='ready'&&r.targetMatched&&r.dateMatches===1&&r.timeMatches===1&&posts()===0);
 }});
 await inspect('doctorville',detailHeader('<span>종료된 세미나입니다.</span>'),{url:detailUrl,work:async(page,posts)=>{check('Doctorville exact ended-seminar notice stops entry with no provider action',(await page.call('pc-entry.js',[job('doctorville'),'inspect'])).status==='lecture_ended'&&posts()===0);}});
 await inspect('doctorville',detailHeader('<button>신청취소</button>'),{url:detailUrl,work:async(page,posts)=>{
  check('Doctorville cancellation action proves an existing application without invoking it',(await page.call('pc-registration.js',[job('doctorville'),'inspect'])).status==='registered'&&posts()===0);
  check('Doctorville existing application without an entry button remains waiting',(await page.call('pc-entry.js',[{...job('doctorville'),due:Date.now()+60000},'preflight'])).status==='not_open'&&posts()===0);
 }});
 await inspect('doctorville',detailHeader('<span>미리보기 VOD</span><button>신청취소</button>'),{url:detailUrl,work:async(page,posts)=>{check('Doctorville preview VOD badge does not turn an existing application into an ended lecture',(await page.call('pc-registration.js',[job('doctorville'),'inspect'])).status==='registered'&&posts()===0);}});
 check('Doctorville date and start in a later description cannot repair a header with no schedule',(await inspect('doctorville',detailHeader(undefined,'').replace('<p>자료 안내 2020-01-01</p>',`<p>${date}(${detailWeekday}) ${clock} ~ 23:59</p>`),{url:detailUrl})).status!=='ready');
 check('Doctorville header schedule can be a direct text run between title and action',(await inspect('doctorville',detailHeader().replace(`<div>${date}(${detailWeekday}) ${clock} ~ 23:59</div>`,`${date}(${detailWeekday}) ${clock} ~ 23:59`),{url:detailUrl})).status==='ready');
 check('Doctorville complete range owns nested start and end spans',(await inspect('doctorville',detailHeader(undefined,`<span>${date}(${detailWeekday})</span> <span>${clock}</span> ~ <span>23:59</span>`),{url:detailUrl})).status==='ready');
 check('Doctorville header semantics do not depend on a presentation class',(await inspect('doctorville',detailHeader().replace('<section>','<header>').replace('</section>','</header>'),{url:detailUrl})).status==='ready');
 check('Doctorville detail accepts its already allowed canonical host alias',(await inspect('doctorville',detailHeader(),{url:detailUrl.replace('www.doctorville','doctorville')})).status==='ready');
 for(const [name,body,input] of [
  ['wrong date',detailHeader(undefined,'2020-01-01 '+clock+' ~ 23:59'),{}],
  ['end clock instead of start',detailHeader(undefined,date+'('+detailWeekday+') 00:00 ~ '+clock),{}],
  ['title-only date',detailHeader(undefined,clock+' ~ 23:59',title+' '+date),{title:title+' '+date}],
  ['conflicting visible header date',detailHeader(undefined,undefined,undefined,'<span>2020-01-01</span>'),{}],
  ['duplicate detail headers',detailHeader()+detailHeader(),{}],
  ['unreviewed detail query',detailHeader(),{}],
 ])check('Doctorville detail rejects '+name,(await inspect('doctorville',body,{url:detailUrl+(name==='unreviewed detail query'?'&token=SYNTHETIC':''),job:input})).status!=='ready');
 const live=await inspect('medigate',medi(11)+medi(11,'?utm_source=hero#top'));
 check('Medigate equivalent visible cards merge only by one observed lecture identity',live.status==='ready'&&live.duplicateEquivalent&&live.matchedTargets===1);
 const registered=medi().replace('</h3>','</h3><span>신청완료</span>'),hero=registered.replace(/<button[\s\S]*?<\/button>/,'');
 check('Medigate same registered hero without an action defers to the single actionable card',(await inspect('medigate',hero+registered)).status==='ready');
 const unknown=(await inspect('medigate',hero.replace('/symposium/11','/symposium/12')+registered));
 check('Medigate different identities remain ambiguous with safe diagnostic counts',unknown.status==='ambiguous'&&unknown.identifiedTargets===2&&unknown.distinctIdentities===2&&unknown.entryControls===1);
 check('Medigate ended hero cannot supply eligibility to a live card',(await inspect('medigate',hero.replace('신청완료','강의종료')+registered)).status==='ambiguous');
 for(const [name,body] of [['different lecture IDs',medi(11)+medi(12)],['unknown query difference',medi(11,'?sessionType=a')+medi(11,'?sessionType=b')],['registration disagreement',medi(11)+medi(11).replace('입장하기','신청하기')]]){
  const result=await inspect('medigate',body);check('Medigate preserves ambiguity for '+name,result.status!=='ready');
 }
 const keyCard=`<div data-gtm-event-name="content_click" data-gtm-content-category="메디 TV_메디TV Live" data-gtm-content-title="${title}"><h3>${title}</h3><p class="date">${date} ${clock} ~ 23:59</p><button>신청하기</button></div>`;
 check('Keymedi unregistered card remains unsubmitted',(await inspect('keymedi',keyCard)).status==='not_registered');
 check('Keymedi matched detail without an entry control stays unconfirmed',(await inspect('keymedi',`<section><h2>${title}</h2><p class="date">${date} ${clock}</p><span>신청완료</span></section>`)).status==='button_missing');
 for(const [site,body] of [
  ['hmp',`<div class="area"><div class="subject">${title}</div><div class="date">${date}</div><div class="time">${clock} ~ 23:59</div><button onclick="fetch('/synthetic-entry',{method:'POST'})">강의시청</button></div>`],
  ['intermd',`<section class="webinarItem--live"><h3>${title}</h3><p class="webinarItem__date">${date} ${clock} ~ 23:59</p><button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button></section>`],
  ['bluepharm',`<article><div class="sem_info"><h3>${title}</h3><p class="date">${date} ${clock} ~ 23:59</p><span class="W_status ongoing">강의중</span></div><div class="sem_action"><button onclick="fetch('/synthetic-entry',{method:'POST'})">참여하기</button></div></article>`],
 ])await inspect(site,body,{work:async(page,posts)=>{const result=await page.call('pc-entry.js',[job(site),'preflight']);check(site+' preflight finds its own exact target with zero provider submissions',result.status==='ready'&&posts()===0);}});
 check('Bluepharm participation needs its explicit ongoing status',(await inspect('bluepharm',`<div class="sem_info"><h3>${title}</h3><p class="date">${date} ${clock}</p><button>참여하기</button></div>`)).status!=='ready');
 const weekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()],wrongWeekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()===0?1:0];
 const grouped=(label=date+'('+weekday+')',gap='',extra='')=>`<main><div class="rows"><div class="area"><div>${label}</div><div><div class="subject">다른 합성 강의</div><div class="top"><span class="time">${clock} ~ 23:59</span></div></div></div>${gap}<div class="area"><div><div class="subject">${title}</div><div class="top"><span class="time">${clock} ~ 23:59</span></div>${extra}<button onclick="fetch('/synthetic-entry',{method:'POST'})">강의시청</button></div></div></div></main>`;
 await inspect('hmp',grouped(),{work:async(page,posts)=>{const r=await page.call('pc-entry.js',[job('hmp'),'preflight']);check('Hanmi preflight binds the collector-style adjacent date group with no submit',r.status==='ready'&&r.targetMatched&&posts()===0);}});
 await inspect('hmp',grouped(),{work:async(page,posts)=>{const r=await page.call('pc-entry.js',[{...job('hmp'),hmpSlot:5},'click'],{navigation:true});check('Hanmi supplemental click refuses an invalid repetition slot',r.status==='blocked'&&posts()===0);}});
 for(const [name,body] of [['wrong weekday',grouped(date+'('+wrongWeekday+')')],['hidden gap',grouped(undefined,'<div hidden>다른 날짜 영역</div>')],['conflicting row date',grouped(undefined,'','<span class="date">2020-01-01</span>')]])check('Hanmi date group rejects '+name,(await inspect('hmp',body)).status!=='ready');
 const plainGrouped=grouped().replaceAll(`<div class="top"><span class="time">${clock} ~ 23:59</span></div>`,'').replaceAll('<div class="subject">',`<span>${clock} ~ 23:59</span><div class="subject">`),parity={};
 await inspect('hmp',plainGrouped,{work:async(page,posts)=>{
  const c=await catalog(page,'hmp'),r=await page.call('pc-entry.js',[job('hmp'),'preflight']);parity.hmpCatalog=c.events.some(e=>e.title===title&&e.time===clock);parity.hmpEntry=r.status==='ready'&&posts()===0;
 }});
 const mixedBlue=`<article><h3 class="sem_tit">${title}</h3><div class="sem_detail"><p>일시 <span>${date} ${clock} ~ 23:59</span></p><p>연자 합성 강연자</p><p>포인트 제공</p></div><span class="W_status ongoing">진행 중</span><button>참여하기</button></article>`;
 await inspect('bluepharm',mixedBlue,{work:async(page,posts)=>{
  const read=readFileSync(new URL('../vendor/engine/collect-additional.js',import.meta.url),'utf8'),profile={...initialSettings().profiles.bluepharm,rowSelector:'article',titleSelector:'.sem_tit',validated:true,allowNoPagination:true};
  const c=await page.current.webContents.executeJavaScript(`(${read})(${JSON.stringify(profile)},${JSON.stringify(date)})`),r=await page.call('pc-entry.js',[job('bluepharm'),'preflight']);parity.blueCatalog=c.events.some(e=>e.title===title&&e.time===clock);parity.blueEntry=r.status==='ready'&&posts()===0;
 }});
 console.log('COLLECTOR_ENTRY_PARITY:'+JSON.stringify(parity));
 check('Hanmi classless clocks are accepted by both the original collector and PC entry reader',parity.hmpCatalog&&parity.hmpEntry);
 check('Bluepharm labelled schedule stays separate from speaker metadata in both readers',parity.blueCatalog&&parity.blueEntry);
 for(const [name,body] of [
  ['two preceding clocks',plainGrouped.replace(`<span>${clock} ~ 23:59</span><div class="subject">${title}`,`<span>${clock} ~ 23:59</span><span>00:00</span><div class="subject">${title}`)],
  ['clock after the title',plainGrouped.replace(`<span>${clock} ~ 23:59</span><div class="subject">${title}</div>`,`<div class="subject">${title}</div><span>${clock} ~ 23:59</span>`)],
  ['wrong weekday',plainGrouped.replace(date+'('+weekday+')',date+'('+wrongWeekday+')')],
  ['classless conflicting date',plainGrouped.replace(`<div class="subject">${title}`,`<span>2020-01-01</span><div class="subject">${title}`)],
  ['replay region',`<section class="replay"><h2>VOD</h2>${plainGrouped}</section>`],
 ])check('Hanmi classless group rejects '+name,(await inspect('hmp',body)).status!=='ready');
 check('two labelled Bluepharm schedules do not merge merely because their starts agree',(await inspect('bluepharm',mixedBlue.replace('<p>연자 합성 강연자</p>',`<p>일시 ${date} ${clock} ~ ${date} ${clock}</p>`))).status!=='ready');
 const tomorrow=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10),blue=value=>`<article><h3>${title}</h3><div class="sem_detail">일시 <span>${value}</span></div><span class="W_status ongoing">강의중</span><button onclick="fetch('/synthetic-entry',{method:'POST'})">참여하기</button></article>`;
 await inspect('bluepharm',blue(`${date} ${clock} ~ ${tomorrow} 23:59`),{work:async(page,posts)=>{const r=await page.call('pc-entry.js',[job('bluepharm'),'preflight']);check('Bluepharm continuous range uses its exact start date and time without submitting',r.status==='ready'&&r.targetMatched&&posts()===0);}});
 for(const [name,value] of [['backwards end',`${date} ${clock} ~ 2020-01-01 23:59`],['separate schedules',`${date} ${clock} / ${tomorrow} 23:59`],['missing start time',`${date} ~ ${tomorrow} ${clock}`]])check('Bluepharm range rejects '+name,(await inspect('bluepharm',blue(value))).status!=='ready');
 await inspect('doctorville',`<main id="lazy-catalog"></main><script>setTimeout(()=>document.getElementById('lazy-catalog').innerHTML=${JSON.stringify(doctor())},900)</script>`,{work:async(page,posts)=>{
  const directory=join(root,'lazy-preflight'),ledger=new LocalState(join(directory,'state.json')),store=new WorkflowStore(join(directory,'workflows.json'));
  const entry={...job('doctorville'),start:Date.now(),status:'reserved',nextAt:Date.now()-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);let normal=0;
  const runner=new EntryRunner({ledger,store,createPage:async()=>{normal++;throw Error('credential recovery forbidden');},createInspectionPage:async()=>page});
  await runner.preflight(key);const saved=store.entries()[0];check('native preflight waits for delayed real DOM and stable eligibility with zero submits',saved.preflight.status==='complete'&&saved.preflight.reads>=4&&saved.status==='reserved'&&normal===0&&posts()===0&&Object.keys(ledger.snapshot().jobs).length===0);
 }});
 await inspect('doctorville',doctor(),{work:async page=>{
  const future={...job('doctorville'),due:Date.now()+300000,deadline:Date.now()+900000};
  const read=await page.call('pc-entry.js',[future,'preflight']);const blocked=await page.call('pc-entry.js',[future,'click'],{navigation:true});
  check('future preflight can read eligibility while actual clicking remains outside its window',read.status==='ready'&&blocked.status==='not_open'&&(await page.current.webContents.executeJavaScript('window.syntheticClicks||0'))===0);
  await assert.rejects(page.call('pc-entry.js',[job('medigate'),'click'],{navigation:true}));check('PC entry alias refuses a cross-site job',true);
  const power=await page.current.webContents.executeJavaScript('({node:typeof require,bridge:typeof doctorGlean})');check('entry inspection retains the no-Node and no-control-bridge boundary',power.node==='undefined'&&power.bridge==='undefined');
 }});
 // Full host fallback: the original reader fails, the PC supplement finds one
 // exact target, and the original provider handler runs after durable dispatch.
 const directory=join(root,'host'),partition='entry-host-'+randomUUID(),prefs={...remotePreferences('doctorville'),partition};let posts=0,reservedBeforePost=false;
 const ledger=new LocalState(join(directory,'state.json'));ledger.setPaused(false);const store=new WorkflowStore(join(directory,'workflows.json'));store.setFeature('entry',true);
 await session.fromPartition(partition).protocol.handle('https',request=>{
  if(request.method==='POST'){
   posts++;reservedBeforePost=Object.values(JSON.parse(readFileSync(join(directory,'state.json'))).jobs).some(row=>row.state==='attempting');return new Response('{}',{headers:{'content-type':'application/json'}});
  }
  return new Response(shell(corrected.replace('window.syntheticClicks=(window.syntheticClicks||0)+1',"fetch('/synthetic-entry',{method:'POST'})")),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const runner=new EntryRunner({ledger,store,createPage:async(_site,signal)=>new AutomationPage('doctorville',signal,prefs)});
 const entry={...job('doctorville'),start:Date.now(),status:'reserved',nextAt:Date.now()-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);
 await runner.run(entry);const receipt=store.entries()[0];check('real PC fallback calls the provider once after durable dispatch',posts===1&&reservedBeforePost&&receipt.status==='clicked');
 check('a clicked PC fallback cannot be automatically re-reserved',runner.retryJob(key)===false&&posts===1);
 check('entry report does not turn navigation alone into confirmed playback or site credit',receipt.receipt.playback!=='playing_observed'&&!Object.values(ledger.snapshot().jobs).some(row=>row.state==='confirmed'));
 await inspect('doctorville',sharedList,{work:async(page,submissions)=>{
  const folder=join(root,'shared-list-host'),ledger=new LocalState(join(folder,'state.json')),store=new WorkflowStore(join(folder,'workflows.json'));ledger.setPaused(false);store.setFeature('entry',true);
  const entry={...job('doctorville'),start:Date.now(),status:'reserved',nextAt:Date.now()-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);let durable=false;
  const call=page.call.bind(page);page.call=async(name,args,options)=>{if(args[1]==='click')durable=Object.values(JSON.parse(readFileSync(join(folder,'state.json'))).jobs).some(row=>row.state==='attempting');return call(name,args,options);};
  const runner=new EntryRunner({ledger,store,createPage:async()=>page});await runner.run(entry);
  check('Doctorville shared list fallback dispatches its original provider handler only after durable recording',submissions()===1&&durable&&store.entries()[0].status==='clicked');
  check('Doctorville shared list fallback preserves consumption and refuses another automatic attempt',runner.retryJob(key)===false&&submissions()===1);
 }});
 const hmpDirectory=join(root,'hmp-host'),hmpPartition='entry-hmp-host-'+randomUUID(),hmpPrefs={...remotePreferences('hmp'),partition:hmpPartition};let hmpPosts=0,hmpReserved=false;
 const hmpLedger=new LocalState(join(hmpDirectory,'state.json'));hmpLedger.setPaused(false);const hmpStore=new WorkflowStore(join(hmpDirectory,'workflows.json'));hmpStore.setFeature('entry',true);
 await session.fromPartition(hmpPartition).protocol.handle('https',request=>{
  if(request.method==='POST'){hmpPosts++;hmpReserved=Object.values(JSON.parse(readFileSync(join(hmpDirectory,'state.json'))).jobs).some(row=>['attempting','unknown'].includes(row.state)&&row.slot===32);return new Response('{}',{headers:{'content-type':'application/json'}});}
  return new Response(shell(plainGrouped),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 let hmpNow=kstInstant(date,clock)+1000;const hmpRunner=new EntryRunner({ledger:hmpLedger,store:hmpStore,now:()=>hmpNow,sleep:async ms=>{hmpNow+=ms;await waitForDispatchWindow(ms);},createPage:async(_site,signal)=>syntheticEntryClock(new AutomationPage('hmp',signal,hmpPrefs),()=>hmpNow)}),hmpEntry={...entry,...job('hmp')};hmpStore.putEntry(hmpEntry);
 await hmpRunner.run(hmpEntry);const hmpResult=hmpStore.entries()[0];
 check('native Hanmi supplemental click preserves schema2 checkpoint lease and the +25 schedule',hmpPosts===1&&hmpReserved&&hmpResult.receipt.status==='clicked'&&hmpResult.slot===1&&hmpResult.status==='reserved');
 const blueDir=join(root,'blue-host'),bluePartition='entry-blue-'+randomUUID(),blueLedger=new LocalState(join(blueDir,'state.json')),blueStore=new WorkflowStore(join(blueDir,'workflows.json'));let bluePosts=0,blueLease=false;
 blueLedger.setPaused(false);blueStore.setFeature('entry',true);
 const blueBody=blue(`${date} ${clock} ~ ${tomorrow} 23:59`).replace('<h3>','<span class="date">신청기간 2020-01-01</span><h3>');
 await session.fromPartition(bluePartition).protocol.handle('https',request=>{
  if(request.method==='POST'){bluePosts++;blueLease=Object.values(JSON.parse(readFileSync(join(blueDir,'state.json'))).jobs).some(row=>row.state==='attempting');return new Response('{}');}
  return new Response(shell(blueBody),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const blueRunner=new EntryRunner({ledger:blueLedger,store:blueStore,createPage:async(_site,signal)=>new AutomationPage('bluepharm',signal,{...remotePreferences('bluepharm'),partition:bluePartition})}),blueEntry={...entry,...job('bluepharm')};blueStore.putEntry(blueEntry);
 await blueRunner.run(blueEntry);
 check('native Bluepharm timed supplement calls its original ongoing button once after the durable lease',bluePosts===1&&blueLease&&blueStore.entries()[0].status==='clicked');
 check('Bluepharm inspected schedule survives restart without exposing raw links',new WorkflowStore(join(blueDir,'workflows.json')).diagnostics().entries[0].inspection.timeMatches===1&&!JSON.stringify(blueStore.diagnostics()).includes('https:'));
 for(const scenario of ['exact','plain_detail','ended_detail','wrong_date','end_time','title_date_only','duplicate','unsafe_link']){
  const dir=join(root,'doctor-detail-'+scenario),partition='doctor-detail-'+randomUUID(),ledger=new LocalState(join(dir,'state.json')),store=new WorkflowStore(join(dir,'workflows.json'));ledger.setPaused(false);store.setFeature('entry',true);let posts=0,details=0,durable=false,now=Date.now();
  const shownTitle=scenario==='title_date_only'?title+' '+date:title;
  const card=`<a class="list_detail" href="/seminar/seminarDetail?seminarId=17${scenario==='unsafe_link'?'&token=PRIVATE':''}"><strong class="tit">${shownTitle}</strong><div class="time"><span class="start">${clock}</span></div></a>`;
  const detail=['plain_detail','ended_detail'].includes(scenario)?detailHeader(scenario==='ended_detail'?'<span>종료된 세미나입니다.</span>':`<button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button>`):`<section><h2>${shownTitle}</h2>${scenario==='title_date_only'?'':`<p class="detail_date">${scenario==='wrong_date'?'2020-01-01':date}</p>`}<p class="time">${scenario==='end_time'?'00:00 ~ '+clock:clock+' ~ 23:59'}</p><button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button></section>`;
  await session.fromPartition(partition).protocol.handle('https',request=>{
   if(request.method==='POST'){posts++;durable=Object.values(JSON.parse(readFileSync(join(dir,'state.json'))).jobs).some(row=>row.state==='attempting');return new Response('{}');}
   const isDetail=new URL(request.url).pathname==='/seminar/seminarDetail';if(isDetail)details++;
   return new Response(shell(isDetail?detail:card+(scenario==='duplicate'?card:'')),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const entry={...job('doctorville'),title:shownTitle,start:now,status:'reserved',nextAt:now-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);
  const runner=new EntryRunner({ledger,store,now:()=>now,sleep:async ms=>{now+=ms;await waitForDispatchWindow(ms);},createPage:async(_site,signal)=>new AutomationPage('doctorville',signal,{...remotePreferences('doctorville'),partition})});
  await runner.run(entry);await new Promise(resolve=>setTimeout(resolve,100));
  check('Doctorville '+scenario+' reads a single observed detail only when the list title and link are unique',details===(['duplicate','unsafe_link'].includes(scenario)?0:1));
  check('Doctorville '+scenario+' requires fresh detail date/start/title before durable entry dispatch',['exact','plain_detail'].includes(scenario)?posts===1&&durable&&store.entries()[0].status==='clicked':posts===0&&Object.keys(ledger.snapshot().jobs).length===0);
  if(scenario==='ended_detail')check('Doctorville closed detail is recorded as ended without consuming an entry lease',store.entries()[0].status==='lecture_ended'&&posts===0&&Object.keys(ledger.snapshot().jobs).length===0);
 }
 // The reported failure class is a missing list date with valid start fields
 // and repeated titles. No private DOM, titles, dates or IDs are reproduced.
 const refUrl='https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=17';
 const refCard=id=>`<div><a class="list_detail" href="/seminar/seminarDetail?seminarId=${id}"><strong class="tit">${title}</strong><div class="time"><span class="start">${clock}</span> ~ 23:59</div></a></div>`;
 const refList=`<main><h2>2020.01.01</h2>${refCard(16)}<h2>${date.replaceAll('-','.')}</h2>${refCard(17)}</main>`;
 let observed;
 await inspect('doctorville',refList,{work:async page=>{
  const r=await page.call('pc-entry.js',[job('doctorville'),'preflight']),c=await catalog(page,'doctorville');observed=c.events;
  check('raw list inspection reproduces missing dates while its dedicated starts and repeated titles are present',r.status==='target_missing'&&r.dateMissingCards===2&&r.startInvalidCards===0&&r.sharedDateCards===0);
  check('the original collector retains the exact dated lecture identity despite the failed list entry inspection',observed.length===1&&observed[0].url===refUrl&&observed[0].time===clock);
 }});
 for(const scenario of ['preflight','entry','wrong_date','wrong_start','wrong_title','ambiguous_reference','login_redirect','unexpected_redirect','changed_before_click','waiting_button','changed_catalog_preflight','changed_catalog_entry','changed_catalog_original_detail','different_start_identity']){
  const dir=join(root,'catalog-reference-'+scenario),partition='catalog-reference-'+randomUUID(),ledger=new LocalState(join(dir,'state.json')),store=new WorkflowStore(join(dir,'workflows.json'));let now=Date.now(),posts=0,durable=false;const details=[];
  const isEntry=['entry','wrong_start','changed_before_click','changed_catalog_entry','changed_catalog_original_detail','different_start_identity'].includes(scenario),changedClock=clock==='00:00'?'00:01':'00:00',changedCatalog=scenario.startsWith('changed_catalog');
  const expectsPost=['entry','changed_catalog_original_detail'].includes(scenario);
  if(isEntry){ledger.setPaused(false);store.setFeature('entry',true);}
  const catalogStore=new CatalogStore(join(dir,'catalog.json'));
  const catalogEvents=changedCatalog?observed.map(row=>({...row,time:changedClock})):['ambiguous_reference','different_start_identity'].includes(scenario)?[...observed,{...observed[0],id:'b'.repeat(64),lectureIdentity:parseOfficialIdentity('doctorville',refUrl.replace('=17','=18')),time:scenario==='different_start_identity'?changedClock:clock,url:refUrl.replace('=17','=18')}]:observed;
  catalogStore.record('doctorville',date,{status:'review',coverage:true,events:catalogEvents});
  const savedCatalog=new CatalogStore(join(dir,'catalog.json'));
  const detail=detailHeader(scenario==='waiting_button'?'<button>신청취소</button>':`<button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button>`,(scenario==='wrong_date'?'2020-01-01':date)+' '+(['wrong_start','changed_catalog_preflight','changed_catalog_entry'].includes(scenario)?changedClock:clock)+' ~ 23:59',scenario==='wrong_title'?'별도 합성 강의':title);
  await session.fromPartition(partition).protocol.handle('https',request=>{
   if(request.method!=='GET'){posts++;durable=Object.values(JSON.parse(readFileSync(join(dir,'state.json'))).jobs).some(r=>r.state==='attempting');return new Response('{}');}
   const u=new URL(request.url),isDetail=u.pathname==='/seminar/seminarDetail';
   if(isDetail){details.push(u.searchParams.get('seminarId'));if(['login_redirect','unexpected_redirect'].includes(scenario))return new Response(null,{status:302,headers:{location:scenario==='login_redirect'?'/login':'/'}});}
   return new Response(shell(isDetail?detail:u.pathname==='/login'?'<input type="password">':refList),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const entry={...job('doctorville'),start:now,status:'reserved',nextAt:now-1,retries:0,attempts:[],entryAttempted:false,...(scenario==='waiting_button'?{due:now+300000,deadline:now+900000}:{})};store.putEntry(entry);
  const create=async(_site,signal)=>{
   const page=new AutomationPage('doctorville',signal,{...remotePreferences('doctorville'),partition});
   if(scenario==='changed_before_click'){
    const call=page.call.bind(page);page.call=async(name,args,options)=>{if(args[1]==='click')await page.current.webContents.executeJavaScript("document.querySelector('section>div>div').textContent='2020-01-01'");return call(name,args,options);};
   }return page;
  };
  let recoveryPages=0;
  const runner=new EntryRunner({ledger,store,catalog:d=>savedCatalog.view(d).results,createInspectionPage:create,createPage:isEntry?create:async()=>{recoveryPages++;throw Error('read-only preflight cannot recover');},now:()=>now,sleep:async ms=>{now+=ms;await waitForDispatchWindow(ms);}});
  if(isEntry)await runner.run(entry);else await runner.preflight(key);
  const result=store.entries()[0],receipt=isEntry?result.receipt:result.preflight;
  const expected={preflight:'complete',entry:'clicked',wrong_date:'target_missing',wrong_start:'target_missing',wrong_title:'target_missing',ambiguous_reference:'ambiguous',login_redirect:'login',unexpected_redirect:'blocked',changed_before_click:'unknown',waiting_button:'not_open',changed_catalog_preflight:'target_missing',changed_catalog_entry:'target_missing',changed_catalog_original_detail:'clicked',different_start_identity:'ambiguous'}[scenario];
  check('catalog detail '+scenario+' retains fresh detail validation and its exact result',receipt.status===expected);
  check('catalog detail '+scenario+' reads only its single observed identity',details.length===(['ambiguous_reference','different_start_identity'].includes(scenario)?0:1)&&details.every(id=>id==='17'));
  check('catalog detail '+scenario+' preserves read-only checks and durable dispatch',expectsPost?posts===1&&durable:posts===0&&recoveryPages===0&&(scenario==='changed_before_click'?runner.retryJob(key)===false:Object.keys(ledger.snapshot().jobs).length===0));
  if(['changed_catalog_preflight','changed_catalog_entry','wrong_start'].includes(scenario))check('catalog detail '+scenario+' identifies a fresh start mismatch without rewriting timing',receipt.reason==='scope_changed'&&result.time===entry.time&&result.start===entry.start&&result.due===entry.due&&result.deadline===entry.deadline);
 }

 for(const scenario of ['later','earlier','retry','wrong_detail','ambiguous','changed_identity','cancelled','consumed','expired','storage_failure','redirect','detail_corrects_catalog','live_after_expiry','live_until_end','live_missing_end','live_ended','live_unregistered']){
  const dir=join(root,'schedule-refresh-'+scenario),partition='refresh-'+randomUUID(),ledger=new LocalState(join(dir,'state.json'));ledger.setPaused(false);let fail=false,posts=0,reads=0,actionPages=0,now=kstInstant(date,'09:00');
  const store=new WorkflowStore(join(dir,'workflows.json'),{commit:(file,data)=>{if(fail)throw Error('disk_full');atomicJson(file,data);}});store.setFeature('entry',true);
  const catalogStore=new CatalogStore(join(dir,'catalog.json')),oldTime=scenario==='earlier'?'13:30':'12:20',newTime=scenario==='earlier'?'12:20':'12:45';
  const event={site:'doctorville',date,time:oldTime,title,url:refUrl};catalogStore.record('doctorville',date,{status:'review',events:[event]},now);
  const detailTime=scenario==='wrong_detail'?oldTime:scenario==='detail_corrects_catalog'?'13:05':newTime,detailEnd=scenario==='live_ended'?'13:00':scenario.startsWith('live_')?'14:00':'23:59';
  const detail=detailHeader(scenario==='live_unregistered'?'<button>신청하기</button>':`<button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button>`,date+' '+detailTime+(scenario==='live_missing_end'?'':' ~ '+detailEnd));
  await session.fromPartition(partition).protocol.handle('https',request=>{
   if(request.method!=='GET'){posts++;return new Response('{}');}
   const u=new URL(request.url),isDetail=u.pathname==='/seminar/seminarDetail';if(isDetail){reads++;if(scenario==='redirect')return new Response(null,{status:302,headers:{location:'/'}});}
   const datedOldList=doctor('',date,oldTime).replace('seminarId=11','seminarId=17');
   return new Response(shell((isDetail?detail:datedOldList)+`<script>Date.now=()=>${now}</script>`),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const runner=new EntryRunner({ledger,store,catalog:d=>catalogStore.view(d).results,now:()=>now,sleep:async ms=>{now+=ms;await waitForDispatchWindow(ms);},createInspectionPage:async(_site,signal)=>syntheticEntryClock(new AutomationPage('doctorville',signal,{...remotePreferences('doctorville'),partition}),()=>now),createPage:async()=>{actionPages++;throw Error('revision cannot recover credentials or enter');}});
  runner.reserveCatalog(date,catalogStore.view(date).results);let row=store.entries()[0];
  if(scenario==='retry')store.updateEntry(row.key,{retries:2,nextAt:kstInstant(date,'12:15')});
  if(scenario==='cancelled')runner.cancelJob(row.key);
  if(scenario==='consumed'){
   now=row.due;const input={site:row.site,kind:'entry',date,target:row.key,slot:0,dueAt:row.due,deadline:row.deadline},ticket=ledger.reserve(input,now);ledger.beginDispatch(ticket,now);ledger.finish(ticket,'unknown',now);
  }
  if(scenario==='expired')now=kstInstant(date,'12:31');
  if(scenario.startsWith('live_')){now=kstInstant(date,scenario==='live_until_end'?'13:58':'13:30');store.updateEntry(row.key,{status:'expired'});}
  const changed={...event,time:newTime},events=scenario==='ambiguous'?[changed,{...changed,id:'b'.repeat(64),url:refUrl.replace('17','18')}]:scenario==='changed_identity'?[{...changed,url:refUrl.replace('17','18')}]:[changed];
  catalogStore.record('doctorville',date,{status:'review',events},now);const before=readFileSync(join(dir,'workflows.json'),'utf8'),ledgerBefore=readFileSync(join(dir,'state.json'),'utf8');runner.reserveCatalog(date,catalogStore.view(date).results);
  if(scenario==='storage_failure')fail=true;
  let threw=false;try{await runner.reviseSchedule(row.key);}catch(error){threw=error.message==='storage_error';}
  row=store.entries()[0];const updated=['later','earlier','retry','expired','ambiguous','detail_corrects_catalog','live_after_expiry','live_until_end'].includes(scenario),eligible=!['changed_identity','cancelled','consumed'].includes(scenario),late=['live_after_expiry','live_until_end'].includes(scenario);
  check('fresh schedule '+scenario+' changes persisted timing only after exact detail evidence',updated?row.time===detailTime&&row.start===kstInstant(date,detailTime)&&row.due===(late?now:kstInstant(date,detailTime)-3000000)&&row.deadline===(late?Math.min(kstInstant(date,detailEnd),now+600000):kstInstant(date,detailTime)+600000)&&row.nextAt===Math.max(row.due,now)&&row.scheduleChanges.length===1:scenario==='wrong_detail'?row.time===oldTime&&row.scheduleChanges===undefined:scenario==='changed_identity'?JSON.stringify(row)===JSON.stringify(JSON.parse(before).entries[row.key])&&store.entries().length===2:readFileSync(join(dir,'workflows.json'),'utf8')===before);
  check('fresh schedule '+scenario+' reads at most its one observed detail',reads===(eligible?1:0));
  check('fresh schedule '+scenario+' is read-only and leaves durable entry bytes unchanged',posts===0&&actionPages===0&&readFileSync(join(dir,'state.json'),'utf8')===ledgerBefore);
  if(scenario==='retry')check('fresh schedule retry retains its previous retry allowance',row.retries===2);
  if(scenario==='storage_failure')check('fresh schedule failed persistence is visible and produces no new reservation',threw&&store.failed===true&&row.time===oldTime);
  if(['live_after_expiry','detail_corrects_catalog'].includes(scenario)){
   runner.createPage=async(_site,signal)=>{actionPages++;return syntheticEntryClock(new AutomationPage('doctorville',signal,{...remotePreferences('doctorville'),partition}),()=>now);};
   now=Math.max(now,row.due);await runner.run(row);
   if(!(reads===2&&posts===1&&actionPages===1&&store.entries()[0].status==='clicked'))console.log('ID148_SCHEDULE_DEBUG:'+JSON.stringify({scenario,reads,posts,actionPages,row:store.entries()[0],ledger:ledger.snapshot()}));
   check('fresh schedule '+scenario+' reopens the verified detail despite the dated stale list and dispatches once',reads===2&&posts===1&&actionPages===1&&store.entries()[0].status==='clicked'&&Object.keys(ledger.snapshot().jobs).length===1);
  }
 }
 for(const scenario of ['end_clock','title_clock']){
  const shownTitle=scenario==='title_clock'?'합성 입장 12:20':title,actualStart=scenario==='end_clock'?'11:50':'12:45',actualEnd=scenario==='end_clock'?'12:20':'13:45',wanted='12:20';
  const card=`<a class="list_detail" href="/seminar/seminarDetail?seminarId=17"><strong class="tit">${shownTitle}</strong><p class="date">${date}</p><div class="time"><span class="start">${actualStart}</span> ~ ${actualEnd}</div><button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button></a>`;
  await inspect('doctorville',card,{work:async page=>{const r=await page.call('auto-entry.js',[{...job('doctorville'),title:shownTitle,time:wanted},'inspect']);check('original Doctorville '+scenario+' identifies the independent changed start',r.status==='schedule_changed'&&r.observedTime===actualStart);}});
  const dir=join(root,'strict-original-'+scenario),partition='strict-'+randomUUID(),ledger=new LocalState(join(dir,'state.json')),store=new WorkflowStore(join(dir,'workflows.json'));ledger.setPaused(false);store.setFeature('entry',true);let posts=0,now=Date.now();
  await session.fromPartition(partition).protocol.handle('https',request=>{
   if(request.method!=='GET'){posts++;return new Response('{}');}
   const detail=new URL(request.url).pathname==='/seminar/seminarDetail';return new Response(shell(detail?detailHeader(`<button onclick="fetch('/synthetic-entry',{method:'POST'})">입장하기</button>`,date+' '+actualStart+' ~ '+actualEnd,shownTitle):card),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const entry={...job('doctorville'),title:shownTitle,time:wanted,start:now,status:'reserved',nextAt:now-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);
  await new EntryRunner({ledger,store,now:()=>now,sleep:async ms=>{now+=ms;await new Promise(resolve=>setTimeout(resolve,0));},createPage:async(_site,signal)=>syntheticEntryClock(new AutomationPage('doctorville',signal,{...remotePreferences('doctorville'),partition}),()=>now)}).run(entry);
  check('PC host '+scenario+' rejects a ready original reader before any durable dispatch',posts===0&&Object.keys(ledger.snapshot().jobs).length===0&&store.entries()[0].receipt.reason==='scope_changed');
 }

 await inspect('doctorville',refList,{work:async page=>{
  await assert.rejects(page.call('pc-entry.js',[job('doctorville'),'schedule-inspect']),/policy_rejected/);
  check('schedule observation cannot run on a list or grant navigation permission',true);
 }});
 await inspect('doctorville',detailHeader('<button onclick="window.syntheticEntryClicks++">입장하기</button>','2020-01-01 12:45 ~ 13:45'),{url:refUrl,job:{date:'2020-01-01',time:'12:45',entryClosesAt:Date.now()+600000},mode:'click',work:async page=>{
  const r=await page.call('pc-entry.js',[{...job('doctorville'),date:'2020-01-01',time:'12:45',entryClosesAt:Date.now()+600000},'click']);
  check('a recovered entry still rejects a freshly ended detail before the original click',r.status==='lecture_ended');
 }});
 await nov11Cases({root,date,title,clock,check,inspect,job,detailHeader});
 await nov06Cases({root,date,title,clock,check,inspect,job,detailHeader});
 await v156Cases({root,date,check});
 await medigateCountCases({root,check});
 await (await import("./electron-v161-cases.mjs")).v161Cases(check);
 await portingCases(check);
 check('all inspection and entry windows are released',BrowserWindow.getAllWindows().length===0);
 mkdirSync(new URL('../verification/',import.meta.url),{recursive:true});writeFileSync(new URL('../verification/electron-entry.json',import.meta.url),JSON.stringify({runtime:{platform:process.platform,electron:process.versions.electron,chromium:process.versions.chrome},environment:'Linux Electron45; synthetic HTTPS; PC exact entry and read-only preflight',checks:checks.length,passed:checks,actualProviderVerified:false,windowsVerified:false},null,2)+'\n');
 console.log('ELECTRON_ENTRY_PASS:'+checks.length);app.quit();
}
run().catch(error=>{console.error('ELECTRON_ENTRY_FAIL:'+error.stack);for(const window of BrowserWindow.getAllWindows())window.destroy();app.exit(1);});
app.on('quit',()=>{try{rmSync(root,{recursive:true,force:true});}catch{}});
