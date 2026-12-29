import test from 'node:test';
import assert from 'node:assert/strict';
import {setupPortOptions} from '../ui/port-options.js';

const today='2026-12-31',tomorrow='2027-01-01';
function editor(t,saveMemo){
 const fields=new Map();
 const element=()=>({replaceChildren(){},append(){},blur(){document.activeElement=null;}});
 const field=id=>{
  if(!fields.has(id))fields.set(id,element());
  return fields.get(id);
 };
 globalThis.document={getElementById:field,createElement:element};
 t.after(()=>{delete globalThis.document;});
 const render=setupPortOptions({saveMemo},action=>action());
 const memo=field('date-memo'),save=field('save-memo');
 const memos={[today]:'오늘 기록',[tomorrow]:'내일 기록'};
 const show=(date,day=today)=>render({date,today:day,options:{memos},dailyTasks:[]});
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
