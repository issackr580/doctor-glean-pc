'use strict';
(()=>{
 const tools=window.doctorGleanDeveloper;if(!tools)return;
 const section=document.createElement('section');section.className='control';section.style.marginTop='20px';
 const title=document.createElement('h2');title.textContent='개발자용 진단';
 const description=document.createElement('p');description.textContent='진단 파일에는 현재 사이트별 조회·창·세션 보관 상태가 항상 포함돼요. 7일 진단을 켜면 이후 작업 단계와 앱 주 프로세스의 메모리 수치도 추가해요. 계정·쿠키·페이지 원문은 기록하지 않아요.';
 const status=document.createElement('p');status.className='muted';
 const result=document.createElement('p');result.setAttribute('role','status');
 const actions=document.createElement('div');actions.className='query-controls';
 let nextEnabled,changing=false,listRevision=0;
 async function update(){
  if(changing)return;
  const revision=++listRevision,old=select.value;
  select.replaceChildren();reset();
  let state;
  try{state=await tools.status();}catch{}
  if(revision!==listRevision)return;
  const error=state?.storageError||(state?.unavailable?'read':'');
  // A failed opt-out stops recording in memory. Retrying it must still send false.
  nextEnabled=error==='disable'?false:error||typeof state?.enabled!=='boolean'?undefined:!state.enabled;
  toggle.disabled=nextEnabled===undefined;
  toggle.textContent=toggle.disabled?'진단 설정 불가':error==='disable'?'진단 끄기 다시 저장':nextEnabled?'7일 진단 켜기':'진단 끄기';
  clear.textContent=error==='clear'?'진단 삭제 다시 시도':'진단 삭제';
  if(error){
   const reason={
    read:'기존 진단 기록을 읽지 못했어요.',
    write:'진단 설정이나 기록을 저장하지 못했어요.',
    disable:'진단 끄기 설정을 저장하지 못했어요.',
    clear:'진단 기록을 삭제하지 못했어요.',
   }[error];
   const retry=error==='disable'?'「진단 끄기 다시 저장」을 눌러 주세요.':error==='clear'?'「진단 삭제 다시 시도」를 눌러 주세요.':'기존 기록을 지우려면 「진단 삭제」를 눌러 주세요.';
   status.textContent=reason+' 지금은 진단을 중지했지만 앱을 다시 시작하면 이전 설정과 기록이 남아 있을 수 있어요. 저장 공간과 폴더 쓰기 권한을 확인해 주세요. '+retry;
   return;
  }
  if(toggle.disabled){status.textContent='진단 상태를 확인하지 못했어요. 「회차 목록 새로고침」을 눌러 다시 확인해 주세요.';return;}
  status.textContent=(state.enabled?'7일 진단 켜짐':'7일 진단 꺼짐')+' · 기록 '+state.eventCount+'개'+(state.dailyLimitReached?' · 오늘 기록 한도 도달 · 이후 이력이 누락될 수 있어요.':'');
  if(state.enabled)await list(revision,old);
 }
 async function changeRecording(action){
  changing=true;toggle.disabled=true;listRevision++;select.replaceChildren();reset();
  try{return await action();}finally{changing=false;}
 }
 function button(label,fn){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.onclick=async()=>{
   if(b.disabled||changing)return;
   b.disabled=true;
   try{await fn();}catch{result.textContent='진단 도구를 실행하지 못했어요.';}
   try{await update();}finally{if(b!==toggle)b.disabled=false;}
  };
  actions.append(b);return b;
 }
 const toggle=button('진단 상태 확인 중',async()=>{const r=await changeRecording(()=>tools.setEnabled(nextEnabled));result.textContent=r.ok?'진단 설정을 저장했어요.':'진단 설정을 저장하지 못했어요.';});
 toggle.disabled=true;
 button('진단 파일 저장',async()=>{const r=await tools.export();result.textContent=r.ok?r.cancelled?'저장을 취소했어요.':'진단 파일을 저장했어요.':'진단 파일을 저장하지 못했어요.';});
 const clear=button('진단 삭제',async()=>{const r=await changeRecording(()=>tools.clear());result.textContent=r.ok?'진단을 끄고 기록을 삭제했어요.':'진단 기록을 삭제하지 못했어요.';});
 button('연결 정책 점검',async()=>{const r=await tools.policyCheck();const passed=r.checks?.filter(row=>row.passed).length??0;result.textContent='연결 정책 점검 '+passed+'/'+(r.checks?.length??0)+' 통과 · 실제 사이트 접속 검사는 아니에요.';});
 const focus=document.createElement('div'),heading=document.createElement('h3');heading.textContent='입장 회차별 경과·보고';
 const info=document.createElement('p');info.textContent='진단을 켠 뒤 관찰한 회차만 표시해요. 종료 기록이 없으면 원인은 미확인이에요. 버튼 요청·응답·화면 이동은 실제 입장·출석 성공과 달라요.';
 const select=document.createElement('select');select.id='entry-report-select';select.setAttribute('aria-label','보고할 입장 회차');
 const preview=document.createElement('textarea');preview.id='entry-report-preview';preview.readOnly=true;preview.rows=12;preview.style.width='100%';preview.setAttribute('aria-label','가림 처리한 회차 보고서 미리보기');
 const summary=document.createElement('p');summary.id='entry-report-summary';
 const note=document.createElement('p');note.textContent='미리본 내용 그대로 저장·복사해요. 파일·클립보드의 사본은 진단 삭제 후에도 남을 수 있어요.';
 let selection;
 // Re-selecting the same execution after a change still needs a fresh preview.
 function reset(){
  selection={id:select.value};
  preview.value='';summary.textContent='';
  show.disabled=!select.value;save.disabled=copy.disabled=true;
 }
 const labels={doctorville:'닥터빌',keymedi:'키메디',hmp:'한미',intermd:'인터엠디',medigate:'메디게이트',bluepharm:'블루팜'};
 async function list(revision,old){
  let r;
  try{r=await tools.entryList();}
  catch{if(revision===listRevision)result.textContent='회차 목록을 불러오지 못했어요.';return;}
  if(revision!==listRevision||!r?.enabled)return;
  for(const row of r.records??[]){
   const option=document.createElement('option');option.value=row.executionId;
   option.textContent=(labels[row.site]??row.site)+' · '+row.date+' '+row.time+' · '+(row.kind==='entry'?'입장':row.kind==='prepare'?'준비':'사전 검사')+' '+(row.slot+1)+'회차 · '+(row.manualReported?'직접 입장 표시':row.clickResponseRecorded?'클릭 응답 있음':row.attemptRecorded?'실행 요청 있음':'클릭 응답 없음')+(row.terminalRecorded?' · 종료 기록 있음':' · 종료 미기록');
   select.append(option);
  }
  if([...select.options].some(o=>o.value===old))select.value=old;
  reset();
 }
 const reload=document.createElement('button');reload.type='button';reload.textContent='회차 목록 새로고침';
 reload.onclick=async()=>{
  if(reload.disabled||changing)return;
  reload.disabled=true;
  try{await update();}finally{reload.disabled=false;}
 };
 function action(text,send,apply){
  const b=document.createElement('button');b.type='button';b.textContent=text;
  b.onclick=async()=>{
   if(b.disabled||changing)return;
   if(b===show)reset();
   const request=selection;
   const current=()=>request===selection&&request.id===select.value;
   if(!current()||!request.id||b!==show&&!request.token)return;
   show.disabled=save.disabled=copy.disabled=true;
   try{
    const reply=await send(request);
    if(current())apply(reply,request);
   }catch{
    if(current())result.textContent='회차 보고서를 처리하지 못했어요.';
   }finally{
    if(current()){show.disabled=false;save.disabled=copy.disabled=!request.token;}
   }
  };
  return b;
 }
 const show=action('선택 회차 미리보기',row=>tools.entryPreview(row.id),(r,row)=>{
  if(!r.ok){result.textContent='진단을 켠 뒤 기록한 회차를 선택해 주세요.';return;}
  preview.value=r.text;summary.textContent=r.summary.join(' ');row.token=r.token;
 });
 function exportResult(r,success){
  if(!r.ok&&r.reason){result.textContent='회차 보고서를 처리하지 못했어요.';return;}
  if(!r.ok){reset();result.textContent='미리보기가 만료됐어요. 다시 미리봐 주세요.';return;}
  result.textContent=r.cancelled?'저장을 취소했어요.':success;
 }
 const save=action('미리본 보고서 저장',row=>tools.entrySave(row.token),r=>exportResult(r,'회차 보고서를 저장했어요.'));
 const copy=action('미리본 보고서 복사',row=>tools.entryCopy(row.token),r=>exportResult(r,'회차 보고서를 복사했어요.'));
 reset();select.onchange=reset;
 focus.append(heading,info,select,reload,show,summary,preview,save,copy,note);
 section.append(title,description,status,actions,result,focus);document.querySelector('footer').before(section);update().catch(()=>{status.textContent='진단 상태를 확인하지 못했어요.';});
})();
