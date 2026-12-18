import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalState} from '../src/local-state.js';
import {LoungeRunner} from '../src/lounge-runner.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {kstInstant} from '../src/schedule.js';
import {taskHash} from '../src/task-ticket.js';

const date='2026-12-18',opensAt=kstInstant(date,'00:01:04');
const panel=(eligibleMask,successMask=0)=>({status:'ready',missionMask:95,total:6,
 current:successMask.toString(2).replace(/0/g,'').length,eligibleMask,successMask});
const mission=slot=>({site:'keymedi',kind:'lounge',date,target:taskHash('keymedi|lounge'),slot,dueAt:opensAt,deadline:opensAt+19999});
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'pc-lounge-'));
 t.after(()=>rmSync(root,{force:true,recursive:true}));
 let now=opensAt;
 const ledgerFile=join(root,'state.json'),workflowFile=join(root,'workflows.json');
 const s={ledgerFile,workflowFile,now:()=>now,advance:ms=>{now+=ms;},sleep:async ms=>{now+=ms;},claims:[],loads:0,reads:0};
 s.ledger=new LocalState(ledgerFile);s.ledger.setPaused(false);
 s.store=new WorkflowStore(workflowFile,{now:s.now});s.store.saveLoungeConsent(true);
 s.page={
  version:0,route:'lounge',
  async load(url){s.loads++;this.version++;this.url=url;},close(){},
  async call(name,[input],options){
   if(input.mode==='inspect'){s.reads++;return s.inspect?.()??panel(95);}
   if(input.mode!=='claim')throw Error('invalid_response');
   await s.beforeClaim?.();
   if(!options.authorize())throw Error('scope_changed');
   s.claims.push(input.mask);return s.claim?.(input,options)??{status:'ready',sentMask:input.mask};
  }
 };
 s.createPage=async()=>s.page;
 s.run=async()=>{
  s.runner=new LoungeRunner(s);await s.runner.run(date,opensAt);
  return new WorkflowStore(workflowFile,{now:s.now}).day(date).lounge;
 };
 return s;
}

