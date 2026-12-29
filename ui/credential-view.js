const labels={saved:'로그인 검증 후 계정을 암호화 저장했어요.',authenticated:'현재 로그인된 상태를 확인했어요.',rejected:'아이디·비밀번호가 거절됐어요. 계정을 확인해 다시 저장해 주세요.',challenge:'사이트에서 추가 인증을 직접 진행해 주세요.',manual:'로그인 화면이나 추가 안내를 직접 확인해 주세요.',unknown:'로그인 결과를 확인하지 못했어요. 다시 제출하지 않았어요.',time_limit:'확인 시간이 지났어요. 로그인 결과는 직접 확인해 주세요.',cooldown:'로그인 요청 사이의 대기 시간이에요. 표시된 시각에 직접 다시 시도할 수 있어요.',daily_limit:'오늘 로그인 시도 제한에 도달했어요.',disabled:'자동 복구가 꺼져 있거나 거절된 계정이에요.',busy:'이 사이트의 열린 창이나 진행 중인 작업을 마친 뒤 다시 시도해 주세요.',not_saved:'저장된 계정이 없어요.',storage_unavailable:'Windows 계정 보호 저장소를 사용할 수 없어 계정을 저장하거나 읽지 않았어요.',storage_error:'계정 저장소를 읽거나 쓰지 못했어요. 기존 파일을 지우지 말고 오류보고를 저장해 주세요.',network_error:'사이트 연결을 마치지 못했어요.',cancelled:'계정 작업을 중지했어요.',blocked:'허용된 로그인 화면과 입력값을 확인하지 못했어요.',removed:'저장된 계정을 삭제했어요.'};
labels.stale='로그인 화면이 바뀌어 입력·제출을 중단했어요. 계정은 저장하지 않았어요.';
labels.login_required='로그인 화면이 남아 성공을 확인하지 못했어요. 사이트 화면과 추가 안내를 직접 확인해 주세요.';
const koreaTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
let currentSite='',state=null,api,refresh,busy=false,waitTimer,dialogGeneration=0,verification;
const dialog=()=>document.getElementById('credential-dialog');
function clearCandidate(){
 document.getElementById('credential-id').value='';
 document.getElementById('credential-password').value='';
 document.getElementById('credential-new-automatic').checked=false;
}
export function credentialAccessNotice(state){
 if(!state.dataAccess.allowed)return '앱 데이터 접속이 차단돼 있어요. 설정·도움말에서 앱 데이터 사용을 확인해 주세요.';
 if(state.siteWaitUntrusted)return 'PC 시계나 사이트 대기 기록을 확인할 수 없어 로그인 검증을 보류했어요.';
 return '';
}
export function siteWaitLabel(wait,now=Date.now()){
 const timed=wait?.until>now;
 if(!wait?.manual&&!timed)return '';
 const request={login:'통합회원 로그인 ',session_refresh:'세션 갱신 ',page_view:'페이지 방문 기록 '}[wait.operation]??'';
 const status=wait.manual?'서버 403 · 직접 확인 필요':wait.status===429?'서버 429 · '+request+'요청 제한':'사이트 응답 대기';
 return timed?status+' · '+(wait.until>8640000000000000?'장기 대기':koreaTime.format(wait.until)+'까지 대기'):status;
}
function settingErrorLabel(error){
 const operation={disable:'자동 복구 해제를',enable:'자동 복구 허용을',remove:'계정 삭제를'}[error.action];
 return operation+' 저장하지 못했어요.';
}
function settingRecovery(error){
 const risk=error.reason==='pause_not_saved'?' 중지를 저장하기 전에 다시 시작하면 이전 작업이 실행될 수 있어요.':
  error.reason==='state_unavailable'?' 재개 목록을 비웠지만 중지 기록을 저장하지 못했어요.':'';
 return settingErrorLabel(error)+' 계정 파일에 이전 설정이 남아 있을 수 있어요.'+risk+
  ' 저장 공간과 폴더 권한을 확인한 뒤 '+(risk?'전체 중지를 누르고 ':'')+(error.action==='enable'?'앱을 다시 열어 주세요.':'다시 시도해 주세요.');
}
export function resultLabel(result){
 if(result?.status==='storage_error'&&result.action)return settingErrorLabel(result);
 if(result?.catalogSessionConfirmed===true)return '후다닥 강의 목록에서 현재 작업 계정의 로그인을 확인했어요.';
 if(result?.detail==='post_login_password_form')return '후다닥 로그인 제출 뒤 다른 화면에 비밀번호 칸이 남아 있어요. 「로그인 화면」에서 사이트 안내를 확인해 주세요.';
 if(result?.detail==='post_login_password_change')return '후다닥이 로그인 뒤 비밀번호 변경을 안내했어요. 「로그인 화면」에서 직접 확인해 주세요.';
 if(result?.detail==='input_format')return '닥터빌 화면의 비밀번호 형식 안내를 확인해 주세요. 입력한 계정은 저장하지 않았어요.';
 if(result?.status==='saved'&&result.profileStatus==='deferred')return '계정을 저장했어요. 다음 조회나 출석에서 로그인이 필요하면 저장한 계정으로 복구해요.';
 if(result?.status==='saved')return result.profileStatus==='authenticated'?'계정 저장과 작업용 로그인 확인을 마쳤어요. 강의 목록도 다시 확인해요.':'계정은 저장됐어요. 「저장 계정으로 로그인」을 누르면 작업용 로그인과 강의 목록을 확인해요.';
 if(result?.status==='blocked'&&result.submitted)return '로그인 제출 후 이동한 화면에서 완료 여부를 확인하지 못했어요. 입력한 계정은 저장하지 않았어요.';
 if(result?.status==='cancelled'&&result.submitted)return '로그인 제출 후 확인 작업이 중지됐어요. 성공 여부를 확인하지 못해 계정을 저장하지 않았어요.';
 if(result?.status==='site_wait'){
  const stage=result.submitted?'로그인 제출 뒤 사이트가 요청을 제한했어요.':result.attempted?'사이트가 요청을 제한해 로그인 정보의 전송 여부를 확인하지 못했어요.':'사이트가 요청을 제한해 로그인 정보를 전송하지 않았어요.';
  return result.kind==='save'?stage+' 입력한 계정은 저장하지 않았어요.':stage;
 }
 if(result?.status==='cooldown'&&result.retryAt>0&&result.retryAt<=Date.now())return '재시도 대기 시간이 끝났어요. 이전 로그인 결과를 확인한 뒤 다시 시도해 주세요.';
 const text=result?.automatic&&result.status==='cooldown'?'자동 복구의 반복 제한으로 대기 중이에요. 저장 계정으로 로그인에서 직접 확인할 수 있어요.':labels[result?.status]??(result?.ok?'계정 설정을 저장했어요.':'계정 작업을 완료하지 못했어요.');
 return ['cooldown','daily_limit'].includes(result?.status)&&result.retryAt>Date.now()?text+(result.automatic?' 자동 복구 재개 가능 ':' 직접 재시도 가능 ')+koreaTime.format(result.retryAt):text;
}
export function credentialLabel(site,snapshot,wait){
 const error=snapshot?.settingErrors?.find(row=>row.site===site);
 if(error)return settingErrorLabel(error)+' 계정 저장·복구에서 확인해 주세요.';
 const saved=snapshot?.vault.sites.find(row=>row.site===site),result=snapshot?.results.find(row=>row.site===site),attempt=snapshot?.attempts.sites.find(row=>row.site===site);
 if(snapshot?.active?.site===site)return snapshot.active.kind==='save'?'계정 로그인 검증 중':'저장 계정으로 로그인 복구 중';
 if(!saved)return result?resultLabel(result):'';
 if(snapshot.vault.available===false)return '계정 암호화 저장됨 · 저장소 사용 불가로 자동 복구 중단';
 return '계정 암호화 저장됨 · 자동 복구 '+(saved.automatic?'허용':'꺼짐')+(siteWaitLabel(wait)?' · 사이트 접속 대기':attempt?.disabled?' · 비밀번호 오류로 복구 중단':result?.detail?.startsWith('post_login_password_')?' · '+resultLabel(result):attempt&&['unknown','time_limit','network_error','manual','challenge','login_required'].includes(attempt.status)?' · 이전 로그인 실패·미확인으로 자동 재시도 중단 · 저장 계정으로 로그인에서 직접 확인':result&&['challenge','manual','storage_error','storage_unavailable'].includes(result.status)?' · '+(labels[result.status]??'직접 확인 필요'):'');
}
function display(){
 if(!currentSite||!state)return;const site=state.sites.find(row=>row.id===currentSite),snapshot=state.credentials,saved=snapshot?.vault.sites.find(row=>row.site===currentSite);
 clearTimeout(waitTimer);
 const now=Date.now(),wait=site.serverWait,waitLabel=siteWaitLabel(wait,now);
 const lastResult=snapshot?.results.find(row=>row.site===currentSite);
 const info=document.getElementById('credential-site-wait');
 const manual=document.getElementById('credential-manual-login');
 const todayStart=Date.parse(state.today+'T00:00:00+09:00');
 const recentLimit=wait?.status===429&&wait.at>=todayStart&&wait.at<=now;
 const available=snapshot?.vault.available===true,accessNotice=credentialAccessNotice(state);
 const offerDirectLogin=site.id==='docple'&&(!available||!saved||site.open||waitLabel||lastResult?.status==='site_wait'||recentLimit);
 info.textContent=waitLabel||(lastResult?.status==='site_wait'?'이전 계정 작업이 사이트 요청 제한으로 보류됐어요.':'');
 const limit=site.id==='docple'&&state.docpleValidationLimit;
 if(limit&&lastResult?.kind==='save'&&lastResult.status==='site_wait'&&limit.at>=todayStart){
  const phase={opening:'로그인 화면을 여는 중',probe:'로그인 양식을 확인하는 중',dispatch:'로그인 제출 처리 중',verify:'로그인 결과를 확인하는 중'}[limit.phase];
  const operation={login:'로그인',session_refresh:'세션 갱신',page_view:'방문 기록',monitoring:'사이트 오류·성능 보고',catalog:'강의 목록',attendance:'출석 달력',login_document:'로그인 문서'}[limit.operation]??'사이트 요청';
  if(limit.operation==='monitoring'&&limit.scope==='site')info.textContent+=(info.textContent?' ':'')+'오류·성능 보고 전용 제한인지 확인할 수 없어 닥플 전체에 대기를 적용했어요.';
  info.textContent+=(info.textContent?' ':'')+`최근 계정 검증에서 ${phase} ${operation} 응답이 429였습니다. 이 상태에서 「오류보고 저장」을 누르면 상세 기록을 확인할 수 있어요.`;
 }
 if(offerDirectLogin){
  manual.textContent=site.open?'열린 닥플 창 이어서 사용':'PC 앱에서 직접 로그인';
  info.textContent+= (info.textContent?' ':'')+'직접 로그인한 뒤 사이트 창의 「로그인 마침」을 누르면 PC판에서 세션을 이어서 사용할 수 있어요.';
 }
 if(accessNotice)info.textContent=[accessNotice,waitLabel].filter(Boolean).join(' ');
 info.hidden=!info.textContent;
 manual.hidden=!offerDirectLogin;
 manual.disabled=busy||wait?.until>now||!!accessNotice;
 if(wait?.until>now)waitTimer=setTimeout(()=>{if(dialog().open)display();},Math.min(wait.until-now,2147483647));
 document.getElementById('credential-title').textContent=site.name+' 계정 저장·복구';
 document.getElementById('credential-storage').textContent=snapshot?.vault.available?'Windows 계정 보호로 암호화해 이 PC에 저장해요. 로그인 검증을 통과한 계정만 저장해요.':'Windows 계정 보호 저장소를 사용할 수 없어요. 계정·비밀번호를 저장하거나 복구하지 않아요.';
 document.getElementById('credential-saved').textContent=(saved?'검증된 계정이 저장되어 있어요.'+(available?' 아래 입력은 기존 계정을 바꿀 때만 필요해요.':''):'저장된 계정이 없어요.')+(available&&snapshot.attempts.policy?' 직접 재시도 간격 '+snapshot.attempts.policy.manualGapMs/1000+'초 · 사이트별 하루 '+snapshot.attempts.policy.dailyLimit+'회. 대기 중에도 현재 로그인 상태는 확인할 수 있어요.':'');
 const error=snapshot?.settingErrors?.find(row=>row.site===currentSite);
 if(error)document.getElementById('credential-saved').textContent=settingRecovery(error);
 if(!available)clearCandidate();
 document.getElementById('credential-form').hidden=!available;
 for(const id of ['credential-id','credential-password','credential-new-automatic'])document.getElementById(id).disabled=!available;
 const blocked=busy||!!snapshot?.active||!!waitLabel||!!accessNotice||!available;
 document.getElementById('credential-save').disabled=blocked;
 document.getElementById('credential-recover').disabled=blocked||!saved;
 document.getElementById('credential-remove').disabled=busy||!saved;
 // Revocation needs no decryption. A new opt-in still needs protected storage.
 document.getElementById('credential-enable').disabled=busy||!saved||(!snapshot?.vault.available&&!saved.automatic);
 document.getElementById('credential-enable').checked=saved?.automatic===true;
}
export function renderCredentials(value){
 state=value;
 // A save reply can wait for profile refresh after validation has already ended.
 const active=value.credentials?.active;
 if(verification){
  if(active?.site===verification.site&&active.kind===verification.kind)verification.started=true;
  else if(active||verification.started)verification=null;
 }
 if(dialog().open)display();
}
export function openCredential(site){dialogGeneration++;currentSite=site;document.getElementById('credential-result').textContent='';clearCandidate();display();dialog().showModal();}
export function setupCredentials(bridge,refreshState){
 api=bridge;refresh=refreshState;
 const clear=()=>{document.getElementById('credential-id').value='';document.getElementById('credential-password').value='';};
 const hide=()=>{clearTimeout(waitTimer);clear();dialog().close();};
 const close=()=>{
  const task=verification;
  verification=null;hide();
  if(task?.generation===dialogGeneration)api.cancelCredential(task.site,task.requestId);
 };
 document.getElementById('credential-close').onclick=close;dialog().addEventListener('cancel',event=>{event.preventDefault();close();});
 const perform=async(action,label=resultLabel,kind)=>{
  if(busy||!dialog().open)return;
  const generation=dialogGeneration,result=document.getElementById('credential-result');
  const current=()=>dialog().open&&generation===dialogGeneration;
  if(kind)verification={site:currentSite,generation,kind,requestId:crypto.randomUUID()};
  busy=true;display();result.textContent='로그인 확인 중…';
  try{
   const reply=await action(verification?.requestId);
   if(current())result.textContent=label(reply);
  }catch{
   if(current())result.textContent='계정 작업을 완료하지 못했어요.';
  }finally{
   verification=null;busy=false;await refresh();if(dialog().open)display();
  }
 };
 const manual=document.getElementById('credential-manual-login');
 manual.onclick=()=>{
  if(manual.hidden||manual.disabled)return;
  const site=currentSite;clear();
  const alreadyOpen=state.sites.find(row=>row.id===site)?.open===true;
  return perform(()=>alreadyOpen?api.openSite(site):api.openLogin(site),result=>{
   if(result?.ok){hide();return '';}
   if(result?.reason==='site_wait')return '사이트 대기 기한이 끝나면 로그인 화면을 열 수 있어요.';
   if(result?.reason==='data_blocked')return '앱 데이터 사용 설정으로 로그인 화면을 보류했어요.';
   return '로그인 화면을 열지 못했어요.';
  });
 };
 document.getElementById('credential-form').onsubmit=event=>{
  event.preventDefault();if(busy||!dialog().open||document.getElementById('credential-save').disabled)return;
  let id=document.getElementById('credential-id').value,password=document.getElementById('credential-password').value;const automatic=document.getElementById('credential-new-automatic').checked,site=currentSite;
  clear();
  return perform(requestId=>{
   try{return api.saveCredential(site,id,password,automatic,requestId);}
   finally{id='';password='';}
  },resultLabel,'save');
 };
 const recover=document.getElementById('credential-recover');
 recover.onclick=()=>{if(!recover.disabled)return perform(requestId=>api.recoverCredential(currentSite,requestId),resultLabel,'recover');};
 document.getElementById('credential-remove').onclick=()=>perform(()=>api.removeCredential(currentSite),result=>
  result?.ok?labels.removed:resultLabel(result));
 document.getElementById('credential-enable').onchange=event=>{
  const site=currentSite,automatic=event.target.checked;
  return perform(()=>api.setCredentialAutomatic(site,automatic));
 };
}
