import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DeveloperJournal} from '../editions/developer/developer-journal.js';
import {entryEvidence,focusReport,entryRecords,entryMeta} from '../editions/developer/entry-report.js';
import {createDeveloperTools} from '../editions/developer/developer-tools.js';
const now=Date.parse('2026-10-28T18:00:00+09:00'),job={key:'a'.repeat(64),site:'medigate',date:'2026-10-28',time:'18:00',slot:0,due:now-1000,deadline:now+90000};
function fixture(t,options){const dir=mkdtempSync(join(tmpdir(),'pc-entry-journal-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return {dir,journal:new DeveloperJournal(join(dir,'journal.json'),options)};}
test('detail diagnostics retain bounded counts and identity mode without page text or invalid values',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);
 journal.entry(job,'entry','inspect',{status:'target_missing',reason:'schedule_unmatched',identityMode:'official',detailHeadingCount:1,detailDateValues:0,detailStartValues:0,detailBoundaryMissing:1,detailDateMismatch:-1,detailInvalidFields:1001,pageText:'synthetic-private-page'},now+1);
 const record=journal.export(now+2).entryJournal.records[0],event=record.events.at(-1);
 assert.equal(event.identityMode,'official');assert.equal(event.detailHeadingCount,1);assert.equal(event.detailDateValues,0);assert.equal(event.detailBoundaryMissing,1);
 assert.equal(event.detailDateMismatch,undefined);assert.equal(event.detailInvalidFields,undefined);assert.doesNotMatch(JSON.stringify(record),/synthetic-private-page/);
});
test('a reservation observation cannot backfill a work start or historical build',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);journal.entry(job,'entry','reservation_observed',{status:'reserved'},now+1);
 const record=journal.export(now+2).entryJournal.records[0];assert.equal(record.events.length,1);assert.equal(record.events[0].stage,'reservation_observed');assert.equal(record.events[0].appVersion,undefined);assert.equal(entryEvidence(record).attemptRecorded,false);
});
test('strict entry output omits raw strings, internal references and coerced values',t=>{
 assert.equal(entryMeta({...job,date:[job.date]}),null);assert.equal(entryMeta({...job,time:[job.time]}),null);
 const {journal}=fixture(t);journal.setEnabled(true,now);journal.entry(job,'entry','inspect',{status:'PRIVATE',reason:'https://PRIVATE',attempted:'false',entryControls:'2',candidateCards:4,password:'PRIVATE',html:'<PRIVATE>',url:'https://PRIVATE',owner:'b'.repeat(32)},now+1);
 const output=JSON.stringify(journal.export(now+2)),row=journal.export(now+2).entryJournal.records[0].events[0];assert.equal(row.status,'unknown');assert.equal(row.reason,'unknown');assert.equal(row.attempted,undefined);assert.equal(row.entryControls,undefined);assert.equal(row.candidateCards,4);assert.doesNotMatch(output,/PRIVATE|reference|owner|password|html|https:/);assert.ok(!output.includes(job.key));
});
test('repeated unchanged inspections do not update timestamps or consume the limit',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);for(let i=1;i<80;i++)journal.entry(job,'entry','inspect',{status:'ambiguous',reason:'multiple_entry_controls',entryControls:2,elapsedMs:i},now+i);
 const row=journal.export(now+100).entryJournal.records[0];assert.equal(row.events.length,1);assert.equal(row.updatedAt,now+1);
});
test('all entry providers retain bounded title and redirect evidence without private values',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);
 for(const [i,site] of ['doctorville','medigate','intermd','bluepharm','keymedi','hmp','docple','whodadoc','dtalks'].entries()){
  journal.entry({...job,site,key:(i+1).toString(16).repeat(64)},'entry','inspect',{status:'target_missing',reason:'title_unmatched',titleCandidates:12,titleFormatMatches:1,titleContainsMatches:2,titleImageMatches:0,targetSource:'live_catalog',destinationKind:'unapproved_https',networkKind:'tls',url:'https://PRIVATE',title:'PRIVATE'},now+1);
 }
 const out=journal.export(now+2).entryJournal;assert.equal(out.recordCount,9);
 for(const r of out.records){assert.equal(r.events[0].titleCandidates,12);assert.equal(r.events[0].targetSource,'live_catalog');assert.equal(r.events[0].networkKind,'tls');}
 assert.doesNotMatch(JSON.stringify(out),/PRIVATE|https:|"title":|"url":/);
});
test('date-reading failures survive selected export as bounded counts without raw schedule text',t=>{
 const {dir,journal}=fixture(t);journal.setEnabled(true,now);
 journal.entry({...job,site:'doctorville'},'preflight','inspect',{status:'target_missing',reason:'scope_changed',catalogReference:'schedule_changed',dateMissingCards:2,dateMismatchCards:1,dateInvalidCards:0,dateConflictCards:0,startInvalidCards:1,startMismatchCards:0,sharedDateCards:0,rawDate:'PRIVATE_DATE',rawTitle:'PRIVATE_TITLE',html:'PRIVATE_HTML'},now+1);
 const reopened=new DeveloperJournal(join(dir,'journal.json')),journalData=reopened.export(now+2).entryJournal,report=focusReport(journalData,journalData.records[0].executionId),row=JSON.parse(report).records[0].events[0];
 assert.equal(row.dateMissingCards,2);assert.equal(row.dateMismatchCards,1);assert.equal(row.startInvalidCards,1);assert.equal(row.reason,'scope_changed');assert.equal(row.catalogReference,'schedule_changed');assert.doesNotMatch(report,/PRIVATE|rawDate|rawTitle|html/);
 reopened.entry({...job,site:'doctorville'},'preflight','inspect',{dateMissingCards:'1',dateMismatchCards:-1,dateInvalidCards:1001,dateConflictCards:1.2},now+3);
 const bad=reopened.export(now+4).entryJournal.records[0].events.at(-1);for(const field of ['dateMissingCards','dateMismatchCards','dateInvalidCards','dateConflictCards'])assert.equal(bad[field],undefined);
});
test('click request, local response, navigation and manual report never prove arrival or credit',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);for(const [i,phase] of ['work_started','click_requested','click_response','navigation_observed','work_finished','state_observed'].entries())journal.entry(job,'entry',phase,{status:phase==='state_observed'?'manual_clicked':'clicked',attempted:true,navigationObserved:true},now+i+1);
 const row=journal.export(now+20).entryJournal.records[0],report=JSON.parse(focusReport(journal.export(now+20).entryJournal,row.executionId));assert.equal(report.evidence.attemptRecorded,true);assert.equal(report.evidence.manualReported,true);assert.equal(report.limits.arrivalVerified,false);assert.equal(report.limits.attendanceVerified,false);
});
test('new retry work owns its result; missing terminal has unknown cause',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);journal.entry(job,'entry','work_started',{status:'running'},now+1);journal.entry(job,'entry','work_finished',{status:'ambiguous',reason:'duplicate_target'},now+2);journal.entry(job,'entry','work_started',{status:'running'},now+3);
 const row=journal.export(now+4).entryJournal.records[0],e=entryEvidence(row);assert.equal(e.status,'running');assert.equal(e.reason,'unknown');assert.equal(e.terminalRecorded,false);assert.equal(row.events.at(-1).attemptIndex,2);
});
test('bounded focus reports keep at most 64 slots and 48 events with explicit omissions',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);
 for(let i=0;i<68;i++)journal.entry({...job,key:i.toString(16).padStart(64,'0')},'entry','reservation_observed',{status:'reserved'},now+i+1);
 for(let i=0;i<60;i++)journal.entry(job,'entry','inspect',{status:i%2?'ready':'ambiguous'},now+100+i);
 const output=journal.export(now+200).entryJournal,row=output.records.at(-1);assert.equal(output.recordCount,64);assert.equal(row.events.length,48);assert.equal(row.droppedEvents,12);assert.ok(Buffer.byteLength(JSON.stringify(output))<270000);
});
test('diagnostic writes and deletion cannot create execution permission',t=>{
 const {journal}=fixture(t,{commit(){throw Error('disk full');}});assert.equal(journal.setEnabled(true,now),false);assert.doesNotThrow(()=>journal.entry(job,'entry','click_requested',{attempted:true},now+1));assert.equal(journal.export(now+2).entryJournal.recordCount,0);
});
test('selected preview is frozen; revoke blocks old callbacks and all focus export',async t=>{
 const {dir}=fixture(t),handlers=new Map(),saved=[],copied=[];const tools=createDeveloperTools({directory:dir,register:(name,fn)=>handlers.set(name,fn),save:async(_name,text,valid)=>{if(valid&&!valid())return {ok:false};saved.push(text);return {ok:true};},copy:text=>copied.push(text),notify(){},policy:{},edition:{appId:'synthetic',id:'developer'},version:'0.1.0-preview.21',snapshot:()=>({})});tools.register();
 const call=(name,...args)=>handlers.get('pc-dev:'+name)(...args);assert.equal((await call('entry-copy')).ok,false);assert.equal((await call('entry-save')).ok,false);assert.equal(call('enabled',true).ok,true);
 const old=tools.traceEntry(job,'entry');old.event('inspect',{status:'ready'});
 const records=call('entry-list').records;const preview=call('entry-preview',records[0].executionId);assert.equal(preview.ok,true);old.event('click_requested',{attempted:true});assert.equal((await call('entry-save',preview.token)).ok,true);await call('entry-copy',preview.token);assert.equal(saved[0],preview.text);assert.equal(copied[0],preview.text);assert.equal(JSON.parse(saved[0]).records.length,1);
 assert.equal(call('enabled',false).ok,true);assert.equal((await call('entry-copy',preview.token)).ok,false);assert.equal(call('entry-preview',records[0].executionId).ok,false);call('enabled',true);old.event('click_response',{status:'clicked'});old.finish({status:'clicked'});assert.equal(call('entry-list').records.length,0);
 const fresh=tools.traceEntry(job,'entry');fresh.event('inspect',{status:'ready'});call('clear');assert.equal(call('entry-list').records.length,0);assert.doesNotMatch(readFileSync(join(dir,'developer-diagnostics-v1.json'),'utf8'),/executionId/);
});
test('an untrusted stored UUID cannot merge another reservation into selected output',()=>{
 const base={area:'entry',reference:job.key,site:job.site,date:job.date,time:job.time,slot:0,entryKind:'entry',executionId:'00000000-0000-4000-8000-000000000001',phase:'inspect',at:now,status:'ready'};
 const output=entryRecords([base,{...base,reference:'b'.repeat(64),status:'clicked',at:now+1},{...base,site:'doctorville',status:'clicked',at:now+2}]);assert.equal(output.recordCount,1);assert.equal(output.records[0].events.length,1);assert.equal(output.records[0].events[0].status,'ready');
});
for(const change of ['off','clear and restart','expire','prune','unchanged'])test('pending developer reports respect recording scope on '+change,async t=>{
 const {dir}=fixture(t),handlers=new Map(),written=[],copied=[],choice=Promise.withResolvers();
 let time=now;
 t.mock.method(Date,'now',()=>time);
 const tools=createDeveloperTools({directory:dir,register:(name,fn)=>handlers.set(name,fn),
  async save(_name,payload,valid){await choice.promise;if(valid&&!valid())return {ok:false};written.push(payload);return {ok:true};},
  copy:text=>copied.push(text),notify(){},edition:{id:'developer'},snapshot:()=>({})});
 tools.register();
 const call=(name,...args)=>handlers.get('pc-dev:'+name)(...args);
 call('enabled',true);
 if(change==='expire')time+=7*86400000-1000;
 tools.traceEntry(job,'entry').finish({status:'clicked'});
 if(change==='prune')time=Date.parse('2026-11-03T23:59:59+09:00');
 const id=call('entry-list').records[0].executionId,entry=call('entry-preview',id);
 assert.equal(entry.ok,true);
 const pending=call('export'),focused=call('entry-save',entry.token);
 if(change==='off')call('enabled',false);
 if(change==='clear and restart'){call('clear');call('enabled',true);}
 time+=2000;
 choice.resolve();
 const allowed=change==='unchanged';
 assert.equal((await pending).ok,allowed);
 assert.equal((await focused).ok,allowed);
 assert.equal((await call('entry-copy',entry.token)).ok,allowed);
 assert.equal(copied.length,Number(allowed));
 assert.equal(written.length,allowed?2:0);
 assert.equal((await call('export')).ok,true);
 assert.equal(JSON.stringify(written.at(-1)).includes(id),allowed);
});
test('ordinary developer error reports include the same bounded entry journal only while opted in',t=>{
 const {dir}=fixture(t),handlers=new Map();const tools=createDeveloperTools({directory:dir,register:(n,fn)=>handlers.set(n,fn),notify(){},edition:{id:'developer'},version:'0.1.0-preview.25'});tools.register();
 assert.deepEqual(tools.reportDetails(),{});handlers.get('pc-dev:enabled')(true);
 tools.traceEntry(job,'preflight').event('inspect',{status:'target_missing',dateMissingCards:2,targetSource:'catalog',url:'https://PRIVATE',rawDate:'PRIVATE_DATE'});
 const data=tools.reportDetails();assert.equal(data.entryJournal.records[0].events.at(-1).dateMissingCards,2);assert.equal(data.entryJournal.records[0].events.at(-1).targetSource,'catalog');assert.doesNotMatch(JSON.stringify(data),/PRIVATE|https:|rawDate|owner|reference/);
 handlers.get('pc-dev:enabled')(false);assert.deepEqual(tools.reportDetails(),{});
});
test('clearing developer diagnostics retires validation details and late callbacks but keeps ordinary wait evidence',t=>{
 const {dir}=fixture(t),handlers=new Map();
 const tools=createDeveloperTools({directory:dir,register:(name,fn)=>handlers.set(name,fn),notify(){}});
 tools.register();
 const trace={closedAt:0,firstSite429:{status:429}},controller=new AbortController();
 const subscribe=()=>tools.observeValidation(trace,controller.signal);
 assert.equal(subscribe(),undefined);
 handlers.get('pc-dev:enabled')(true);
 const late=subscribe();
 for(let line=1;line<=7;line++)late({kind:'request',line});
 late({kind:'response_429',line:8});
 const active=tools.validationReport(trace);
 assert.deepEqual(active.initiatorCandidates.map(e=>e.line),[2,3,4,5,6,7]);
 assert.equal(active.firstConfirmedInitiator.line,8);
 assert.equal(trace.firstConfirmedInitiator,undefined);
 handlers.get('pc-dev:clear')();
 handlers.get('pc-dev:enabled')(true);
 late({kind:'response_429',line:9});
 assert.deepEqual(tools.validationReport(trace),{closedAt:0,firstSite429:{status:429}});
 const current=subscribe();
 current({kind:'request',line:10});controller.abort();current({kind:'request',line:11});
 late({kind:'request',line:12});
 assert.deepEqual(tools.validationReport(trace).initiatorCandidates.map(e=>e.line),[10]);
});
test('schedule verification keeps its original execution identity and exports only bounded clock evidence',t=>{
 const {journal}=fixture(t);journal.setEnabled(true,now);
 journal.entry({...job,site:'doctorville'},'prepare','schedule_updated',{status:'reserved',reason:'scope_changed',oldTime:'12:20',confirmedTime:'12:45',url:'https://PRIVATE/',html:'PRIVATE'},now+1);
 const r=journal.export(now+2).entryJournal.records[0];assert.equal(r.time,job.time);assert.equal(r.events[0].oldTime,'12:20');assert.equal(r.events[0].confirmedTime,'12:45');assert.doesNotMatch(JSON.stringify(r),/PRIVATE|https:|html/);
 journal.entry({...job,site:'doctorville'},'prepare','schedule_updated',{oldTime:'25:00',confirmedTime:'PRIVATE'},now+3);
 const bad=journal.export(now+4).entryJournal.records[0].events.at(-1);assert.equal(bad.oldTime,undefined);assert.equal(bad.confirmedTime,undefined);
});
