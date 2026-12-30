import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEntryJob} from '../src/entry-job.js';
import {kstDate,kstInstant} from '../src/schedule.js';
import {CatalogStore,sanitiseResult} from '../src/catalog-store.js';
import {WorkflowStore,cleanReceipt} from '../src/workflow-store.js';
import {EntryRunner} from '../src/entry-runner.js';
import {LocalState} from '../src/local-state.js';
import {PcOptions} from '../src/pc-options.js';
import {ActionFuses} from '../src/action-fuses.js';
import {SurveyRunner} from '../src/survey-runner.js';
import {attachCheckpoints} from '../src/entry-checkpoints.js';
import {entrySchedule} from '../src/automation-policy.js';
import {docpleId} from '../src/docple-policy.js';
import {ReportPreview} from '../src/report-preview.js';
import {atomicJson} from '../src/atomic-json.js';
import {AutomationController} from '../src/automation-controller.js';
import {LoungeRunner} from '../src/lounge-runner.js';
const date=kstDate(),at=t=>kstInstant(date,t),title='가상 웨비나';
function setup(t){const root=mkdtempSync(join(tmpdir(),'pc-v139-'));t.after(()=>rmSync(root,{recursive:true,force:true}));let now=at('12:30');return {root,now:()=>now,set:n=>{now=n;},sleep:async ms=>{now+=ms;}};}
const event=(id='701',patch={})=>({site:'docple',id,url:'https://docple-plus.com/webinar/'+id+'?category=C01&mode=LIVE&sort=START_ASC',date,time:'13:00',title,registrationStatus:'registered',...patch});
function harness(t){const s=setup(t),ledger=new LocalState(join(s.root,'state.json')),store=new WorkflowStore(join(s.root,'workflows.json'));ledger.setPaused(false);store.setFeature('entry',true);store.setEntrySites(['bluepharm','docple','whodadoc','dtalks']);const runner=new EntryRunner({ledger,store,now:s.now,sleep:s.sleep});return {...s,ledger,store,runner,reserve:(events=[active()])=>runner.reserveCatalog(date,{bluepharm:{status:'ok',stale:false,checkedAt:s.now(),events}})};}
const active=(patch={})=>({site:'bluepharm',date,time:'13:00',title,...patch});
const ready={status:'ready',reason:'entry_ready',targetMatched:true,titleMatches:1,scheduleMatches:1,matchedTargets:1,entryControls:1};
function actionPage(s,{onInspect=()=>{},lose=false,probe='not_open'}={}){return {url:'',version:0,route:'catalog',signal:new AbortController().signal,async load(url){this.url=url;this.version++;},async call(_name,[job,mode]){if(mode==='inspect'){await onInspect(job);return ready;}if(mode==='entry_probe')return {status:probe};if(mode==='click'){s.clicks=(s.clicks??0)+1;assert.equal(Object.values(s.ledger.snapshot().jobs).at(-1).state,'attempting');if(lose)throw Error('lost_ack');this.url='https://bluepharmkorea.co.kr/';this.version++;return {status:'clicked'};}return null;},close(){},allowPopups(){}};}
test('Docple catalog keeps public IDs and registration; rejects ID/URL disagreement and opaque parameters',()=>{
 const row=sanitiseResult('docple',date,{status:'ok',coverage:true,events:[event(),event('702')],diagnostics:{stopReason:'docple_list_exhausted',listStatus:'checked',unknown:0}},at('12:00'));
 assert.deepEqual(row.events.map(e=>e.id),['701','702']);assert.equal(row.events[0].registrationStatus,'registered');assert.equal(row.scope,'list_checked');
 for(const e of [event('701',{url:'https://docple-plus.com/webinar/702'}),event('701',{url:'https://docple-plus.com/webinar/701?token=synthetic'}),event('0'),event('12345678901234567')])assert.equal(sanitiseResult('docple',date,{status:'ok',events:[e]}).events.length,0);
 assert.equal(docpleId('https://docple-plus.com/webinar/701?category=C01&category=C01'),'');
});
test('Docple defaults are opt-in and preserve attendance choices, profile data and existing selections',t=>{
 const s=setup(t),catalog=new CatalogStore(join(s.root,'catalog.json')),store=new WorkflowStore(join(s.root,'workflow.json')),options=new PcOptions(join(s.root,'options.json'));
 catalog.select(['hmp']);store.setEntrySites(['hmp']);store.setFeature('dailyClaim',true);const before=readFileSync(store.file,'utf8');
 assert.ok(options.snapshot().dailyKeys.includes('docple:attendance'));assert.deepEqual(new CatalogStore(join(s.root,'catalog.json')).selected(),['hmp']);assert.deepEqual(new WorkflowStore(store.file).entrySites(),['hmp']);assert.equal(readFileSync(store.file,'utf8'),before);
 assert.equal(new WorkflowStore(join(s.root,'fresh.json')).entrySites().includes('docple'),false);
});
test('retired sites close stored reservations and keep past attempts without creating a worker',async t=>{
 const s=harness(t),saved={};
 for(const [site,original] of Object.entries({
  docple:event(),
  whodadoc:{site:'whodadoc',date,time:'13:00',title,url:'https://hcp.whodadoc.com/webinar/webi/view?id=702'},
  dtalks:{site:'dtalks',date,time:'13:00',title,url:'https://www.dtalks.kr/websim/vodList.do'},
 })){
  const key=s.store.entryKey(original);
  const job={...createEntryJob(active(),s.now()),...original,key,status:'attempting',entryAttempted:true,attempts:[cleanReceipt({status:'clicked',attempted:true},s.now())]};
  s.store.putEntry(job);saved[site]=job;
  assert.equal(createEntryJob(original,s.now()),null);
  s.runner.reserveCatalog(date,{[site]:{status:'ok',stale:false,events:[original]}});
 }
 const restored=new WorkflowStore(s.store.file,{now:s.now});
 s.runner.store=restored;
 s.runner.createPage=async()=>assert.fail('retired worker created');
 for(const job of Object.values(saved)){
  const row=restored.entries().find(r=>r.key===job.key);
  assert.equal(row.status,'cancelled');
  assert.equal(row.entryAttempted,true);
  assert.deepEqual(row.attempts,job.attempts);
  assert.equal(await s.runner.run(job),false);
  assert.equal(s.runner.retryJob(job.key),false);
 }
 assert.equal(s.runner.due(),null);
 assert.deepEqual(restored.entrySites(),['bluepharm','docple','whodadoc','dtalks']);
});
test('atomic ledger write failure sends zero original entry clicks',async t=>{
 const s=harness(t);s.reserve();s.ledger=new LocalState(join(s.root,'failed.json'),{commit:()=>{throw Error('disk_full');}});
 // Allow setup commit, then inject the failure exactly at external dispatch.
 const working=new LocalState(join(s.root,'state2.json'));working.setPaused(false);const failed=new LocalState(join(s.root,'state2.json'),{commit:()=>{throw Error('disk_full');}});s.ledger=failed;s.runner.ledger=failed;s.runner.createPage=async()=>actionPage(s);
 s.set(s.store.entries()[0].due);await s.runner.run(s.store.entries()[0]);assert.equal(s.clicks??0,0);assert.equal(failed.snapshot().paused,true);
});
test('lost click ACK remains consumed across restart, refresh and title change',async t=>{
 const s=harness(t);s.reserve();s.runner.createPage=async()=>actionPage(s,{lose:true});s.set(s.store.entries()[0].due);await s.runner.run(s.store.entries()[0]);assert.equal(s.clicks,1);
 const restored=new LocalState(join(s.root,'state.json'));s.runner.ledger=restored;s.runner.recover();s.reserve();await s.runner.run(s.store.entries()[0]);assert.equal(s.clicks,1);assert.equal(Object.values(restored.snapshot().jobs)[0].state,'unknown');
});
test('selection revocation or cancellation during inspect cannot call click',async t=>{
 for(const revoke of ['selection','cancel']){const s=harness(t);s.reserve();s.runner.createPage=async()=>actionPage(s,{onInspect:()=>{if(revoke==='selection')s.store.setEntrySites([]);else s.runner.cancelJob(s.store.entries()[0].key);}});await s.runner.run(s.store.entries()[0]);assert.equal(s.clicks??0,0);}
});
test('schedule corrections preserve peers and can consume only two distinct checkpoints',t=>{
 const s=harness(t);s.store.setEntrySites(['keymedi']);
 const lecture={site:'keymedi',date,time:'13:00',title,url:'https://www.keymedi.com/meditv/live/L701'};
 const peer={...lecture,title:'다른 강의',url:'https://www.keymedi.com/meditv/live/L702'};
 const reserve=event=>s.runner.reserveCatalog(date,{keymedi:{status:'ok',stale:false,events:[event,peer]}});
 reserve(lecture);const [a,b]=s.store.entries();reserve({...lecture,time:'13:20'});const changed=s.store.entries().find(j=>j.key===a.key);
 assert.equal(changed.schedulePlan.length,2);assert.deepEqual(s.store.entries().find(j=>j.key===b.key),b);assert.equal(attachCheckpoints(changed,{...changed,time:'13:40'},s.now()),null);
 const restored=new WorkflowStore(s.store.file);assert.deepEqual(restored.entries().find(j=>j.key===a.key).schedulePlan,changed.schedulePlan);
});
test('quiz-wide pending survives daily rollover; only matching explicit receipts settle and total limit is two',t=>{
 const s=setup(t),file=join(s.root,'fuses.json'),f=new ActionFuses(file),op='a'.repeat(32);assert.equal(f.reserveQuiz(17,0,op),true);const restored=new ActionFuses(file);assert.equal(restored.reserveQuiz(17,1,'b'.repeat(32)),false);assert.equal(restored.settleQuiz(17,'b'.repeat(32),'wrong'),false);assert.equal(restored.settleQuiz(17,op,'wrong'),true);assert.equal(restored.reserveQuiz(17,0,'b'.repeat(32)),false);assert.equal(restored.reserveQuiz(17,1,'b'.repeat(32)),true);assert.equal(restored.settleQuiz(17,'b'.repeat(32),'wrong'),true);assert.equal(restored.reserveQuiz(17,1,'c'.repeat(32)),false);
});
test('CKD daily lease never restarts after an unavailable pre-submit outcome',t=>{
 const s=setup(t),file=join(s.root,'ckd.json'),f=new ActionFuses(file);assert.equal(f.claimCkd(s.now()),true);assert.equal(f.finishCkd(s.now(),{status:'authenticated',submitted:false},s.now()+1),true);assert.equal(new ActionFuses(file).claimCkd(s.now()+2000),false);assert.equal(new ActionFuses(file).summary().ckd.outcome,'unavailable');
});
test('external entry settings are exact DNS choices; HTTP is explicit and secrets/ports/files are rejected',t=>{
 const s=setup(t),o=new PcOptions(join(s.root,'options.json'));for(const host of ['*.example.com','127.0.0.1','localhost','host.local','www.keymedi.com','github.com','user@example.com'])assert.throws(()=>o.hosts([{host,http:false}]));o.hosts([{host:'entry.example.com',http:false}]);assert.equal(o.allowsEntry('medigate','https://entry.example.com/native'),true);assert.equal(o.allowsEntry('keymedi','https://entry.example.com/native'),false);assert.equal(o.allowsEntry('medigate','http://entry.example.com/native'),false);for(const u of ['https://entry.example.com:8443/x','https://entry.example.com.evil.org/','https://user@entry.example.com/','https://entry.example.com/update.exe'])assert.equal(o.allowsEntry('medigate',u),false);o.hosts([{host:'entry.example.com',http:true}]);assert.equal(o.allowsEntry('medigate','http://entry.example.com/native'),true);
});
test('selected Doctorville survey completes only with matching manual proof; exclusion survives upgrade',t=>{
 const s=setup(t),options=new PcOptions(join(s.root,'options.json')),file=join(s.root,'surveys.json');
 const make=()=>new SurveyRunner({file,options,now:s.now,allowed:()=>true}),runner=make();
 const detail='https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=17';
 runner.seed(date,{status:'ok',stale:false,events:[{site:'doctorville',date,url:detail}]});
 const {key}=runner.snapshot()[0],url='https://www.doctorville.co.kr/seminar/broadcastSeminarPopup?seminarId=17';
 const proof={site:'doctorville',seminarId:'17',status:'complete'};options.excludeSurvey(key,true);
 runner.observe(url,proof);runner.observe(url,{...proof,seminarId:'18'},key);assert.equal(runner.snapshot()[0].status,'unknown');
 assert.equal(runner.skip(key,true),true);assert.equal(make().target(key),null);
 const again=make();assert.equal(again.snapshot()[0].status,'skipped');again.skip(key,false);assert.equal(again.target(key),detail);
 again.observe(url,proof,key);assert.equal(make().snapshot()[0].status,'complete');assert.equal(make().skip(key,true),false);assert.equal(make().snapshot()[0].excluded,true);
});
test('workflow write failure after the ledger dispatch reservation still sends zero clicks',async t=>{
 const s=harness(t);s.reserve();const broken=new WorkflowStore(s.store.file,{commit:(file,data)=>{if(Object.values(data.entries).some(r=>r.status==='attempting'))throw Error('disk_full');atomicJson(file,data);}});s.runner.store=broken;s.runner.createPage=async()=>actionPage(s);
 s.set(broken.entries()[0].due);await s.runner.run(broken.entries()[0]);assert.equal(s.clicks??0,0);assert.equal(Object.values(new LocalState(join(s.root,'state.json')).snapshot().jobs)[0].state,'unknown');
});
test('read-only refresh never joins a queued write batch',async t=>{
 const s=setup(t),ledger=new LocalState(join(s.root,'state.json')),c=new AutomationController({file:join(s.root,'workflow.json'),ledger,now:s.now,catalog:()=>({}),catalogBusy:()=>false,queueCatalog(){},yieldCatalog(){}});clearInterval(c.timer);t.after(()=>c.close());ledger.setPaused(false);c.active='prepare';
 c.store.setFeature('dailyClaim',true);
 const seen=[];
 c.daily.run=async(keys,{readOnly})=>{seen.push({keys,readOnly});return {reason:'finished'};};
 c.requestDaily({keys:['doctorville:attendance'],readOnly:false});
 c.requestDaily({keys:['keymedi:attendance'],readOnly:true});
 assert.deepEqual(c.pendingDaily,['doctorville:attendance']);
 assert.deepEqual(c.followupReads,['keymedi:attendance']);
 c.active=null;c.tick();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(seen,[{keys:['doctorville:attendance'],readOnly:false},{keys:['keymedi:attendance'],readOnly:true}]);
 c.active='prepare';c.requestDaily({keys:['keymedi:attendance'],readOnly:true});
 c.cancel();assert.deepEqual(c.followupReads,[]);
});
test('six-mission layout commits observed categories individually and skips the missing slot',async t=>{
 const s=harness(t);s.set(at('00:00:04'));s.store.saveLoungeConsent(true);const sends=[];
 const page={url:'',route:'lounge',version:0,async load(url){this.url=url;this.version++;},async call(_name,[input]){
  if(input.mode==='claim'){
   const active=Object.values(s.ledger.snapshot().jobs).filter(r=>r.state==='attempting');
   assert.equal(active.length,1);assert.equal(input.mask,1<<active[0].slot);
   sends.push(input.mask);return {status:'ready',sentMask:input.mask};
  }
  const successMask=sends.reduce((mask,bit)=>mask|bit,0);
  return {status:'ready',total:6,missionMask:95,current:sends.length,eligibleMask:95&~successMask,successMask};
 },close(){}};
 await new LoungeRunner({...s,createPage:async()=>page}).run(date,s.now());
 assert.deepEqual(sends,[1,2,4,8,16,64]);assert.equal(s.store.day(date).lounge.missionTotal,6);assert.equal(s.store.day(date).lounge.status,'complete');
});
test('survey discovery uses the reviewed catalog identity and never invents a countdown or resets forty reads',t=>{
 const s=setup(t),options=new PcOptions(join(s.root,'options.json')),file=join(s.root,'surveys.json'),runner=new SurveyRunner({file,options,now:s.now,allowed:()=>true});
 runner.seed(date,{status:'review',stale:false,events:[{site:'doctorville',date,time:'13:00',url:'https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=17'}]});const row=runner.snapshot()[0];assert.equal(row.status,'unknown');assert.equal(row.closesAt,0);assert.equal(row.reads,0);
 const old=structuredClone(runner.data);Object.assign(old.rows[row.key],{reads:32,nextAt:at('13:20'),discoveryUntil:at('14:00'),notified:true});atomicJson(file,old);
 const upgraded=new SurveyRunner({file,options,now:s.now,allowed:()=>true});
 assert.equal(upgraded.data.rows[row.key].nextAt,0);assert.equal(upgraded.data.rows[row.key].discoveryUntil,0);assert.equal(upgraded.snapshot()[0].reads,32);assert.equal(upgraded.snapshot()[0].closesAt,0);
});
test('report preview exports exactly frozen bytes and rejects stale or replaced tokens',()=>{
 let time=1000;const p=new ReportPreview({now:()=>time}),first=p.freeze('처음 보고서\n');assert.equal(p.text(first.token),first.text);const second=p.freeze('다음 보고서\n');assert.equal(p.text(first.token),null);assert.equal(p.text(second.token),second.text);time+=600001;assert.equal(p.text(second.token),null);
});

test('conflicting duplicate Docple identities keep peer lectures and cannot appear as confirmed empty',()=>{const r=sanitiseResult('docple',date,{status:'ok',coverage:true,events:[event(),event('701',{registrationStatus:'not_registered'}),event('702')]});assert.equal(r.coverage,false);assert.equal(r.status,'review');assert.deepEqual(r.events.map(e=>e.id),['702']);});

test('failed option revocation blocks the old external grant and marks storage unavailable',t=>{const s=setup(t),file=join(s.root,'options.json'),o=new PcOptions(file);o.hosts([{host:'entry.example.com',http:false}]);const failed=new PcOptions(file,{commit:()=>{throw Error('disk_full');}});assert.throws(()=>failed.hosts([]));assert.equal(failed.failed,true);assert.equal(failed.allowsEntry('medigate','https://entry.example.com/'),false);});
