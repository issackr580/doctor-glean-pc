const byId=id=>document.getElementById(id);
const stateLabels={off:'사용 안 함',active:'사용 중',pending:'설정 필요',paused:'일시 중지'};

export function setupLounge(api,refresh){
 const panel=byId('panel-automation'),settings=byId('automation-settings');
 const toggle=byId('lounge-enabled'),save=byId('lounge-save'),status=byId('lounge-status');
 const feedback=byId('lounge-feedback'),warning=byId('lounge-warning');
 const pacing=byId('lounge-pacing'),pacingStatus=byId('lounge-pacing-status'),pacingHint=byId('lounge-pacing-hint');
 const notice=byId('lounge-notice'),ok=byId('lounge-notice-ok'),error=byId('lounge-notice-error');
 let current,token,preparing,saving=false,noticeShown=false,noticeDue=false;
 let running=false,pacingBusy=false,pacingMessage='';
 const visible=()=>!document.hidden&&!panel.hidden&&settings.open;
 function paint(){
  const unavailable=!current||current.storageUnavailable;
  const enabled=current?.enabled&&current.consented;
  const state=unavailable||token?'pending':!enabled?'off':current.paused?'paused':'active';
  status.dataset.state=state;
  status.textContent=stateLabels[state];
  toggle.checked=!!(enabled||token);
  toggle.disabled=saving||!!preparing||(unavailable&&!enabled);
  save.disabled=!token||saving||unavailable||pacingBusy;
  if(!pacingBusy)pacing.value=current?.pacing==='pairs'?'pairs':'sequential';
  pacing.disabled=unavailable||running||pacingBusy||saving||!!preparing;
  pacingHint.hidden=pacing.value!=='pairs';
  pacingStatus.textContent=running?'실행이 끝난 뒤 바꿀 수 있어요.':pacingBusy?'간격을 저장하고 있어요.':pacingMessage||'간격만 즉시 저장돼요.';
  byId('lounge-reset-info').hidden=!!(enabled||token);
  if(unavailable)feedback.textContent=current?.disableFailed?
   '해제를 저장하지 못해 기존 설정이 남아 있어요. 저장 공간과 폴더 권한을 확인하고 전체 중지를 눌러 주세요. 중지 저장 후 앱을 다시 열어 자정 포인트를 꺼 주세요.':
   '저장 상태를 확인하지 못했어요. 저장 공간과 파일 권한을 확인해 주세요.';
 }
 // Pacing is a separate preference. Never submit or discard a pending approval here.
 pacing.onchange=async()=>{
  if(!visible()||pacing.disabled||warning.open){paint();return;}
  const value=pacing.value;
  pacingBusy=true;
  paint();
  try{
   const result=await api.setLoungePacing(value);
   pacingMessage=result?.ok?'간격만 저장했어요.':'간격을 저장하지 못했어요.';
   await refresh();
  }catch{
   pacingMessage='간격 저장 결과를 확인하지 못했어요.';
  }finally{
   pacingBusy=false;
   paint();
  }
 };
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
  toggle.disabled=save.disabled=pacing.disabled=true;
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
  running=state.automation.active==='lounge';
  if(!state.terms.accepted||current?.storageUnavailable)discard();
  paint();
  noticeDue=current?.noticePending&&state.terms.accepted&&!['installing','starting'].includes(state.update?.status);
  showNotice();
 }
 return {render,discard};
}
