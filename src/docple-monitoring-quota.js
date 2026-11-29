const monitoringPath='https://docple-plus.com/monitoring';
const maxTime=Number.MAX_SAFE_INTEGER;
const scopes=new Set(['','organization','project','key']);
const token=/^[a-zA-Z0-9_-]+$/;
const categories=value=>value===''||value.split(';').every(item=>token.test(item));

// Once a telemetry quota is known, every request to this exact site path waits,
// including a new SDK or query shape. No query values are returned or stored.
export function isDocpleMonitoringUrl(raw){
  let address;
  try{address=new URL(raw);}catch{return false;}
  return address.protocol==='https:'&&!address.username&&!address.password&&
    address.origin+address.pathname===monitoringPath;
}

// The public SDK builds this URL in this order from its Sentry DSN. Other
// requests, even at the same path, cannot establish a narrower rate limit.
export function isDocpleMonitoringRequest(details){
  if(details?.method!=='POST'||!['xhr','fetch'].includes(details.resourceType))return false;
  const raw=details.url;
  if(typeof raw!=='string'||raw.length>180||!raw.startsWith(monitoringPath+'?'))return false;
  return /^o=[1-9]\d{0,24}&p=[1-9]\d{0,24}(?:&r=[a-z]{2})?$/.test(raw.slice(monitoringPath.length+1))&&!/[\r\n]/.test(raw);
}

function headerValues(headers,name){
  const values=[];
  for(const [key,value] of Object.entries(headers)){
    if(key.toLowerCase()!==name)continue;
    const entries=Array.isArray(value)?value:[value];
    if(entries.length===0)return null;
    for(const item of entries){
      if(typeof item!=='string'||!item||item.length>4096||/[\x00-\x08\x0a-\x1f\x7f]/.test(item)||values.length>=16)return null;
      values.push(item.trim());
    }
  }
  return values;
}

function secondsUntil(now,value){
  return Math.min(maxTime,now+Math.ceil(Number(value)*1000));
}

function retryDeadline(value,now){
  if(/^\d+$/.test(value))return secondsUntil(now,value);
  const parsed=Date.parse(value);
  if(!Number.isFinite(parsed)||new Date(parsed).toUTCString()!==value)return null;
  return Math.max(now,parsed);
}

// A scope here describes the SDK's telemetry quota on this project. A bare
// delay or general HTTP rate limit cannot identify which service imposed it.
export function docpleMonitoringQuota(details,now){
  if(!Number.isSafeInteger(now)||now<0||details?.statusCode!==429||details.fromCache||
    !isDocpleMonitoringRequest(details)||!details.responseHeaders)return null;
  const quotas=headerValues(details.responseHeaders,'x-sentry-rate-limits');
  const retry=headerValues(details.responseHeaders,'retry-after');
  if(!quotas?.length||!retry)return null;

  let until=now;
  for(const header of quotas){
    for(const quota of header.split(',')){
      const fields=quota.trim().split(':');
      const [seconds,types,scope,reason='',namespaces='']=fields;
      if(fields.length<3||fields.length>5||!/^\d+(?:\.\d+)?$/.test(seconds)||
        !categories(types)||!scopes.has(scope)||(reason!==''&&!token.test(reason))||!categories(namespaces))return null;
      until=Math.max(until,secondsUntil(now,seconds));
    }
  }
  // A generic Retry-After cannot turn an expired or zero provider quota into a scoped one.
  if(until<=now)return null;
  for(const value of retry){
    const deadline=retryDeadline(value,now);
    if(deadline===null)return null;
    until=Math.max(until,deadline);
  }
  return until>now?{until}:null;
}

// A partially understood provider header can extend the general site wait. It
// cannot establish a telemetry-only exception, even if one duration is valid.
export function docpleMonitoringFallbackUntil(details,now){
  if(!Number.isSafeInteger(now)||now<0||details?.statusCode!==429||details.fromCache||
    !isDocpleMonitoringUrl(details.url))return null;
  let retryUntil=now,quotaUntil=now,malformedRetry=false;
  for(const [key,raw] of Object.entries(details.responseHeaders??{})){
    const header=key.toLowerCase();
    if(header!=='retry-after'&&header!=='x-sentry-rate-limits')continue;
    const values=Array.isArray(raw)?raw:[raw];
    if(header==='retry-after'&&values.length===0)malformedRetry=true;
    for(const value of values){
      if(typeof value!=='string'||value.length>4096||/[\x00-\x08\x0a-\x1f\x7f]/.test(value)){
        if(header==='retry-after')malformedRetry=true;
        continue;
      }
      if(header==='retry-after'){
        const deadline=retryDeadline(value.trim(),now);
        if(deadline===null)malformedRetry=true;
        else retryUntil=Math.max(retryUntil,deadline);
      }else{
        for(const quota of value.split(',')){
          const prefix=/^(\d+(?:\.\d+)?)(?=:|$)/.exec(quota.trim());
          if(prefix)quotaUntil=Math.max(quotaUntil,secondsUntil(now,prefix[1]));
        }
      }
    }
  }
  const baseline=retryUntil===now||malformedRetry?secondsUntil(now,'300'):now;
  return Math.max(baseline,retryUntil,quotaUntil);
}
