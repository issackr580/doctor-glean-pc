// Exercise the packaged control, preload and main-process settings with a synthetic legacy profile.
export async function loungeSettingsCases({control,evaluate,state,check,until,requests}){
 const read=async()=>(await state()).automation.loungeSettings;
 const click=id=>evaluate(`document.getElementById('${id}').click()`);
 const shown=id=>evaluate(`document.getElementById('${id}').open`);
 const visible=()=>evaluate('document.visibilityState==="visible"');
 const ui=expression=>evaluate(`((box,save,warning,status)=>${expression})(
  document.getElementById('lounge-enabled'),document.getElementById('lounge-save'),
  document.getElementById('lounge-warning'),document.getElementById('lounge-status').textContent)`);
 const unset=()=>ui("!warning.open&&!box.checked&&!box.disabled&&save.disabled&&status.includes('사용 안 함')");
 const pacingIs=value=>evaluate(`!document.getElementById('lounge-pacing').disabled&&document.getElementById('lounge-pacing').value===${JSON.stringify(value)}`);
 async function selectPacing(value){
  await evaluate(`(()=>{const select=document.getElementById('lounge-pacing');
   select.value=${JSON.stringify(value)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(async()=>await pacingIs(value)&&(await read()).pacing===value);
 }
 async function inactive(){
  const {features,loungeSettings:s}= (await state()).automation;
  return !features.lounge&&!s.enabled&&!s.consented&&!s.scheduled&&!s.storageUnavailable;
 }
 async function hideAndShow(){
  control.close();
  await until(async()=>!control.isVisible()&&!await visible());
  control.show();control.focus();
  await until(visible);
 }
 async function openSettings(){
  await click('tab-automation');
  await evaluate("document.getElementById('automation-settings').open=true");
  await until(()=>ui("!box.disabled&&box.getClientRects().length>0"));
 }
 async function acceptRisk(){
  await click('lounge-enabled');
  await until(()=>shown('lounge-warning'));
  await click('lounge-accept');
  await until(()=>ui("!warning.open&&box.checked&&!save.disabled&&status.includes('설정 필요')"));
 }

 await until(()=>shown('lounge-notice'));
 check('legacy lounge ON is off after upgrade and the notice names the settings path',
  await inactive()&&(await read()).noticePending&&await evaluate(`
   ['업데이트 후 꼭 확인해 주세요','자동 실행 → 자동 실행 설정 → 키메디 자정 포인트','설정 저장']
    .every(text=>document.getElementById('lounge-notice').textContent.includes(text))`));
 await hideAndShow();
 await until(()=>shown('lounge-notice'));
 check('hiding to the tray cannot acknowledge the notice',(await read()).noticePending&&await inactive());
 await click('lounge-notice-ok');
 await until(async()=>!await shown('lounge-notice')&&!(await read()).noticePending);
 check('acknowledging the update is not consent',await inactive());
 await click('tab-settings');await click('lounge-notice-open');
 await until(()=>shown('lounge-notice'));
 await click('lounge-notice-ok');
 await until(async()=>!await shown('lounge-notice'));
 check('opening update history does not reset or enable lounge',!(await read()).noticePending&&await inactive());
 check('legacy feature enable and invalid save IPC cannot activate lounge',
  !(await evaluate("window.doctorGlean.setFeature('lounge',true)")).ok&&
  !(await evaluate("window.doctorGlean.saveLounge('invalid')")).ok&&await inactive());

 await openSettings();
 check('opening settings does not open a risk warning',await unset());
 check('an upgraded profile keeps the original pace and rejects arbitrary pacing',
  await pacingIs('sequential')&&!(await evaluate("window.doctorGlean.setLoungePacing('unlimited')")).ok&&
  (await read()).pacing==='sequential');
 await selectPacing('pairs');
 check('pair pacing alone cannot open the risk warning, grant consent or schedule a claim',
  await unset()&&await inactive()&&await evaluate("!document.getElementById('lounge-pacing-hint').hidden"));
 for(const dismissal of ['lounge-cancel','lounge-close','Escape']){
  await click('lounge-enabled');
  await until(()=>shown('lounge-warning'));
  check(dismissal+' starts unchecked with an explicit warning and no schedule',
   await ui("!box.checked&&save.disabled&&warning.textContent.includes('키메디 자정 포인트 사용 전 주의사항')&&warning.textContent.includes('위험을 이해했습니다')")&&await inactive());
  if(dismissal==='Escape'){
   control.focus();
   for(const type of ['keyDown','keyUp'])control.webContents.sendInputEvent({type,keyCode:'Escape'});
  }else await click(dismissal);
  await until(unset);
  check(dismissal+' leaves consent off',await inactive());
 }
 await acceptRisk();
 check('risk confirmation alone cannot start or schedule lounge',await inactive());
 await selectPacing('sequential');
 check('changing pace with an unsaved approval leaves save available without enabling lounge',
  await inactive()&&await ui("!warning.open&&box.checked&&!save.disabled")&&await evaluate("document.getElementById('lounge-pacing-hint').hidden"));
 await click('tab-agenda');await openSettings();
 check('switching tabs discards unsaved consent',await unset()&&await inactive());
 await acceptRisk();
 await evaluate("document.getElementById('automation-settings').open=false");
 await until(unset);
 await openSettings();
 check('closing settings discards unsaved consent',await unset()&&await inactive());
 await acceptRisk();
 await hideAndShow();
 await until(unset);
 check('hiding the control discards unsaved consent',await inactive());
 const pending=await evaluate('window.doctorGlean.prepareLounge()');
 const preview=await evaluate('window.doctorGlean.previewReport()');
 check('an unsaved approval is absent from the error report',
  pending.ok&&!!pending.token&&!preview.text.includes(pending.token)&&!JSON.parse(preview.text).automation.loungeSettings.enabled);
 await hideAndShow();
 check('a stale save from before tray hide cannot enable lounge',
  !(await evaluate(`window.doctorGlean.saveLounge(${JSON.stringify(pending.token)})`)).ok&&await inactive());
 await acceptRisk();
 await selectPacing('pairs');
 check('changing pace cannot consume pending approval',await inactive()&&await ui("box.checked&&!save.disabled"));
 await click('lounge-save');
 await until(()=>ui("box.checked&&!box.disabled&&save.disabled&&status.includes('일시 중지')"));
 const saved=await read();
 check('explicit save persists consent and respects the existing global pause',
  saved.enabled&&saved.consented&&saved.paused&&!saved.scheduled&&(await state()).automation.features.lounge);
 const reported=JSON.parse((await evaluate('window.doctorGlean.previewReport()')).text).automation.loungeSettings;
 check('the error report distinguishes consent from scheduling',reported.enabled&&reported.consented&&!reported.scheduled);
 const loaded=new Promise(resolve=>control.webContents.once('did-finish-load',resolve));
 control.webContents.reload();await loaded;
 await until(()=>ui('!box.disabled&&box.checked'));
 check('reloading the saved control requires no new notice or risk decision',
  !await shown('lounge-notice')&&!await shown('lounge-warning')&&(await read()).consented);
 await openSettings();
 check('the separate pace setting survives reload',await pacingIs('pairs')&&(await read()).pacing==='pairs');
 await selectPacing('sequential');
 check('switching back to sequential retains the saved consent and global pause',
  (await read()).consented&&await ui("box.checked&&!warning.open&&save.disabled&&status.includes('일시 중지')"));
 await click('lounge-enabled');
 await until(unset);
 check('unchecking turns lounge off without a second warning',await inactive());
 await click('lounge-enabled');await until(()=>shown('lounge-warning'));
 check('enabling again requires a fresh warning',await inactive());
 await click('lounge-cancel');await until(unset);
 await click('tab-agenda');
 check('upgrading, changing and disabling lounge while paused send no provider requests',requests.length===0);
}
