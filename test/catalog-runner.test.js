import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CatalogQueue} from '../src/catalog-queue.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {CatalogStore} from '../src/catalog-store.js';
import {completeDocple,docplePage} from '../src/catalog-api.js';
import {formatPcSchedule} from '../src/catalog-format.js';
import {kstInstant} from '../src/schedule.js';
const date='2026-10-26',now=kstInstant(date,'12:00');
function setup(replies,{manual=()=>false}={}){
 const saved=[],calls=[],changes=[],states=[];
 const store={record:(site,day,row)=>{saved.push({site,day,...row});return row;}};
 const runner=new CatalogRunner({store,now:()=>now,isManualOpen:manual,onChange:v=>changes.push(v),sleep:async()=>{},createPage:async profile=>({
  open:async()=>calls.push('open:'+profile.id),
  read:async(_date,previous)=>{states.push(previous);const next=replies.shift();return typeof next==='function'?await next():next;},
  act:async action=>{calls.push(action.kind);return true;},close:()=>calls.push('close:'+profile.id),
 })});
 return {runner,saved,calls,changes,states};
}
test('catalog runs selected sites sequentially and closes every owned reader',async()=>{
 const s=setup([{status:'ok',done:true,coverage:true,events:[]},{status:'login',done:true,events:[]}]);
 await s.runner.start(date,['doctorville','keymedi']);
 assert.deepEqual(s.calls,['open:doctorville','close:doctorville','open:keymedi','close:keymedi']);assert.equal(s.saved.length,2);
 assert.equal(s.runner.snapshot().running,false);
});
test('a manual batch skips a replaced account and keeps the new login follow-up and other sites',async t=>{
 const list={status:'ok',done:true,coverage:true,events:[]},first=Promise.withResolvers();
 const s=setup([()=>first.promise,list,list]),sites=['doctorville','hmp','keymedi'];
 let account=1,cookies=0;
 const accountContext=id=>id==='hmp'?account:0;
 s.runner.context=id=>accountContext(id)+':'+cookies;
 const queue=new CatalogQueue({busy:()=>s.runner.snapshot().running,validDate:()=>true,accountContext,
  context:s.runner.context,start:(...args)=>s.runner.start(...args)});
 t.after(()=>queue.close());
 queue.request(date,sites);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(queue.request(date,sites,{automatic:true,userInitiated:true}),false);
 queue.invalidateAutomatic();cookies++;account++;
 assert.equal(queue.request(date,['hmp'],{automatic:true}),true);
 const remaining=s.runner.remainingSites();
 first.resolve(list);await new Promise(resolve=>setImmediate(resolve));
 queue.pump();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(s.calls.filter(call=>call.startsWith('open:')),['open:doctorville','open:keymedi','open:hmp']);
 assert.deepEqual(remaining,['doctorville','keymedi']);
 assert.deepEqual(s.saved.filter(row=>row.status==='ok').map(row=>row.site),['doctorville','keymedi','hmp']);
});
test('a manual read cannot apply rows or start login recovery after an account change',async()=>{
 const event={site:'hmp',date,time:'13:00',title:'이전 계정 강의'};
 for(const status of ['ok','login']){
  let current=true,recoveries=0;
  const s=setup([{status:'loading',events:[event],state:{}},()=>{current=false;return {status,done:true,events:[event]};}]);
  s.runner.recoverLogin=async()=>{recoveries++;return false;};
  await s.runner.start(date,['hmp'],{accountCurrent:()=>current});
  assert.equal(recoveries,0);
  assert.equal(s.saved.length,1);assert.equal(s.saved[0].reason,'cancelled');assert.deepEqual(s.saved[0].events,[]);
 }
});
test('clearing the queue before cancellation retains partial rows only for the original account',async()=>{
 const event={site:'hmp',date,time:'13:00',title:'확인 중인 강의'};
 for(const replaced of [false,true]){
  let account=1;
  const late=Promise.withResolvers(),s=setup([{status:'loading',events:[event],state:{}},()=>late.promise]);
  const queue=new CatalogQueue({busy:()=>false,validDate:()=>true,accountContext:()=>account,start:(...args)=>s.runner.start(...args)});
  queue.request(date,['hmp']);await new Promise(resolve=>setImmediate(resolve));
  if(replaced)account++;
  queue.clear();s.runner.cancel();late.resolve({status:'ok',done:true,events:[event]});
  await new Promise(resolve=>setImmediate(resolve));queue.close();
  assert.equal(s.saved.length,1);assert.deepEqual(s.saved[0].events,replaced?[]:[event]);
 }
});
test('manual login window is left untouched and its site is skipped',async()=>{
 const s=setup([],{manual:()=>true});await s.runner.start(date,['doctorville']);
 assert.deepEqual(s.calls,[]);assert.equal(s.saved[0].reason,'manual_view_open');
});
test('cancelling a slow read ignores its late reply and never executes its action',async()=>{
 let deliver;const late=new Promise(resolve=>{deliver=resolve;});
 const s=setup([()=>late]);const finished=s.runner.start(date,['doctorville']);
 await new Promise(resolve=>setImmediate(resolve));s.runner.cancel();
 deliver({status:'loading',events:[],state:{},action:{kind:'click'}});await finished;
 assert.ok(!s.calls.includes('click'));assert.equal(s.saved.at(-1).reason,'cancelled');
});
test('crawler state survives a planned navigation before the next read',async()=>{
 const s=setup([{status:'loading',events:[],state:{pages:1},action:{kind:'navigate',url:'https://www.doctorville.co.kr/seminar/main?page=2'}},{status:'ok',done:true,coverage:true,events:[]}]);
 await s.runner.start(date,['doctorville']);assert.ok(s.calls.includes('navigate'));assert.equal(s.saved.length,1);assert.deepEqual(s.states[1],{pages:1});
});
test('an empty Dtalks calendar is sampled less often while preserving both observation periods',async()=>{
 const s=setup([]);let time=0,reads=0,actions=0,startedAt=0;
 const diagnostics={stopReason:'selected_month_calendar',calendarStatus:'waiting',calendarDate:date,calendarMonth:date.slice(0,7)};
 s.runner.now=()=>now+time;s.runner.elapsed=()=>time;s.runner.sleep=async ms=>{time+=ms;};
 s.runner.createPage=async()=>({open(){},close(){},act(){actions++;startedAt=time;return true;},read(){
  reads++;
  if(time-startedAt<45000)return {status:'loading',events:[],diagnostics,coverage:true};
  if(!actions)return {status:'loading',events:[],action:{kind:'navigate'},diagnostics,coverage:true};
  return {status:'review',done:true,events:[],coverage:true,diagnostics:{...diagnostics,calendarStatus:'checked'}};
 }});
 await s.runner.start(date,['dtalks']);
 assert.equal(actions,1);assert.equal(time,90700);assert.equal(reads,32);assert.equal(s.saved[0].done,true);
});
test('failed action terminates as incomplete without another action',async()=>{
 const s=setup([{status:'loading',events:[],state:{},action:{kind:'click'}}]);
 s.runner.createPage=async()=>({open:async()=>{},read:async()=>({status:'loading',events:[],state:{},action:{kind:'click'}}),act:async()=>false,close(){}});
 await s.runner.start(date,['doctorville']);assert.equal(s.saved.at(-1).reason,'action_rejected');
});
test('query date and selected IDs are validated before creating a browser',async()=>{
 const s=setup([]);await assert.rejects(()=>s.runner.start('2026-02-30',['doctorville']));
 await assert.rejects(()=>s.runner.start('2026-10-25',['doctorville']));
 await assert.rejects(()=>s.runner.start(date,['__proto__']));assert.deepEqual(s.calls,[]);
});

