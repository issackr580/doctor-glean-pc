// Runs in the original lounge document. The pinned reader still owns panel
// discovery, open limits and passive period observation. Never call its batch
// claim mode. One durable host ticket authorizes at most one original button.
export function keymediLoungePage(input,read){
 const blocked=reason=>({status:'blocked',reason,sentMask:0});
 const visible=e=>{
  if(e.closest('[hidden],[aria-hidden="true" i]')||!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const r=e.getBoundingClientRect();return r.width>0&&r.height>0;
 };
 const shown=selector=>[...document.querySelectorAll(selector)].some(visible);
 const disabled=e=>e.matches(':disabled')||e.closest('[inert],[aria-disabled="true" i],[aria-busy="true" i],.disabled')||getComputedStyle(e).pointerEvents==='none';
 if(shown('input[autocomplete="one-time-code"],[id*="captcha" i],[class*="captcha" i],iframe[src*="captcha" i],iframe[src*="challenges.cloudflare.com"],[name*="captcha" i]')||
    /추가인증|2단계인증|본인인증이필요|보안문자|자동입력방지|인증번호를?입력|캡차|captcha|verifyyouarehuman/i.test((document.body?.innerText??'').replace(/\s+/g,'')))return blocked('challenge');
 if(shown('dialog[open],[role="alertdialog"],[role="dialog"],[aria-modal="true"],.modal,.modal-body,.modal-body-text,.modal-wrap'))return blocked('manual_confirmation');
 if(input.mode==='open'&&[...document.querySelectorAll('a[href="#"]')].some(a=>visible(a)&&a.textContent.trim()==='미션 보기'&&disabled(a)))return blocked('mission_unavailable');
 const state=read({mode:input.mode==='open'?'open':'inspect'});
 if(state.status!=='ready')return {...state,sentMask:0};

 // A total counter cannot prove which individual claims settled. Cross-check
 // the reviewed mission rows, including disabled ancestors and mixed labels.
 const names=['개원·경영','마케팅','세무·법무','의료기기','금융','어벤져스Pack','브랜드스테이션'];
 const headings=[...document.querySelectorAll('h3')].filter(h=>visible(h)&&h.textContent.trim().replace(/\s+/g,' ')==='미션 보기');
 if(headings.length!==1)return blocked('ambiguous_panel');
 let panel=headings[0].parentElement;
 while(panel&&panel!==document.body&&!panel.querySelector('dl'))panel=panel.parentElement;
 if(!panel||panel===document.body)return blocked('mission_changed');
 const normalize=e=>(e?.textContent??'').replace(/\s+/g,'').replace(/[ㆍ・]/g,'·');
 let success=0,eligible=0,target;
 for(const row of panel.querySelectorAll('dl')){
  const index=names.findIndex(name=>normalize(row.querySelector('dt'))===name+'체험하기');
  if(index<0||row.querySelectorAll('dt').length!==1)return blocked('mission_changed');
  const bit=1<<index,buttons=[...row.querySelectorAll('dd button')].filter(visible);
  if(buttons.length>1)return blocked('ambiguous_control');
  const button=buttons[0];
  if(!button)continue;
  if((state.successMask&bit)&&button.disabled&&normalize(button)==='성공'){success|=bit;continue;}
  if(!(state.eligibleMask&bit)||disabled(button)||state.current===state.total)continue;
  if(normalize(button)!=='포인트받기'||button.form&&button.type==='submit'||
     [...row.querySelectorAll('dd')].some(dd=>visible(dd)&&/미달성|체험하기|수령완료/.test(dd.innerText.replace(/\s+/g,''))))continue;
  eligible|=bit;
  if(input.mask===bit)target=button;
 }
 state.successMask=success;state.eligibleMask=eligible;
 if(input.mode!=='claim')return state;
 const {mask,lease,date,opensAt,closesAt}=input,now=Date.now();
 if(input.missionMask!==state.missionMask)return blocked('mission_changed');
 if(!Number.isInteger(mask)||mask<1||mask>127||(mask&(mask-1))||!(mask&state.missionMask)||
    typeof lease!=='string'||!/^[a-zA-Z0-9:-]{1,120}$/.test(lease)||!Number.isSafeInteger(opensAt)||!Number.isSafeInteger(closesAt)||now<opensAt||now>=closesAt)return blocked('invalid_lease');
 if(input.requireFreshDocument!==true||!Number.isFinite(performance.timeOrigin)||performance.timeOrigin<opensAt)return blocked('stale_document');
 const period=state.providerObservation?.providerPeriodAt;
 if(new Date(now+9*3600000).toISOString().slice(0,10)!==date||period&&period.slice(0,10)!==date)return blocked('date_mismatch');
 if(state.providerObservation?.status==='pending')return blocked('mission_loading');
 if(!target)return {...state,sentMask:0};
 const key='__doctorGleanKeymediLoungeSent';
 if(!Object.hasOwn(document,key))Object.defineProperty(document,key,{value:{mask:0}});
 const latch=document[key];
 if(!Number.isInteger(latch?.mask)||(latch.mask&mask))return {...state,sentMask:0};
 if(!target.isConnected||!visible(target)||disabled(target)||normalize(target)!=='포인트받기'||Date.now()>=closesAt)return blocked('scope_changed');
 latch.mask|=mask;
 target.click();
 return {...state,sentMask:mask};
}
