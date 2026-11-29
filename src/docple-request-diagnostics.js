import {createHash} from 'node:crypto';
import {docpleAuthOperation,docplePageViewRequest} from './credential-policy.js';

const origin='https://docple-plus.com';
const readOperations=new Map([
  ['/api/season2/webinar/list','catalog'],
  ['/api/season2/mission/attendance/calendar','attendance']
]);
// Codes describe combinations of fixed route words. Every other segment, including
// alphabetic account names, becomes the same placeholder before the hash is computed.
const routeWords=new Set([
  'season2','auth','login','logout','token','refresh','session','check','status','user',
  'member','account','profile','info','config','common','code','list','detail','get','init',
  'log','pageLogInsert','mission','attendance','calendar','webinar'
]);

function apiRouteCode(pathname){
  const parts=pathname.slice('/api/'.length).split('/');
  if(parts.length>8||parts.some(part=>!part))return undefined;
  const shape=parts.map(part=>routeWords.has(part)?part:'*');
  if(shape.every(part=>part==='*'))return undefined;
  return 'v1-'+createHash('sha256').update('/api/'+shape.join('/')).digest('hex').slice(0,16);
}

// Report metadata only. Classification never grants permission to send a request.
export function describeDocpleRequest(raw,method,resourceType){
  if(!['xhr','fetch','mainFrame'].includes(resourceType))return null;
  let url;
  try{url=new URL(raw);}catch{return null;}
  const host=url.origin===origin?'main':url.origin==='https://www.docple-plus.com'?'www':null;
  if(url.protocol!=='https:'||!host||url.username||url.password)return null;
  const path=url.pathname;
  if(resourceType==='mainFrame'){
    return {host,operation:host==='main'&&path==='/auth/login'?'login_document':'other_document'};
  }
  if(host==='main'&&path==='/monitoring')return {host,operation:'monitoring'};
  if(!path.startsWith('/api/'))return {host,operation:'other_request'};

  const pathOnly=url.origin+path;
  const auth=docpleAuthOperation(pathOnly,method);
  if(auth)return {host,operation:auth};
  if(docplePageViewRequest(pathOnly,method))return {host,operation:'page_view'};
  if(host==='main'&&method==='GET'&&readOperations.has(path))return {host,operation:readOperations.get(path)};

  const routeCode=apiRouteCode(path);
  return routeCode?{host,operation:'other_api',routeCode}:{host,operation:'other_api'};
}
