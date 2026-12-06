import {win32} from 'node:path';

export const WINDOWS_STARTUP_ARGUMENT='--doctor-glean-windows-startup';

export function windowsStartup({app,edition,platform,executable}){
 const supported=platform==='win32'&&app.isPackaged&&win32.basename(executable).toLowerCase()===edition.executable.toLowerCase();
 const item={path:executable,args:[WINDOWS_STARTUP_ARGUMENT]};
 const snapshot=()=>{
  if(!supported)return {status:'unsupported'};
  try{
   const {openAtLogin,launchItems}=app.getLoginItemSettings(item);
   // Electron compares the exact Run command for openAtLogin. Its launch
   // item enumeration omits switches, so read only Windows approval there.
   if(openAtLogin===false)return {status:'off'};
   const own=launchItems.find(({name,scope})=>scope==='user'&&name.toLowerCase()===edition.appId);
   if(openAtLogin!==true||typeof own?.enabled!=='boolean')return {status:'unavailable'};
   return {status:own.enabled?'on':'disabled_by_windows'};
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
