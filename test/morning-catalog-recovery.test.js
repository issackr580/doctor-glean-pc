import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {AutomationController} from '../src/automation-controller.js';
import {CatalogQueue} from '../src/catalog-queue.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {CatalogStore} from '../src/catalog-store.js';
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
 const access={root,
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
    start:async(day,targets,options)=>{
     await collector.start(day,targets,options);
     automation.catalogFinished(day,targets,collector.snapshot(),{siteResultsApplied:true});
    }});
   automation=new AutomationController({now,ledger,file:files,createPage(){throw Error('unexpected daily page');},
    isManualOpen:()=>false,catalog:day=>store.view(day).results,catalogBusy:()=>collector.snapshot().running,
    queueCatalog:(day,options)=>queue.request(day,sites,{automatic:true,...options}),
    onChange:()=>{if(!automation?.busy)queueMicrotask(()=>queue.pump());}});
   clearInterval(automation.timer);
   automation.daily.run=async()=>{report.daily++;return {reason:'finished'};};
   const monitor=new EventEmitter();
   bindPowerEvents(monitor,{collector,automation,onSuspend:()=>queue.clear({keepRunning:true}),onResume:()=>queue.pump()});
   app={store,automation,queue,collector,report,monitor,close:()=>{queue.close();automation.close();collector.cancel('application_exit');}};
   return app;
  },
 };
 return access;
}

function legacy(s,status){
 const app=s.launch(),at=kstInstant(date,'08:11');
 app.automation.store.setFeature('dailyClaim',true);
 app.automation.store.setFeature('entry',true);
 app.automation.store.setEntrySites(ids);
 app.automation.store.record(date,'keymedi:attendance',{status:'complete',reason:'today_status',attempted:true},at);
 app.store.record('doctorville',date,done({...lecture('doctorville','13:00'),registrationStatus:'registered'}),at);
 app.automation.catalogSiteFinished(app.store.view(date).results.doctorville);
 const file=join(s.root,'workflows.json'),old=JSON.parse(readFileSync(file));
 old.features.morning=true;old.features.lounge=true;
 if(status)old.days[date].morning={status,reason:status==='complete'?'finished':'scheduled',checkedAt:at,dailyChecked:true,catalogRequestedAt:at};
 writeFileSync(file,JSON.stringify(old));
 writeFileSync(join(s.root,'morning-schedule-v1.json'),JSON.stringify({version:1,seed:'b'.repeat(64),date,at}));
 return old;
}
test('legacy active, incomplete and finished morning handoffs cannot start work after update or reboot',async t=>{
 for(const status of [undefined,'scheduled','running','unknown','complete']){
  const s=setup(t),old=legacy(s,status);
  for(const time of ['08:09','08:11','08:12','08:25','08:41','09:30']){
   s.at(time);const app=s.launch();app.automation.tick();await flush();
   assert.deepEqual(app.report,{opened:[],read:[],prepared:[],daily:0});
   assert.deepEqual(app.queue.snapshot(),[]);
   assert.equal('nextMorning' in app.automation.snapshot(),false);
   assert.equal('morning' in app.automation.store.features(),false);
   assert.throws(()=>app.automation.setFeature('morning',true),/invalid_setting/);
   const migrated=JSON.parse(readFileSync(join(s.root,'workflows.json')));
   assert.deepEqual(migrated.features,{...old.features,morning:false,lounge:false});
   assert.deepEqual(migrated.entries,old.entries);
   assert.deepEqual(migrated.days[date].daily,old.days[date].daily);
   if(status)assert.equal(migrated.days[date].morning.status,status==='complete'?'complete':'cancelled');
  }
 }
});
test('resume and connection recovery do not replay a legacy batch, direct quick still runs once',async t=>{
 const s=setup(t);legacy(s,'running');const app=s.launch();
 s.goOffline();app.monitor.emit('suspend');s.at('08:12');app.monitor.emit('resume');
 s.goOnline();s.at('08:15');app.monitor.emit('resume');app.automation.tick();await flush();
 assert.deepEqual(app.report,{opened:[],read:[],prepared:[],daily:0});
 assert.equal(app.automation.quick().ok,true);await flush();
 assert.deepEqual(app.report.read,ids);assert.equal(app.report.daily,1);
 assert.deepEqual(app.queue.snapshot(),[]);
});