test('a newer collection cannot be overwritten by a cancelled older reply',async()=>{
 let deliver;const late=new Promise(resolve=>{deliver=resolve;});
 const s=setup([()=>late,{status:'ok',done:true,coverage:true,events:[]}]);
 const old=s.runner.start(date,['doctorville']);await new Promise(resolve=>setImmediate(resolve));s.runner.cancel();
 await s.runner.start(date,['doctorville']);const before=s.saved.length;
 deliver({status:'error',done:true,events:[]});await old;
 assert.equal(s.saved.length,before);assert.equal(s.saved.at(-1).status,'ok');assert.equal(s.runner.snapshot().reason,'finished');
});

test('the Korean day changing during a read prevents accepting its late result',async()=>{
 const s=setup([()=>{s.runner.now=()=>now+86_400_000;return {status:'ok',done:true,coverage:true,events:[]};}]);
 await s.runner.start(date,['doctorville','keymedi']);
 assert.ok(!s.calls.includes('open:keymedi'));assert.equal(s.saved[0].reason,'date_mismatch');
});

test('partial rows survive a loading transition followed by an execution error',async()=>{
 const event={site:'doctorville',date,time:'13:00',title:'새로 읽은 강의'};
 const s=setup([{status:'loading',events:[event],state:{}},{status:'loading',events:[],state:{},action:{kind:'click'}}]);
 let reads=0;s.runner.createPage=async()=>({open:async()=>{},read:async()=>++reads===1?{status:'loading',events:[event],state:{}}:{status:'loading',events:[],state:{},action:{kind:'click'}},act:async()=>false,close(){}});
 await s.runner.start(date,['doctorville']);assert.equal(s.saved.at(-1).events[0].title,event.title);assert.equal(s.saved.at(-1).reason,'action_rejected');
});

