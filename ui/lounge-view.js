const byId=id=>document.getElementById(id);
const stateLabels={off:'사용 안 함',active:'사용 중',pending:'설정 필요',paused:'일시 중지'};

export function setupLounge(api,refresh){
 const panel=byId('panel-automation'),settings=byId('automation-settings');
 const toggle=byId('lounge-enabled'),save=byId('lounge-save'),status=byId('lounge-status');
 const feedback=byId('lounge-feedback'),warning=byId('lounge-warning');
 const notice=byId('lounge-notice'),ok=byId('lounge-notice-ok'),error=byId('lounge-notice-error');
 let current,token,preparing,saving=false,noticeShown=false,noticeDue=false;
 const visible=()=>!document.hidden&&!panel.hidden&&settings.open;
 function paint(){
  const unavailable=!current||current.storageUnavailable;
  const enabled=current?.enabled&&current.consented;
  const state=unavailable||token?'pending':!enabled?'off':current.paused?'paused':'active';
  status.dataset.state=state;
  status.textContent=stateLabels[state];
  toggle.checked=!!(enabled||token);
  toggle.disabled=saving||!!preparing||(unavailable&&!enabled);
  save.disabled=!token||saving||unavailable;
  byId('lounge-reset-info').hidden=!!(enabled||token);
  if(unavailable)feedback.textContent='저장 상태를 확인하지 못했어요. 저장 공간과 파일 권한을 확인해 주세요.';
 }
 // Acknowledgement is temporary and belongs only to this open settings view.
 function discard(){
  if(warning.open)warning.close();
  if(!token&&!preparing)return;
  preparing=token=undefined;
  feedback.textContent='';
  paint();
  api.cancelLounge().catch(()=>{});
 }
 byId('lounge-close').onclick=byId('lounge-cancel').onclick=discard;
 warning.oncancel=event=>{event.preventDefault();discard();};
 settings.addEventListener('toggle',()=>{if(!settings.open)discard();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)discard();else showNotice();});
 window.addEventListener('pagehide',discard);
 api?.onLoungeReset?.(discard);
 byId('lounge-accept').onclick=async()=>{
  if(!warning.open||!visible()||preparing||saving)return;
  warning.close();
  const request=preparing={};
  paint();
  let result;
  try{result=await api.prepareLounge();}catch{}
  if(request!==preparing)return;
  if(!visible()){discard();return;}
  preparing=undefined;
  if(result?.ok&&result.token)token=result.token;
  feedback.textContent=token?'아직 실행되지 않아요. 저장을 눌러 설정을 마쳐 주세요.':'설정을 준비하지 못했어요. 다시 체크해 주세요.';
  paint();
  if(token)save.focus();
 };
 async function persist(enable){
  if(saving||!visible()||(enable&&!token))return;
  const approval=token;
  saving=true;
  token=undefined;
  toggle.disabled=save.disabled=true;
  feedback.textContent='저장하고 있어요.';
  try{
   const result=await (enable?api.saveLounge(approval):api.setFeature('lounge',false));
   if(result?.ok){
    feedback.textContent=enable?'자정 포인트 설정을 저장했어요.':'자정 포인트 자동 실행을 껐어요.';
   }else{
    feedback.textContent=enable?'설정을 저장하지 못했어요. 다시 체크해 주세요.':'해제 여부를 확인하지 못했어요. 자동 실행을 중지하고 저장 상태를 확인해 주세요.';
   }
   await refresh();
  }catch{
   feedback.textContent='설정 저장 결과를 확인하지 못했어요. 자동 실행 상태를 확인해 주세요.';
  }finally{
   saving=false;
   paint();
  }
 }
 toggle.onchange=()=>{
  if(!visible()||saving||preparing){paint();return;}
  feedback.textContent='';
  if(!toggle.checked){
   if(token)discard();
   else void persist(false);
   return;
  }
  toggle.checked=false;
  warning.showModal();
 };
 save.onclick=()=>persist(true);

 // The release note and the upgrade notice share the same text. Only the
 // visible confirmation button can acknowledge it, independently of consent.
 function showNotice(){
  if(noticeDue&&!noticeShown&&!document.hidden&&!document.querySelector('dialog[open]')){
   notice.showModal();
   noticeShown=true;
  }
 }
 byId('lounge-notice-open').onclick=()=>{notice.showModal();noticeShown=true;};
 ok.onclick=async()=>{
  if(!notice.open||document.hidden||ok.disabled)return;
  if(!current?.noticePending){notice.close();return;}
  ok.disabled=true;
  let result;
  try{result=await api.dismissLoungeNotice();}catch{}
  ok.disabled=false;
  if(result?.ok){
   error.textContent='';
   notice.close();
  }else error.textContent='확인 기록을 저장하지 못했어요. Esc로 닫으면 다음 실행 때 다시 안내해요.';
 };
 function render(state){
  current=state.automation.loungeSettings;
  if(!state.terms.accepted||current?.storageUnavailable)discard();
  paint();
  noticeDue=current?.noticePending&&state.terms.accepted&&!['installing','starting'].includes(state.update?.status);
  showNotice();
 }
 return {render,discard};
}
