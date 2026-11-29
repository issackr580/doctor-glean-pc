import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {AutomationController} from '../src/automation-controller.js';
import {CatalogQueue} from '../src/catalog-queue.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {CatalogStore,unfinishedMorningCatalog} from '../src/catalog-store.js';
import {LocalState} from '../src/local-state.js';
import {bindPowerEvents} from '../src/power-events.js';
import {kstInstant} from '../src/schedule.js';

const date='2026-11-27';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const lecture=(site,time)=>({site,date,time,title:'합성 '+time});
const done=(...events)=>({status:'ok',coverage:true,done:true,events});
const ids=['doctorville','keymedi'];

function setup(t){
 const root=mkdtempSync(join(tmpdir(),'pc-am-catalog-'));
 const ledger=new LocalState(join(root,'state.json'));ledger.setPaused(false);
 let time=kstInstant(date,'08:09'),online=true,app;
 t.after(()=>{app?.close();rmSync(root,{recursive:true,force:true});});
 const access={
  at:value=>{time=kstInstant(date,value);},goOffline:()=>{online=false;},goOnline:()=>{online=true;},
  launch(read=site=>done(lecture(site,'13:00'))){
   app?.close();
   const now=()=>time,files=join(root,'workflows.json');
   const store=new CatalogStore(join(root,'catalog.json'));
   const report={opened:[],read:[],prepared:[],daily:0,logins:0};
   const collector=new CatalogRunner({now,online:()=>online,store,
    prepareCollection:site=>report.prepared.push(site),recoverLogin:()=>{report.logins++;return false;},
    createPage:async profile=>({
     open(){report.opened.push(profile.id);},
     read(){report.read.push(profile.id);return read(profile.id);},close(){},
    }),sleep:async()=>{}});
   let automation;
   const queue=new CatalogQueue({now,validDate:day=>day===date,busy:()=>automation.busy||collector.sleeping||collector.snapshot().running,
    start:async(day,targets,at,options)=>{
     const run=collector.start(day,targets,options),morningRecovery=options.morningRecoverySites.length>0;
     automation.catalogStarted(day,at,{morningRecovery});await run;
     automation.catalogFinished(day,targets,collector.snapshot(),at,{morningRecovery});
    }});
   automation=new AutomationController({now,ledger,file:files,createPage(){throw Error('unexpected daily page');},
    isManualOpen:()=>false,catalog:day=>store.view(day).results,catalogBusy:()=>collector.snapshot().running,
    queueCatalog:(day,at,{morningRecovery=false,ids:targets=ids}={})=>queue.request(day,targets,{morningAt:at,morningRecovery}),
    morningCatalogQueued:(day,at)=>queue.hasMorning(day,at),networkOnline:()=>online,
    morningRecoverySites:(day,row)=>unfinishedMorningCatalog(day,ids,store.view(day).results,row.catalogRequestedAt),
    onChange:()=>{if(!automation?.busy)queueMicrotask(()=>queue.pump());}});
   clearInterval(automation.timer);
   automation.daily.run=async()=>{report.daily++;return {reason:'finished'};};
   const monitor=new EventEmitter();
   bindPowerEvents(monitor,{collector,automation,onSuspend:()=>queue.clear({keepRunning:true,keepMorning:true}),onResume:()=>queue.pump()});
   app={store,automation,queue,collector,report,monitor,close:()=>{queue.close();automation.close();collector.cancel('application_exit');}};
   return app;
  },
 };
 return access;
}

test('scheduled startup after 08:12 and before 08:40 reads catalog first, before daily jobs',async t=>{
 const s=setup(t);s.at('08:20');let release,current;
 current=s.launch(site=>site==='doctorville'?new Promise(resolve=>{release=resolve;}):done());
 current.automation.setFeature('morning',true);
 await flush();assert.deepEqual(current.report.opened,['doctorville']);assert.equal(current.report.daily,0);
 release(done(lecture('doctorville','13:00')));await flush();
 assert.equal(current.report.daily,1);assert.deepEqual(current.report.read,ids);
 assert.equal(current.automation.store.day(date).morning.catalogChecked,true);
});

