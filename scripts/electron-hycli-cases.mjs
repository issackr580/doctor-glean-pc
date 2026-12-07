// Fixed local response fixtures. The Hycli example validates request shape only.
import {session} from 'electron';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {syntheticEntryClock} from './electron-entry-clock.mjs';

export async function hycliCases({moduleOf,temp,equal,report,baseline=false,beforeScope=false}){
 const [{CatalogRunner},{electronCatalogPage},{remotePreferences},{kstInstant},{EntryRunner},{AutomationPage},{LocalState},{WorkflowStore}]=await Promise.all(
  ['catalog-runner','electron-catalog-page','security','schedule','entry-runner','automation-page','local-state','workflow-store'].map(moduleOf));
 async function fixture(routes,work){
  const partition='hycli-'+randomUUID(),profile=session.fromPartition(partition);
  const counts={requests:0,redirects:0,bodyBytes:0,other:0};
  await profile.protocol.handle('https',request=>{
   const response=routes(request);
   if(!response){counts.other++;return new Response('',{status:403});}
   const {body,status=200,headers={'Content-Type':'text/html; charset=utf-8'}}=response;
   counts.requests++;counts.bodyBytes+=Buffer.byteLength(body);
   if(status>=300&&status<400)counts.redirects++;
   return new Response(body,{status,headers});
  });
  try{const result=await work(partition,counts);equal(counts.other,0);return {...counts,...result};}
  finally{profile.protocol.unhandle('https');}
 }
 const calendar='https://www.dtalks.kr/websim/vodList.do',day='2026-11-24',base=kstInstant(day,'12:00');
 const noon='2026-11-24 13:00 ~ 14:00',title='합성 예약 강의';
 const empty=readFileSync(new URL('../test/fixtures/v169/dtalks-aligned.html',import.meta.url),'utf8').replace(/(24일<\/p>)<article.*?<\/article>/,'$1');
 for(const scenario of ['steady-empty','late-after-resume','empty-after-resume','changed-owner','login-expired','month-boundary','late-after-login']){
  const calendarBody=scenario==='login-expired'?empty+'<input type="password">':scenario==='month-boundary'?empty.replace('2026.11','2026.12'):empty;
  const resuming=['late-after-resume','empty-after-resume','changed-owner'].includes(scenario);
  const lateAfterLogin=scenario==='late-after-login';let calendarRequests=0;
  const result=await fixture(({url,method})=>url===calendar&&method==='GET'?{body:++calendarRequests===1&&lateAfterLogin?'<input type="password">':calendarBody}:null,async partition=>{
   let time=0,owner=0,opened,first,stored,interrupted=false,reads=0,recoveries=0,observedAt=0,inserted=false;
   const loads=[];
   const runner=new CatalogRunner({now:()=>base+time,elapsed:()=>time,context:()=>owner,
    store:{record(_site,_day,raw){stored=raw;return raw;}},recoverLogin:()=>{recoveries++;return lateAfterLogin;},
    createPage(profile,signal){
     opened=electronCatalogPage(profile,signal,{...remotePreferences(profile.id),partition});
     const load=opened.transport.load;
     opened.transport.load=url=>{loads.push(time);return load(url);};
     const evaluate=opened.transport.evaluate;
     opened.transport.evaluate=source=>evaluate('(()=>{Date.now=()=>'+(base+time)+';return ('+source+');})()');
     const read=opened.read.bind(opened);
     opened.read=async(...args)=>{reads++;const result=await read(...args);if(!first&&result.diagnostics?.calendarStatus==='waiting'){first=result;observedAt=time;}return result;};
     return opened;
    },
    async sleep(ms){
     time+=ms;
     await new Promise(done=>setTimeout(done,10));
     if(lateAfterLogin&&first&&!inserted&&calendarRequests===2&&time>=observedAt+46_000){
      inserted=true;
      await opened.transport.evaluate(`(document.querySelectorAll('.calendar_grid > .day')[1].insertAdjacentHTML('beforeend','<article class="day_box"><p class="time">18:00</p><p class="memo">합성 로그인 후 늦은 강의</p></article>'),true)`);
     }
     if(first&&!interrupted&&resuming){
      interrupted=true;runner.suspend();
      if(scenario==='changed-owner')owner++;
      else if(scenario==='empty-after-resume')time+=42_000;
      else await opened.transport.evaluate(`(document.querySelectorAll('.calendar_grid > .day')[1].insertAdjacentHTML('beforeend','<article class="day_box"><p class="time">18:00</p><p class="memo">합성 늦은 강의</p></article>'),true)`);
      runner.resume();
     }
    }});
   await runner.start(day,['dtalks']);
   if(!['login-expired','month-boundary'].includes(scenario)){equal(first?.done,false);equal(first?.diagnostics?.calendarChecked,false);}
   equal(recoveries,scenario==='login-expired'||lateAfterLogin?1:0);
   return {status:stored.status,coverage:stored.coverage,calendarChecked:stored.diagnostics?.calendarChecked??false,starts:stored.events.map(row=>row.time),reason:stored.reason??'',reads,recheckAtMs:loads[1]??null};
  });
  report['dtalks-'+scenario]=result;
  if(lateAfterLogin){
   equal(result.redirects,0);equal(result.requests,baseline||beforeScope?3:2);
   equal(result.starts,baseline||beforeScope?[]:['18:00']);equal(result.calendarChecked,true);
   continue;
  }
  equal(result.redirects,0);equal(result.requests,scenario==='steady-empty'||!baseline&&scenario==='empty-after-resume'?2:1);
  if(scenario==='steady-empty'){equal(result.starts,[]);equal(result.calendarChecked,true);}
  if(scenario==='login-expired'){equal(result.status,'login');equal(result.calendarChecked,false);}
  if(scenario==='month-boundary'){equal(result.starts,[]);equal(result.calendarChecked,false);}
  if(scenario==='changed-owner'||baseline&&resuming)equal(result.reason,'connection_context_changed');
  if(!baseline&&scenario==='late-after-resume'){equal(result.starts,['18:00']);equal(result.calendarChecked,true);}
  if(!baseline&&scenario==='empty-after-resume'){equal(result.starts,[]);equal(result.calendarChecked,false);equal(result.recheckAtMs>=87_000,true);}
 }
 const hmp='https://www.hmp.co.kr/symposium/schedulerequest/scheduleList.hm';
 for(const delayed of [false,true]){
  let pages=0;
  const preparation=await fixture(({url,method})=>url===hmp&&method==='GET'?{body:
   '<meta charset="utf-8"><div class="area"><div class="subject">'+title+'</div><div class="date">'+day+
   '</div><div class="time">13:10 ~ 14:00</div><span>신청완료</span><button'+(pages++===0&&delayed?' disabled':'')+'>강의시청</button></div>'}:null,async partition=>{
   const directory=join(temp,partition),stateFile=join(directory,'state.json'),workflowFile=join(directory,'workflows.json'),start=kstInstant(day,'13:10');
   let now=start-600_000,reads=0,firstStatus='';
   let ledger=new LocalState(stateFile),store=new WorkflowStore(workflowFile,{now:()=>now});
   ledger.setPaused(false);store.setFeature('entry',true);store.setEntrySites(['hmp']);
   const create=()=>new EntryRunner({ledger,store,now:()=>now,
    createPage:async(_site,signal)=>syntheticEntryClock(new AutomationPage('hmp',signal,{...remotePreferences('hmp'),partition}),()=>now)});
   let runner=create();
   runner.reserveCatalog(day,{hmp:{status:'ok',events:[{site:'hmp',date:day,time:'13:10',title,registrationStatus:'registered'}]}});
   const original=store.entries(day)[0];
   for(let minute=0;minute<10;minute++){
    now=original.prepAt+minute*60_000;
    const job=runner.prepareDue();
    if(job){reads++;await runner.run(job,{prepare:true});}
    if(minute===0){
     ledger=new LocalState(stateFile);store=new WorkflowStore(workflowFile,{now:()=>now});runner=create();
     firstStatus=store.entries(day)[0].preflight?.status??'';
    }
   }
   const stored=store.entries(day)[0];
   equal(stored.status,'reserved');equal(stored.entryAttempted,false);equal(Object.keys(ledger.snapshot().jobs).length,0);
   equal(stored.due,original.due);equal(stored.deadline,original.deadline);
   now=original.start;
   equal(runner.due()?.key,original.key);
   return {reads,firstStatus,preflight:stored.preflight?.status??'',entryReceipt:stored.receipt?.status??''};
  });
  report[delayed?'hmp-delayed-preparation':'hmp-ready-preparation']=preparation;
  if(!baseline&&!beforeScope){
   equal(preparation.reads,delayed?2:1);equal(preparation.requests,preparation.reads);
   equal(preparation.firstStatus,delayed?'not_open':'complete');equal(preparation.preflight,'complete');equal(preparation.entryReceipt,'');
  }
 }
 const list='https://new.medigate.net/symposium',detail=list+'/311',other=list+'/312';
 const eventPage='https://www.medigate.net/event/20261103092020307',countUrl='https://apis.medigate.net/w/event/webinar-start-count';
 const html=text=>'<!doctype html><meta charset="utf-8">'+text;
 for(const scenario of ['wrapped-title','inside-title-link','wrong-date','wrong-clock','conflicting-clocks','wrong-id-redirect','external-redirect','missing-registration','button-changed']){
  let counts=0;
  const result=await fixture(({url,method})=>{
   if(method==='POST'&&url===detail+'/fixture-entry')return {body:'{}'};
   if(method!=='GET')return null;
   if(url===list){
    const first=scenario==='inside-title-link'?`<article><h3><a href="/symposium/311">${title}</a></h3><p class="date">${noon}</p><span>신청완료</span></article>`:
     `<a href="/symposium/311"><article><h3>${title}</h3><p class="date">${noon}</p><span>${scenario==='missing-registration'?'신청하기':'신청완료'}</span></article></a>`;
    return {body:html(`${first}
    <a href="/symposium/312"><article><h3>${title}</h3><p class="date">${noon.replace('13:00','18:00')}</p><span>신청완료</span></article></a>
    <a href="/symposium/313"><article><h3>같은 시각의 다른 강의</h3><p class="date">${noon}</p><span>신청완료</span></article></a>`)};}
   if(url===detail&&scenario==='wrong-id-redirect')return {status:302,body:'',headers:{Location:other}};
   if(url===detail&&scenario==='external-redirect')return {status:302,body:'',headers:{Location:'https://unapproved.example.invalid/detail'}};
   if(url===detail||url===other){
    const schedule=scenario==='wrong-date'?noon.replace('2026-11-24','2026-11-25'):scenario==='wrong-clock'?noon.replace('13:00','12:00'):noon;
    return {body:html(`<section><h1>바뀐 공식 제목</h1><p class="date">${schedule}</p>${scenario==='conflicting-clocks'?'<p class="date">'+noon.replace('13:00','12:00')+'</p>':''}
    <span>신청완료</span><button onclick="window.fixtureClicks=(window.fixtureClicks||0)+1;fetch('/symposium/311/fixture-entry',{method:'POST'})">입장하기</button></section>`)};}
   if(url===eventPage)return {body:html(`<section><h2>나의 웨비나 참여 현황</h2><p>2026년 11월 (월간 집계)</p><strong>0회</strong></section>
    <script>fetch('${countUrl}').then(r=>r.json()).then(j=>document.querySelector('strong').textContent=j.data.count+'회')</script>`)};
   if(url===countUrl)return {body:JSON.stringify({data:{count:counts++?4:3}}),headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'https://www.medigate.net'}};
   return null;
  },async partition=>{
   const directory=join(temp,partition);let now=base+3_630_000,clicks=0,duplicateBlocked=false;
   const ledger=new LocalState(join(directory,'state.json'));ledger.setPaused(false);
   const store=new WorkflowStore(join(directory,'workflows.json'),{now:()=>now});store.setFeature('entry',true);store.setEntrySites(['medigate']);
   const event={site:'medigate',date:day,time:'13:00',title,url:detail};
   const siblingUrl=list+'/313';
   const rows={medigate:{status:'ok',stale:false,events:[event,{...event,url:other,time:'18:00'},
    {...event,url:siblingUrl,title:'같은 시각의 다른 강의'}]}};
   const create=signal=>new AutomationPage('medigate',signal,{...remotePreferences('medigate'),partition});
   const runner=new EntryRunner({ledger,store,now:()=>now,sleep:async ms=>{now+=ms;await new Promise(done=>setTimeout(done,10));},catalog:()=>rows,
    createInspectionPage:async(_site,signal)=>create(signal),
    createPage:async(_site,signal)=>{
     const page=syntheticEntryClock(create(signal),()=>now),call=page.call.bind(page);
     page.call=async(name,args,options)=>{
      if(args[1]==='click'&&scenario==='button-changed')await page.current.webContents.executeJavaScript("document.querySelector('button').disabled=true;void 0");
      const result=await call(name,args,options);
      if(args[1]==='click'){
       equal(Object.values(ledger.snapshot().jobs)[0]?.state,'attempting');
       clicks=await page.current.webContents.executeJavaScript('window.fixtureClicks??0');
      }
      return result;
     };
     return page;
    },
    medigateCounter:{allowed:()=>true,epoch:()=>0,page:()=>eventPage}});
   runner.reserveCatalog(day,rows);
   const reservations=store.entries(day),job=reservations.find(row=>row.url===detail),sibling=reservations.find(row=>row.url===siblingUrl);
   equal(!!job&&!!sibling&&job.time===sibling.time,true);
   await runner.run(job);
   if(runner.medigateWatch)duplicateBlocked=await runner.run(sibling)===false;
   for(let i=0;runner.medigateWatch&&i<300;i++)await new Promise(done=>setTimeout(done,10));
   equal(!!runner.medigateWatch,false);
   const entries=store.entries(day),stored=entries.find(row=>row.key===job.key),siblingState=entries.find(row=>row.key===sibling.key);
   equal(siblingState.status,'reserved');equal(siblingState.entryAttempted,false);
   return {status:stored.status,reason:stored.receipt?.reason??'',clicks,countReads:counts,duplicateBlocked,siblingStatus:siblingState.status};
  });
  report['medigate-'+scenario]=result;
  const completes=scenario==='inside-title-link'||!baseline&&scenario==='wrapped-title';
  if(completes){equal(result.status,'complete');equal(result.clicks,1);equal(result.countReads,2);equal(result.duplicateBlocked,true);equal(result.requests,7);}
  else{
   equal(result.clicks,0);equal(result.countReads,!baseline&&scenario==='button-changed'?1:0);
   if(!baseline&&scenario==='button-changed')equal(result.status,'unknown');
   if(!baseline&&!beforeScope&&scenario==='wrong-id-redirect')equal(result.reason,'detail_required');
   if(!baseline&&scenario==='external-redirect')equal(result.reason,'policy_rejected');
  }
 }
}