test('login recovery closes the expired page and restarts its query once',async()=>{const s=setup([{status:'login',done:true,events:[]},{status:'ok',done:true,coverage:true,events:[]}]);let recovery=0;s.runner.recoverLogin=async()=>{recovery++;return true;};await s.runner.start(date,['doctorville']);assert.equal(recovery,1);assert.deepEqual(s.calls,['open:doctorville','close:doctorville','open:doctorville','close:doctorville']);assert.equal(s.saved.at(-1).status,'ok');});
test('a second login failure does not request another automatic recovery',async()=>{const s=setup([{status:'login',done:true,events:[]},{status:'login',done:true,events:[]}]);let recovery=0;s.runner.recoverLogin=async()=>{recovery++;return true;};await s.runner.start(date,['doctorville']);assert.equal(recovery,1);assert.equal(s.saved.at(-1).status,'login');});
test('native network failures retain only a fixed failure code',async()=>{const s=setup([]);s.runner.createPage=async()=>({open:async()=>{throw Object.assign(Error('private error text'),{code:'network_error',failure:'dns_error'});},close(){}});await s.runner.start(date,['doctorville']);assert.equal(s.saved[0].diagnostics.failure,'dns_error');assert.doesNotMatch(JSON.stringify(s.saved),/private error/);});

test('entry preemption can resume only the sites not yet processed',async()=>{
 const s=setup([{status:'ok',done:true,coverage:true,events:[]}]);
 let remaining;
 const original=s.runner.onChange;
 s.runner.onChange=state=>{
  original(state);
  if(state.running&&state.completed===1&&!remaining){
   remaining=s.runner.remainingSites();s.runner.cancel('entry_priority');
  }
 };
 await s.runner.start(date,['doctorville','keymedi','medigate']);
 assert.deepEqual(remaining,['keymedi','medigate']);
 assert.deepEqual(s.runner.remainingSites(),[]);
});

test('entry preemption resumes the interrupted quick catalog without repeating its credential check',async()=>{
 const s=setup([{status:'login',done:true,events:[]},{status:'ok',done:true,events:[]}]);
 const ids=['whodadoc','ckd'],prepared=[];let resume,extraRecoveries=0;
 s.runner.prepareCollection=async(id,_signal,{userInitiated})=>{
  assert.equal(userInitiated,true);prepared.push(id);
  if(!resume){resume=s.runner.quickResumeOptions();s.runner.cancel('entry_priority');}
  return {recoveryHandled:true};
 };
 s.runner.recoverLogin=async()=>{extraRecoveries++;return false;};
 await s.runner.start(date,ids,{quickRecoverySites:ids});
 assert.deepEqual(resume,{quickRecoverySites:ids,observedQuickSites:['whodadoc']});
 await s.runner.start(date,ids,resume);
 assert.deepEqual(prepared,ids);assert.equal(extraRecoveries,0);
});

test('explicit Docple read retries once without replaying other sites or crossing a wait or cancellation',async()=>{
 for(const mode of ['success','repeat','wait','cancel','profile']){
  const s=setup([{status:'ok',done:true,coverage:true,events:[]}]);
  let calls=0,epoch=0,allowed=true;
  s.runner.gate={allowed:()=>allowed};
  s.runner.context=()=>epoch;
  s.runner.nativeRead=async profile=>{
   if(profile.id!=='docple')return null;
   calls++;
   return calls===1||mode==='repeat'?{abandoned:true}:{done:true,status:'ok',coverage:true,events:[]};
  };
  s.runner.sleep=async()=>{
   if(mode==='wait')allowed=false;
   if(mode==='cancel')s.runner.cancel();
   if(mode==='profile')epoch++;
  };
  await s.runner.start(date,['doctorville','docple'],{userInitiatedSites:['docple']});
  assert.equal(calls,['success','repeat'].includes(mode)?2:1);
  assert.equal(s.saved.filter(r=>r.site==='doctorville').length,1);
  assert.equal(s.saved.at(-1).status==='ok',mode==='success');
  assert.equal(s.calls.includes('open:docple'),false);
 }
});

