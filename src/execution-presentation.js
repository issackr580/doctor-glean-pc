import {medigateCountConfirmed,automaticEntrySite} from './entry-support.js';
export function dailyEvidenceLabel(receipt){
 if(receipt?.status!=='complete')return '';
 if(receipt.submitted===true)return 'PC 제출 후 사이트 완료 상태 관찰';
 if(receipt.attempted===true)return 'PC 시도 이력 있음 · 사이트 완료 상태 확인';
 return receipt.attempted===false?'기존 완료 상태 확인 · PC 새 제출 없음':'사이트 완료 상태 확인 · PC 제출 여부 미기록';
}
export function canRegisterEntry(job){return !!job&&!job.attemptConflict&&automaticEntrySite(job.site)&&!['docple','whodadoc','dtalks'].includes(job.site)&&!job.entryAttempted&&['reserved','not_registered','login','busy','network','target_missing','button_missing','not_open','unknown','ambiguous','blocked'].includes(job.status);}
export function canPreflightEntry(job){return !!job&&!job.attemptConflict&&automaticEntrySite(job.site)&&!job.entryAttempted&&!['clicked','manual_clicked','cancelled','expired','lecture_ended','attempting','running'].includes(job.status);}
export function upcomingPreflight(job,sites,now){
 return canPreflightEntry(job)&&job.status==='reserved'&&job.start>now&&sites.includes(job.site);
}
export const registrationButtonLabel=row=>row?'신청 상태 확인':'신청하기';
export function registrationReplyLabel(result){
 if(result?.reason==='entry_changed')return '예약 정보가 바뀌었어요. 현재 강의와 회차를 확인한 뒤 다시 눌러 주세요.';
 if(result?.ok){if(result.status==='confirmed')return '사이트에서 신청 완료 상태를 확인했어요. 열린 신청 창을 마치고 목록·자동 입장 예약을 확인해 주세요.';if(result.status==='requested')return '원래 신청 버튼을 실행했어요. 열린 사이트에서 최종 신청·동의를 마친 후 「신청 마침 · 상태 확인」을 눌러 주세요.';return '신청 완료를 확인하지 못했어요. 사이트에서 마무리한 뒤 신청 상태를 다시 확인해 주세요. 같은 신청은 자동으로 다시 보내지 않아요.';}
 if(result?.reason==='storage_error')return result.attempted?'신청 시도 뒤 기록 저장에 문제가 있어요. 사이트에서 결과를 확인해 주세요. 자동으로 다시 보내지 않아요.':'신청 시도 기록을 저장하지 못해 버튼을 실행하지 않았어요.';
 return ({busy:'진행 중인 작업을 마친 뒤 신청해 주세요.',manual_view_open:'이미 열린 해당 사이트 창을 마친 뒤 신청해 주세요.',login_required:'열린 신청 창에서 직접 로그인한 뒤 다시 신청해 주세요.',cancelled:result?.attempted?'신청 시도 뒤 중지됐어요. 사이트에서 결과를 확인해 주세요.':'신청 작업을 중지했어요.',registration_unavailable:'이 강의는 현재 신청할 수 없어요. 날짜·신청 마감과 예약 상태를 확인해 주세요.',invalid_registration:'현재 목록이나 예약의 강의를 선택해 주세요.'})[result?.reason]??'선택한 강의의 신청 버튼을 확인하지 못했어요. 열린 사이트에서 직접 확인해 주세요.';
}
export function entrySummary(entries){
 const summary={reservations:entries.length,waiting:0,pcClickedJobs:0,pcClicks:0,needsAttention:0,manual:0};
 for(const job of entries){
  const attempts=job.attempts?.length?job.attempts:job.receipt?[job.receipt]:[];
  const clicks=attempts.filter(row=>row.status==='clicked'||medigateCountConfirmed(job.site,row)).length;
  summary.pcClicks+=clicks;if(clicks)summary.pcClickedJobs++;
  if(!job.attemptConflict&&job.status==='reserved'&&automaticEntrySite(job.site))summary.waiting++;
  if(job.status==='manual_clicked')summary.manual++;
  if(job.attemptConflict||job.interrupted||['login','unknown','blocked','ambiguous','network','target_missing','button_missing','not_registered','expired','not_open'].includes(job.status))summary.needsAttention++;
 }return summary;
}
export function entryFailureLabel(job){
 const r=job.receipt;if(!r)return '';
 const suffix=r.attempted===false?' · PC 입장 클릭 없음':'';
 if(r.attempted===false&&r.reason==='time_limit')return '입장 화면 확인 시간 초과'+suffix;
 if(r.attempted===false&&r.reason==='expired')return '예약 입장 기한이 지남'+suffix;
 if(job.site==='medigate'&&r.status==='blocked'&&r.reason==='detail_required')return '메디게이트 상세 화면에서 예약한 강의 ID를 확인하지 못함'+suffix;
 if(r.status==='blocked'&&r.reason==='policy_rejected')return '허용되지 않은 사이트 이동을 차단함 · 사이트 열기에서 로그인·입장 확인'+suffix;
 if(r.status==='target_missing'&&r.reason==='title_unmatched')return '예약한 전체 제목을 현재 화면에서 찾지 못함'+suffix;
 if(r.status==='target_missing'&&r.reason==='scope_changed')return '예약한 시작 시각과 사이트의 시작 시각이 다름'+suffix;
 if(r.titleMatches>0&&r.scheduleMatches===0)return '제목은 찾았지만 날짜·시작 시각을 대조하지 못함'+suffix;
 if(r.matchedTargets>1)return '날짜·제목이 맞는 대상이 여러 개여서 중단'+suffix;
 if(r.targetMatched&&r.entryControls===0)return '대상 강의 확인 · 입장 버튼 미확인'+suffix;
 if(r.reason==='manual_view_open')return '직접 사용하는 사이트 창 때문에 양보함'+suffix;
 if(r.status==='login')return '로그인 필요 · 저장 계정 복구 결과를 확인해 주세요.';
 if(job.site==='medigate'&&r.reason==='provider_result_unconfirmed')return '월간 수강 집계 증가를 확인하지 못했어요.';
 if(r.status==='unknown'&&r.attempted)return 'PC 입장 시도 후 결과 불확실 · 자동 재제출 안 함';
 return '';
}
export function entryEvidenceLabel(job){
 const r=job.receipt;if(!r)return '실행 결과 없음 · 예약 생성과 실제 입장은 별개예요.';
 if(medigateCountConfirmed(job.site,r))return '월간 수강 집계 증가 확인';
 if(!r.attempted&&!r.navigationObserved&&r.status!=='clicked')return '';
 const click=r.status==='clicked'?'PC 클릭 확인':r.attempted?'PC 시도 · 클릭 결과 미확인':'PC 클릭 미확인';
 const navigation=job.doctorvilleArrival==='waiting_room'?'같은 강의 대기실 도달':job.doctorvilleArrival==='broadcast_room'?'같은 강의 방송 화면 도달':r.navigationObserved===true?'클릭 뒤 화면 이동 확인':'화면 이동 미확인';
 const video=r.playback==='playing_observed'?'영상 진행 관찰':r.playback==='inaccessible'?'영상 상태 관찰 불가':r.playerObserved===true?'플레이어 확인 · 재생 미확인':'재생 미확인';
 return click+' → '+navigation+' → '+video+' · 출석·적립 미확인';
}
export function entryRunVersion(job){return !['running','attempting'].includes(job.status)&&job.receipt?.checkedAt===job.executionFinishedAt?job.executionVersion??'':'';}
export function entrySessionSummary(entries,startedAt){
 const counts={currentClicks:0,previousClicks:0,undatedClicks:0};
 for(const job of entries)for(const r of job.attempts?.length?job.attempts:job.receipt?[job.receipt]:[])if(r.status==='clicked'||medigateCountConfirmed(job.site,r)){
  if(!Number.isSafeInteger(startedAt)||!Number.isSafeInteger(r.checkedAt))counts.undatedClicks++;
  else if(r.checkedAt>=startedAt)counts.currentClicks++;else counts.previousClicks++;
 }return counts;
}
export function preflightLabel(receipt){
 if(!receipt)return '';
 if(receipt.status==='complete')return '대상·입장 버튼 확인 · 실제 클릭 없음';
 if(receipt.status==='not_open'&&receipt.reason==='opens_later')return '시작 전 · 입장 버튼 대기 · 실제 클릭 없음';
 if(receipt.status==='login')return '로그인 필요 · 계정 제출 없음';
 if(receipt.status==='cancelled')return '사전 검사 중단 · 실제 클릭 없음';
 if(receipt.status==='ambiguous')return '대상 또는 버튼 여러 개 · 실제 클릭 없음';
 if(receipt.status==='target_missing'&&receipt.reason==='scope_changed')return '날짜·제목 확인 · 예약과 사이트의 시작 시각이 다름 · 실제 클릭 없음';
 if(receipt.status==='target_missing')return (receipt.titleMatches>0?'제목 후보 확인 · 날짜·시작 시각 확인 못함':receipt.titleMatches===0?'예약한 강의 제목을 목록에서 찾지 못함':'강의 정보 확인 미완료')+' · 실제 클릭 없음';
 if(receipt.status==='button_missing')return '대상 확인 · 입장 버튼 없음 · 실제 클릭 없음';
 if(receipt.status==='blocked')return '사이트에서 직접 확인 필요 · 실제 클릭 없음';
 return '사전 검사 미완료 · 실제 클릭 없음';
}
