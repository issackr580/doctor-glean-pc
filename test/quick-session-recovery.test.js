import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AutomationController} from '../src/automation-controller.js';
import {CatalogQueue} from '../src/catalog-queue.js';
import {CatalogRunner} from '../src/catalog-runner.js';
import {CatalogStore} from '../src/catalog-store.js';
import {CredentialAttempts} from '../src/credential-attempts.js';
import {CredentialManager} from '../src/credential-manager.js';
import {credentialSite} from '../src/credential-policy.js';
import {LocalState} from '../src/local-state.js';
import {kstDate,kstInstant} from '../src/schedule.js';

const sites=['whodadoc','ckd'];
const date='2026-11-29';
const yesterday=kstInstant('2026-11-28','12:00');

function scenario(t,{selected=sites,waitForSite='',consent=true,privateList=false,onProbe,catalogProof,lectureTime,startHeld=false,onCredentialSubmit,expectedCkdOutcome='started',quickLanding}={}){
 const directory=mkdtempSync(join(tmpdir(),'pc-quick-sessions-'));
 let time=kstInstant(date,'12:00'),profileGeneration=0,controller,held=startHeld;
 const now=()=>time,loggedIn=new Set(),posts=[],opens=[],reads=[],results=[],genericRecoveries=[],catalogOpens=[],proofReads=[];
 const vaultValues=[],loginLoads=[];
 // Only the keystore and remote document boundary are synthetic.
 const protect={available:()=>true,encrypt(value){vaultValues.push(value);return Buffer.from([vaultValues.length]);},decrypt(bytes){return vaultValues[bytes[0]-1];}};
 const credentials=new CredentialManager({directory,applicationId:'quick-local-fixture',protect,now,
  automaticAllowed:()=>true,isManualOpen:()=>false,siteAvailable:site=>site!==waitForSite,
  createPage:async(site,signal)=>{
   const policy=credentialSite(site);
   const ambiguous=site==='whodadoc'&&catalogProof!==undefined;
   let submitted=false;
   opens.push(site);
   return {version:0,closed:false,url:'',async load(url){
     assert.ok([policy.entry,policy.url].includes(url));
     loginLoads.push(url===policy.entry?'catalog':'login');
     if(url===policy.entry&&quickLanding?.failure)throw Object.assign(Error('fixture'),quickLanding.failure);
     this.url=quickLanding?.returnToCatalog&&url===policy.url?policy.entry:url;this.version++;
    },
    diagnostics:()=>({credentialRequests:Number(submitted),credentialResponses:Number(submitted),credentialHttpStatus:submitted?200:0,credentialNetworkEnabled:true,navigationBlocked:0}),
    async call(name,[input]){
     if(ambiguous&&submitted){
      if(name==='credential-page-state.js')return {status:'manual',detail:'post_login_password_form'};
      return {status:'login_required',evidence:{observed:true,passwordShown:true,logoutShown:false,loginShown:false}};
     }
     assert.equal(name,'credential-login.js');
     if(quickLanding?.redirect&&input.mode==='verify'&&this.url===policy.entry&&!submitted){
      this.url=policy.url;this.version++;
      return {status:'login_required',evidence:{observed:true,loginShown:true,passwordShown:true,logoutShown:false}};
     }
     const member=loggedIn.has(site);
     const evidence={observed:true,loginShown:!member,passwordShown:!member&&this.url===policy.url,logoutShown:member,logoutSameOrigin:member,authEvidenceSource:member?'visible_logout':'none'};
     if(input.mode==='fill'){
      assert.equal(signal.aborted,false);assert.equal(credentials.attempts.data.sites[site]?.status,'submitted');
      if(site==='ckd')assert.equal(credentials.dailyFuses.summary().ckd?.outcome,expectedCkdOutcome);
      posts.push(site);submitted=true;onCredentialSubmit?.(site);
      if(!ambiguous||catalogProof)loggedIn.add(site);
      this.url=ambiguous?'https://hcp.whodadoc.com/synthetic/result':policy.entry;this.version++;
      return {status:'submitted',submitted:true};
     }
     assert.ok(['probe','verify'].includes(input.mode));
     if(onProbe)onProbe(site,input,credentials);
     if(member)return {status:'authenticated',evidence};
     if(this.url===policy.url&&input.mode==='probe')return {status:'ready',evidence};
     return {status:'login_required',evidence};
    },close(){this.closed=true;}};
  }});
 credentials.runner.sleep=async ms=>{time+=ms;};
 for(const site of selected)credentials.vault.save(site,{id:'fixture',password:'fixture'},consent,now());
 const store=new CatalogStore(join(directory,'catalog.json'));
 const catalog=new CatalogRunner({now,gate:{allowed:site=>site!==waitForSite},
  store:{record(site,day,row){results.push({site,day,status:row.status,reason:row.reason});return store.record(site,day,row,now());}},
  onStoredResult:result=>controller.catalogSiteFinished(result),
  prepareCollection:(...args)=>credentials.prepareCatalogSession(...args),
  recoverLogin:async(site,signal,options)=>{genericRecoveries.push(site);return credentials.recoverCatalog(site,signal,options);},
  createPage:async profile=>({open(){catalogOpens.push(profile.id);},
   whodadocSessionAuthenticated(){proofReads.push(profile.id);return catalogProof===true;},read(day){const site=profile.id;reads.push({site,day,member:loggedIn.has(site)});const canRead=!privateList||loggedIn.has(site);return {status:canRead?'ok':'login',done:true,coverage:canRead,events:canRead&&lectureTime?[{site,date:day,time:lectureTime,title:'합성 강의',registrationStatus:'registered'}]:[]};},close(){}})});
 const queue=new CatalogQueue({now,context:site=>credentials.vault.epoch(site)+':'+profileGeneration,
  accountContext:site=>credentials.vault.epoch(site),resultValid:(day,site)=>results.findLast(row=>row.day===day&&row.site===site)?.status==='ok',
  validDate:day=>day===date,
  busy:()=>held||controller.busy||catalog.snapshot().running||credentials.busy,
  start:(day,ids,options)=>catalog.start(day,ids,options)});
 const ledger=new LocalState(join(directory,'state.json'));ledger.setPaused(false);
 controller=new AutomationController({file:join(directory,'workflow.json'),ledger,now,isManualOpen:()=>false,
  createPage:()=>{throw Error('unexpected_daily_page');},catalog:()=>({}),catalogBusy:()=>catalog.snapshot().running||credentials.busy,
  // Match main.js: a selected catalog may join an active request.
  queueCatalog:(day,options)=>{
   if(!selected.length)return false;
   queue.request(day,selected,{automatic:true,...options});return true;
  },
  onChange:()=>queueMicrotask(()=>queue.pump()),yieldCatalog(){}});
 controller.options.selectDaily([]);clearInterval(controller.timer);
 t.after(()=>{queue.close();controller.close();rmSync(directory,{recursive:true,force:true});});
 const settle=async()=>{
  for(let i=0;i<100;i++){
   await new Promise(resolve=>setImmediate(resolve));
   if(!controller.busy&&!catalog.snapshot().running&&!queue.starting&&!queue.snapshot().length)return;
  }
  assert.fail('quick run did not finish');
 };
 return {credentials,controller,queue,opens,posts,reads,results,genericRecoveries,catalogOpens,proofReads,loginLoads,loggedIn,settle,now,rotateProfile:()=>profileGeneration++,releaseCatalog:()=>{held=false;queue.pump();},catalog,reloadAttempts(){credentials.attempts=new CredentialAttempts(join(directory,'credential-attempts-v1.json'));credentials.runner.attempts=credentials.attempts;}};
}

