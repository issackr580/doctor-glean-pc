import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorkflowStore} from '../src/workflow-store.js';
import {automaticEntrySite} from '../src/entry-support.js';
import {setupPortOptions} from '../ui/port-options.js';
import {renderAutomation} from '../ui/automation-view.js';

function formFields(t){
 const fields=new Map();
 const element=()=>({children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}});
 const field=id=>{
  if(!fields.has(id))fields.set(id,element());
  return fields.get(id);
 };
 globalThis.document={getElementById:field,createElement:element,createTextNode:String};
 t.after(()=>{delete globalThis.document;});
 return field;
}

function controls(t){
 const field=formFields(t),writes=[];
 const save=keys=>{
  const {promise,resolve}=Promise.withResolvers();
  writes.push({keys,resolve});return promise;
 };
 const api={selectDaily:save,setEntrySites:save},perform=action=>action();
 const renderOptions=setupPortOptions(api,perform);
 const render=(dailyKeys,entrySites=[],storageUnavailable=false)=>{
  const state={today:'2026-12-29',date:'2026-12-29',paused:true,resume:{epoch:5,choices:[],active:[]},
   sites:['doctorville','keymedi','hmp','dtalks','docple','whodadoc'].map(id=>({id,name:id})),
   options:{memos:{},dailyKeys},dailyTasks:['doctorville:attendance','keymedi:attendance','hmp:capsule'].map(key=>({key,label:key})),
   automation:{entrySites,storageUnavailable,automaticEntrySites:entrySites.filter(automaticEntrySite),features:{},entries:[],daily:{},queuedDaily:[],today:{daily:{}}}};
  renderOptions(state);renderAutomation(state,api,perform);
 };
 const inputs=id=>field(id).children.map(label=>label.children[0]);
 const toggle=input=>{input.checked=!input.checked;return input.onchange();};
 return {render,inputs,toggle,writes,field};
}

function surveyControls(t){
 const field=formFields(t),writes=[];
 const initial={mode:'active',delay:60,reminder:true};
 const api={surveySettings(settings){
  const pending=Promise.withResolvers();
  writes.push({settings,...pending});return pending.promise;
 }};
 // The app refreshes state before perform returns, unless a refresh is already in flight.
 const render=setupPortOptions(api,async action=>{
  const reply=await action();
  if(reply.snapshot)show(reply.snapshot);
  return reply;
 });
 const show=surveySettings=>render({date:'2026-12-29',today:'2026-12-29',options:{memos:{},dailyKeys:[]},dailyTasks:[],automation:{surveySettings}});
 const mode=field('survey-mode'),delay=field('survey-delay'),reminder=field('survey-reminder');
 const read=()=>({mode:mode.value,delay:Number(delay.value),reminder:reminder.checked});
 show(initial);
 return {mode,delay,reminder,show,initial,read,writes};
}

for(const key of ['mode','reminder'])test('a stale redraw and a delay change cannot re-enable the survey '+key,async t=>{
 const {mode,reminder,delay,show,initial,read,writes}=surveyControls(t);
 if(key==='mode')mode.value='off';else reminder.checked=false;
 const first=(key==='mode'?mode:reminder).onchange();
 show(initial);
 delay.value='75';const second=delay.onchange();
 const requested={...initial,[key]:key==='mode'?'off':false,delay:75};
 assert.deepEqual(writes[1].settings,requested);
 writes[0].resolve({ok:false,snapshot:initial});await first;
 assert.deepEqual(read(),requested);
 writes[1].resolve({ok:true});await second;
 show(initial);
 assert.deepEqual(read(),requested);
 show(requested);
 assert.deepEqual(read(),requested);
 assert.equal(writes.length,2);
});

