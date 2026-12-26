// Serialized into the isolated catalog world. This guard can only stop a read.
// It never promotes an unrecognised card to an event or follows a detail link.
export function readGuardedCatalog(profile,date,previous,read,notice,loginRoute,identity){
 const site=profile.id,km=site==='keymedi';
 const visible=e=>e.getClientRects().length>0&&!e.closest('[hidden],[aria-hidden="true"]')&&
  e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
 const shown=selector=>Array.from(document.querySelectorAll(selector)).filter(visible);
 const diagnostics={};
 const stop=(status,catalogIssue)=>({site,status,done:true,coverage:false,events:[],diagnostics:{...diagnostics,catalogIssue}});
 // A login form may be visible behind access checks. Do not invoke recovery.
 const password=shown('input[type="password"]').length>0;
 const text=document.body?.innerText??'';
 if(notice==='blocked'||shown('input[autocomplete="one-time-code"],iframe[src*="captcha" i]').length||
    (password||loginRoute||notice==='login')&&/보안\s*문자|추가\s*인증|인증\s*번호|접근\s*제한/.test(text)||
    /자동\s*입력\s*방지|로봇이 아닙니다|비정상적인 접근|접근이 차단|verify you are human|checking your browser|access denied|too many requests/i.test(text))return stop('blocked');
 if(notice==='login'||loginRoute)return stop('login');
 const path=location.pathname;
 if(km?!/^\/meditv\/live\/?$/.test(path):path!=='/seminar/main')return stop('review','unexpected_route');
 if(password)return stop('login');
 if(km){
  // This asset label is diagnostic only. A rebuild alone says nothing about
  // the rendered contract. Neither the script URL nor the query is retained.
  for(const script of document.scripts){
   if(!script.src||!URL.canParse(script.src))continue;
   const url=new URL(script.src);
   if(url.origin!==location.origin||!/^\/static\/js\/main\.[a-f0-9]+\.chunk\.js$/.test(url.pathname))continue;
   diagnostics.clientScriptChanged=url.pathname!=='/static/js/main.88984bae.chunk.js';
   break;
  }
  const cards=shown('[data-gtm-content-category="메디 TV_메디TV Live"]');
  diagnostics.rows=cards.length;
  for(const row of cards){
   if(row.getAttribute('data-gtm-event-name')!=='content_click')return stop('review','card_fields');
   const box=row.querySelector('[class~="_3daYPVTCXASH39HyfXlu1A=="]')||
    row.querySelector('[class~="_888lH48oYljRsQVujiiEqA=="] > li:first-child');
   // The old reader only understands a direct SVG. An empty slot is valid,
   // but an unfamiliar image must not silently certify a no-points day.
   if(box&&!box.querySelector(':scope > svg')&&box.querySelector('svg,img,picture,canvas,[role="img"]'))
    return stop('review','reward_layout');
  }
 }else{
  const ids=new Set(),others=[];
  for(const a of shown('a[href*="seminarDetail?"]')){
   const id=identity(site,a.getAttribute('href'),location.href);
   if(!id)continue;
   if(a.matches(profile.rowSelector))ids.add(id.id);
   else if(!a.closest('nav,aside,header,footer,.replay,.vod,[role="dialog"]')&&
     a.querySelector('.tit')&&a.querySelector('.time .start'))others.push(id.id);
  }
  // A duplicated hero link is not an additional lecture. A new, unparsed
  // live card invalidates both completeness and the application-page cache.
  if(others.some(id=>!ids.has(id)))return stop('review','unmatched_detail');
 }
 const result=read(profile,date,previous);
 if(result.done&&!result.coverage&&result.status==='review'&&km&&result.state?.errorSince)diagnostics.catalogIssue='card_fields';
 result.diagnostics={...(result.diagnostics??result.state?.diagnostics??{}),...diagnostics};
 return result;
}
