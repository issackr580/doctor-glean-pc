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

function setup(t,{sites=ids,day=date}={}){
 const root=mkdtempSync(join(tmpdir(),'pc-am-catalog-'));
 const ledger=new LocalState(join(root,'state.json'));ledger.setPaused(false);
 let time=kstInstant(day,'08:09'),online=true,app,catalogHeld=false;
 const cookieEpochs=new Map();
 t.after(()=>{app?.close();rmSync(root,{recursive:true,force:true});});
 const access={
  at:value=>{time=kstInstant(day,value);},goOffline:()=>{online=false;},goOnline:()=>{online=true;},
  holdCatalog:value=>{catalogHeld=value;},
  refreshCookies:site=>cookieEpochs.set(site,(cookieEpochs.get(site)??0)+1),
  launch(read=site=>done(lecture(site,'13:00')),nativeRead){
   app?.close();
   const now=()=>time,files=join(root,'workflows.json');
   const store=new CatalogStore(join(root,'catalog.json'));
   const report={opened:[],read:[],prepared:[],daily:0};
   const collector=new CatalogRunner({now,online:()=>online,store,nativeRead,
    prepareCollection:site=>report.prepared.push(site),recoverLogin:()=>({status:'not_saved'}),
    onStoredResult:result=>automation.catalogSiteFinished(result),
    createPage:async profile=>({
     open(){report.opened.push(profile.id);},
     read(){report.read.push(profile.id);return read(profile.id);},close(){},
    }),sleep:async()=>{}});
   let automation;
   const queue=new CatalogQueue({now,validDate:selectedDay=>selectedDay===day,busy:()=>catalogHeld||automation.busy||collector.sleeping||collector.snapshot().running,
    context:site=>cookieEpochs.get(site)??0,accountContext:()=>0,
    start:async(day,targets,at,options)=>{
     const run=collector.start(day,targets,options),morningRecovery=options.morningRecoverySites.length>0;
     automation.catalogStarted(day,at,{morningRecovery});await run;
     automation.catalogFinished(day,targets,collector.snapshot(),at,{morningRecovery,siteResultsApplied:true});
    }});
   automation=new AutomationController({now,ledger,file:files,createPage(){throw Error('unexpected daily page');},
    isManualOpen:()=>false,catalog:day=>store.view(day).results,catalogBusy:()=>collector.snapshot().running,
    queueCatalog:(day,at,{morningRecovery=false,ids:targets=sites}={})=>queue.request(day,targets,{automatic:true,morningAt:at,morningRecovery}),
    morningCatalogQueued:(day,at)=>queue.hasMorning(day,at),networkOnline:()=>online,
    morningRecoverySites:(day,row)=>unfinishedMorningCatalog(day,sites,store.view(day).results,row.catalogRequestedAt),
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
 assert.deepEqual(restarted.report.prepared,[]);assert.equal(restarted.report.daily,0);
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

test('an abandoned native morning read is recovered once and tracked separately from daily work',async t=>{
 for(const finishes of [true,false]){
  const sites=['doctorville','docple'],s=setup(t,{sites});s.at('08:12');let nativeCalls=0;
  const app=s.launch(()=>done(),async profile=>{
   if(profile.id!=='docple')return null;
   nativeCalls++;
   return nativeCalls===1||!finishes?{abandoned:true}:done();
  });
  app.automation.setFeature('morning',true);await flush();
  assert.equal(nativeCalls,2);assert.deepEqual(app.report.opened,['doctorville']);assert.equal(app.report.daily,1);
  const morning=app.automation.store.day(date).morning;
  assert.equal(morning.status,finishes?'complete':'unknown');assert.equal(morning.catalogChecked,finishes);
  assert.equal(morning.dailyChecked,true);assert.ok(morning.catalogResumeAt);
  const restarted=s.launch();restarted.automation.tick();await flush();
  assert.deepEqual(restarted.report.opened,[]);assert.equal(restarted.report.daily,0);
 }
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
 assert.equal(resumed.report.daily,0);assert.deepEqual(resumed.report.prepared,[]);
 const record=resumed.automation.store.day(date).morning;
 assert.equal(record.status,'complete');assert.equal(record.catalogChecked,true);
 assert.ok(record.catalogStartedAt&&record.catalogResumeAt);
});

test('preview.52 recovers a legacy morning receipt marked complete after only two of five sites and reserves new reads',async t=>{
 const day='2026-11-30',missing=['doctorville','keymedi','hmp'],observed=['intermd','medigate'];
 const s=setup(t,{sites:[...missing,...observed],day}),original=s.launch();
 original.automation.store.setFeature('morning',true);
 original.automation.store.setFeature('entry',true);
 original.automation.store.setEntrySites([...missing,'medigate']);
 const stamp=kstInstant(day,'08:11');
 original.automation.store.record(day,'morning',{status:'complete',reason:'finished',dailyChecked:true,catalogChecked:true,
  catalogRequestedAt:stamp,catalogStartedAt:stamp+30_000,catalogFinishedAt:stamp+43_000},stamp+43_000);
 const fresh=(site,time)=>({...lecture(site,time),date:day,registrationStatus:'registered'});
 for(const site of missing)original.store.record(site,day,done(fresh(site,'13:00')),kstInstant('2026-11-29','14:25'));
 for(const site of observed)original.store.record(site,day,done(),stamp+43_000);
 s.at('14:19');const reopened=s.launch(site=>done(fresh(site,'18:00')));
 reopened.automation.tick();await flush();
 assert.deepEqual(reopened.report.read,missing);
 assert.equal(reopened.report.daily,0);
 assert.deepEqual(reopened.automation.store.entries(day).map(row=>[row.site,row.time,row.status]),
  missing.map(site=>[site,'18:00','reserved']));
 assert.equal(Object.keys(reopened.automation.ledger.snapshot().jobs).length,0);
});

test('a saved site result creates reservations before a later unread site is cancelled',async t=>{
 const s=setup(t);
 const app=s.launch(site=>site==='doctorville'?done({...lecture(site,'18:00'),registrationStatus:'registered'}):new Promise(()=>{}));
 app.automation.store.setFeature('entry',true);app.automation.store.setEntrySites(['doctorville']);
 app.automation.setFeature('morning',true);s.at('08:12');app.automation.tick();await flush();
 assert.deepEqual(app.report.read,ids);
 const booked=()=>app.automation.store.entries(date).map(row=>[row.site,row.time,row.status]);
 assert.deepEqual(booked(),[['doctorville','18:00','reserved']]);
 app.collector.cancel();
 assert.deepEqual(booked(),[['doctorville','18:00','reserved']]);
 assert.equal(Object.keys(app.automation.ledger.snapshot().jobs).length,0);
});

test('the scheduled morning batch reserves eligible 13:00 lectures despite cookie refreshes while waiting',async t=>{
 const day='2026-11-30',withLectures=['doctorville','keymedi','hmp'];
 const sites=[...withLectures,'intermd','medigate'];
 const s=setup(t,{day,sites});
 const app=s.launch(site=>withLectures.includes(site)?done({
  ...lecture(site,'13:00'),date:day,registrationStatus:'registered',
 }):done());
 app.automation.store.setFeature('entry',true);
 app.automation.store.setEntrySites([...withLectures,'medigate']);
 app.automation.setFeature('morning',true);
 s.holdCatalog(true);s.at('08:12');app.automation.tick();await flush();
 assert.deepEqual(app.queue.snapshot().map(item=>item.site),sites);
 for(const site of withLectures)s.refreshCookies(site);
 s.holdCatalog(false);app.queue.pump();await flush();
 assert.deepEqual(app.report.read,sites);
 assert.deepEqual(app.automation.store.entries(day).map(row=>[row.site,row.time,row.status]),
  withLectures.map(site=>[site,'13:00','reserved']));
 s.at('13:01');
 assert.ok(app.automation.entry.due());
 assert.equal(Object.keys(app.automation.ledger.snapshot().jobs).length,0);
});
