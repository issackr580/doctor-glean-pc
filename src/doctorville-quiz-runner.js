import {ActionFuses} from './action-fuses.js';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {kstDate} from './schedule.js';
import {quizNavigationAllowed,safeReason} from './automation-policy.js';
import {waitFor} from './async-work.js';

function productId(raw){
 if(!quizNavigationAllowed(raw))return '';
 const url=new URL(raw),ids=url.searchParams.getAll('pId');
 return url.pathname==='/product/productView'&&ids.length===1&&/^[1-9]\d{0,9}$/.test(ids[0])?ids[0]:'';
}

export class DoctorvilleQuizRunner{
 constructor({store,now=Date.now,sleep=waitFor}){Object.assign(this,{store,now,sleep});this.fuses=new ActionFuses(join(dirname(store.file),'quiz-action-fuses-v1.json'));}
 async run(page,date,{signal,allowed,onProgress=()=>{}}){
  const began=this.now(),nonce=randomUUID().replace(/-/g,''),visited=new Set();let productName='',selectedId='',phase='today',receipt={status:'unknown',reason:'unknown_result'};
  const valid=()=>!signal.aborted&&date===kstDate(this.now())&&this.now()-began<95000&&allowed();
  const selectedProduct=()=>selectedId!==''&&productId(page.url)===selectedId;
  const loginRoute=()=>['login','provider'].includes(page.route);
  try{
   if(!valid())throw Error('scope_changed');
   onProgress('닥터빌 당일 퀴즈 찾는 중');
   await page.load('https://www.doctorville.co.kr/product/main');
   if(loginRoute()&&!await page.resumeAfterLogin?.()){receipt={status:'login',reason:'login_required'};return receipt;}
   if(!valid())throw Error('scope_changed');
   visited.add(page.url);
   // A user may already have participated on another device. Read the dated
   // provider status before product discovery and never reserve another submit.
   const readExisting=()=>page.call('daily.js',[{site:'doctorville',kind:'quiz',date,autoClaim:false,attempted:false,checkId:nonce}]);
   let existing=await readExisting();if(existing.sessionRecovered&&valid())existing=await readExisting();
   if(!valid())throw Error('scope_changed');
   if(existing.status==='complete'&&existing.reason==='today_quiz_visual'){receipt={status:'complete',reason:'already_participated'};return receipt;}
   if(existing.status==='failed'&&existing.reason==='today_quiz_visual'){receipt={status:'wrong',reason:'today_quiz_visual'};return receipt;}
   if(existing.status==='login'){receipt={status:'login',reason:'login_required'};return receipt;}
   let missingAt=0;
   while(valid()){
    if(loginRoute()){if(await page.resumeAfterLogin?.())continue;receipt={status:'login',reason:'login_required'};return receipt;}
    if(!quizNavigationAllowed(page.url))throw Error('policy_rejected');
    if(selectedId){if(!selectedProduct())throw Error('scope_changed');break;}
    const request={phase,date,expectedUrl:page.url,...(productName?{productName}:{})};
    let reply=await page.call('doctorville-quiz-journey.js',[request]);
    if(reply.status==='stopped'&&['product_link_ambiguous','today_link_missing','product_not_found'].includes(reply.reason)){
     const desktop=await page.call('doctorville-quiz-page.js',[request]);
     if(['navigate','loading'].includes(desktop.status))reply=desktop;
    }
    if(!valid())throw Error('scope_changed');
    if(reply.status==='loading'){await this.sleep(500,signal);continue;}
    if(reply.status==='stopped'){
     if(['today_quiz_missing','today_link_missing'].includes(reply.reason)){missingAt||=this.now();if(this.now()-missingAt<8000){await this.sleep(700,signal);continue;}}
     receipt={status:reply.reason==='login_required'?'login':'unknown',reason:safeReason(reply.reason)};return receipt;
    }
    if(reply.status!=='navigate'||!quizNavigationAllowed(reply.url)||typeof reply.productName!=='string'||!reply.productName||reply.productName.length>160||productName&&productName!==reply.productName||visited.has(reply.url)||visited.size>=5)throw Error('policy_rejected');
    selectedId=productId(reply.url);
    if(new URL(reply.url).pathname==='/product/productView'&&!selectedId)throw Error('policy_rejected');
    productName=reply.productName;visited.add(reply.url);await page.load(reply.url);phase='lookup';
   }
   if(!valid()||!selectedProduct())throw Error('scope_changed');
   onProgress('닥터빌 당일 퀴즈 정답 확인 중');
   if(loginRoute()&&!await page.resumeAfterLogin?.()){receipt={status:'login',reason:'login_required'};return receipt;}
   const readAnswers=()=>{
    if(!valid()||!selectedProduct())throw Error('scope_changed');
    return page.call('doctorville-quiz-read.js',[{mode:'read',expectedUrl:page.url,date}],{authorize:()=>valid()&&selectedProduct()});
   };
   let reply=await readAnswers();
   if(reply.sessionRecovered)reply=await readAnswers();
   if(!valid()||!selectedProduct())throw Error('scope_changed');
   if(reply.status==='stopped'){
    receipt={status:reply.reason==='already_participated'?'complete':reply.reason==='login_required'?'login':reply.reason==='security_check'?'blocked':'unknown',reason:safeReason(reply.reason)};return receipt;
   }
   if(reply.status!=='ready'||reply.reason!=='api_read_only_ready'||!Array.isArray(reply.answers)||!reply.answers.length||
      reply.answers.length>20||!reply.answers.every(n=>Number.isInteger(n)&&n>=1&&n<=10))throw Error('unknown_result');
   receipt={status:'pending',reason:'api_read_only_ready',answers:[...reply.answers],submitted:false};
   return receipt;
  }catch(error){receipt={status:'unknown',reason:safeReason(signal.aborted?'cancelled':error.code??error.message),submitted:false};return receipt;}
  finally{
   // Historical submission records and action fuses stay intact across updates.
   const now=this.now(),result={...receipt,submitted:false,elapsedMs:Math.max(0,now-began)};
   if(valid()){
    const day=this.store.day(date);
    if(!day.quizAuto?.submitted)this.store.record(date,'quizAuto',result,now);
    if(!day.daily['doctorville:quiz']?.submitted)this.store.record(date,'doctorville:quiz',result,now);
   }
  }
 }
}
