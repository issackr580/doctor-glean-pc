import {session} from 'electron';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {blueFixture} from './electron-v161-cases.mjs';

const browserDocument=body=>'<!doctype html><meta charset="utf-8">'+body;
const ckdOrigin='https://www.ckdmediview.com',ckdPath='/hcpapp/webinar/';
const ckdEntry=ckdOrigin+ckdPath+'webinar.do';
const date='2026-12-05',bell={WB_SEQ:701,WB_TITLE:'합성 Bell 웨비나',WB_STARTDATE:date+' 13:00:00',WB_TYPE_CD:'WB',WB_POINT_YN:'Y',WB_USE_YN:'Y',DEL_YN:'N'};
const month={ndate:'2026-12-01',sdate:'2026-11-29',today:date,ldate:'2026-12-31',edate:'2027-01-02',wbList:[bell]};
const known={time:'13:00',title:bell.WB_TITLE};
const textHeaders={'Content-Type':'text/html; charset=utf-8'},jsonHeaders={'Content-Type':'application/json'};
const metrics=()=>({requests:0,redirects:0,bodyBytes:0,opens:0,unexpected:0});
function count(m,body,status){m.requests++;m.bodyBytes+=Buffer.byteLength(body);if(status>=300&&status<400)m.redirects++;}
const project=stored=>({coverage:stored.coverage,status:stored.status,scope:stored.scope,events:stored.events.map(({id,time,title,registrationStatus})=>({id,time,title,registrationStatus})),reason:stored.reason});

export async function ckdScopeCases({moduleOf,temp,equal,report,beforeScope=false}){
 const [{CatalogRunner},{NativeCatalogRead},{CatalogStore},{electronCatalogPage},{remotePreferences},{kstInstant}]=await Promise.all(
  ['catalog-runner','native-catalog','catalog-store','electron-catalog-page','security','schedule'].map(moduleOf));
 const now=kstInstant(date,'08:00');
 let scenario,totals,validBrowserMonth;
 const server=createServer(async(req,res)=>{
  let status=200,headers=jsonHeaders,body='';
  const requested=new URL(req.url,ckdOrigin),path=requested.pathname;
  const direct=req.headers['x-fixture-transport']==='direct';
  const bodyParts=[];for await(const part of req)bodyParts.push(part);
  const form=Buffer.concat(bodyParts).toString();
  if(path===ckdPath+'webinar.do'&&req.method==='GET'){
   headers=textHeaders;body=browserDocument(scenario==='expired'?'<form><input type="password"></form>':'<main>합성 종근당 웨비나</main>');
  }else if(path===ckdPath+'webinarCalAjax.do'&&req.method==='POST'&&form==='r_month=2026-12'){
   if(direct&&scenario==='expired'){status=302;headers={Location:'https://www.ckdmediview.com/hcpapp/common/login.do'};}
   else body=JSON.stringify(direct&&scenario==='first-incomplete'?{}:direct?month:validBrowserMonth);
  }else if(path===ckdPath+'webinarCalDtlAjax.do'&&req.method==='POST'&&form==='r_date='+date){
   body=JSON.stringify(direct&&scenario==='day-unavailable'?{error:'synthetic'}:[bell]);
  }else{totals.unexpected++;status=403;}
  count(totals,body,status);res.writeHead(status,headers);res.end(body);
 });
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const toLocal=raw=>{const target=new URL(raw);equal(target.origin,ckdOrigin);return 'http://127.0.0.1:'+server.address().port+target.pathname+target.search;};
 try{
  for(const name of ['browser','http','first-incomplete','day-unavailable','expired','fallback-disagreement']){
   scenario=name;totals=metrics();validBrowserMonth=name==='fallback-disagreement'?{...month,wbList:[{...bell,WB_POINT_YN:'N'}]}:month;
   const partition='ckd-scope-'+randomUUID(),owner=session.fromPartition(partition);
   await owner.protocol.handle('https',async req=>fetch(toLocal(req.url),{method:req.method,body:req.method==='POST'?await req.text():undefined,redirect:'manual'}));
   try{
    const native=new NativeCatalogRead({now:()=>now,sessionOwner:()=>owner,accountEpoch:()=>0,profileEpoch:()=>0,
     fetchImpl:(url,options)=>fetch(toLocal(url),{...options,headers:{...options.headers,'X-Fixture-Transport':'direct'}})});
    native.admitCkd({date,accountEpoch:0,authenticated:true});
    let elapsed=0,recoveries=0,observedIds;
    const store=new CatalogStore(join(temp,partition+'.json'));
    const runner=new CatalogRunner({store:{record(site,day,raw,at){observedIds=raw.events.map(row=>row.id);return store.record(site,day,raw,at);}},now:()=>now+elapsed,elapsed:()=>elapsed,
     nativeRead:(...args)=>['browser','fallback-disagreement'].includes(name)?null:native.read(...args),
     recoverLogin:()=>{recoveries++;return false;},
     createPage(profile,signal){
      totals.opens++;
      return electronCatalogPage(profile,signal,{...remotePreferences('ckd'),partition});
     },
     async sleep(ms){elapsed+=ms;await new Promise(done=>setTimeout(done,10));}});
    await runner.start(date,['ckd']);
    const result=project(store.view(date).results.ckd);
    equal(totals.unexpected,0);
    const rejected=name==='expired'||name==='fallback-disagreement'&&!beforeScope;
    equal(result.coverage,!rejected);
    equal(result.events.map(({time,title})=>({time,title})),rejected?[]:[known]);
    equal(observedIds,rejected?[]:['701']);
    equal(recoveries,name==='expired'?1:0);
    equal(totals.requests,({browser:3,http:2,'first-incomplete':beforeScope?5:4,'day-unavailable':5,expired:2,'fallback-disagreement':3})[name]);
    equal(totals.redirects,name==='expired'?1:0);
    report['ckd-'+name]={...totals,...result,recoveries};
   }finally{owner.protocol.unhandle('https');}
  }
 }finally{server.closeAllConnections();await new Promise(done=>server.close(done));}
}

