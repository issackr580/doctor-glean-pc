import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MedigateCountPages} from '../src/medigate-counter.js';
import {PcOptions} from '../src/pc-options.js';
import {setupPortOptions} from '../ui/port-options.js';

const today='2026-12-31',tomorrow='2027-01-01';
function editor(t,saveMemo,setMedigateCounterPage){
 const fields=new Map();
 const element=()=>({replaceChildren(){},append(){},blur(){document.activeElement=null;}});
 const field=id=>{
  if(!fields.has(id))fields.set(id,element());
  return fields.get(id);
 };
 globalThis.document={getElementById:field,createElement:element};
 t.after(()=>{delete globalThis.document;});
 const render=setupPortOptions({saveMemo,setMedigateCounterPage},action=>action());
 const memo=field('date-memo'),save=field('save-memo');
 const memos={[today]:'오늘 기록',[tomorrow]:'내일 기록'};
 const show=(date,day=today,medigateCounterPage='')=>render({date,today:day,options:{memos},dailyTasks:[],medigateCounterPage});
 const edit=text=>{document.activeElement=memo;memo.value=text;memo.oninput?.();};
 show(today);
 return {memo,save,memos,field,show,edit};
}

test('a date memo draft survives a refresh after tabbing to Save and a failed save',async t=>{
 const writes=[];
 const {memo,save,show,edit}=editor(t,(date,text)=>{writes.push([date,text]);return {ok:false};});
 edit('임시 메모');document.activeElement=save;
 show(today);
 assert.equal(memo.value,'임시 메모');
 assert.deepEqual(writes,[]);
 await save.onclick();show(today);
 assert.equal(memo.value,'임시 메모');
 assert.equal(save.disabled,false);
 assert.deepEqual(writes,[[today,'임시 메모']]);
});

test('a late acknowledgement cannot clear a newer edit, including an intentional empty draft',async t=>{
 const pending=Promise.withResolvers(),writes=[];
 const {memo,save,memos,show,edit}=editor(t,(date,text)=>{writes.push([date,text]);return pending.promise;});
 edit('첫 수정');const saving=save.onclick();
 edit('');show(tomorrow);
 assert.equal(memo.value,'내일 기록');
 memos[today]='첫 수정';pending.resolve({ok:true});await saving;
 assert.equal(memo.value,'내일 기록');
 show(today);assert.equal(memo.value,'');assert.equal(save.disabled,false);
 assert.deepEqual(writes,[[today,'첫 수정']]);
});

test('a KST rollover keeps the expired draft available to copy without writing it to the new day',async t=>{
 const writes=[];
 const {memo,save,edit,show,field}=editor(t,(date,text)=>{writes.push([date,text]);return {ok:true};});
 edit('자정 전');show(tomorrow,tomorrow);
 assert.equal(memo.value,'내일 기록');
 assert.equal(field('expired-memo').hidden,false);
 assert.equal(field('expired-memo-text').value,'자정 전');
 await save.onclick();
 assert.deepEqual(writes,[]);
 edit('새해');await save.onclick();
 assert.deepEqual(writes,[[tomorrow,'새해']]);
});

const december='https://www.medigate.net/event/20261205092020307';
const january='https://www.medigate.net/event/20270108092020307';
test('the control keeps both drafts and explains when later dates fill the retention window',async t=>{
 const limit=()=>({ok:false,reason:'retention_limit'});
 const {memo,edit,save,field,show}=editor(t,limit,limit);
 const page=field('medigate-counter-page'),savePage=field('save-medigate-counter-page');
 edit('새 초안');page.value=december;page.oninput();
 await save.onclick();await savePage.onclick();show(today);
 assert.equal(memo.value,'새 초안');assert.equal(page.value,december);
 assert.match(field('memo-feedback').textContent,/31일.*PC 날짜/);
 assert.match(field('medigate-counter-feedback').textContent,/12개월.*PC 날짜/);
 assert.equal(save.disabled,false);assert.equal(savePage.disabled,false);
 edit('수정 중');page.value=january;page.oninput();
 assert.doesNotMatch(field('memo-feedback').textContent,/31일/);
 assert.doesNotMatch(field('medigate-counter-feedback').textContent,/12개월/);
});

function counterEditor(t,write){
 const {field,show}=editor(t,undefined,write);
 const input=field('medigate-counter-page'),save=field('save-medigate-counter-page');
 const edit=url=>{document.activeElement=input;input.value=url;input.oninput?.();};
 return {input,save,edit,show};
}

