import {randomUUID} from 'node:crypto';
import {resourceCount} from './resource-use.js';
import {readFileSync} from 'node:fs';
import {allowedNavigation,siteById} from './security.js';
import {loginNoticeStatus} from './entry-dialog.js';
import {pageRole} from './page-role.js';
import {readGuardedCatalog} from './catalog-structure.js';
import {readLectureIdentity} from '../vendor/identity/lecture-identity.js';
import {ID_SITES,officialIdentity} from './entry-identity.js';
import {doctorvilleCatalogSource} from './doctorville-applications.js';
import {matchCkdDay} from './catalog-api.js';

const ASSETS=new Map();
function asset(name,site){const family=site==='dtalks'&&name==='reader-additional.js'?'direction169':site==='bluepharm'?'direction161':ID_SITES.includes(site)?'identity':'engine',key=(site==='doctorville'?'doctorville/':'')+family+'/'+name;if(!ASSETS.has(key)){const source=readFileSync(new URL('../vendor/'+family+'/'+name,import.meta.url),'utf8');ASSETS.set(key,site==='doctorville'&&name==='reader-catalog.js'?doctorvilleCatalogSource(source):source);}return ASSETS.get(key);}
const readerName=profile=>profile.id==='dtalks'?'reader-additional.js':profile.id==='ckd'?'reader-ckd.js':profile.id==='keymedi'?'reader-keymedi.js':['additional-catalog-v1','docple-live-v1'].includes(profile.crawler)?'reader-additional.js':'reader-catalog.js';
const fail=code=>Object.assign(Error(code),{code});
export function safeCatalogNavigation(profile,action,state){
 if(action?.kind!=='navigate'||!allowedNavigation(profile.id,action.url))return false;
 try{
  const url=new URL(action.url),entry=new URL(profile.url);
  if(profile.alternateCatalogUrl&&url.href===profile.alternateCatalogUrl)return true;
  const list=profile.crawler==='additional-catalog-v1'&&action.catalog===true&&state?.catalogUrl?new URL(state.catalogUrl):entry;
  if(!allowedNavigation(profile.id,list.href)||url.pathname!==list.pathname||/login|logout|regist|apply|enrol|detail|submit|payment/i.test(url.pathname)||/token|auth|session|password|email|ticket/i.test(url.search))return false;
  return profile.crawler!=='additional-catalog-v1'||url.searchParams.get('pn')===list.searchParams.get('pn');
 }catch{return false;}
}

// A stale list can remain visible underneath a session-expiry dialog.
function catalogNotice(nativeStatus,classify){
 const visible=e=>e.getClientRects().length>0&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
 let status=nativeStatus;
 for(const dialog of document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"],[aria-modal="true"],.swal2-popup,.ui-dialog,.modal.show')){
  if(!visible(dialog))continue;
  const result=classify(dialog.innerText);
  if(result==='blocked')return 'blocked';
  if(result==='login')status||='login';
 }
 if(status==='login'&&([...document.querySelectorAll('iframe[src*="captcha" i],input[autocomplete="one-time-code"]')].some(visible)||/보안문자|추가 인증|접근 제한|access denied|too many requests/i.test(document.body?.innerText??'')))return 'blocked';
 return status;
}

