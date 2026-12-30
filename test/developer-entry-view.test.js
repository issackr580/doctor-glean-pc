import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../editions/developer/edition-ui.js',import.meta.url),'utf8');
const rows=['A','B'].map((executionId,slot)=>({executionId,slot,site:'hmp',date:'2026-12-29',time:'13:00',kind:'entry'}));
const report=id=>({ok:true,token:'preview-'+id,text:'report '+id,summary:['summary '+id]});

async function openView(overrides={}){
 const elements=[],exports=[];
 const document={querySelector:()=>({before(){}}),createElement(tag){
  const element={tag,style:{},value:'',textContent:'',disabled:false,options:[],setAttribute(key,value){this[key]=value;},
   replaceChildren(){this.options=[];this.value='';},
   append(...items){if(tag==='select'){this.options.push(...items);if(!this.value)this.value=items[0].value;}},
  };
  elements.push(element);return element;
 }};
 let enabled=true;
 const tools={
  status:()=>({enabled,eventCount:enabled?rows.length:0}),
  setEnabled:value=>{enabled=value;return {ok:true};},
  clear:()=>{enabled=false;return {ok:true};},
  entryList:()=>({ok:true,enabled,records:enabled?rows:[]}),
  entryPreview:report,
  entrySave:token=>{exports.push(['save',token]);return {ok:true};},
  entryCopy:token=>{exports.push(['copy',token]);return {ok:true};},
  ...overrides,
 };
 runInNewContext(source,{document,window:{doctorGleanDeveloper:tools}});
 await new Promise(resolve=>setImmediate(resolve));
 const field=id=>elements.find(el=>el.id===id);
 const button=label=>elements.find(el=>el.tag==='button'&&el.textContent===label);
 const click=label=>{const b=button(label);if(!b.disabled)return b.onclick();};
 const select=field('entry-report-select'),choose=id=>{select.value=id;select.onchange();};
 return {select,choose,preview:field('entry-report-preview'),summary:field('entry-report-summary'),result:elements.find(el=>el.role==='status'),button,click,exports,
  status:elements.find(el=>el.className==='muted'),toggle:elements.find(el=>el.tag==='button')};
}

for(const fault of ['disable','clear'])test('failed diagnostic '+fault+' offers only a safe retry and clears the preview',async()=>{
 let error='',enabled=true;
 const requests=[];
 function change(action){
  requests.push(action);enabled=false;
  error=requests.length===1?fault:'';
  return {ok:!error};
 }
 const view=await openView({
  status:()=>({enabled,eventCount:2,unavailable:!!error,storageError:error}),
  setEnabled:value=>change(value),clear:()=>change('clear'),
 });
 await view.click('선택 회차 미리보기');
 await view.click(fault==='disable'?'진단 끄기':'진단 삭제');
 assert.match(view.status.textContent,/다시 시작.*이전 설정.*기록/);
 assert.match(view.status.textContent,/저장 공간.*쓰기 권한/);
 assert.equal(view.button('7일 진단 켜기'),undefined);
 assert.equal(view.preview.value,'');assert.equal(view.select.options.length,0);
 assert.ok(view.button('미리본 보고서 저장').disabled&&view.button('미리본 보고서 복사').disabled);
 if(fault==='disable'){
  assert.equal(view.toggle.disabled,false);
  assert.equal(view.button('진단 삭제').disabled,false);
  await view.click('진단 끄기 다시 저장');
  assert.deepEqual(requests,[false,false]);
 }else{
  assert.equal(view.toggle.disabled,true);await view.toggle.onclick();
  await view.click('진단 삭제 다시 시도');
  assert.deepEqual(requests,['clear','clear']);
 }
 assert.equal(view.button('7일 진단 켜기').disabled,false);
 assert.doesNotMatch(view.status.textContent,/다시 시작/);
});

for(const fault of ['read','write'])test('diagnostic '+fault+' failure blocks activation until explicit deletion',async()=>{
 let error=fault==='read'?fault:'';
 const requests=[];
 const view=await openView({
  status:()=>({enabled:false,eventCount:0,unavailable:!!error,storageError:error}),
  setEnabled:value=>{requests.push(value);error='write';return {ok:false};},
  clear:()=>{requests.push('clear');error='';return {ok:true};},
 });
 if(fault==='write')await view.click('7일 진단 켜기');
 assert.equal(view.toggle.disabled,true);await view.toggle.onclick();
 assert.equal(view.button('7일 진단 켜기'),undefined);
 assert.match(view.status.textContent,fault==='read'?/읽지 못/:/저장하지 못/);
 await view.click('진단 삭제');
 assert.deepEqual(requests,fault==='read'?['clear']:[true,'clear']);
 assert.equal(view.button('7일 진단 켜기').disabled,false);
});

test('refresh after a recording failure discards a cached report and ignores a stale enabled list',async()=>{
 let failed=false;
 const view=await openView({status:()=>({enabled:!failed,eventCount:2,unavailable:failed,storageError:failed?'write':''})});
 await view.click('선택 회차 미리보기');failed=true;
 await view.click('회차 목록 새로고침');
 assert.equal(view.toggle.disabled,true);
 assert.equal(view.preview.value,'');assert.equal(view.select.options.length,0);
});

