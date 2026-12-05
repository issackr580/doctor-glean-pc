import {win32} from 'node:path';

export const WINDOWS_STARTUP_ARGUMENT='--doctor-glean-windows-startup';

export function windowsStartup({app,edition,platform,executable}){
 const supported=platform==='win32'&&app.isPackaged&&win32.basename(executable).toLowerCase()===edition.executable.toLowerCase();
 const item={path:executable,args:[WINDOWS_STARTUP_ARGUMENT]};
 const snapshot=()=>{
  if(!supported)return {status:'unsupported'};
  try{
   const {launchItems}=app.getLoginItemSettings(item);
   const own=launchItems.find(({name,scope,args})=>name===edition.appId&&scope==='user'&&args.length===1&&args[0]===WINDOWS_STARTUP_ARGUMENT);
   return {status:own?(own.enabled?'on':'disabled_by_windows'):'off'};
  }catch{return {status:'unavailable'};}
 };
 return {
  isLoginLaunch:argv=>supported&&argv.includes(WINDOWS_STARTUP_ARGUMENT),
  snapshot,
  set(value){
   if(typeof value!=='boolean')return {ok:false,reason:'invalid_setting'};
   const before=snapshot();
   if(['unsupported','unavailable'].includes(before.status))return {ok:false,startup:before};
   const expected=value?'on':'off';
   if(before.status===expected)return {ok:true,startup:before};
   try{app.setLoginItemSettings({...item,name:edition.appId,openAtLogin:value});}
   catch{return {ok:false,startup:snapshot()};}
   const startup=snapshot();
   return {ok:startup.status===expected,startup};
  },
 };
}
