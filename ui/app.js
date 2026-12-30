'use strict';
import {focusTarget,replaceRows} from './row-focus.js';
import {catalogProgress,siteLabel,resultGroup} from '../src/catalog-presentation.js';
import {renderAutomation} from './automation-view.js';
import {registrationButtonLabel,registrationReplyLabel} from '../src/execution-presentation.js';
import {setupCredentials,renderCredentials,openCredential,credentialLabel,credentialAccessNotice,resultLabel,siteWaitLabel} from './credential-view.js';
import {setupReports} from './report-view.js';
import {checkboxSelection,setupPortOptions} from './port-options.js';
import {setupUpdates} from './update-view.js';
import {setupLounge} from './lounge-view.js';
import {setupWindowsStartup} from './windows-startup-view.js';
import {loginFinishMessage} from '../src/login-status.js';
const api=window.doctorGlean,message=document.getElementById('message');let refreshing=false,repeat=false,updateReadySent=false;
const renderUpdate=setupUpdates(api);
const lounge=setupLounge(api,refresh);
const renderPortOptions=setupPortOptions(api,perform);
const progressMessages={
 collect:'강의를 조회하고 있어요.',
 quick:'오늘 확인을 시작했어요. 재개한 작업만 실행해요.',
 daily:'출석·퀴즈 상태를 확인해요. 버튼 제출은 하지 않아요.',
};
let messageRevision=0;
function say(text){messageRevision++;message.textContent=text;}
function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
function listButton(text,...identity){
 const button=node('button',text);button.type='button';
 return focusTarget(button,...identity);
}
async function perform(action,success){
 const previous=messageRevision;
 // A late query acknowledgement must leave newer settings and stop warnings visible.
 const report=text=>{if(success!==progressMessages.collect||messageRevision===previous)say(text);};
 try{
  const r=await action();
  report(typeof success==='function'?success(r):r?.ok?success:r?.reason==='automation_storage_error'?'설정을 저장하지 못해 자동 실행을 중지했어요. 자동 실행 탭에서 복구 방법을 확인해 주세요.':r?.reason==='pause_not_saved'?'현재는 중지했지만 다시 시작하면 이전 작업이 실행될 수 있어요. 저장 문제를 해결한 뒤 전체 중지를 다시 눌러 주세요.':r?.reason==='state_unavailable'?'재개 선택을 해제했어요. 실행 기록 저장을 확인해 주세요.':r?.reason==='data_blocked'?'앱 데이터 사용 설정으로 접속을 보류했어요.':r?.reason==='site_wait'?'사이트의 대기 기한 뒤 다시 열어 주세요.':r?.reason==='busy'?'진행 중인 작업이나 직접 사용하는 사이트 창을 마친 뒤 다시 확인해 주세요.':r?.reason==='paused'?'자동 실행 탭에서 재개할 작업을 선택해 주세요.':r?.reason==='no_selection'?'재개한 작업 중 오늘 실행할 조회·일일 작업이 없어요.':r?.reason==='entry_changed'?'예약이 바뀌었어요. 현재 강의와 회차를 확인한 뒤 다시 시도해 주세요.':r?.reason==='invalid_selection'?'조회할 사이트를 하나 이상 선택해 주세요.':r?.reason==='window_unavailable'?'사이트 창을 만들지 못했어요. 오류보고를 저장해 주세요.':r?.reason==='session_storage_error'?'세션 저장 요청을 마치지 못했어요. 사이트 창을 유지하고 다시 시도해 주세요.':'작업을 완료하지 못했어요.');
  await refresh();return r;
 }catch{report('프로그램 상태를 확인하지 못했어요.');}
}
function sessionLabel(site){
 const s=site.session;if(!s||s.load==='not_opened'&&!s.authSource)return '';
 const errors={window_unavailable:'사이트 창을 만들지 못했어요. 오류보고를 저장해 주세요.',dns_error:'사이트 주소에 연결하지 못했어요.',offline:'인터넷 연결을 확인해 주세요.',time_limit:'사이트 연결 시간이 지났어요.',certificate_error:'인증서를 확인하지 못했어요.',load_failed:'사이트 화면을 불러오지 못했어요.',renderer_stopped:'사이트 창이 중단됐어요.',popup_blocked:'새 창 열기가 차단됐어요. 「로그인 화면」을 이용해 주세요.',navigation_blocked:'허용하지 않은 화면 이동을 막았어요.'};
 if(s.lastError)return errors[s.lastError]??'사이트 연결을 다시 확인해 주세요.';
 if(s.save==='failed')return '세션 저장 요청을 마치지 못했어요. 창을 유지하고 다시 시도해 주세요.';
 const login=s.authSource==='daily_receipt'?'오늘 출석·퀴즈에서 로그인 확인됨':s.authSource==='verified_profile'?'작업용 프로필에서 로그인 확인됨':({authenticated:'마지막 화면에서 로그인 확인됨',login_required:'마지막 화면은 로그인 화면',not_confirmed:'로그인 성공 미확인',loading:'사이트 여는 중'}[s.login]??'로그인 성공 미확인');
 return login+(s.save==='saving'?' · 세션 보관 중':s.save==='flushed'?' · 세션 저장 요청 완료':site.open?' · 로그인 뒤 상단의 「로그인 마침」을 눌러 주세요.':' · 로그인 뒤 다시 조회해 주세요.');
}
function setupNavigation(){
 const tabs=[...document.querySelectorAll('.app-nav [role="tab"]')];
 function activate(selected){
  if(selected.id!=='tab-automation')lounge.discard();
  for(const tab of tabs){
   const active=tab===selected;
   tab.setAttribute('aria-selected',String(active));
   tab.tabIndex=active?0:-1;
   document.getElementById(tab.getAttribute('aria-controls')).hidden=!active;
  }
  window.scrollTo(0,0);
 }
 for(const [index,tab] of tabs.entries()){
  tab.onclick=()=>activate(tab);
  tab.onkeydown=event=>{
   const offsets={ArrowLeft:-1,ArrowRight:1};
   let next=index;
   if(event.key==='Home')next=0;
   else if(event.key==='End')next=tabs.length-1;
   else if(Object.hasOwn(offsets,event.key))next=(index+offsets[event.key]+tabs.length)%tabs.length;
   else return;
   event.preventDefault();
   activate(tabs[next]);
   tabs[next].focus();
  };
 }
}
const dateLabel=new Intl.DateTimeFormat('ko-KR',{month:'long',day:'numeric',weekday:'long',timeZone:'UTC'});
const datePicker=document.getElementById('query-date'),copyButton=document.getElementById('copy');
const copyMemo=document.getElementById('copy-memo'),memoOption=document.getElementById('copy-memo-option');
const cancelButton=document.getElementById('cancel');
cancelButton.textContent='조회 모두 중지';
cancelButton.title='모든 날짜와 사이트에서 진행 중이거나 대기 중인 강의 조회를 중지해요.';
cancelButton.setAttribute('aria-description',cancelButton.title);
const dateFeedback=document.getElementById('query-date-feedback'),collectButton=document.getElementById('collect');
let agendaDate,editingDate=false,collectionRunning=false,scheduleUpdating=false,changingDate;
const agendaApplications=new Set();
const selectedDate=()=>changingDate?.date??agendaDate;
const daySteps=[[document.getElementById('previous-day'),-1],[document.getElementById('next-day'),1]];
// KST date strings represent calendar days, independent of the PC's timezone.
const shiftDay=(day,step)=>new Date(Date.parse(day+'T00:00:00Z')+step*86400000).toISOString().slice(0,10);
const copyWait='선택한 사이트의 강의 조회가 끝나면 간략 목록을 복사할 수 있어요.';
function dateControls(){
 const unavailable=!agendaDate||editingDate||!!changingDate;
 copyButton.disabled=unavailable||scheduleUpdating;
 copyMemo.disabled=unavailable;
 const label=scheduleUpdating?'조회 후 복사 가능':'간략 목록 복사';
 if(copyButton.textContent!==label)copyButton.textContent=label;
 copyButton.title=scheduleUpdating?copyWait:'';
 collectButton.disabled=collectionRunning||unavailable;
 for(const button of agendaApplications)button.disabled=unavailable;
 document.getElementById('today').disabled=!agendaDate||!editingDate&&selectedDate()===datePicker.min;
 for(const [button,step] of daySteps){
  const target=agendaDate&&shiftDay(selectedDate(),step);
  button.disabled=!target||editingDate||target<datePicker.min||target>datePicker.max;
  button.title=editingDate?'날짜 입력을 마치거나 Esc를 눌러 주세요.':button.disabled?
   (step<0?'오늘부터 조회할 수 있어요.':'오늘부터 7일 뒤까지 조회할 수 있어요.'):target+' 일정 보기';
 }
 dateFeedback.hidden=!editingDate&&!changingDate;
 datePicker.setAttribute('aria-invalid',String(editingDate));
 if(editingDate){
  const hint=datePicker.min+'부터 '+datePicker.max+'까지의 날짜를 입력해 주세요. Esc를 누르면 '+selectedDate()+' 일정으로 돌아가요.';
  if(dateFeedback.textContent!==hint)dateFeedback.textContent=hint;
 }else if(changingDate)dateFeedback.textContent=changingDate.date+' 일정을 불러오고 있어요.';
}
dateControls();
function restoreDate(){
 editingDate=false;datePicker.value=selectedDate();dateControls();
}
async function selectDate(date,notice){
 // Chromium emits change even for the first digit or an empty date segment.
 // Do not send those edits to the main process or cancel an active query.
 if(!date||date<datePicker.min||date>datePicker.max){
  editingDate=true;dateControls();return;
 }
 if(date===selectedDate()){restoreDate();if(changingDate?.settled)await refresh();return;}
 editingDate=false;datePicker.value=date;
 const request=changingDate={date,notice,previous:messageRevision};dateControls();
 try{request.ok=(await api.setDate(date))?.ok;}
 catch{request.ok=false;}
 if(changingDate!==request)return;
 request.settled=true;
 try{await refresh();}catch{say('날짜를 확인하지 못했어요. 일정 화면을 다시 확인해 주세요.');}
}
const applicationCheckTime=new Intl.DateTimeFormat('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'});
function renderDoctorvilleApplications(state){
 const targets=state.doctorvilleApplications??[],checkedAt=state.doctorvilleApplicationsCheckedAt;
 const panel=document.getElementById('doctorville-applications');
 panel.hidden=!state.sites.some(site=>site.id==='doctorville'&&site.selected);
 document.getElementById('doctorville-applications-title').textContent='닥터빌 사전 신청'+(targets.length?' '+targets.length+'개':'');
 document.getElementById('doctorville-applications-checked').textContent=checkedAt?'전체 확인 '+applicationCheckTime.format(checkedAt):'';
 const refresh=document.getElementById('doctorville-applications-refresh');
 refresh.disabled=state.collection.running&&state.collection.site==='doctorville'||state.pendingQueries?.some(job=>job.site==='doctorville');
 refresh.onclick=()=>perform(()=>api.refreshDoctorvilleApplications(),'닥터빌 사전 신청 목록의 전체 확인을 요청했어요.');
 replaceRows(document.getElementById('doctorville-application-list'),targets.map(event=>{
  const row=node('article',undefined,'agenda-row');
  row.append(node('p',dateLabel.format(new Date(event.date+'T00:00:00Z'))+' '+event.time+' · '+event.title,'lecture-title'));
  const apply=listButton('신청 페이지 열기',event.date,event.id);
  apply.onclick=()=>perform(()=>api.openDoctorvilleApplication(event.id),'닥터빌 신청 페이지를 열었어요.');
  row.append(apply);return row;
 }));
}
function renderAgenda(state,events,{running,pending}){
 agendaApplications.clear();
 const isToday=state.date===state.today;
 document.getElementById('schedule-title').textContent=isToday?'오늘 강의':'선택일 강의';
 document.getElementById('date').textContent=dateLabel.format(new Date(state.date+'T00:00:00Z'))+' · 한국 시간';
 document.getElementById('schedule-count').textContent=events.length?'강의 '+events.length+'개':'';
 const today=document.getElementById('today');
 today.onclick=()=>selectDate(state.today,'오늘 일정으로 이동했어요.');
 const groups=new Map();
 for(const event of events){
  if(!groups.has(event.time))groups.set(event.time,[]);
  groups.get(event.time).push(event);
 }
 const slots=[];
 for(const [time,entries] of groups){
  const slot=node('section',undefined,'agenda-slot'),heading=node('h3',undefined,'agenda-time');
  const clock=node('time',time);
  clock.dateTime=state.date+'T'+time+'+09:00';
  heading.append(clock);
  const list=node('div',undefined,'agenda-slot-list');
  for(const event of entries){
   const row=node('article',undefined,'agenda-row'),detail=node('div',undefined,'agenda-name');
   detail.append(node('p',event.title,'lecture-title'));
   if(event.site==='hmp'||event.site==='doctorville'){
    const status=event.lectureEnded?'강의 종료':({registered:'신청완료',not_registered:'미신청',closed:'신청마감',unknown:'신청 상태 미확인'})[event.registrationStatus];
    const meta=node('div',undefined,'agenda-registration');
    if(status)meta.append(node('span',status,'site-status'));
    if(event.site==='hmp'&&event.registrationStatus==='not_registered'&&!event.lectureEnded&&api.requestRegistration){
     const label=registrationButtonLabel(state.registration?.lectures[event.id]);
     const key=state.registration?.lectureKeys[event.id],apply=listButton(label,state.date,event.id,key,label);
     apply.disabled=!key||event.stale||!!state.registration?.active||!!state.automation?.active||state.collection.running||!!state.credentials?.active||state.registration?.storageUnavailable===true;
     if(!apply.disabled){agendaApplications.add(apply);apply.disabled=editingDate||!!changingDate;}
     apply.onclick=()=>{
      if(apply.disabled||!agendaApplications.has(apply)||state.date!==datePicker.value)return;
      return perform(()=>api.requestRegistration('catalog',key,undefined,!!state.registration?.lectures[event.id]),registrationReplyLabel);
     };
     meta.append(apply);
    }
    if(meta.childElementCount)detail.append(meta);
   }
   const site=node('div',undefined,'agenda-source');
   site.append(node('span',event.siteName,'site-tag'));
   if(event.stale)site.append(node('span','저장된 목록','muted'));
   row.append(detail,site);list.append(row);
  }
  slot.append(heading,list);slots.push(slot);
 }
 if(!slots.length){
  const empty=node('div',undefined,'agenda-empty');
  const checked=state.sites.filter(site=>site.selected).every(site=>{
   const result=state.results[site.id];
   return ['complete','read'].includes(resultGroup(result));
  });
  const text=running?'강의를 조회하고 있어요.':pending?'강의 조회가 대기 중이에요.':checked?'선택한 사이트에 이 날짜의 강의가 없어요.':
   '확인된 강의가 없어요.';
  empty.append(node('p',text));
  if(!running&&!pending&&!checked)empty.append(node('p','「사이트·계정」에서 사이트별 조회 상태를 확인하세요.','muted'));
  slots.push(empty);
 }
 replaceRows(document.getElementById('lectures'),slots);
 // The picker and main process can both move ahead of the displayed lectures.
 const date=state.date,memo=state.options?.memos?.[date];
 memoOption.hidden=!memo;
 memoOption.title=date+'에 저장한 메모를 간략 목록에 넣어요. 작성 중인 내용은 포함하지 않아요.';
 copyButton.onclick=()=>{
  if(copyButton.disabled)return;
  if(datePicker.value!==date){say('조회 날짜를 확인한 뒤 다시 눌러 주세요.');return;}
  const withMemo=!!memo&&copyMemo.checked;
  return perform(()=>api.copySchedule(date,withMemo?memo:undefined),reply=>reply?.ok?
   date+' 간략 목록을 복사했어요.'+(withMemo?' 저장 메모를 포함했어요.':memo?' 메모는 제외했어요.':''):
   reply?.reason==='memo_changed'?'저장한 메모가 바뀌어 복사하지 않았어요. 메모를 확인한 뒤 다시 눌러 주세요.':
   reply?.reason==='catalog_busy'?copyWait:
   reply?.reason==='invalid_date'?'날짜가 바뀌어 복사하지 않았어요. 일정을 확인한 뒤 다시 눌러 주세요.':'간략 목록을 복사하지 못했어요.');
 };
}
const terms=document.getElementById('terms'),accept=document.getElementById('terms-accept');
const decision=document.getElementById('terms-decision'),dismiss=document.getElementById('terms-close');
terms.oncancel=event=>{if(!decision.hidden)event.preventDefault();};
document.getElementById('terms-open').onclick=()=>terms.showModal();
document.getElementById('terms-quit').onclick=()=>api.quit();
dismiss.onclick=()=>terms.close();
function renderTerms({revision,accepted}){
 if(accepted&&!decision.hidden&&terms.open)terms.close();
 decision.hidden=accepted;dismiss.hidden=!accepted;
 if(accepted)return;
 if(!terms.open)terms.showModal();
 accept.onclick=async()=>{
  accept.disabled=true;
  try{
   const result=await api.acceptTerms(revision);
   if(result?.ok){await refresh();return;}
  }catch{}finally{accept.disabled=false;}
  document.getElementById('terms-error').textContent='동의 기록을 저장하지 못해 실행을 보류했습니다. 저장 공간과 파일 권한을 확인해 주세요.';
 };
}
let clearAnswer;
function renderQuizAnswer(state){
 clearTimeout(clearAnswer);
 const node=document.getElementById('quiz-answer'),quiz=state.automation.today.quizAuto;
 const end=Date.parse(state.today+'T00:00:00+09:00')+86400000;
 const hide=()=>{node.hidden=true;node.textContent='';};
 hide();
 if(state.date!==state.today||!quiz?.answers?.length||Date.now()>=end)return;
 node.textContent='닥터빌 퀴즈 정답 '+quiz.answers.join(', ')+(quiz.status==='complete'?' · 참여 완료':' · 직접 선택·제출해 주세요.');
 node.hidden=false;
 clearAnswer=setTimeout(hide,Math.max(0,end-Date.now()));
}
const usageEnd=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium',hourCycle:'h23'});
function renderUsage(usage){
 const toggle=document.getElementById('usage-toggle'),remove=document.getElementById('usage-delete'),status=document.getElementById('usage-status');
 const error=usage.storageError,retryStop=error==='start'||error==='stop';
 toggle.disabled=!!error&&!retryStop;
 toggle.textContent=retryStop?'기록 중지 다시 저장':usage.enabled?'기록 중지':'7일간 기록';
 toggle.onclick=toggle.disabled?null:()=>perform(()=>api.usage(retryStop||usage.enabled?'stop':'start'),'기록 설정을 저장했어요.');
 remove.textContent=error==='delete'?'기록 삭제 다시 시도':'기록 삭제';
 remove.onclick=()=>perform(()=>api.usage('delete'),'사용량 기록을 삭제했어요.');
 if(error){
  const reason={
   read:'기존 사용량 기록을 읽지 못했어요.',
   start:'기록 시작을 저장하지 못했어요.',
   stop:'기록 중지를 저장하지 못했어요.',
   delete:'사용량 기록을 삭제하지 못했어요.',
  }[error];
  const next=retryStop?'「기록 중지 다시 저장」을 눌러 주세요.':error==='delete'?'「기록 삭제 다시 시도」를 눌러 주세요.':'기존 기록을 지우려면 「기록 삭제」를 눌러 주세요.';
  status.textContent=reason+' 지금은 집계를 중지했지만 앱을 다시 시작하면 이전 기록과 기록 권한이 남아 있을 수 있어요. 저장 공간과 폴더 쓰기 권한을 확인해 주세요. '+next;
  return;
 }
 const mode=usage.enabled?'기록 중 · '+usageEnd.format(usage.until)+' (KST) 종료':'기록 꺼짐 · 7일간 새로 기록하면 이전 수치가 초기화돼요.';
 status.textContent=mode+' · API 요청 '+usage.apiRequests+'회 / 본문 '+usage.apiBodyBytes+'바이트 · 브라우저 관측 '+usage.browserEncodedBytes+'바이트 · 목록 DOM 판독 '+usage.domReads+'회 · 전체 범위 확인 '+usage.catalogComplete+'/'+usage.catalogResults+'건 · Windows 전체 사용량 미측정';
}
async function refresh(){
 if(refreshing){repeat=true;return;}refreshing=true;
 try{
  if(!api){say('프로그램에서 이 화면을 열어 주세요.');return;}
  // Only a snapshot requested after the most recent date change settled can
  // re-enable date-bound actions. A second edit may already be in progress.
  const change=changingDate,waiting=change&&!change.settled;
  const state=await api.state();
  if(change!==changingDate||waiting)return;
  if(!state?.sites){say('프로그램 상태를 확인하지 못했어요.');return;}
  renderTerms(state.terms);
  renderQuizAnswer(state);
  renderUpdate(state.update);
  const dataMode=document.getElementById('data-mode'),retryData=document.getElementById('data-mode-retry');
  dataMode.value=state.dataAccess.mode;
  const saveMode=mode=>perform(()=>api.setDataMode(mode),result=>result?.ok?'데이터 사용 설정을 적용했어요.':
   result?.reason==='pause_not_saved'?'통신 설정과 전체 중지를 저장하지 못했어요. 앱을 닫기 전에 모두 끄기와 전체 중지를 다시 저장해 주세요.':
   '설정을 저장하지 못했어요. 앱 데이터 사용 안내를 확인해 주세요.');
  dataMode.onchange=()=>saveMode(dataMode.value);
  retryData.hidden=state.dataAccess.reason!=='storage_error';
  retryData.onclick=()=>saveMode('off');
  document.getElementById('data-mode-status').textContent=state.dataAccess.allowed?
   '「Wi-Fi에서만 허용」과 「모두 끄기」는 현재 모두 통신을 차단해요. 선택하면 사이트 창이 닫히고 앱이 다시 시작돼요. 메모와 작성 중인 내용을 먼저 저장해 주세요.':({
   wifi_route_unverified:'PC 브라우저와 업데이트의 Wi-Fi 경로를 고정할 수 없어 접속을 보류해요.',
   storage_error:'지금은 통신을 차단했지만 다시 시작하면 이전 설정으로 연결될 수 있어요. 저장 공간과 폴더 권한을 확인한 뒤 앱을 닫기 전에 「모두 끄기 다시 저장」을 눌러 주세요.',
   data_off:'예약·사이트 열기·업데이트 통신이 꺼져 있어요.',
  })[state.dataAccess.reason]??'';
  renderUsage(state.usage);
  document.title=state.appName;document.getElementById('app-name').textContent=state.appName;
  document.getElementById('edition').textContent=state.edition==='developer'?'PC 개발자용 · 검증판':'PC 배포용 · 검증판';
  document.getElementById('version').textContent='PC '+state.version;
  if(change){
   changingDate=null;
   if(!editingDate&&change.previous===messageRevision)say(change.ok&&change.date===state.date?change.notice:'조회 날짜를 바꾸지 못했어요. 표시된 날짜를 확인해 주세요.');
  }else if(agendaDate!==state.date)editingDate=false;
  agendaDate=state.date;
  if(datePicker.min!==state.today)datePicker.min=state.today;
  if(datePicker.max!==state.maxDate)datePicker.max=state.maxDate;
  if(!editingDate&&!changingDate&&datePicker.value!==agendaDate)datePicker.value=agendaDate;
  collectionRunning=state.collection.running;scheduleUpdating=state.scheduleUpdating===true;dateControls();
  // Cancel clears the entire queue, including sites and dates outside this agenda.
  const collecting=state.collection.running||!!state.pendingQueries?.length;
  cancelButton.hidden=!collecting;
  const runState=document.getElementById('run-state');
  runState.textContent=state.resume.pauseSaveError?'자동 실행 중지 · 저장 오류':
   state.automation.storageUnavailable?(state.paused?'자동 실행 중지 · 저장 오류':'저장 오류 · 전체 중지 필요'):!state.dataAccess.allowed?'데이터 접속 보류':state.siteWaitUntrusted?'자동 요청 보류':state.paused?'자동 실행 중지':'자동 실행 허용';
  runState.classList.toggle('enabled',state.dataAccess.allowed&&!state.siteWaitUntrusted&&!state.paused&&!state.automation.storageUnavailable);
  const siteList=document.getElementById('sites'),catalogIds=state.sites.filter(site=>site.catalog).map(site=>site.id);
  const selection=checkboxSelection(siteList,state.sites.filter(site=>site.catalog&&site.selected).map(site=>site.id),
   ids=>api.selectSites(catalogIds.filter(id=>ids.includes(id))));
  const rows=state.sites.map(site=>{
   const row=node('div',undefined,'site'),info=node('div',undefined,'site-info'),label=node('label',undefined,'site-name');
   if(site.catalog){
    const check=document.createElement('input');check.type='checkbox';check.checked=selection.has(site.id);check.disabled=state.collection.running;check.setAttribute('data-site',site.id);
    focusTarget(check,site.id,'select');
    check.addEventListener('change',()=>perform(()=>selection.change(site.id,check.checked),'조회 사이트를 저장했어요.'));label.append(check);
   }
   label.append(document.createTextNode(site.name));info.append(label);
   if(site.catalog){
    const current=state.collection.running&&state.collection.date===state.date&&state.collection.site===site.id;
    info.append(node('p',current?(state.collection.reason==='recovering_login'?'저장 계정 로그인 확인 중…':'조회 중…'):siteLabel(state.results[site.id]),'site-status'));
   }
   const sessionText=sessionLabel(site);if(sessionText)info.append(node('p',sessionText,'session-status'));
   const saved=credentialLabel(site.id,state.credentials,site.serverWait);if(saved)info.append(node('p',saved,'session-status'));
   const actions=node('div',undefined,'site-actions');
   const button=listButton(site.open?'열린 창 보기':'사이트 열기',site.id,'open');
   button.addEventListener('click',()=>perform(()=>api.openSite(site.id),'로그인 뒤 그 창 위쪽의 「로그인 마침」을 눌러 주세요.'));actions.append(button);
   const wait=site.serverWait;
   const waitLabel=siteWaitLabel(wait);
   if(waitLabel){
    actions.append(node('span',waitLabel));
    if(wait.manual){const ack=listButton('직접 확인했어요',site.id,'ack',wait.at,wait.revision);ack.onclick=()=>perform(()=>api.confirmSiteWait(site.id,wait.at,wait.revision),'현재 사이트 상태를 확인했어요.');actions.append(ack);}
   }
   if(site.loginEntry){const login=listButton('로그인 화면',site.id,'login');login.addEventListener('click',()=>perform(()=>api.openLogin(site.id),'로그인 화면을 열었어요. 로그인 뒤 상단의 「로그인 마침」을 눌러 주세요.'));actions.append(login);}
   if(site.open){const finish=listButton(site.catalog?'로그인 마침 · 조회':'로그인 마침',site.id,'finish');finish.addEventListener('click',async()=>{const r=await perform(()=>api.finishLogin(site.id),'세션 저장 요청을 마쳤어요. 조회 결과에서 로그인 상태를 확인해 주세요.');const notice=loginFinishMessage(r?.reason);if(notice)say(notice);});actions.append(finish);}
   const account=listButton('계정 저장·복구',site.id,'account');account.addEventListener('click',()=>openCredential(site.id));actions.append(account);
   const occupied=!!state.automation?.active||!!state.credentials?.active||state.collection.running||site.open;
   if(site.catalog){
    const retry=listButton('이 사이트만 조회',site.id,'retry');retry.disabled=occupied;
    retry.addEventListener('click',()=>perform(()=>api.collectSite(site.id,state.date),progressMessages.collect));actions.append(retry);
    if(state.results[site.id]?.status==='login'&&state.credentials?.vault.sites.some(row=>row.site===site.id)){
     const recover=listButton('저장 계정으로 로그인',site.id,'recover');
     recover.disabled=occupied||!!waitLabel||!state.credentials.vault.available||!!credentialAccessNotice(state);
     recover.addEventListener('click',async()=>{try{const r=await api.recoverCredential(site.id);say(resultLabel(r)+(r.ok?' 강의 목록을 다시 확인해요.':''));await refresh();}catch{say('저장 계정의 로그인 상태를 확인하지 못했어요.');}});actions.append(recover);
    }
   }
   row.append(info,actions);return row;
  });replaceRows(siteList,rows);
  const selected=state.sites.filter(site=>site.selected),events=selected.flatMap(site=>(state.results[site.id]?.events??[]).map(event=>({...event,siteName:site.name,stale:state.results[site.id].stale}))).sort((a,b)=>a.time.localeCompare(b.time)||a.siteName.localeCompare(b.siteName));
  const progress=catalogProgress(state);
  renderAgenda(state,events,progress);
  renderDoctorvilleApplications(state);
  document.getElementById('progress').textContent=progress.text+(collecting?' · 날짜를 바꾸면 모든 조회가 중지돼요.':'');
  renderAutomation(state,api,perform);renderPortOptions(state);
  renderCredentials(state);
  if(!updateReadySent){updateReadySent=true;api.updateReady().catch(()=>{updateReadySent=false;});}
  lounge.render(state);
  const checking=state.automation.daily.running||state.automation.queuedDaily.length;
  // Retire only the original progress message. Preserve later errors and stop warnings.
  if(message.textContent===progressMessages.quick&&(state.paused||!collecting&&!checking))say('');
  if(message.textContent===progressMessages.daily&&!checking)say('');
  if(message.textContent===progressMessages.collect&&!progress.running&&!progress.pending)say('');
 }finally{refreshing=false;if(repeat){repeat=false;refresh().catch(()=>say('프로그램 상태를 확인하지 못했어요.'));}}
}
for(const [button,step] of daySteps)button.onclick=()=>{
 if(!button.disabled)return selectDate(shiftDay(selectedDate(),step),'조회 날짜를 바꿨어요.');
};
datePicker.addEventListener('change',event=>selectDate(event.target.value,'조회 날짜를 바꿨어요.'));
datePicker.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&editingDate){event.preventDefault();restoreDate();}
});
collectButton.addEventListener('click',()=>{if(!collectButton.disabled&&agendaDate===datePicker.value)return perform(()=>api.collect(agendaDate),progressMessages.collect);});
cancelButton.addEventListener('click',()=>perform(()=>api.cancelCollection(),'강의 조회를 모두 중지했어요.'));
document.getElementById('stop').addEventListener('click',()=>perform(()=>api.setPaused(true),'전체 작업을 중지했어요.'));
document.getElementById('quick').addEventListener('click',()=>perform(()=>api.quickRun(),progressMessages.quick));
document.getElementById('daily-check').addEventListener('click',()=>perform(()=>api.checkDaily(true),progressMessages.daily));
document.getElementById('quit').addEventListener('click',()=>api.quit());
setupNavigation();
api?.onAutomationSettings(()=>{
 if(!document.querySelector('dialog[open]')){
  document.getElementById('tab-automation').click();
  document.getElementById('resume').focus();
 }
});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)document.getElementById('resume-dialog').close();
});
setupWindowsStartup(api);
setupReports(api,say);
setupCredentials(api,refresh);
api?.onChanged(()=>refresh().catch(()=>say('프로그램 상태를 확인하지 못했어요.')));
window.addEventListener('focus',()=>refresh().catch(()=>say('프로그램 상태를 확인하지 못했어요.')));
refresh().catch(()=>say('프로그램 상태를 확인하지 못했어요.'));