test('a delayed status reply cannot unlock recording after a failed deletion',async()=>{
 const old=Promise.withResolvers();
 let reads=0;
 const view=await openView({
  status:()=>++reads===2?old.promise:{enabled:false,unavailable:reads>2,storageError:reads>2?'clear':'',eventCount:0},
  clear:()=>({ok:false}),
 });
 const refreshing=view.click('회차 목록 새로고침');
 await view.click('진단 삭제');
 old.resolve({enabled:false,eventCount:0});await refreshing;
 assert.equal(view.toggle.disabled,true);
 assert.equal(view.button('진단 삭제 다시 시도').disabled,false);
});

for(const selected of ['B','A'])test('a late report cannot follow a selection change ending on '+selected,async()=>{
 const first=Promise.withResolvers();
 let requests=0;
 const view=await openView({entryPreview:id=>++requests===1?first.promise:report(id)});
 const showing=view.click('선택 회차 미리보기');
 view.choose('B');if(selected==='A')view.choose('A');
 first.resolve(report('A'));await showing;
 await view.click('미리본 보고서 복사');await view.click('미리본 보고서 저장');
 assert.deepEqual(view.exports,[]);
 assert.equal(view.preview.value,'');assert.equal(view.summary.textContent,'');
 await view.click('선택 회차 미리보기');
 assert.equal(view.preview.value,'report '+selected);
 await view.click('미리본 보고서 복사');await view.click('미리본 보고서 저장');
 assert.deepEqual(view.exports,[['copy','preview-'+selected],['save','preview-'+selected]]);
});

test('a newer preview is usable while the previous selection is still pending',async()=>{
 const first=Promise.withResolvers();
 const view=await openView({entryPreview:id=>id==='A'?first.promise:report(id)});
 const previous=view.click('선택 회차 미리보기');
 view.choose('B');await view.click('선택 회차 미리보기');
 first.reject(Error('old preview failed'));await previous;
 assert.equal(view.preview.value,'report B');assert.equal(view.summary.textContent,'summary B');
 assert.equal(view.result.textContent,'');
 await view.click('미리본 보고서 복사');
 assert.deepEqual(view.exports,[['copy','preview-B']]);
});

test('a stale export cannot post an error or unlock a new export in progress',async()=>{
 const first=Promise.withResolvers(),second=Promise.withResolvers(),calls=[];
 const view=await openView({entrySave:token=>{calls.push(token);return calls.length===1?first.promise:second.promise;}});
 await view.click('선택 회차 미리보기');
 const old=view.click('미리본 보고서 저장');
 view.choose('B');await view.click('선택 회차 미리보기');
 const current=view.click('미리본 보고서 저장');
 first.reject(Error('old save failed'));await old;
 assert.equal(view.result.textContent,'');
 assert.ok(view.button('미리본 보고서 저장').disabled);
 second.resolve({ok:true});await current;
 assert.deepEqual(calls,['preview-A','preview-B']);
 assert.equal(view.button('미리본 보고서 저장').disabled,false);
});

test('a cancelled or failed write allows retry but an expired preview requires a fresh selection report',async()=>{
 const replies=[{ok:true,cancelled:true},{ok:false,reason:'operation_unavailable'},{ok:false}];
 const view=await openView({entrySave:()=>replies.shift()});
 await view.click('선택 회차 미리보기');
 for(const expected of [/취소/,/처리하지 못/]){
  await view.click('미리본 보고서 저장');
  assert.match(view.result.textContent,expected);
  assert.equal(view.preview.value,'report A');
  assert.equal(view.button('미리본 보고서 저장').disabled,false);
 }
 await view.click('미리본 보고서 저장');
 assert.match(view.result.textContent,/만료/);
 assert.equal(view.preview.value,'');
 assert.ok(view.button('미리본 보고서 저장').disabled&&view.button('미리본 보고서 복사').disabled);
});

test('refreshing the list removes a pending preview for a missing execution',async()=>{
 const first=Promise.withResolvers();
 let records=rows;
 const view=await openView({entryPreview:()=>first.promise,entryList:()=>({ok:true,enabled:true,records})});
 const showing=view.click('선택 회차 미리보기');
 records=rows.slice(1);await view.click('회차 목록 새로고침');
 first.resolve(report('A'));await showing;
 assert.equal(view.select.value,'B');assert.equal(view.preview.value,'');
 assert.ok(view.button('미리본 보고서 저장').disabled&&view.button('미리본 보고서 복사').disabled);
});

for(const label of ['진단 끄기','진단 삭제'])test(label+' prevents old lists and previews from repopulating the panel',async()=>{
 const first=Promise.withResolvers(),list=Promise.withResolvers();
 let reads=0;
 const view=await openView({entryPreview:()=>first.promise,entryList:()=>{
  reads++;
  if(reads===2)return list.promise;
  return {ok:true,enabled:reads===1,records:reads===1?rows:[]};
 }});
 const showing=view.click('선택 회차 미리보기'),loading=view.click('회차 목록 새로고침');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(reads,2);
 await view.click(label);
 list.resolve({ok:true,enabled:true,records:rows});await loading;
 first.resolve(report('A'));await showing;
 assert.equal(view.select.options.length,0);assert.equal(view.preview.value,'');assert.equal(view.summary.textContent,'');
 assert.ok(view.button('미리본 보고서 저장').disabled&&view.button('미리본 보고서 복사').disabled);
});