test('the monthly address survives a refresh and failed save, using KST today rather than the selected lecture date',async t=>{
 const writes=[];
 const {input,save,edit,show}=counterEditor(t,(...args)=>{writes.push(args);return {ok:false};});
 edit(december);document.activeElement=save;
 show(tomorrow,today);
 assert.equal(input.value,december);
 assert.deepEqual(writes,[]);
 await save.onclick();show(tomorrow,today);
 assert.equal(input.value,december);
 assert.equal(save.disabled,false);
 assert.deepEqual(writes,[[december,'2026-12']]);
});

test('a new KST month drops both the previous URL edit and a pending clear even with focus inside the field',async t=>{
 const writes=[];
 const {input,save,edit,show}=counterEditor(t,(...args)=>{writes.push(args);return {ok:true};});
 for(const text of [december,'']){
  show(today,today,text?'':december);edit(text);
  show(tomorrow,tomorrow,january);
  assert.equal(input.value,january);
  assert.equal(save.disabled,true);
  await save.onclick();
 }
 assert.deepEqual(writes,[]);
});

test('a monthly address acknowledgement preserves a newer edit until the user explicitly saves the empty value',async t=>{
 const pending=Promise.withResolvers(),writes=[];
 const {input,save,edit,show}=counterEditor(t,(...args)=>{writes.push(args);return pending.promise;});
 edit(december);const saving=save.onclick();
 edit('');document.activeElement=save;
 pending.resolve({ok:true});await saving;
 show(today,today,december);
 assert.equal(input.value,'');assert.equal(save.disabled,false);
 assert.deepEqual(writes,[[december,'2026-12']]);
 await save.onclick();
 assert.deepEqual(writes,[[december,'2026-12'],['','2026-12']]);
 assert.equal(save.disabled,true);
});

function optionsFile(t){
 const dir=mkdtempSync(join(tmpdir(),'pc-date-options-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return join(dir,'options.json');
}

test('monthly address edits merge a recovered file and clears keep other months written since startup',t=>{
 const file=optionsFile(t);
 writeFileSync(file,'{');
 const editor=new MedigateCountPages(file);
 writeFileSync(file,JSON.stringify({'2026-12':december}));
 const second=new MedigateCountPages(file);
 editor.set('2027-01',january);
 assert.equal(new MedigateCountPages(file).get('2026-12'),december);
 second.set('2026-12','');
 const restored=new MedigateCountPages(file);
 assert.equal(restored.get('2026-12'),'');
 assert.equal(restored.get('2027-01'),january);
});

test('invalid monthly address files are preserved on both save and clear without replacing the last good value',t=>{
 const file=optionsFile(t),pages=new MedigateCountPages(file);
 pages.set('2026-12',december);
 const invalid=JSON.stringify({'2026-12':december,'2027-01':january+'?invalid'});
 writeFileSync(file,invalid);
 assert.throws(()=>pages.set('2027-01',january+'?invalid'),{message:'invalid_setting'});
 for(const url of [january,'']){
  assert.throws(()=>pages.set('2026-12',url),{message:'storage_error'});
  assert.equal(readFileSync(file,'utf8'),invalid);
  assert.equal(pages.get('2026-12'),december);
 }
});

test('an address older than all 12 stored months is rejected without rewriting, while a newer one replaces the oldest',t=>{
 const file=optionsFile(t);
 const rows=Object.fromEntries(Array.from({length:12},(_,i)=>['2027-'+String(i+1).padStart(2,'0'),january]));
 const original=JSON.stringify(rows);
 writeFileSync(file,original);
 const pages=new MedigateCountPages(file);
 assert.throws(()=>pages.set('2026-12',december),{message:'retention_limit'});
 assert.equal(readFileSync(file,'utf8'),original);
 pages.set('2028-01',december);
 delete rows['2027-01'];
 assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{...rows,'2028-01':december});
});

test('a date memo outside the 31 stored days cannot report success and later dates still rotate normally',t=>{
 const file=optionsFile(t);
 const memos=Object.fromEntries(Array.from({length:31},(_,i)=>['2027-01-'+String(i+1).padStart(2,'0'),'기록']));
 const original=JSON.stringify({...new PcOptions(file).snapshot(),memos});
 writeFileSync(file,original);
 const options=new PcOptions(file);
 assert.throws(()=>options.memo(today,'새 메모'),{message:'retention_limit'});
 assert.equal(options.failed,false);
 assert.equal(readFileSync(file,'utf8'),original);
 options.memo('2027-02-01','다음 기록');
 delete memos[tomorrow];
 assert.deepEqual(new PcOptions(file).snapshot().memos,{...memos,'2027-02-01':'다음 기록'});
});
