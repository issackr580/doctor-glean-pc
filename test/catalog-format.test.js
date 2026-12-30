import test from 'node:test';
import assert from 'node:assert/strict';
import {formatPcSchedule} from '../src/catalog-format.js';
import {sanitiseResult} from '../src/catalog-store.js';
const date='2026-10-26';
test('copy includes only selected sites and never certifies failed empty pages',()=>{
 const text=formatPcSchedule(date,['doctorville'],{doctorville:{status:'login',coverage:false,events:[]}});
 assert.match(text,/미확인: 닥터빌/);assert.doesNotMatch(text,/한미|^조건에 맞는 강의 없음$|^강의 없음:/m);
});
test('compact schedule retains Hanmi grouping and manual registration status',()=>{
 const result={hmp:{status:'review',coverage:false,events:[
  {site:'hmp',date,time:'13:10',title:'미신청 강의',registrationStatus:'not_registered'},
  {site:'hmp',date,time:'13:10',title:'신청 강의',registrationStatus:'registered'},
 ]}};
 const text=formatPcSchedule(date,['hmp'],result);assert.match(text,/1310 한미\n/);assert.doesNotMatch(text,/한미2|미신청/);
});
test('Hanmi registration wins for same-title lectures in the same slot in either order',()=>{
 const lecture=(id,registrationStatus)=>({site:'hmp',date,time:'13:10',title:'같은 제목',id,registrationStatus,
  lectureIdentity:{schemaVersion:1,kind:'schedule',source:'hmp_go_detail',id}});
 const a=lecture('101','not_registered'),b=lecture('102','registered');
 for(const events of [[a,b],[b,a]]){
  const hmp=sanitiseResult('hmp',date,{status:'review',events});
  assert.equal(hmp.events.length,2);
  assert.match(formatPcSchedule(date,['hmp'],{hmp}),/^1310 한미$/m);
 }
});
test('a single Hanmi lecture keeps its listed start in the copied schedule',()=>{
 const hmp=sanitiseResult('hmp',date,{status:'ok',coverage:true,events:[
  {site:'hmp',date,time:'12:40',title:'점심 강의',registrationStatus:'not_registered'},
 ]});
 assert.equal(formatPcSchedule(date,['hmp'],{hmp}),'$ 10/26 월 $\n\n1240 한미(미신청)\n\n확인 완료 1/1\n조회 완료 1곳');
});
test('Hanmi registration and ended status apply only to the exact start shown on the agenda',()=>{
 const lecture=(time,registrationStatus,lectureEnded=false)=>({site:'hmp',date,time,title:'합성 강의',registrationStatus,lectureEnded});
 const hmp=sanitiseResult('hmp',date,{status:'ok',coverage:true,events:[
  lecture('12:40','registered',true),lecture('13:40','not_registered'),
  lecture('15:00','registered'),lecture('15:01','closed'),
  lecture('17:50','not_registered',true),lecture('18:20','unknown'),
 ]});
 const doctorville=sanitiseResult('doctorville',date,{status:'ok',coverage:true,events:[
  {site:'doctorville',date,time:'13:40',title:'같은 시각 강의'},
 ]});
 assert.equal(formatPcSchedule(date,['hmp','doctorville'],{hmp,doctorville}),[
  '$ 10/26 월 $','','1240 한미','1340 닥빌 한미(미신청)','1500 한미','1501 한미(신청마감)',
  '1750 한미','1820 한미(신청 상태 미확인)','','확인 완료 2/2','조회 완료 2곳',
 ].join('\n'));
});
test('stale lecture rows remain visible with an explicit saved-list warning',()=>{
 const result={doctorville:{status:'login',coverage:false,stale:true,events:[{site:'doctorville',date,time:'13:00',title:'저장 강의'}]}};
 const text=formatPcSchedule(date,['doctorville'],result);assert.match(text,/1300 닥빌/);assert.match(text,/저장된 목록: 닥터빌/);assert.match(text,/확인 완료 0\/1/);
});
test('the copied schedule distinguishes checked dates and current lists from unread or failed sites',()=>{
 const text=formatPcSchedule(date,['doctorville','hmp','whodadoc'],{doctorville:{status:'review',reason:'list_unconfirmed',coverage:true,scope:'list_checked',events:[]},hmp:{status:'review',reason:'list_unconfirmed',coverage:false,scope:'current_list_checked',events:[]},whodadoc:{status:'login',coverage:false,events:[]}});
 assert.match(text,/목록·날짜 확인 1곳.*현재 목록만 확인 1곳.*계정 확인 필요 1곳/);
 assert.match(text,/범위 확인: 닥터빌/);assert.match(text,/미확인: 후다닥/);assert.doesNotMatch(text,/미확인: 닥터빌/);
});

test('share answer only for a verified same-day result, including after participation',()=>{
 const now=Date.parse(date+'T23:59:59+09:00');
 const quiz={checkedAt:now-1000,status:'pending',reason:'api_read_only_ready',answers:[1,3,2]};
 const copy=(q=quiz,when=now,day=date)=>formatPcSchedule(day,['doctorville'],{},q,when);
 assert.ok(copy().startsWith('닥터빌 퀴즈 정답 1, 3, 2\n\n$ '));
 assert.ok(copy({...quiz,status:'complete',reason:'already_participated'}).startsWith('닥터빌 퀴즈 정답'));
 for(const bad of [{checkedAt:now-86400000},{status:'unknown'},{reason:'wrong'},{answers:[0]},{answers:[]},{answers:['1']}]){
  assert.doesNotMatch(copy({...quiz,...bad}),/퀴즈/);
 }
 assert.doesNotMatch(copy(quiz,now+1000),/퀴즈/);
 assert.doesNotMatch(copy(quiz,now+1000,'2026-10-27'),/퀴즈/);
 assert.doesNotMatch(copy(quiz,now,'2026-10-27'),/퀴즈/);
});
