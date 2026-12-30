import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore,cleanEntryInspection} from '../src/workflow-store.js';
import {DailyRunner} from '../src/daily-runner.js';
import {EntryRunner} from '../src/entry-runner.js';
import {LoungeRunner} from '../src/lounge-runner.js';
import {DoctorvilleQuizRunner} from '../src/doctorville-quiz-runner.js';
import {doctorvilleQuizRead} from '../src/doctorville-quiz-read.js';
import {actionAllowed,DAILY_TASKS,dailyDialog} from '../src/automation-policy.js';
import {kstDate,kstInstant} from '../src/schedule.js';
import {atomicJson} from '../src/atomic-json.js';
import {AutomationController} from '../src/automation-controller.js';
import {CredentialManager} from '../src/credential-manager.js';
import {siteById} from '../src/security.js';
const date=kstDate(),at=time=>kstInstant(date,time);
function setup(t,time='12:00'){
 const root=mkdtempSync(join(tmpdir(),'pc-automation-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 let now=at(time);const clock={now:()=>now,advance:ms=>{now+=ms;},set:value=>{now=value;},sleep:async ms=>{now+=ms;}};
 const ledger=new LocalState(join(root,'state.json'));ledger.setPaused(false);
 const store=new WorkflowStore(join(root,'workflows.json'));
 return {root,clock,ledger,store};
}
function page(handler){return {closed:false,url:'https://www.doctorville.co.kr/event/attend',route:'daily',version:1,load:async function(url){this.url=url;this.version++;},call:handler,allowPopups(){},close(){this.closed=true;}};}
function recoveryManager(root,now,site){
 const manager=new CredentialManager({directory:root,applicationId:'task-auth-fixture',now,
  protect:{available:()=>true,encrypt:()=>Buffer.from([1])},automaticAllowed:()=>true,isManualOpen:()=>false});
 manager.vault.save(site,{id:'synthetic',password:'synthetic'},true,now());return manager;
}
const claim={type:'claim',selector:'#claim',label:'출석하기'};
test('attendance continues after authenticated reload even when the old page raised a login alert',async t=>{
 const {root,clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);
 const manager=recoveryManager(root,clock.now,'doctorville');let loads=0,recoveries=0,inspections=0;
 manager.recover=async()=>{recoveries++;return {status:'authenticated'};};
 const createPage=async(site,signal,options)=>{
  const p=page(async name=>name==='credential-login.js'?{status:'login_required'}:(inspections++,{status:'complete',reason:'doctorville_attendance_button'}));p.signal=signal;
  p.load=async url=>{p.url=url;p.version++;if(++loads===1)p.dialogResult={status:'login',reason:'login_required'};};
  return manager.wrapPage(site,p,options);
 };
 await new DailyRunner({ledger,store,createPage,now:clock.now,sleep:clock.sleep}).run(['doctorville:attendance']);
 assert.deepEqual([loads,recoveries,inspections,store.day(date).daily['doctorville:attendance'].status],[2,1,1,'complete']);
});
test('a late login route resumes the same entry after verified recovery within its original deadline',async t=>{
 for(const late of [false,true]){
  const {root,clock,ledger,store}=setup(t,'13:00:31');store.setFeature('entry',true);store.setEntrySites(['intermd']);
  const manager=recoveryManager(root,clock.now,'intermd');let loads=0,recoveries=0,clicks=0;
  manager.recover=async(_site,{withinScope})=>{recoveries++;assert.equal(withinScope(),true);if(late){clock.advance(600000);assert.equal(withinScope(),false);}return {status:'authenticated'};};
  const createPage=async(site,signal,options)=>{
   const p=page(async(name,[,mode])=>{
    if(name==='credential-login.js'){if(loads===1){p.url='https://www.intermd.co.kr/login.do';p.route='login';}return {status:'unknown'};}
    if(mode==='click'){assert.equal(Object.values(ledger.snapshot().jobs)[0].state,'attempting');clicks++;return {status:'clicked',attempted:true};}
    return {status:'ready',targetMatched:true,matchedTargets:1};
   });p.signal=signal;p.load=async url=>{assert.ok(!url.includes('login'));p.url=url;p.route='catalog';p.version++;loads++;};
   return manager.wrapPage(site,p,options);
  };
  const runner=new EntryRunner({ledger,store,createPage,now:clock.now,sleep:clock.sleep});runner.reserveCatalog(date,{intermd:{status:'ok',events:[{site:'intermd',date,time:'13:00',title:'합성 강의'}]}});
  await runner.run(runner.due());
  assert.deepEqual([loads,recoveries,clicks],[late?1:2,1,late?0:1]);
 }
});
test('Keymedi measures the existing player after one click without starting it or following another document',async t=>{
 for(const scenario of ['playing','no_player','document_changed']){
  const {clock,ledger,store}=setup(t,'13:00:31');store.setFeature('entry',true);store.setEntrySites(['keymedi']);
  const calls=[];
  const p=page(async(_name,[,mode])=>{
   calls.push(mode);
   if(mode==='inspect')return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};
   if(mode==='click'){
    assert.equal(Object.values(ledger.snapshot().jobs)[0].state,'attempting');
    p.url='https://www.keymedi.com/meditv/live/fixture';p.version++;
    return {status:'clicked',reason:'entry_clicked'};
   }
   if(mode==='entry_probe')return {status:scenario==='no_player'?'target_missing':'player_observed'};
   if(mode==='playback_probe')return {status:calls.filter(item=>item===mode).length===1?'not_checked':'playing_observed'};
   assert.fail('unexpected player action');
  });
  const sleep=async ms=>{await clock.sleep(ms);if(ms===1200&&scenario==='document_changed')p.version++;};
  const runner=new EntryRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep});
  runner.reserveCatalog(date,{keymedi:{status:'ok',events:[{site:'keymedi',date,time:'13:00',title:'합성 강의'}]}});
  await runner.run(runner.due());
  const {receipt}=store.entries(date)[0];
  assert.equal(receipt.status,'clicked');assert.equal(receipt.navigationObserved,true);
  assert.equal(receipt.playerObserved,scenario==='no_player'?undefined:true);assert.equal(receipt.playback,scenario==='playing'?'playing_observed':'not_ready');
  assert.deepEqual(calls,['inspect','click','entry_probe',...Array(scenario==='playing'?2:scenario==='no_player'?0:1).fill('playback_probe')]);
 }
});
test('daily tasks do not recover past a server wait, during read-only inspection, or after a claim',async t=>{
 for(const mode of ['site_wait','read_only','after_claim']){
  const {root,clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);
  const manager=recoveryManager(root,clock.now,'doctorville');let logins=0,clicks=0;
  manager.siteAvailable=()=>mode!=='site_wait';
  manager.recover=async()=>{logins++;return {status:'authenticated'};};
  const createPage=async(site,signal,options)=>{
   const p=page(async(name,[input])=>{
    if(name==='credential-login.js')return {status:'unknown'};
    if(mode!=='after_claim'||clicks)return {status:'login',reason:'login_required'};
    if(input.phase==='execute'){clicks++;return {status:'pending',executed:true};}
    return {status:'action',reason:'claim_available',action:claim};
   });p.signal=signal;
   return manager.wrapPage(site,p,options);
  };
  const runner=new DailyRunner({ledger,store,createPage,now:clock.now,sleep:clock.sleep});
  await runner.run(['doctorville:attendance'],{readOnly:mode==='read_only'});
  assert.equal(logins,0);assert.equal(clicks,mode==='after_claim'?1:0);
  if(mode==='site_wait')assert.equal(store.day(date).daily['doctorville:attendance'].reason,'site_wait');
  if(mode==='after_claim'){
   assert.equal(Object.values(new LocalState(join(root,'state.json')).snapshot().jobs)[0].state,'unknown');
   assert.equal(store.day(date).daily['doctorville:attendance'].reason,'provider_result_unconfirmed');
  }
 }
});
test('new features default off and diagnostics discard provider text and IDs',t=>{
 const {store}=setup(t);assert.ok(Object.values(store.features()).every(v=>v===false));
 store.record(date,'doctorville:attendance',{status:'complete',reason:'today_status',account:'private',url:'https://private.invalid/',answers:[1],html:'private'});
 const text=JSON.stringify(store.diagnostics());assert.doesNotMatch(text,/private|answers|html|https:/);assert.equal(store.day(date).daily['doctorville:attendance'].status,'complete');
});
test('entry inspection metadata persists safely without changing the stable receipt or durable attempts',t=>{
 const {root,store,clock}=setup(t),key='a'.repeat(64);
 const raw={status:'ambiguous',reason:'duplicate_target',dateMatches:2,timeMatches:2,identifiedTargets:2,distinctIdentities:1,stateVariants:2,url:'https://PRIVATE/',account:'PRIVATE',html:'PRIVATE'};
 store.putEntry({key,site:'medigate',date,title:'합성 강의',time:'12:00',start:clock.now(),due:clock.now(),deadline:clock.now()+60000,nextAt:clock.now(),slot:0,retries:0,status:'reserved',attempts:[],entryAttempted:false,inspection:cleanEntryInspection(raw,clock.now())});
 const reopened=new WorkflowStore(join(root,'workflows.json')),row=reopened.diagnostics().entries[0];
 assert.equal(reopened.failed,false);assert.equal(row.inspection.stateVariants,2);assert.equal(row.inspection.dateMatches,2);assert.equal(row.receipt,undefined);assert.deepEqual(row.attempts,[]);assert.doesNotMatch(JSON.stringify(row),/PRIVATE|https:|html|account/);
});
test('read-only daily check never executes a claim even when it is available',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);let writes=0;
 const p=page(async(_name,[request])=>{if(request.phase==='execute')writes++;return {status:'pending',reason:'claim_available',claimAvailable:true};});
 const runner=new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep});await runner.run(['doctorville:attendance'],{readOnly:true});
 assert.equal(writes,0);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);assert.ok(p.closed);
});
test('attempt is durable before the original click and completion prevents another claim',async t=>{
 const {root,clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);let sent=0;
 const make=()=>page(async(_name,[request])=>{
  if(request.phase==='execute'){assert.equal(Object.values(ledger.snapshot().jobs)[0].state,'attempting');sent++;return {status:'unknown',reason:'claim_verifying',executed:true};}
  return sent?{status:'complete',reason:'today_status'}:{status:'action',reason:'claim_available',action:claim};
 });
 const runner=new DailyRunner({ledger,store,createPage:async()=>make(),now:clock.now,sleep:clock.sleep});await runner.run(['doctorville:attendance']);await runner.run(['doctorville:attendance']);
 assert.equal(sent,1);assert.equal(store.day(date).daily['doctorville:attendance'].status,'complete');
 const restored=new LocalState(join(root,'state.json'));assert.equal(Object.values(restored.snapshot().jobs)[0].state,'confirmed');
});
for(const change of ['pause','resume','account','midnight','new document','confirmation']){
 test('attendance cannot submit using a stale approval during page readiness: '+change,async t=>{
  const {clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);
  let submitted=0,entered=0,dialog,account=1;
  const p=page(async(_name,[request],options)=>{
   if(entered)return {status:'unknown',reason:'scope_changed'};
   if(request.phase!=='execute')return {status:'action',action:claim};
   entered++;
   if(change==='pause'||change==='resume')ledger.setPaused(true);
   if(change==='resume')ledger.setPaused(false);
   if(change==='account')account++;
   if(change==='midnight')clock.advance(86400000);
   if(change==='new document')p.version++;
   if(options.expectedDocument&&options.expectedDocument.version!==p.version)throw Error('page_changed');
   if(options.authorize&&!options.authorize())throw Error('scope_changed');
   if(change==='confirmation'){
    ledger.setPaused(true);
    if(!dialog('출석하시겠습니까?').accept)throw Error('scope_changed');
   }
   submitted++;return {executed:true};
  });
  const runner=new DailyRunner({ledger,store,now:clock.now,sleep:clock.sleep,
   createPage:async(_site,_signal,options)=>{dialog=options.onDialog;return p;}});
  runner.receiptContext=()=>account;
  await runner.run(['doctorville:attendance']);
  assert.equal(entered,1);assert.equal(submitted,0);
  assert.equal(Object.values(ledger.snapshot().jobs)[0].state,'unknown');
 });
}
test('lost click response remains consumed after restart and cannot be automatically resubmitted',async t=>{
 const {root,clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);let sent=0;
 const make=()=>page(async(_name,[request])=>{if(request.phase==='execute'){sent++;throw Error('network_error');}return request.attempted?{status:'pending',reason:'claim_available',claimAvailable:true}:{status:'action',reason:'claim_available',action:claim};});
 await new DailyRunner({ledger,store,createPage:async()=>make(),now:clock.now,sleep:clock.sleep}).run(['doctorville:attendance']);
 const restarted=new LocalState(join(root,'state.json'));await new DailyRunner({ledger:restarted,store,createPage:async()=>make(),now:clock.now,sleep:clock.sleep}).run(['doctorville:attendance']);
 assert.equal(sent,1);assert.equal(store.day(date).daily['doctorville:attendance'].status,'unknown');
});
test('storage failure before dispatch produces zero clicks and closes the worker',async t=>{
 const {root,clock,ledger}=setup(t);let fail=false,sent=0;
 const store=new WorkflowStore(join(root,'broken.json'),{commit:(file,data)=>{if(fail)throw Error('disk_full');atomicJson(file,data);}});store.setFeature('dailyClaim',true);fail=true;
 const p=page(async(_name,[request])=>{if(request.phase==='execute')sent++;return {status:'action',reason:'claim_available',action:claim};});
 const runner=new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep});await assert.rejects(runner.run(['doctorville:attendance']));
 assert.equal(sent,0);assert.ok(p.closed);assert.equal(runner.busy,false);
});
test('a pause observed after reading an available action prevents dispatch',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);let sent=0;
 const p=page(async(_name,[request])=>{if(request.phase==='execute')sent++;ledger.setPaused(true);return {status:'action',reason:'claim_available',action:claim};});
 await new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(['doctorville:attendance']);assert.equal(sent,0);
});
test('Keymedi attendance opener and final confirmation each have their own durable dispatch',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);let phase=0;
 const p=page(async(_name,[request])=>{
  if(request.phase==='execute'){assert.equal(Object.values(ledger.snapshot().jobs).filter(j=>j.state==='attempting').length,phase+1);phase++;return {status:'unknown',reason:'claim_verifying',executed:true};}
  return phase===2?{status:'complete',reason:'today_status'}:{status:'action',reason:'claim_available',action:{type:phase?'claim_confirm':'claim',selector:'#claim',label:phase?'광고 보고 출석하기':'출석하기'}};
 });
 p.url='https://www.keymedi.com/mypage/attendance';await new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(['keymedi:attendance']);assert.equal(phase,2);assert.equal(Object.keys(ledger.snapshot().jobs).length,2);
});
test('an absent brand recommendation ends both rounds without a reward claim',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('brand',true);let sent=0;
 const p=page(async(_name,[request])=>{if(request.phase==='execute')sent++;return {status:'unknown',reason:'brand_recommendation_unavailable'};});
 await new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(['keymedi:brand1','keymedi:brand2']);
 assert.equal(sent,0);assert.equal(store.day(date).daily['keymedi:brand1'].status,'ended');assert.equal(store.day(date).daily['keymedi:brand2'].status,'ended');
});
test('claim confirmations and receipts stay scoped to the original task',()=>{
 const doctor=DAILY_TASKS[0],docple=DAILY_TASKS.find(t=>t.site==='docple');
 assert.equal(dailyDialog(doctor,'오늘 출석체크를 하시겠습니까?',true).accept,true);
 assert.equal(dailyDialog(doctor,'오늘 출석체크를 하시겠습니까?',false).accept,false);
 assert.notEqual(dailyDialog(doctor,'출석이 완료되지 않았습니다.',true).status,'complete');
 assert.equal(dailyDialog(docple,'출석 완료',true).accept,false);
 assert.equal(actionAllowed(doctor,'https://www.doctorville.co.kr/payment',{...claim}),false);
});
test('Hanmi uses independent start and +25 checkpoints without an unproved +35',async t=>{
 const {clock,ledger,store}=setup(t,'13:10');store.setFeature('entry',true);const sent=[];
 const event={site:'hmp',date,time:'13:10',title:'한미 테스트 강의',registrationStatus:'registered'};
 const make=()=>page(async(_name,[job,mode])=>{
  if(mode==='inspect')return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};
  if(mode==='click'){sent.push(job.hmpSlot);return {status:'clicked'};}
  return {status:'no_video'};
 });
 const runner=new EntryRunner({ledger,store,createPage:async()=>make(),now:clock.now,sleep:clock.sleep});runner.reserveCatalog(date,{hmp:{status:'review',stale:false,events:[event]}});
 for(let slot=0;slot<2;slot++){clock.set(at('13:10')+[0,25][slot]*60000);const job=runner.due();assert.equal(job.slot,slot);await runner.run(job);}
 assert.deepEqual(sent,[0,1]);assert.equal(runner.due(),null);assert.equal(store.entries()[0].attempts.length,2);
});
test('Hanmi end evidence stops remaining slots and missed slots are not backfilled',async t=>{
 const {clock,ledger,store}=setup(t,'13:35');store.setFeature('entry',true);
 const runner=new EntryRunner({ledger,store,createPage:async()=>page(async()=>({status:'lecture_ended',reason:'hmp_ended'})),now:clock.now,sleep:clock.sleep});
 runner.reserveCatalog(date,{hmp:{status:'review',events:[{site:'hmp',date,time:'13:10',title:'한미 테스트',registrationStatus:'registered'}]}});
 assert.equal(store.entries()[0].slot,1);clock.set(at('13:35'));await runner.run(runner.due());assert.equal(store.entries()[0].status,'lecture_ended');clock.set(at('13:50'));assert.equal(runner.due(),null);
});
test('unknown entry dispatch is not retried while unexecuted failures keep a bounded retry',async t=>{
 const {clock,ledger,store}=setup(t,'18:00:30');store.setFeature('entry',true);let sent=0;
 const p=page(async(_name,[_job,mode])=>{if(mode==='click'){sent++;throw Error('network_error');}return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};});
 const runner=new EntryRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep});runner.reserveCatalog(date,{medigate:{status:'review',events:[{site:'medigate',date,time:'18:00',title:'테스트 강의'}]}});
 await runner.run(runner.due());assert.equal(sent,1);assert.equal(store.entries()[0].status,'unknown');assert.equal(runner.retryJob(store.entries()[0].key),false);
});
test('lounge waits for the current mission period after a stale completion',async t=>{
 for(const rollover of [false,true]){
  const {clock,ledger,store,root}=setup(t,'00:01:04');
  store.saveLoungeConsent(true);
  const yesterday=kstDate(clock.now()-86400000);
  let loads=0,claims=0;
  const p=page(async(_name,[input])=>{
   const today=rollover&&loads>=3;
   if(input.mode==='claim'){
    claims++;
    assert.ok(today);
    return {status:'ready',sentMask:input.mask};
   }
   const complete=!today||claims===6;
   const period=today?date:yesterday;
   const providerObservation=loads===2?{status:'pending'}:{
    status:'observed',providerPeriodAt:period+' 00:00:00',providerUpdatedAt:period+' 00:01:01'
   };
   return {status:'ready',total:6,missionMask:95,current:complete?6:0,
    eligibleMask:complete?0:95,successMask:complete?95:0,providerObservation};
  });
  p.load=async()=>{loads++;p.version++;p.route='lounge';};
  await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
  const saved=new WorkflowStore(join(root,'workflows.json')).day(date).lounge;
  assert.equal(saved.reason,rollover?'confirmed':'date_mismatch');
  assert.equal(saved.status,rollover?'complete':'unknown');
  assert.equal(saved.successMask,rollover?95:0);
  assert.equal(claims,rollover?6:0);
  assert.equal(loads,rollover?3:4);
 }
});
test('lounge claims one category per inspection after opening, with no delay between independent clicks',async t=>{
 const {clock,ledger,store}=setup(t,'00:00:02');store.saveLoungeConsent(true);let loads=0;const sent=[],order=[];
 const p=page(async(_name,[input])=>{
  if(clock.now()>=at('00:01:04'))order.push(input.mode);
  if(input.mode==='claim'){
   assert.equal(clock.now(),at('00:01:04'));
   const jobs=Object.values(ledger.snapshot().jobs);
   assert.equal(jobs.length,sent.length+1);assert.equal(jobs.filter(j=>j.state==='attempting').length,1);
   sent.push(input.mask);return {status:'ready',sentMask:input.mask};
  }
  const done=sent.length===7;
  return {status:'ready',current:done?7:0,total:7,missionMask:127,eligibleMask:done?0:127,successMask:done?127:0};
 });p.load=async()=>{loads++;p.url='https://www.keymedi.com/drlounge';p.route='lounge';p.version++;};
 const runner=new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep});await runner.run(date,at('00:00:02'));
 assert.deepEqual(sent,[1,2,4,8,16,32,64]);assert.equal(loads,2);assert.equal(store.day(date).lounge.status,'complete');
 assert.deepEqual(order,[...sent.flatMap(()=>['inspect','claim']),'inspect']);
 await runner.run(date,at('00:00:02'));assert.equal(sent.length,7);
});
test('lounge recovers a saved session once and still requires a fresh opening page',async t=>{
 const {clock,ledger,store,root}=setup(t,'00:00:04');store.saveLoungeConsent(true);
 let signedIn=false,logins=0,claims=0,fresh=false;const loads=[];
 const manager=new CredentialManager({directory:root,applicationId:'lounge-fixture',now:clock.now,
  protect:{available:()=>true,encrypt:value=>Buffer.from(value),decrypt:bytes=>bytes.toString()},
  automaticAllowed:()=>true,isManualOpen:()=>false,
  createPage:async()=>page(async(name,[input])=>{
   assert.equal(name,'credential-login.js');
   if(input.mode==='fill'){
    assert.equal(manager.attempts.data.sites.keymedi.status,'submitted');
    logins++;signedIn=true;return {status:'submitted',submitted:true};
   }
   return {status:signedIn?'authenticated':'ready'};
  })});
 manager.vault.save('keymedi',{id:'fixture',password:'fixture'},true,clock.now());manager.runner.sleep=clock.sleep;
 const make=async(site,signal,options)=>{
  const p=page(async(name,[input])=>{
   if(name==='credential-login.js')return {status:'unknown'};
   assert.equal(name,'keymedi-lounge.js');
   if(input.mode==='claim'){
    assert.ok(fresh&&clock.now()>=at('00:01:04'));
    const saved=JSON.parse(readFileSync(join(root,'state.json'),'utf8'));
    assert.equal(Object.values(saved.jobs).filter(j=>j.state==='attempting').length,1);
    claims++;return {status:'ready',sentMask:input.mask};
   }
   const complete=!fresh||claims===6;
   return {status:'ready',total:6,missionMask:95,current:complete?6:0,successMask:complete?95:0,eligibleMask:complete?0:95};
  });
  p.signal=signal;
  p.load=async url=>{
   loads.push(clock.now());fresh=clock.now()>=at('00:01:04');
   p.url=signedIn?url:'https://www.keymedi.com/login';p.route=signedIn?'lounge':'login';p.version++;
  };
  return manager.wrapPage(site,p,options);
 };
 // The main process also exposes a running credential worker as site busy.
 const runner=new LoungeRunner({ledger,store,createPage:make,isManualOpen:site=>manager.active?.site===site,now:clock.now,sleep:clock.sleep});
 await runner.run(date,clock.now());
 const restarted=new WorkflowStore(join(root,'workflows.json'));
 assert.equal(restarted.day(date).lounge.status,'complete');assert.equal(restarted.day(date).lounge.providerComplete,6);
 await new LoungeRunner({ledger:new LocalState(join(root,'state.json')),store:restarted,createPage:make,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
 assert.equal(loads.length,3);assert.equal(loads[0],at('00:00:04'));assert.ok(loads[1]<at('00:01:04'));
 assert.equal(loads[2],at('00:01:04'));
 assert.equal(logins,1);assert.equal(claims,6);
});
test('lounge reports server wait without opening a login worker or claiming',async t=>{
 const {clock,ledger,store,root}=setup(t,'00:00:04');store.saveLoungeConsent(true);
 const manager=new CredentialManager({directory:root,applicationId:'lounge-wait-fixture',now:clock.now,
  protect:{available:()=>true,encrypt:value=>Buffer.from(value)},automaticAllowed:()=>true,isManualOpen:()=>false,
  siteAvailable:()=>false,createPage:async()=>assert.fail('unexpected login worker')});
 manager.vault.save('keymedi',{id:'fixture',password:'fixture'},true,clock.now());
 const createPage=async(site,signal,options)=>{
  const p=page(async()=>assert.fail('unexpected lounge action'));p.signal=signal;
  p.load=async()=>{p.url='https://www.keymedi.com/login';p.route='login';p.version++;};
  return manager.wrapPage(site,p,options);
 };
 await new LoungeRunner({ledger,store,createPage,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
 assert.equal(store.day(date).lounge.reason,'site_wait');assert.equal(store.day(date).lounge.attemptMask,0);
 assert.deepEqual(manager.attempts.snapshot().sites,[]);
});
test('lounge does not open a recovery window after a claim or when its deadline has passed',async t=>{
 for(const afterClaim of [true,false]){
  const {clock,ledger,store}=setup(t,afterClaim?'00:01:04':'00:01:24');store.saveLoungeConsent(true);
  let recoveries=0,claims=0;
  const p=page(async(_name,[input])=>{
   if(input.mode==='claim'){
    claims++;p.route='login';return {status:'ready',sentMask:input.mask};
   }
   return {status:'ready',total:6,missionMask:95,current:0,eligibleMask:95,successMask:0};
  });
  p.load=async()=>{p.route=afterClaim?'lounge':'login';p.version++;};
  p.recoverLoungeSession=async()=>{recoveries++;return false;};
  await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
  assert.equal(claims,Number(afterClaim));assert.equal(recoveries,0);
  assert.equal(store.day(date).lounge.sentMask,afterClaim?1:0);
  if(afterClaim)assert.equal(store.day(date).lounge.reason,'login_required');
 }
});
test('lounge rejects malformed eligibility and never sends after its deadline',async t=>{
 const {clock,ledger,store}=setup(t,'00:01:04');store.saveLoungeConsent(true);let sent=0;
 const p=page(async(_name,[input])=>{if(input.mode==='claim')sent++;return {status:'ready',total:7,missionMask:127,current:0,eligibleMask:'127',successMask:0};});p.load=async()=>{p.url='https://www.keymedi.com/drlounge';p.route='lounge';};
 await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,at('00:00:02'));assert.equal(sent,0);
});
test('lounge saves the post-opening obstacle and read counts without any claim',async t=>{
 for(const [status,reason] of [['waiting','mission_unavailable'],['waiting','progress_unavailable'],['blocked','mission_changed'],['ready','no_target']]){
  const {clock,ledger,store,root}=setup(t,'00:00:04');store.saveLoungeConsent(true);let loads=0,reads=0;
  const p=page(async(_name,[input])=>{
   if(input.mode==='claim')assert.fail('unexpected claim');
   if(input.mode==='open')return {status:'opening'};
   reads++;
   if(clock.now()<at('00:01:04'))return {status:'waiting',reason:'mission_loading'};
   if(status==='ready')return {status,current:1,total:7,missionMask:127,eligibleMask:0,successMask:1};
   return {status,reason};
  });
  p.load=async()=>{loads++;p.version++;p.route='lounge';};
  await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
  const row=new WorkflowStore(join(root,'workflows.json')).day(date).lounge;
  assert.equal(row.reason,reason);assert.equal(row.attemptMask,0);assert.equal(row.sentMask,0);
  assert.equal(row.providerComplete,status==='ready'?1:undefined);
  assert.equal(row.reads,reads);assert.equal(row.navigations,loads);assert.equal(loads,status==='blocked'?2:5);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
 }
});
test('pre-opening lounge completion waits for a new opening GET before deciding today',async t=>{
 for(const total of [6,7])for(const remainsComplete of [false,true]){
  const {clock,ledger,store}=setup(t,'00:00:04');store.saveLoungeConsent(true);const mask=total===6?95:127;let sent=0,loads=0,fresh=false;
  const p=page(async(_name,[input])=>{
   if(input.mode==='claim'){assert.ok(fresh&&clock.now()>=at('00:01:04'));assert.equal(Object.values(ledger.snapshot().jobs).filter(j=>j.state==='attempting').length,1);sent++;return {status:'ready',sentMask:input.mask};}
   const complete=!fresh||remainsComplete||sent===total;
   return {status:'ready',total,missionMask:mask,current:complete?total:0,eligibleMask:complete?0:mask,successMask:complete?mask:0};
  });p.load=async()=>{loads++;fresh=clock.now()>=at('00:01:04');p.version++;p.route='lounge';};
  await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,clock.now());
  assert.ok(loads>=2);assert.equal(sent,remainsComplete?0:total);assert.equal(store.day(date).lounge.status,'complete');assert.ok(store.day(date).lounge.finishedAt>=at('00:01:04'));
 }
});
test('cancelling during a stale lounge completion does not claim or mark today complete',async t=>{
 const {clock,ledger,store}=setup(t,'00:00:04');store.saveLoungeConsent(true);let sent=0;
 const p=page(async(_name,[input])=>{if(input.mode==='claim')sent++;return {status:'ready',total:6,missionMask:95,current:6,eligibleMask:0,successMask:95};});
 const runner=new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:async()=>runner.cancel()});
 await runner.run(date,clock.now());assert.equal(sent,0);assert.equal(store.day(date).lounge.status,'unknown');assert.equal(store.day(date).lounge.successMask,0);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
});
test('a lounge GET begun before opening cannot become fresh just by finishing after opening',async t=>{
 const {clock,ledger,store}=setup(t);clock.set(at('00:01:04')-50);store.saveLoungeConsent(true);let loads=0,sent=0,postOpening=false;
 const p=page(async(_name,[input])=>{if(input.mode==='claim'){assert.ok(postOpening);sent++;return {status:'ready',sentMask:input.mask};}const complete=!postOpening||sent===6;return {status:'ready',total:6,missionMask:95,current:complete?6:0,eligibleMask:complete?0:95,successMask:complete?95:0};});
 p.load=async()=>{loads++;postOpening=clock.now()>=at('00:01:04');if(loads===1)clock.advance(100);p.version++;p.route='lounge';};
 await new LoungeRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(date,clock.now());assert.ok(loads>=2);assert.equal(sent,6);assert.equal(store.day(date).lounge.status,'complete');
});
test('a blocked entry load is terminal before dispatch, but uncertain dispatch remains consumed',async t=>{
 for(const dispatch of [false,true]){
  const {clock,ledger,store}=setup(t);store.setFeature('entry',true);store.setEntrySites(['bluepharm']);
  const entry={key:'a'.repeat(64),site:'bluepharm',date,time:'12:00',title:'합성 입장',due:clock.now()-1000,deadline:clock.now()+600000,start:clock.now(),status:'reserved',slot:0,nextAt:clock.now()-1,retries:0,attempts:[],entryAttempted:false};store.putEntry(entry);let clicks=0;
  const p=page(async(_name,[_job,mode])=>{if(mode==='click'){clicks++;throw Object.assign(Error('policy_rejected'),{code:'policy_rejected'});}return {status:'ready',targetMatched:true,matchedTargets:1,entryControls:1};});
  if(!dispatch)p.load=async()=>{throw Object.assign(Error('policy_rejected'),{code:'policy_rejected'});};
  const runner=new EntryRunner({ledger,store,now:clock.now,sleep:clock.sleep,createPage:async()=>p});await runner.run(entry);
  const result=store.entries()[0];assert.equal(result.status,dispatch?'unknown':'blocked');assert.equal(result.retries,0);assert.equal(clicks,dispatch?1:0);assert.equal(Object.keys(ledger.snapshot().jobs).length,dispatch?1:0);if(dispatch)assert.equal(runner.retryJob(entry.key),false);
 }
});
test('quiz reads answers from the observed product with no dispatch, ticket or diagnostic leakage',async t=>{
 const {root,clock,ledger,store}=setup(t);const calls=[];
 const p=page(async(name,[input])=>{
  calls.push([name,input.mode]);
  if(name==='daily.js')return {status:'pending',reason:'today_quiz_visual'};
  if(name==='doctorville-quiz-journey.js')return {status:'navigate',url:'https://www.doctorville.co.kr/product/productView?pId=1',productName:'테스트 제품'};
  return {status:'ready',reason:'api_read_only_ready',answers:[1,10,3]};
 });
 const runner=new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep});const signal=new AbortController().signal;
 const result=await runner.run(p,date,{signal,allowed:()=>true});
 assert.deepEqual(calls,[['daily.js',undefined],['doctorville-quiz-journey.js',undefined],['doctorville-quiz-read.js','read']]);
 assert.equal(result.status,'pending');assert.equal(store.day(date).quizAuto.submitted,false);
 assert.deepEqual(store.day(date).quizAuto.answers,[1,10,3]);
 assert.deepEqual(new WorkflowStore(join(root,'workflows.json')).day(date).quizAuto.answers,[1,10,3]);
 assert.equal(Object.keys(ledger.snapshot().jobs).length,0);assert.equal(runner.fuses.summary().quizRecords,0);
 assert.doesNotMatch(JSON.stringify(store.diagnostics()),/테스트 제품|pId|quizId|answers/);
});
test('only a quiz API 401 is a login signal; denial and waiting never recover or repeat the GET',async t=>{
 for(const [status,expected] of [[401,'login_required'],[403,'security_check'],[429,'site_wait'],[503,'site_wait'],[500,'api_unavailable']]){
  const {root,clock,ledger,store}=setup(t),manager=recoveryManager(root,clock.now,'doctorville');
  let reads=0,recoveries=0;
  manager.recover=async()=>{recoveries++;return {status:'unknown'};};
  const p=page(async(name,[input])=>{
   if(name==='credential-login.js')return {status:'authenticated'};
   if(name==='daily.js')return {status:'pending'};
   if(name==='doctorville-quiz-journey.js')return {status:'navigate',url:'https://www.doctorville.co.kr/product/productView?pId=1',productName:'합성 제품'};
   assert.equal(name,'doctorville-quiz-read.js');
   return runInNewContext('('+doctorvilleQuizRead+')(input)',{
    input,URL,AbortController,setTimeout,clearTimeout,location:{href:p.url},window:{addEventListener(){},removeEventListener(){}},
    document:{readyState:'complete',visibilityState:'visible',querySelector:()=>null,querySelectorAll:q=>q==='[id="quizId"]'?[{tagName:'INPUT',value:'3644'}]:[]},
    fetch:async(url,init)=>{assert.equal(init.method,'GET');reads++;return {url,status,ok:false};}
   });
  });
  p.signal=new AbortController().signal;
  const result=await new DoctorvilleQuizRunner({store,now:clock.now,sleep:clock.sleep}).run(manager.wrapPage('doctorville',p),date,{signal:p.signal,allowed:()=>true});
  assert.equal(result.reason,expected);assert.equal(reads,1);assert.equal(recoveries,status===401?1:0);
  assert.equal(store.day(date).quizAuto.reason,expected);assert.equal(store.day(date).quizAuto.submitted,false);
  assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
 }
});
test('quiz rejects unconfirmed, malformed and stale answer results without creating attempts',async t=>{
 for(const scenario of ['late','cancelled','wrong_product','unexpected_submit','invalid_choice','empty','oversize']){
  const {clock,ledger,store}=setup(t),controller=new AbortController();
  const p=page(async(name)=>{
   if(name==='daily.js')return {status:'pending'};
   if(name==='doctorville-quiz-journey.js')return {status:'navigate',url:'https://www.doctorville.co.kr/product/productView?pId=1',productName:'합성 제품'};
   if(scenario==='late')clock.advance(86400000);
   if(scenario==='cancelled')controller.abort();
   if(scenario==='wrong_product')p.url='https://www.doctorville.co.kr/product/productView?pId=2';
   const answers=scenario==='invalid_choice'?[0]:scenario==='empty'?[]:scenario==='oversize'?Array(21).fill(1):[1];
   return {status:'ready',reason:scenario==='unexpected_submit'?'success_receipt':'api_read_only_ready',answers};
  });
  const result=await new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep}).run(p,date,{signal:controller.signal,allowed:()=>true});
  assert.equal(result.status,'unknown',scenario);assert.equal(store.day(date).quizAuto?.answers,undefined);
  assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
 }
});
test('doctorville quiz never treats a generic daily action as an allowed navigation or a submission',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('dailyClaim',true);
 let requests=[];
 const p=page(async(name,[input])=>{
  requests.push([name,input.autoClaim,input.phase]);return {status:'action',action:{type:'navigate',selector:'.btn_answer',label:'퀴즈 제출'}};
 });
 await new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(['doctorville:quiz']);
 assert.deepEqual(requests,[['daily.js',false,undefined]]);
 assert.equal(store.day(date).daily['doctorville:quiz'].reason,'policy_rejected');assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
});
test('status-only quiz check clears manual prompt after direct participation while keeping the dated answer',async t=>{
 const {clock,ledger,store}=setup(t);
 store.record(date,'quizAuto',{status:'pending',reason:'api_read_only_ready',answers:[2,1]},clock.now());
 const p=page(async()=>({status:'complete',reason:'today_quiz_visual'}));
 await new DailyRunner({ledger,store,createPage:async()=>p,now:clock.now,sleep:clock.sleep}).run(['doctorville:quiz'],{readOnly:true});
 assert.equal(store.day(date).quizAuto.status,'complete');assert.deepEqual(store.day(date).quizAuto.answers,[2,1]);
});
test('legacy submitted quiz is neither retried nor overwritten during a one-click run',async t=>{
 const {clock,ledger,store}=setup(t);store.setFeature('quizAuto',true);
 const attempted={status:'unknown',reason:'unknown_result',submitted:true};
 for(const key of ['quizAuto','doctorville:quiz'])store.record(date,key,attempted,clock.now());
 const prior=store.day(date);let pages=0;
 await new DailyRunner({ledger,store,createPage:async()=>{pages++;throw Error('legacy submit');},now:clock.now,sleep:clock.sleep}).run(['doctorville:quiz']);
 assert.equal(pages,0);assert.deepEqual(store.day(date),prior);
});
test('quiz already completed on another device never starts ambiguous product discovery or reserves a submit',async t=>{
 const {clock,ledger,store}=setup(t);let discovery=0;
 const p=page(async(name)=>{if(name==='daily.js')return {status:'complete',reason:'today_quiz_visual'};if(name==='doctorville-quiz-journey.js')discovery++;return {status:'stopped',reason:'product_link_ambiguous'};});
 const result=await new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep}).run(p,date,{signal:new AbortController().signal,allowed:()=>true});
 assert.equal(result.status,'complete');assert.equal(result.reason,'already_participated');assert.equal(discovery,0);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);assert.equal(store.day(date).quizAuto.submitted,false);
});
test('a quiz product redirect resumes only the answer read after authentication',async t=>{
 const {root,clock,ledger,store}=setup(t);store.setFeature('quizAuto',true);
 const manager=recoveryManager(root,clock.now,'doctorville');const loads=[];let preparations=0,recoveries=0,submits=0;
 manager.recover=async()=>{recoveries++;return {status:'authenticated'};};
 const product='https://www.doctorville.co.kr/product/productView?pId=123';
 const createPage=async(site,signal,options)=>{
  const p=page(async(name,[input])=>{
   if(name==='credential-login.js')return {status:'authenticated'};
   if(name==='daily.js')return {status:'pending',reason:'today_quiz_visual'};
   if(name==='doctorville-quiz-journey.js')return {status:'navigate',url:product,productName:'합성 제품'};
   if(input.mode==='read'){
    if(++preparations===1){p.url=siteById('doctorville').loginUrl;p.route='provider';p.version++;throw Error('page_changed');}
    return {status:'ready',reason:'api_read_only_ready',answers:[2,1]};
   }
   if(input.mode==='submit')submits++;
   return {status:'stopped',reason:'cancelled'};
  });p.signal=signal;p.load=async url=>{loads.push(url);p.url=url;p.route='quiz';p.version++;};
  return manager.wrapPage(site,p,options);
 };
 const quiz=new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep});
 await new DailyRunner({ledger,store,createPage,quiz,now:clock.now,sleep:clock.sleep}).run(['doctorville:quiz']);
 assert.deepEqual(loads,['https://www.doctorville.co.kr/product/main',product,product]);
 assert.deepEqual([recoveries,preparations,submits,store.day(date).quizAuto.status],[1,2,0,'pending']);
 assert.deepEqual(store.day(date).quizAuto.answers,[2,1]);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
});
test('desktop quiz duplicate-link recovery retains answers without selecting or submitting',async t=>{
 const {clock,ledger,store}=setup(t);let sent=0;
 const p=page(async(name,[input])=>{
  if(name==='daily.js')return {status:'pending',reason:'today_quiz_visual'};
  if(name==='doctorville-quiz-journey.js')return {status:'stopped',reason:'product_link_ambiguous'};
  if(name==='doctorville-quiz-page.js')return {status:'navigate',reason:'today_product_link',productName:'합성 제품',url:'https://www.doctorville.co.kr/product/productView?pId=123'};
  if(input.mode==='read')return {status:'ready',reason:'api_read_only_ready',answers:[2,3,1]};
  if(input.mode==='submit')sent++;
  return {status:'stopped',reason:'cancelled'};
 });
 const runner=new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep});
 assert.equal((await runner.run(p,date,{signal:new AbortController().signal,allowed:()=>true})).status,'pending');
 await runner.run(p,date,{signal:new AbortController().signal,allowed:()=>true});assert.equal(sent,0);
 assert.deepEqual(store.day(date).quizAuto.answers,[2,3,1]);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
});
test('genuinely ambiguous quiz products remain unsubmitted without consuming a ticket',async t=>{
 const {clock,ledger,store}=setup(t);let prepared=0;
 const p=page(async(name,[input])=>{if(input.mode==='read')prepared++;return {status:'stopped',reason:'product_link_ambiguous'};});
 const result=await new DoctorvilleQuizRunner({ledger,store,now:clock.now,sleep:clock.sleep}).run(p,date,{signal:new AbortController().signal,allowed:()=>true});
 assert.equal(result.reason,'product_link_ambiguous');assert.equal(prepared,0);assert.equal(Object.keys(ledger.snapshot().jobs).length,0);
});

