import {focusTarget,replaceRows} from './row-focus.js';
const FEATURES=[['dailyClaim','출석·캡슐 자동 수령'],['quizAuto','닥터빌 당일 퀴즈 정답 확인 · 직접 제출'],['brand','키메디 브랜드관 · 하루 최대 2회'],['entry','오늘 강의 자동 입장']];
import {dailyEvidenceLabel,entrySummary,entrySessionSummary,entryFailureLabel,entryEvidenceLabel,preflightLabel,entryRunVersion,canRegisterEntry,canPreflightEntry,upcomingPreflight,registrationButtonLabel,registrationReplyLabel} from '../src/execution-presentation.js';
import {automaticEntrySite} from '../src/entry-support.js';
import {checkboxSelection} from './port-options.js';
const LABELS={complete:'완료',success:'완료',pending:'직접 참여 가능',none:'오늘 참여 기회 없음',offday:'진행 없는 날',scheduled:'시작 전',login:'로그인 필요',ended:'배너 없음 · 오늘 종료',running:'확인 중',reserved:'예약됨',attempting:'버튼 실행 · 결과 확인 중',clicked:'입장 버튼 실행',manual_clicked:'직접 입장 기록',expired:'기한 종료',cancelled:'취소됨',blocked:'사이트에서 직접 확인 필요',ambiguous:'대상 강의 확인 필요',not_registered:'미신청',lecture_ended:'강의 종료',not_open:'입장 버튼 아직 없음',button_missing:'입장 버튼 확인 필요',target_missing:'대상 강의 확인 필요',busy:'다른 창 사용 중',network:'연결 확인 필요',wrong:'오답 안내 · 자동 재제출 안 함',missed:'실행 기한 지남',stopped:'확인 종료',unknown:'결과 확인 필요'};
const reasonLabels={api_read_only_ready:'오늘 정답을 확인했어요. 강의 일정에서 볼 수 있어요.',docple_visible_receipt:'열린 달력에서 오늘 출석 완료 확인',hmp_login_before_claim:'로그인 필요 · 캡슐 수령 시도 전',brand_recommendation_unavailable:'추천 배너가 없어 오늘 확인을 종료했어요.',brand_previous_no_banner:'추천 배너가 없어 남은 회차도 종료했어요.',brand_daily_limit:'오늘 참여 기회를 모두 사용했어요.',brand_closed:'선착순 참여가 마감됐어요.',duplicate_prevented:'이미 시도한 기록이 있어 다시 제출하지 않아요.',manual_view_open:'열린 사이트 창을 마친 뒤 다시 확인해 주세요.',login_required:'사이트를 열어 로그인해 주세요.',today_quiz_missing:'오늘 퀴즈를 찾지 못했어요. 제출하지 않았어요.',already_participated:'사이트에서 이미 참여한 상태를 확인했어요.',success_receipt:'사이트의 정답·포인트 완료 안내를 확인했어요.',read_only:'상태만 확인했어요.',navigation_unconfirmed:'강의창 이동을 확인하지 못했어요.'};
const playback={playing_observed:'영상 진행 관찰',requested:'재생 요청 · 확인 필요',gesture_required:'직접 재생 필요',play_failed:'재생 요청 실패',inaccessible:'영상 상태 읽기 불가',no_video:'동영상 확인 못 함',navigation_unconfirmed:'강의창 이동 확인 못 함',not_checked:'재생 미확인',not_ready:'재생 준비 미확인'};
const clock=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(value):'';
function el(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function button(label,action,...target){
 const b=el('button',label);b.type='button';b.onclick=action;
 return focusTarget(b,...target,label);
}
const resumeDialogs=new WeakMap();
function openResume({epoch,choices},api,perform){
 const dialog=document.getElementById('resume-dialog'),list=document.getElementById('resume-choices');
 if(dialog.open)return;
 const apply=document.getElementById('resume-apply'),cancel=document.getElementById('resume-cancel'),feedback=document.getElementById('resume-feedback');
 const selected=new Set();
 let rows,phase='';
 const current=()=>dialog.open&&resumeDialogs.get(dialog)===sync;
 function update(note=''){
  apply.disabled=!!phase||!selected.size;
  cancel.disabled=phase==='submitting';
  for(const input of list.querySelectorAll('input'))input.disabled=!!phase;
  const warn=[...selected].some(key=>rows.get(key).warning);
  feedback.textContent=phase==='checking'?'재개할 작업을 확인하고 있어요.':phase==='submitting'?'재개 요청을 처리하고 있어요.':
   note+(!rows.size?'자동 실행 설정 또는 조회 사이트를 먼저 선택해 주세요.':
    selected.size+'개 선택'+(warn?' · 재개 전에 사이트의 자동화 제한과 이용 위험을 확인해 주세요.':''));
 }
 function sameChoices(next){
  return rows?.size===next.length&&next.every(row=>{
   const old=rows.get(row.key);
   return old&&old.site===row.site&&old.name===row.name&&old.label===row.label&&old.warning===row.warning;
  });
 }
 // Settings can change without a new pause epoch. Never reselect a retired grant.
 function sync(next){
  if(sameChoices(next))return;
  const fields=new Map(),previous=rows;
  rows=new Map(next.map(row=>[row.key,row]));
  for(const key of selected)if(!rows.has(key))selected.delete(key);
  list.replaceChildren();
  for(const row of next){
   if(!fields.has(row.site)){
    const field=el('fieldset');
    field.append(el('legend',row.name+(row.warning?' · 자동화 제한 공지':''),row.warning?'warning':''));
    fields.set(row.site,field);list.append(field);
   }
   const label=el('label',undefined,'feature'),input=el('input');
   input.type='checkbox';input.value=row.key;input.checked=selected.has(row.key);
   input.onchange=()=>{
    if(phase||!current()||rows.get(row.key)!==row)return;
    if(input.checked)selected.add(row.key);else selected.delete(row.key);
    update();
   };
   label.append(input,document.createTextNode(row.label));fields.get(row.site).append(label);
  }
  update(previous?'설정이 바뀌었어요. 선택을 다시 확인해 주세요. ':'');
 }
 cancel.onclick=()=>{if(!cancel.disabled)dialog.close();};
 dialog.oncancel=event=>{if(cancel.disabled)event.preventDefault();};
 apply.onclick=async()=>{
  if(!current()||!selected.size||phase)return;
  const before=rows;
  phase='checking';update();
  let latest;
  try{latest=await api.state();}catch{}
  if(!current())return;
  phase='';
  if(!latest?.automation||!Array.isArray(latest.resume?.choices)){update('재개 목록을 확인하지 못했어요. 다시 시도해 주세요. ');return;}
  if(!latest.paused||latest.resume.epoch!==epoch||latest.resume.pauseSaveError||latest.automation.storageUnavailable||latest.dataAccess?.reason==='storage_error'){dialog.close();return;}
  if(rows!==before){update('설정이 바뀌었어요. 선택을 다시 확인해 주세요. ');return;}
  if(!sameChoices(latest.resume.choices)){sync(latest.resume.choices);return;}
  phase='submitting';update();
  const result=await perform(()=>api.setPaused(false,[...selected],epoch),reply=>reply?.ok?'선택한 작업만 재개했어요.':
   reply?.reason==='cancelled'?'재개를 취소했어요.':
   reply?.reason==='stop_marker_error'?'중지 표시를 해제할 수 없어 재개하지 않았어요. 앱 데이터 폴더의 상태와 권한을 확인해 주세요.':
   '재개하지 못했어요. 설정과 저장 공간을 확인한 뒤 다시 선택해 주세요.');
  if(!current())return;
  phase='';
  if(result?.ok){dialog.close();return;}
  update(result?.reason==='cancelled'?'':'재개 상태와 설정을 다시 확인해 주세요. ');
 };
 dialog.dataset.epoch=String(epoch);
 resumeDialogs.set(dialog,sync);
 sync(choices);dialog.showModal();
}

function renderResume(state,api,perform){
 const dialog=document.getElementById('resume-dialog'),button=document.getElementById('resume');
 const {epoch,choices,active,pauseSaveError}=state.resume;
 const dataError=state.dataAccess?.reason==='storage_error';
 const unavailable=state.automation.storageUnavailable||dataError||!!pauseSaveError;
 // A tray stop has no renderer reply. Keep the warning across all tabs and late IPC replies.
 const warning=document.getElementById('pause-warning');
 const notice=pauseSaveError==='pause_not_saved'?
  '현재는 중지했지만 다시 시작하면 이전 작업이 자동 실행될 수 있어요. 앱을 닫기 전에 저장 공간과 폴더 권한을 확인하고 자동 실행 탭에서 「전체 중지」를 다시 눌러 주세요.':
  pauseSaveError?'재개 선택을 해제했지만 실행 기록을 저장하지 못했어요. 저장 공간과 폴더 권한을 확인하고 자동 실행 탭에서 「전체 중지」를 다시 눌러 주세요.':'';
 if(warning.textContent!==notice)warning.textContent=notice;
 warning.hidden=!notice;
 if(dialog.open&&(unavailable||!state.paused||String(epoch)!==dialog.dataset.epoch))dialog.close();
 else if(dialog.open)resumeDialogs.get(dialog)?.(choices);
 button.disabled=state.paused&&!!unavailable;
 button.textContent=state.paused?'선택 재개':'자동 실행 중지';
 button.onclick=state.paused?()=>openResume(state.resume,api,perform):()=>perform(()=>api.setPaused(true),'자동 실행을 중지했어요.');
 if(pauseSaveError){
  document.getElementById('resume-summary').textContent='전체 중지 저장을 마친 뒤 재개할 수 있어요.';
  return;
 }
 if(dataError){
  document.getElementById('resume-summary').textContent='앱 데이터 설정을 저장할 수 없어 재개할 수 없어요. 설정·도움말에서 「모두 끄기 다시 저장」을 눌러 주세요.';
  return;
 }
 if(unavailable){
  document.getElementById('resume-summary').textContent='설정을 저장하지 못해 재개할 수 없어요. 저장 공간과 폴더 권한을 확인한 뒤 전체 중지를 눌러 주세요. 중지 상태를 저장한 후 앱을 완전히 종료하고 다시 열어 설정을 확인해 주세요.';
  return;
 }
 const enabled=choices.filter(row=>active.includes(row.key)).map(row=>row.name+' '+row.label);
 document.getElementById('resume-summary').textContent=state.paused?
  '자동 실행 중지 중 · 설정을 확인하고 재개할 작업을 선택하세요.':
  (enabled.length?'재개한 작업 · '+enabled.join(' / '):'현재 실행할 작업이 없습니다.')+' 변경하려면 전체 중지 후 다시 선택하세요.';
}

const waitWarning='PC 시계 또는 사이트 대기 기록을 확인할 수 없어 자동 요청을 보류했어요.';
// Resume choices already reflect the current feature and site settings.
function quickScope(state){
 if(state.resume.pauseSaveError)return '전체 중지 저장을 마친 뒤 재개할 수 있어요.';
 if(state.automation.storageUnavailable)return '저장 오류로 한 번에 실행할 수 없어요. 자동 실행 탭에서 복구 방법을 확인해 주세요.';
 if(state.dataAccess?.allowed===false)return '앱 데이터 사용이 제한되어 한 번에 실행할 수 없어요.';
 if(state.siteWaitUntrusted)return waitWarning;
 if(state.paused)return '한 번에 실행하려면 자동 실행 탭에서 강의 조회나 일일 작업을 선택해 재개해 주세요.';
 const {choices,active}=state.resume;
 const enabled=choices.filter(row=>active.includes(row.key));
 const catalogs=enabled.filter(row=>row.key.endsWith(':catalog'));
 const daily=enabled.filter(row=>state.dailyTasks.some(task=>task.key===row.key));
 if(!catalogs.length&&!daily.length)return '재개한 작업 중 한 번에 실행할 강의 조회나 일일 작업이 없어요.';
 const claims=daily.filter(row=>!row.key.endsWith(':quiz'));
 const quizzes=daily.filter(row=>row.key.endsWith(':quiz'));
 const sites=new Set([...catalogs,...daily].map(row=>row.site));
 const logins=enabled.filter(row=>row.key.endsWith(':login')&&sites.has(row.site));
 const parts=[];
 if(catalogs.length)parts.push('강의 조회 · '+catalogs.map(row=>row.name).join(', '));
 if(claims.length)parts.push('자동 출석·수령 가능 · '+claims.map(row=>row.label).join(', '));
 if(quizzes.length)parts.push(quizzes.map(row=>row.name+' 퀴즈 확인').join(', ')+' (직접 제출)');
 if(logins.length)parts.push('저장 계정 자동 로그인 가능 · '+logins.map(row=>row.name).join(', '));
 return '오늘 한 번에 실행 — '+parts.join(' / ');
}

export function renderAutomation(state,api,perform){
 const a=state.automation;if(!a)return;
 const features=document.getElementById('standard-features');
 replaceRows(features,FEATURES.map(([key,label])=>{
  const row=el('label',undefined,'feature');const check=focusTarget(document.createElement('input'),key);check.type='checkbox';check.checked=a.features[key];check.onchange=()=>perform(()=>api.setFeature(key,check.checked),'자동 실행 기능 설정을 저장했어요.');row.append(check,document.createTextNode(label));return row;
 }));
 renderResume(state,api,perform);
 const scope=quickScope(state);
 document.getElementById('quick-scope').textContent=scope;
 document.getElementById('quick').title=scope;
 const entrySites=document.getElementById('entry-sites');
 const sites=checkboxSelection(entrySites,a.automaticEntrySites,ids=>api.setEntrySites(ids));
 replaceRows(entrySites,state.sites.filter(site=>['doctorville','medigate','intermd','bluepharm','keymedi','hmp','docple','whodadoc','dtalks'].includes(site.id)).map(site=>{
  const label=el('label',undefined,'feature'),check=document.createElement('input');
  focusTarget(check,site.id);
  check.type='checkbox';check.disabled=!automaticEntrySite(site.id);check.checked=!check.disabled&&sites.has(site.id);
  if(!check.disabled)check.onchange=()=>perform(()=>sites.change(site.id,check.checked),'자동 입장 사이트를 저장했어요.');
  label.append(check,document.createTextNode(site.name+(check.disabled?' · 자동 입장 중단 · 직접 이용 가능':'')+(site.id==='hmp'?' · 시작·25분, 실패 확인 시 35분':'')+(check.checked&&!site.selected?' · 강의 조회 선택·갱신 필요':'')));return label;
 }));
 document.getElementById('automation-state').textContent=state.resume.pauseSaveError?'자동 실행 중지됨 · 전체 중지를 다시 저장해 주세요.':
  a.storageUnavailable?'설정을 저장하지 못했어요. 위의 복구 안내를 확인해 주세요.':
  state.dataAccess?.allowed===false?'앱 데이터 사용이 제한되어 예약·수동 조회·업데이트를 보류하고 있어요.':
  state.siteWaitUntrusted?waitWarning:state.paused?'자동 실행 중지됨 · 상태 확인과 수동 조회는 사용할 수 있어요.':
  a.active?'작업 중 · '+({daily:'출석·퀴즈·브랜드관',entry:'자동 입장',prepare:'한미 입장 준비',lounge:'닥터라운지',preflight:'예약 사전 검사 · 클릭 없음',survey:'설문 개시 확인',survey_reminder:'설문 마감 알림 확인',schedule:'예약 일정 확인 · 클릭 없음'})[a.active]:'자동 실행 허용됨 · 체크한 기능만 실행해요.';
 document.getElementById('daily-progress').textContent=a.daily.running?(a.daily.readOnly?'상태만 확인 · 제출 없음 · ':'자동 기능 확인 · ')+a.daily.progress:a.queuedDaily.length?'현재 작업을 마치면 출석·퀴즈를 확인해요.':a.daily.readOnly===true?'최근 상태 확인 종료 · 로그인·출석·퀴즈 제출은 하지 않았어요.':'';
 document.getElementById('daily-results').replaceChildren(...state.dailyTasks.map(task=>{
  const r=a.today.daily[task.key],row=el('div',undefined,'task-row');row.append(el('strong',task.label),el('span',r?(LABELS[r.status]??'확인 필요'):'미확인'));
  if(r){const detail=(r.reason==='site_wait'?(r.attempted?'출석 처리 결과 미확인':'자동 확인 보류')+(r.waitUntil&&r.waitUntil<=8640000000000000?' · 대기 기한 '+clock(r.waitUntil):''):reasonLabels[r.reason])??(r.attempted&&r.status==='unknown'?'실행 결과가 불확실해 다시 제출하지 않아요.':'');if(detail)row.append(el('p',detail,'muted'));const evidence=dailyEvidenceLabel(r);if(evidence)row.append(el('p',evidence+' · 확인 '+clock(r.checkedAt),'muted'));}return row;
 }));
 const entries=a.entries.map(job=>{
  const row=el('article',undefined,'lecture entry-row'),content=el('div'),site=state.sites.find(s=>s.id===job.site)?.name??'';
  const checking=['running','attempting'].includes(job.status);
  const status=job.attemptConflict?'입장 시도 기록이 있어 자동 입장을 멈췄어요. 사이트에서 결과를 확인해 주세요.':
   job.interrupted?'확인 중단 · 입장 여부를 사이트에서 직접 확인해 주세요.':
   job.site==='medigate'&&job.status==='attempting'?'월간 수강 집계 확인 중':LABELS[job.status]??'확인 필요';
  content.append(el('p',site+' · '+job.time,'lecture-site'),el('p',job.title,'lecture-title'),el('p',status,'site-status'));
  if(job.schedulePairSchema===1){
   content.append(el('p','일정 두 회차 · '+job.schedulePlan.map(p=>p.time).join(' / ')+' · 현재 '+(job.scheduleSlot+1)+'회차','muted'));
   for(const receipt of job.attempts??[]){
    if(receipt.slot===job.slot||receipt.slot===job.receipt?.slot)continue;
    const occurrence=job.schedulePlan.find(p=>p.slot===receipt.slot);
    const evidence=entryEvidenceLabel({site:job.site,receipt});
    if(occurrence&&evidence)content.append(el('p',occurrence.time+' 회차 · '+evidence,'muted'));
   }
  }
  if(job.receipt?.watchObserved===true)content.append(el('p','해당 닥플 watch 문서 로드 확인 · 영상·적립은 별도 확인','muted'));
  if(!job.attemptConflict&&job.status==='reserved')content.append(el('p',state.paused||!state.resume.active.includes(job.site+':entry')||!a.features.entry||!a.automaticEntrySites.includes(job.site)?'자동 입장 중지 중 · 예약 보존':
   job.manualBusy?'사이트 창이나 계정 작업이 끝나면 예약 기한 안에 다시 확인해요.':'다음 확인 '+clock(job.nextAt??job.due),'muted'));
  const revision=job.scheduleChanges?.at(-1);if(revision)content.append(el('p','일정 확인 '+clock(revision.checkedAt)+' · '+revision.oldTime+' → '+revision.time+(revision.recovered?' · 미입장 예약 복구':' · 예약 갱신'),'muted'));
  const previous=checking||canPreflightEntry(job)&&job.preflight?.checkedAt>job.receipt?.checkedAt;
  const failure=entryFailureLabel(job);if(failure)content.append(el('p',(previous?'이전 실행 · ':'')+failure,'site-status'));
  const evidence=entryEvidenceLabel(job);
  const priorTime=job.schedulePairSchema===1&&job.receipt?.slot!==job.slot&&job.schedulePlan.find(p=>p.slot===job.receipt?.slot)?.time;
  if(evidence&&(!job.attemptConflict||job.receipt)&&(!checking||job.receipt))content.append(el('p',(priorTime?priorTime+' 회차 · ':checking?'이전 실행 · ':'')+evidence,'muted'));
  if(job.receipt?.checkedAt){const version=entryRunVersion(job);content.append(el('p','최근 결과 '+clock(job.receipt.checkedAt)+(job.receipt.checkedAt<state.processStartedAt?' · 이번 프로그램 시작 전 기록':'')+(version&&job.lastStartedAt?' · 실제 시작 '+clock(job.lastStartedAt):'')+(version?' · PC '+version:' · 실행 버전 미기록'),'muted'));}
  if(job.preflight&&canPreflightEntry(job))content.append(el('p','사전 검사 '+clock(job.preflight.checkedAt)+' · '+preflightLabel(job.preflight)+(job.preflight.reads!==undefined?' · 판독 '+job.preflight.reads+'회':''),'muted'));
  const registration=state.registration?.entries[job.key];if(registration)content.append(el('p',(registration.state==='confirmed'?'수강 신청 완료 상태 확인':'수강 신청 시도 · 완료 미확인')+' · '+clock(registration.updatedAt),'muted'));
  if(job.site==='hmp'||job.repeatSchema===1){
   content.append(el('p',job.site==='hmp'?(job.hmpRepeatSchema===2?'시작·25분 · 명확한 25분 실패 때만 35분 · 각 90초 안에 실행':'이전 10분 정책 기록 · 자동 재실행 안 함'):'자동 입장 중단 · 이전 회차 기록','muted'));
   for(const attempt of job.attempts??[])content.append(el('p',clock(attempt.due)+' · '+(LABELS[attempt.status]??'확인 필요')+(attempt.playback?' · '+playback[attempt.playback]:''),'muted'));
  }
  const actions=el('div',undefined,'query-controls');
  const entryButton=(label,action)=>button(label,action,job.key,job.date,job.time,job.slot,job.actions?.scope);
  if(canRegisterEntry(job)&&api.requestRegistration){const apply=entryButton(registrationButtonLabel(registration),()=>perform(()=>api.requestRegistration('entry',job.key,job.actions?.scope,!!registration),registrationReplyLabel));apply.disabled=!!state.registration?.active||!!a.active||state.collection.running||!!state.credentials?.active||state.registration?.storageUnavailable===true;actions.append(apply);}
  if(api.preflightEntry&&canPreflightEntry(job)){const check=entryButton('사전 검사 · 클릭 없음',()=>perform(()=>api.preflightEntry(job.key,job.actions?.scope),'읽기 전용 사전 검사를 마쳤어요. 실제 입장·적립 성공은 별도 확인해 주세요.'));check.disabled=!!a.active||state.collection.running||!!state.credentials?.active;actions.append(check);}
  if(job.actions){
   const {scope,manual,retry}=job.actions;
   const edit=(label,apply,message)=>actions.append(button(label,()=>perform(()=>apply(job.key,scope),
    result=>result?.ok?message:'예약을 변경하지 못했어요. 현재 회차와 입장 기록을 확인해 주세요.'),scope));
   edit('예약 취소',api.cancelEntry,'예약을 취소했어요.');
   if(manual)edit('직접 입장했어요',api.markManualEntry,'직접 입장한 기록을 남겼어요.');
   if(retry)edit('다시 예약',api.retryEntry,'원래 기한 안에서 다시 예약했어요.');
  }
  content.append(actions);row.append(content);return row;
 });
 if(!entries.length)entries.push(el('p','오늘 조회한 강의 중 선택한 사이트의 입장 예약이 여기에 표시돼요.','muted'));
 const summary=entrySummary(a.entries),overview=el('p',`예약 ${summary.reservations}건 · 대기 ${summary.waiting}건 · PC 클릭 ${summary.pcClickedJobs}강의/${summary.pcClicks}회 · 확인 필요 ${summary.needsAttention}건`,'site-status');
 const session=entrySessionSummary(a.entries,state.processStartedAt),sessionInfo=el('p',`이번 프로그램 실행 후 PC 클릭 ${session.currentClicks}회 · 시작 전 기록 ${session.previousClicks}회`+(session.undatedClicks?` · 실행 시각 미기록 ${session.undatedClicks}회`:'')+' · 영상·적립 완료는 별도 확인','muted');
 const batch=button('예정 예약 일괄 사전 검사 · 클릭 없음',()=>perform(()=>api.preflightUpcoming(),'사전 검사 처리를 마쳤어요. 검사 수와 예약별 결과를 확인해 주세요. 입장·적립 성공은 별도예요.'),state.today);
 const now=Date.now(),upcoming=a.entries.some(job=>upcomingPreflight(job,a.automaticEntrySites,now));
 batch.disabled=!api.preflightUpcoming||!!a.active||state.collection.running||!!state.credentials?.active||!upcoming;
 batch.title=upcoming?'자동 입장 사이트로 선택한 곳의 예정 예약을 확인해요.':'선택한 자동 입장 사이트에 검사할 예정 예약이 없어요.';
 const progress=a.preflight,progressInfo=el('p',progress?`예약 사전 검사 ${progress.running?'진행 중':'종료'} · 처리 ${progress.completed}/${progress.total}건 · 건너뜀 ${progress.skipped}건`+(progress.ready!==undefined?` · 버튼 확인 ${progress.ready} · 시작 전 대기 ${progress.waiting} · 로그인 필요 ${progress.login} · 확인 필요 ${progress.unresolved}`:'')+(progress.reason==='cancelled'||progress.reason==='entry_priority'?' · 중단됨, 남은 예약은 다시 검사해 주세요.':'')+' · 로그인·입장 제출 없음':'예정 예약을 최대 40건·2분 동안 읽기만 확인해요. 정시 작업이 우선해요.','muted');
 replaceRows(document.getElementById('entry-results'),[overview,sessionInfo,batch,progressInfo,...entries]);
 const lounge=a.today.lounge,result=document.getElementById('lounge-result');
 if(!lounge){
  const settings=a.loungeSettings;
  const next=settings?.scheduled&&a.nextLounge>0?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}).format(a.nextLounge):'';
  result.textContent='닥터라운지 · '+(!settings||settings.storageUnavailable?'설정 확인 필요':!settings.enabled?'사용 안 함':settings.paused?'일시 중지':next?'다음 준비 '+next:'사용 중');
  return;
 }
 const reason={
  mission_unavailable:'미션 영역을 찾지 못했어요',mission_loading:'미션 표시가 준비되지 않았어요',progress_unavailable:'완료 수를 확인하지 못했어요',
  mission_changed:'사이트 미션 구성이 달라 중단했어요',stale_document:'개시 후 새 화면 미확인',no_target:'수령 가능한 미션 미확인',
  site_wait:'사이트가 요청한 대기 적용',forbidden:'사이트에서 접근을 제한했어요',network_error:'네트워크 연결 확인 필요',
  challenge:'추가 인증이 필요해 중단했어요. 키메디에서 직접 확인해 주세요',manual_confirmation:'사이트 확인창이 떠서 중단했어요. 키메디에서 직접 확인해 주세요',
  progress_conflict:'미션별 상태와 합계가 달라 중단했어요',invalid_response:'사이트 응답을 확인하지 못했어요',storage_error:'저장 상태 확인 필요',
  duplicate_prevented:'이미 시도한 미션 제외',provider_result_unconfirmed:'포인트 지급 결과 미확인',cancelled:'작업 중지',
  login_required:'키메디 로그인 확인 필요',manual_view_open:'직접 사용 중인 창이 있어 중단했어요',
 }[lounge.reason];
 const count=mask=>mask.toString(2).replace(/0/g,'').length;
 const clicks=lounge.sentMask?'PC 클릭 '+count(lounge.sentMask)+'개':lounge.attemptMask===0?'PC 클릭 없음':'PC 클릭 결과 미확인';
 const loungeProgress=lounge.providerComplete===undefined?'':'사이트 미션 '+lounge.providerComplete+'/'+lounge.missionTotal;
 // Older receipts can infer successMask from the provider total alone.
 const receipts=lounge.eligibleMask!==undefined&&lounge.successMask?'사이트 수령 확인 '+count(lounge.successMask)+'개 (기존 수령 포함)':'포인트 적립 미확인';
 result.textContent=['오늘 닥터라운지',reason||(lounge.status==='complete'?'':LABELS[lounge.status]??'결과 확인 필요'),clicks,loungeProgress,receipts].filter(Boolean).join(' · ');
}