test('lounge re-reads changing eligibility and keeps attempted, clicked and confirmed missions distinct',async t=>{
 const s=fixture(t);
 s.inspect=()=>s.reads===1?panel(3,4):s.reads===2?panel(9,4):panel(1,12);
 const row=await s.run();
 assert.deepEqual(s.claims,[1,8]);assert.equal(s.loads,1);
 assert.equal(row.eligibleMask,11);assert.equal(row.duplicateMask,1);
 assert.equal(row.attemptMask,9);assert.equal(row.sentMask,9);assert.equal(row.successMask,12);
 assert.equal(row.status,'unknown');assert.equal(row.reason,'provider_result_unconfirmed');
 assert.equal(row.firstClaimAt,row.lastClaimAt);
});
test('lounge never infers confirmed payments from a full aggregate or a click reply',async t=>{
 for(const afterClick of [true,false]){
  const s=fixture(t);
  s.inspect=()=>afterClick&&!s.claims.length?panel(1):{...panel(0,4),current:6};
  s.claim=()=>({...panel(0,95),sentMask:1});
  const row=await s.run();
  assert.equal(row.status,'unknown');assert.equal(row.reason,'provider_result_unconfirmed');
  assert.equal(row.providerComplete,6);assert.equal(row.successMask,4);
  assert.equal(s.loads,1);assert.deepEqual(s.claims,afterClick?[1]:[]);
 }
});
test('lounge authorizations are single-use and a button that stopped being eligible is not retried',async t=>{
 const s=fixture(t),grants=[];
 s.inspect=()=>panel(3);
 s.claim=(input,options)=>{
  grants.push(options.authorize());
  return {status:'ready',sentMask:input.mask===1?0:input.mask};
 };
 const row=await s.run();
 assert.deepEqual(s.claims,[1,2]);assert.ok(grants.every(reused=>reused===false));
 assert.equal(row.attemptMask,3);assert.equal(row.sentMask,2);assert.equal(row.successMask,0);
 assert.equal(row.reason,'claim_not_authorized');assert.equal(row.status,'unknown');
});
test('lounge excludes previously consumed slots even if only the permanent ledger survives',async t=>{
 for(const eligible of [1,3]){
  const s=fixture(t);
  const ticket=s.ledger.reserve(mission(0),opensAt);s.ledger.beginDispatch(ticket,opensAt);
  s.ledger=new LocalState(s.ledgerFile);s.inspect=()=>panel(s.claims.length?0:eligible);
  const row=await s.run();
  assert.deepEqual(s.claims,eligible===1?[]:[2]);assert.equal(row.duplicateMask,1);
  assert.equal(row.attemptMask,eligible&2);assert.equal(row.successMask,0);
  assert.equal(row.reason,eligible===1?'duplicate_prevented':'provider_result_unconfirmed');
  assert.ok(s.ledger.consumed(mission(0)));assert.equal(s.loads,1);
 }
});
test('lounge closes an interrupted attempt on restart without dispatching that day again',async t=>{
 const s=fixture(t);let resumed,interrupted;
 s.claim=async()=>{
  const store=new WorkflowStore(s.workflowFile,{now:s.now});store.recover();
  const ledger=new LocalState(s.ledgerFile);
  interrupted=store.day(date).lounge;
  resumed=await new LoungeRunner({...s,ledger,store}).run(date,opensAt);
  throw Error('network_error');
 };
 const row=await s.run();
 assert.deepEqual(s.claims,[1]);assert.equal(resumed,false);assert.equal(s.loads,1);
 assert.equal(interrupted.status,'unknown');assert.equal(interrupted.attemptMask,1);
 assert.equal(row.sentMask,0);assert.equal(row.successMask,0);assert.equal(row.reason,'network_error');
 assert.equal(s.ledger.consumed(mission(0)),true);assert.equal(s.ledger.consumed(mission(1)),false);
});
test('lounge stops immediately on a blocking page, HTTP failure or network error before the next action',async t=>{
 for(const reason of ['manual_confirmation','challenge','site_wait','forbidden','network_error','mission_changed']){
  for(const late of [false,true]){
   const s=fixture(t),events=[];s.onEvent=e=>events.push(e);
   if(late)s.claim=()=>{s.page.dialogResult={status:'blocked',reason};return {sentMask:1};};
   else s.inspect=()=>({status:'blocked',reason});
   const row=await s.run();
   assert.equal(row.status,'blocked');assert.equal(row.reason,reason);
   assert.equal(events.at(-1).reason,reason);
   const stored=JSON.parse(readFileSync(s.workflowFile,'utf8')).days[date].lounge;
   assert.equal(stored.reason,['challenge','forbidden'].includes(reason)?'provider_result_unconfirmed':reason);
   assert.equal('duplicateMask' in stored,false);assert.equal('eligibleMask' in stored,false);
   assert.equal(row.sentMask,Number(late));assert.equal(row.successMask,0);
   assert.deepEqual(s.claims,late?[1]:[]);assert.equal(s.loads,1);assert.equal(s.reads,1);
  }
 }
});
test('lounge rejects changed structure and conflicting success evidence before a second click',async t=>{
 for(const [reason,unexpected] of [
  ['mission_changed',{...panel(2),missionMask:127,total:7}],
  ['progress_conflict',panel(3,1)],
  ['invalid_response',panel(32)],
 ]){
  const s=fixture(t);s.inspect=()=>s.claims.length?unexpected:panel(95);
  const row=await s.run();
  assert.equal(row.reason,reason);assert.equal(row.successMask,0);assert.deepEqual(s.claims,[1]);
 }
});
test('lounge checks the deadline, consent, cancellation and document again immediately before dispatch',async t=>{
 for(const stop of ['deadline','disabled','cancelled','navigation']){
  const s=fixture(t);
  s.beforeClaim=()=>{
   if(stop==='deadline')s.advance(20000);
   if(stop==='disabled')s.store.setFeature('lounge',false);
   if(stop==='cancelled')s.runner.cancel();
   if(stop==='navigation')s.page.version++;
  };
  const row=await s.run();
  assert.deepEqual(s.claims,[]);assert.equal(row.status,'unknown');assert.equal(row.sentMask,0);
  assert.equal(row.attemptMask,1);assert.equal(s.ledger.consumed(mission(0)),true);
  assert.equal(s.ledger.consumed(mission(1)),false);
 }
});
test('lounge discards late confirmation after disabling, and refuses a disabled fresh run without writing a result',async t=>{
 const s=fixture(t);s.store.setFeature('lounge',false);
 assert.equal(await s.run(),undefined);assert.equal(s.loads,0);
 s.store.saveLoungeConsent(true);
 s.inspect=()=>{
  if(!s.claims.length)return panel(3);
  s.store.setFeature('lounge',false);return panel(0,95);
 };
 const row=await s.run();
 assert.deepEqual(s.claims,[1]);assert.equal(row.successMask,0);assert.equal(row.status,'unknown');
});
test('lounge never invokes the page for a mission after a failed reservation or dispatch commit',async t=>{
 for(const failAt of ['reserved','attempting']){
  const s=fixture(t);
  s.ledger=new LocalState(s.ledgerFile,{commit(_file,next){
   if(Object.values(next.jobs).some(job=>job.state===failAt))throw Error('synthetic disk error');
  }});
  const row=await s.run();
  assert.deepEqual(s.claims,[]);assert.equal(row.reason,'storage_error');assert.equal(row.sentMask,0);
  assert.equal(row.successMask,0);assert.equal(s.ledger.snapshot().paused,true);
 }
});
test('lounge stops if the workflow cannot persist the first per-mission attempt',async t=>{
 const s=fixture(t),commit=s.store.commit;
 s.store.commit=(file,next)=>{
  if(next.days[date]?.lounge?.attemptMask)throw Error('synthetic disk error');
  commit(file,next);
 };
 await assert.rejects(s.run(),/storage_error/);
 assert.deepEqual(s.claims,[]);assert.equal(s.store.failed,true);
 assert.equal(new LocalState(s.ledgerFile).consumed(mission(0)),true);
 assert.equal(s.ledger.consumed(mission(1)),false);
});
