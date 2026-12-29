import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AutomationController} from '../src/automation-controller.js';
import {LocalState} from '../src/local-state.js';
import {kstInstant} from '../src/schedule.js';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'pc-daily-priority-'));
 const ledger=new LocalState(join(directory,'state.json'));
 ledger.setPaused(false);
 const started=Promise.withResolvers(),release=Promise.withResolvers(),visits=[],actions=[];
 let time=kstInstant('2026-12-28','13:10');
 function page(site,inspection){
  return {
   async load(url){
    this.url=url;visits.push([site,inspection]);
    if(visits.length===1){started.resolve();await release.promise;}
   },
   async call(_name,[input]){
    if(input.phase==='execute'){actions.push(site);return {executed:true};}
    if(site!=='keymedi'||actions.length)return {status:'complete',reason:'today_status'};
    return {status:'action',action:{type:'claim',selector:'#claim',label:'출석하기'}};
   },
   close(){},
  };
 }
 const controller=new AutomationController({file:join(directory,'workflows.json'),ledger,now:()=>time,
  catalog:()=>({}),catalogBusy:()=>false,isManualOpen:()=>false,createPage:site=>page(site,false),createInspectionPage:site=>page(site,true)});
 clearInterval(controller.timer);controller.daily.sleep=async()=>{};
 controller.store.setFeature('dailyClaim',true);
 t.after(()=>{controller.close();rmSync(directory,{recursive:true,force:true});});
 return {controller,ledger,visits,actions,started:started.promise,release:release.resolve,nextDay:()=>{time+=86400000;}};
}

for(const data of [true,false]){
 test('the idle control gets a single date change notification with data '+(data?'enabled':'disabled'),async t=>{
  const s=setup(t);
  s.ledger.setPaused(true);
  s.controller.executionAllowed=()=>data;
  s.controller.tick();
  let changes=0;
  s.controller.onChange=()=>{changes++;};
  s.nextDay();
  s.controller.tick();s.controller.tick();await flush();
  assert.equal(changes,1);
  assert.deepEqual(s.visits,[]);
  assert.deepEqual(s.ledger.snapshot().jobs,{});
  assert.equal(s.ledger.snapshot().paused,true);
 });
}

test('disabling an unrelated automation does not drop a manual status check in progress',async t=>{
 const s=setup(t);
 s.controller.store.setFeature('brand',true);
 s.controller.requestDaily({keys:['doctorville:attendance','hmp:capsule'],readOnly:true});
 await s.started;
 s.controller.setFeature('brand',false);
 s.release();await flush();
 assert.deepEqual(s.visits,[['doctorville',true],['hmp',true]]);
 assert.deepEqual(s.actions,[]);
});

test('explicit stop still cancels a manual status check and its pending sites',async t=>{
 const s=setup(t);
 s.controller.requestDaily({keys:['doctorville:attendance','hmp:capsule'],readOnly:true});
 await s.started;
 s.controller.cancel();s.release();await flush();
 assert.deepEqual(s.visits,[['doctorville',true]]);
 assert.deepEqual(s.actions,[]);
});

test('an automatic follow-up never inherits a separate manual check permission across resume',async t=>{
 const s=setup(t);
 s.controller.catalogBusy=()=>true;
 s.controller.requestDaily({keys:['doctorville:attendance','keymedi:attendance'],readOnly:true,automatic:true});
 s.controller.requestDaily({keys:['keymedi:attendance','hmp:capsule'],readOnly:true});
 s.ledger.setPaused(true);s.ledger.setPaused(false);
 s.controller.catalogBusy=()=>false;s.release();s.controller.tick();await flush();
 assert.deepEqual(s.visits,[['keymedi',true],['hmp',true]]);
 assert.deepEqual(s.actions,[]);
});

test('an automatic follow-up already at a site stops before visiting another site when paused',async t=>{
 const s=setup(t);
 s.controller.requestDaily({keys:['doctorville:attendance','hmp:capsule'],readOnly:true,automatic:true});
 await s.started;
 s.ledger.setPaused(true);s.release();await flush();
 assert.deepEqual(s.visits,[['doctorville',true]]);
 assert.deepEqual(s.actions,[]);
});

test('yielding to an entry never turns a queued status check into an attendance claim',async t=>{
 const s=setup(t);
 s.controller.requestDaily({keys:['doctorville:attendance']});
 await s.started;
 s.controller.requestDaily({keys:['keymedi:attendance'],readOnly:true});
 s.controller.daily.cancel('entry_priority');s.release();await flush();
 assert.deepEqual(s.actions,[]);
 assert.deepEqual(s.visits,[['doctorville',false],['doctorville',false],['keymedi',true]]);
 assert.deepEqual(s.ledger.snapshot().jobs,{});
});

test('yielding a status check retains the mode of a separate explicit daily run',async t=>{
 const s=setup(t);
 s.controller.requestDaily({keys:['doctorville:attendance'],readOnly:true});
 await s.started;
 s.controller.requestDaily({keys:['keymedi:attendance']});
 s.controller.daily.cancel('entry_priority');s.release();await flush();
 assert.deepEqual(s.actions,['keymedi']);
 assert.deepEqual(s.visits,[['doctorville',true],['keymedi',false],['doctorville',true]]);
});

test('a priority check between tasks cannot repeat an already completed read',async t=>{
 const s=setup(t);
 let yielded=false;
 s.controller.daily.shouldYield=()=>{if(!s.visits.length||yielded)return false;yielded=true;return true;};
 s.controller.requestDaily({keys:['doctorville:attendance','keymedi:attendance'],readOnly:true});
 await s.started;s.release();await flush();
 assert.deepEqual(s.visits,[['doctorville',true],['keymedi',true]]);
 assert.deepEqual(s.actions,[]);
});

test('an interrupted batch cannot resume on a different KST day',async t=>{
 const s=setup(t);
 s.controller.requestDaily({keys:['doctorville:attendance','keymedi:attendance']});
 await s.started;
 s.controller.daily.cancel('entry_priority');s.nextDay();s.release();await flush();
 assert.deepEqual(s.visits,[['doctorville',false]]);
 assert.deepEqual(s.actions,[]);
});

test('waiting for the catalog across midnight drops yesterday’s actions and keeps new checks',async t=>{
 const s=setup(t);
 s.controller.catalogBusy=()=>true;
 s.controller.requestDaily({keys:['keymedi:attendance']});
 s.controller.requestDaily({keys:['doctorville:attendance'],readOnly:true});
 s.nextDay();
 s.controller.requestDaily({keys:['hmp:capsule'],readOnly:true});
 s.controller.catalogBusy=()=>false;s.release();s.controller.tick();await flush();
 assert.deepEqual(s.visits,[['hmp',true]]);
 assert.deepEqual(s.actions,[]);
});

test('stopping and resuming while a status check waits never renews queued actions',async t=>{
 const s=setup(t);
 s.controller.catalogBusy=()=>true;
 s.controller.requestDaily({keys:['keymedi:attendance']});
 s.controller.requestDaily({keys:['doctorville:attendance'],readOnly:true});
 s.ledger.setPaused(true);s.ledger.setPaused(false);
 s.controller.catalogBusy=()=>false;s.release();s.controller.tick();await flush();
 assert.deepEqual(s.visits,[['doctorville',true]]);
 assert.deepEqual(s.actions,[]);
});
