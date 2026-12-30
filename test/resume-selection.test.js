import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,readFileSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalState} from '../src/local-state.js';
import {ResumeSelection,resumeChoices} from '../src/resume-selection.js';
import {EntryRunner} from '../src/entry-runner.js';
import {AutomationController} from '../src/automation-controller.js';
import {CredentialManager} from '../src/credential-manager.js';
import {kstInstant} from '../src/schedule.js';

const yes=()=>true;
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'pc-resume-'));
 t.after(()=>rmSync(dir,{force:true,recursive:true}));
 const file=join(dir,'selection.json'),state=join(dir,'ledger.json');
 const ledger=new LocalState(state);
 const config={
  store:{entrySites:()=>['hmp','doctorville','keymedi','dtalks'],features:()=>({entry:true,brand:true,lounge:true,dailyClaim:true,quizAuto:true})},
  options:{snapshot:()=>({dailyKeys:['doctorville:quiz','keymedi:attendance','keymedi:brand1','hmp:capsule']})},
  survey:{settings:()=>({mode:'off',reminder:true})},
 };
 const choices=()=>resumeChoices(config,{selected:()=>['doctorville','hmp']},{enabled:id=>id==='keymedi'});
 const restart=()=>new ResumeSelection(file,new LocalState(state),choices);
 const scope=new ResumeSelection(file,ledger,choices);
 return {dir,file,state,ledger,scope,choices,restart,config};
}

for(const action of ['remove','disable'])test('failed credential '+action+' retires login grants through restart and keeps independent catalog permission',async t=>{
 const {config,dir,file,state}=fixture(t),site='hmp';
 let pages=0,reads=0,dispatches=0;
 const ready=Promise.withResolvers(),release=Promise.withResolvers();
 const open=()=>{
  const ledger=new LocalState(state);
  const manager=new CredentialManager({directory:dir,applicationId:'synthetic',
   protect:{available:()=>true,encrypt:()=>Buffer.from('opaque test marker'),decrypt:()=>{reads++;throw Error();}},
   isManualOpen:()=>false,automaticAllowed:id=>scope.allows(id+':login'),onSettingsChange:()=>scope.reconcile(),
   createPage:async()=>{pages++;return {
    version:1,async load(url){this.url=url;},ready(){ready.resolve();return release.promise;},
    async call(){dispatches++;return {status:'blocked'};},close(){this.closed=true;},
   };}});
  const scope=new ResumeSelection(file,ledger,()=>resumeChoices(config,{selected:()=>[site]},manager.vault));
  return {manager,scope};
 };
 const {manager,scope}=open();
 manager.vault.save(site,{id:'SYNTHETIC',password:'SYNTHETIC'},true);
 assert.ok((await scope.resume(['hmp:login','hmp:catalog'],0,yes,yes)).ok);
 const work=manager.recover(site,{automatic:true});
 await ready.promise;
 manager.vault.commit=()=>{throw Error('disk_full');};
 const reply=action==='remove'?manager.remove(site):manager.setAutomatic(site,false);
 release.resolve();
 assert.equal((await work).status,'cancelled');
 assert.deepEqual([pages,reads,dispatches],[1,0,0]);
 assert.deepEqual(scope.snapshot().active,['hmp:catalog']);
 assert.equal(reply.status,'storage_error');
 assert.equal(manager.snapshot().settingErrors[0].action,action);
 const next=open();
 assert.ok(next.manager.vault.enabled(site));
 assert.deepEqual(next.scope.snapshot().active,['hmp:catalog']);
 assert.equal((await next.manager.recover(site,{automatic:true})).status,'disabled');
 assert.deepEqual([pages,reads,dispatches],[1,0,0]);
 assert.deepEqual(next.manager.attempts.snapshot().sites,[]);
});

