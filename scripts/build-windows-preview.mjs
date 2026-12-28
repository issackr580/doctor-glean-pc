import {reproducibleZip} from './reproducible-zip.mjs';
import {downloadArtifact} from '@electron/get';
import {extract} from '@electron-internal/extract-zip';
import {readFileSync,mkdirSync,cpSync,rmSync,renameSync,writeFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveEdition} from '../src/edition.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const commit=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}),gitStatus=spawnSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'});
const sourceCommit=commit.status===0&&/^[a-f0-9]{40,64}$/.test(commit.stdout.trim())?commit.stdout.trim():null;
const workingTreeClean=sourceCommit!==null&&gitStatus.status===0&&!gitStatus.stdout.trim();
const args=process.argv.slice(2),edition=resolveEdition(args.find(value=>value.startsWith('--edition='))?.slice(10));
const electronVersion=pkg.devDependencies.electron;
if(!/^\d+\.\d+\.\d+$/.test(electronVersion))throw Error('electron_version_must_be_pinned');
const checksums=JSON.parse(readFileSync(join(root,'node_modules/electron/checksums.json'),'utf8'));
const cacheRoot=process.env.DOCTOR_GLEAN_ELECTRON_CACHE;
if(!cacheRoot)throw Error('set_DOCTOR_GLEAN_ELECTRON_CACHE_to_a_private_build_cache');
const archive=await downloadArtifact({version:electronVersion,artifactName:'electron',platform:'win32',arch:'x64',checksums,cacheRoot});
const name=`doctor-glean-pc${edition.developer?'-developer':''}-v${pkg.version}-windows-x64`;
const base=resolve(args.find(value=>!value.startsWith('--'))??resolve(root,'../output/pc',pkg.version));
const out=join(base,edition.id);
const folder=join(out,name);
mkdirSync(out,{recursive:true});
// Only this version's staging folder is recreated. Published files are untouched.
rmSync(folder,{recursive:true,force:true});mkdirSync(folder);
await extract(archive,{dir:folder});
renameSync(join(folder,'electron.exe'),join(folder,edition.executable));
rmSync(join(folder,'resources/default_app.asar'),{force:true});
const application=join(folder,'resources/app');mkdirSync(application,{recursive:true});
mkdirSync(join(application,'src'));mkdirSync(join(application,'ui'));
for(const name of readdirSync(join(root,'src')))if(!['developer-tools.js','preload-developer.cjs','private-update.js'].includes(name))cpSync(join(root,'src',name),join(application,'src',name));
for(const name of readdirSync(join(root,'ui')))if(name!=='edition-ui.js')cpSync(join(root,'ui',name),join(application,'ui',name));
// Preserve the pinned source snapshot, but do not ship the retired quiz submitter.
cpSync(join(root,'vendor'),join(application,'vendor'),{recursive:true,
 filter:path=>path!==join(root,'vendor','automation','doctorville-quiz-pilot.js')});