test('controller pauses dispatch and preserves the original non-storage error for reporting',t=>{
 const {root,clock,ledger}=setup(t),error=TypeError('synthetic scheduling failure'),observed=[];ledger.setPaused(false);
 const c=new AutomationController({file:join(root,'workflows.json'),ledger,createPage:async()=>{throw Error('unexpected_page');},isManualOpen:()=>false,catalog:()=>({}),catalogBusy:()=>{throw error;},queueCatalog:()=>{},yieldCatalog:()=>{},onError:value=>observed.push(value),now:clock.now});
 clearInterval(c.timer);t.after(()=>c.close());c.tick();
 assert.equal(ledger.snapshot().paused,true);assert.deepEqual(observed,[error]);
});
test('restart marks interrupted lounge and quiz results unknown without erasing attempts',t=>{
 const {root,store}=setup(t);store.record(date,'lounge',{status:'running',reason:'running',attemptMask:127,sentMask:3});store.record(date,'quizAuto',{status:'attempting',reason:'submission_reserved',submitted:true});
 const restarted=new WorkflowStore(join(root,'workflows.json'));restarted.recover();assert.equal(restarted.day().lounge.status,'unknown');assert.equal(restarted.day().lounge.attemptMask,127);assert.equal(restarted.day().quizAuto.submitted,true);
});
test('corrupt persisted receipts fail closed rather than manufacturing a current timestamp',t=>{
 const {root,store}=setup(t);store.record(date,'keymedi:attendance',{status:'complete',reason:'today_status'});const file=join(root,'workflows.json'),data=JSON.parse(readFileSync(file,'utf8'));delete data.days[date].daily['keymedi:attendance'].checkedAt;writeFileSync(file,JSON.stringify(data));assert.throws(()=>new WorkflowStore(file),/storage_error/);
});

test('unrecognised Doctorville lists and access checks cannot schedule a follow-up survey or quiz read',t=>{
 const {root,clock,ledger}=setup(t);
 let row,seeded=0,queued=0;
 const c=new AutomationController({file:join(root,'structure-workflows.json'),ledger,now:clock.now,
  catalog:()=>({doctorville:row}),catalogBusy:()=>false,isManualOpen:()=>false});
 t.after(()=>c.close());
 c.store.setFeature('quizAuto',true);
 c.tick=()=>{};c.survey.seed=()=>seeded++;c.requestDaily=()=>queued++;
 for(const result of [{status:'review',inspection:{catalogIssue:'unmatched_detail'}},{status:'blocked'},{status:'review',reason:'site_wait'}]){
  row=result;c.catalogFinished(date,['doctorville'],{reason:'finished'},{siteResultsApplied:true});
  assert.deepEqual([seeded,queued],[0,0]);
 }
 row={status:'review',inspection:{stopReason:'doctorville_list_exhausted'}};
 c.catalogFinished(date,['doctorville'],{reason:'finished'},{siteResultsApplied:true});
 assert.deepEqual([seeded,queued],[1,1]);
});