test('only transient first catalog load errors get one retry',async()=>{
 for(const [site,failure,expected] of [
  ['intermd','dns_error',2],['intermd','certificate_error',1],['intermd','navigation_cancelled',1],
  ['dtalks','load_failed',1],['whodadoc','load_failed',1]
 ]){
  const s=setup([]);
  let opens=0;
  s.runner.createPage=async()=>({
   open(){if(++opens===1)throw Object.assign(Error(),{code:'network_error',failure});},
   read(){return {status:'ok',done:true,coverage:true,events:[]};},close(){}
  });
  await s.runner.start(date,[site],{userInitiatedSites:[site]});
  assert.equal(opens,expected);
  assert.equal(s.saved[0].status,expected===2?'ok':'review');
 }
});

function catalogFile(t){
 const dir=mkdtempSync(join(tmpdir(),'pc-catalog-runner-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return join(dir,'catalog.json');
}
test('a failed browser result write never becomes a network retry or a reservation callback',async t=>{
 const event={site:'doctorville',date,time:'18:00',title:'합성 강의',registrationStatus:'registered'};
 const s=setup([{status:'review',done:true,coverage:true,events:[event],diagnostics:{stopReason:'doctorville_list_exhausted',listStatus:'checked'}}]);
 let writes=0,stored=0,results=0;
 s.runner.store=new CatalogStore(catalogFile(t),{commit(){if(++writes===1)throw Error('disk full');}});
 s.runner.onStoredResult=()=>stored++;s.runner.onResult=()=>results++;
 await s.runner.start(date,['doctorville','keymedi']);
 assert.deepEqual(s.calls,['open:doctorville','close:doctorville']);
 assert.deepEqual({writes,stored,results},{writes:1,stored:0,results:0});
 assert.deepEqual(s.runner.snapshot(),{running:false,date,site:'doctorville',reason:'storage_error',completed:0,total:2});
});
test('a failed native Docple write keeps saved rows out of the completed schedule count',async t=>{
 const file=catalogFile(t),s=setup([]);
 const response=items=>completeDocple([docplePage({success:true,code:'SUCCESS',message:'',data:{items,totalCount:items.length,totalPages:1}},date)],date);
 const old=response([{id:101,title:'합성 강의',status:'UPCOMING',registered:true,detailUrl:'https://docple-plus.com/webinar/101',
  liveStartAt:date+' 13:00:00',liveEndAt:date+' 14:00:00'}]);
 new CatalogStore(file).record('docple',date,old,now-1000);
 let reads=0,writes=0,stored=0;
 s.runner.store=new CatalogStore(file,{commit(){writes++;throw Error('disk full');}});
 s.runner.nativeRead=()=>{reads++;return response([]);};s.runner.onStoredResult=()=>stored++;
 await s.runner.start(date,['docple']);
 assert.deepEqual(s.calls,[]);assert.deepEqual({reads,writes,stored},{reads:1,writes:1,stored:0});
 assert.equal(s.runner.snapshot().reason,'storage_error');
 const results=s.runner.store.view(date).results;
 assert.match(formatPcSchedule(date,['docple'],results),/1300 닥플[\s\S]*확인 완료 0\/1[\s\S]*저장된 목록: 닥플/);
});
test('a cancellation write failure cannot interrupt global stop or accept a late reader',async t=>{
 const late=Promise.withResolvers(),s=setup([()=>late.promise]);
 let writes=0,stored=0;
 s.runner.store=new CatalogStore(catalogFile(t),{commit(){writes++;throw Error('disk full');}});
 s.runner.onStoredResult=()=>stored++;
 const running=s.runner.start(date,['doctorville','keymedi']);
 await new Promise(resolve=>setImmediate(resolve));
 try{assert.doesNotThrow(()=>s.runner.cancel());}
 finally{late.resolve({status:'ok',done:true,events:[],action:{kind:'click'}});await running;}
 assert.deepEqual(s.calls,['open:doctorville','close:doctorville']);
 assert.deepEqual({writes,stored},{writes:1,stored:0});
 assert.equal(s.runner.snapshot().reason,'storage_error');assert.equal(s.runner.snapshot().running,false);
});
