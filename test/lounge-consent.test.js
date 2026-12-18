import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AutomationController} from '../src/automation-controller.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {LocalState} from '../src/local-state.js';
import {kstInstant} from '../src/schedule.js';

const date='2026-12-18',due=kstInstant(date,'00:00:04');
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'pc-midnight-')),file=join(dir,'workflows-v1.json'),opt=join(dir,'lounge-settings-v1.json');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let time=due-5000;
 const now=()=>time,store=()=>new WorkflowStore(file,{now});
 return {dir,file,opt,store,at:t=>{time=t;},app(){
  const ledger=new LocalState(join(dir,'state-v1.json'));
  const a=new AutomationController({file,ledger,now,catalog:()=>({}),catalogBusy:()=>false,yieldCatalog:()=>{}});
  clearInterval(a.timer);return a;
 }};
}
for(const old of [true,false])test('upgrade ignores old lounge='+old+' and keeps receipts, selections and separate profile data',t=>{
 const s=setup(t),before=s.store(),yesterday='2026-12-17';
 before.setFeature('brand',true);
 before.setEntrySites(['keymedi','doctorville']);
 before.record(yesterday,'lounge',{status:'unknown',reason:'provider_result_unconfirmed',attemptMask:5,sentMask:1,successMask:0},due-10000);
 const prev=JSON.parse(readFileSync(s.file));
 prev.features.lounge=old;
 writeFileSync(s.file,JSON.stringify(prev));rmSync(s.opt);
 const paths=['credentials-v1.json','pc-terms-v1.json','browser/Cookies'];
 mkdirSync(join(s.dir,'browser'));
 for(const p of paths)writeFileSync(join(s.dir,p),'synthetic untouched');
 const migrated=s.store();
 assert.deepEqual(migrated.loungeSettings.snapshot(),{enabled:false,consented:false,noticePending:true,storageUnavailable:false});
 assert.deepEqual(JSON.parse(readFileSync(s.file)),{...prev,features:{...prev.features,lounge:false}});
 assert.deepEqual(migrated.day(yesterday),before.day(yesterday));
 assert.throws(()=>migrated.setFeature('lounge',true));
 assert.equal(s.store().loungeSettings.snapshot().noticePending,true);
 migrated.loungeSettings.dismissNotice();
 assert.equal(s.store().loungeSettings.snapshot().noticePending,false);
 assert.equal(s.store().features().lounge,false);
 for(const p of paths)assert.equal(readFileSync(join(s.dir,p),'utf8'),'synthetic untouched');
});
test('fresh, reboot, stale timer, sleep, saved opt-in, global pause and revoke gate the actual scheduler',async t=>{
 const s=setup(t);
 assert.equal(existsSync(s.opt),false);
 let a=s.app(),runs=0;
 assert.equal(a.snapshot().loungeSettings.noticePending,false);
 assert.equal(a.snapshot().features.lounge,false);
 a.ledger.setPaused(false);
 a.lounge.run=()=>{runs++;};
 s.at(due);a.tick();a.suspended();a.resumed();a.loungeAt=due;a.tick();
 assert.equal(runs,0);assert.equal(a.diagnostics().nextLounge,0);
 s.at(due-1000);a.enableLounge();assert.equal(a.snapshot().nextLounge,due);
 a.close();
 a=s.app();assert.equal(a.diagnostics().loungeSettings.consented,true);
 assert.equal(a.diagnostics().nextLounge,due);
 a.ledger.setPaused(true);assert.equal(a.diagnostics().loungeSettings.scheduled,false);
 a.ledger.setPaused(false);a.suspended();assert.equal(a.snapshot().nextLounge,0);
 a.resumed();assert.equal(a.snapshot().nextLounge,due);
 a.lounge.run=(day,at)=>{assert.equal(day,date);assert.equal(at,due);runs++;};
 s.at(due);a.tick();a.tick();await new Promise(r=>setImmediate(r));
 assert.equal(runs,1);
 a.setFeature('lounge',false);a.loungeAt=due;a.tick();assert.equal(runs,1);
 assert.equal(a.diagnostics().nextLounge,0);a.close();
 a=s.app();assert.equal(a.snapshot().loungeSettings.consented,false);
 a.loungeAt=due;assert.equal(await a.lounge.run(date,due),false);a.close();
});
test('invalid consent and failed atomic save cannot authorize a worker or reset other settings',t=>{
 const s=setup(t),first=s.store();
 first.setFeature('brand',true);
 writeFileSync(s.opt,JSON.stringify({enabled:true,consented:true,revision:0,noticePending:false}));
 const bad=s.store();
 assert.equal(bad.loungeSettings.snapshot().storageUnavailable,true);
 assert.equal(bad.features().lounge,false);assert.equal(bad.features().brand,true);
 rmSync(s.opt);mkdirSync(s.opt);
 assert.throws(()=>first.saveLoungeConsent(true));assert.equal(first.features().lounge,false);
});
test('bounded report distinguishes intent, dispatch, explicit payout and duplicate exclusion across restarts',t=>{
 const s=setup(t);s.at(due);
 const store=s.store();
 store.record(date,'lounge',{status:'blocked',reason:'forbidden',startedAt:due,missionTotal:6,missionMask:95,
  eligibleMask:7,duplicateMask:4,attemptMask:3,sentMask:1,successMask:1,unexpected:'synthetic private field'},due+100);
 const old=JSON.parse(readFileSync(s.file)).days[date].lounge;
 assert.ok(!('eligibleMask' in old));assert.equal(old.reason,'provider_result_unconfirmed');
 const a=s.app(),report=a.diagnostics(),r=report.lounge;
 assert.equal(r.started,true);assert.equal(r.total,6);assert.equal(r.eligibleCount,3);
 assert.equal(r.missions.length,6);assert.equal(r.missions[5].slot,6);
 assert.equal(r.missions[0].clicked&&r.missions[0].confirmed,true);
 assert.equal(r.missions[1].attempted&&!r.missions[1].clicked&&r.missions[1].unconfirmed,true);
 assert.equal(r.missions[2].duplicateExcluded,true);assert.equal(r.reason,'forbidden');
 assert.equal(r.result,'blocked');assert.ok(!JSON.stringify(report).includes('synthetic private field'));a.close();
});