test('a cold startup after 08:40 without an existing morning receipt starts no missed automation',async t=>{
 const s=setup(t);s.at('08:41');const app=s.launch();
 app.automation.setFeature('morning',true);await flush();assert.deepEqual(app.report.opened,[]);assert.equal(app.report.daily,0);
});

test('restart after the morning handoff opens only the unfinished catalog and does not repeat daily or logins',async t=>{
 const s=setup(t),first=s.launch(site=>site==='doctorville'?done(lecture(site,'13:00')):new Promise(()=>{}));
 first.automation.setFeature('morning',true);
 s.at('08:12');first.automation.tick();await flush();assert.deepEqual(first.report.read,ids);
 assert.equal(first.report.daily,0);
 s.at('11:00');
 const restarted=s.launch(()=>({status:'login',done:true,coverage:false,events:[]}));
 restarted.automation.tick();await flush();
 assert.deepEqual(restarted.report.read,['keymedi']);
 assert.deepEqual(restarted.report.prepared,[]);assert.equal(restarted.report.logins,0);assert.equal(restarted.report.daily,0);
 assert.equal(restarted.store.view(date).results.doctorville.events[0].time,'13:00');
 assert.ok(restarted.automation.store.day(date).morning.catalogResumeAt);
 restarted.automation.tick();await flush();assert.deepEqual(restarted.report.read,['keymedi']);
});

test('an explicit stop prevents the incomplete morning catalog from restarting',async t=>{
 const s=setup(t),first=s.launch(()=>new Promise(()=>{}));
 first.automation.setFeature('morning',true);s.at('08:12');first.automation.tick();await flush();
 first.automation.cancelMorningCatalog();first.collector.cancel();first.queue.clear();
 const resumed=s.launch();resumed.automation.tick();await flush();assert.deepEqual(resumed.report.read,[]);
});

test('overnight connection recovery before the cutoff starts the scheduled catalog once',async t=>{
 const s=setup(t),app=s.launch();app.automation.setFeature('morning',true);s.goOffline();
 s.at('08:12');app.automation.tick();await flush();assert.deepEqual(app.report.read,[]);assert.equal(app.report.daily,0);
 app.monitor.emit('suspend');s.at('08:24');s.goOnline();app.monitor.emit('resume');await flush();
 assert.deepEqual(app.report.read,ids);assert.equal(app.report.daily,1);
 app.monitor.emit('resume');await flush();assert.deepEqual(app.report.read,ids);
});

test('a previously confirmed empty site is not reopened on recovery and a retained lecture is still stale after restart',async t=>{
 const s=setup(t),first=s.launch(site=>site==='doctorville'?done():new Promise(()=>{}));
 first.automation.setFeature('morning',true);s.at('08:12');first.automation.tick();await flush();
 first.store.record('keymedi',date,done(lecture('keymedi','13:00'),lecture('keymedi','18:00')),kstInstant(date,'07:30'));
 s.at('09:30');const restored=s.launch(()=>({status:'login',done:true,coverage:false,events:[lecture('keymedi','13:00')]}));
 restored.automation.tick();await flush();
 assert.deepEqual(restored.report.read,['keymedi']);
 const saved=restored.store.view(date).results.keymedi;
 assert.equal(saved.stale,true);assert.deepEqual(saved.events.map(row=>row.time),['13:00','18:00']);assert.equal(saved.status,'login');
});

test('an older receipt with daily work finished but no catalog start retries only the list once',async t=>{
 const s=setup(t),original=s.launch();
 original.automation.setFeature('morning',true);
 const at=kstInstant(date,'08:11');
 original.automation.store.record(date,'morning',{status:'running',reason:'scheduled',dailyChecked:true,catalogRequestedAt:at},at);
 s.at('10:00');const resumed=s.launch();
 resumed.automation.tick();await flush();
 assert.deepEqual(resumed.report.read,ids);
 assert.equal(resumed.report.daily,0);assert.deepEqual(resumed.report.prepared,[]);assert.equal(resumed.report.logins,0);
 const record=resumed.automation.store.day(date).morning;
 assert.equal(record.status,'complete');assert.equal(record.catalogChecked,true);
 assert.ok(record.catalogStartedAt&&record.catalogResumeAt);
});
