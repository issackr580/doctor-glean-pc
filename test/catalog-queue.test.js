import test from 'node:test';import assert from 'node:assert/strict';import {CatalogQueue} from '../src/catalog-queue.js';
test('finishing another login cannot interrupt an active site query',async()=>{
 let busy=true;const calls=[];const q=new CatalogQueue({busy:()=>busy,start:async(day,ids)=>{calls.push(ids);},validDate:()=>true});
 q.request('2026-10-26',['doctorville']);q.request('2026-10-26',['whodadoc']);q.request('2026-10-26',['whodadoc']);
 assert.equal(calls.length,0);assert.equal(q.snapshot().length,2);busy=false;q.pump();await new Promise(r=>setImmediate(r));
 assert.deepEqual(calls,[['doctorville','whodadoc']]);assert.equal(q.snapshot().length,0);
});
test('a copied schedule waits for queued and running sites only on the selected date',async()=>{
 let busy=true;
 const hold=Promise.withResolvers(),date='2026-12-29',next='2026-12-30';
 const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,start:()=>hold.promise});
 queue.request(date,['doctorville','hmp']);
 assert.ok(queue.updating(date,['hmp']));
 assert.equal(queue.updating(next,['hmp']),false);
 busy=false;queue.pump();
 assert.ok(queue.updating(date,new Set(['hmp'])));
 assert.equal(queue.updating(date,['keymedi']),false);
 queue.request(next,['hmp']);
 assert.ok(queue.updating(next,['hmp']));
 assert.ok(queue.updating(date,['hmp']));
 hold.resolve();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(queue.updating(date,['hmp']),false);
 assert.ok(queue.updating(next,['hmp']));
 queue.clear();assert.equal(queue.updating(next,['hmp']),false);
 queue.close();
});
test('stop and date invalidation remove queued work before it runs',()=>{
 let busy=true;let valid=true;let calls=0;const q=new CatalogQueue({busy:()=>busy,start:()=>{calls++;},validDate:()=>valid});
 q.request('2026-10-26',['doctorville']);valid=false;busy=false;q.pump();assert.equal(calls,0);
 valid=true;busy=true;q.request('2026-10-26',['doctorville']);q.clear();busy=false;q.pump();assert.equal(calls,0);
});
test('dropping the last queued site publishes an empty queue once, even if pumped again',()=>{
 const date='2026-12-29',snapshots=[],starts=[];
 let busy=true,account=1;
 const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,accountContext:()=>account,
  onChange:()=>snapshots.push(queue.snapshot()),start:(_day,sites)=>starts.push(...sites)});
 queue.request(date,['doctorville'],{fullDoctorvilleApplications:true});
 account++;busy=false;queue.pump();
 assert.deepEqual(snapshots,[[{site:'doctorville',date}],[]]);
 queue.pump();queue.pump();
 assert.equal(snapshots.length,2);
 assert.deepEqual(starts,[]);
});
test('a rejected catalog launch resumes only the read batch unless ownership changed',async()=>{
 for(const cancelled of [false,true]){
  let reject;const calls=[];
  const q=new CatalogQueue({validDate:()=>true,busy:()=>false,start:async(day,ids)=>{calls.push([day,...ids]);if(calls.length===1)await new Promise((_,r)=>reject=r);}});
  q.request('2026-11-18',['docple']);if(cancelled)q.clear();reject(Error('collection_busy'));
  await new Promise(r=>setImmediate(r));q.pump();q.close();
  assert.equal(calls.length,cancelled?1:2);if(!cancelled)assert.deepEqual(calls[1],calls[0]);
 }
});
test('revoking automatic selection preserves queued manual reads and drops late automatic retries',async()=>{
 let busy=true,reject;const calls=[];
 const q=new CatalogQueue({validDate:()=>true,busy:()=>busy,start:async(_day,ids)=>{calls.push(ids);if(calls.length===1)await new Promise((_,r)=>reject=r);}});
 q.request('2026-11-18',['hmp'],{automatic:true});q.request('2026-11-18',['docple']);busy=false;q.pump();q.invalidateAutomatic();reject(Error('collection_busy'));
 await new Promise(r=>setImmediate(r));q.pump();q.close();assert.deepEqual(calls,[['hmp','docple'],['docple']]);
});
test('automatic duplicates share a running or fresh scoped result, manual refresh and changed profiles proceed',async()=>{
 let now=0,scope=0,complete,result=true;const calls=[];
 const q=new CatalogQueue({context:()=>scope,resultValid:()=>result,now:()=>now,validDate:()=>true,busy:()=>false,start:async(date,ids)=>{calls.push([date,ids]);await new Promise(r=>complete=r);}});
 const ask=(automatic=true)=>q.request('2026-11-20',['docple'],{automatic});
 const settle=async()=>{complete();await new Promise(r=>setImmediate(r));};
 ask();ask();assert.equal(q.snapshot().length,0);await settle();ask();assert.equal(calls.length,1);
 ask(false);await settle();scope++;ask();await settle();result=false;ask();await settle();
 result=true;now+=60000;ask();await settle();assert.equal(calls.length,5);q.close();
});
test('an interrupted batch can reuse only the sites completed before the storage failure',async()=>{
 const date='2026-12-29',ids=['doctorville','keymedi','docple'],calls=[];
 // Even an untouched site can have a valid saved list from an older query.
 const queue=new CatalogQueue({busy:()=>false,validDate:()=>true,now:()=>1000,resultValid:()=>true,
  start:async(day,sites)=>{
   calls.push(sites);
   return calls.length===1?{date:day,running:false,completed:1,total:sites.length,site:'keymedi',reason:'storage_error'}:
    {date:day,running:false,completed:sites.length,total:sites.length,site:'',reason:'finished'};
  }});
 const quick=()=>queue.request(date,ids,{automatic:true,userInitiated:true});
 quick();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[ids]);
 assert.equal(quick(),true);await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[ids,['keymedi','docple']]);
 assert.equal(quick(),false);queue.close();
});

