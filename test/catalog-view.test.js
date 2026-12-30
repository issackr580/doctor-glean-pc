import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {CatalogQueue} from '../src/catalog-queue.js';

const today='2026-12-29',tomorrow='2026-12-30';
const children=node=>[node,...node.children.flatMap(child=>typeof child==='string'?[]:children(child))];

async function agenda(t){
 const fields=new Map(),noop=()=>{},focused=[];
 const element=tag=>({tag,children:[],dataset:{},classList:{toggle:noop},textContent:'',
  get childElementCount(){return this.children.length;},
  contains(target){return children(this).includes(target);},
  querySelectorAll(selector){return children(this).filter(child=>selector.split(',').includes(child.tag));},
  checkVisibility(){return ![...fields.values()].some(root=>root.hidden&&root.contains(this));},
  focus(){document.activeElement=this;focused.push(this);},
  append(...items){this.children.push(...items);},replaceChildren(...items){
   if(this.contains(document.activeElement))document.activeElement=document.body;
   this.children=items;
  },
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
 globalThis.document={...element(),body:element('body'),getElementById:field,createElement:element,createTextNode:String,querySelector:()=>null,querySelectorAll:()=>[]};
 globalThis.window={...element(),doctorGlean:api};
 t.after(()=>{delete globalThis.window;delete globalThis.document;});
 await import('../ui/app.js?case='+encodeURIComponent(t.name));
 await turn();
 const toggle=site=>{
  const box=children(field('sites')).find(node=>node['data-site']===site);
  box.checked=!box.checked;return box.onchange();
 };
 return {state,api,refresh,field,toggle,focused,progress:()=>field('progress').textContent,message:()=>field('message').textContent};
}

test('quick scope follows the actual resumed tasks and only names logins for their sites',async t=>{
 const {state,field,refresh}=await agenda(t);
 const scope=()=>field('quick-scope').textContent;
 assert.match(scope(),/선택해 재개/);
 const catalog={key:'docple:catalog',site:'docple',name:'닥플'};
 const login={key:'docple:login',site:'docple',name:'닥플'};
 const capsule={key:'hmp:capsule',site:'hmp',name:'한미',label:'한미 캡슐'};
 const quiz={key:'doctorville:quiz',site:'doctorville',name:'닥터빌',label:'닥터빌 당일 퀴즈'};
 state.dailyTasks=[capsule,quiz];state.options.dailyKeys=[capsule.key,quiz.key];
 state.paused=false;state.resume.choices=[catalog,login,capsule,quiz];
 state.resume.active=[capsule.key,login.key];await refresh();
 assert.match(scope(),/수령 가능.*한미 캡슐/);
 assert.doesNotMatch(scope(),/강의 조회|로그인|퀴즈/);
 assert.equal(field('quick').title,scope());
 state.resume.active=[catalog.key,login.key,quiz.key];await refresh();
 assert.match(scope(),/강의 조회.*닥플.*닥터빌 퀴즈 확인.*직접 제출.*자동 로그인 가능.*닥플/);
 assert.doesNotMatch(scope(),/수령|한미/);
 state.resume.choices=[login];await refresh();
 assert.match(scope(),/작업이 없어요/);
 state.siteWaitUntrusted=true;await refresh();
 assert.match(field('run-state').textContent,/보류/);
 assert.match(field('automation-state').textContent,/PC 시계.*보류/);
 assert.match(scope(),/PC 시계.*보류/);
 state.dataAccess.allowed=false;await refresh();
 assert.match(field('automation-state').textContent,/데이터 사용/);
 state.automation.storageUnavailable=true;await refresh();
 assert.match(field('automation-state').textContent,/저장하지 못/);
});

test('a late login reply cannot remove the persistent stop warning or enable resume',async t=>{
 const {state,field,api,refresh}=await agenda(t);
 const warning=field('pause-warning'),pending=Promise.withResolvers();
 state.sites[0].open=true;state.paused=false;
 api.finishLogin=()=>pending.promise;
 api.setPaused=()=>{state.paused=true;state.resume.pauseSaveError='pause_not_saved';return {ok:false,reason:'pause_not_saved'};};
 await refresh();
 assert.equal(warning.hidden,true);
 const finish=children(field('sites')).find(row=>row.textContent==='로그인 마침 · 조회');
 const work=finish.onclick();
 await field('stop').onclick();
 pending.resolve({ok:false,reason:'login_context_changed'});await work;
 assert.equal(warning.hidden,false);
 assert.match(warning.textContent,/다시 시작하면.*자동 실행.*전체 중지/);
 assert.match(field('run-state').textContent,/저장 오류/);
 assert.equal(field('resume').disabled,true);
 state.resume.pauseSaveError='state_unavailable';await refresh();
 assert.match(warning.textContent,/재개 선택을 해제/);
 assert.doesNotMatch(warning.textContent,/다시 시작하면/);
 assert.equal(field('resume').disabled,true);
 state.resume.pauseSaveError='';await refresh();
 assert.equal(warning.hidden,true);assert.equal(warning.textContent,'');
 assert.equal(field('resume').disabled,false);
});

test('batch preflight needs an upcoming selected reservation but individual inspection stays available',async t=>{
 const {state,api,refresh,field}=await agenda(t);
 const batch=()=>children(field('entry-results')).find(row=>row.textContent.startsWith('예정 예약 일괄 사전 검사'));
 const single=()=>children(field('entry-results')).find(row=>row.textContent==='사전 검사 · 클릭 없음');
 api.preflightUpcoming=api.preflightEntry=()=>({ok:true});
 const job={status:'reserved',key:'one',site:'hmp',title:'예정 강의',start:Date.now()+60000,time:'12:00',entryAttempted:false};
 state.automation.entries=[job];await refresh();
 assert.equal(batch().disabled,true);assert.equal(single().disabled,false);
 state.automation.automaticEntrySites=['hmp'];await refresh();
 assert.equal(batch().disabled,false);
 job.start=Date.now()-1;await refresh();
 assert.equal(batch().disabled,true);assert.equal(single().disabled,false);
 job.start=Date.now()+60000;job.entryAttempted=true;await refresh();
 assert.equal(batch().disabled,true);assert.equal(single(),undefined);
});

test('an interrupted check shows the previous receipt separately and does not offer another entry attempt',async t=>{
 const {state,api,refresh,field}=await agenda(t);
 api.preflightEntry=()=>({ok:true});
 const job={status:'running',key:'one',site:'hmp',title:'확인 도중 중지',time:'12:00',entryAttempted:false,actions:{scope:'one',manual:true},
  receipt:{status:'login',attempted:false,checkedAt:100},executionFinishedAt:100,lastStartedAt:200,executionVersion:'0.1.0-preview.66'};
 const text=()=>children(field('entry-results')).map(el=>el.textContent).join(' ');
 state.automation.entries=[job];await refresh();
 assert.match(text(),/확인 필요 0건.*확인 중/);
 job.interrupted=true;await refresh();
 assert.match(text(),/확인 필요 1건.*확인 중단.*사이트에서 직접 확인/);
 assert.match(text(),/이전 실행.*로그인 필요/);
 assert.doesNotMatch(text(),/확인 중 |다시 예약|실제 시작|preview\.66/);
 assert.deepEqual(field('entry-results').querySelectorAll('button').filter(b=>!b.disabled).map(b=>b.textContent),['예약 취소','직접 입장했어요']);
});

test('cancelling a later timetable slot keeps the earlier click and playback evidence on the card',async t=>{
 const {state,refresh,field}=await agenda(t);
 const click={slot:0,status:'clicked',attempted:true,navigationObserved:true,playback:'playing_observed'};
 const job={status:'reserved',key:'pair',site:'keymedi',title:'두 회차',time:'14:20',slot:1,scheduleSlot:1,schedulePairSchema:1,
  schedulePlan:[{slot:0,time:'14:00'},{slot:1,time:'14:20'}],receipt:click,attempts:[click]};
 state.automation.entries=[job];state.resume.active=[];await refresh();
 const evidence=()=>children(field('entry-results')).filter(el=>el.textContent.includes('PC 클릭 확인')).map(el=>el.textContent);
 const before=evidence();assert.equal(before.length,1);assert.match(before[0],/14:00 회차.*화면 이동 확인.*영상 진행 관찰/);
 job.status='cancelled';job.receipt={status:'cancelled'};await refresh();
 assert.deepEqual(evidence(),before);
 assert.ok(children(field('entry-results')).some(el=>el.textContent==='취소됨'));
});

test('keyboard focus on automation follows the same option, not its old position',async t=>{
 const {state,refresh,field}=await agenda(t);
 state.dailyTasks=[{key:'hmp:capsule',label:'캡슐'},{key:'docple:attendance',label:'출석'}];
 await refresh();
 const inputs=id=>field(id).querySelectorAll('input');
 inputs('standard-features')[2].focus();
 await refresh();
 assert.equal(document.activeElement,inputs('standard-features')[2]);
 inputs('entry-sites')[1].focus();
 state.sites.reverse();await refresh();
 assert.equal(document.activeElement,inputs('entry-sites')[0]);
 inputs('daily-selection')[1].focus();
 state.dailyTasks.reverse();await refresh();
 assert.equal(document.activeElement,inputs('daily-selection')[0]);
 state.dailyTasks.shift();await refresh();
 assert.equal(document.activeElement,document.body);
});

test('only the same visible reservation or survey action keeps keyboard focus',async t=>{
 const {state,api,refresh,field}=await agenda(t);
 api.preflightUpcoming=api.preflightEntry=()=>({ok:true});
 state.automation.automaticEntrySites=['hmp'];
 state.automation.entries=['a','b'].map(key=>({key,site:'hmp',date:today,status:'reserved',start:Date.now()+100000,title:'같은 제목',time:'12:00',slot:0,
  entryAttempted:false,actions:{scope:key,manual:true}}));
 state.automation.surveys=[{status:'pending',key:'a'},{status:'pending',key:'b'}];
 const actions=label=>field('entry-results').querySelectorAll('button').filter(row=>row.textContent.startsWith(label));
 const surveys=()=>field('survey-results').querySelectorAll('button');
 await refresh();
 actions('예약 취소')[1].focus();
 state.automation.entries.reverse();await refresh();
 assert.equal(document.activeElement,actions('예약 취소')[0]);
 state.automation.entries[0].time='13:00';state.automation.entries[0].actions.scope='new occurrence';await refresh();
 assert.equal(document.activeElement,document.body);
 actions('예정 예약 일괄')[0].focus();await refresh();
 assert.equal(document.activeElement,actions('예정 예약 일괄')[0]);
 actions('사전 검사')[1].focus();state.collection.running=true;await refresh();
 assert.equal(document.activeElement,document.body);
 surveys()[3].focus();state.automation.surveys.reverse();await refresh();
 assert.equal(document.activeElement,surveys()[1]);
 state.automation.surveys[0].status='skipped';await refresh();
 assert.equal(document.activeElement,document.body);
});

async function resumeForm(t){
 const view=await agenda(t),{state,api,field,refresh}=view;
 const capsule={key:'hmp:capsule',site:'hmp',name:'한미',label:'캡슐',warning:false};
 const daily={key:'docple:attendance',site:'docple',name:'닥플',label:'출석',warning:false};
 const limited={key:'doctorville:attendance',site:'doctorville',name:'닥터빌',label:'출석',warning:true};
 const dialog=field('resume-dialog'),apply=field('resume-apply'),cancel=field('resume-cancel'),calls=[];
 Object.assign(dialog,{showModal(){this.open=true;},close(){this.open=false;}});
 const input=row=>field('resume-choices').querySelectorAll('input').find(n=>n.value===row.key);
 const check=row=>{const box=input(row);box.checked=true;box.onchange();};
 api.setPaused=(...args)=>{calls.push(args);return {ok:false,reason:'cancelled'};};
 state.resume.choices=[capsule,daily];
 await refresh();field('resume').onclick();
 return {...view,dialog,apply,cancel,calls,input,check,capsule,daily,limited,feedback:field('resume-feedback')};
}

test('resume refresh preserves unchanged controls and only keeps choices still available',async t=>{
 const {state,refresh,apply,calls,input,check,capsule,daily,limited,feedback}=await resumeForm(t);
 check(capsule);check(daily);const original=input(daily);original.focus();
 state.resume.choices.reverse();await refresh();
 assert.equal(input(daily),original);assert.equal(document.activeElement,original);
 state.resume.choices=[daily,limited];await refresh();
 assert.equal(input(capsule),undefined);assert.equal(input(daily).checked,true);
 assert.equal(input(limited).checked,false);assert.match(feedback.textContent,/1개 선택/);
 check(limited);assert.match(feedback.textContent,/이용 위험/);
 state.resume.choices=[daily,capsule];await refresh();
 assert.equal(input(capsule).checked,false);assert.doesNotMatch(feedback.textContent,/이용 위험/);
 state.resume.choices=[{...daily,warning:true},capsule];await refresh();
 assert.equal(input(daily).checked,true);assert.match(feedback.textContent,/이용 위험/);
 await apply.onclick();
 assert.deepEqual(calls,[[false,[daily.key],0]]);
});

test('resume checks the latest settings before sending and a failed read permits a safe retry',async t=>{
 const {api,state,refresh,apply,dialog,check,input,capsule,daily,limited,calls,feedback}=await resumeForm(t);
 check(capsule);check(daily);
 state.resume.choices=[daily,limited];
 await apply.onclick();
 assert.equal(calls.length,0);assert.equal(dialog.open,true);
 assert.equal(input(capsule),undefined);assert.equal(input(daily).checked,true);assert.equal(input(limited).checked,false);
 const read=api.state;
 api.state=async()=>{throw Error('unavailable');};await apply.onclick();
 assert.equal(calls.length,0);assert.equal(apply.disabled,false);assert.match(feedback.textContent,/확인하지 못/);
 api.state=read;await apply.onclick();
 assert.deepEqual(calls,[[false,[daily.key],0]]);
 const stale=read(),pending=Promise.withResolvers();
 api.state=()=>pending.promise;const checking=apply.onclick();
 api.state=read;state.resume.epoch++;await refresh();
 assert.equal(dialog.open,false);
 pending.resolve(stale);await checking;
 assert.equal(calls.length,1);assert.equal(dialog.open,false);
});

test('an old resume check cannot submit after reopening and an in-flight decision cannot be edited or sent twice',async t=>{
 const {api,state,apply,dialog,field,check,input,capsule,daily,cancel,feedback,calls}=await resumeForm(t);
 const read=api.state,pending=Promise.withResolvers(),decision=Promise.withResolvers();
 api.state=()=>pending.promise;
 check(capsule);const old=apply.onclick();cancel.onclick();field('resume').onclick();check(daily);
 pending.resolve(structuredClone(state));await old;
 assert.deepEqual(calls,[]);assert.equal(input(daily).checked,true);
 api.state=read;
 api.setPaused=(...args)=>{calls.push(args);return decision.promise;};
 const submitted=apply.onclick();await turn();
 assert.equal(cancel.disabled,true);assert.equal(apply.disabled,true);
 assert.equal(input(capsule).disabled,true);assert.equal(input(daily).disabled,true);
 let prevented=false;dialog.oncancel({preventDefault(){prevented=true;}});
 assert.ok(prevented&&dialog.open);
 await apply.onclick();
 assert.deepEqual(calls,[[false,[daily.key],0]]);
 decision.resolve({ok:false,reason:'cancelled'});await submitted;
 assert.equal(cancel.disabled,false);assert.equal(apply.disabled,false);
 assert.equal(input(daily).disabled,false);assert.equal(input(daily).checked,true);
 assert.match(feedback.textContent,/1개 선택/);
});

test('usage shows the reset notice and Korean end time, and retries failed settings with recording off',async t=>{
 const {state,api,refresh,field}=await agenda(t);
 const toggle=field('usage-toggle'),remove=field('usage-delete'),status=field('usage-status'),actions=[];
 const until=Date.parse('2026-12-29T15:30:00Z');
 state.usage={enabled:false,storageError:'',apiRequests:3,apiBodyBytes:42,browserEncodedBytes:65,domReads:2,catalogComplete:1,catalogResults:2};
 let fail=true;
 api.usage=action=>{
  actions.push(action);
  Object.assign(state.usage,{storageError:fail?action:'',enabled:!fail&&action==='start',until});
  return {ok:!fail};
 };
 await refresh();
 assert.match(status.textContent,/7일.*이전.*초기화/);
 assert.match(status.textContent,/API 요청 3회/);
 await toggle.onclick();
 assert.match(status.textContent,/시작.*저장하지 못/);
 assert.match(status.textContent,/집계를 중지/);
 assert.match(toggle.textContent,/중지.*다시 저장/);
 assert.equal(toggle.disabled,false);
 fail=false;await toggle.onclick();await toggle.onclick();
 assert.match(status.textContent,/기록 중.*12\.\s*30\..*0:30.*KST/);
 fail=true;await toggle.onclick();
 assert.match(status.textContent,/중지.*저장하지 못/);
 assert.match(status.textContent,/다시 시작.*기록.*권한/);
 assert.match(status.textContent,/저장 공간.*쓰기 권한/);
 assert.match(toggle.textContent,/중지.*다시 저장/);
 fail=false;await remove.onclick();
 assert.deepEqual(actions,['start','stop','start','stop','delete']);
});

test('unreadable usage and a failed deletion only allow explicit deletion until it succeeds',async t=>{
 const {state,api,refresh,field}=await agenda(t);
 const toggle=field('usage-toggle'),remove=field('usage-delete'),status=field('usage-status'),actions=[];
 state.usage={enabled:false,storageError:'read',apiRequests:0,apiBodyBytes:0,browserEncodedBytes:0,domReads:0,catalogComplete:0,catalogResults:0};
 api.usage=action=>{
  actions.push(action);
  state.usage.storageError=actions.length===1?'delete':'';
  return {ok:!state.usage.storageError};
 };
 await refresh();
 assert.match(status.textContent,/읽지 못/);
 assert.doesNotMatch(status.textContent,/API 요청|기록 꺼짐/);
 assert.equal(toggle.disabled,true);await toggle.onclick?.();
 await remove.onclick();
 assert.match(status.textContent,/삭제하지 못/);
 assert.match(remove.textContent,/다시/);
 assert.equal(toggle.disabled,true);await toggle.onclick?.();
 await remove.onclick();
 assert.deepEqual(actions,['delete','delete']);
 assert.equal(toggle.disabled,false);
 assert.match(toggle.textContent,/7일/);
 assert.doesNotMatch(status.textContent,/삭제하지 못/);
});

test('refresh restores only the same site control after checkbox changes, row moves and new login actions',async t=>{
 const {state,refresh,field,toggle,focused}=await agenda(t);
 const control=text=>children(field('sites').children[state.sites.findIndex(s=>s.id==='hmp')])
  .find(n=>text?n.textContent===text:n['data-site']==='hmp');
 control().focus();await toggle('hmp');
 assert.equal(document.activeElement,control());
 assert.equal(control().checked,true);
 const account='계정 저장·복구';
 control(account).focus();
 state.sites[1].open=true;state.sites.reverse();await refresh();
 assert.equal(document.activeElement,control(account));
 assert.equal(focused.length,4);
 control('로그인 마침 · 조회').focus();
 state.sites[0].open=false;await refresh();
 assert.equal(document.activeElement,document.body);
 control('이 사이트만 조회').focus();
 state.collection.running=true;await refresh();
 assert.equal(document.activeElement,document.body);
});

test('registration and application focus follows the exact offer and never follows a different date or action',async t=>{
 const {state,api,refresh,field,focused}=await agenda(t);
 const lecture=(id,time)=>({site:'hmp',registrationStatus:'not_registered',id,time,title:id,date:today});
 state.sites[1].selected=true;
 state.sites.push({id:'doctorville',name:'닥터빌',selected:true,catalog:true});
 state.results.hmp={status:'ok',events:[lecture('a','15:00')]};
 state.registration={lectures:{},lectureKeys:{a:'key-a',b:'key-b'}};
 let requests=0;api.requestRegistration=api.openDoctorvilleApplication=()=>{requests++;};
 state.doctorvilleApplications=[{id:'offer',date:today,time:'12:00',title:'강의'}];
 field('doctorville-applications').open=true;
 await refresh();
 const apply=()=>field('lectures').querySelectorAll('button').at(-1);
 const offer=()=>field('doctorville-application-list').querySelectorAll('button').at(-1);
 apply().focus();state.results.hmp.events.push(lecture('b','11:00'));await refresh();
 assert.equal(document.activeElement,apply());
 state.registration.lectures.a={};await refresh();
 assert.equal(document.activeElement,document.body);
 apply().focus();state.date=tomorrow;await refresh();
 assert.equal(document.activeElement,document.body);
 offer().focus();state.doctorvilleApplications.unshift({id:'other',date:today,time:'10:00',title:'강의'});await refresh();
 assert.equal(document.activeElement,offer());
 state.doctorvilleApplications.push({...state.doctorvilleApplications[1]});await refresh();
 assert.equal(document.activeElement,document.body);
 assert.equal(focused.length,5);assert.equal(requests,0);
});

test('a pending refresh leaves focus on the toolbar, date picker or modal and skips hidden lists',async t=>{
 const {api,state,refresh,field,focused}=await agenda(t);
 const box=()=>children(field('sites')).find(n=>n.tag==='input');
 for(const target of ['copy','query-date','credential-dialog']){
  const delayed=Promise.withResolvers();api.state=()=>delayed.promise;
  box().focus();const running=refresh();
  field(target).focus();delayed.resolve(structuredClone(state));await running;
  assert.equal(document.activeElement,field(target));
 }
 box().focus();field('sites').hidden=true;await refresh();
 assert.equal(document.activeElement,document.body);
 assert.equal(focused.length,7);
});

test('partial and out-of-range keyboard dates survive refresh without cancelling an existing query',async t=>{
 const {api,field,refresh,state,message}=await agenda(t);
 const picker=field('query-date'),warning=field('query-date-feedback'),writes=[];
 api.setDate=date=>{writes.push(date);state.date=date;return {ok:true};};
 state.maxDate='2027-01-05';await refresh();
 for(const value of ['', '2026-01-29','2027-01-06']){
  picker.focus();picker.value=value;await picker.onchange({target:picker});await refresh();
  assert.deepEqual(writes,[]);assert.equal(state.date,today);assert.equal(picker.value,value);
  assert.equal(field('copy').disabled,true);assert.equal(field('collect').disabled,true);
  assert.equal(field('today').disabled,false);
  assert.equal(warning.hidden,false);assert.match(warning.textContent,/2026-12-29.*2027-01-05/);
  assert.equal(message(),'');
 }
 picker.value=tomorrow;await picker.onchange({target:picker});
 assert.deepEqual(writes,[tomorrow]);assert.equal(warning.hidden,true);
 assert.equal(field('collect').disabled,false);assert.equal(field('copy').disabled,false);
 picker.value='';await picker.onchange({target:picker});
 state.collection.running=true;await refresh();picker.onkeydown({key:'Escape',preventDefault(){}});
 assert.equal(picker.value,tomorrow);assert.equal(warning.hidden,true);assert.equal(field('collect').disabled,true);
 await picker.onchange({target:picker});assert.deepEqual(writes,[tomorrow]);
});
test('a new Korean date replaces an invalid edit when its original agenda expires',async t=>{
 const {field,state,refresh}=await agenda(t);
 const picker=field('query-date');picker.focus();picker.value='';await picker.onchange({target:picker});
 await field('today').onclick();
 assert.equal(picker.value,today);assert.equal(field('today').disabled,true);
 picker.value='';await picker.onchange({target:picker});
 state.today=state.date=tomorrow;await refresh();
 assert.equal(field('query-date-feedback').hidden,true);assert.equal(picker.value,tomorrow);
 assert.equal(field('copy').disabled,false);
});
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

test('one stop clears queued queries across dates before a busy worker becomes available',async t=>{
 const {state,api,field,refresh,progress,message}=await agenda(t);
 const cancel=field('cancel'),starts=[],stops=[];
 let busy=true;
 const queue=new CatalogQueue({busy:()=>busy,validDate:()=>true,start:(...args)=>starts.push(args),
  onChange:()=>{state.pendingQueries=queue.snapshot();}});
 t.after(()=>queue.close());
 api.collect=()=>({ok:queue.request(state.date,['docple'])});
 api.cancelCollection=(...args)=>{stops.push(args);queue.clear();return {ok:true};};
 assert.equal(cancel.hidden,true);
 await field('collect').onclick();
 assert.match(progress(),/강의 조회 대기 1곳/);
 assert.equal(cancel.hidden,false);
 assert.equal(field('collect').disabled,false);
 cancel.focus();
 queue.request(tomorrow,['hmp']);await refresh();
 assert.equal(document.activeElement,cancel);
 assert.match(progress(),/2026-12-30.*대기/);
 assert.match(cancel.textContent,/조회 모두 중지/);
 assert.match(cancel.title,/모든 날짜.*사이트.*진행.*대기/);
 assert.equal(cancel.getAttribute('aria-description'),cancel.title);
 assert.deepEqual(stops,[]);
 await cancel.onclick();
 busy=false;queue.pump();await turn();
 assert.deepEqual(stops,[[]]);assert.deepEqual(starts,[]);
 assert.equal(cancel.hidden,true);
 assert.doesNotMatch(progress(),/대기/);
 assert.match(message(),/조회.*모두 중지/);
});

test('a background registration refresh shows its date without replacing the selected day or unlocking controls',async t=>{
 const {state,refresh,field,progress}=await agenda(t);
 state.date=tomorrow;state.results={};
 state.pendingQueries=[{date:today,site:'docple'}];
 await refresh();
 assert.match(progress(),/미조회 1곳/);assert.match(progress(),/2026-12-29.*대기/);
 assert.equal(field('cancel').hidden,false);
 field('cancel').focus();
 state.pendingQueries=[];state.collection={date:today,site:'docple',running:true,completed:0,total:1};
 await refresh();
 assert.equal(document.activeElement,field('cancel'));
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
