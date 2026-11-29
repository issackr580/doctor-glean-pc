import test from 'node:test';
import assert from 'node:assert/strict';
import {isDocpleMonitoringRequest,isDocpleMonitoringUrl,docpleMonitoringQuota,docpleMonitoringFallbackUntil} from '../src/docple-monitoring-quota.js';

const path='https://docple-plus.com/monitoring';
const now=Date.UTC(2026,10,29);
const details={url:path+'?o=123&p=456',method:'POST',resourceType:'xhr',statusCode:429};
const classify=(quotas,retry,overrides={})=>docpleMonitoringQuota({...details,responseHeaders:{
  'X-Sentry-Rate-Limits':quotas,...(retry===undefined?{}:{'Retry-After':retry})
},...overrides},now);

test('only the observed SDK transport can establish a Docple monitoring quota',()=>{
  for(const query of ['?o=1&p=2','?o=1&p=2&r=de']){
    assert.equal(isDocpleMonitoringRequest({...details,url:path+query,resourceType:'fetch'}),true);
  }
  for(const query of ['', '?unknown=1','?o=1&p=2&account=x','?o=1&o=2&p=3','?p=1&o=2',
    '?o=1&p=x','?o=%31&p=2','?o=1&p=2&r=USA','?o=1&p=2#private','?o=1&p=2\n']){
    assert.equal(isDocpleMonitoringRequest({...details,url:path+query}),false);
    assert.equal(isDocpleMonitoringUrl(path+query),true);
  }
  for(const url of ['https://www.docple-plus.com/monitoring','http://docple-plus.com/monitoring',
    'https://docple-plus.com:4545/monitoring','https://name@docple-plus.com/monitoring',
    'https://docple-plus.com/api/season2/auth/login',path+'/',path+'-test']){
    assert.equal(isDocpleMonitoringUrl(url),false);
    assert.equal(isDocpleMonitoringRequest({...details,url:url+'?o=1&p=2'}),false);
  }
  for(const overrides of [{method:'GET'},{resourceType:'mainFrame'},{resourceType:'other'},
    {statusCode:403},{statusCode:503},{fromCache:true}]){
    assert.equal(classify('60:error:organization',undefined,overrides),null);
  }
});

test('combine validated Sentry quotas and Retry-After without shortening any deadline',()=>{
  assert.deepEqual(classify(['2.0001:error;transaction:key:rate_limit','1:session:project'],['1']),{until:now+2001});
  assert.deepEqual(classify('60::organization:quota_exceeded, 90:metric_bucket:key::custom;spans','20'),{until:now+90000});
  assert.deepEqual(classify('60:::',new Date(now+120000).toUTCString()),{until:now+120000});
  assert.deepEqual(classify('60::organization','3600'),{until:now+3600000});
  assert.equal(classify('0::key',undefined),null);
  assert.equal(classify('0::key','60'),null);
  assert.deepEqual(classify('1::key',['30',new Date(now+75000).toUTCString(),'45']),{until:now+75000});
  assert.deepEqual(classify('999999999999999999999::key'),{until:Number.MAX_SAFE_INTEGER});
});

test('keep unproved, generic and malformed telemetry responses under the general site policy',()=>{
  for(const value of [undefined,[],{},'', '60','60:error','garbage','60:error:unfamiliar',
    '60:error:organization, broken','60:error:organization,','-1::key','NaN::key','1e3::key',
    '60:a b:key','60:a:::\r\n','60:a::bad/reason','60:a:organization::::']){
    assert.equal(classify(value,'60'),null);
  }
  for(const value of ['',[],{},'1.5','broken','-20','Wed, 35 Nov 2026 00:00:00 GMT']){
    assert.equal(classify('60:error:organization',value),null);
  }
  assert.equal(classify('60:error:organization', '30',{responseHeaders:{'Retry-After':['30']}}),null);
});

test('partially understood provider values may only lengthen the general monitoring fallback',()=>{
  const fallback=(sentry,retry,overrides={})=>docpleMonitoringFallbackUntil({...details,responseHeaders:{
    'X-Sentry-Rate-Limits':sentry,...(retry===undefined?{}:{'Retry-After':retry})
  },...overrides},now);
  assert.equal(fallback(['nonsense,601.1:error:future','300:error:key'],'20'),now+601100);
  assert.equal(fallback(['31:bad:scope','45:bad:scope']),now+300000);
  assert.equal(fallback('invalid',['75','120']),now+120000);
  assert.equal(fallback('invalid',['bad','65']),now+300000);
  assert.equal(fallback('invalid',['bad','765']),now+765000);
  assert.equal(fallback('invalid',new Date(now+60000).toUTCString()),now+60000);
  assert.equal(fallback('600::key','30',{url:path+'?future=1'}),now+600000);
  assert.equal(fallback('600::key','30',{url:'https://docple-plus.com/api/season2/auth/login'}),null);
  assert.equal(fallback('600::key','30',{statusCode:503}),null);
});
