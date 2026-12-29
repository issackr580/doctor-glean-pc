import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ReportPreview,writeReportFile} from '../src/report-preview.js';
import {setupReports} from '../ui/report-view.js';

function controls(t,overrides={}){
 const fields=new Map(),messages=[],preview=new ReportPreview();
 function field(id){
  if(!fields.has(id))fields.set(id,{disabled:false,open:false,value:'',textContent:'',
   showModal(){this.open=true;},close(){this.open=false;},
   addEventListener(name,listener){this['on'+name]=listener;}});
  return fields.get(id);
 }
 globalThis.document={getElementById:field};
 t.after(()=>{delete globalThis.document;});
 let sequence=0;
 setupReports({previewReport:async()=>preview.freeze('모의 보고서 '+ ++sequence),
  dismissReport:async token=>preview.dismiss(token),...overrides},message=>messages.push(message));
 return {field,preview,messages,open:()=>field('report').onclick(),dialog:field('report-dialog'),
  text:field('report-preview'),save:field('report-save'),copy:field('report-copy'),status:field('report-status')};
}

test('old save and close events cannot empty or close a new report',async t=>{
 const pending=Promise.withResolvers(),writes=[];
 const {field,preview,messages,open,dialog,text,save}=controls(t,{
  exportReport:token=>{writes.push(preview.text(token));return pending.promise;},
 });
 await open();
 const first=save.onclick();
 field('report-close').onclick();
 const closedText=text.value;
 await open();
 try{dialog.onclose?.();}finally{pending.resolve({ok:true});await first;}
 assert.equal(dialog.open,true);
 assert.equal(text.value,'모의 보고서 2');
 assert.equal(closedText,'');
 assert.deepEqual(writes,['모의 보고서 1']);
 assert.deepEqual(messages,[]);
 dialog.oncancel({preventDefault(){}});
 assert.equal(dialog.open,false);
 assert.equal(text.value,'');
 assert.equal(preview.current,null);
});

test('the report has one active action, displays cancellation, and permits retry after write failure',async t=>{
 const pending=Promise.withResolvers();let attempts=0,copies=0;
 const {open,dialog,text,save,copy,status,messages}=controls(t,{
  exportReport:async()=>{
   if(++attempts===1)return pending.promise;
   if(attempts===2)throw Error('synthetic');
   return {ok:true};
  },copyReport:async()=>{copies++;return {ok:true};},
 });
 await open();
 const first=save.onclick(),duplicate=save.onclick(),other=copy.onclick();
 const locked=copy.disabled&&save.disabled;
 pending.resolve({ok:true,cancelled:true});await Promise.all([first,duplicate,other]);
 assert.deepEqual([attempts,copies,locked],[1,0,true]);
 assert.match(status.textContent,/취소/);
 await save.onclick();
 assert.match(status.textContent,/저장하지 못했어요/);
 assert.ok(dialog.open&&!save.disabled&&!copy.disabled);
 await save.onclick();
 assert.ok(!dialog.open&&!text.value);
 assert.match(messages.at(-1),/저장했어요/);
});

test('a failed clipboard copy and an expired report require different recovery steps',async t=>{
 let tries=0;
 const {open,dialog,copy,status,save}=controls(t,{copyReport:async()=>{
  if(++tries===1)return {ok:false,reason:'copy_failed'};
  if(tries===2)return {ok:true};
  return {ok:false,reason:'preview_expired'};
 }});
 await open();
 await copy.onclick();assert.match(status.textContent,/복사하지 못했어요/);
 await copy.onclick();assert.match(status.textContent,/복사했어요/);
 await copy.onclick();assert.match(status.textContent,/다시 열어/);
 assert.ok(dialog.open&&save.disabled&&copy.disabled);
});

test('discarding an old token leaves newer frozen bytes intact and expiry drops the stored text',()=>{
 let now=5000;
 const preview=new ReportPreview({now:()=>now});
 const old=preview.freeze('old'),current=preview.freeze('current');
 assert.equal(preview.dismiss(old.token),false);
 assert.equal(preview.text(current.token),'current');
 now+=600001;
 assert.equal(preview.text(current.token),null);
 assert.equal(preview.current,null);
});

test('an export revoked during writing leaves the previous file and no staging data',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'pc-exports-')),file=join(folder,'보고서.txt');
 t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const preview=new ReportPreview(),{token,text}=preview.freeze('새 합성 보고서\n');
 writeFileSync(file,'earlier');
 const saving=writeReportFile(file,text,()=>preview.text(token)!==null);
 preview.dismiss(token);
 assert.equal(await saving,false);
 assert.equal(readFileSync(file,'utf8'),'earlier');
 assert.deepEqual(readdirSync(folder),['보고서.txt']);
 assert.equal(await writeReportFile(file,text),true);
 assert.equal(readFileSync(file,'utf8'),text);
 assert.deepEqual(readdirSync(folder),['보고서.txt']);
});

test('an unreplaceable destination is left intact and a failed export removes temporary data',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'pc-exports-')),destination=join(folder,'existing');
 t.after(()=>rmSync(folder,{recursive:true,force:true}));
 mkdirSync(destination);writeFileSync(join(destination,'prior.txt'),'prior');
 await assert.rejects(writeReportFile(destination,'synthetic'));
 assert.deepEqual(readdirSync(folder),['existing']);
 assert.equal(readFileSync(join(destination,'prior.txt'),'utf8'),'prior');
});