test('an obsolete catalog callback cannot start discovery. Current refresh discovers once per confirmed day',async t=>{
 const s=setup(t),app=s.launch(),controller=app.automation;
 controller.store.setFeature('quizAuto',true);
 const finished=(options)=>controller.catalogFinished(date,['doctorville'],{reason:'finished'},options);
 finished(kstInstant(date,'08:10'));finished({morningRecovery:true});await flush();
 assert.equal(app.report.daily,0);
 finished();await flush();assert.equal(app.report.daily,1);
 controller.store.record(date,'quizAuto',{status:'pending',reason:'api_read_only_ready',answers:[1],submitted:false},kstInstant(date,'08:09'));
 finished();await flush();assert.equal(app.report.daily,1);
 assert.deepEqual(controller.ledger.snapshot().jobs,{});
});

test('an abandoned native quick read is recovered once and tracked separately from daily work',async t=>{
 for(const finishes of [true,false]){
  const sites=['doctorville','docple'],s=setup(t,{sites});s.at('08:12');let nativeCalls=0;
  const app=s.launch(()=>done(),async profile=>{
   if(profile.id!=='docple')return null;
   nativeCalls++;
   return nativeCalls===1||!finishes?{abandoned:true}:done();
  });
  app.automation.store.setFeature('dailyClaim',true);
  app.automation.quick();await flush();
  assert.equal(nativeCalls,2);assert.deepEqual(app.report.opened,['doctorville']);assert.equal(app.report.daily,1);
  const restarted=s.launch();restarted.automation.tick();await flush();
  assert.deepEqual(restarted.report.opened,[]);assert.equal(restarted.report.daily,0);
 }
});

test('a previously confirmed empty site is not reopened on recovery and a retained lecture is still stale after restart',async t=>{
 const s=setup(t),first=s.launch(site=>site==='doctorville'?done():new Promise(()=>{}));
 first.automation.quick();await flush();
 first.store.record('keymedi',date,done(lecture('keymedi','13:00'),lecture('keymedi','18:00')),kstInstant(date,'07:30'));
 s.at('09:30');const restored=s.launch(()=>({status:'login',done:true,coverage:false,events:[lecture('keymedi','13:00')]}));
 restored.automation.tick();await flush();
 assert.deepEqual(restored.report.read,[]);
 restored.queue.request(date,['keymedi']);await flush();assert.deepEqual(restored.report.read,['keymedi']);
 const saved=restored.store.view(date).results.keymedi;
 assert.equal(saved.stale,true);assert.deepEqual(saved.events.map(row=>row.time),['13:00','18:00']);assert.equal(saved.status,'login');
});

test('a saved site result creates reservations before a later unread site is cancelled',async t=>{
 const s=setup(t);
 const app=s.launch(site=>site==='doctorville'?done({...lecture(site,'18:00'),registrationStatus:'registered'}):new Promise(()=>{}));
 app.automation.store.setFeature('entry',true);app.automation.store.setEntrySites(['doctorville']);
 app.automation.quick();await flush();
 assert.deepEqual(app.report.read,ids);
 const booked=()=>app.automation.store.entries(date).map(row=>[row.site,row.time,row.status]);
 assert.deepEqual(booked(),[['doctorville','18:00','reserved']]);
 app.collector.cancel();
 assert.deepEqual(booked(),[['doctorville','18:00','reserved']]);
 assert.equal(Object.keys(app.automation.ledger.snapshot().jobs).length,0);
});

test('the direct quick batch reserves eligible 13:00 lectures despite cookie refreshes while waiting',async t=>{
 const day='2026-11-30',withLectures=['doctorville','keymedi','hmp'];
 const sites=[...withLectures,'intermd','medigate'];
 const s=setup(t,{day,sites});
 const app=s.launch(site=>withLectures.includes(site)?done({
  ...lecture(site,'13:00'),date:day,registrationStatus:'registered',
 }):done());
 app.automation.store.setFeature('entry',true);
 app.automation.store.setEntrySites([...withLectures,'medigate']);
 s.holdCatalog(true);app.automation.quick();await flush();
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
