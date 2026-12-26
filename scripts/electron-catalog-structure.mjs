// Local, synthetic HTTPS pages. No site scripts, accounts or stored sessions.
import {BrowserWindow,session} from 'electron';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export async function catalogStructureCases({moduleOf,temp,equal,report}){
 const {CatalogRunner}=await moduleOf('catalog-runner'),{CatalogPage}=await moduleOf('catalog-page');
 const {CatalogStore}=await moduleOf('catalog-store'),{siteLabel}=await moduleOf('catalog-presentation');
 const {kstDate}=await moduleOf('schedule'),date=kstDate();
 const partition='structure-'+randomUUID(),ses=session.fromPartition(partition);
 const win=new BrowserWindow({show:false,webPreferences:{partition,nodeIntegration:false,contextIsolation:true,sandbox:true}});
 let body,requests,clicks,started;
 const evaluate=js=>win.webContents.executeJavaScript(js);
 await ses.protocol.handle('https',req=>{
  requests++;
  return new Response('<!doctype html><meta charset="utf-8"><main>'+body+'</main>',{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const rows=[];
 async function exercise(name,site,html,path){
  const file=join(temp,'shape-'+name+'.json'),store=new CatalogStore(file);
  store.record(site,date,{status:'ok',coverage:true,events:[{site,date,time:'11:00',title:'기존 강의',url:''}]});
  body=html;requests=clicks=started=0;
  let login=0,offset=0,reads=0;
  const runner=new CatalogRunner({store,recoverLogin:async()=>{login++;return false;},
   onStoredResult:()=>started++,sleep:async ms=>{offset+=ms;},
   createPage:async(profile,signal)=>{
    const url=path?new URL(path,profile.url).href:profile.url;
    return new CatalogPage(profile,{snapshot:()=>({url,version:1,loading:false}),close(){},
     load:async()=>{
      await win.loadURL(url);
      await evaluate('window.count=0; document.addEventListener("click",()=>window.count++); window.start=Date.now();');
     },
     evaluate:async code=>{
      reads++;
      const result=await evaluate('Date.now=()=>window.start+'+offset+';'+code);
      clicks=await evaluate('window.count');return result;
     }
    },signal);
   }
  });
  await runner.start(date,[site]);
  const restored=new CatalogStore(file),row=restored.view(date).results[site];
  const safe=JSON.stringify(restored.diagnostics(date));
  const summary={name,status:row.status,coverage:row.coverage,stale:row.stale,issue:row.inspection.catalogIssue,changed:row.inspection.clientScriptChanged,requests,reads,login,clicks,started};
  rows.push(summary);
  equal(/example-secret|https?:|sample-token|합성 제목/.test(safe),false);
  return row;
 }
 const key=(badge,category='메디 TV_메디TV Live')=>`<li data-gtm-event-name="content_click" data-gtm-content-category="${category}" data-gtm-content-title="합성 제목"><div class="ae3n19j7xJwBxiBYWyr85w==">${date}(수) 13:00 ~ 14:00</div><div>강연자</div><ul class="_888lH48oYljRsQVujiiEqA=="><li>${badge}</li><li>신청 완료</li></ul></li>`;
 const dv=(id,cls='list_detail')=>`<a class="${cls}" href="/seminar/seminarDetail?seminarId=${id}"><strong class="tit">합성 제목 ${id}</strong><span>${date}</span><div class="time"><span class="start">13:00</span> ~ 14:00</div></a>`;
 const marker='<script type="application/json" src="/static/js/main.11111111.chunk.js?sample-token"></script>';
 const login='<input type="password">',challenge='<p>자동입력 방지</p>'+login;
 try{
  const good=await exercise('key-good','keymedi',marker+key('<svg></svg>'));
  const noPoints=await exercise('key-no-points','keymedi',marker.replace('11111111','88984bae')+key(''));
  const fields=await exercise('key-fields','keymedi',key('<svg></svg>')+key('').replace('content_click','other'));
  const mobile=await exercise('key-compact','keymedi',`<div data-gtm-event-name="content_click" data-gtm-content-category="메디 TV_메디TV Live" data-gtm-content-title="합성 제목"><p>${date}(월) 13:00 ~ 14:00</p><div class="_3daYPVTCXASH39HyfXlu1A=="><svg></svg><span>신청 완료</span></div></div>`);
  const nested=await exercise('key-badge','keymedi',key('<span><svg></svg></span>'));
  const route=await exercise('key-route','keymedi','<h1>점검</h1>','/example-secret');
  await exercise('key-challenge','keymedi',challenge);
  await exercise('key-login','keymedi',login);
  const mixed=await exercise('dv-mixed','doctorville',dv(1)+dv(2,'changed'));
  const duplicate=await exercise('dv-duplicate','doctorville',dv(1)+dv(1,'changed')+'<div hidden>'+dv(2,'changed')+'</div>');
  await exercise('dv-challenge','doctorville',challenge);
  await exercise('dv-login','doctorville',login);
  await exercise('key-login-challenge','keymedi',login+'<input autocomplete="one-time-code">','/login');
  await exercise('dv-intro-challenge','doctorville',login+'<p>추가 인증</p>','/intro');
  await exercise('dv-intro-login','doctorville',login,'/intro');
  console.log('CATALOG_STRUCTURE',JSON.stringify(rows));report.catalogStructure=rows;
  equal([good.status,good.events.length,good.inspection.clientScriptChanged],['ok',1,true]);
  equal([noPoints.status,noPoints.coverage,noPoints.events.length,noPoints.inspection.clientScriptChanged],['ok',true,0,false]);
  equal([mobile.status,mobile.events.length,mobile.events[0]?.time],['ok',1,'13:00']);
  for(const [row,issue] of [[fields,'card_fields'],[nested,'reward_layout'],[route,'unexpected_route'],[mixed,'unmatched_detail']]){
   equal([row.status,row.inspection.catalogIssue,row.coverage,row.stale,row.events[0]?.title],['review',issue,false,true,'기존 강의']);
   equal(siteLabel(row).includes('저장된 목록')&&!siteLabel(row).includes('강의 없음'),true);
  }
  equal([duplicate.coverage,duplicate.events.length],[true,1]);
  for(const row of rows){
   equal([row.requests,row.clicks,row.login],[1,0,row.name.endsWith('-login')?1:0]);
   if(row.issue||row.status==='blocked')equal(row.started,0);
   if(row.name.endsWith('-challenge'))equal(row.status,'blocked');
  }
 }finally{win.destroy();ses.protocol.unhandle('https');}
}