function previousAttempt(credentials,site,at,status){
 assert.equal(credentials.attempts.reserve(site,at,{automatic:true}),'ready');
 credentials.attempts.finish(site,status,at+500);
}

test('one explicit quick run restores both opted-in accounts and reads today’s member lists once',async t=>{
 const s=scenario(t);
 previousAttempt(s.credentials,'ckd',yesterday,'cancelled');
 assert.equal(s.controller.quick().ok,true);assert.equal(s.controller.quick().ok,true);
 await s.settle();
 assert.deepEqual(s.posts,sites);assert.deepEqual(s.opens,sites);assert.deepEqual(s.genericRecoveries,[]);
 assert.deepEqual(s.reads,sites.map(site=>({site,day:date,member:true})));
 assert.equal(s.credentials.dailyFuses.summary().ckd.outcome,'authenticated');
 assert.equal(kstDate(s.now()),date);
 s.controller.quick();await s.settle();assert.deepEqual(s.posts,sites);
});

test('a stale morning callback cannot use a user-click exception for yesterday’s cancelled CKD attempt',async t=>{
 const s=scenario(t,{selected:['ckd']});previousAttempt(s.credentials,'ckd',yesterday,'cancelled');
 assert.equal(s.controller.quick(s.now()).ok,false);await s.settle();
 assert.deepEqual(s.opens,[]);assert.deepEqual(s.posts,[]);
 assert.deepEqual(s.reads,[]);
});