test('same-date manual refresh shares the running site but an interrupted site can resume',async()=>{
 let release;const calls=[];
 const queue=new CatalogQueue({busy:()=>false,validDate:()=>true,start:async(_date,sites)=>{
  calls.push(sites);if(calls.length===1)await new Promise(resolve=>{release=resolve;});
 }});
 const date='2026-11-24';
 queue.request(date,['docple','keymedi']);
 assert.equal(queue.request(date,['keymedi'],{joinRunning:true}),false);
 assert.equal(queue.request(date,['keymedi']),true);
 release();await new Promise(resolve=>setImmediate(resolve));queue.pump();queue.close();
 assert.deepEqual(calls,[['docple','keymedi'],['keymedi']]);
});

test('a queued explicit Doctorville sweep survives a normal refresh and collapses duplicate requests',async()=>{
 let release;
 const calls=[];
 const queue=new CatalogQueue({busy:()=>false,validDate:()=>true,start:async(_date,_sites,options)=>{
  calls.push(options.fullDoctorvilleApplications);
  await new Promise(resolve=>{release=resolve;});
 }});
 const date='2026-11-24';
 queue.request(date,['doctorville'],{joinRunning:true});
 queue.request(date,['doctorville'],{fullDoctorvilleApplications:true,joinRunning:true});
 assert.equal(queue.request(date,['doctorville'],{joinRunning:true}),false);
 release();await new Promise(resolve=>setImmediate(resolve));queue.pump();
 assert.equal(queue.request(date,['doctorville'],{fullDoctorvilleApplications:true,joinRunning:true}),false);
 release();await new Promise(resolve=>setImmediate(resolve));queue.close();
 assert.deepEqual(calls,[false,true]);
});

test('queued login follow-ups drop a replaced account without promoting other manual reads to quick login',async()=>{
 let busy=true,cookies=0,hmpAccount=1;
 const calls=[],accountContext=site=>site==='hmp'?hmpAccount:1;
 const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,accountContext,
  context:site=>accountContext(site)+':'+cookies,
  start:async(_day,sites,{userInitiatedSites,quickRecoverySites})=>calls.push({sites,userInitiatedSites,quickRecoverySites})});
 queue.request('2026-12-25',['hmp','ckd']);
 hmpAccount++;cookies++;
 busy=false;queue.pump();await new Promise(resolve=>setImmediate(resolve));queue.close();
 assert.deepEqual(calls,[{sites:['ckd'],userInitiatedSites:[],quickRecoverySites:[]}]);
});

test('a previous account cannot turn a replacement account’s automatic request into a manual one',async()=>{
 let busy=true,account=1;
 const calls=[],date='2026-12-25';
 const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,accountContext:()=>account,context:()=>account+':0',
  start:async(_day,sites)=>calls.push(...sites)});
 queue.request(date,['ckd']);
 account++;
 queue.request(date,['ckd'],{automatic:true,userInitiated:true});
 queue.invalidateAutomatic();
 busy=false;queue.pump();await new Promise(resolve=>setImmediate(resolve));queue.close();
 assert.deepEqual(calls,[]);
});

test('a cookie-only context change preserves a manual read without a separate account generation',async()=>{
 let busy=true,cookies=0;
 const calls=[],queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,context:()=>cookies,
  start:async(_day,sites)=>calls.push(...sites)});
 queue.request('2026-12-25',['ckd']);
 queue.request('2026-12-25',['hmp'],{automatic:true});
 cookies++;
 busy=false;queue.pump();await new Promise(resolve=>setImmediate(resolve));queue.close();
 assert.deepEqual(calls,['ckd']);
});

test('the pending user batch keeps the same accounts through cookie refreshes and drops a replaced account',async()=>{
 const sites=['doctorville','keymedi','hmp','intermd','medigate'];
 for(const accountReplaced of [false,true]){
  const cookies=new Map(),accounts=new Map(),opened=[];
  let busy=true;
  const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,
   accountContext:site=>accounts.get(site)??0,context:site=>[accounts.get(site)??0,cookies.get(site)??0].join(':'),
   start:async(_date,ids)=>opened.push(...ids)});
  queue.request('2026-11-30',sites,{automatic:true,userInitiated:true});
  for(const site of ['doctorville','keymedi','hmp'])cookies.set(site,1);
  if(accountReplaced)accounts.set('medigate',1);
  busy=false;queue.pump();await new Promise(resolve=>setImmediate(resolve));queue.close();
  assert.deepEqual(opened,accountReplaced?sites.slice(0,-1):sites);
 }
});
