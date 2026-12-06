const notices={
 unsupported:'Windows 실행판에서 사용할 수 있어요.',
 unavailable:'Windows 시작 앱 설정을 확인하지 못했어요.',
 disabled_by_windows:'Windows에서 이 앱의 자동 시작을 껐어요. Windows 설정의 「시작 앱」에서 켤 수 있어요.',
};

export function setupWindowsStartup(api){
 if(!api)return;
 const toggle=document.getElementById('windows-startup'),status=document.getElementById('windows-startup-status');
 let busy=false,current='unavailable';
 async function run(work){
  if(busy)return;
  busy=true;toggle.disabled=true;
  let message='';
  try{
   const {startup,feedback}=await work();
   current=startup?.status??current;message=feedback??notices[current]??'';
  }catch{message=notices.unavailable;}
  finally{
   busy=false;toggle.disabled=['unsupported','unavailable'].includes(current);
   toggle.checked=['on','disabled_by_windows'].includes(current);
   status.textContent=message;status.hidden=!message;
  }
 }
 const read=()=>run(async()=>({startup:await api.windowsStartup()}));
 toggle.addEventListener('change',()=>{
  const enabled=toggle.checked;
  void run(async()=>{
   const result=await api.setWindowsStartup(enabled);
   const feedback=result.ok?(enabled?'다음 Windows 로그인부터 자동으로 시작해요.':'Windows 로그인 시 자동 시작을 껐어요.'):
    result.reason==='busy'?'업데이트가 끝난 뒤 다시 설정해 주세요.':
     notices[result.startup?.status]??'Windows에서 자동 시작 설정을 변경하지 못했어요.';
   return {startup:result.startup,feedback};
  });
 });
 window.addEventListener('focus',read);
 void read();
}
