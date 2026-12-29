import test from 'node:test';
import assert from 'node:assert/strict';
import {resultGroup,siteLabel,collectionSummary} from '../src/catalog-presentation.js';
const partial=count=>({status:'review',reason:'list_unconfirmed',coverage:false,stale:false,events:Array(count).fill({})});
test('the reported eight sites are split into six partial reads and two failures',()=>{
 const results={doctorville:partial(4),hmp:partial(2),medigate:partial(1),intermd:partial(0),ckd:partial(0),bluepharm:partial(0),keymedi:{status:'ok',coverage:true,events:[{}]},whodadoc:{status:'review',reason:'network_error',events:[]},dtalks:{status:'review',reason:'network_error',events:[]}};
 assert.equal(collectionSummary(results,Object.keys(results)),'조회 완료 1곳 · 전체 범위 미확인 6곳 · 조회 실패 2곳');
 assert.match(siteLabel(results.doctorville),/강의 4개 조회됨/);
 assert.doesNotMatch(siteLabel(results.intermd),/강의 없음|로그인 필요/);
});
test('a stale cached list cannot become a current complete result',()=>{
 const stale={status:'login',reason:'login_required',coverage:false,stale:true,events:[{}]};
 assert.equal(resultGroup(stale),'login');assert.match(siteLabel(stale),/저장된 목록.*로그인/);
 assert.equal(resultGroup({status:'ok',reason:'list_read',coverage:true,stale:true,events:[{}]}),'partial');
});
test('detailed connection failures and entry interruptions keep the stored-list warning',()=>{
 for(const [reason,detail] of [['network_error','사이트 주소에 연결하지 못했어요.'],['entry_priority','자동 입장을 먼저 확인한 뒤 조회를 이어가요.']]){
  const row={...partial(1),reason,inspection:{failure:'dns_error'}};
  assert.equal(siteLabel(row),detail);
  assert.equal(siteLabel({...row,stale:true}),'저장된 목록 · '+detail);
 }
});
test('only selected sites contribute to the summary and a manual window stays actionable',()=>{
 assert.equal(collectionSummary({hmp:{status:'busy',events:[]}},['hmp']),'사이트 창 열림 1곳');
 assert.equal(collectionSummary({},['doctorville']),'미조회 1곳');
});
test('an engine review with checked list evidence is distinguished from an unconfirmed list',()=>{
 const read={...partial(4),coverage:true,scope:'list_checked'};
 assert.equal(resultGroup(read),'read');assert.match(siteLabel(read),/현재 목록 끝 확인/);
 assert.equal(resultGroup({...read,scope:'unconfirmed'}),'partial');
 assert.equal(resultGroup({...read,coverage:false}),'partial');
});
test('only the observed current list is counted separately and its remaining controls stay visible',()=>{
 const row={...partial(3),scope:'current_list_checked',inspection:{continuationMore:1}};
 assert.equal(collectionSummary({hmp:row},['hmp']),'현재 목록만 확인 1곳');assert.match(siteLabel(row),/현재 목록만 확인.*전체 범위 미확인.*다음 목록 남음/);
 assert.equal(resultGroup({...row,stale:true}),'partial');
 assert.equal(resultGroup({...row,status:'login'}),'login');
});
test('a connection failure or cancelled scan cannot be hidden by previously collected current-list facts',()=>{
 for(const scope of ['current_list_checked','calendar_checked'])for(const reason of ['network_error','cancelled','time_limit','entry_priority']){
  const row={...partial(3),coverage:true,scope,reason};assert.equal(resultGroup(row),'failed');
  assert.doesNotMatch(collectionSummary({hmp:row},['hmp']),/목록만 확인|목록·날짜 확인/);
 }
});
