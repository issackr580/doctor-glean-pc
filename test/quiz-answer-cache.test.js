import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorkflowStore} from '../src/workflow-store.js';
import {kstInstant} from '../src/schedule.js';

const day='2026-12-15',stamp=kstInstant(day,'23:59:58');
const ready={status:'pending',reason:'api_read_only_ready',answers:[2,3],submitted:false};

function setup(t){
 const root=mkdtempSync(join(tmpdir(),'pc-answer-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'workflows-v1.json');
 let now=stamp;
 return {file,cache:join(root,'doctorville-quiz-answer-v1.json'),advance:ms=>{now+=ms;},open:()=>new WorkflowStore(file,{now:()=>now})};
}

test('only confirmed current KST answers survive restart and same-day manual completion, outside legacy receipts and diagnostics',t=>{
 const s=setup(t),store=s.open();
 store.record(day,'quizAuto',ready,stamp);
 assert.deepEqual(store.day().quizAuto.answers,[2,3]);
 assert.doesNotMatch(readFileSync(s.file,'utf8'),/answers/);
 const restored=s.open();
 assert.deepEqual(restored.day().quizAuto.answers,[2,3]);
 assert.doesNotMatch(JSON.stringify(restored.diagnostics()),/answers/);
 s.advance(1000);
 restored.record(day,'quizAuto',{status:'complete',reason:'already_participated'},stamp+1000);
 assert.deepEqual(s.open().day().quizAuto.answers,[2,3]);
 s.advance(1000);
 assert.equal(restored.day().quizAuto,undefined);
 assert.equal(restored.day(day).quizAuto.answers,undefined);
 assert.equal(s.open().day(day).quizAuto.answers,undefined);
});

test('missing, unrelated and malformed quiz cache cannot inject an answer or invalidate settings',t=>{
 const s=setup(t),store=s.open();
 store.setFeature('entry',true);
 store.record(day,'quizAuto',{...ready,answers:[0,11]},stamp);
 assert.equal(store.day().quizAuto.answers,undefined);
 for(const invalid of [{date:'2026-12-14'},{checkedAt:stamp-1},{answers:[1,'3']},{answers:[10,0]},{answers:Array(21).fill(1)}]){
  writeFileSync(s.cache,JSON.stringify({date:day,version:1,checkedAt:stamp,answers:[1,2],...invalid}));
  const reopened=s.open();
  assert.equal(reopened.features().entry,true);
  assert.equal(reopened.day().quizAuto.answers,undefined);
 }
});
