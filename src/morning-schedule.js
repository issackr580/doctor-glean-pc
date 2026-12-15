import {createHmac,randomBytes} from 'node:crypto';
import {atomicJson,readJson} from './atomic-json.js';
import {kstInstant} from './schedule.js';

export class IntermdFollowupSchedule {
 constructor(file){
  // Keep the InterMD follow-up seed. An old batch due time is never read or armed.
  try{
   const old=readJson(file,null,s=>s?.version===1&&/^[0-9a-f]{64}$/.test(s.seed));
   this.state={version:1,seed:old?.seed??randomBytes(32).toString('hex')};
   if(!old||'date' in old||'at' in old)atomicJson(file,this.state);
  }catch{this.failed=true;}
 }
 quizDue(date){
  if(this.failed||[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay()))return 0;
  return kstInstant(date,'08:00:30')+createHmac('sha256',Buffer.from(this.state.seed,'hex')).update('intermd:'+date).digest().readUInt32BE()%120001;
 }
}
