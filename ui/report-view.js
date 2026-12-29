export function setupReports(api,say){
 const field=id=>document.getElementById(id);
 const dialog=field('report-dialog'),text=field('report-preview'),status=field('report-status');
 const open=field('report'),copy=field('report-copy'),save=field('report-save');
 let token='';
 function clear(){
  const previous=token;
  token='';text.value='';status.textContent='';
  if(previous)api.dismissReport(previous).catch(()=>{});
 }
 function close(){clear();dialog.close();}
 field('report-close').onclick=close;
 dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 // The close event can arrive after a subsequent showModal().
 dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
 open.onclick=async()=>{
  if(open.disabled||dialog.open)return;
  open.disabled=true;
  try{
   const report=await api.previewReport();
   if(!report?.token)throw Error('unavailable');
   token=report.token;text.value=report.text;status.textContent='';
   copy.disabled=save.disabled=false;dialog.showModal();
  }catch{clear();say('보고서를 준비하지 못했어요.');}
  finally{open.disabled=false;}
 };
 async function perform(saving){
  if(!token||!dialog.open||copy.disabled||save.disabled)return;
  const current=token;
  copy.disabled=save.disabled=true;
  status.textContent=saving?'저장할 위치를 선택해 주세요.':'복사 중…';
  let result;
  try{result=await (saving?api.exportReport(current):api.copyReport(current));}
  catch{result={ok:false};}
  if(!dialog.open||current!==token)return;
  if(result?.reason==='preview_expired'){
   status.textContent='미리보기 기한이 지났거나 내용이 바뀌었어요. 창을 닫고 다시 열어 주세요.';
   return;
  }
  copy.disabled=save.disabled=false;
  if(!result?.ok)status.textContent=saving?'저장하지 못했어요. 저장 공간과 폴더 권한을 확인하고 다시 시도해 주세요.':'복사하지 못했어요. 다시 시도하거나 TXT로 저장해 주세요.';
  else if(!saving)status.textContent='미리 본 보고서를 복사했어요.';
  else if(result.cancelled)status.textContent='저장을 취소했어요.';
  else{close();say('미리 본 오류보고를 저장했어요.');}
 }
 copy.onclick=()=>perform(false);
 save.onclick=()=>perform(true);
}