test('an HMP entry selection grants only that job, persists on restart and expires on stop',async t=>{
 const {scope,ledger,restart}=fixture(t);
 const {epoch,choices}=scope.snapshot();
 assert.equal(choices.some(r=>r.key==='dtalks:entry'),false);
 assert.equal(choices.some(r=>r.key==='keymedi:brand2'),false);
 assert.ok((await scope.resume(['hmp:entry'],epoch,yes,()=>assert.fail('unnecessary warning'))).ok);
 assert.deepEqual(restart().snapshot().active,['hmp:entry']);
 assert.ok(scope.allows('hmp:entry'));
 for(const key of ['hmp:capsule','hmp:catalog','doctorville:survey','keymedi:lounge','keymedi:login'])assert.equal(scope.allows(key),false);
 ledger.setPaused(true);
 assert.equal(scope.allows('hmp:entry'),false);
 assert.deepEqual(restart().snapshot().active,[]);
 assert.equal((await scope.resume(['hmp:entry'],epoch,yes,yes)).ok,false);
});

test('turning off one feature leaves the other explicit choices intact on restart',async t=>{
 const {scope,state,file,choices,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry','keymedi:entry'],0,yes,yes)).ok);
 const next=new ResumeSelection(file,new LocalState(state),()=>choices().filter(r=>r.site!=='keymedi'));
 assert.deepEqual(next.snapshot().active,['hmp:entry']);
 assert.equal(next.allows('keymedi:entry'),false);
 // Restoring a setting and restarting again must not resurrect its old grant.
 const restored=restart(),date='2026-12-28',now=kstInstant(date,'13:10');
 const job={site:'keymedi',key:'k',date,status:'reserved',start:now,time:'13:10',due:now,deadline:now+5000,entryAttempted:false,slot:0};
 const store={entries:()=>[job],entrySites:()=>['hmp','keymedi']};
 const entry=new EntryRunner({ledger:restored.ledger,store,entryAllowed:site=>restored.allows(site+':entry')});
 assert.equal(entry.due(now),null);
 assert.deepEqual(restored.snapshot().active,['hmp:entry']);
 assert.equal(JSON.parse(readFileSync(file,'utf8')).warned,false);
});

test('quick run cannot visit a disabled daily task even with an older selection',async t=>{
 const {scope,ledger,file}=fixture(t);
 assert.ok((await scope.resume(['hmp:capsule'],0,yes,yes)).ok);
 let opened=0;
 const controller=new AutomationController({file:file+'.workflows',ledger,permitted:key=>scope.allows(key),
  catalog:()=>({}),catalogBusy:()=>false,queueCatalog:()=>false,createPage:()=>{opened++;throw Error('unexpected page');}});
 t.after(()=>controller.close());
 controller.setFeature('dailyClaim',true);
 controller.setFeature('dailyClaim',false);
 assert.deepEqual(controller.quick(),{ok:false,reason:'no_selection'});
 assert.equal(opened,0);
 assert.deepEqual(ledger.snapshot().jobs,{});
 controller.catalogBusy=()=>true;
 assert.equal(controller.requestDaily({keys:['hmp:capsule'],readOnly:true}).ok,true);
 assert.deepEqual(controller.snapshot().queuedDaily,['hmp:capsule']);
});

test('narrowing the active selection does not grant it back on re-enable or restart',async t=>{
 const {scope,ledger,restart,config}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry','keymedi:entry'],0,yes,yes)).ok);
 const epoch=ledger.activeEpoch;
 config.store.entrySites=()=>['hmp'];scope.reconcile();
 config.store.entrySites=()=>['hmp','keymedi'];scope.reconcile();
 assert.equal(ledger.activeEpoch,epoch);
 assert.deepEqual(scope.snapshot().active,['hmp:entry']);
 assert.deepEqual(restart().snapshot().active,['hmp:entry']);
 config.store.entrySites=()=>['keymedi'];scope.reconcile();
 assert.ok(ledger.snapshot().paused);
 assert.deepEqual(restart().snapshot().active,[]);
});

test('a failed scope reduction invalidates old grants even if the original file returns',async t=>{
 const {scope,ledger,file,config,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry','keymedi:entry'],0,yes,yes)).ok);
 renameSync(file,file+'.old');mkdirSync(file);
 config.store.entrySites=()=>['hmp'];
 assert.equal(scope.reconcile().reason,'selection_storage_error');
 assert.ok(ledger.snapshot().paused);
 assert.equal(scope.allows('keymedi:entry'),false);
 rmSync(file,{recursive:true});renameSync(file+'.old',file);
 config.store.entrySites=()=>['hmp','keymedi'];
 assert.deepEqual(restart().snapshot().active,[]);
});

test('unconfigured, duplicate, empty and stale requests cannot unpause',async t=>{
 const {scope,ledger}=fixture(t);
 for(const keys of [undefined,[],['hmp:entry','hmp:entry'],['dtalks:entry'],['keymedi:brand2'],['*'],[null]]){
  assert.equal((await scope.resume(keys,0,yes,yes)).ok,false);
 }
 assert.equal((await scope.resume(['hmp:entry'],0,()=>false,yes)).ok,false);
 assert.ok(ledger.snapshot().paused);
});

test('declining a warning cancels the selection, and approval enables just the named tasks',async t=>{
 const {scope,ledger,restart}=fixture(t);
 const keys=['doctorville:quiz','keymedi:entry','hmp:entry'];
 let detail;
 assert.equal((await scope.resume(keys,0,yes,warning=>{detail=warning;return false;})).reason,'cancelled');
 assert.match(detail,/닥터빌/);assert.match(detail,/키메디/);assert.match(detail,/포인트 회수/);
 assert.ok(ledger.snapshot().paused);
 assert.ok((await scope.resume(keys,0,yes,yes)).ok);
 const restored=restart();
 for(const key of keys)assert.ok(restored.allows(key));
 for(const key of ['doctorville:survey','doctorville:entry','keymedi:attendance','keymedi:lounge','keymedi:login'])assert.equal(restored.allows(key),false);
});

test('a pending warning cannot overrule full stop, a concurrent request, or settings changes',async t=>{
 const {scope,ledger,choices}=fixture(t);
 let approve;
 const pending=scope.resume(['keymedi:entry'],0,yes,()=>new Promise(resolve=>{approve=resolve;}));
 assert.equal((await scope.resume(['hmp:entry'],0,yes,yes)).ok,false);
 ledger.setPaused(true);approve(true);
 assert.equal((await pending).ok,false);
 const second=new ResumeSelection(scope.file,ledger,choices);
 let live=true;
 assert.equal((await second.resume(['keymedi:entry'],1,()=>live,()=>{live=false;return true;})).ok,false);
 const mutable=new ResumeSelection(scope.file,ledger,()=>live?choices():[]);
 live=true;
 assert.equal((await mutable.resume(['keymedi:entry'],1,yes,()=>{live=false;return true;})).ok,false);
 assert.ok(ledger.snapshot().paused);
});

test('legacy or damaged decisions pause safely and neither write failure activates a task',async t=>{
 const {scope,ledger,file,choices}=fixture(t);
 ledger.setPaused(false);
 new ResumeSelection(file,ledger,choices);
 assert.ok(ledger.snapshot().paused);
 ledger.setPaused(false);writeFileSync(file,'{');
 new ResumeSelection(file,ledger,choices);
 assert.ok(ledger.snapshot().paused);
 rmSync(file);mkdirSync(file);
 await assert.rejects(scope.resume(['hmp:entry'],ledger.snapshot().epoch,yes,yes));
 assert.ok(ledger.snapshot().paused);
 rmSync(file,{recursive:true});
 const broken=new LocalState(file+'.new',{commit:()=>{throw Error('write failed');}});
 const second=new ResumeSelection(file,broken,choices);
 await assert.rejects(second.resume(['hmp:entry'],0,yes,yes));
 assert.ok(broken.snapshot().paused);
 assert.equal(second.allows('hmp:entry'),false);
});

test('an earlier unselected entry does not consume a slot or suppress HMP preparation',async t=>{
 const {ledger,scope}=fixture(t);
 const date='2026-12-28',now=kstInstant(date,'13:10');
 const job={date,status:'reserved',start:now,time:'13:10',due:now,entryAttempted:false,slot:0};
 const jobs=[{...job,site:'doctorville',key:'d',deadline:now+5000},
  {...job,site:'hmp',key:'h',deadline:now+90000,hmpRepeatSchema:2,hmpTiming:'start_0_25_35',prepAt:now-600000}];
 const store={entries:()=>jobs,entrySites:()=>['doctorville','hmp']};
 const entry=new EntryRunner({ledger,store,entryAllowed:site=>scope.allows(site+':entry')});
 assert.equal(entry.prepareDue(now-1000),null);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 assert.equal(entry.due(now)?.site,'hmp');
 assert.equal(entry.prepareDue(now-1000)?.site,'hmp');
 assert.equal(await entry.run(jobs[0]),false);
 assert.equal(jobs[0].status,'reserved');
 assert.deepEqual(ledger.snapshot().jobs,{});
});

test('a single failed full-stop ledger write must not restore HMP entry on restart',async t=>{
 const {state,file,scope,choices,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 let failures=0;
 const broken=new LocalState(state,{commit:(path,next)=>{
  if(next.paused)failures++;
  throw Error('write failed');
 }});
 const active=new ResumeSelection(file,broken,choices);
 assert.equal(active.allows('hmp:entry'),true);
 assert.throws(()=>broken.setPaused(true),/state_unavailable/);
 assert.equal(failures,1);
 assert.equal(broken.snapshot().paused,true);
 assert.equal(active.allows('hmp:entry'),false);
 const restored=restart();
 assert.equal(restored.ledger.snapshot().paused,true);
 assert.equal(restored.allows('hmp:entry'),false);
});

test('a failed selection reset cannot undo the saved stop or erase an attempt',async t=>{
 const {file,scope,ledger,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 const date='2026-12-28',now=kstInstant(date,'13:10');
 const job={site:'hmp',kind:'entry',date,target:'a'.repeat(64),slot:0,dueAt:now,deadline:now+90000};
 const ticket=ledger.reserve(job,now);
 assert.ok(ledger.beginDispatch(ticket,now));
 assert.ok(ledger.finish(ticket,'unknown',now));
 const before=ledger.snapshot().jobs;
 // Make replacement fail, then put the exact old selection back on disk.
 renameSync(file,file+'.old');mkdirSync(file);
 ledger.setPaused(true);
 rmSync(file,{recursive:true});renameSync(file+'.old',file);
 const restored=restart();
 assert.equal(restored.ledger.snapshot().paused,true);
 assert.equal(restored.allows('hmp:entry'),false);
 assert.deepEqual(restored.ledger.snapshot().jobs,before);
 assert.ok((await restored.resume(['hmp:entry'],restored.snapshot().epoch,yes,yes)).ok);
 assert.equal(restored.ledger.reserve(job,now),null);
});

test('two failed stop writes flag restart risk, stop this session and reject stale approval',async t=>{
 const {state,file,scope,choices}=fixture(t);
 assert.ok((await scope.resume(['keymedi:entry'],0,yes,yes)).ok);
 const broken=new LocalState(state,{commit:()=>{throw Error('write failed');}});
 const active=new ResumeSelection(file,broken,choices);
 assert.ok(active.allows('keymedi:entry'));
 const old=readFileSync(state,'utf8');
 renameSync(file,file+'.old');mkdirSync(file);
 const stop=()=>assert.throws(()=>broken.setPaused(true),/pause_not_saved/);
 stop();
 assert.ok(broken.snapshot().paused);
 assert.equal(active.allows('keymedi:entry'),false);
 assert.deepEqual(active.snapshot().active,[]);
 let approve;
 const pending=active.resume(['keymedi:entry'],active.snapshot().epoch,yes,()=>new Promise(r=>{approve=r;}));
 stop();approve(true);
 assert.equal((await pending).reason,'scope_changed');
 assert.equal(readFileSync(state,'utf8'),old);
 assert.equal(active.allows('keymedi:entry'),false);
});

test('a settings retry persists a previous in-memory stop as soon as either record is writable',async t=>{
 const {state,file,scope,ledger,restart}=fixture(t);
 assert.ok((await scope.resume(['keymedi:login'],0,yes,yes)).ok);
 for(const path of [state,file]){renameSync(path,path+'.old');mkdirSync(path);}
 assert.throws(()=>ledger.setPaused(true),/pause_not_saved/);
 assert.equal(scope.snapshot().pauseSaveError,'pause_not_saved');
 assert.deepEqual(scope.snapshot().active,[]);
 rmSync(file,{recursive:true});renameSync(file+'.old',file);
 assert.throws(()=>scope.reconcile(),/state_unavailable/);
 assert.equal(scope.snapshot().pauseSaveError,'state_unavailable');
 rmSync(state,{recursive:true});renameSync(state+'.old',state);
 assert.deepEqual(restart().snapshot().active,[]);
 ledger.setPaused(true);
 assert.equal(scope.snapshot().pauseSaveError,'');
 assert.equal(ledger.storageUnavailable,false);
 assert.deepEqual(restart().snapshot().active,[]);
});

test('a retried stop clears the previous selection even when the ledger remains unwritable',async t=>{
 const {state,file,scope,choices,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 const broken=new LocalState(state,{commit:()=>{throw Error('write failed');}});
 new ResumeSelection(file,broken,choices);
 renameSync(file,file+'.old');mkdirSync(file);
 assert.throws(()=>broken.setPaused(true),/pause_not_saved/);
 rmSync(file,{recursive:true});renameSync(file+'.old',file);
 assert.throws(()=>broken.setPaused(true),/state_unavailable/);
 assert.deepEqual(JSON.parse(readFileSync(file,'utf8')).keys,[]);
 assert.equal(restart().allows('hmp:entry'),false);
});

test('a restart after two locked stop files cannot restore old approvals or erase an attempt',async t=>{
 const {state,file,scope,ledger,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 const date='2026-12-28',now=kstInstant(date,'13:10');
 const job={site:'hmp',kind:'entry',date,target:'b'.repeat(64),slot:0,dueAt:now,deadline:now+90000};
 const ticket=ledger.reserve(job,now);
 assert.ok(ledger.beginDispatch(ticket,now));assert.ok(ledger.finish(ticket,'unknown',now));
 const attempts=ledger.snapshot().jobs;
 for(const path of [state,file]){renameSync(path,path+'.old');mkdirSync(path);}
 assert.throws(()=>ledger.setPaused(true),/pause_not_saved/);
 for(const path of [state,file]){rmSync(path,{recursive:true});renameSync(path+'.old',path);}
 const one=restart();
 assert.equal(one.ledger.snapshot().paused,true);
 assert.deepEqual(one.snapshot().active,[]);
 assert.equal(one.ledger.reserve({...job,slot:1},now),null);
 const two=restart();
 assert.equal(two.allows('hmp:entry'),false);
 assert.deepEqual(two.ledger.snapshot().jobs,attempts);
 assert.ok((await two.resume(['hmp:catalog'],two.snapshot().epoch,yes,yes)).ok);
 const fresh=restart();
 assert.deepEqual(fresh.snapshot().active,['hmp:catalog']);
 assert.equal(fresh.ledger.reserve(job,now),null);
});

test('unrecognized stop markers are never erased or treated as permission to resume',async t=>{
 const {file,scope,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 const marker=file+'.paused';
 writeFileSync(marker,'unexpected');
 const stopped=restart();
 assert.equal(stopped.ledger.snapshot().paused,true);
 assert.equal((await stopped.resume(['hmp:entry'],stopped.snapshot().epoch,yes,yes)).reason,'stop_marker_error');
 assert.deepEqual(restart().snapshot().active,[]);
 assert.equal(readFileSync(marker,'utf8'),'unexpected');
});

test('a stop marker survives another failed write at startup until the stop can be saved',async t=>{
 const {state,file,scope,choices,restart}=fixture(t);
 assert.ok((await scope.resume(['hmp:entry'],0,yes,yes)).ok);
 writeFileSync(file+'.paused','');
 renameSync(file,file+'.old');mkdirSync(file);
 const blocked=new LocalState(state,{commit:()=>{throw Error('locked');}});
 const restored=new ResumeSelection(file,blocked,choices);
 assert.ok(blocked.snapshot().paused);
 assert.equal(restored.snapshot().pauseSaveError,'pause_not_saved');
 assert.deepEqual(restored.snapshot().active,[]);
 rmSync(file,{recursive:true});renameSync(file+'.old',file);
 assert.deepEqual(restart().snapshot().active,[]);
});
