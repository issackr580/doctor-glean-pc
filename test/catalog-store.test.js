import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CatalogStore,sanitiseResult} from '../src/catalog-store.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {formatPcSchedule} from '../src/catalog-format.js';
import {siteLabel} from '../src/catalog-presentation.js';
import {EntryRunner} from '../src/entry-runner.js';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {kstInstant} from '../src/schedule.js';
const date='2026-10-26',now=kstInstant(date,'12:00');
const event={site:'doctorville',date,time:'13:00',title:'검증용 강의',id:'1',url:'https://www.doctorville.co.kr/seminar/seminarDetail?seminarId=1'};
function setup(t){const dir=mkdtempSync(join(tmpdir(),'pc-catalog-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'catalog.json');return {file,store:new CatalogStore(file)};}
test('results reject other dates and hostile links, keeping display text inert',()=>{
 const r=sanitiseResult('doctorville',date,{status:'ok',coverage:true,events:[event,{...event,date:'2026-10-27'},{...event,url:'https://evil.test/?token=secret'}]},now);
 assert.equal(r.events.length,1);assert.equal(r.status,'review');assert.equal(r.coverage,false);
 assert.doesNotMatch(JSON.stringify(r),/secret|evil.test|2026-10-27/);
});
test('public lecture links cannot carry authentication fields into the cache',()=>{
 const r=sanitiseResult('doctorville',date,{status:'review',events:[{...event,url:event.url+'&authToken=secret#cookie'}]},now);
 assert.equal(r.events.length,0);assert.doesNotMatch(JSON.stringify(r),/secret|authToken|#/);
 const legacy=sanitiseResult('doctorville',date,{status:'review',events:[{...event,url:'https://www.doctorville.co.kr/seminar/main?authToken=secret#cookie'}]},now);
 assert.equal(legacy.events.length,1);assert.equal(legacy.events[0].lectureIdentity,undefined);assert.doesNotMatch(legacy.events[0].url,/secret|authToken|#/);
});
test('failed refresh retains only same-day cached rows and marks them stale',t=>{
 const {store}=setup(t);store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 const after=store.record('doctorville',date,{status:'login',events:[]},now+1000);
 assert.equal(after.events.length,1);assert.equal(after.stale,true);assert.equal(after.status,'login');
 assert.deepEqual(store.view('2026-10-27').results,{});
});
test('login evidence for a different agenda date omits lecture data and reflects the latest challenge',t=>{
 const {store}=setup(t);
 store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 const prior=store.siteStatuses(date);
 assert.deepEqual(prior,{doctorville:{status:'ok',checkedAt:now}});
 prior.doctorville.status='login';
 assert.equal(store.view(date).results.doctorville.status,'ok');
 store.record('doctorville',date,{status:'login',events:[]},now+1);
 assert.deepEqual(store.siteStatuses(date),{doctorville:{status:'login',checkedAt:now+1}});
 assert.deepEqual(store.siteStatuses('2026-10-27'),{});
});
for(const failure of ['action_rejected','invalid_response','date_mismatch']){
 test('interrupted pagination keeps unseen lectures for display only after '+failure,async t=>{
  const {store,file}=setup(t);
  let clock=failure==='date_mismatch'?kstInstant(date,'00:00')-500:now,reads=0,actions=0;
  const evening={...event,id:'2',time:'18:00',title:'저녁 강의',url:event.url.replace('seminarId=1','seminarId=2')};
  store.record('doctorville',date,{status:'ok',coverage:true,events:[event,evening]},clock-1000);
  const runner=new CatalogRunner({store,now:()=>clock,sleep:async ms=>{clock+=ms;},createPage:()=>({
   open(){},close(){},
   read(){return ++reads===1?{status:'loading',events:[{...event,title:'새 제목'}],action:{kind:'click'}}:null;},
   act(){actions++;return failure!=='action_rejected';},
  })});
  await runner.start(date,['doctorville']);
  assert.equal(reads,failure==='invalid_response'?2:1);assert.equal(actions,1);
  const results=new CatalogStore(file).view(date).results,row=results.doctorville;
  assert.equal(row.reason,failure);
  assert.deepEqual(row.events.map(e=>e.title),['새 제목','저녁 강의']);
  assert.equal(row.stale,true);assert.equal(row.coverage,false);
  assert.match(formatPcSchedule(date,['doctorville'],results),/1800 닥빌[\s\S]*저장된 목록: 닥터빌/);
  const workflows=new WorkflowStore(file+'.workflows',{now:()=>clock});
  workflows.setFeature('entry',true);workflows.setEntrySites(['doctorville']);
  new EntryRunner({store:workflows,now:()=>clock}).reserveCatalog(date,results);
  assert.deepEqual(workflows.entries(date),[]);
 });
}
test('a rejected Bluepharm row cannot turn a checked list into an authoritative empty result',t=>{
 const {store}=setup(t),lecture={site:'bluepharm',date,time:'13:00',title:'점심 강의'};
 const checked={status:'review',diagnostics:{stopReason:'bluepharm_active_lists_read',listStatus:'checked'}};
 const first=store.record('bluepharm',date,{...checked,events:[{...lecture,time:'invalid'}]},now-1);
 assert.match(siteLabel(first),/강의 정보를 읽지 못했어요/);
 store.record('bluepharm',date,{status:'ok',coverage:true,events:[lecture]},now);
 const failed=store.record('bluepharm',date,{...checked,events:[{...lecture,time:'invalid'}]},now+1);
 assert.equal(failed.reason,'invalid_response');assert.equal(failed.stale,true);assert.equal(failed.events.length,1);
 assert.deepEqual(store.record('bluepharm',date,{...checked,events:[]},now+2).events,[]);
});
test('a verified empty list replaces old rows but an unverified empty page does not',t=>{
 const {store}=setup(t);store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 assert.equal(store.record('doctorville',date,{status:'review',coverage:false,events:[]},now+1000).events.length,1);
 const empty=store.record('doctorville',date,{status:'ok',coverage:true,events:[]},now+2000);
 assert.equal(empty.events.length,0);assert.equal(empty.stale,false);
});
test('new partial rows do not union cancelled historical rows back in',t=>{
 const {store}=setup(t);store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 const result=store.record('doctorville',date,{status:'review',events:[{...event,title:'새 강의',id:'2'}]},now+1000);
 assert.deepEqual(result.events.map(e=>e.title),['새 강의']);assert.equal(result.stale,false);
});
test('selection and lecture rows survive restart but reports omit lecture links and titles',t=>{
 const {file,store}=setup(t);store.select(['doctorville','keymedi']);store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 const restored=new CatalogStore(file);
 assert.deepEqual(restored.selected(),['doctorville','keymedi']);assert.equal(restored.view(date).results.doctorville.events.length,1);
 assert.doesNotMatch(JSON.stringify(restored.diagnostics(date)),/seminarId|검증용 강의|https:/);
});
test('invalid saved catalog fails without rewriting the file',t=>{
 const {file}=setup(t);const raw='{"schemaVersion":999}';writeFileSync(file,raw);
 assert.throws(()=>new CatalogStore(file));assert.equal(readFileSync(file,'utf8'),raw);
});
test('invalid selection is rejected and failed writes do not become saved results',t=>{
 const {file,store}=setup(t);assert.throws(()=>store.select(['__proto__']));assert.throws(()=>store.select(['not-a-site']));
 const broken=new CatalogStore(file,{commit:()=>{throw Error('disk full');}});
 assert.throws(()=>broken.record('doctorville',date,{status:'ok',events:[event]},now));
 assert.deepEqual(broken.view(date).results,{});
});
test('a failed catalog write retires only the affected saved result until a fresh read succeeds',t=>{
 const {file,store}=setup(t);
 const before={status:'ok',coverage:true,events:[event]},next={...before,events:[{...event,time:'17:00'}]};
 store.record('doctorville',date,before,now);
 store.record('hmp',date,{...before,events:[]},now);
 const tomorrow='2026-10-27';
 store.record('doctorville',tomorrow,{...before,events:[{...event,date:tomorrow}]},now);
 const original=readFileSync(file,'utf8');
 let fail=true;
 const current=new CatalogStore(file,{commit(path,contents){
  if(fail)throw Error('disk full');
  writeFileSync(path,JSON.stringify(contents));
 }});
 assert.throws(()=>current.record('doctorville',date,next,now+1),/catalog_unavailable/);
 const results=current.view(date).results;
 assert.match(siteLabel(results.doctorville),/저장된 목록.*저장하지 못했어요/);
 assert.equal(results.doctorville.events[0].time,'13:00');
 assert.equal(current.view(tomorrow).results.doctorville.stale,false);
 assert.equal(results.hmp.stale,false);
 assert.equal(readFileSync(file,'utf8'),original);
 const workflows=new WorkflowStore(file+'.workflows',{now:()=>now});
 workflows.setFeature('entry',true);workflows.setEntrySites(['doctorville']);
 const runner=new EntryRunner({store:workflows,ledger:new LocalState(file+'.ledger'),now:()=>now});
 runner.reserveCatalog(date,results);
 assert.equal(workflows.entries(date).length,0);
 fail=false;
 current.select(['doctorville']);
 assert.equal(new CatalogStore(file).view(date).results.doctorville.stale,true);
 current.record('doctorville',date,next,now+2);
 const fresh=new CatalogStore(file).view(date).results;
 assert.equal(fresh.doctorville.stale,false);
 runner.reserveCatalog(date,fresh);
 assert.equal(workflows.entries(date).length,1);
 assert.equal(workflows.entries(date)[0].time,'17:00');
});
test('review status preserves bounded list evidence without promoting unknown coverage',t=>{
 const {file,store}=setup(t);
 const row=store.record('doctorville',date,{status:'review',coverage:true,events:[event],diagnostics:{stopReason:'doctorville_list_exhausted',listDetails:{status:'checked'},rows:42,source:'https://private.invalid/',samples:[{title:'private'}]}},now);
 assert.equal(row.status,'review');assert.equal(row.scope,'list_checked');
 assert.deepEqual(new CatalogStore(file).diagnostics(date)[0].inspection,row.inspection);
 assert.doesNotMatch(JSON.stringify(store.diagnostics(date)),/private|source|samples/);
 const unknown=store.record('doctorville',date,{status:'review',coverage:true,events:[event]},now+1);
 assert.equal(unknown.scope,'unconfirmed');
});
test('a checked Dtalks calendar retains only bounded facts and binds its selected date across restart',t=>{
 const {file,store}=setup(t),diagnostics={stopReason:'selected_month_calendar',calendarChecked:true,calendarStatus:'checked',calendarDate:date,calendarMonth:date.slice(0,7),calendarReason:'selected_day_cell',calendarDetails:{parts:['PRIVATE']},selectedEvents:[{title:'PRIVATE'}],continuation:{more:0,pagers:0,ambiguous:false}};
 const row=store.record('dtalks',date,{status:'review',coverage:true,events:[],diagnostics},now);
 assert.equal(row.scope,'calendar_checked');assert.equal(row.inspection.continuationPages,0);
 assert.equal(new CatalogStore(file).view(date).results.dtalks.scope,'calendar_checked');assert.doesNotMatch(JSON.stringify(store.diagnostics(date)),/PRIVATE|parts|selectedEvents/);
 for(const patch of [{calendarChecked:false},{calendarStatus:'waiting'},{calendarDate:'2026-10-27'},{calendarMonth:'2026-11'}])assert.equal(sanitiseResult('dtalks',date,{status:'review',coverage:true,events:[],diagnostics:{...diagnostics,...patch}},now).scope,'unconfirmed');
});
test('Hanmi and InterMD current-list evidence never becomes whole-catalog coverage',()=>{
 const diagnostics={stopReason:'current_list_only',currentListRead:true,listStatus:'read',rows:16,undated:0,untimed:0,untitled:0,continuation:{more:1,pagers:0,ambiguous:false}};
 const row=sanitiseResult('hmp',date,{status:'review',coverage:false,events:[],diagnostics},now);
 assert.equal(row.scope,'current_list_checked');assert.equal(row.coverage,false);assert.equal(row.inspection.continuationMore,1);
 assert.equal(sanitiseResult('intermd',date,{status:'review',coverage:true,events:[],diagnostics:{...diagnostics,cardLayout:'intermd_cards'}},now).scope,'current_list_checked');
 assert.equal(sanitiseResult('hmp',date,{status:'review',coverage:false,events:[],diagnostics:{...diagnostics,untimed:1}},now).scope,'current_page');
});
test('coverage of an unresolved or only current empty list cannot erase previously read lectures',t=>{
 const {store}=setup(t);store.record('doctorville',date,{status:'ok',coverage:true,events:[event]},now);
 const unresolved=store.record('doctorville',date,{status:'review',coverage:true,events:[]},now+1);
 assert.equal(unresolved.events.length,1);assert.equal(unresolved.stale,true);
 const checked=store.record('doctorville',date,{status:'review',coverage:true,events:[],diagnostics:{stopReason:'doctorville_list_exhausted',listStatus:'checked'}},now+2);
 assert.equal(checked.events.length,0);assert.equal(checked.stale,false);
});
test('Bluepharm observed start dates require complete current-card facts and no unresolved continuation',()=>{
 const diagnostics={rows:9,undated:0,untimed:0,untitled:0,startDatesRead:true,cardLayout:'sem_tit',continuation:{more:0,pagers:0,ambiguous:false}};
 const make=patch=>sanitiseResult('bluepharm',date,{status:'review',coverage:true,events:[],diagnostics:{...diagnostics,...patch}},now);
 assert.equal(make({}).scope,'current_list_checked');
 assert.equal(make({continuation:{more:1,pagers:0,ambiguous:false}}).scope,'unconfirmed');assert.equal(make({startDatesRead:false}).scope,'unconfirmed');
});
test('Bluepharm selected-day calendar proof remains scoped to that checked date despite unrelated page controls',()=>{
 const diagnostics={calendarChecked:true,calendarStatus:'checked',calendarDate:date,calendarMonth:date.slice(0,7),continuation:{more:0,pagers:1,ambiguous:false}};
 const row=sanitiseResult('bluepharm',date,{status:'review',coverage:true,events:[],diagnostics},now);assert.equal(row.scope,'calendar_checked');
 assert.equal(sanitiseResult('bluepharm',date,{status:'review',coverage:true,events:[],diagnostics:{...diagnostics,calendarDate:'2026-10-27'}},now).scope,'unconfirmed');
});

test('partial Dtalks day and contradictory time proof preserve missing cached events across restart',t=>{
 const {store,file}=setup(t),day='2026-11-23';
 const noon={site:'dtalks',date:day,time:'13:00',title:'월요일 점심'},evening={...noon,time:'18:00',title:'이전 저녁'};
 const diagnostics={calendarChecked:true,calendarStatus:'checked',calendarDate:day,calendarMonth:'2026-11',calendarEmpty:false,stopReason:'selected_month_calendar',
  dtalksSchedule:{schemaVersion:1,targetDate:day,starts:['13:00'],unresolvedRows:0}};
 store.record('dtalks',day,{events:[evening],status:'review'});
 for(const change of [{coverage:false},{status:'error'},{events:[]},{diagnostics:{...diagnostics,dtalksSchedule:{...diagnostics.dtalksSchedule,starts:['18:00']}}}]){
  store.record('dtalks',day,{done:true,events:[noon],status:'review',coverage:true,diagnostics,...change});
  const row=new CatalogStore(file).view(day).results.dtalks;
  assert.equal(row.stale,true);assert.equal(row.coverage,false);
  assert.deepEqual(row.events.map(e=>e.time),['13:00','18:00']);
 }
 store.record('dtalks',day,{done:true,status:'review',coverage:true,events:[noon],diagnostics});
 assert.deepEqual(new CatalogStore(file).view(day).results.dtalks.events.map(e=>e.time),['13:00']);
});
