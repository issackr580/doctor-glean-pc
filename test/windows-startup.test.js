import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveEdition} from '../src/edition.js';
import {WINDOWS_STARTUP_ARGUMENT,windowsStartup} from '../src/windows-startup.js';

const makeStartup=(app,edition,platform='win32',folder='C:\\Users\\Tester\\My Apps')=>
 windowsStartup({app,edition,platform,executable:folder+'\\'+edition.executable});

test('Windows stores one startup item per edition and reads the setting back after restart',()=>{
 const rows=new Map(),writes=[];
 const app={isPackaged:true,getLoginItemSettings({path,args}){
  const items=[...rows.values()].filter(item=>item.path===path);
  return {openAtLogin:items.some(item=>JSON.stringify(item.args)===JSON.stringify(args)),
   launchItems:items.map(item=>({...item,args:[]}))};
 },
  setLoginItemSettings(item){
   writes.push(item);
   if(item.openAtLogin)rows.set(item.name,{...item,scope:'user',enabled:true});else rows.delete(item.name);
  }};
 const developer=resolveEdition('developer'),distribution=resolveEdition('distribution');
 const dev=makeStartup(app,developer),publicApp=makeStartup(app,distribution);
 assert.deepEqual(dev.snapshot(),{status:'off'});
 assert.equal(writes.length,0);
 assert.equal(dev.set(true).ok,true);
 assert.deepEqual(writes[0],{path:'C:\\Users\\Tester\\My Apps\\'+developer.executable,args:[WINDOWS_STARTUP_ARGUMENT],name:developer.appId,openAtLogin:true});
 assert.equal(publicApp.snapshot().status,'off');
 assert.equal(publicApp.set(true).ok,true);
 assert.equal(makeStartup(app,developer).snapshot().status,'on');
 assert.equal(makeStartup(app,developer,'win32','C:\\New Folder').snapshot().status,'off');
 assert.equal(dev.set(false).ok,true);
 assert.equal(makeStartup(app,developer).snapshot().status,'off');
 assert.equal(makeStartup(app,distribution).snapshot().status,'on');
 assert.equal(dev.isLoginLaunch([developer.executable,WINDOWS_STARTUP_ARGUMENT]),true);
 assert.equal(dev.isLoginLaunch([developer.executable]),false);
});

test('startup ignores unrelated registration, reports OS disablement and rejects failed writes',()=>{
 const edition=resolveEdition('distribution'), own={name:edition.appId,args:[],scope:'user',enabled:false};
 const items=[{...own,scope:'machine',enabled:true},{...own,name:'another program',enabled:true}];
 let writes=0,unavailable=false,openAtLogin=false;
 const app={isPackaged:true,getLoginItemSettings(){if(unavailable)throw Error();return {openAtLogin,launchItems:items};},setLoginItemSettings(){writes++;}};
 const startup=makeStartup(app,edition);
 assert.equal(startup.snapshot().status,'off');
 items.push(own);
 // The enumeration also omits unrelated switches. An item with our registry
 // name does not establish that its Windows command matches the app's request.
 assert.equal(startup.snapshot().status,'off');
 openAtLogin=true;
 assert.equal(startup.snapshot().status,'disabled_by_windows');
 assert.deepEqual(startup.set(true),{ok:false,startup:{status:'disabled_by_windows'}});
 assert.deepEqual(startup.set(false),{ok:false,startup:{status:'disabled_by_windows'}});
 assert.deepEqual(startup.set({enabled:true,path:'C:\\other.exe'}),{ok:false,reason:'invalid_setting'});
 items.pop();
 assert.deepEqual(startup.snapshot(),{status:'unavailable'});
 unavailable=true;
 assert.deepEqual(startup.set(true),{ok:false,startup:{status:'unavailable'}});
 assert.equal(writes,2);
});

test('unpackaged and non-Windows apps do not touch startup settings or hide a normal launch',()=>{
 const edition=resolveEdition('developer');
 const blocked=()=>assert.fail('native login settings must not be called');
 const app={isPackaged:true,getLoginItemSettings:blocked,setLoginItemSettings:blocked};
 const unpackaged=makeStartup({...app,isPackaged:false},edition);
 const linux=makeStartup(app,edition,'linux');
 const other=windowsStartup({app,edition,platform:'win32',executable:'C:\\Apps\\electron.exe'});
 for(const startup of [unpackaged,linux,other]){
  assert.deepEqual(startup.snapshot(),{status:'unsupported'});
  assert.equal(startup.set(true).ok,false);
  assert.equal(startup.isLoginLaunch([WINDOWS_STARTUP_ARGUMENT]),false);
 }
});
