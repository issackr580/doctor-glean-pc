import {SITES,validDate,dedupe,hmpSlotStatus,registrationStatus,registrationLabel,endedSlot} from '../vendor/engine/core.js';
import {collectionSummary,resultGroup,siteLabel} from './catalog-presentation.js';

import {kstDate} from './schedule.js';

export function formatPcSchedule(date,selected,results,quiz,now=Date.now()){
 if(!validDate(date)||!Array.isArray(selected)||selected.some(id=>!SITES.some(site=>site.id===id)))throw Error('invalid_schedule');
 const day=new Date(date+'T00:00:00Z'),lines=[`$ ${day.getUTCMonth()+1}/${day.getUTCDate()} ${'일월화수목금토'[day.getUTCDay()]} $`,''];
 if(date===kstDate(now)&&Number.isSafeInteger(quiz?.checkedAt)&&quiz.checkedAt>=0&&quiz.checkedAt<=now&&kstDate(quiz.checkedAt)===date&&
    (quiz.status==='complete'||quiz.status==='pending'&&quiz.reason==='api_read_only_ready')&&
    Array.isArray(quiz.answers)&&quiz.answers.length>0&&quiz.answers.length<=20&&Array.from(quiz.answers).every(n=>Number.isInteger(n)&&n>=1&&n<=10)){
  lines.unshift('닥터빌 퀴즈 정답 '+quiz.answers.join(', '),'');
 }
 const events=selected.flatMap(id=>results[id]?.events??[]).filter(event=>event.date===date&&selected.includes(event.site));
 const buckets=new Map(),add=event=>{
  const rows=buckets.get(event.time);
  if(rows)rows.push(event);else buckets.set(event.time,[event]);
 };
 for(const event of dedupe(events.filter(event=>event.site!=='hmp')))add(event);
 // Match the agenda's exact starts. Distinct Hanmi IDs can share a title and
 // time, so keep every row until registration is resolved for that start.
 for(const event of events)if(event.site==='hmp')add(event);
 for(const [time,group] of [...buckets].sort(([a],[b])=>a.localeCompare(b))){
  const labels=[];
  for(const site of SITES.filter(site=>selected.includes(site.id))){
   let rows=group.filter(event=>event.site===site.id);if(!rows.length)continue;
   const status=site.id==='hmp'&&!endedSlot(rows)?hmpSlotStatus(rows):'';
   if(status==='registered')rows=rows.filter(event=>registrationStatus(event)==='registered');
   let label=site.short+(rows.length>1&&site.id!=='hmp'?rows.length:'');
   const advanced=rows.filter(event=>event.advanced).map(event=>/BEYOND/i.test(event.title)?'비욘드':event.title.slice(0,28));
   if(advanced.length)label+='('+[...new Set(advanced)].map(title=>title+' 심화').join(', ')+')';
   if(status&&status!=='registered')label+='('+registrationLabel({site:'hmp',registrationStatus:status})+')';
   labels.push(label);
  }
  lines.push(time.replace(':','')+' '+labels.join(' '));
 }
 const complete=selected.filter(id=>results[id]?.status==='ok'&&results[id].coverage&&!results[id].stale).length;
 if(!events.length)lines.push(complete===selected.length?'조건에 맞는 강의 없음':'확인된 강의 없음');
 lines.push('',`확인 완료 ${complete}/${selected.length}`,collectionSummary(results,selected));
 if(complete<selected.length)lines.push('※ 미확인 사이트가 포함된 잠정 일정표입니다.');
 for(const site of SITES.filter(site=>selected.includes(site.id))){
  const row=results[site.id];
  if(row?.stale)lines.push('저장된 목록: '+site.name+' — 최신 조회 미완료');
  else if(['read','current'].includes(resultGroup(row)))lines.push('범위 확인: '+site.name+' — '+siteLabel(row));
  else if(!row||row.status!=='ok'||!row.coverage)lines.push('미확인: '+site.name);
  else if(!row.events.length)lines.push('강의 없음: '+site.name);
 }
 return lines.join('\n');
}
