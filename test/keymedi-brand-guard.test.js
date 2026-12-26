import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {DailyRunner} from '../src/daily-runner.js';
import {LocalState} from '../src/local-state.js';
import {WorkflowStore} from '../src/workflow-store.js';
import {kstDate,kstInstant} from '../src/schedule.js';

const source=readFileSync(new URL('../vendor/automation/daily.js',import.meta.url),'utf8');
const keys=['keymedi:brand1','keymedi:brand2'];
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'pc-brand-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const date=kstDate(),ledger=new LocalState(join(root,'state.json')),store=new WorkflowStore(join(root,'workflows.json'));
 ledger.setPaused(false);store.setFeature('brand',true);
 let clock=kstInstant(date,'12:00');
 const s={ledger,store,date,loads:0,clicks:0,reads:0,controls:1};
 const location=new URL('https://www.keymedi.com/brandhall');
 const banner={isConnected:true,getClientRects:()=>[{}],closest:()=>null,hasAttribute:()=>false,
  getAttribute:name=>name==='href'?'/brandhall/detail/1':null,click(){s.clicks++;s.controls=0;}};
 const document={body:{innerText:'브랜드관'},querySelectorAll:selector=>
  selector==='a[data-gtm-event-name="banner_click"][data-gtm-click-location="브랜드관 포인트 배너"]'?Array(s.controls).fill(banner):[]};
 const read=runInNewContext(source,{URL,location,document,window:{},getComputedStyle:()=>({}),Date:class extends Date{constructor(){super(clock);}}});
 const createPage=async()=>({
  url:location.href,version:1,route:'brand',load:async()=>{s.loads++;},close(){},
  async call(name,[request],options){
   assert.equal(name,'daily.js');
   if(request.phase==='execute'){
    s.beforeDispatch?.();
    if(options.authorize&&!options.authorize())throw Error('scope_changed');
   }else s.reads++;
   const result=read(request);s.afterRead?.();return result;
  }
 });
 const runner=new DailyRunner({ledger,store,createPage,createInspectionPage:createPage,now:()=>clock,sleep:async ms=>{clock+=ms;}});
 runner.receiptContext=()=>ledger.snapshot().epoch;
 s.run=async readOnly=>{await runner.run(keys,{readOnly});return store.day(date).daily;};
 return s;
}

test('read-only and paused brand checks cannot open a banner or replace prior receipts',async t=>{
 for(const [readOnly,paused] of [[true,false],[false,true],[true,true]]){
  const s=fixture(t);s.ledger.setPaused(paused);
  s.store.record(s.date,keys[1],{status:'none',reason:'brand_daily_limit',attempted:true});
  const before=s.store.day(s.date).daily;
  const after=await s.run(readOnly);
  assert.deepEqual([s.loads,s.clicks],[0,0]);
  assert.deepEqual(after,before);
 }
});

test('a pause during the read or final browser dispatch cancels an already identified banner',async t=>{
 for(const hook of ['afterRead','beforeDispatch','pauseAndResume']){
  const s=fixture(t);
  if(hook==='pauseAndResume')s.beforeDispatch=()=>{s.ledger.setPaused(true);s.ledger.setPaused(false);};
  else s[hook]=()=>s.ledger.setPaused(true);
  await s.run(false);
  assert.equal(s.reads,1);assert.equal(s.clicks,0);
  assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
 }
});

test('an explicit brand limit still closes the second round and cannot be reopened by inspection',async t=>{
 const s=fixture(t);
 s.store.record(s.date,keys[0],{status:'none',reason:'brand_daily_limit',attempted:true});
 const daily=await s.run(false);
 assert.equal(daily[keys[0]].attempted,true);
 assert.equal(daily[keys[1]].reason,'brand_daily_limit');
 assert.deepEqual(await s.run(true),daily);
 assert.deepEqual([s.loads,s.clicks],[0,0]);
});

test('an ambiguous or vanishing recommendation cannot certify that both brand rounds have ended',async t=>{
 for(const count of [1,2]){
  const s=fixture(t);s.controls=count;s.afterRead=()=>{if(count===2)s.controls=0;};
  const daily=await s.run(false);
  assert.equal(s.clicks,count===1?1:0);
  assert.equal(daily[keys[0]].status,'unknown');
  assert.equal(daily[keys[0]].reason,count===1?'navigation_unconfirmed':'brand_control_ambiguous');
  assert.equal(daily[keys[1]].reason,'brand_previous_unconfirmed');
  assert.equal(Object.keys(s.ledger.snapshot().jobs).length,0);
 }
});
