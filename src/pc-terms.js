import {atomicJson,readJson} from './atomic-json.js';

// Change only for revisions requiring a new decision, independently of app updates.
export const TERMS_REVISION='2026-12-15.1';
export class PcTerms {
 constructor(file){
  this.file=file;
  this.accepted=this.confirmed();
 }
 confirmed(){
  try{
   const row=readJson(this.file,null,()=>true,1024);
   return row?.revision===TERMS_REVISION&&row.accepted===true&&Number.isSafeInteger(row.acceptedAt)&&row.acceptedAt>0;
  }catch{return false;}
 }
 snapshot(){return {revision:TERMS_REVISION,accepted:this.accepted};}
 accept(revision){
  if(revision!==TERMS_REVISION)return false;
  if(this.accepted)return true;
  try{
   atomicJson(this.file,{revision,accepted:true,acceptedAt:Date.now()},1024);
   this.accepted=this.confirmed();
  }catch{return false;}
  return this.accepted;
 }
}
