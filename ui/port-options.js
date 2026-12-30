import {focusTarget,replaceRows} from './row-focus.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};

// Each IPC write replaces the whole list. A refresh can arrive before the latest reply.
const pendingSelections=new WeakMap();
export function checkboxSelection(group,saved,write){
 const selected=new Set(pendingSelections.get(group)??saved);
 return {
  has:key=>selected.has(key),
  async change(key,checked){
   if(checked)selected.add(key);else selected.delete(key);
   const keys=[...selected];
   pendingSelections.set(group,keys);
   try{return await write(keys);}
   finally{if(pendingSelections.get(group)===keys)pendingSelections.delete(group);}
  },
 };
}

function setupMemo(api,perform){
 const memo=document.getElementById('date-memo'),save=document.getElementById('save-memo');
 const label=document.getElementById('memo-date'),feedback=document.getElementById('memo-feedback');
 const expired=document.getElementById('expired-memo'),previous=document.getElementById('expired-memo-text');
 const drafts=new Map();
 let date,today,saving;
 function paint(){
  const draft=drafts.get(date);
  save.disabled=!draft||!!saving;
  const message=!draft?'':draft===saving?'저장 중…':
   draft.failure==='retention_limit'?'더 늦은 날짜의 메모가 31일분 있어 저장하지 못했어요. 입력한 내용을 복사하고 PC 날짜를 확인해 주세요.':
   draft.failure?'저장하지 못했어요. 다시 시도해 주세요.':'아직 저장하지 않았어요.';
  if(feedback.textContent!==message)feedback.textContent=message;
  // Yesterday is no longer selectable. Keep the latest expired draft for copying only.
  const past=[...drafts.keys()].filter(day=>day<today).sort(),last=past.pop();
  for(const day of past)drafts.delete(day);
  expired.hidden=!last;
  if(previous.value!==(drafts.get(last)?.text??''))previous.value=drafts.get(last)?.text??'';
  if(last)document.getElementById('expired-memo-label').textContent=last+'에 저장하지 않은 메모예요. 필요한 내용을 복사해 주세요.';
 }
 memo.oninput=()=>{
  drafts.set(date,{text:memo.value});
  paint();
 };
 save.onclick=async()=>{
  const day=date,draft=drafts.get(day);
  if(!draft||saving)return;
  saving=draft;paint();
  try{
   const result=await perform(()=>api.saveMemo(day,draft.text),day+' 메모를 저장했어요.');
   if(result?.ok&&drafts.get(day)===draft)drafts.delete(day);
   else if(!result?.ok)draft.failure=result?.reason||'failed';
  }finally{saving=null;paint();}
 };
 return state=>{
  if(date!==state.date){
   if(document.activeElement===memo||document.activeElement===save)document.activeElement.blur();
   date=state.date;label.dateTime=label.textContent=date;memo.disabled=false;
  }
  today=state.today;
  const text=drafts.get(date)?.text??state.options.memos[date]??'';
  if(memo.value!==text)memo.value=text;
  paint();
 };
}
function setupMedigateCounter(api,perform){
 const input=document.getElementById('medigate-counter-page'),save=document.getElementById('save-medigate-counter-page');
 const label=document.getElementById('medigate-month'),feedback=document.getElementById('medigate-counter-feedback');
 let month,draft,saving,notice='';
 function paint(){
  save.disabled=!draft||!!saving;
  const message=!draft?notice:draft===saving?'저장 중…':
   draft.failure==='retention_limit'?'더 늦은 달의 행사 주소가 12개월분 있어 저장하지 못했어요. 입력한 주소를 복사하고 PC 날짜를 확인해 주세요.':
   draft.failure?'저장하지 못했어요. 행사 주소와 저장 공간을 확인해 주세요.':'아직 저장하지 않았어요.';
  if(feedback.textContent!==message)feedback.textContent=message;
 }
 input.oninput=()=>{
  draft={month,url:input.value.trim()};notice='';paint();
 };
 save.onclick=async()=>{
  if(!draft||saving)return;
  const edit=saving=draft;
  paint();
  try{
   const reply=await perform(()=>api.setMedigateCounterPage(edit.url,edit.month),
    edit.month+(edit.url?' 집계 주소를 저장했어요.':' 집계 주소를 자동으로 확인해요.'));
   if(draft!==edit)return;
   if(reply?.ok){input.value=edit.url;draft=null;}
   else edit.failure=reply?.reason||'failed';
  }finally{saving=null;paint();}
 };
 return state=>{
  // The counter follows the current Korean month, even when viewing next month's lectures.
  const current=state.today.slice(0,7);
  if(month!==current){
   if(document.activeElement===input||document.activeElement===save)document.activeElement.blur();
   notice=draft?'달이 바뀌었어요. 새 달의 행사 주소를 확인해 주세요.':'';
   month=current;draft=null;label.dateTime=label.textContent=month;input.disabled=false;
  }
  if(!draft&&input.value!==(state.medigateCounterPage??''))input.value=state.medigateCounterPage??'';
  paint();
 };
}
function setupSurveySettings(api,perform){
 const mode=document.getElementById('survey-mode'),delay=document.getElementById('survey-delay'),reminder=document.getElementById('survey-reminder');
 let pending,saved,sequence=0,confirmed=0,awaitingRefresh=false;
 function paint(){
  if(pending||!saved)return;
  mode.value=saved.mode;delay.value=String(saved.delay);reminder.checked=saved.reminder;
 }
 // Each write replaces all three settings. A stale refresh must not undo an opt-out.
 for(const input of [mode,delay,reminder])input.onchange=()=>{
  const request=++sequence,edit=pending={mode:mode.value,delay:Number(delay.value),reminder:reminder.checked};
  return perform(async()=>{
   try{
    const reply=await api.surveySettings(edit);
    if(reply?.ok&&request>confirmed){confirmed=request;saved=edit;awaitingRefresh=true;}
    return reply;
   }finally{
    if(pending===edit)pending=null;
    paint();
   }
  },'닥터빌 설문 설정을 저장했어요.');
 };
 return (settings,failed)=>{
  mode.disabled=delay.disabled=reminder.disabled=!!failed;
  if(!settings)return;
  // app.js serializes state reads, so at most one can predate the write.
  if(awaitingRefresh){
   awaitingRefresh=false;
   if(settings.mode!==saved.mode||settings.delay!==saved.delay||settings.reminder!==saved.reminder)return;
  }
  saved=settings;paint();
 };
}
export function setupPortOptions(api,perform){
 const renderMemo=setupMemo(api,perform),renderCounter=setupMedigateCounter(api,perform),renderSurveySettings=setupSurveySettings(api,perform);
 return state=>{
  if(!state.options)return;
  renderCounter(state);
  renderMemo(state);
  const settings=state.automation?.surveySettings;
  renderSurveySettings(settings,state.automation?.surveySettingsFailed);
  document.getElementById('survey-status').textContent=state.automation?.surveySettingsFailed?
   '설문 설정을 저장하지 못했어요. 이전 설정이 남아 있을 수 있어요. 저장 공간과 폴더 권한을 확인하고 전체 중지를 저장한 뒤 앱을 다시 열어 설문 설정을 확인해 주세요.':
   state.automation?.surveyStorageUnavailable?'설문 상태를 저장할 수 없어 이번 실행 중 설문 자동 확인을 중단했어요.':'';
  document.getElementById('survey-usage').replaceChildren(...(state.usage?.surveys??[]).map(row=>el('p',
    (row.phase==='survey_reminder'?'설문 마감 알림 확인':'설문 개시 확인')+' · PC '+row.appVersion+' · 확인 '+row.attempts+'회 · 문서 '+row.mainFrameLoads+'회 · 리디렉션 '+row.redirects+'회 · 브라우저 관측 '+(row.browserEncodedBytes===null?'미측정':row.browserEncodedBytes+'바이트'))));
  const daily=document.getElementById('daily-selection');
  const tasks=checkboxSelection(daily,state.options.dailyKeys,keys=>api.selectDaily(keys));
  replaceRows(daily,state.dailyTasks.map(task=>{
   const label=el('label'),input=el('input');
   focusTarget(input,task.key);input.type='checkbox';input.checked=tasks.has(task.key);
   input.onchange=()=>perform(()=>tasks.change(task.key,input.checked),'일일 작업 선택을 저장했어요.');
   label.append(input,document.createTextNode(task.label));return label;
  }));
  const rows=(state.automation?.surveys??[]).map((r,i)=>{
   const row=el('p'),open=el('button','설문 화면 열기'),skip=el('button',r.status==='skipped'?'미참여 종료 취소':'미참여로 종료');
   focusTarget(open,r.key,'open');focusTarget(skip,r.key,skip.textContent);
   open.disabled=r.status==='skipped';skip.disabled=r.status==='complete';
   open.onclick=()=>perform(()=>api.openSurvey(r.key),'선택한 강의에서 직접 참여해 주세요.');skip.onclick=()=>perform(()=>api.skipSurvey(r.key,r.status!=='skipped'),'설문 상태를 이 PC에 저장했어요.');
   const pending=r.status==='open'&&settings?.reminder&&!r.reminderReads&&r.reminderAt>Date.now()?' · 마감 확인 '+new Date(r.reminderAt).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}):'';
   row.append(document.createTextNode((r.title??'설문 '+(i+1))+' · '+({skipped:'미참여 종료',complete:'참여 완료',unknown:'직접 확인',elapsed:'마감',open:'이전에 열림 확인'})[r.status]+pending+' '),open,skip);return row;
  });
  replaceRows(document.getElementById('survey-results'),rows.length?rows:[el('p','조회한 닥터빌 강의가 여기에 표시돼요. 답변은 자동 제출하지 않아요.')]);
 };
}
