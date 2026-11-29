import {createHash} from 'node:crypto';
import {describeDocpleRequest} from './docple-request-diagnostics.js';

// CDP positions are zero-based. Accept only a build-hashed Next.js chunk at a
// fixed public path, never an inline script, sourceURL, function name or stack.
function publicChunkFrame(frame){
  if(!frame||typeof frame.url!=='string'||frame.url.length>2048)return null;
  let url;
  try{url=new URL(frame.url);}catch{return null;}
  if(!['https://docple-plus.com','https://www.docple-plus.com'].includes(url.origin)||url.protocol!=='https:'||url.username||url.password)return null;
  if(!/^\/_next\/static\/chunks\/(?:[0-9]{1,8}-|webpack-|main-|framework-|main-app-|pages\/(?:_app|auth\/login)-)?[a-f0-9]{8,64}\.js$/.test(url.pathname))return null;
  const {lineNumber:line,columnNumber:column}=frame;
  if(![line,column].every(value=>Number.isSafeInteger(value)&&value>=0&&value<=10000000))return null;
  const scriptCode='js1-'+createHash('sha256').update(url.origin+url.pathname).digest('hex').slice(0,16);
  return {scriptCode,line,column};
}

export class DocpleRequestInitiators{
  #pending=new Map();
  observe(method,params){
    const id=params?.requestId;
    if(typeof id!=='string'||id.length>128)return null;
    if(method==='Network.requestWillBeSent'){
      // Redirects reuse the request ID. Drop the old initiator even when the
      // replacement request has no eligible public frame.
      this.#pending.delete(id);
      if(!['XHR','Fetch'].includes(params.type)||this.#pending.size>=32)return null;
      const request=params.request;
      if(!request||request.method!=='POST'||params.initiator?.type!=='script')return null;
      const route=describeDocpleRequest(request.url,request.method,'xhr');
      if(!route||!Array.isArray(params.initiator.stack?.callFrames))return null;
      let detail;
      for(const frame of params.initiator.stack.callFrames.slice(0,8)){
        const location=publicChunkFrame(frame);
        if(!location)continue;
        if(!detail)detail={...route,...location};
        else if(location.scriptCode!==detail.scriptCode){
          detail.caller=location;
          break;
        }
      }
      if(detail){
        this.#pending.set(id,detail);
        return {kind:'request',...detail};
      }
    }else if(method==='Network.responseReceived'||method==='Network.loadingFailed'||method==='Network.loadingFinished'){
      const detail=this.#pending.get(id);
      this.#pending.delete(id);
      const response=params.response;
      if(method==='Network.responseReceived'&&detail&&response?.status===429&&!response.fromDiskCache&&!response.fromServiceWorker&&!response.fromPrefetchCache)return {kind:'response_429',...detail};
    }
    return null;
  }
}
