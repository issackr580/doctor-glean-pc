// Injected in an isolated world on today's observed product page. There is no
// answer-selection or submission mode. Only bounded option numbers leave it.
export async function doctorvilleQuizRead(input){
 const stop=reason=>({status:'stopped',reason});
 const url=new URL(location.href);
 if(window.top!==window.self||input?.mode!=='read'||url.origin!=='https://www.doctorville.co.kr'||url.username||url.password||url.pathname!=='/product/productView'||url.searchParams.getAll('pId').length!==1||!/^[1-9]\d{0,9}$/.test(url.searchParams.get('pId')))return stop('outside_page');
 const visible=e=>!!e?.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"],[inert]')&&getComputedStyle(e).visibility==='visible';
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const identity=()=>{
  if(location.href!==input.expectedUrl||document.readyState!=='complete'||document.visibilityState!=='visible')throw 'page_changed';
  if(input.date!==today())throw 'day_changed';
  if([...document.querySelectorAll('iframe,input')].some(e=>visible(e)&&/captcha|turnstile|one.?time|verification/i.test([e.id,e.name,e.getAttribute('src'),e.getAttribute('autocomplete')].join(' '))))throw 'security_check';
  if([...document.querySelectorAll('input[type=password]')].some(visible))throw 'login_required';
  if(visible(document.querySelector('#modalType2'))&&document.querySelector('#modalType2').innerText.trim())throw 'close_previous_notice';
  const ids=document.querySelectorAll('[id="quizId"]');
  if(!ids.length||ids.length===1&&ids[0].value==='')return 0;
  if(ids.length!==1||ids[0].tagName!=='INPUT'||!/^\d{1,10}$/.test(ids[0].value)||+ids[0].value<1||+ids[0].value>2147483647)throw 'quiz_id_missing';
  return Number(ids[0].value);
 };
 const abort=new AbortController(),cancel=()=>abort.abort();
 window.addEventListener('pagehide',cancel,{once:true});
 let timer;
 try{
  let id=identity();
  if(!id){
   // A few products create the ID when opening the original layer. Never
   // activate a form, an answer control, a submit button or an external link.
   if(!visible(document.querySelector('#quizLayerPop'))){
    const openers=[...document.querySelectorAll('button[type=button],a[href="#quizLayerPop"]')].filter(e=>{
     if(!visible(e)||e.disabled||e.getAttribute('aria-disabled')==='true'||e.form||e.closest('form,#quizLayerPop,.btn_answer,header,nav,footer'))return false;
     return ['aria-controls','data-target','href'].some(k=>/^#?quizLayerPop$/.test(e.getAttribute(k)||''))&&
      /^(?:(?:오늘의?|제품)?)퀴즈(?:풀기|참여하기|참여|도전하기|도전|시작하기|풀고포인트적립)?$/.test(e.innerText.replace(/\s/g,''));
    });
    if(openers.length!==1)return stop(openers.length?'quiz_open_ambiguous':'quiz_open_missing');
    openers[0].click();
   }
   for(let i=0;i<35&&!abort.signal.aborted;i++){
    id=identity();if(id&&visible(document.querySelector('#quizLayerPop')))break;
    await new Promise(resolve=>setTimeout(resolve,100));
   }
   if(!id||!visible(document.querySelector('#quizLayerPop'))||abort.signal.aborted)return stop('quiz_id_missing');
  }
  const endpoint='https://api.doctorville.co.kr/api/product-quiz/'+id;
  timer=setTimeout(cancel,5000);
  const response=await fetch(endpoint,{method:'GET',credentials:'include',mode:'cors',cache:'no-store',redirect:'error',signal:abort.signal});
  if(response.redirected||response.url!==endpoint)return stop('api_unavailable');
  if(response.status===401)return stop('login_required');
  if(response.status===403)return stop('security_check');
  if(response.status===429||response.status===503)return stop('site_wait');
  if(!response.ok)return stop('api_unavailable');
  if(!/^\s*application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|\s*$)/i.test(response.headers.get('content-type')||''))return stop('api_content_type');
  const raw=await response.text();if(raw.length>262144)return stop('api_body_limit');
  if(abort.signal.aborted||identity()!==id)return stop('page_changed');
  // Accept only one known response envelope and reject conflicting error flags.
  const number=(v,min,max)=>{
   if(typeof v==='string'&&/^\d{1,10}$/.test(v.trim()))v=Number(v);
   return Number.isInteger(v)&&v>=min&&v<=max?v:null;
  };
  const candidates=[];
  const inspect=(o,depth)=>{
   if(!o||typeof o!=='object'||Array.isArray(o))return;
   if(['success','ok'].some(k=>/^(?:false|0)$/i.test(String(o[k]).trim()))||
    ['status','code'].some(k=>/^(?:error|fail(?:ed|ure)?|unauthorized|forbidden)$/i.test(String(o[k]).trim()))||
    ['status','code','statusCode','httpStatus'].some(k=>number(o[k],400,599)!==null)||
    [o.error,o.errors].some(v=>v&&(typeof v!=='object'||Object.keys(v).length)))throw 'api_server_rejected';
   if(o.quizId!==undefined&&number(o.quizId,1,2147483647)!==id)throw 'api_changed';
   if(['applyCnt','attemptCount','questionList'].some(k=>Object.hasOwn(o,k)))candidates.push(o);
   if(depth<2)for(const key of ['data','result','response','body'])inspect(o[key],depth+1);
  };
  inspect(JSON.parse(raw),0);
  if(candidates.length!==1)return stop(candidates.length?'api_payload_ambiguous':'api_apply_count');
  const [data]=candidates,applied=number(data.applyCnt,0,100000),attempts=number(data.attemptCount,0,100000);
  if(applied===null)return stop('api_apply_count');
  if(applied>0)return stop('already_participated');
  if(attempts===null)return stop('api_attempt_count');
  if(attempts>=2)return stop('attempt_limit');
  if(!Array.isArray(data.questionList)||!data.questionList.length||data.questionList.length>20)return stop('api_questions');
  const answers=data.questionList.map(q=>number(q?.answerNum,1,10));
  if(answers.includes(null))return stop('api_answer_num');
  const layer=document.querySelector('#quizLayerPop');
  if(visible(layer)&&layer.querySelector('input[type=radio]')){
   const options=[...layer.querySelectorAll('input[type=radio]')];
   if(answers.some((answer,i)=>options.filter(o=>o.id==='answer'+(i+1)+'-'+answer).length!==1)||
    options.some(o=>!/^answer[1-9]\d?-[1-9]\d?$/.test(o.id)||Number(o.id.slice(6).split('-')[0])>answers.length))return stop('answer_mapping');
  }
  return {status:'ready',reason:'api_read_only_ready',answers};
 }catch(error){return stop(typeof error==='string'?error:error?.name==='AbortError'?'api_timeout':error?.name==='SyntaxError'?'api_json':'api_connection');}
 finally{clearTimeout(timer);window.removeEventListener('pagehide',cancel);}
}