export async function browserScopeCases({moduleOf,temp,equal,report}){
 const [{CatalogRunner},{CatalogStore},{electronCatalogPage},{remotePreferences},{kstInstant}]=await Promise.all(
  ['catalog-runner','catalog-store','electron-catalog-page','security','schedule'].map(moduleOf));
 const day='2026-12-04';
 async function catalog(site,routes,targetDay=day){
  const now=kstInstant(targetDay,'09:10');
  const totals=metrics(),partition=site+'-scope-'+randomUUID(),owner=session.fromPartition(partition);
  await owner.protocol.handle('https',req=>{
   const found=req.method==='GET'&&routes[req.url];
   if(!found)totals.unexpected++;
   const {status=found?200:403,headers=textHeaders,body=''}=found||{};
   count(totals,body,status);return new Response(body,{status,headers});
  });
  try{
   let elapsed=0,recoveries=0;
   const store=new CatalogStore(join(temp,partition+'.json'));
   const runner=new CatalogRunner({store,now:()=>now+elapsed,elapsed:()=>elapsed,
    recoverLogin:()=>{recoveries++;return false;},
    createPage(profile,signal){
     totals.opens++;
     const page=electronCatalogPage(profile,signal,{...remotePreferences(site),partition}),evaluate=page.transport.evaluate;
     page.transport.evaluate=source=>evaluate('(()=>{Date.now=()=>'+(now+elapsed)+';return ('+source+');})()');
     return page;
    },
    async sleep(ms){elapsed+=ms;await new Promise(done=>setTimeout(done,10));}});
   await runner.start(targetDay,[site]);
   return {...totals,...project(store.view(targetDay).results[site]),recoveries};
  }finally{owner.protocol.unhandle('https');}
 }
 const primary='https://www.intermd.co.kr/webinar/list.do',alternate='https://moa.intermd.co.kr/mobile/webinar/list.do',home='https://www.intermd.co.kr/home.do';
 const card=(date,time)=>`<div class="webinarItem--live"><h3 class="webinarItem__topic">합성 웨비나 ${time}</h3><p class="webinarItem__date">${date} ${time} ~ 22:00</p></div>`;
 for(const name of ['home','login','lecture']){
  const result=await catalog('intermd',{
   [primary]:{body:browserDocument(card('2026-12-08','13:00'))},
   [alternate]:name==='lecture'?{body:browserDocument(card(day,'18:00'))}:{status:302,headers:{Location:home}},
   [home]:{body:browserDocument(name==='login'?'<form><input type="password"></form>':'<main>합성 홈</main>')},
  });
  report['intermd-'+name]=result;
  equal(result.unexpected,0);equal(result.requests,name==='lecture'?2:3);equal(result.redirects,name==='lecture'?0:1);
  if(name==='home')equal(result.scope,'current_list_checked');
  equal(result.events.map(row=>row.time),name==='lecture'?['18:00']:[]);
  equal(result.status,name==='login'?'login':'review');equal(result.recoveries,name==='login'?1:0);
 }

 const whoHome='https://hcp.whodadoc.com/hcp/main',whoList='https://hcp.whodadoc.com/webinar/webi/list';
 const whoCard=(id,date)=>`<a class="anchor-view" href="/webinar/webi/view?id=${id}"><h3>합성 웨비나 ${id}</h3><p class="date">${date}</p><p class="time">13:00 ~ 14:00</p></a>`;
 const pager='<div class="pagination"><span aria-current="page">1</span><a href="?page=2">2</a></div>';
 for(const name of ['second-page','checked-empty']){
  const second=name==='second-page';
  const first=whoCard(901,'2026-12-08')+(second?whoCard(902,'2026-12-07'):whoCard(902,'2026-12-09')+whoCard(903,'2026-12-03')+whoCard(904,'2026-12-02'));
  const result=await catalog('whodadoc',{
   [whoHome]:{body:browserDocument('<nav><a href="/webinar/webi/list">웨비나</a></nav>')},
   [whoList]:{body:browserDocument('<main>'+first+pager+'</main>')},
   [whoList+'?page=2']:{body:browserDocument('<main>'+whoCard(905,day)+whoCard(906,'2026-12-03')+'</main>')},
  });
  report['whodadoc-'+name]=result;
  equal(result.unexpected,0);equal(result.requests,second?3:2);equal(result.redirects,0);
  equal(result.events.map(row=>row.time),second?['13:00']:[]);
  equal(result.scope,second?'unconfirmed':'date_range_checked');
 }

 const hmp='https://www.hmp.co.kr/symposium/schedulerequest/scheduleList.hm';
 const hmpCard=(id,state)=>`<div class="area"><div class="top"><span class="date">${day}</span><span class="time">13:00 ~ 14:00</span></div><a href="#" onclick="goDetail(${id});return false;"><div class="subject"><strong>합성 한미 ${id}</strong></div></a><div class="state"><span>${state}</span></div></div>`;
 const hmpResult=await catalog('hmp',{[hmp]:{body:browserDocument('<main>'+hmpCard(901,'신청완료')+hmpCard(902,'신청마감')+'</main>')}});
 report['hmp-same-start']=hmpResult;
 equal(hmpResult.unexpected,0);equal(hmpResult.requests,1);equal(hmpResult.redirects,0);
 equal(hmpResult.events.map(row=>[row.time,row.registrationStatus]),[['13:00','registered'],['13:00','closed']]);

 const keymedi='https://www.keymedi.com/meditv/live',next='https://www.keymedi.com/fixture-next';
 const keyCard=(id,time)=>`<div data-gtm-event-name="content_click" data-gtm-content-category="메디 TV_메디TV Live" data-gtm-content-title="합성 키메디 ${id}"><p>${day} ${time} ~ ${day} 22:00</p><p>합성 강연자</p><div class="_3daYPVTCXASH39HyfXlu1A=="><svg width="20" height="20"></svg></div><a href="/meditv/live/ID_${id}">상세 보기</a><span>신청완료</span></div>`;
 const keyResult=await catalog('keymedi',{
  [keymedi]:{body:browserDocument('<main><section id="rows">'+keyCard(901,'13:00')+'</section><button id="more">더보기</button></main><script>more.onclick=()=>fetch("/fixture-next").then(r=>r.text()).then(markup=>{rows.insertAdjacentHTML("beforeend",markup);more.remove()});</script>')},
  [next]:{body:keyCard(902,'18:00')},
 });
 report['keymedi-second-page']=keyResult;
 equal(keyResult.unexpected,0);equal(keyResult.requests,2);equal(keyResult.redirects,0);
 equal(keyResult.events.map(row=>row.time),['13:00','18:00']);

 const blue='https://bluepharmkorea.co.kr/',blueList=blue+'?pn=webcast.main';
 for(const [name,id] of [['empty','scoped_empty_is_not_all_day_absence'],['period','off_target_clockless_period']]){
  const target='2026-11-09',result=await catalog('bluepharm',{
   [blue]:{body:browserDocument('<main><a href="/?pn=webcast.main">웹심포지움</a></main>')},
   [blueList]:{body:blueFixture(id,target)},
  },target);
  report['bluepharm-'+name]=result;
  equal(result.unexpected,0);equal(result.requests,2);equal(result.redirects,0);
  equal(result.coverage,false);equal(result.scope,'ongoing_recruiting');
  equal(result.events.map(row=>row.title),name==='period'?['SYNTHETIC_RECRUITING']:[]);
 }
}