cpSync(join(root,'editions',edition.id,'developer-tools.js'),join(application,'src/developer-tools.js'));
cpSync(join(root,'editions',edition.id,'update-download.js'),join(application,'src/private-update.js'));
cpSync(join(root,'editions',edition.id,'edition-ui.js'),join(application,'ui/edition-ui.js'));
if(edition.developer){
 cpSync(join(root,'editions/developer/entry-report.js'),join(application,'src/entry-report.js'));
 const journal=readFileSync(join(root,'editions/developer/developer-journal.js'),'utf8');
 if(!journal.includes("from '../../src/runtime-faults.js'"))throw Error('developer_journal_import_changed');
 writeFileSync(join(application,'src/developer-journal.js'),journal.replace("from '../../src/runtime-faults.js'","from './runtime-faults.js'"));
 writeFileSync(join(application,'src/preload-developer.cjs'),readFileSync(join(root,'src/preload.cjs'),'utf8')+'\n'+readFileSync(join(root,'editions/developer/preload-extra.cjs'),'utf8'));
}
writeFileSync(join(application,'package.json'),JSON.stringify({name:pkg.name,productName:edition.name,doctorGleanEdition:edition.id,version:pkg.version,sourceCommit:workingTreeClean?sourceCommit:null,type:'module',main:'src/main.js'},null,2)+'\n');
if(!edition.developer){
 for(const area of ['src','ui'])for(const name of readdirSync(join(application,area)))if(/\.(?:c?js|html)$/.test(name)){
  const text=readFileSync(join(application,area,name),'utf8');
  if(/pc-dev:|class DeveloperJournal|7일 진단 켜기/.test(text))throw Error('developer_implementation_in_distribution');
 }
}
const guide=`${edition.name} ${pkg.version} — Windows x64 검증판

2026년 12월 23일부터 별도 안내 전까지 자동화 사용을 중단해 주세요.
「자동 실행 → 전체 중지」를 선택하고 필요한 작업은 각 사이트에서 직접 진행해 주세요.
https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-notice-2026-12-23

첫 설치: 전체 ZIP을 새 폴더에 풀고 ${edition.executable}를 실행해 주세요.
이번 버전은 GitHub에서 직접 받아 사용해 주세요. 작은 패치는 같은 에디션 preview.65에서 패치안내.txt에 따라 수동으로 적용해 주세요. 새 앱은 별도 폴더에 풀어 주세요. ${edition.developer?'GitHub에서 설치하거나 「기본 브라우저에서 받기」로 공식 Draft를 열어 주세요. Google 로그인은 기본 브라우저에서 진행하고, 받은 작은 패치 ZIP을 「받아 둔 패치 ZIP 설치」에서 선택해 주세요.':'「다운로드·업데이트」를 눌러 설치해 주세요.'} 강의 입장·로그인·직접 사용하는 사이트 창은 먼저 마쳐 주세요. 로그인 정보와 강의별 예약, 시도 기록은 유지해요. preview.63에서 저장한 키메디 자정 포인트 동의와 기타 설정도 유지해요.
패치 전에는 관리 창 또는 트레이의 프로그램 종료를 눌러 완전히 끝내 주세요. X는 숨기기예요.

키메디 자정 포인트 사용자 필독
preview.62 이전 설정으로 자정 포인트를 사용했다면 다시 설정해야 해요. 업데이트 안내 확인만으로 켜지지 않아요.
자동 실행 → 자동 실행 설정 → 키메디 자정 포인트에서 「평일 자정 포인트 자동 실행」을 체크해 주세요.
주의사항을 읽고 동의하면 「위험을 이해했습니다」를 누른 뒤 설정 화면에서 「저장」을 눌러 주세요.
「미션 처리 간격」은 바로 이어서 처리하는 것이 기본이에요. 「2개씩」을 고르면 다음 묶음 전에 0.5~1초 쉬어요. 간격만 변경해도 자동 실행은 켜지지 않아요.
선착순 포인트 수령은 보장되지 않아요. PC 상태, 인터넷 연결, 사이트 상황에 따라 실패할 수 있어요.
사이트 이용약관과 운영정책을 확인해 주세요. 모바일판과 함께 사용한다면 같은 계정에서는 한 기기에서만 켜 주세요.

이용약관과 위험 안내
본 프로그램은 각 사이트의 공식 서비스가 아니며, 일부 기능은 해당 사이트의 이용약관에 따라 제한되거나 금지될 수 있습니다.
이용약관 위반 시 계정 이용 제한, 참여 이력 무효화, 포인트 회수, 손해배상 등의 불이익이 발생할 수 있습니다.
사용자는 각 사이트의 이용약관과 허용 범위를 직접 확인하고, 프로그램 사용에 따른 위험을 충분히 이해한 후 본인의 판단과 책임하에 이용해야 합니다.
앱 약관 동의와 각 사이트의 자동화 허가는 별개입니다.

변경된 약관에 한 번 동의해야 자동 작업을 실행할 수 있어요. 동의 후에도 일시정지 상태와 강의별 예약을 유지해요. 키메디 자정 포인트는 별도로 동의하고 저장해 주세요. 설정·도움말 → 이용약관에서 약관을 다시 볼 수 있어요.

계정 저장·복구
1. 사이트 카드의 계정 저장·복구를 누르고 아이디·비밀번호를 입력해 주세요.
2. 로그인 검증 후 저장을 누르면 별도의 임시 프로필에서 실제 로그인을 확인하고 Windows 계정 보호(DPAPI)로 암호화해 저장해요. 검증 실패·추가 인증은 저장하지 않아요.
3. 저장 후 로그인 만료 시 자동 복구 허용을 체크하면 해당 사이트의 자동 복구를 켤 수 있어요. 기본은 꺼짐이에요. 기존 계정도 저장 계정 자동 복구 허용으로 바꿀 수 있어요.
4. 저장 계정으로 로그인은 이 앱의 원래 사이트 프로필에서 수동 복구해요. 사이트 창을 열어 직접 사용 중이면 그 창을 마친 뒤 눌러 주세요.
5. 새 저장에서 자동 복구를 허용하면 작업 프로필을 확인하고 해당 사이트 강의 목록도 갱신해요. 닥플은 다음 조회나 출석에서 로그인이 필요할 때 작업용 프로필을 복구해요. 기존 저장 계정은 다시 입력할 필요 없이 저장 계정으로 로그인을 누르면 돼요. 자동 복구는 해당 사이트의 저장 계정 자동 로그인과 실행할 작업을 함께 선택한 경우, 실제 로그인 필요를 확인한 강의 조회·출석·입장·자정 작업에서 한 번 수행해요. 비밀번호 오류·불확실 응답은 자동 재제출하지 않아요.
6. 계정 수정·삭제와 복구 중지는 같은 창에서 할 수 있어요. 닫기를 누르면 입력값을 비우고 진행 중인 계정 작업을 중지해요. 이미 보낸 요청은 되돌리지 않아요.

아이디·비밀번호를 일반 설정이나 진단에 넣지 않아요. 저장된 비밀번호를 다시 표시하지 않아요. 보호 저장소를 쓸 수 없으면 평문으로 대체하지 않아요.
이 앱의 개발자용/배포용·Windows 사용자별로 계정과 세션을 분리해요. 평소 Chrome·Edge·모바일의 계정이나 쿠키를 가져오지 않아요.
로그인 시도는 실행 전 기록하고 재시작에도 유지해요. 직접 제출 간격은 ${edition.developer?3:10}초이고 자동 복구는 60초·15분 3회예요. 사이트별 당일 10회 한도를 함께 유지해요. 대기 중에도 현재 세션은 확인할 수 있지만 실제 제출 전에는 다시 제한을 확인해요. 계정 교체로 기록을 초기화하지 않아요. 한국 날짜가 바뀌어도 최근 15분 시도는 유지해요.
검증 성공 직후에는 저장한 계정으로 원래 작업 프로필을 한 번 복구할 수 있어요. 이후 빠른 재제출은 제한해요.

오류 팝업이 뜬 경우
- 가능하면 프로그램을 완전히 종료하기 전에 관리 창의 오류보고를 저장해 주세요. 현재 실행의 최근 오류 종류와 PC 파일 위치를 원문 없이 남겨요.
- 개발자용의 기존 7일 진단을 켠 동안에는 같은 최소 오류가 로컬에 보존돼요. 배포용에는 추가 기록기가 없어요.
- 오류 종류와 발생 시각을 함께 알려 주시면 돼요. 기존 계정·프로필·시도 기록을 지우지 마세요.

오늘 강의와 출석
- 사이트 열기에서 직접 로그인한 경우 상단의 로그인 마침 · 이 사이트 조회를 누르면 돼요. 이 기능은 계정 저장과 별개인 브라우저 세션 보관이에요.
- 기존 전체 허용만으로는 재개되지 않아요. 「선택 재개」는 처음에 빈 선택으로 열리고 현재 설정에서 허용한 작업만 표시해요.
- 입장·출석·퀴즈·자정 포인트·목록 조회·로그인 복구는 각자 선택해요. 닥터빌과 키메디는 위험 안내에서 취소하면 선택 전체가 보류돼요. 앱에서 확인해도 사이트의 허가가 생기지 않아요.
- 두 중지 기록을 모두 저장하지 못하면 재시작 때 이전 허용이 복원될 수 있어요. 종료 전 저장 공간과 권한을 확인한 뒤 전체 중지를 다시 눌러 주세요.
- 오늘 한 번에 실행을 직접 누르면 오늘 강의를 조회하고 선택한 출석·퀴즈 확인 등을 실행해요. 상태만 확인은 제출 없이 읽어요.
- 닥터빌·키메디·닥플 출석, 한미 캡슐, 인터엠디 퀴즈 상태 확인, 키메디 브랜드관 하루 최대 2회를 제공해요.
- 닥터빌 퀴즈의 당일 정답은 강의 일정에서 볼 수 있어요. 참여하려면 사이트에서 직접 답을 선택하고 제출해 주세요. 이미 참여한 상태를 확인하면 다시 제출하라는 안내를 생략해요.
- 오늘 강의에서 간략 목록 복사를 누르면 한국 시간 기준 오늘 확인한 닥터빌 정답을 간략 목록 맨 위에 넣어요. 오늘 정답을 확인하지 못하면 정답 줄을 생략해요.
- 선택한 사이트의 신청된 강의에 자동 입장해요. 한미는 시작 10분 전에 준비하고 시작 시각과 25분 뒤에 입장해요. 25분 회차의 명확한 실패를 확인한 경우에만 35분 회차를 한 번 더 열어요. 디톡스는 직접 입장할 수 있어요.
- 예약 취소·직접 입장 기록·미실행 예약의 원래 기한 내 다시 예약을 제공해요.
- 키메디 닥터라운지는 별도 동의 후 자정 포인트를 선택 재개한 뒤 다음 평일 준비 시각부터 적용돼요. 한국 시간 00:00:04에 준비하고 00:01:04부터 기한 안에 수령 가능한 미션을 하나씩 처리해요. 버튼을 눌러도 지급을 확인할 수 없으면 미확인으로 남겨요.
- 클릭·강의창 이동·영상 진행 관찰·사이트 완료를 구분해요. 불확실 응답을 완료로 바꾸지 않아요.

예약 검증과 PC 실행 결과
- 오늘 예약 수·대기·PC 클릭 강의/회차·확인 필요를 나눠 표시해요. 예약 생성·PC 클릭·강의창 이동·영상 진행·출석/적립은 각각 다른 단계예요.
- 예약의 사전 검사 · 클릭 없음은 현재 대상과 버튼을 읽기만 해요. 로그인 계정 제출·입장 클릭·재생·예약 변경을 하지 않으며 정시 작업이 시작되면 양보해요.
- 기존 출석·퀴즈 완료 확인은 PC의 새 제출 성공으로 표시하지 않아요. 다른 기기의 기여는 완료 상태만으로 구분할 수 없어요.
- 개발자용은 켠 뒤의 자동 작업 시간순 이력도 로컬 진단에 남겨요. 현재 실행판을 과거 기록의 버전으로 소급하지 않아요.
- 같은 카드의 보이는 날짜·시작 시각·제목과 안전한 원래 버튼을 확인하는 PC 보완 판독을 추가했어요. 실제 Windows의 입장 성공은 업데이트 후 재확인이 필요해요.
- 미신청·보안 확인·실패한 로그인·서로 다른 강의는 계속 중단해요. 기존 계정과 시도 기록을 삭제하지 마세요.

이전 로그인 복구와 퀴즈 확인
- 이전 Windows 진단에서 디톡스를 포함한 10사이트의 저장 계정 항목과 디톡스 작업 프로필 복구를 확인했어요. 이번 수정 뒤 실제 Windows 계정 복구와 닥터빌 당일 정답 확인은 재검증이 필요해요.
- 키메디는 저장 계정으로 로그인한 뒤 인증 상태를 확인하지 못하던 연결을 보완했어요.
- 후다닥은 원래 PC 목록이 열리지 않으면 로그인 화면을 한 번 열어요. 로그인 뒤 화면 이동이 막히면 원래 PC 페이지에서 로그인 상태를 다시 확인해요.
- 닥플 플러스는 현재 로그인 상태를 먼저 확인해 불필요한 재로그인을 줄이고, 복구한 세션을 저장한 뒤 작업을 이어가요.
- 닥터빌 퀴즈는 PC 화면의 같은 제품 중복 링크를 구분하며, 서로 다른 제품으로 판단되면 정답 확인을 중단해요.
- 디톡스의 닫힌 프로필 메뉴 안에 있는 안전한 로그아웃 근거를 확인해요. 후보 계정은 실제 인증 요청/응답과 보호 목록 재확인도 모두 필요해요. 302나 주소만으로 저장하지 않고 POST는 다시 보내지 않아요. 자동 조회의 고정 목록 로드가 실패하면 원래 로그인 화면을 한 번 확인하고, 동의한 저장 계정 복구 뒤 조회를 이어가요. 로그인 화면도 실패하거나 보안 확인이 나오면 중단해요.
- 후보 확인은 제출 뒤45초 안에서 기다리고 허용된 인증 팝업을 같은 프로필로 확인해요. 다른 사이트 목적지는 계속 차단해요.
- 닥터빌·디톡스 재시도 제한은 지우지 않아요. 다음 시도 가능 시각을 표시하고 원래 단계 진단은 계정값 없이 남겨요.
- 전체 범위 미확인·이전 저장 목록·작업용 로그인·계정 저장을 구분해요. 남은 사이트의 실제 성공은 업데이트 후 확인이 필요해요.

공동 개발 기준
- PC 전용 공개 저장소의 CONTRIBUTING·STATUS·ARCHITECTURE·DECISIONS·RELEASE_PROCESS, PR/이슈 양식과 소스 묶음을 준비했어요.
- 소스 Git 기준점·파일 해시·검증 환경을 기록하고 개인 보고서·브라우저·계정·키·캐시를 공유 소스에서 제외해요. 공개 실행파일은 배포용만 대상이에요.
- PC 전용 공개 저장소 https://github.com/issackr580/doctor-glean-pc 에 소스 기준점과 배포용 릴리스를 연결해요. 공동작업자는 CONTRIBUTING과 STATUS를 먼저 읽고 브랜치·PR로 변경해요.

오류는 오류보고 저장으로 TXT를 만들고 발생 시각·사이트·증상을 함께 알려 주세요. 계정·비밀번호·쿠키·토큰·전체 URL·원문·정답은 포함하지 않아요. 자동 전송은 없어요.
${edition.developer?'개발자용은 지정 collaborator 전용 Draft로 공유하며 선택적인 7일 로컬 진단·JSON 내보내기·연결 정책 점검을 제공해요.':'배포용에는 개발자 전용 기록기·추가 API·화면이 없고 일반 오류보고를 제공해요.'}

PC가 켜져 있고 절전 상태가 아니며 프로그램이 실행 중이어야 해요. 기한을 놓친 작업은 몰아서 실행하지 않아요. 휴대폰과 연동하지 않으므로 자동 실행할 장비는 사용자가 정해 주세요.
지속 영상 재생은 추가하지 않았어요. 닥터빌 설문은 강의 목록에서 직접 열 수 있어요. 인터엠디 평일 퀴즈는 한국 시간 08:00부터 확인해요.

Node·Linux Electron 합성 HTTPS로 원래 로그인 처리기와 전체 저장/복구 흐름을 검사했어요. Windows DPAPI 실기기·실제 계정의 무인 로그인/입장/적립 검증은 남아 있어요. 선착순 성공을 보장하지 않아요.
자체 Windows 코드 서명은 없어요. 별도 서버·유료 API·원격 제어·절전 해제는 사용하지 않아요. 업데이트는 사용자가 버튼을 누를 때만 진행하고 서명·해시·같은 에디션/실행 환경을 검증해요.
`;
writeFileSync(join(folder,'실행안내.txt'),guide,'utf8');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function inventory(path,prefix=''){
 return Object.fromEntries(readdirSync(path,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?Object.entries(inventory(join(path,entry.name),prefix+entry.name+'/')):[[prefix+entry.name,sha(readFileSync(join(path,entry.name)))]]));
}
const files=inventory(folder);
const zip=join(out,name+'.zip');
const script=reproducibleZip;
const result=spawnSync(process.platform==='win32'?'python':'python3',['-c',script,folder,zip],{stdio:'inherit'});
if(result.status!==0)throw Error('zip_build_failed');
writeFileSync(join(out,'SHA256SUMS.txt'),sha(readFileSync(zip))+'  '+name+'.zip\n');
writeFileSync(join(out,'RELEASE_NOTES.txt'),guide,'utf8');
writeFileSync(join(out,'BUILD_VERIFICATION.json'),JSON.stringify({schemaVersion:1,version:pkg.version,sourceCommit,workingTreeClean,edition:edition.id,applicationId:edition.appId,dataDirectory:edition.directory,executable:edition.executable,developerImplementationIncluded:edition.developer,kind:'Windows x64 preview',electronVersion,electronArchive:sha(readFileSync(archive)),zip:sha(readFileSync(zip)),windowsExecuted:false,authenticatedSitesVerified:false,windowsDpapiVerified:false,accountRecoveryConnected:true,automaticSubmissionConnected:true,published:false,files},null,2)+'\n');
console.log(JSON.stringify({output:zip,version:pkg.version,edition:edition.id,files:Object.keys(files).length,windowsExecuted:false}));
