import {randomUUID} from 'node:crypto';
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
