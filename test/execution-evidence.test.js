import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore,cleanReceipt} from '../src/workflow-store.js';
import {EntryRunner} from '../src/entry-runner.js';
import {DailyRunner} from '../src/daily-runner.js';
import {AutomationController} from '../src/automation-controller.js';
import {DeveloperJournal} from '../editions/developer/developer-journal.js';
import {createDeveloperTools} from '../editions/developer/developer-tools.js';
import {dailyEvidenceLabel,entrySummary,entrySessionSummary,entryFailureLabel,entryEvidenceLabel,preflightLabel,entryRunVersion} from '../src/execution-presentation.js';
import {kstDate,kstInstant} from '../src/schedule.js';
const date=kstDate(),at=time=>kstInstant(date,time);
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'pc-evidence-'));t.after(()=>rmSync(root,{recursive:true,force:true}));let now=at('12:00');
 const ledger=new LocalState(join(root,'state.json')),store=new WorkflowStore(join(root,'workflows.json')),clock={now:()=>now,set:value=>{now=value;},sleep:async ms=>{now+=ms;}};
 const event={site:'medigate',date,time:'13:00',title:'합성 입장 검증'};
 return {root,ledger,store,clock,event};
}
const page=handler=>({closed:false,url:'https://new.medigate.net/symposium',version:1,route:'catalog',load:async()=>{},call:handler,close(){this.closed=true;},allowPopups(){}});
function reserve(s,options={}){s.store.setFeature('entry',true);const runner=new EntryRunner({...s,now:s.clock.now,sleep:s.clock.sleep,...options});runner.reserveCatalog(date,{medigate:{status:'review',events:[s.event]}});return runner;}
test('completed provider observations never imply that mobile or the current PC caused the completion',()=>{
 assert.match(dailyEvidenceLabel({status:'complete',attempted:false}),/기존 완료.*PC 새 제출 없음/);
 assert.match(dailyEvidenceLabel({status:'complete',attempted:true,submitted:false}),/이력.*상태 확인/);
 assert.match(dailyEvidenceLabel({status:'complete',submitted:true}),/PC 제출 후.*관찰/);
 assert.match(dailyEvidenceLabel({status:'complete'}),/미기록/);
 assert.doesNotMatch(dailyEvidenceLabel({status:'complete',attempted:false}),/모바일/);
 assert.equal(entryRunVersion({receipt:{checkedAt:20},executionFinishedAt:10,executionVersion:'0.1.0-preview.12'}),'');
 assert.equal(entryRunVersion({receipt:{checkedAt:20},executionFinishedAt:20,executionVersion:'0.1.0-preview.12'}),'0.1.0-preview.12');
});
test('five Hanmi clicks remain one lecture and never become confirmed playback or credit',()=>{
 const attempts=Array.from({length:5},()=>({status:'clicked',attempted:true,navigationObserved:true,playback:'inaccessible'})),job={status:'clicked',attempts,receipt:attempts.at(-1)};
 const summary=entrySummary([job,{status:'button_missing'},{site:'hmp',status:'reserved'}]);
 assert.deepEqual(summary,{reservations:3,waiting:1,pcClickedJobs:1,pcClicks:5,needsAttention:1,manual:0});
 assert.match(entryEvidenceLabel(job),/PC 클릭 확인.*이동 확인/);
 assert.match(entryEvidenceLabel(job),/관찰 불가.*출석·적립 미확인/);
 assert.match(entryFailureLabel({receipt:{titleMatches:1,scheduleMatches:0,attempted:false}}),/날짜·시작 시각.*클릭 없음/);
 assert.match(entryFailureLabel({receipt:{status:'network',reason:'time_limit',attempted:false}}),/확인 시간 초과.*클릭 없음/);
 assert.match(entryFailureLabel({receipt:{status:'expired',reason:'expired',attempted:false}}),/기한이 지남.*클릭 없음/);
 assert.match(entryFailureLabel({receipt:{status:'unknown',reason:'time_limit',attempted:true}}),/불확실.*재제출 안 함/);
 assert.match(preflightLabel({status:'complete'}),/실제 클릭 없음/);
 assert.match(preflightLabel({status:'target_missing',reason:'scope_changed'}),/예약과 사이트의 시작 시각이 다름/);
 assert.match(entryFailureLabel({receipt:{status:'target_missing',reason:'scope_changed',titleMatches:1,scheduleMatches:0,attempted:false}}),/예약한 시작 시각과 사이트의 시작 시각이 다름.*클릭 없음/);
});
test('preflight uses only its separate read-only page and leaves dispatch ledger and reservation untouched',async t=>{
 const s=setup(t);let loginOrEntry=0,inspections=0;
 const runner=reserve(s,{createPage:async()=>{loginOrEntry++;throw Error('must not recover');},createInspectionPage:async()=>page(async(name,[job,mode])=>{assert.equal(name,'pc-entry.js');assert.equal(mode,'preflight');inspections++;return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};})});
 s.store.setFeature('entry',false);const before=s.store.entries()[0],ledgerBefore=JSON.stringify(s.ledger.snapshot());
 assert.equal((await runner.preflight(before.key)).ok,true);
 const {preflight,inspection,...after}=s.store.entries()[0];assert.deepEqual(after,before);assert.equal(inspection.readOnly,true);assert.equal(preflight.status,'complete');assert.equal(preflight.attempted,false);assert.equal(inspections,2);assert.equal(loginOrEntry,0);assert.equal(JSON.stringify(s.ledger.snapshot()),ledgerBefore);assert.equal(existsSync(join(s.root,'state.json')),false);
 assert.equal(new WorkflowStore(join(s.root,'workflows.json')).entries()[0].preflight.status,'complete');
});
test('a manual site owner or absent inspection transport cannot trigger preflight login recovery',async t=>{
 const s=setup(t);let created=0;const runner=reserve(s,{isManualOpen:()=>true,createPage:async()=>{created++;}});
 assert.equal((await runner.preflight(s.store.entries()[0].key)).ok,false);runner.isManualOpen=()=>false;
 assert.equal((await runner.preflight(s.store.entries()[0].key)).ok,false);assert.equal(created,0);
});
test('cancelled preflight ignores a late ready result and preserves the entry reservation',async t=>{
 const s=setup(t);let deliver;const late=new Promise(resolve=>{deliver=resolve;});
 const runner=reserve(s,{createInspectionPage:async()=>page(async()=>late)}),key=s.store.entries()[0].key;
 const checking=runner.preflight(key);await new Promise(resolve=>setImmediate(resolve));runner.cancel();deliver({status:'ready',targetMatched:true,titleMatches:1,entryControls:1});await checking;
 assert.deepEqual(s.store.entries()[0].inspection,{status:'cancelled',reason:'cancelled',readOnly:true,checkedAt:s.clock.now()});
 assert.equal(s.store.entries()[0].status,'reserved');assert.equal(s.store.entries()[0].preflight.status,'cancelled');assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);assert.equal(runner.busy,false);
});
test('an entry becoming due interrupts preflight rather than waiting for its page read',async t=>{
 const s=setup(t);s.ledger.setPaused(false);let aborted=false,deliver;
 const controller=new AutomationController({file:join(s.root,'workflows.json'),ledger:s.ledger,createPage:async()=>{throw Error('unexpected dispatch');},createInspectionPage:async(_site,signal)=>{signal.addEventListener('abort',()=>{aborted=true;},{once:true});return page(async()=>new Promise(resolve=>{deliver=resolve;}));},isManualOpen:()=>false,catalog:()=>({}),catalogBusy:()=>false,queueCatalog(){},yieldCatalog(){},now:s.clock.now});
 t.after(()=>controller.close());clearInterval(controller.timer);controller.store.setFeature('entry',true);controller.entry.reserveCatalog(date,{medigate:{status:'review',events:[s.event]}});
 const job=controller.store.entries()[0],checking=controller.preflightEntry(job.key);await new Promise(resolve=>setImmediate(resolve));s.clock.set(job.due);controller.tick();assert.equal(aborted,true);
 controller.closed=true;deliver({status:'ready',targetMatched:true});await checking;
 assert.equal(controller.store.entries()[0].preflight.status,'cancelled');assert.equal(controller.store.entries()[0].status,'reserved');assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('PC entry fallback dispatch is durable, binds its own click adapter and cannot repeat after lost response',async t=>{
 const s=setup(t);s.ledger.setPaused(false);s.clock.set(at('13:00:30'));let sent=0;
 const runner=reserve(s,{createPage:async()=>page(async(name,[_job,mode])=>{
  if(name==='auto-entry.js')return {status:'ambiguous',targetMatched:false,matchedTargets:2};
  assert.equal(name,'pc-entry.js');if(mode==='inspect')return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};
  assert.equal(Object.values(s.ledger.snapshot().jobs)[0].state,'attempting');sent++;throw Error('network_error');
 })});
 await runner.run(runner.due());assert.equal(sent,1);const job=s.store.entries()[0];assert.equal(job.status,'unknown');assert.equal(job.entryAttempted,true);assert.equal(runner.retryJob(job.key),false);
 assert.equal(new LocalState(join(s.root,'state.json')).snapshot().jobs[Object.keys(s.ledger.snapshot().jobs)[0]].state,'unknown');
});
test('cancellation cannot overwrite an entry awaiting its click result or a confirmed click',async t=>{
 const s=setup(t),pending=Promise.withResolvers(),sent=Promise.withResolvers();
 s.ledger.setPaused(false);s.clock.set(at('13:00:30'));
 const runner=reserve(s,{createPage:async()=>page(async(_name,[_job,mode])=>{
  if(mode==='click'){sent.resolve();return pending.promise;}
  return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};
 })});
 const job=runner.due(),active=runner.run(job);
 await sent.promise;
 try{
  assert.equal(runner.cancelJob(job.key),false);
  assert.equal(runner.cancelJob(job.key,true),false);
  assert.equal(s.store.entries()[0].status,'attempting');
 }finally{pending.resolve({status:'clicked'});await active;}
 const [result]=s.store.entries();
 assert.equal(result.status,'clicked');
 assert.equal(runner.cancelJob(job.key),false);
 assert.equal(entrySummary([result]).pcClicks,1);
 assert.deepEqual(new WorkflowStore(join(s.root,'workflows.json')).entries(),[result]);
});
test('a received click or consumed slot protects a stale unattempted reservation from edits',t=>{
 for(const proof of ['ledger','receipt','history']){
  const s=setup(t),runner=reserve(s),[job]=s.store.entries();
  if(proof==='ledger'){
   s.ledger.setPaused(false);
   const ticket=s.ledger.reserve({site:job.site,kind:'entry',target:job.key,date,slot:job.slot,dueAt:job.due,deadline:job.deadline},job.due);
   assert.ok(s.ledger.beginDispatch(ticket,job.due));
  }else{
   const result=cleanReceipt({status:'clicked',reason:'clicked',attempted:true,slot:job.slot,due:job.due},job.due);
   s.store.updateEntry(job.key,proof==='receipt'?{receipt:result}:{attempts:[result]});
  }
  const before=s.store.entries();
  assert.equal(runner.cancelJob(job.key),false,proof);
  assert.equal(runner.cancelJob(job.key,true),false,proof);
  assert.equal(runner.retryJob(job.key),false,proof);
  assert.deepEqual(s.store.entries(),before);
 }
});
test('contradictory attempt evidence excludes only the affected occurrence from scheduled and direct work',async t=>{
 for(const proof of ['receipt','unknown','history','ledger']){
  const s=setup(t);let pages=0;
  const open=async()=>{pages++;return page(async()=>({status:'ready',targetMatched:true}));};
  const runner=reserve(s,{createPage:open,createInspectionPage:open}),[job]=s.store.entries();
  s.ledger.setPaused(false);s.clock.set(job.due);
  if(proof==='ledger'){
   const ticket=s.ledger.reserve({site:job.site,kind:'entry',target:job.key,date,slot:job.slot,dueAt:job.due,deadline:job.deadline},job.due);
   assert.ok(s.ledger.beginDispatch(ticket,job.due));
  }else{
   const receipt=cleanReceipt({status:proof==='unknown'?'unknown':'clicked',attempted:true,slot:job.slot,due:job.due},job.due);
   s.store.updateEntry(job.key,proof==='history'?{attempts:[receipt]}:{receipt});
  }
  const [before]=s.store.entries(),ledger=s.ledger.snapshot();
  assert.equal(runner.due(),null,proof);
  assert.equal((await runner.preflight(job.key)).reason,'duplicate_prevented');
  await runner.run(job);
  assert.equal(pages,0);
  const [visible]=runner.entriesForDisplay();
  assert.equal(visible.attemptConflict,true);
  assert.equal(entrySummary([visible]).needsAttention,1);
  assert.equal(entrySummary([visible]).waiting,0);
  runner.reserveCatalog(date,{medigate:{status:'review',events:[{...s.event,time:'13:20'},{...s.event,title:'별도 합성 강의'}]}});
  assert.equal(runner.due()?.title,'별도 합성 강의');
  s.clock.set(job.deadline+1);runner.due();
  assert.deepEqual(s.store.entryByKey(job.key,date),before);
  assert.deepEqual(s.ledger.snapshot(),ledger);
 }
});
test('an old control action cannot edit another account, worker or time slot with the same reservation key',t=>{
 for(const change of ['account','owner','time','title']){
  const s=setup(t);let epoch=0;
  if(change==='title')s.event.url='https://new.medigate.net/symposium/847';
  const runner=reserve(s,{contextEpoch:()=>epoch}),[job]=s.store.entries();
  s.store.updateEntry(job.key,{status:'network'});
  const [before]=runner.entriesForDisplay();
  assert.match(before.actions.scope,/^[a-f0-9]{64}$/);
  assert.ok(runner.currentAction(job.key,before.actions.scope));
  if(change==='account')epoch++;
  if(change==='title')s.store.updateEntry(job.key,{title:'변경한 합성 강의'});
  if(change==='owner')s.store.updateEntry(job.key,{entryOwner:'c'.repeat(32)});
  if(change==='time')s.store.updateEntry(job.key,{time:'13:10',start:job.start+600000,due:job.due+600000,deadline:job.deadline+600000});
  const unchanged=s.store.entries();
  assert.equal(runner.currentAction(job.key,before.actions.scope),undefined,change);
  for(const action of ['cancel','manual','retry'])assert.equal(runner.controlAction(job.key,before.actions.scope,action),false,change);
  assert.deepEqual(s.store.entries(),unchanged);
  const [current]=runner.entriesForDisplay();
  assert.equal(runner.controlAction(job.key,current.actions.scope,'retry'),true);
  assert.equal(s.store.entries()[0].status,'reserved');
  assert.equal(runner.controlAction(job.key,current.actions.scope,'cancel'),false);
  assert.deepEqual(s.ledger.snapshot().jobs,{});
 }
});
test('a restart between the dispatch grant and workflow save cannot rearm a paired lecture as unattempted',async t=>{
 const s=setup(t);s.ledger.setPaused(false);let pages=0,clicks=0;
 const createPage=async()=>{pages++;return page(async(_name,[_job,mode])=>{
  if(mode==='click'){clicks++;return {status:'clicked'};}
  return {status:'ready',targetMatched:true,entryControls:1};
 });};
 const runner=reserve(s,{createPage});
 runner.reserveCatalog(date,{medigate:{status:'review',events:[{...s.event,time:'13:20'}]}});
 const [first]=s.store.entries(),save=s.store.updateEntry.bind(s.store);
 s.store.updateEntry=(key,change)=>{
  if(change.status==='attempting')throw Error('storage_error');
  return save(key,change);
 };
 s.clock.set(first.due);await runner.run(runner.due());
 assert.equal(pages,1);assert.equal(clicks,0);
 assert.equal(s.store.entries()[0].status,'running');
 const ledger=new LocalState(join(s.root,'state.json')),store=new WorkflowStore(join(s.root,'workflows.json'));
 const restarted=new EntryRunner({ledger,store,createPage,now:s.clock.now,sleep:s.clock.sleep});
 assert.equal(Object.values(ledger.snapshot().jobs)[0].state,'unknown');
 restarted.recover();
 const [held]=restarted.entriesForDisplay();
 assert.equal(held.status,'unknown');
 assert.equal(held.slot,first.slot);assert.equal(held.actions,undefined);
 assert.equal(held.receipt.attempted,undefined);
 assert.equal(entrySummary([held]).needsAttention,1);
 assert.equal(entrySummary([held]).pcClicks,0);
 s.clock.set(first.schedulePlan[1].due);
 assert.equal(restarted.due(),null);assert.equal(restarted.retryJob(first.key),false);
 await restarted.run(first);assert.equal(pages,1);assert.equal(clicks,0);
});
test('five later reads cannot evict an earlier click from a two-slot reservation',async t=>{
 for(const finalClick of [false,true]){
  const s=setup(t);s.ledger.setPaused(false);let clicks=0;
  const runner=reserve(s,{createPage:async()=>page(async(_name,[job,mode])=>{
   if(mode==='click'){clicks++;return {status:'clicked'};}
   if(mode.startsWith('playback'))return {status:'playing_observed'};
   if(job.slot===1&&(!finalClick||job.retries<4))return {status:'button_missing',targetMatched:true,entryControls:0};
   return {status:'ready',targetMatched:true,entryControls:1};
  })});
  runner.reserveCatalog(date,{medigate:{status:'review',events:[{...s.event,time:'13:20'}]}});
  for(let i=0;i<6;i++){
   const [next]=s.store.entries();s.clock.set(next.nextAt);
   const job=runner.due();assert.equal(job?.slot,i?1:0);
   await runner.run(job);
  }
  const [record]=new WorkflowStore(join(s.root,'workflows.json')).entries();
  assert.equal(clicks,finalClick?2:1);
  assert.equal(record.attempts.length,5);
  assert.equal(record.attempts[0].status,'clicked');
  assert.equal(record.attempts[0].slot,0);
  assert.equal(record.status,finalClick?'clicked':'button_missing');
  assert.equal(entrySummary([record]).pcClicks,clicks);
  assert.equal(entrySessionSummary([record],at('12:00')).currentClicks,clicks);
 }
});
test('a prior slot with only one saved receipt survives cancellation or a manual record on the next slot',t=>{
 for(const manual of [false,true]){
  const s=setup(t),runner=reserve(s),[first]=s.store.entries();
  const receipt=cleanReceipt({slot:0,due:first.due,status:'clicked',reason:'clicked',attempted:true},first.due);
  s.store.updateEntry(first.key,{status:'clicked',entryAttempted:true,receipt});
  runner.reserveCatalog(date,{medigate:{status:'review',events:[{...s.event,time:'13:20'}]}});
  const [later]=runner.entriesForDisplay();assert.equal(later.slot,1);
  assert.equal(runner.controlAction(first.key,later.actions.scope,manual?'manual':'cancel'),true);
  const [record]=new WorkflowStore(join(s.root,'workflows.json')).entries();
  assert.equal(record.status,manual?'manual_clicked':'cancelled');
  assert.deepEqual(record.attempts,[receipt]);assert.equal(entrySummary([record]).pcClicks,1);
 }
});
test('every unexecuted retry is retained and telemetry failures never cause a submit',async t=>{
 const s=setup(t);s.ledger.setPaused(false);s.clock.set(at('13:00:30'));let clicks=0;
 const runner=reserve(s,{onEvent(){throw Error('diagnostic disk unavailable');},createPage:async()=>page(async(_name,[_job,mode])=>{if(mode==='click')clicks++;return {status:'button_missing',targetMatched:true,matchedTargets:1,entryControls:0};})});
 for(let i=0;i<5;i++){const job=runner.due();assert.ok(job);await runner.run(job);if(i<4)s.clock.set(s.store.entries()[0].nextAt);}
 const job=s.store.entries()[0];assert.equal(clicks,0);assert.equal(job.retries,4);assert.equal(job.attempts.length,5);assert.equal(job.status,'button_missing');assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('automation journal links bounded phase facts and build version while excluding arbitrary page data',t=>{
 const s=setup(t),journal=new DeveloperJournal(join(s.root,'journal.json')),now=s.clock.now();journal.setEnabled(true,now);
 journal.event({area:'automation',phase:'inspect',site:'medigate',kind:'entry',key:'1'.repeat(64),runId:'2'.repeat(32),appVersion:'0.1.0-preview.12',reader:'pc',dateMatches:1,timeMatches:1,targetMatched:true,reason:'duplicate_target',title:'PRIVATE_TITLE',url:'https://PRIVATE.invalid/',account:'PRIVATE_ACCOUNT',html:'PRIVATE_HTML',status:'PRIVATE_STATUS'},now+1);
 const row=journal.export(now+2).events[0];assert.equal(row.dateMatches,1);assert.equal(row.reader,'pc');assert.equal(row.runId,'2'.repeat(32));assert.equal(row.status,undefined);assert.doesNotMatch(JSON.stringify(row),/PRIVATE|https:|account|html|title"/);
});
test('daily result history records an existing completion without reserving a PC submit',async t=>{
 const s=setup(t),events=[];s.ledger.setPaused(false);s.store.setFeature('dailyClaim',true);
 const runner=new DailyRunner({...s,now:s.clock.now,sleep:s.clock.sleep,onEvent:e=>events.push(e),createPage:async()=>page(async()=>({status:'complete',reason:'today_status'}))});
 await runner.run(['doctorville:attendance']);const result=events.find(e=>e.phase==='result');assert.equal(result.evidence,'existing_observed');assert.equal(result.attempted,false);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);assert.ok(result.appVersion);
});
test('explicit daily status refresh rereads an old completion without using credential recovery',async t=>{
 const s=setup(t);s.store.setFeature('dailyClaim',true);s.store.record(date,'doctorville:attendance',{status:'complete',reason:'today_status',attempted:true});let reads=0,normalPages=0;
 const runner=new DailyRunner({...s,now:s.clock.now,sleep:s.clock.sleep,createPage:async()=>{normalPages++;throw Error('must not recover credentials');},createInspectionPage:async()=>page(async()=>{reads++;return {status:'login',reason:'login_required'};})});
 await runner.run(['doctorville:attendance'],{readOnly:true});assert.equal(reads,1);assert.equal(normalPages,0);assert.equal(s.store.day().daily['doctorville:attendance'].status,'login');assert.equal(s.store.day().daily['doctorville:attendance'].attempted,true);assert.equal(runner.snapshot().readOnly,true);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('a new app session does not count five retained earlier clicks as current execution',()=>{
 const jobs=[{attempts:Array.from({length:5},(_,i)=>({status:'clicked',checkedAt:100+i}))},{receipt:{status:'clicked',checkedAt:201}},{receipt:{status:'clicked'}}];
 assert.deepEqual(entrySessionSummary(jobs,200),{currentClicks:1,previousClicks:5,undatedClicks:1});
 assert.deepEqual(entrySessionSummary(jobs),{currentClicks:0,previousClicks:0,undatedClicks:7});
});
function batchController(t,s,createInspectionPage,options={}){
 const controller=new AutomationController({file:join(s.root,'workflows.json'),ledger:s.ledger,createPage:async()=>{throw Error('unexpected credential or entry action');},createInspectionPage,isManualOpen:()=>false,catalog:()=>({}),catalogBusy:()=>false,queueCatalog(){},yieldCatalog(){},now:s.clock.now,...options});
 clearInterval(controller.timer);t.after(()=>controller.close());controller.store.setFeature('entry',true);controller.entry.reserveCatalog(date,{medigate:{status:'review',events:[s.event,{...s.event,time:'14:00',title:'두 번째 합성 강의'}]}});return controller;
}
test('a manual site cannot monopolize the scheduler or consume the attempt before the window closes',async t=>{
 for(const expired of [false,true]){
  const s=setup(t),loaded=[],clicks=[];
  let manual=true,yields=0;
  const controller=batchController(t,s,async()=>assert.fail('unexpected preflight'),{
   isManualOpen:id=>manual&&id==='hmp',
   // Bound a failing immediate requeue so a regression cannot hang the suite.
   yieldCatalog(){if(++yields>=5)controller.close();},
   createPage:async site=>{
    const reader=page(async(_name,[_job,mode],options)=>{
     if(mode==='click'){assert.ok(options.authorize());clicks.push(site);return {status:'clicked'};}
     if(mode.startsWith('playback'))return {status:'playing_observed'};
     return {status:'ready',targetMatched:true,entryControls:1};
    });
    reader.load=async url=>{reader.url=url;loaded.push(site);};
    return reader;
   },
  });
  controller.entry.sleep=async()=>{};
  controller.store.setEntrySites(['hmp','keymedi']);
  const event={date,time:'13:00',title:'합성 강의',registrationStatus:'registered'};
  controller.entry.reserveCatalog(date,{
   hmp:{status:'review',events:[{...event,site:'hmp',lectureIdentity:{schemaVersion:1,kind:'schedule',id:'72',source:'hmp_go_detail'}}]},
   keymedi:{status:'review',events:[{...event,site:'keymedi',url:'https://www.keymedi.com/meditv/live/L701'}]},
  });
  const reservation=controller.store.entries().find(row=>row.site==='hmp');
  s.clock.set(at('13:00:30'));s.ledger.setPaused(false);controller.tick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(loaded,['keymedi']);assert.deepEqual(clicks,['keymedi']);
  assert.equal(yields,1);assert.equal(controller.entry.due(),null);
  assert.deepEqual(controller.store.entryByKey(reservation.key,date),reservation);
  assert.equal(controller.snapshot().entries.find(row=>row.site==='hmp').manualBusy,true);
  if(expired){s.clock.set(reservation.deadline+1);controller.tick();}
  manual=false;controller.tick();await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(clicks,expired?['keymedi']:['keymedi','hmp']);
  assert.deepEqual(loaded,clicks);assert.equal(yields,clicks.length);
  assert.equal(controller.store.entryByKey(reservation.key,date).status,expired?'expired':'reserved');
 }
});
test('stopping an entry marks the abandoned check for attention without rewriting it or restarting it',async t=>{
 for(const reason of ['stop','selection','manual','owner']){
  const s=setup(t),pending=Promise.withResolvers(),loading=Promise.withResolvers();
  let pages=0,reads=0;
  const controller=batchController(t,s,async()=>assert.fail('unexpected inspection'),{
   createPage:async()=>{pages++;return {...page(async()=>{reads++;return {status:'login'};}),load(){loading.resolve();return pending.promise;}};},
  });
  s.clock.set(at('13:00:30'));s.ledger.setPaused(false);controller.tick();
  await loading.promise;
  const live=controller.snapshot().entries.find(row=>row.status==='running');
  assert.ok(live);assert.equal(entrySummary([live]).needsAttention,0);
  if(reason==='stop'){s.ledger.setPaused(true);controller.cancel();}
  if(reason==='selection')controller.setEntrySites(['doctorville']);
  if(reason==='manual')controller.manualOpened('medigate');
  if(reason==='owner')controller.store.updateEntry(live.key,{entryOwner:'a'.repeat(32)});
  const saved=controller.store.entries();
  pending.resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(controller.busy,false);
  const job=controller.snapshot().entries.find(row=>row.key===live.key);
  assert.equal(job.interrupted,true,reason);
  assert.equal(entrySummary([job]).needsAttention,1);
  assert.equal(controller.entry.retryJob(job.key),false);
  assert.equal((await controller.preflightEntry(job.key)).ok,false);
  assert.deepEqual(controller.store.entries(),saved);
  assert.deepEqual(s.ledger.snapshot().jobs,{});
  assert.deepEqual({pages,reads},{pages:1,reads:0});
 }
});
test('batch preflight checks upcoming reservations with zero dispatches and unchanged ledger',async t=>{
 const s=setup(t),pages=[],controller=batchController(t,s,async()=>{const p=page(async()=>({status:'ready',targetMatched:true,entryControls:1}));pages.push(p);return p;});
 const before=controller.store.entries().map(({key,status,due})=>({key,status,due}));assert.equal((await controller.preflightUpcoming()).ok,true);
 assert.deepEqual(controller.snapshot().preflight,{running:false,total:2,completed:2,skipped:0,ready:2,waiting:0,login:0,unresolved:0,reason:'finished'});
 assert.deepEqual(controller.store.entries().map(({key,status,due})=>({key,status,due})),before);assert.equal(pages.length,2);assert.ok(pages.every(p=>p.closed));assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('a selection or pause generation change stops queued reads even if the previous settings are restored',async t=>{
 for(const change of ['sites','pause','feature']){
  const s=setup(t),pending=Promise.withResolvers(),pages=[];
  let reads=0;
  const controller=batchController(t,s,async()=>{const p=page(async()=>{reads++;return pending.promise;});pages.push(p);return p;},{executionAllowed:()=>false});
  const before=controller.store.entries(),ids=controller.store.entrySites(),checking=controller.preflightUpcoming();
  await new Promise(resolve=>setImmediate(resolve));
  try{
   assert.equal(reads,1);
   if(change==='sites'){controller.setEntrySites([]);controller.setEntrySites(ids);}
   if(change==='pause'){s.ledger.setPaused(false);s.ledger.setPaused(true);}
   if(change==='feature')controller.setFeature('entry',false);
  }finally{pending.resolve({status:'login'});await checking;}
  assert.equal(pages.length,1);assert.ok(pages[0].closed);assert.equal(reads,1);
  assert.equal(controller.snapshot().preflight.reason,'cancelled');assert.equal(controller.snapshot().preflight.completed,0);
  assert.deepEqual(new WorkflowStore(join(s.root,'workflows.json'),{now:s.clock.now}).entries(),before);assert.deepEqual(s.ledger.snapshot().jobs,{});
 }
});
test('batch account changes skip only the affected site, including pages still waiting in the queue',async t=>{
 for(const changed of ['medigate','doctorville']){
  const s=setup(t),epochs={medigate:0,doctorville:0},opened=[],reads=[];
  const controller=batchController(t,s,async site=>{
   opened.push(site);
   return page(async(_,[job])=>{reads.push(job.time);if(reads.length===1)epochs[changed]++;return {status:'login'};});
  },{entryContextEpoch:site=>epochs[site]});
  controller.entry.reserveCatalog(date,{doctorville:{status:'review',events:[{...s.event,site:'doctorville',time:'15:00'}]}});
  await controller.preflightUpcoming();
  const progress=controller.snapshot().preflight,after=new WorkflowStore(join(s.root,'workflows.json'),{now:s.clock.now}).entries();
  assert.deepEqual(opened,changed==='medigate'?['medigate','doctorville']:['medigate','medigate']);
  assert.deepEqual(reads,changed==='medigate'?['13:00','15:00']:['13:00','14:00']);
  assert.equal(progress.completed,changed==='medigate'?1:2);assert.equal(progress.skipped,3-progress.completed);assert.equal(progress.login,progress.completed);
  for(const row of after)assert.equal(row.preflight?.status,row.site===changed?undefined:'login');
  assert.deepEqual(s.ledger.snapshot().jobs,{});
 }
});
test('replacing a queued schedule and cancelling a read before storage cannot count an earlier ready receipt',async t=>{
 const s=setup(t),opened=[];
 let rerun=false;
 const controller=batchController(t,s,async()=>page(async(_,[job])=>{opened.push(job.time);return rerun?{status:'login'}:{status:'ready',targetMatched:true};}),{
  traceEntry:job=>({finish(){
   if(!rerun||job.time!=='13:00')return;
   const [,next]=controller.store.entries();
   controller.store.updateEntry(job.key,{status:'cancelled'});
   controller.store.updateEntry(next.key,{time:'14:20',start:at('14:20'),due:at('14:20'),deadline:at('14:30')});
  }})
 });
 controller.entry.sleep=s.clock.sleep;
 await controller.preflightUpcoming();
 const before=controller.store.entries();
 assert.equal(controller.snapshot().preflight.ready,2);
 rerun=true;opened.length=0;await controller.preflightUpcoming();
 const progress=controller.snapshot().preflight,after=new WorkflowStore(join(s.root,'workflows.json'),{now:s.clock.now}).entries();
 assert.deepEqual(opened,['13:00']);assert.equal(progress.completed,0);assert.equal(progress.ready,0);assert.equal(progress.skipped,2);
 assert.equal(after[0].status,'cancelled');assert.equal(after[1].time,'14:20');
 assert.deepEqual(after.map(row=>row.preflight),before.map(row=>row.preflight));assert.deepEqual(s.ledger.snapshot().jobs,{});
});
test('a single explicit read works with automatic entry off but stops at a changed account before load or inspection',async t=>{
 const s=setup(t),pages=[];
 let stage='normal',account=0,loads=0,reads=0;
 const controller=batchController(t,s,async()=>{
  const p=page(async()=>{reads++;return {status:'login'};});pages.push(p);
  p.load=async()=>{loads++;};p.ready=async()=>{if(stage==='ready')account++;};
  if(stage==='create')account++;
  return p;
 },{entryContextEpoch:()=>account});
 controller.setFeature('entry',false);controller.setEntrySites([]);
 const {key}=controller.store.entries()[0];
 assert.deepEqual(await controller.preflightEntry(key),{ok:true});
 const before=controller.store.entries();
 assert.equal(before[0].preflight.status,'login');
 for(stage of ['create','ready']){
  assert.deepEqual(await controller.preflightEntry(key),{ok:false,reason:'cancelled'});
  assert.deepEqual(controller.store.entries(),before);
 }
 assert.equal(reads,1);assert.equal(loads,2);assert.equal(pages.length,3);assert.ok(pages.every(p=>p.closed));assert.deepEqual(s.ledger.snapshot().jobs,{});
});
test('Korean midnight retires completed preflight counts while preserving the previous receipts',async t=>{
 const s=setup(t),controller=batchController(t,s,async()=>page(async()=>({status:'ready',targetMatched:true,entryControls:1})),{executionAllowed:()=>false});
 controller.entry.sleep=s.clock.sleep;
 await controller.preflightUpcoming();
 const before=controller.store.entries(date);
 assert.equal(controller.snapshot().preflight.ready,2);assert.equal(controller.diagnostics().preflight.ready,2);
 s.clock.set(at('00:00')+86_400_000);controller.tick();
 const next=kstDate(s.clock.now());
 controller.entry.reserveCatalog(next,{medigate:{status:'review',events:[{...s.event,date:next}]}});
 assert.equal(controller.snapshot().entries.length,1);
 assert.equal(controller.snapshot().preflight,undefined);assert.equal(controller.diagnostics().preflight,undefined);
 await controller.preflightUpcoming();
 assert.equal(controller.snapshot().preflight.ready,1);assert.equal(controller.diagnostics().preflight.total,1);
 const reopened=new WorkflowStore(join(s.root,'workflows.json'),{now:s.clock.now});
 assert.deepEqual(reopened.entries(date),before);assert.deepEqual(s.ledger.snapshot().jobs,{});
});
test('a preflight response crossing Korean midnight cannot publish prior-day progress even before the next tick',async t=>{
 const s=setup(t),late=Promise.withResolvers();
 let reads=0;
 const controller=batchController(t,s,async()=>page(async()=>{reads++;return late.promise;}),{executionAllowed:()=>false});
 controller.entry.reserveCatalog(date,{medigate:{status:'review',events:[{...s.event,time:'23:59',title:'자정 전 강의'}]}});
 s.clock.set(at('23:58:59'));
 const before=controller.store.entries(date),checking=controller.preflightUpcoming();
 await new Promise(resolve=>setImmediate(resolve));
 try{
  assert.equal(controller.snapshot().preflight.running,true);assert.equal(reads,1);
  s.clock.set(at('00:00')+86_400_000);
  assert.equal(controller.snapshot().preflight,undefined);assert.equal(controller.diagnostics().preflight,undefined);
 }finally{late.resolve({status:'ready',targetMatched:true,entryControls:1});await checking;}
 assert.equal(controller.snapshot().preflight,undefined);assert.equal(controller.diagnostics().preflight,undefined);
 assert.equal(controller.busy,false);assert.equal(reads,1);
 assert.deepEqual(controller.store.entries(date),before);assert.deepEqual(s.ledger.snapshot().jobs,{});
});
test('a due entry aborts the batch and cannot start its next inspection page',async t=>{
 const s=setup(t);s.ledger.setPaused(false);let reads=0,deliver;
 const controller=batchController(t,s,async()=>page(async()=>{reads++;return new Promise(resolve=>{deliver=resolve;});}));
 const checking=controller.preflightUpcoming();await new Promise(resolve=>setImmediate(resolve));s.clock.set(controller.store.entries()[0].due);controller.tick();controller.closed=true;deliver({status:'ready'});await checking;
 assert.equal(reads,1);assert.equal(controller.snapshot().preflight.reason,'cancelled');assert.equal(controller.store.entries()[0].preflight.status,'cancelled');assert.equal(controller.store.entries()[1].preflight,undefined);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('manual owners are skipped and batch read budget expires without affecting the next reservation',async t=>{
 const s=setup(t);let reads=0;
 const controller=batchController(t,s,async()=>page(async()=>{reads++;s.clock.set(s.clock.now()+120001);return {status:'login'};}));
 const before=controller.store.entries();
 await controller.preflightUpcoming();assert.equal(reads,1);assert.equal(controller.snapshot().preflight.reason,'cancelled');assert.equal(controller.snapshot().preflight.completed,0);assert.deepEqual(controller.store.entries(),before);
 controller.entry.isManualOpen=()=>true;await controller.preflightUpcoming();assert.equal(controller.snapshot().preflight.skipped,2);assert.equal(reads,1);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('preflight waits for delayed catalog content and stable eligibility without creating a submit lease',async t=>{
 const s=setup(t);let reads=0,normal=0;
 const runner=reserve(s,{createPage:async()=>{normal++;},createInspectionPage:async()=>page(async()=>++reads<4?{status:'target_missing',candidateCards:0}:{status:'ready',targetMatched:true,entryControls:1})});
 const before=s.store.entries()[0];await runner.preflight(before.key);const job=s.store.entries()[0];
 assert.equal(reads,5);assert.equal(job.preflight.status,'complete');assert.equal(job.preflight.reads,5);assert.equal(normal,0);assert.equal(job.status,before.status);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('preflight ignores a changed document then reads the new document without repeating an action',async t=>{
 const s=setup(t);let reads=0;
 const runner=reserve(s,{createInspectionPage:async()=>page(async()=>{if(++reads===1)throw Object.assign(Error(),{code:'page_changed'});return {status:'ready',targetMatched:true,entryControls:1};})});
 await runner.preflight(s.store.entries()[0].key);assert.equal(reads,3);assert.equal(s.store.entries()[0].preflight.status,'complete');assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('a provider or login landing is classified before searching for missing lecture titles',async t=>{
 const s=setup(t);let calls=0;
 for(const route of ['provider','login']){
  const runner=reserve(s,{createInspectionPage:async()=>({...page(async()=>{calls++;}),route})});await runner.preflight(s.store.entries()[0].key);
  assert.equal(s.store.entries()[0].preflight.status,'login');assert.equal(s.store.entries()[0].preflight.reads,0);
 }
 assert.equal(calls,0);assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('an empty catalog inspection is bounded and never changes an entry reservation or lease',async t=>{
 const s=setup(t);let reads=0;
 const runner=reserve(s,{createInspectionPage:async()=>page(async()=>{reads++;return {status:'target_missing',candidateCards:0};})});
 const {key}=s.store.entries()[0];
 const ledgerCopies=t.mock.method(s.ledger,'snapshot'),agendaCopies=t.mock.method(s.store,'entries');
 await runner.preflight(key);assert.equal(reads,21);
 assert.equal(ledgerCopies.mock.callCount(),0,'no full attempt ledger copies during one inspection');
 assert.equal(agendaCopies.mock.callCount(),0,'no unrelated reservations copied for each read');
 const job=s.store.entries()[0];
 assert.equal(job.preflight.status,'target_missing');assert.equal(job.status,'reserved');assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});
test('batch processed counts distinguish waiting for an entry button from login need',async t=>{
 const s=setup(t);let pages=0;
 const controller=batchController(t,s,async()=>{const n=++pages;return page(async()=>n===1?{status:'not_open',targetMatched:true,reason:'opens_later'}:{status:'login',reason:'login_required'});});
 await controller.preflightUpcoming();assert.deepEqual(controller.snapshot().preflight,{running:false,total:2,completed:2,skipped:0,ready:0,waiting:1,login:1,unresolved:0,reason:'finished'});assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
});

test('entry diagnostic exceptions never interrupt the durable one-shot dispatch',async t=>{
 const s=setup(t);s.ledger.setPaused(false);s.clock.set(at('13:00:30'));let clicks=0;
 const runner=reserve(s,{traceEntry(){throw Error('diagnostics unavailable');},observeEntry(){throw Error('diagnostics unavailable');},createPage:async()=>page(async(_name,[_job,mode])=>{if(mode==='click'){assert.equal(Object.values(s.ledger.snapshot().jobs)[0].state,'attempting');clicks++;return {status:'clicked'};}return {status:'ready',targetMatched:true};})});
 await runner.run(runner.due());assert.equal(clicks,1);assert.equal(s.store.entries()[0].entryAttempted,true);assert.equal(runner.retryJob(s.store.entries()[0].key),false);
});
test('clearing actual entry diagnostics preserves reservation and consumed attempt bytes',async t=>{
 const s=setup(t);s.ledger.setPaused(false);s.clock.set(at('13:00:30'));const handlers=new Map();let clicks=0;
 const tools=createDeveloperTools({directory:s.root,register:(k,fn)=>handlers.set(k,fn),save(){},copy(){},notify(){},policy:{},edition:{id:'developer',appId:'synthetic'},version:'0.1.0-preview.21',snapshot:()=>({})});tools.register();handlers.get('pc-dev:enabled')(true);
 const runner=reserve(s,{traceEntry:(...args)=>tools.traceEntry(...args),observeEntry:(...args)=>tools.observeEntry(...args),createPage:async()=>page(async(_name,[_job,mode])=>{if(mode==='click'){clicks++;return {status:'clicked'};}return {status:'ready',targetMatched:true};})});
 await runner.run(runner.due());const files=['state.json','workflows.json'],before=files.map(n=>readFileSync(join(s.root,n),'utf8'));
 assert.equal(handlers.get('pc-dev:entry-list')().records.length,1);handlers.get('pc-dev:clear')();assert.deepEqual(files.map(n=>readFileSync(join(s.root,n),'utf8')),before);assert.equal(handlers.get('pc-dev:entry-list')().records.length,0);assert.equal(runner.retryJob(s.store.entries()[0].key),false);assert.equal(clicks,1);
});
