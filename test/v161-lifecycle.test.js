import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,renameSync,rmdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {IntermdFollowupSchedule} from '../src/morning-schedule.js';
import {kstInstant} from '../src/schedule.js';
import {UsageMeter,configureUsage,changeUsage,flushUsage,resourceUse,resourceCount} from '../src/resource-use.js';
import {observeResourceBytes} from '../src/hidden-resources.js';
import {CatalogStore} from '../src/catalog-store.js';
import {verifyHandoffInputs} from '../scripts/v161-inputs.mjs';
const temp=t=>{const root=mkdtempSync(join(tmpdir(),'dg161-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return join(root,'state');};
test('legacy due time is removed on restart without changing the InterMD follow-up seed',t=>{
 const file=temp(t),date='2026-11-18',s=new IntermdFollowupSchedule(file),due=s.quizDue(date);
 assert.ok(due>=kstInstant(date,'08:00:30')&&due<=kstInstant(date,'08:02:30'));
 const original=JSON.parse(readFileSync(file));
 writeFileSync(file,JSON.stringify({...original,date,at:kstInstant(date,'08:10')}));
 const restored=new IntermdFollowupSchedule(file);
 assert.equal(restored.next,undefined);assert.equal(restored.quizDue(date),due);
 assert.deepEqual(JSON.parse(readFileSync(file)),original);
});
test('usage requires opt in, expires across restart and only exports bounded counters',t=>{
 const file=temp(t);let now=10000;const m=new UsageMeter(file,()=>now);
 m.count('apiRequests',1);assert.equal(m.view().apiRequests,0);assert.equal(m.change('start'),true);
 m.count('apiRequests',1);m.count('SECRET_SYNTHETIC',10);m.count('domReads','SECRET_SYNTHETIC');m.save();
 now+=7*86400000;const restart=new UsageMeter(file,()=>now);restart.count('apiRequests',2);
 assert.equal(restart.view().enabled,false);assert.equal(restart.view().apiRequests,1);assert.ok(!JSON.stringify(restart.view()).includes('SECRET'));
 assert.equal(restart.change('delete'),true);assert.equal(new UsageMeter(file).view().apiRequests,0);
});
test('usage saved with a clock advancing 1ms per read restores the full seven-day window',t=>{
 const file=temp(t);let now=10000;const clock=()=>now++,meter=new UsageMeter(file,clock);
 assert.equal(meter.change('start'),true);meter.count('apiRequests',3);assert.equal(meter.save(),true);
 const restored=new UsageMeter(file,clock).view();
 assert.equal(restored.enabled,true);assert.equal(restored.apiRequests,3);
 assert.equal(restored.until-restored.start,7*86400000);
});
test('unreadable usage data survives stop and start until explicit deletion',t=>{
 const file=temp(t),original='{"invalid":true}';writeFileSync(file,original);
 const meter=new UsageMeter(file);
 assert.equal(meter.change('stop'),false);assert.equal(meter.change('start'),false);
 assert.equal(readFileSync(file,'utf8'),original);assert.equal(meter.view().storageError,'read');
 assert.equal(meter.change('delete'),true);assert.equal(new UsageMeter(file).view().storageError,'');
});
test('failed usage start requires a saved stop before another opt in',t=>{
 const file=temp(t),meter=new UsageMeter(file);mkdirSync(file);
 assert.equal(meter.change('start'),false);assert.equal(meter.view().enabled,false);
 assert.equal(meter.view().storageError,'start');rmdirSync(file);
 assert.equal(meter.change('start'),false);assert.equal(meter.change('stop'),true);
 assert.equal(meter.view().storageError,'');assert.equal(new UsageMeter(file).view().enabled,false);
 assert.equal(meter.change('start'),true);assert.equal(new UsageMeter(file).view().enabled,true);
});
for(const action of ['stop','delete'])test(`failed usage ${action} detaches observation and blocks restart until a successful retry`,t=>{
 const file=temp(t),contents=new EventEmitter(),debug=contents.debugger=new EventEmitter();
 debug.sendCommand=async()=>{};configureUsage(file);observeResourceBytes(contents);
 t.after(()=>{contents.emit('destroyed');configureUsage();});
 assert.equal(changeUsage('start'),true);assert.equal(debug.listenerCount('message'),1);
 debug.emit('message',{},'Network.dataReceived',{encodedDataLength:123});flushUsage();
 assert.equal(resourceUse().browserEncodedBytes,123);
 // Block replacement of the primary file while leaving adjacent files writable.
 renameSync(file,file+'.previous');mkdirSync(file);
 assert.equal(changeUsage(action),false);
 rmdirSync(file);renameSync(file+'.previous',file);
 assert.equal(debug.listenerCount('message'),0);assert.equal(resourceUse().enabled,false);
 assert.equal(resourceUse().storageError,action);assert.equal(changeUsage('start'),false);
 resourceCount('apiRequests');assert.equal(resourceUse().apiRequests,0);
 assert.equal(JSON.parse(readFileSync(file)).enabled,true);
 const restored=new UsageMeter(file);
 assert.equal(restored.view().enabled,false);assert.equal(restored.change('start'),false);
 assert.equal(changeUsage(action),true);assert.equal(resourceUse().storageError,'');
 const afterRetry=new UsageMeter(file).view();
 assert.equal(afterRetry.enabled,false);assert.equal(afterRetry.browserEncodedBytes,action==='stop'?123:0);
 assert.equal(changeUsage('start'),true);assert.equal(debug.listenerCount('message'),1);
 assert.equal(new UsageMeter(file).view().enabled,true);
});
test('last Dtalks failure evidence survives a successful read and restart',t=>{
 const file=temp(t),date='2026-11-18',store=new CatalogStore(file);
 store.record('dtalks',date,{status:'review',reason:'network_error',events:[],diagnostics:{failure:'offline'}},1);
 store.record('dtalks',date,{status:'ok',coverage:true,events:[]},2);
 const [result]=new CatalogStore(file).diagnostics(date);assert.equal(result.status,'ok');assert.equal(result.lastFailure.reason,'network_error');assert.equal(result.lastFailure.inspection.failure,'offline');
});
test('candidate gate rejects a missing or changed handoff fixture',()=>{
 assert.equal(verifyHandoffInputs(),4);
 assert.throws(()=>verifyHandoffInputs(()=>{throw Error('missing_fixture');}));
 assert.throws(()=>verifyHandoffInputs(()=>Buffer.from('earlier candidate')));
});
