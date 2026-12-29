import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';

const today='2026-12-29',tomorrow='2026-12-30';
const children=node=>[node,...node.children.flatMap(child=>typeof child==='string'?[]:children(child))];

async function agenda(t){
 const fields=new Map(),noop=()=>{};
 const element=tag=>({tag,children:[],dataset:{},classList:{toggle:noop},textContent:'',
  append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},
  addEventListener(k,f){this['on'+k]=f;},setAttribute(k,v){this[k]=v;},getAttribute(k){return this[k];}});
 const field=id=>{if(!fields.has(id))fields.set(id,element('div'));return fields.get(id);};
 const state={date:today,today,sites:[{id:'docple',name:'닥플',catalog:true,selected:true},{id:'hmp',name:'한미',catalog:true,selected:false}],
  results:{docple:{status:'ok',coverage:true,events:[]}},collection:{date:today,running:false,reason:'finished',site:''},
  usage:{},terms:{accepted:true},dataAccess:{allowed:true},paused:true,resume:{choices:[],active:[],epoch:0},dailyTasks:[],options:{dailyKeys:[],memos:{}},
  automation:{entrySites:[],automaticEntrySites:[],features:{},daily:{},today:{daily:{}},queuedDaily:[],entries:[]}};
 let refresh;
 const api={state:()=>structuredClone(state),onChanged:f=>refresh=f,onAutomationSettings:noop,updateReady:async()=>{},
  collect:()=>({ok:true}),setDate:date=>{state.date=date;state.results={};return {ok:true};},
  selectSites:ids=>{for(const site of state.sites)site.selected=ids.includes(site.id);return {ok:true};}};
 globalThis.document={...element(),getElementById:field,createElement:element,createTextNode:String,querySelector:()=>null,querySelectorAll:()=>[]};
 globalThis.window={...element(),doctorGlean:api};
 t.after(()=>{delete globalThis.window;delete globalThis.document;});
 await import('../ui/app.js?case='+encodeURIComponent(t.name));
 await turn();
 const toggle=site=>{
  const box=children(field('sites')).find(node=>node['data-site']===site);
  box.checked=!box.checked;return box.onchange();
 };
 return {state,api,refresh,field,toggle,progress:()=>field('progress').textContent,message:()=>field('message').textContent};
}

test('changing sites or dates cannot transfer completion and storage errors to an unread list',async t=>{
 const {state,refresh,field,toggle,progress,message}=await agenda(t);
 await toggle('hmp');await toggle('docple');
 assert.match(progress(),/미조회 1곳/);assert.doesNotMatch(progress(),/조회 종료|조회 완료/);
 state.collection={date:today,site:'hmp',running:false,reason:'storage_error'};
 await refresh();assert.match(progress(),/저장하지 못/);
 await field('query-date').onchange({target:{value:tomorrow}});
 assert.match(progress(),/미조회 1곳/);assert.doesNotMatch(progress(),/저장하지 못/);
 assert.match(message(),/조회 날짜를 바꿨어요/);
});

test('a background registration refresh shows its date without replacing the selected day or unlocking controls',async t=>{
 const {state,refresh,field,progress}=await agenda(t);
 state.date=tomorrow;state.results={};
 state.pendingQueries=[{date:today,site:'docple'}];
 await refresh();
 assert.match(progress(),/미조회 1곳/);assert.match(progress(),/2026-12-29.*대기/);
 state.pendingQueries=[];state.collection={date:today,site:'docple',running:true,completed:0,total:1};
 await refresh();
 assert.match(progress(),/미조회 1곳/);assert.match(progress(),/2026-12-29.*0\/1.*닥플/);
 assert.match(children(field('sites')).find(n=>n.className==='site-status').textContent,/아직 조회하지/);
 assert.ok(children(field('lectures')).some(n=>n.textContent==='확인된 강의가 없어요.'));
 assert.equal(field('collect').disabled,true);assert.equal(field('cancel').hidden,false);
 state.collection.date=tomorrow;
 await refresh();assert.ok(children(field('lectures')).some(n=>n.textContent==='강의를 조회하고 있어요.'));
});

test('a failed single-site retry cannot announce a successful batch from another selected site',async t=>{
 const {state,api,field,progress,message}=await agenda(t);
 api.collectSite=id=>{state.results[id]={status:'review',reason:'network_error',events:[]};return {ok:true};};
 const retry=children(field('sites').children[1]).find(n=>n.textContent==='이 사이트만 조회');
 await retry.onclick();
 assert.match(progress(),/선택한 사이트.*조회 완료 1곳/);assert.doesNotMatch(progress(),/조회 종료/);
 assert.doesNotMatch(message(),/다시 확인해요|조회하고 있어요/);
});

test('midnight removes obsolete collection messages and late collection replies preserve stop warnings',async t=>{
 const {state,api,field,refresh,message,progress}=await agenda(t);
 await field('collect').onclick();
 state.date=state.today=tomorrow;state.results={};
 await refresh();assert.doesNotMatch(message(),/조회.*마쳤|조회하고/);
 assert.match(progress(),/미조회 1곳/);assert.doesNotMatch(progress(),/조회 종료/);
 api.setPaused=()=>({ok:false,reason:'pause_not_saved'});
 // Repeating a stop can produce the same warning twice.
 for(let i=0;i<2;i++){
  const delayed=Promise.withResolvers();
  api.collect=()=>delayed.promise;
  const old=field('collect').onclick();await field('stop').onclick();
  const warning=message();assert.match(warning,/다시 시작하면/);
  delayed.resolve({ok:true});await old;await refresh();
  assert.equal(message(),warning);
 }
});