export async function doctorvilleQuizScopeCases({moduleOf,temp,equal,report,beforeScope=false}){
 const [{DoctorvilleQuizRunner},{WorkflowStore},{LocalState},{AutomationPage},{remotePreferences},{kstDate}]=await Promise.all(
  ['doctorville-quiz-runner','workflow-store','local-state','automation-page','security','schedule'].map(moduleOf));
 const today=kstDate(),main='https://www.doctorville.co.kr/product/main',product='https://www.doctorville.co.kr/product/productView?pId=';
 const api='https://api.doctorville.co.kr/api/product-quiz/';
 for(const redirected of [false,true]){
  const totals=metrics(),apiCalls=[],partition='quiz-scope-'+randomUUID(),owner=session.fromPartition(partition);
  await owner.protocol.handle('https',req=>{
   let body='',status=200,headers=textHeaders;
   if(req.method!=='GET'){totals.unexpected++;status=403;}
   else if(req.url===main)body=browserDocument(`<main><div class="today_quiz"><span class="date">${today}</span><span class="name">합성 제품</span><a href="${product}123">퀴즈 풀기</a></div></main>`);
   else if(redirected&&req.url===product+'123'){status=302;headers={Location:product+'456'};}
   else if(req.url===product+'123'||req.url===product+'456')body=browserDocument(`<input id="quizId" type="hidden" value="${req.url.endsWith('123')?'3644':'3645'}"><div id="quizLayerPop"><p>합성 문제</p></div>`);
   else if(req.url===api+'3644'||req.url===api+'3645'){
    apiCalls.push(req.url);
    body=JSON.stringify({quizNm:'합성',applyCnt:1,attemptCount:1});
    headers={...jsonHeaders,'Access-Control-Allow-Origin':'https://www.doctorville.co.kr','Access-Control-Allow-Credentials':'true'};
   }else{totals.unexpected++;status=403;}
   count(totals,body,status);return new Response(body,{status,headers});
  });
  const controller=new AbortController(),path=join(temp,partition);
  const page=new AutomationPage('doctorville',controller.signal,{...remotePreferences('doctorville'),partition});
  try{
   const ledger=new LocalState(join(path,'state.json')),store=new WorkflowStore(join(path,'workflows.json'));
   ledger.setPaused(false);
   const result=await new DoctorvilleQuizRunner({ledger,store}).run(page,today,{signal:controller.signal,allowed:()=>true});
   report[redirected?'doctorville-other-product':'doctorville-participated']={...totals,status:result.status,reason:result.reason,quizReads:apiCalls.length};
   equal(totals.unexpected,0);equal(totals.redirects,redirected?1:0);
   equal(result.status,redirected&&!beforeScope?'unknown':'complete');
   equal(apiCalls,redirected?(beforeScope?[api+'3645']:[]):[api+'3644']);
   equal(Object.keys(ledger.snapshot().jobs).length,0);
  }finally{controller.abort();page.close();owner.protocol.unhandle('https');}
 }
}
