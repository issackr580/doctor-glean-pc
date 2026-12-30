// Original login helpers in real isolated Electron pages. Synthetic accounts only.
import {app,session,BrowserWindow} from 'electron';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import assert from 'node:assert/strict';
import {AutomationPage} from '../src/automation-page.js';
import {CredentialRunner} from '../src/credential-runner.js';
import {CredentialAttempts} from '../src/credential-attempts.js';
import {CredentialManager} from '../src/credential-manager.js';
import {CREDENTIAL_SITES} from '../src/credential-policy.js';
import {remotePreferences,siteById} from '../src/security.js';
import {electronCatalogPage} from '../src/electron-catalog-page.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {initialSettings} from '../vendor/engine/core.js';
import {kstDate} from '../src/schedule.js';
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
app.on('window-all-closed',()=>{});
const root=mkdtempSync(join(tmpdir(),'pc-credential-electron-'));app.setPath('userData',root);app.setPath('sessionData',join(root,'browser'));
const checks=[],check=(name,value)=>{assert.ok(value,name);checks.push(name);},attempts=new CredentialAttempts(join(root,'attempts.json')),posts=[];
const inputs={
 doctorville:'<form><input id="identifier" name="identifier"><input type="password" id="password" name="password"><button type="submit">로그인</button></form>',
 keymedi:'<form><input name="uid"><input type="password" name="password"><button type="submit" data-gtm-event-name="login_click" data-gtm-login-channel="일반 로그인" disabled>로그인</button></form>',
 hmp:'<form id="loginForm" method="post" action="/login/loginProcess.hm"><input id="memId" name="memId"><input type="password" id="passwd" name="passwd"><button type="button" class="btn_login" onclick="login()">로그인</button></form>',
 intermd:'<form id="form1" method="post"><input id="memberId" name="memberId"><input type="password" id="memberPw" name="memberPw"><button type="submit" onclick="login();return false;">로그인</button></form>',
 whodadoc:'<form name="frm" method="post"><input id="userId" name="id"><input type="password" name="password"><input type="button" id="login" value="로그인"></form>',
 medigate:'<form><input name="userId" aria-label="userId"><input type="password" name="password" aria-label="password"><button type="submit">로그인하기</button></form>',
 ckd:'<div class="login-form"><input id="r_mbloginid" name="r_mbloginid"><input type="password" id="r_mbpswd" name="r_mbpswd"><button type="button" onclick="verifyRecaptcha()">로그인</button></div>',
 bluepharm:'<form class="js_login_form" method="post" action="/svc/login/dologin"><input id="login_id" name="login_id"><input type="password" id="login_password" name="login_password"><input type="hidden" name="csrf" value="SYNTHETIC_CSRF"><button type="submit">로그인</button></form>',
 dtalks:'<form id="loginForm" method="post" action="/member/loginConfirm.do"><input id="USER_ID" name="USER_ID"><input type="password" id="USER_PWD" name="USER_PWD"><button type="submit">로그인</button></form>',
 docple:'<form><input name="id"><input type="password" name="password"><button type="submit">통합회원 로그인</button></form>'
};
const shell=body=>'<!doctype html><html><meta charset="utf-8"><body>'+body+'</body></html>';
async function run(){
 await app.whenReady();
 // Use the real dialog and renderer without a privileged bridge or a saved credential.
 const controls=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
 try{
  const html=readFileSync(new URL('../ui/index.html',import.meta.url),'utf8').replace(/<script [^>]*><\/script>/g,'');
  writeFileSync(join(root,'index.html'),html);
  for(const asset of ['credential-view.js','style.css'])writeFileSync(join(root,asset),readFileSync(new URL('../ui/'+asset,import.meta.url)));
  await controls.loadFile(join(root,'index.html'));
  const result=await controls.webContents.executeJavaScript(`(async()=>{
   const {setupCredentials,renderCredentials,openCredential}=await import('./credential-view.js');
   const saved={site:'docple',automatic:true},writes=[],settingErrors=[];
   let available=true;
   const refresh=()=>renderCredentials({sites:[{id:'docple',name:'닥플'}],dataAccess:{allowed:true},
    credentials:{vault:{available,sites:[saved]},settingErrors,results:[],attempts:{}}});
   setupCredentials({cancelCredential(){},setCredentialAutomatic(site,value){
    writes.push([site,value]);
    if(writes.length===3){
     available=false;
     settingErrors.push({site,status:'storage_error',action:'disable',ok:false,reason:'credential_storage_error'});
     return settingErrors[0];
    }
    settingErrors.length=0;saved.automatic=value;return {ok:true};
   }},refresh);
   refresh();openCredential('docple');
   const toggle=document.getElementById('credential-enable'),values=[];
   for(let i=0;i<2;i++){
    toggle.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    values.push(toggle.checked);
   }
   const id=document.getElementById('credential-id'),password=document.getElementById('credential-password');
   const consent=document.getElementById('credential-new-automatic');
   id.value='SYNTHETIC_ACCOUNT';password.value='SYNTHETIC_PASSWORD';consent.checked=true;
   refresh();
   const preserved=!!id.value&&!!password.value&&consent.checked;
   toggle.click();
   await new Promise(resolve=>setTimeout(resolve,0));
   const cleared=!id.value&&!password.value&&!consent.checked&&id.disabled&&password.disabled&&consent.disabled&&
    document.getElementById('credential-form').hidden;
   document.getElementById('credential-close').click();openCredential('docple');
   const notice=document.getElementById('credential-saved');
   const retry=toggle.checked&&!toggle.disabled&&notice.textContent.includes('이전 설정')&&
    document.getElementById('credential-save').disabled&&document.getElementById('credential-recover').disabled;
   toggle.click();
   await new Promise(resolve=>setTimeout(resolve,0));
   return {writes,values,retry,preserved,cleared,revoked:!toggle.checked&&toggle.disabled&&!notice.textContent.includes('이전 설정')};
  })()`);
  check('the saved account toggle sends the newly selected consent both ways',JSON.stringify(result.writes.slice(0,2))==='[["docple",false],["docple",true]]');
  check('the busy redraw leaves the account toggle on the confirmed choice',JSON.stringify(result.values)==='[false,true]');
  check('replacement credentials survive an ordinary redraw but are cleared immediately if protection fails',result.preserved&&result.cleared);
  check('failed opt-out remains visible on reopen while protected account reads stay disabled',result.retry);
  check('retry only revokes the previous choice and cannot re-enable automatic login',result.revoked&&
   JSON.stringify(result.writes.slice(2))==='[["docple",false],["docple",false]]');
 }finally{controls.destroy();}
 // A new WebContents can report no URL and no main-frame load before navigation starts.
 const initialPartition='uncommitted-'+randomUUID(),login='https://www.dtalks.kr/login.do';
 await session.fromPartition(initialPartition).protocol.handle('https',()=>new Response(shell(inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}}));
 const initial=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition:initialPartition});
 try{
  const [first]=await Promise.all([initial.ready(),initial.load(login)]);
  check('a read scheduled before the first navigation waits for the loaded login document',first.url===login&&first.version===initial.version&&!initial.current.webContents.isLoadingMainFrame());
 }finally{initial.close();}
 for(const scenario of ['cached','restore','post','expired-open','stuck','wrong_callback','candidate']){
  const partition='doctorville-settle-'+randomUUID(),profile=session.fromPartition(partition),file=join(root,'settle-'+scenario+'.json'),a=new CredentialAttempts(file),entry=CREDENTIAL_SITES.find(p=>p.id==='doctorville').entry,headers={'content-type':'text/html; charset=utf-8'};let sent=0,decrypted=0;
  const direct='/login/direct?ot=SYNTHETIC_PRIVATE_TOKEN';
  const handler=`const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.addEventListener('submit',async e=>{e.preventDefault();await fetch('/apis/auth/login',{method:'POST',body:new URLSearchParams({id:document.querySelector('#identifier').value,password:document.querySelector('#password').value})});history.replaceState(null,'',${JSON.stringify(direct)});setTimeout(()=>location.href=${JSON.stringify(entry)},700);});`;
  await profile.protocol.handle('https',async request=>{
   if(request.method==='POST'){sent++;assert.equal(JSON.parse(readFileSync(file)).sites.doctorville.status,'submitted');return new Response('{}',{headers:{'content-type':'application/json'}});}
   const u=new URL(request.url);
   if(u.hostname!=='mims-account.shop.co.kr')return new Response(shell('<main><a href="/logout">로그아웃</a></main><script>window.open("/notice")</script>'),{headers});
   if(['post','expired-open'].includes(scenario))return new Response(shell(inputs.doctorville+'<script>'+(scenario==='expired-open'?'alert("로그인 시간이 만료되었습니다.");':'')+handler+'</script>'),{headers});
   let script=`history.replaceState(null,'',${JSON.stringify(scenario==='wrong_callback'?'/login?cb=SYNTHETIC_PRIVATE_TOKEN':direct)});`;
   if(['cached','candidate'].includes(scenario))script+=`setTimeout(()=>location.href=${JSON.stringify(entry)},700);`;
   if(scenario==='restore')script+=`setTimeout(()=>{history.replaceState(null,'',${JSON.stringify(siteById('doctorville').loginUrl)});document.body.innerHTML=${JSON.stringify(inputs.doctorville)};${handler}},700);`;
   return new Response(shell('<main>통합 로그인 이동 중</main><script>'+script+'</script>'),{headers});
  });
  const controller=new AbortController(),p=new AutomationPage('doctorville',controller.signal,{...remotePreferences('doctorville'),partition,disableDialogs:true}),began=Date.now();
  try{
   const validation=scenario==='candidate',r=await new CredentialRunner({attempts:a}).run('doctorville',p,{signal:controller.signal,validation,automatic:scenario==='expired-open',...(validation?{candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'}}:{readCredentials:()=>{decrypted++;return {id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'};}})});
   const submitted=['restore','post','expired-open'].includes(scenario),expected=['cached','restore','post','expired-open'].includes(scenario)?'authenticated':'blocked';
   check('passive Doctorville SPA transition '+scenario+' preserves candidate and one-POST boundaries',r.status===expected&&sent===(submitted?1:0)&&decrypted===(submitted?1:0)&&(!['candidate','wrong_callback'].includes(scenario)||Date.now()-began<4000));
   assert.doesNotMatch(JSON.stringify(r.trace),/SYNTHETIC_PRIVATE_TOKEN|https:|\?ot=/);
  }finally{p.close();}
 }
 for(const policy of CREDENTIAL_SITES){
  const partition='credential-validation-'+randomUUID(),prefs={...remotePreferences(policy.id),partition},profile=session.fromPartition(partition);let accepted=false,firstProviderCanonical;
  await profile.protocol.handle('https',async request=>{
   const u=new URL(request.url);
   if(policy.id==='doctorville'&&u.hostname==='mims-account.shop.co.kr'&&u.pathname==='/login'&&firstProviderCanonical===undefined)firstProviderCanonical=u.href===siteById('doctorville').loginUrl;
   if(policy.id==='docple'&&u.pathname==='/api/season2/mission/attendance/calendar')return new Response(JSON.stringify({data:{yearMonth:kstDate().slice(0,7).replace('-',''),attendedDates:[]}}),{status:accepted?200:401,headers:{'content-type':'application/json'}});
   if(request.method!=='GET'){
    const record=JSON.parse(readFileSync(join(root,'attempts.json'))).sites[policy.id];assert.equal(record.status,'submitted');
    const body=await request.text();assert.match(body,/SYNTHETIC_USER/);assert.match(body,/SYNTHETIC_PASSWORD/);posts.push(policy.id);accepted=true;return new Response('{}',{headers:{'content-type':'application/json'}});
   }
   assert.doesNotMatch(request.url,/SYNTHETIC_USER|SYNTHETIC_PASSWORD/);
   if(accepted)return new Response(shell('<main><a href="/logout">로그아웃</a></main>'),{headers:{'content-type':'text/html'}});
   const route=policy.routes[0],loginPath=policy.id==='docple'?'/api/season2/auth/login':'/synthetic-login';
   const script=`const form=document.querySelector(${JSON.stringify(route.container)});const button=form.querySelector(${JSON.stringify(route.submit)});const send=async()=>{const body=new URLSearchParams();body.set('id',document.querySelector(${JSON.stringify(route.user)}).value);body.set('password',document.querySelector(${JSON.stringify(route.password)}).value);await fetch(${JSON.stringify(loginPath)},{method:'POST',body});${policy.id==='docple'?"document.cookie='accessToken=SYNTHETIC_ACCESS_TOKEN;path=/;Secure;SameSite=Lax';":''}location.href=${JSON.stringify(policy.entry)};};window.login=send;window.verifyRecaptcha=send;window.emloginCheck=()=>{};window.md5=()=>{};window.gfn_callAjax=()=>{};Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});if(form.tagName==='FORM')form.addEventListener('submit',event=>{event.preventDefault();if(!['hmp','intermd'].includes(${JSON.stringify(policy.id)}))send();});if(['whodadoc'].includes(${JSON.stringify(policy.id)}))button.onclick=send;if(${JSON.stringify(policy.id)}==='keymedi')form.addEventListener('input',()=>queueMicrotask(()=>button.disabled=false));`;
   return new Response(shell(inputs[policy.id]+'<script>'+script+'</script>'),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const controller=new AbortController(),page=new AutomationPage(policy.id,controller.signal,prefs),candidate={id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'};
  try{
   const result=await new CredentialRunner({attempts}).run(policy.id,page,{candidate,validation:true,signal:controller.signal});
   check(policy.id+' original login validates only after one durable POST and post-submit authentication',result.status==='authenticated'&&result.submitted&&posts.filter(id=>id===policy.id).length===1);
   if(policy.id==='doctorville')check('Doctorville automation uses exactly the reviewed manual login entry',firstProviderCanonical===true&&result.trace.some(row=>row.callbackState==='expected'&&row.navigationAllowed));
   if(policy.id==='docple')check('Docple observes one exact auth request and response without exporting credentials',result.trace.some(row=>row.credentialRequests===1&&row.credentialResponses===1&&row.credentialHttpStatus===200)&&!/SYNTHETIC_|\/api\//.test(JSON.stringify(result.trace)));
   const power=await page.root.webContents.executeJavaScript('({node:typeof require,bridge:typeof doctorGlean})');check(policy.id+' validation page cannot reach Node or control IPC',power.node==='undefined'&&power.bridge==='undefined');
  }finally{candidate.id='';candidate.password='';page.close();}
 }


 // Remove authorization while the real Chromium call waits for its document.
 // The submit button stays disabled until the first pending response.
 for(const revoke of ['fill','submit','after']){
  const partition='consent-'+randomUUID(),profile=session.fromPartition(partition);
  const file=join(root,'consent-'+revoke+'.json'),a=new CredentialAttempts(file);
  let allowed=true,phase='',sent=0,observed=false;
  const form=inputs.keymedi+`<script>
   const f=document.querySelector('form');
   Object.defineProperty(f,'__reactProps$synthetic',{value:{onSubmit(){}}});
   f.addEventListener('submit',event=>{event.preventDefault();fetch('/synthetic-login',{method:'POST'});});
  </script>`;
  await profile.protocol.handle('https',request=>{
   if(request.method==='POST'){assert.equal(JSON.parse(readFileSync(file)).sites.keymedi.status,'submitted');sent++;}
   return new Response(shell(form),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const page=new AutomationPage('keymedi',new AbortController().signal,{...remotePreferences('keymedi'),partition});
  const ready=page.ready.bind(page),call=page.call.bind(page);
  page.ready=async(...args)=>{
   const document=await ready(...args);
   if(phase===revoke){observed=true;allowed=false;}
   return document;
  };
  page.call=async(name,args,options)=>{
   phase=args[0].mode;
   try{return await call(name,args,options);}finally{phase='';}
  };
  try{
   const runner=new CredentialRunner({attempts:a}),sleep=runner.sleep;
   runner.sleep=async(ms,signal)=>{
    if(ms===200)await page.root.webContents.executeJavaScript("document.querySelector('button').disabled=false");
    await sleep(ms,signal);
    if(ms===400&&revoke==='after'){observed=true;allowed=false;}
   };
   const result=await runner.run('keymedi',page,{automatic:true,signal:page.signal,allowed:()=>allowed,
    readCredentials:()=>({id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'})});
   const filled=await page.root.webContents.executeJavaScript("!!document.querySelector('[type=password]').value");
   const submitted=revoke==='after';
   check('revocation at '+revoke+' controls credential input and actual POST',
    observed&&filled===(revoke!=='fill')&&sent===Number(submitted)&&result.status==='cancelled'&&result.submitted===submitted);
   const restored=new CredentialAttempts(file);
   check('revocation at '+revoke+' retains a single durable attempt after restart',
    restored.decision('keymedi',Date.now()+60001,false,true)==='disabled'&&restored.data.sites.keymedi.attempts.length===1);
  }finally{page.close();}
 }

 // Reproduce an in-page provider route change: network navigation guards
 // observe no blocked navigation, but the old generic credential read refuses it.
 for(const scenario of ['session','flow','persistent','barrier','candidate']){
  const partition='doctorville-landing-'+randomUUID(),profile=session.fromPartition(partition),file=join(root,'landing-'+scenario+'.json'),a=new CredentialAttempts(file);let sent=0,entries=0,decrypted=0,accepted=false;
  const headers={'content-type':'text/html; charset=utf-8'},entry=CREDENTIAL_SITES.find(p=>p.id==='doctorville').entry;
  const login=inputs.doctorville+`<script>const f=document.querySelector('form');Object.defineProperty(f,'__reactProps$synthetic',{value:{onSubmit(){}}});f.addEventListener('submit',async e=>{e.preventDefault();await fetch('/apis/auth/login',{method:'POST',body:new URLSearchParams({id:document.querySelector('#identifier').value,password:document.querySelector('#password').value})});location.href=${JSON.stringify(entry)};});</script>`;
  await profile.protocol.handle('https',async request=>{
   const u=new URL(request.url);
   if(request.method==='POST'){sent++;assert.equal(JSON.parse(readFileSync(file)).sites.doctorville.status,'submitted');accepted=true;return new Response('{}',{headers:{'content-type':'application/json'}});}
   if(u.hostname==='mims-account.shop.co.kr')return new Response(shell(`<script>history.replaceState(null,'','/')</script>${scenario==='barrier'?'<h2>본인 인증이 필요합니다</h2>':'<main>통합 서비스</main>'}`),{headers});
   entries++;
   if(scenario==='session'||accepted)return new Response(shell('<a href="/logout">로그아웃</a>'),{headers});
   if(scenario==='persistent')return new Response(shell(`<script>location.href=${JSON.stringify(siteById('doctorville').loginUrl)}</script>`),{headers});
   return new Response(shell(login),{headers});
  });
  const controller=new AbortController(),p=new AutomationPage('doctorville',controller.signal,{...remotePreferences('doctorville'),partition});
  try{
   if(scenario==='flow'){
    // The site's normal GET flow restores the reviewed callback entry.
    await profile.protocol.unhandle('https');
    let first=true;
    await profile.protocol.handle('https',async request=>{
     const u=new URL(request.url);
     if(request.method==='POST'){sent++;assert.equal(JSON.parse(readFileSync(file)).sites.doctorville.status,'submitted');accepted=true;return new Response('{}',{headers:{'content-type':'application/json'}});}
     if(u.hostname==='mims-account.shop.co.kr'){const body=first?`<script>history.replaceState(null,'','/')</script><main>통합 서비스</main>`:login;first=false;return new Response(shell(body),{headers});}
     entries++;return new Response(shell(accepted?'<a href="/logout">로그아웃</a>':`<script>location.href=${JSON.stringify(siteById('doctorville').loginUrl)}</script>`),{headers});
    });
   }
   const validation=scenario==='candidate',r=await new CredentialRunner({attempts:a}).run('doctorville',p,{signal:controller.signal,validation,...(validation?{candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'}}:{readCredentials:()=>{decrypted++;return {id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'};}})});
   const expected={session:'authenticated',flow:'authenticated',persistent:'blocked',barrier:'manual',candidate:'blocked'};
   check('Doctorville bare landing '+scenario+' preserves GET/submission limits',r.status===expected[scenario]&&sent===(scenario==='flow'?1:0)&&decrypted===(scenario==='flow'?1:0)&&entries<=(scenario==='flow'?2:scenario==='session'||scenario==='persistent'?1:0));
   if(scenario==='session'){
    await p.load(siteById('doctorville').loginUrl);const base={site:'doctorville',mode:'verify',nonce:'1'.repeat(32),pageTag:'1:'+p.version,expectedUrl:p.url,backgroundRecovery:true,backgroundSubmitted:false};
    for(const [name,input,navigation] of [['credential-login.js',base,false],['credential-provider-landing.js',{...base,id:'SYNTHETIC_USER'},false],['credential-provider-landing.js',{...base,backgroundSubmitted:true},false],['credential-provider-landing.js',{...base,validation:true},false],['credential-provider-landing.js',base,true]])await assert.rejects(p.call(name,[input],{navigation}));
    check('bare provider read cannot fill credentials, validate a candidate, navigate or replay a submitted operation',true);
   }
  }finally{p.close();}
 }

 // HMP's reviewed original POST may return conflicting form markup. Only a
 // native observed successful response permits one protected catalog GET.
 for(const scenario of ['candidate','recover','additional','anonymous','bad_response','other_result']){
  const partition='hmp-result-'+randomUUID(),profile=session.fromPartition(partition),file=join(root,'hmp-'+scenario+'.json'),a=new CredentialAttempts(file),policy=CREDENTIAL_SITES.find(p=>p.id==='hmp');let sent=0,reads=0;
  const headers={'content-type':'text/html; charset=utf-8'},form=inputs.hmp+'<script>window.login=()=>document.querySelector("form").submit();</script>';
  await profile.protocol.handle('https',request=>{
   const u=new URL(request.url);
   if(request.method==='POST'){
    assert.equal(u.pathname,'/login/loginProcess.hm');assert.equal(JSON.parse(readFileSync(file)).sites.hmp.status,'submitted');sent++;
    const body='<a href="/login/logout.hm">로그아웃</a><form><input type="password">'+(scenario==='additional'?'<label>새 비밀번호</label><input type="password"><button>비밀번호 변경</button>':'')+'</form>'+(scenario==='other_result'?'<script>history.replaceState(null,"","/login/otherResult.hm")</script>':'');
    return new Response(shell(body),{status:scenario==='bad_response'?401:200,headers});
   }
   if(u.pathname===new URL(policy.entry).pathname){reads++;return new Response(shell(scenario==='anonymous'?form:'<a href="/login/logout.hm">로그아웃</a><main>합성 보호 목록</main>'),{headers});}
   return new Response(shell(form),{headers});
  });
  const p=new AutomationPage('hmp',new AbortController().signal,{...remotePreferences('hmp'),partition});
  try{
   const validation=scenario!=='recover',r=await new CredentialRunner({attempts:a}).run('hmp',p,{validation,signal:p.signal,candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},readCredentials:()=>({id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'})});
   const fresh=['candidate','recover','anonymous'].includes(scenario),success=['candidate','recover'].includes(scenario);
   check('HMP '+scenario+' uses one durable original POST and only an authorized protected GET',sent===1&&reads===(fresh?1:0));
   check('HMP '+scenario+' never accepts conflicting result markup as authentication',success?r.status==='authenticated':r.status!=='authenticated');
   check('HMP '+scenario+' exports only safe result categories',!/SYNTHETIC_|https:/.test(JSON.stringify(r)));
  }finally{p.close();}
 }

 // The real Keymedi helper must receive background-only options from the
 // native runner. A visible logout link would conceal a rejected proof call.
 for(const scenario of ['spa','navigation','unauthorized']){
  const partition='keymedi-recovery-'+randomUUID(),profile=session.fromPartition(partition),file=join(root,'keymedi-'+scenario+'.json');
  const recoveryAttempts=new CredentialAttempts(file);let loginPosts=0,memberReads=0,accepted=false;
  await profile.protocol.handle('https',async request=>{
   const u=new URL(request.url),headers={'content-type':'text/html; charset=utf-8'};
   if(u.origin==='https://api.keymedi.com'){
    assert.equal(request.url,'https://api.keymedi.com/api/member/getMyInfo');
    if(request.method==='OPTIONS')return new Response(null,{headers:{'access-control-allow-origin':'https://www.keymedi.com','access-control-allow-methods':'POST','access-control-allow-headers':'authorization,content-type'}});
    memberReads++;assert.equal(JSON.parse(readFileSync(file)).sites.keymedi.status,'submitted');
    return new Response(JSON.stringify({code:0,data:{info:{name:'SYNTHETIC_MEMBER'}}}),{status:scenario==='unauthorized'?401:200,headers:{'content-type':'application/json','access-control-allow-origin':'https://www.keymedi.com'}});
   }
   if(request.method==='POST'){
    loginPosts++;assert.equal(u.pathname,'/synthetic-login');assert.equal(JSON.parse(readFileSync(file)).sites.keymedi.status,'submitted');accepted=true;
    return new Response('{}',{headers:{'content-type':'application/json'}});
   }
   if(accepted)return new Response(shell('<main>합성 로그인 후 화면</main>'),{headers});
   const script=`const form=document.querySelector('form'),button=form.querySelector('button');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.addEventListener('input',()=>queueMicrotask(()=>button.disabled=false));form.addEventListener('submit',async event=>{event.preventDefault();await fetch('/synthetic-login',{method:'POST'});localStorage.setItem('access_token','SYNTHETIC_ACCESS_TOKEN');${scenario==='navigation'?"location.href='/meditv/live';":"history.pushState({},'','/');document.body.innerHTML='<main>합성 로그인 후 화면</main>';"}});`;
   return new Response(shell(inputs.keymedi+'<script>'+script+'</script>'),{headers});
  });
  const page=new AutomationPage('keymedi',new AbortController().signal,{...remotePreferences('keymedi'),partition});let decryptions=0;
  try{
   const result=await new CredentialRunner({attempts:recoveryAttempts}).run('keymedi',page,{automatic:true,signal:page.signal,readCredentials:()=>{decryptions++;return {id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'};}});
   check('Keymedi '+scenario+' recovery uses one durable login and one server member read',loginPosts===1&&memberReads===1&&decryptions===1);
   check('Keymedi '+scenario+' authenticates only a verified server member',result.status===(scenario==='unauthorized'?'time_limit':'authenticated')&&(scenario==='unauthorized'||result.trace.some(row=>row.authEvidenceSource==='keymedi_background_member')));
   check('Keymedi '+scenario+' diagnostics exclude account and token values',!/SYNTHETIC_|Bearer|https:/.test(JSON.stringify(result)));
   if(scenario==='unauthorized')check('Keymedi uncertain recovery remains disabled for automatic resubmission',recoveryAttempts.decision('keymedi',Date.now()+60001,false,true)==='disabled');
  }finally{page.close();}
 }

 const whoResultScenarios={
  empty:{html:'',status:'authenticated',entries:1},
  password:{html:'<label>확인<input type="password"></label>',status:'manual',entries:0},
  passwordChange:{html:'<form><label>비밀번호 변경<input type="password" autocomplete="new-password"></label></form>',status:'manual',detail:'post_login_password_change',entries:0},
  challengeAfterRedirect:{html:'<p>인증번호를 입력해 주세요</p><input name="otp">',status:'challenge',entries:0},
  delayedForm:{html:'<script>setTimeout(()=>document.body.innerHTML="<input type=password>",1800)</script>',status:'manual',entries:0}
 };
 for(const scenario of ['authenticated','anonymous','challenge',...Object.keys(whoResultScenarios)]){
  const landing=whoResultScenarios[scenario];
  const partition='whodadoc-blocked-'+randomUUID(),profile=session.fromPartition(partition),file=join(root,'whodadoc-'+scenario+'.json');let sent=0,entries=0;
  await profile.protocol.handle('https',request=>{
   const u=new URL(request.url),headers={'content-type':'text/html; charset=utf-8'};
   if(request.method==='POST'){
    assert.equal(u.pathname,'/auth/login');assert.equal(JSON.parse(readFileSync(file)).sites.whodadoc.status,'submitted');sent++;
    return new Response('{}',{headers:{'content-type':'application/json'}});
   }
   if(landing&&u.pathname==='/synthetic/result')return new Response(shell(landing.html),{headers});
   if(u.pathname==='/hcp/main'){entries++;if((scenario==='authenticated'||landing?.status==='authenticated')&&sent)return new Response(shell('<a href="/auth/logout">로그아웃</a>'),{headers});}
   const script=`document.querySelector('#login').onclick=async()=>{await fetch('/auth/login',{method:'POST'});${landing?"location.href='/synthetic/result';":scenario==='challenge'?"document.body.innerHTML='<p>인증번호를 입력해 주세요</p><input name=otp>';":"location.href='https://blocked-login.example.invalid/';"}};`;
   return new Response(shell(inputs.whodadoc+'<script>'+script+'</script>'),{headers});
  });
  const page=new AutomationPage('whodadoc',new AbortController().signal,{...remotePreferences('whodadoc'),partition});
  try{
   const result=await new CredentialRunner({attempts:new CredentialAttempts(file)}).run('whodadoc',page,{signal:page.signal,readCredentials:()=>({id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'})});
   check('Whodadoc '+scenario+' submits once and preserves navigation isolation',sent===1&&page.diagnostics().navigationBlocked===(landing||scenario==='challenge'?0:1));
   check('Whodadoc '+scenario+' requires the protected PC session after the real auth response',result.status===(landing?.status??(scenario==='authenticated'?'authenticated':scenario==='challenge'?'challenge':'login_required'))&&entries===(landing?.entries??(scenario==='challenge'?0:1)));
   if(landing?.status==='manual'){
    check('Whodadoc '+scenario+' reports the visible post-login password step without navigating away',result.detail===(landing.detail??'post_login_password_form')&&page.url==='https://hcp.whodadoc.com/synthetic/result');
    check('Whodadoc '+scenario+' does not fill the post-login password field',(await page.current.webContents.executeJavaScript("document.querySelector('input[type=password]').value"))==='');
    check('Whodadoc '+scenario+' prevents another automatic submission',new CredentialAttempts(file).decision('whodadoc',Date.now()+60001,false,true)==='disabled');
   }
   check('Whodadoc '+scenario+' exports counters without a blocked URL or account value',!/SYNTHETIC_|https:|blocked-login/.test(JSON.stringify(result)));
  }finally{page.close();}
 }

 const whoLogout='<a href="/auth/logout">로그아웃</a>';
 const whoCatalogCases=[
  ['member',whoLogout,true],
  ['public','<main>강의 일정</main>',false],
  ['password',whoLogout+'<input type="password">',false],
  ['conflict',whoLogout+'<button>로그인</button>',false],
  ['challenge',whoLogout+'<label>인증번호<input name="otp"></label>',false],
  ['external','<a href="https://other.example.invalid/logout">로그아웃</a>',false],
  ['placeholder','<a href="#">로그아웃</a>',false],
  ['other_document',whoLogout,false],
 ];
 for(const [scenario,body,expected] of whoCatalogCases){
  const partition='whodadoc-catalog-proof-'+randomUUID(),profile=session.fromPartition(partition),requests=[];
  await profile.protocol.handle('https',request=>{
   const u=new URL(request.url);requests.push(request.method+' '+u.pathname);
   if(scenario==='other_document'&&u.pathname==='/hcp/main')return Response.redirect('https://hcp.whodadoc.com/synthetic/catalog');
   return new Response(shell(body),{headers:{'Content-Type':'text/html; charset=utf-8'}});
  });
  const catalog=electronCatalogPage(initialSettings().profiles.whodadoc,new AbortController().signal,{...remotePreferences('whodadoc'),partition});
  try{
   await catalog.open();
   // The catalog loop already waits for its first settled read. Chromium can
   // still be finishing the main-frame load when loadURL initially resolves.
   const deadline=Date.now()+3000;
   let row,documentReady;
   do{
    row=await catalog.read(kstDate(),row?.state);
    documentReady=catalog.checkpoint();
    if(!documentReady)await new Promise(resolve=>setTimeout(resolve,50));
   }while(!documentReady&&Date.now()<deadline);
   check('Whodadoc current catalog session '+scenario+' reads a settled document',!!documentReady);
   const before=[...requests];
   check('Whodadoc current catalog session '+scenario+' returns only authenticated member evidence',(await catalog.whodadocSessionAuthenticated())===expected);
   check('Whodadoc current catalog session '+scenario+' performs no network or navigation',before.length>0&&requests.length===before.length&&requests.every(item=>item.startsWith('GET ')));
  }finally{catalog.close();}
 }

 for(const authenticated of [true,false]){
  const partition='post-result-'+randomUUID(),profile=session.fromPartition(partition);let sent=0,catalogReads=0;
  await profile.protocol.handle('https',request=>{
   const path=new URL(request.url).pathname;
   if(request.method==='POST'){sent++;return new Response(shell('처리 결과'),{headers:{'content-type':'text/html; charset=utf-8'}});}
   if(path==='/websim/vodList.do'){catalogReads++;return new Response(shell(authenticated?'<a href="/logout">로그아웃</a>':inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}});}
   return new Response(shell(inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const page=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition});
  const result=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'post-result-'+authenticated+'.json'))}).run('dtalks',page,{candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},validation:true,signal:page.signal});
  check(authenticated?'a blank POST result verifies the session with one protected catalog GET and one POST':'a blank result and anonymous catalog do not prove candidate authentication',result.status===(authenticated?'authenticated':'login_required')&&sent===1&&catalogReads===1&&result.trace.some(row=>row.phase==='refresh'));page.close();
 }

 // The reviewed Dtalks header keeps its server logout in a closed profile box.
 const dtalksHeader=(href='/member/logout.do')=>'<header id="header"><div class="top_wrap"><div class="content_wrap"><div class="my_box" style="display:none"><div class="link_wrap"><a class="logout" href="'+href+'">로그아웃</a></div></div></div></div></header>';
 const menuPartition='dtalks-menu-'+randomUUID(),menuSession=session.fromPartition(menuPartition);let menuAccepted=false,menuPosts=0,menuCatalogs=0;
 await menuSession.protocol.handle('https',request=>{
  const path=new URL(request.url).pathname;
  if(request.method==='POST'){menuPosts++;menuAccepted=true;return Response.redirect('https://www.dtalks.kr/main.do',302);}
  if(path==='/login.do'&&menuAccepted)return Response.redirect('https://www.dtalks.kr/main.do',302);
  if(path==='/websim/vodList.do')menuCatalogs++;
  return new Response(shell(menuAccepted?dtalksHeader():inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const menuPage=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition:menuPartition});
 const menuResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'menu-attempts.json'))}).run('dtalks',menuPage,{candidate:{id:'SYNTHETIC_MENU_USER',password:'SYNTHETIC_MENU_PASSWORD'},validation:true,signal:menuPage.signal});
 check('a closed Dtalks profile menu validates only after the real POST response and one protected catalog read',menuResult.status==='authenticated'&&menuPosts===1&&menuCatalogs===1&&menuResult.trace.some(row=>row.authEvidenceSource==='dtalks_server_logout'&&row.dtalksLogoutVisible===false&&row.credentialHttpStatus===302));
 check('hidden-menu proof returns fixed booleans without changing visibility or exposing page values',!await menuPage.current.webContents.executeJavaScript('getComputedStyle(document.querySelector(".my_box")).display!=="none"')&&!/SYNTHETIC_MENU_|https:|link_wrap|my_box/.test(JSON.stringify(menuResult)));menuPage.close();
 const existingMenu=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition:menuPartition});let menuDecrypts=0;
 const existingResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'menu-existing.json'))}).run('dtalks',existingMenu,{readCredentials:()=>{menuDecrypts++;return {id:'SYNTHETIC_MENU_USER',password:'SYNTHETIC_MENU_PASSWORD'};},signal:existingMenu.signal});
 check('an already authenticated closed menu requires no decryption or additional login submission',existingResult.status==='authenticated'&&!existingResult.submitted&&menuDecrypts===0&&menuPosts===1);existingMenu.close();
 const inspectMenu=async(body,path='/websim/vodList.do',overrides={})=>{
  const partition='menu-proof-'+randomUUID();await session.fromPartition(partition).protocol.handle('https',()=>new Response(shell(body),{headers:{'content-type':'text/html; charset=utf-8'}}));
  const page=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition});await page.load('https://www.dtalks.kr'+path);
  const input={site:'dtalks',mode:'verify',nonce:'synthetic_menu_nonce_1234',pageTag:'1:'+page.version,expectedUrl:page.url,validation:true,validationSubmitted:true,dtalksAuthResponse:true,dtalksProtectedRead:true,...overrides};
  try{const reply=await page.call('credential-page-state.js',[input]);return {...reply,fixtureCalls:await page.current.webContents.executeJavaScript('window.syntheticLogoutReads??0')};}finally{page.close();}
 };
 const missing=[];for(const flag of ['validationSubmitted','dtalksAuthResponse','dtalksProtectedRead'])missing.push(await inspectMenu(dtalksHeader(),undefined,{[flag]:false}));
 check('a hidden logout alone cannot validate an unsubmitted candidate or replace native response evidence',missing.every(row=>row.status==='unknown'));
 const foreign=await inspectMenu(dtalksHeader('https://outside.example.invalid/member/logout.do')),foreignBase=await inspectMenu('<base href="https://outside.example.invalid/">'+dtalksHeader());
 check('hidden menu authentication rejects both foreign logout links and foreign HTML base destinations',foreign.status==='unknown'&&foreignBase.status==='unknown');
 const conflict=await inspectMenu(dtalksHeader()+inputs.dtalks);
 check('a visible login form conflicts with hidden logout markup and prevents authentication',conflict.status==='unknown'&&conflict.evidence.dtalksLoginConflict);
 const callable=await inspectMenu(dtalksHeader('javascript:logout()')+'<script>window.syntheticLogoutReads=0;window.logout=function(){window.syntheticLogoutReads++;};</script>');
 check('a reviewed zero-argument logout reference is read as evidence without being invoked',callable.status==='authenticated'&&callable.fixtureCalls===0);
 const getter=await inspectMenu(dtalksHeader('javascript:logout()')+'<script>window.syntheticLogoutReads=0;Object.defineProperty(window,"logout",{get(){window.syntheticLogoutReads++;return function(){};}});</script>');
 check('a logout getter is never invoked or accepted as a server logout function',getter.status==='unknown'&&getter.fixtureCalls===0);
 const wrongPage=await inspectMenu(dtalksHeader(),'/login.do');check('the login route cannot authenticate merely by containing a hidden logout template',wrongPage.status==='unknown');

 const formatPartition='provider-format-'+randomUUID(),formatSession=session.fromPartition(formatPartition);let formatPosts=0;
 await formatSession.protocol.handle('https',request=>{
  if(request.method==='POST'){formatPosts++;return new Response('{}',{headers:{'content-type':'application/json'}});}
  return new Response(shell(inputs.doctorville+`<script>const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.onsubmit=event=>{event.preventDefault();const notice=document.createElement('p');notice.textContent='8~20자 영문, 숫자 조합으로 입력해주세요';form.append(notice);};</script>`),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const formatPage=new AutomationPage('doctorville',new AbortController().signal,{...remotePreferences('doctorville'),partition:formatPartition});
 const formatResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'format-attempts.json'))}).run('doctorville',formatPage,{candidate:{id:'SYNTHETIC_FORMAT_USER',password:'xxxx'},validation:true,signal:formatPage.signal});
 check('a provider client-format error is reported without waiting for a nonexistent auth request',formatResult.status==='manual'&&formatResult.detail==='input_format'&&formatPosts===0&&formatResult.elapsedMs<5000&&formatResult.trace.some(row=>row.clientValidationError));
 check('client-format telemetry contains no auth request, field value or page text',formatPage.diagnostics().credentialNetworkEnabled&&formatPage.diagnostics().credentialRequests===0&&!/SYNTHETIC_FORMAT_USER|xxxx|8~20/.test(JSON.stringify(formatResult)));formatPage.close();
 const failedPartition='provider-http-'+randomUUID(),failedSession=session.fromPartition(failedPartition);
 const failedController=new AbortController();
 let failedPosts=0,responseTimeout;
 await failedSession.protocol.handle('https',request=>{
  if(request.method==='POST'){
   // Measure the response after the provider actually receives the first POST.
   if(++failedPosts===1)responseTimeout=setTimeout(()=>failedController.abort(),2200);
   return new Response('{}',{status:503,headers:{'content-type':'application/json'}});
  }
  return new Response(shell(inputs.doctorville+`<script>const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.onsubmit=event=>{event.preventDefault();fetch('/apis/auth/login',{method:'POST',body:new URLSearchParams(new FormData(form))});};</script>`),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const failedPage=new AutomationPage('doctorville',failedController.signal,{...remotePreferences('doctorville'),partition:failedPartition});
 const totalTimeout=setTimeout(()=>failedController.abort(),12000);
 let failedResult;
 try{
  failedResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'http-attempts.json'))}).run('doctorville',failedPage,{candidate:{id:'SYNTHETIC_HTTP_USER',password:'SYNTHETIC_HTTP_PASSWORD'},validation:true,signal:failedController.signal});
 }finally{clearTimeout(totalTimeout);clearTimeout(responseTimeout);}
 const httpTrace=failedResult.trace.find(row=>row.credentialHttpStatus===503);
 check('the fixed auth endpoint records HTTP failure without treating a POST or HTTP response as authentication',failedResult.status==='network_error'&&failedPosts===1&&httpTrace?.credentialRequests===1&&httpTrace?.credentialResponses===1&&!/SYNTHETIC_HTTP_|https:/.test(JSON.stringify(failedResult)));failedPage.close();

 const legacyPartition='legacy-post-'+randomUUID(),legacySession=session.fromPartition(legacyPartition);let legacySent=0;
 await legacySession.protocol.handle('https',async request=>{
  const path=new URL(request.url).pathname;
  if(request.method==='POST'){legacySent++;await new Promise(resolve=>setTimeout(resolve,1400));return Response.redirect('https://www.dtalks.kr/websim/vodList.do',302);}
  if(path==='/websim/vodList.do')return new Response(shell('<a href="/logout">로그아웃</a>'),{headers:{'content-type':'text/html; charset=utf-8'}});
  return new Response(shell(inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const legacyPage=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition:legacyPartition});
 const legacyResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'legacy-attempts.json'))}).run('dtalks',legacyPage,{candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},validation:true,signal:legacyPage.signal});
 console.log('ELECTRON_CREDENTIALS_LEGACY:'+JSON.stringify({status:legacyResult.status,submitted:legacyResult.submitted,reads:legacyResult.reads,posts:legacySent}));
 check('delayed original POST navigation keeps post-submit verification bound to the new document',legacyResult.status==='authenticated'&&legacyResult.submitted&&legacySent===1);legacyPage.close();

 const providerPartition='provider-popup-'+randomUUID(),providerSession=session.fromPartition(providerPartition);let providerPosts=0;
 await providerSession.protocol.handle('https',async request=>{
  if(request.method==='POST'){providerPosts++;return new Response('{}',{headers:{'content-type':'application/json'}});}
  if(new URL(request.url).hostname==='www.doctorville.co.kr'){
   await new Promise(resolve=>setTimeout(resolve,1200));return new Response(shell('<a href="/logout">로그아웃</a>'),{headers:{'content-type':'text/html; charset=utf-8'}});
  }
  return new Response(shell(inputs.doctorville+`<script>const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.onsubmit=async event=>{event.preventDefault();await fetch('/synthetic-login',{method:'POST',body:new URLSearchParams(new FormData(form))});window.open('https://www.doctorville.co.kr/seminar/main','login-result');};</script>`),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const providerPage=new AutomationPage('doctorville',new AbortController().signal,{...remotePreferences('doctorville'),partition:providerPartition});
 const providerResult=await new CredentialRunner({attempts:new CredentialAttempts(join(root,'provider-attempts.json'))}).run('doctorville',providerPage,{candidate:{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},validation:true,signal:providerPage.signal});
 check('the approved provider popup carries the isolated submitted operation to its authenticated destination',providerResult.status==='authenticated'&&providerResult.submitted&&providerPosts===1&&providerPage.windows.length===2);
 await providerPage.current.webContents.executeJavaScript('window.open("https://outside.example.invalid/","unapproved-auth");void 0');
 check('authenticated login popups still reject unapproved destinations',providerPage.windows.length===2&&providerPage.diagnostics().popupDenied===1);
 const providerPowers=await providerPage.current.webContents.executeJavaScript('({node:typeof require,bridge:typeof doctorGlean})');check('the login popup retains the no-Node and no-control-bridge boundary',providerPowers.node==='undefined'&&providerPowers.bridge==='undefined');
 check('credential traces contain only fixed statuses, counters and booleans',!JSON.stringify(providerResult.trace).match(/https:|SYNTHETIC_|answerNum|identifier|nonce|pageTag/));providerPage.close();

 const stalePartition='stale-credential-'+randomUUID(),staleSession=session.fromPartition(stalePartition);
 await staleSession.protocol.handle('https',()=>new Response(shell(inputs.dtalks),{headers:{'content-type':'text/html; charset=utf-8'}}));
 const stalePage=new AutomationPage('dtalks',new AbortController().signal,{...remotePreferences('dtalks'),partition:stalePartition});await stalePage.load('https://www.dtalks.kr/login.do');const oldVersion=stalePage.version;
 await stalePage.load('https://www.dtalks.kr/login.do');const oldExecute=stalePage.current.webContents.executeJavaScript.bind(stalePage.current.webContents);let credentialEvaluations=0;stalePage.current.webContents.executeJavaScript=(...args)=>{credentialEvaluations++;return oldExecute(...args);};
 const staleSecret=await stalePage.call('credential-login.js',[{site:'dtalks',mode:'fill',nonce:'synthetic_stale_nonce_1234',pageTag:'1:'+oldVersion,expectedUrl:stalePage.url,id:'SYNTHETIC_STALE_USER',password:'SYNTHETIC_STALE_PASSWORD'}],{navigation:true});
 check('secrets are never evaluated in a replacement login document',staleSecret.status==='stale'&&credentialEvaluations===0);
 const staleRead=await stalePage.call('credential-login.js',[{site:'dtalks',mode:'verify',nonce:'synthetic_stale_nonce_1234',pageTag:'1:'+oldVersion,expectedUrl:stalePage.url}]);check('stale credential reads request a fresh observation instead of reporting rejected credentials',staleRead.status==='loading'&&staleRead.documentChanged&&credentialEvaluations===0);stalePage.close();
 // Full save -> isolated validation -> encrypted test adapter -> active-profile
 // automatic restoration. The adapter is test-only and is not Windows DPAPI.
 const key=randomBytes(32),protect={available:()=>true,encrypt:text=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([c.update(text),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]);},decrypt:bytes=>{const d=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(12,28));return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString();}};
 const partitions=new Set(),activePartition='synthetic-active-'+randomUUID(),managerDirectory=join(root,'manager');let activeAuthenticated=false,managerPosts=0;
 const make=async(signal,validation,partition)=>{
  const prefs={...remotePreferences('dtalks'),partition:validation?partition:activePartition};
  if(!partitions.has(prefs.partition)){
   partitions.add(prefs.partition);let accepted=false;
   await session.fromPartition(prefs.partition).protocol.handle('https',async request=>{
    if(request.method==='POST'){
     assert.equal(JSON.parse(readFileSync(join(managerDirectory,'credential-attempts-v1.json'))).sites.dtalks.status,'submitted');
     managerPosts++;accepted=true;if(!validation)activeAuthenticated=true;return new Response('{}',{headers:{'content-type':'application/json'}});
    }
    const authenticated=validation?accepted:activeAuthenticated;
    const body=authenticated?'<a href="/logout">로그아웃</a>':inputs.dtalks+'<script>document.querySelector("form").onsubmit=async event=>{event.preventDefault();await fetch("/synthetic-login",{method:"POST",body:new URLSearchParams(new FormData(event.target))});location.href="/websim/vodList.do";};</script>';
    return new Response(shell(body),{headers:{'content-type':'text/html; charset=utf-8'}});
   });
  }
  return new AutomationPage('dtalks',signal,prefs);
 };
 const manager=new CredentialManager({directory:managerDirectory,applicationId:'native-test',protect,automaticAllowed:()=>true,isManualOpen:()=>false,createPage:(_site,signal,{validation,partition}={})=>make(signal,validation,partition)});
 const saved=await manager.save('dtalks','SYNTHETIC_USER','SYNTHETIC_PASSWORD',true);
 check('manager saves only after an isolated candidate login is verified',saved.status==='saved'&&managerPosts===1&&!activeAuthenticated);
 check('encrypted account file contains neither username nor password',!/SYNTHETIC_USER|SYNTHETIC_PASSWORD/.test(readFileSync(join(managerDirectory,'credentials-v1.json'),'utf8')));
 const autoController=new AbortController(),autoPage=manager.wrapPage('dtalks',await make(autoController.signal,false));await autoPage.load('https://www.dtalks.kr/websim/vodList.do');
 check('an expired task profile is automatically restored with explicit saved-account consent',managerPosts===2&&activeAuthenticated&&(await manager.verifyPage('dtalks',autoPage))==='authenticated');
 await autoPage.load('https://www.dtalks.kr/websim/vodList.do');check('an already authenticated task does not submit another login',managerPosts===2);
 manager.setAutomatic('dtalks',false);activeAuthenticated=false;await autoPage.load('https://www.dtalks.kr/websim/vodList.do');check('revoking automatic recovery prevents a new login submission',managerPosts===2&&!activeAuthenticated);autoPage.close();
 for(const authorized of [true,false]){
  const partition='docple-profile-'+randomUUID(),profile=session.fromPartition(partition),directory=join(root,'docple-'+authorized);let sent=0,calendarReads=0;
  await profile.protocol.handle('https',request=>{
   const u=new URL(request.url),headers={'content-type':'text/html; charset=utf-8'};
   if(u.pathname==='/api/season2/mission/attendance/calendar'){
    calendarReads++;
    return new Response(JSON.stringify({data:{yearMonth:kstDate().slice(0,7).replace('-',''),attendedDates:[]}}),{status:authorized?200:401,headers:{'content-type':'application/json'}});
   }
   if(request.method==='POST'){
    sent++;assert.equal(JSON.parse(readFileSync(join(directory,'credential-attempts-v1.json'))).sites.docple.status,'submitted');
    return new Response('{}',{headers:{'content-type':'application/json'}});
   }
   if(sent)return new Response(shell('<main>출석 페이지</main><a href="/auth/login">로그인</a>'),{headers});
   const script="const form=document.querySelector('form');Object.defineProperty(form,'__reactProps$synthetic',{value:{onSubmit(){}}});form.onsubmit=async event=>{event.preventDefault();await fetch('/synthetic-login',{method:'POST'});document.cookie='accessToken=SYNTHETIC_DOC_TOKEN;path=/;Secure;SameSite=Lax';history.pushState({},'','/');document.body.innerHTML='<a href=/logout>로그아웃</a>';};";
   return new Response(shell(inputs.docple+'<script>'+script+'</script>'),{headers});
  });
  const create=async(_site,signal)=>new AutomationPage('docple',signal,{...remotePreferences('docple'),partition});
  const docpleManager=new CredentialManager({directory,applicationId:'docple-test',protect,automaticAllowed:()=>true,isManualOpen:()=>false,createPage:create});
  docpleManager.vault.save('docple',{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},true);
  const result=await docpleManager.recover('docple',{automatic:true});
  check('Docple '+authorized+' requires the protected calendar rather than a transient logout label',result.status===(authorized?'authenticated':'login_required')&&sent===1&&calendarReads>=1);
  if(authorized){
   const task=docpleManager.wrapPage('docple',await create('docple',new AbortController().signal));
   try{
    await task.load('https://docple-plus.com/offerwall/attendance');
    check('Docple cooldown does not reopen login when the task calendar is still authenticated',sent===1&&docpleManager.snapshot().results[0].status==='authenticated');
    check('Docple recovered session survives closing the login worker',await task.current.webContents.executeJavaScript('document.cookie.includes("accessToken=")'));
    await assert.rejects(task.call('credential-docple-session.js',[{site:'docple',mode:'verify',kind:'attendance',autoClaim:true,attempted:false,expectedUrl:task.url,pageTag:'1:'+task.version}]));
    check('Docple session alias rejects claim-enabled requests',sent===1);
    const bound={site:'docple',mode:'verify',nonce:'synthetic_docple_binding_123456',kind:'attendance',date:kstDate(),autoClaim:false,attempted:false,expectedUrl:task.url,pageTag:'1:'+task.version};
    await task.call('credential-docple-session.js',[bound]);
    await task.current.webContents.executeJavaScript('document.cookie="accessToken=SYNTHETIC_CHANGED_TOKEN;path=/;Secure;SameSite=Lax"');
    check('Docple token replacement invalidates even a completed or in-flight server proof',(await task.call('credential-docple-session.js',[bound])).status==='stale');
    await task.current.webContents.executeJavaScript('document.cookie="accessToken=SYNTHETIC_DOC_TOKEN;path=/;Secure;SameSite=Lax"');
    check('restoring an old Docple token cannot revive an invalidated proof',(await task.call('credential-docple-session.js',[bound])).status==='stale');
   }finally{task.close();}
  }else check('Docple failed protected session does not permit another automatic submission',(await docpleManager.recover('docple',{automatic:true})).status==='disabled'&&sent===1);
  check('Docple diagnostic results exclude cookies and account values',!/SYNTHETIC_|https:/.test(JSON.stringify(docpleManager.snapshot())));
 }
 {
  const partition='docple-redirect-'+randomUUID(),profile=session.fromPartition(partition),directory=join(root,'docple-redirect');
  const requested=[];let allow=true,created=0;
  await profile.cookies.set({url:'https://docple-plus.com',name:'accessToken',value:'SYNTHETIC_REDIRECT_TOKEN',secure:true});
  await profile.protocol.handle('https',request=>{
   const {pathname}=new URL(request.url);requested.push(request.method+' '+pathname);
   if(pathname==='/auth/login')return Response.redirect('https://docple-plus.com/');
   if(pathname==='/api/season2/mission/attendance/calendar')return Response.json({data:{yearMonth:kstDate().slice(0,7).replace('-',''),attendedDates:[kstDate()]}});
   return new Response(shell('<main>합성 닥플</main>'),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const manager=new CredentialManager({directory,applicationId:'docple-test',protect,automaticAllowed:()=>true,siteAvailable:()=>allow,isManualOpen:()=>false,createPage:async(_site,signal)=>{
   created++;return new AutomationPage('docple',signal,{...remotePreferences('docple'),partition});
  }});
  manager.vault.save('docple',{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},true);
  const recovered=await manager.recover('docple');
  check('Docple home redirect checks the protected calendar once instead of treating landing as login proof',recovered.status==='authenticated'&&!recovered.submitted&&requested.filter(x=>x==='GET /api/season2/mission/attendance/calendar').length===1&&requested.every(x=>x.startsWith('GET ')));
  const before=requested.length;allow=false;
  const blocked=await manager.recover('docple');
  check('Docple manual or automatic recovery during a server wait opens zero windows and makes zero requests',blocked.status==='site_wait'&&(await manager.recover('docple',{automatic:true})).status==='site_wait'&&created===1&&requested.length===before);
 }
 // Same-origin automatic redirects must settle before catalog reading; a true
 // network failure remains a typed failure. This never retries a login POST.
 const partition='synthetic-catalog-redirect-'+randomUUID(),prefs={...remotePreferences('doctorville'),partition};
 await session.fromPartition(partition).protocol.handle('https',request=>new Response(shell(new URL(request.url).search?'로그인<input type="password">':'<script>location.replace("/seminar/main?redirected=1")</script>'),{headers:{'content-type':'text/html'}}));
 const controller=new AbortController(),reader=electronCatalogPage(initialSettings().profiles.doctorville,controller.signal,prefs);await reader.open();let row;const until=Date.now()+4000;do{row=await reader.read('2026-10-26',null);if(row.status==='loading')await new Promise(resolve=>setTimeout(resolve,60));}while(row.status==='loading'&&Date.now()<until);check('same-site client redirect is read as a login destination instead of connection failure',row.status==='login');reader.close();
 const worker=new AutomationPage('doctorville',new AbortController().signal,prefs);await worker.load('https://www.doctorville.co.kr/seminar/main');let destination;const readyUntil=Date.now()+4000;do{destination=worker.url;if(!new URL(destination).search)await new Promise(resolve=>setTimeout(resolve,60));}while(!new URL(destination).search&&Date.now()<readyUntil);check('automatic task workers also retain the approved client redirect destination',new URL(destination).search==='?redirected=1');worker.close();
 const fallbackPartition='whodadoc-catalog-'+randomUUID(),fallbackPrefs={...remotePreferences('whodadoc'),partition:fallbackPartition};let fallbackLogins=0;
 await session.fromPartition(fallbackPartition).protocol.handle('https',request=>{
  if(new URL(request.url).pathname==='/hcp/main')return Response.error();
  if(new URL(request.url).pathname==='/auth/login')fallbackLogins++;
  return new Response(shell(inputs.whodadoc),{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 const fallbackReader=electronCatalogPage(initialSettings().profiles.whodadoc,new AbortController().signal,fallbackPrefs);
 try{
  await fallbackReader.open();let result;const until=Date.now()+3000;
  do{result=await fallbackReader.read(kstDate(),null);if(result.status==='loading')await new Promise(resolve=>setTimeout(resolve,60));}while(result.status==='loading'&&Date.now()<until);
  assert.equal(result.status,'login');assert.equal(fallbackLogins,1);
  check('Whodadoc catalog load failure reads the fixed original login form once',true);
 }finally{fallbackReader.close();}
 // Reproduce the Windows failure before any credential recovery: the fixed
 // unauthenticated Dtalks catalog fails, while its original login still loads.
 for(const scenario of ['recover','consent-off','challenge','login-failed','entry-still-failed']){
  const partition='dtalks-catalog-'+randomUUID(),prefs={...remotePreferences('dtalks'),partition},directory=join(root,'dtalks-catalog-'+scenario);
  const requests=[],rows=[];let authenticated=false,sent=0,recoveries=0;
  await session.fromPartition(partition).protocol.handle('https',request=>{
   const path=new URL(request.url).pathname;requests.push([request.method,path]);
   if(request.method==='POST'){
    assert.equal(path,'/member/loginConfirm.do');
    assert.equal(JSON.parse(readFileSync(join(directory,'credential-attempts-v1.json'))).sites.dtalks.status,'submitted');
    sent++;authenticated=true;return Response.redirect('https://www.dtalks.kr/main.do',302);
   }
   if(path==='/websim/vodList.do'&&(!authenticated||scenario==='entry-still-failed'))return Response.error();
   if(path==='/login.do'&&scenario==='login-failed')return Response.error();
   const body=authenticated?'<a href="/logout">로그아웃</a><nav><a href="/schedule-a.do">편성표</a><a href="/schedule-b.do">편성표</a></nav>':inputs.dtalks+(scenario==='challenge'?'<label>보안문자<input name="captcha"></label>':'');
   return new Response(shell(body),{headers:{'content-type':'text/html; charset=utf-8'}});
  });
  const credentialManager=new CredentialManager({directory,applicationId:'dtalks-catalog-test',protect,automaticAllowed:()=>true,isManualOpen:()=>false,createPage:async(_site,signal)=>new AutomationPage('dtalks',signal,prefs)});
  credentialManager.vault.save('dtalks',{id:'SYNTHETIC_USER',password:'SYNTHETIC_PASSWORD'},scenario!=='consent-off');
  const runner=new CatalogRunner({store:{record:(_site,_date,row)=>rows.push(row)},createPage:(profile,signal)=>electronCatalogPage(profile,signal,prefs),recoverLogin:async(site,signal)=>{recoveries++;return (await credentialManager.recover(site,{automatic:true,signal})).status==='authenticated';},sleep:async()=>new Promise(resolve=>setTimeout(resolve,60))});
  await runner.start(kstDate(),['dtalks']);
  console.log('ELECTRON_DTALKS_CATALOG:'+JSON.stringify({scenario,sent,recoveries,rows:rows.map(row=>({status:row.status,reason:row.reason,diagnostics:row.diagnostics})),credentials:credentialManager.snapshot().results.map(row=>({status:row.status,submitted:row.submitted,reads:row.reads}))}));
  if(scenario==='recover')check('Dtalks failed catalog reaches consented recovery once and resumes the real catalog reader',recoveries===1&&sent===1&&rows.length===1&&rows[0].status==='review'&&rows[0].diagnostics?.stage==='schedule_menu'&&!rows[0].diagnostics.failure);
  if(scenario==='consent-off')check('Dtalks fallback never submits a saved account without automatic consent',recoveries===1&&sent===0&&rows[0].status==='login');
  if(scenario==='challenge')check('Dtalks recovered entry preserves a visible security challenge with zero credential submissions',recoveries===1&&sent===0&&rows[0].status==='login'&&credentialManager.snapshot().results[0].status==='challenge');
  if(scenario==='login-failed')check('Dtalks two failed GETs stop without an account attempt or repeated navigation',recoveries===0&&sent===0&&rows[0].reason==='network_error'&&requests.filter(([method,path])=>method==='GET'&&path==='/login.do').length===1);
  if(scenario==='entry-still-failed')check('Dtalks persistent entry failure after authentication never loops or repeats the login POST',recoveries===1&&sent===1&&rows[0].status==='login');
  check('Dtalks '+scenario+' catalog diagnostics exclude account values and request paths',!/SYNTHETIC_|https:|member\/login/.test(JSON.stringify({rows,state:credentialManager.snapshot()})));
 }
 check('no account values enter native diagnostics',!/SYNTHETIC_|https:|password|csrf/i.test(JSON.stringify(attempts.snapshot())));
 check('temporary validation windows are released',BrowserWindow.getAllWindows().length===0);
 mkdirSync(new URL('../verification/',import.meta.url),{recursive:true});writeFileSync(new URL('../verification/electron-credentials.json',import.meta.url),JSON.stringify({runtime:{platform:process.platform,electron:process.versions.electron,chromium:process.versions.chrome},environment:'Linux Electron 45; synthetic HTTPS; immutable Android login assets',checks:checks.length,passed:checks,windowsDpapiVerified:false,actualAccountsVerified:false,posts:posts.length},null,2)+'\n');console.log('ELECTRON_CREDENTIALS_PASS:'+checks.length);app.quit();
}
run().catch(error=>{console.error('ELECTRON_CREDENTIALS_FAIL:'+error.stack);for(const w of BrowserWindow.getAllWindows())w.destroy();app.exit(1);});
app.on('quit',()=>{try{rmSync(root,{recursive:true,force:true});}catch{}});