test('an unresolved POST, rate limit, or withdrawn site consent cannot trigger a second submit in quick run',async t=>{
 for(const condition of ['unknown','rate_limit','no_consent']){
  const s=scenario(t,{selected:['whodadoc'],waitForSite:condition==='rate_limit'?'whodadoc':'',consent:condition!=='no_consent',privateList:condition==='unknown'});
  if(condition==='unknown')previousAttempt(s.credentials,'whodadoc',yesterday,'unknown');
  s.controller.quick();await s.settle();assert.deepEqual(s.posts,[],condition);assert.deepEqual(s.genericRecoveries,[],condition);
  if(condition==='rate_limit'){assert.deepEqual(s.opens,[]);assert.deepEqual(s.reads,[]);assert.equal(s.results[0].reason,'site_wait');}
  if(condition==='no_consent'){assert.deepEqual(s.opens,[]);assert.deepEqual(s.reads,[{site:'whodadoc',day:date,member:false}]);}
 }
});

test('revoking the saved-account opt-in during a quick probe cancels before dispatch',async t=>{
 const s=scenario(t,{selected:['ckd'],onProbe:(site,_input,manager)=>manager.setAutomatic(site,false)});
 s.controller.quick();await s.settle();
 assert.deepEqual(s.opens,['ckd']);assert.deepEqual(s.posts,[]);assert.equal(s.credentials.dailyFuses.summary().ckd,null);
});

test('a fresh guest catalog still needs the first user-requested session check; a second click shares it',async t=>{
 const s=scenario(t,{selected:['whodadoc']});
 s.queue.request(date,['whodadoc'],{automatic:true});await s.settle();
 assert.deepEqual(s.reads,[{site:'whodadoc',day:date,member:false}]);
 s.controller.quick();s.controller.quick();await s.settle();
 s.controller.quick();await s.settle();
 assert.deepEqual(s.posts,['whodadoc']);assert.deepEqual(s.opens,['whodadoc']);
 assert.deepEqual(s.reads.map(row=>row.member),[false,true]);
});

test('pending quick recovery survives a cookie refresh but never uses a replaced account',async t=>{
 for(const change of ['cookie','account']){
  // With no selected daily work the catalog is otherwise free to start immediately.
  const s=scenario(t,{selected:['whodadoc'],startHeld:true});
  s.controller.quick();
  assert.equal(s.queue.snapshot().length,1);
  if(change==='cookie')s.rotateProfile();
  else s.credentials.vault.save('whodadoc',{id:'replacement',password:'fixture'},true,s.now());
  s.releaseCatalog();await s.settle();
  assert.deepEqual(s.posts,change==='cookie'?['whodadoc']:[]);
  assert.equal(s.reads.length,change==='cookie'?1:0);
 }
});

test('Whodadoc’s ambiguous password form is resolved only by evidence on the one original catalog read',async t=>{
 for(const catalogProof of [false,true]){
  const s=scenario(t,{selected:['whodadoc'],catalogProof});s.controller.quick();await s.settle();
  assert.deepEqual(s.posts,['whodadoc']);assert.deepEqual(s.opens,['whodadoc']);
  assert.deepEqual(s.catalogOpens,['whodadoc']);assert.deepEqual(s.proofReads,['whodadoc']);assert.equal(s.reads.length,1);
  const receipt=s.credentials.snapshot().results.find(row=>row.site==='whodadoc');
  assert.equal(receipt.detail,'post_login_password_form');assert.equal(receipt.catalogSessionConfirmed===true,catalogProof);
  assert.equal(s.credentials.attempts.data.sites.whodadoc.status,'manual');
  assert.equal(s.credentials.attempts.decision('whodadoc',s.now()+86400000,false,true,true),'disabled');
 }
});

test('replacing the second saved account during a quick batch never dispatches for that replacement',async t=>{
 let replaced=false;
 const s=scenario(t,{onProbe(site,_input,manager){
  if(site==='whodadoc'&&!replaced){
   replaced=true;
   manager.vault.save('ckd',{id:'replacement',password:'fixture'},true,kstInstant(date,'12:00'));
  }
 }});
 s.controller.quick();await s.settle();
 assert.ok(replaced);assert.deepEqual(s.posts,['whodadoc']);assert.deepEqual(s.opens,['whodadoc']);
 assert.deepEqual(s.catalogOpens,['whodadoc']);assert.equal(s.results.find(row=>row.site==='ckd')?.reason,'cancelled');
});

test('one click keeps ordinary sites queued, restores expired sessions and creates their reservations',async t=>{
 const selected=['keymedi','hmp'];
 const s=scenario(t,{selected,privateList:true,lectureTime:'13:00',startHeld:true});
 s.controller.store.setFeature('entry',true);s.controller.store.setEntrySites(selected);
 s.controller.quick();s.rotateProfile();s.releaseCatalog();await s.settle();
 assert.deepEqual(s.posts,selected);
 assert.deepEqual(s.reads.map(row=>[row.site,row.member]),[['keymedi',false],['keymedi',true],['hmp',false],['hmp',true]]);
 assert.deepEqual(s.controller.store.entries(date).map(row=>[row.site,row.status]),selected.map(site=>[site,'reserved']));
 assert.equal(Object.keys(s.controller.ledger.snapshot().jobs).length,0);
});

