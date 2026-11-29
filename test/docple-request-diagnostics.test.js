import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeDocpleRequest} from '../src/docple-request-diagnostics.js';

const origin='https://docple-plus.com';
const describe=(path,method='POST',type='xhr')=>describeDocpleRequest(origin+path,method,type);

test('Docple diagnostics name only known operations with their observed methods',()=>{
  for(const [path,method,operation] of [
    ['/api/season2/auth/login','POST','login'],
    ['/api/season2/auth/token/refresh','POST','session_refresh'],
    ['/api/log/pageLogInsert','POST','page_view'],
    ['/api/season2/webinar/list','GET','catalog'],
    ['/api/season2/mission/attendance/calendar','GET','attendance']
  ]){
    assert.deepEqual(describe(path+'?private=value#token',method,'fetch'),{host:'main',operation});
    assert.equal(describe(path,method==='POST'?'GET':'POST').operation,'other_api');
  }
  assert.deepEqual(describe('/auth/login?redirect=private','GET','mainFrame'),{host:'main',operation:'login_document'});
  assert.deepEqual(describe('/profile/name','GET','mainFrame'),{host:'main',operation:'other_document'});
  assert.deepEqual(describe('/log/my-secret'),{host:'main',operation:'other_request'});
});

test('Docple diagnostics discard private values before deriving an API route code',()=>{
  const expected=describe('/api/season2/member/anonymous?token=never-log#private');
  assert.match(expected.routeCode,/^v1-[a-f0-9]{16}$/);
  for(const value of ['unlistedname','12345','my-secret','%ED%85%8C%EC%8A%A4%ED%8A%B8','c9d3645d-b70c-4d4b-a607-000000000000']){
    assert.deepEqual(describe('/api/season2/member/'+value+'?email=private#secret'),expected);
  }
  assert.notEqual(describe('/api/season2/profile/other').routeCode,expected.routeCode);
  assert.deepEqual(describe('/api/private/unlistedname'),{host:'main',operation:'other_api'});
  assert.deepEqual(describe('/api//private'),{host:'main',operation:'other_api'});
  assert.deepEqual(describe('/api/'+'member/'.repeat(9)+'private'),{host:'main',operation:'other_api'});
});

test('Docple diagnostics exclude other origins, URL credentials and unrelated resources',()=>{
  for(const raw of ['invalid','http://docple-plus.com/api/private','blob:https://docple-plus.com/private','https://docple-plus.com.example/api/private',
    'https://docple-plus.com:8443/api/private','https://user:password@docple-plus.com/api/private']){
    assert.equal(describeDocpleRequest(raw,'POST','xhr'),null);
  }
  const www='https://www.docple-plus.com';
  assert.deepEqual(describeDocpleRequest(www+'/auth/login','GET','mainFrame'),{host:'www',operation:'other_document'});
  assert.equal(describeDocpleRequest(www+'/api/season2/auth/login','POST','xhr').operation,'other_api');
  assert.equal(describeDocpleRequest(www+'/api/season2/webinar/list','GET','xhr').host,'www');
  assert.equal(describeDocpleRequest(www+'/api/season2/webinar/list','GET','xhr').operation,'other_api');
  for(const type of ['subFrame','image','script','media','other']){
    assert.equal(describe('/api/season2/auth/login','POST',type),null);
  }
});

import {DocpleRequestInitiators} from '../src/docple-request-initiator.js';

test('Docple diagnostic stack correlates a 429 to its own first-party POST and static chunk',()=>{
  const records=new DocpleRequestInitiators();
  const chunk=origin+'/_next/static/chunks/1234-abcdabcdabcdabcd.js?private=value';
  const request=(requestId,url,script=chunk)=>records.observe('Network.requestWillBeSent',{requestId,type:'XHR',
    request:{method:'POST',url:origin+url},initiator:{type:'script',stack:{callFrames:[{url:script,lineNumber:3,columnNumber:50}]}}});
  const response=(requestId,status,other={})=>records.observe('Network.responseReceived',{requestId,response:{status,...other}});
  assert.equal(request('1','/api/season2/auth/login').kind,'request');
  const candidate=request('2','/api/season2/auth/token/refresh');
  assert.equal(response('1',204),null);
  const detail=response('2',429);
  assert.deepEqual(detail,{...candidate,kind:'response_429'});
  assert.equal(detail.operation,'session_refresh');assert.match(detail.scriptCode,/^js1-[a-f0-9]{16}$/);
  assert.deepEqual(Object.keys(detail).sort(),['column','host','kind','line','operation','scriptCode']);
  assert.deepEqual([detail.line,detail.column],[3,50]);assert.equal(response('2',429),null);
  request('3','/api/season2/auth/login');request('3','/api/other',origin+'/private/user.js');assert.equal(response('3',429),null);
  request('4','/api/season2/auth/login');records.observe('Network.loadingFailed',{requestId:'4'});assert.equal(response('4',429),null);
  request('5','/api/season2/auth/login','https://foreign.example/_next/static/chunks/1234-abcdef78.js');assert.equal(response('5',429),null);
  request('6','/api/season2/auth/login');assert.equal(response('6',429,{fromServiceWorker:true}),null);
  const withCaller=records.observe('Network.requestWillBeSent',{requestId:'7',type:'Fetch',
    request:{method:'POST',url:origin+'/api/other'},initiator:{type:'script',stack:{callFrames:[
      {url:chunk,lineNumber:0,columnNumber:11},
      {url:origin+'/_next/static/chunks/pages/auth/login-abcd1234.js?private=value',lineNumber:0,columnNumber:42}
    ]}}});
  assert.match(withCaller.caller.scriptCode,/^js1-[a-f0-9]{16}$/);
  assert.notEqual(withCaller.caller.scriptCode,withCaller.scriptCode);
  assert.deepEqual([withCaller.caller.line,withCaller.caller.column],[0,42]);
});

import {enableObservedNetwork} from '../src/hidden-resources.js';

test('observers of one webContents share one network enable, and a later owner may retry a failure',async()=>{
  let count=0;
  const contents={debugger:{sendCommand(command,options){
    assert.equal(command,'Network.enable');assert.deepEqual(options,{maxPostDataSize:0});
    return ++count===1?Promise.reject(Error('unavailable')):Promise.resolve({});
  }}};
  const first=enableObservedNetwork(contents);
  assert.equal(enableObservedNetwork(contents),first);
  await assert.rejects(first,/unavailable/);
  await enableObservedNetwork(contents);await enableObservedNetwork(contents);assert.equal(count,2);
});