test('failed survey edits restore the last saved settings even when perform redraws before returning',async t=>{
 const {mode,delay,reminder,initial,read,writes}=surveyControls(t);
 mode.value='off';const first=mode.onchange();
 delay.value='90';const second=delay.onchange();
 const saved={...initial,mode:'off'};
 writes[0].resolve({ok:true,snapshot:saved});await first;
 assert.equal(delay.value,'90');
 writes[1].resolve({ok:false,snapshot:saved});await second;
 assert.deepEqual(read(),saved);
 reminder.checked=false;const third=reminder.onchange();
 writes[2].reject(Error('unavailable'));await assert.rejects(third,/unavailable/);
 assert.deepEqual(read(),saved);
});

test('a failed follow-up keeps the confirmed opt-out while the fresh survey state is queued',async t=>{
 const {mode,delay,show,initial,read,writes}=surveyControls(t);
 mode.value='off';const first=mode.onchange();
 delay.value='90';const second=delay.onchange();
 writes[0].resolve({ok:true});await first;
 show(initial);
 writes[1].resolve({ok:false});await second;
 assert.deepEqual(read(),{...initial,mode:'off'});
 show(writes[0].settings);
 show(initial);
 assert.deepEqual(read(),initial);
});

test('a late first survey reply cannot replace a newer confirmed opt-out',async t=>{
 const {mode,reminder,read,writes}=surveyControls(t);
 mode.value='off';const first=mode.onchange();
 reminder.checked=false;const second=reminder.onchange();
 writes[1].resolve({ok:true,snapshot:writes[1].settings});await second;
 writes[0].resolve({ok:true});await first;
 assert.deepEqual(read(),{mode:'off',delay:60,reminder:false});
});

test('a storage fault closes a pending resume choice and explains the recovery order',t=>{
 const {field,render}=controls(t);
 render([]);
 const dialog=field('resume-dialog');
 Object.assign(dialog,{open:true,dataset:{epoch:'5'},close(){this.open=false;}});
 render([],[],true);
 assert.equal(dialog.open,false);
 assert.equal(field('resume').disabled,true);
 assert.match(field('resume-summary').textContent,/전체 중지.*저장.*다시 열어/);
 render([]);
 assert.equal(field('resume').disabled,false);
 assert.doesNotMatch(field('resume-summary').textContent,/저장하지 못해/);
});

test('rapid daily changes keep both edits through a refresh and a late first reply',async t=>{
 const {render,inputs,toggle,writes}=controls(t);
 const original=['doctorville:attendance','keymedi:attendance'];
 render(original);
 const [doctor,,hmp]=inputs('daily-selection');
 const first=toggle(doctor),second=toggle(hmp);
 assert.deepEqual(writes.map(w=>w.keys),[['keymedi:attendance'],['keymedi:attendance','hmp:capsule']]);
 writes[0].resolve({ok:true});await first;
 render(writes[0].keys);
 assert.deepEqual(inputs('daily-selection').map(input=>input.checked),[false,true,true]);
 writes[1].resolve({ok:false});await second;
 render(writes[0].keys);
 assert.deepEqual(inputs('daily-selection').map(input=>input.checked),[false,true,false]);
});

test('unchecking two entry sites rapidly clears both without changing retired selections',async t=>{
 const {render,inputs,toggle,writes}=controls(t);
 const dir=mkdtempSync(join(tmpdir(),'pc-entry-checkboxes-')),file=join(dir,'workflows-v1.json');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const store=new WorkflowStore(file),retired=['dtalks','docple','whodadoc'];
 store.setEntrySites(['doctorville','keymedi',...retired]);
 render([],store.entrySites());
 const [doctor,keymedi,,...inactive]=inputs('entry-sites');
 assert.ok(inactive.length===3&&inactive.every(input=>input.disabled&&!input.checked));
 const first=toggle(doctor),second=toggle(keymedi);
 assert.deepEqual(writes.map(w=>w.keys),[['keymedi'],[]]);
 for(const {keys,resolve} of writes){store.setEntrySites(keys);resolve({ok:true});}
 await Promise.all([first,second]);
 assert.deepEqual(new WorkflowStore(file).entrySites(),retired);
});