// A card straddling two visible days can be unassigned for both dates.
// Its DOM parent alone cannot authorize replacing either cached day.
function dtalksCalendarCoverage(result){
 const d=result?.diagnostics;
 if(!result?.done||!d?.calendarChecked)return result;
 const cells=[...document.querySelectorAll('.calendar_box.active .calendar_grid > .day')];
 const bounds=cells.map(el=>el.getBoundingClientRect());
 const crosses=cells.some(cell=>[...cell.querySelectorAll('.day_box')].some(card=>{
  if(!card.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const r=card.getBoundingClientRect();
  return bounds.filter(b=>b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom).length>1;
 }));
 if(crosses){
  result.coverage=false;
  d.calendarChecked=false;d.calendarStatus='unconfirmed';d.calendarEmpty=false;
 }
 return result;
}

function ckdCalendarCoverage(result,date,matchDay){
 if(!result.done||typeof result.diagnostics?.calendarAgreement!=='boolean')return result;
 const job=window.__webinarCkdRead;
 const match=job?.key===date+'|'+result.state?.started&&job.done&&job.monthDate===date.slice(0,7)+'-01'?
  matchDay(job.month,job.day,date):{agrees:false,ids:[]};
 if(match.agrees)return result;
 const agreed=new Set(match.ids);
 result.events=result.events.filter(event=>agreed.has(event.id));
 result.state.events=result.events;
 result.coverage=false;result.diagnostics.calendarAgreement=false;result.diagnostics.events=result.events.length;
 delete result.diagnostics.samples;
 result.message='월 편성표와 선택일의 강의 또는 Bell 대상이 일치하지 않아요 · 전체 수집 미확인';
 return result;
}

/** An engine adapter shared by Electron and the real Chromium test boundary. */
export class CatalogPage{
 constructor(profile,transport,signal){this.profile=profile;this.transport=transport;this.signal=signal;this.closed=false;this.reads=0;this.documentChanges=0;this.started=performance.now();}
 #current(){if(this.closed||this.signal.aborted)throw fail('cancelled');return this.transport.snapshot();}
 checkpoint(){
  const s=this.#current();
  if(s.notice||s.loading||s.crashed||s.failure||!allowedNavigation(this.profile.id,s.url)||!siteById(this.profile.id).hosts.includes(new URL(s.url).hostname)||['login','provider'].includes(pageRole(s.url)))return null;
  return {version:s.version,url:s.url};
 }
 async canContinue(mark){
  const s=this.checkpoint();if(!s||!mark||s.version!==mark.version||s.url!==mark.url)return false;
  return await this.#evaluate("document.readyState==='complete'&&!document.querySelector('input[type=password]')")===true;
 }
 async whodadocSessionAuthenticated(){
  if(this.profile.id!=='whodadoc'||this.closed||this.signal.aborted)return false;
  const entry=siteById('whodadoc').url;
  const current=s=>s.url===entry&&!s.loading&&!s.crashed&&!s.failure&&!s.notice&&!s.loginPopup;
  const before=this.#current();
  if(!current(before))return false;
  const key='credentials/credential-login.js';
  if(!ASSETS.has(key))ASSETS.set(key,readFileSync(new URL('../vendor/'+key,import.meta.url),'utf8'));
  const input={mode:'verify',site:'whodadoc',diagnostics:true,nonce:randomUUID(),expectedUrl:entry,pageTag:'1:'+Math.max(1,before.version)};
  try{
   const result=await this.#evaluate(`(${ASSETS.get(key)})(${JSON.stringify(input)})`);
   const after=this.#current(),evidence=result?.evidence;
   return after.version===before.version&&current(after)&&result?.status==='authenticated'&&evidence?.observed===true&&
    evidence.authEvidenceSource==='visible_logout'&&evidence.logoutActionReason==='same_origin'&&evidence.logoutSameOrigin===true&&
    evidence.loginShown===false&&evidence.passwordShown===false&&!evidence.barrierReason;
  }catch{return false;}
 }
 async open(){
  this.#current();
  try{await this.transport.load(this.profile.url,this.signal);}
  catch(error){
   this.#current();const site=siteById(this.profile.id);
   // The fixed Whodadoc/Dtalks PC catalog can fail while its original login GET
   // remains available. Let the host read that form and recover once; never
   // turn an arbitrary failed navigation or a TLS failure into a login retry.
   if(!['whodadoc','dtalks'].includes(this.profile.id)||site?.url!==this.profile.url||!site.loginUrl||error.code!=='network_error'||error.failure!=='load_failed')throw error;
   await this.transport.load(site.loginUrl,this.signal);
  }
  this.#current();
 }
 async #evaluate(source){
  const before=this.#current();
  if(!allowedNavigation(this.profile.id,before.url))throw fail('navigation_changed');
  let value;
  try{value=await this.transport.evaluate(`(()=>{if(location.href!==${JSON.stringify(before.url)})return null;return (${source});})()`,this.signal);}catch(error){const after=this.#current();if(after.version!==before.version||after.url!==before.url)throw fail('navigation_changed');throw error;}
  const after=this.#current();
  if(after.version!==before.version||after.url!==before.url)throw fail('navigation_changed');
  return value;
 }
 async read(date,previous){
  this.reads++;
  const before=this.#current(),site=siteById(this.profile.id);
  if(before.loading)return {status:'loading',done:false,events:[]};
  if(!allowedNavigation(this.profile.id,before.url))throw fail('navigation_changed');
  if(before.notice==='blocked')return {site:site.id,status:'blocked',done:true,events:[],coverage:false};
  const guarded=site.id==='doctorville'||site.id==='keymedi',url=new URL(before.url);
  const loginRoute=guarded?pageRole(url.href)==='login':/\/login(?:\/|\.|$)|\/auth\/login|\/sign.?in/i.test(url.pathname);
  if(!site.hosts.includes(url.hostname)||(!guarded&&loginRoute))return {site:site.id,status:'login',done:true,events:[],coverage:false};
  const args=[this.profile,date,previous].map(value=>JSON.stringify(value)??'undefined').join(',');
  const invoke=guarded?`(${readGuardedCatalog})(${args},read,notice,${loginRoute},${site.id==='doctorville'?readLectureIdentity:'null'})`:`read(${args})`;
  const supplement=site.id==='dtalks'?`(${dtalksCalendarCoverage})(result)`:site.id==='ckd'?`(${ckdCalendarCoverage})(result,${JSON.stringify(date)},${matchCkdDay})`:'result';
  const source=`(()=>{if(document.readyState!=='complete')return JSON.stringify({status:'loading',done:false,events:[]});const notice=(${catalogNotice})(${JSON.stringify(before.notice??'')},${loginNoticeStatus});if(notice&&!${guarded})return JSON.stringify({site:${JSON.stringify(site.id)},status:notice,done:true,events:[],coverage:false});const read=${asset(readerName(this.profile),this.profile.id)};const result=${invoke};return JSON.stringify(${supplement});})()`;
  let encoded;
  try{resourceCount('domReads');encoded=await this.#evaluate(source);}catch(error){
   const after=this.#current();
   if(error.code==='navigation_changed'&&this.documentChanges++<12&&allowedNavigation(this.profile.id,after.url)&&this.transport.snapshot().loading!==undefined)return {status:'loading',done:false,events:[]};
   throw error;
  }
  if(typeof encoded!=='string'||encoded.length>2_000_000)throw fail('invalid_response');
  let result;try{result=JSON.parse(encoded);}catch{throw fail('invalid_response');}
  if(before.loginPopup&&!result.diagnostics?.catalogIssue&&!result.coverage&&!result.events?.length&&!['blocked','login'].includes(result.status)){
   const challenge=await this.#evaluate("!!document.querySelector('iframe[src*=captcha i], input[autocomplete=one-time-code]') || /보안문자|추가 인증|접근 제한|access denied|too many requests/i.test(document.body.innerText)");
   if(challenge===true)return {site:site.id,status:'blocked',done:true,events:[],coverage:false};
   if(challenge===false)return {site:site.id,status:'login',done:true,events:[],coverage:false};
  }
  if(Array.isArray(result.events))result.events=result.events.map(event=>{const id=event?.site===this.profile.id&&officialIdentity(event);return id?{...event,lectureIdentity:id}:event;});
  result.diagnostics={...(result.diagnostics??result.state?.diagnostics??{}),reads:this.reads,elapsedMs:Math.max(0,Math.round(performance.now()-this.started)),pageRole:pageRole(this.#current().url)};
  return result;
 }
 async act(action,state){
  this.#current();
  if(action?.kind==='navigate'){
   if(!safeCatalogNavigation(this.profile,action,state))return false;
   await this.transport.load(action.url,this.signal);this.#current();return true;
  }
  if(!action||!['click','scroll','date','select'].includes(action.kind)||JSON.stringify(action).length>16_000)return false;
  const name=['additional-catalog-v1','docple-live-v1'].includes(this.profile.crawler)?'additional-action.js':'catalog-action.js',before=this.#current();
  try{return await this.#evaluate(`(${asset(name,this.profile.id)})(${JSON.stringify(action)})`)===true;}
  catch(error){
   const after=this.#current();
   // A reviewed list button may navigate before its JS return reaches us.
   // Continue by reading that list; never click the button a second time.
   if((after.version!==before.version||after.url!==before.url)&&safeCatalogNavigation(this.profile,{kind:'navigate',url:after.url,catalog:true},state))return true;
   throw error;
  }
 }
 close(){if(this.closed)return;this.closed=true;this.transport.close();}
}
