import {randomUUID} from 'node:crypto';
import {open,rename,unlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';

// A failed or revoked export must never truncate an earlier report. Keep
// the staging file on the destination volume and replace only after sync.
export async function writeReportFile(file,text,valid=()=>true){
 if(!valid())return false;
 const temporary=join(dirname(file),'.doctor-glean-'+randomUUID()+'.tmp');
 const handle=await open(temporary,'wx',0o600);
 let saved=false;
 try{
  try{
   await handle.writeFile(text,'utf8');
   await handle.sync();
  }finally{await handle.close();}
  if(!valid())return false;
  await rename(temporary,file);
  saved=true;return true;
 }finally{
  if(!saved)await unlink(temporary).catch(()=>{});
 }
}

export class ReportPreview{
 constructor({now=Date.now}={}){this.now=now;this.current=null;}
 freeze(text,retained=()=>true){if(typeof text!=='string'||Buffer.byteLength(text)>4194304)throw Error('invalid_report');this.current={token:randomUUID(),text,at:this.now(),retained};return {token:this.current.token,text};}
 dismiss(token){
  if(!this.current||this.current.token!==token)return false;
  this.current=null;return true;
 }
 text(token){
  if(typeof token!=='string'||token!==this.current?.token)return null;
  const elapsed=this.now()-this.current.at;
  if(elapsed<0||elapsed>600000||!this.current.retained()){this.dismiss(token);return null;}
  return this.current.text;
 }
}