test('retired morning queue messages never start a catalog or credential recovery',async t=>{
 for(const previous of [false,true]){
  const s=scenario(t,{selected:['hmp'],privateList:true,lectureTime:'13:00'});
  const since=s.now()-120_000;
  if(previous)previousAttempt(s.credentials,'hmp',since+500,'authenticated');
  s.reloadAttempts();
  s.controller.store.setFeature('entry',true);s.controller.store.setEntrySites(['hmp']);
  assert.equal(s.queue.request(date,['hmp'],{automatic:true,morningRecovery:true,morningAt:since}),false);
  await s.settle();
  assert.deepEqual(s.posts,[]);assert.deepEqual(s.opens,[]);assert.deepEqual(s.reads,[]);
  assert.deepEqual(s.controller.store.entries(date),[]);
 }
});

test('a server wait raised during login is reported without reopening the catalog',async t=>{
 let waiting=false;
 const s=scenario(t,{selected:['hmp'],privateList:true,onCredentialSubmit:()=>{waiting=true;}});
 s.credentials.siteAvailable=()=>!waiting;
 s.controller.quick();await s.settle();
 assert.deepEqual(s.posts,['hmp']);
 assert.deepEqual(s.catalogOpens,['hmp']);
 assert.equal(s.results.at(-1).reason,'site_wait');
});
test('an unresolved past Whodadoc login holds a new POST without misreporting consent off',async t=>{
 const s=scenario(t,{selected:['whodadoc'],privateList:true});
 previousAttempt(s.credentials,'whodadoc',yesterday,'login_required');s.reloadAttempts();
 s.controller.quick();await s.settle();
 assert.equal(s.credentials.vault.enabled('whodadoc'),true);
 assert.deepEqual(s.posts,[]);assert.equal(s.results.at(-1).reason,'credential_unconfirmed');
});

test('CKD follows its reviewed login form when it appears between catalog load and verification',async t=>{
 const s=scenario(t,{selected:['ckd'],privateList:true,quickLanding:{redirect:true}});
 s.controller.quick();await s.settle();
 assert.deepEqual(s.loginLoads,['catalog']);
 assert.deepEqual(s.posts,['ckd']);
 assert.deepEqual(s.catalogOpens,['ckd']);
 assert.equal(s.credentials.dailyFuses.summary().ckd.outcome,'authenticated');
});

test('a pre-login Whodadoc navigation refusal attempts only its original login route',async t=>{
 const s=scenario(t,{selected:['whodadoc'],privateList:true,quickLanding:{failure:{code:'policy_rejected'}}});
 s.controller.quick();await s.settle();
 assert.deepEqual(s.loginLoads,['catalog','login']);
 assert.deepEqual(s.posts,['whodadoc']);
 assert.deepEqual(s.catalogOpens,['whodadoc']);
});
test('an inconclusive Whodadoc return from the original login is not reopened',async t=>{
 const s=scenario(t,{selected:['whodadoc'],privateList:true,quickLanding:{failure:{code:'policy_rejected'},returnToCatalog:true}});
 assert.equal(s.controller.quick().ok,true);await s.settle();
 assert.deepEqual(s.loginLoads,['catalog','login']);assert.deepEqual(s.posts,[]);
});

test('Whodadoc wait, DNS and certificate errors never open an alternate login route',async t=>{
 for(const failure of [{code:'site_wait'},{code:'network_error',failure:'dns_error'},{code:'network_error',failure:'certificate_error'}]){
  const s=scenario(t,{selected:['whodadoc'],privateList:true,quickLanding:{failure}});
  s.controller.quick();await s.settle();
  assert.deepEqual(s.loginLoads,['catalog'],failure.code);assert.deepEqual(s.posts,[],failure.code);
 }
});

test('quick CKD recovery after a verified morning login requires a real login obstacle',async t=>{
 for(const expired of [false,true]){
  const s=scenario(t,{selected:['ckd'],privateList:true,expectedCkdOutcome:'authenticated'});
  const morning=kstInstant(date,'08:10');
  const fuses=s.credentials.dailyFuses;
  assert.ok(fuses.claimCkd(morning));
  assert.ok(fuses.finishCkd(morning,{status:'authenticated',submitted:true},morning+500));
  previousAttempt(s.credentials,'ckd',morning,'authenticated');
  if(!expired)s.loggedIn.add('ckd');
  s.controller.quick();await s.settle();
  assert.equal(s.results.at(-1).status,'ok');
  assert.equal(s.posts.length,Number(expired));
  assert.equal(s.reads.length,expired?2:1);
  assert.equal(fuses.summary().ckd.claimedAt,morning);
 }
});
