# preview.63 키메디 자정 포인트

앱 약관, 업데이트 안내 확인과 자정 포인트 사용 동의를 구분한다. 이전 설정만으로는 자정 작업을 예약하거나 시작할 수 없다. 관리 창에서 사용자가 위험 안내에 동의한 뒤 저장해야 켜진다. 전체 자동 실행 중지와 사이트 대기, 기기별 데이터 사용 제한은 계속 적용한다. 트레이 시작과 절전 복귀도 같은 실행 조건을 따른다.

닥터라운지의 평일 준비와 실행 기한을 유지한다. 당일 미션 6개 또는 7개 중 수령 가능한 한 건을 고르고 시도 기록을 저장한 뒤 해당 버튼만 누른다. 클릭 후 현재 화면을 다시 읽고 다음 대상을 고른다. 지급 확인을 기다리며 다음 미션을 지연하지 않는다. 확인창, 추가 인증, 접근 제한이나 화면 구조 변경을 만나면 중단한다. 결과가 불확실해도 같은 미션을 다시 누르지 않는다.

# preview.62 약관 동의와 당일 작업

`PcTerms`는 PC 에디션별로 현재 약관 버전의 명시적 동의를 확인한다. 관리 창이 보낸 버전이 일치하고 원자적으로 저장한 동의 기록을 다시 읽어 확인해야 자동 작업을 허용한다. 동의 전에는 주 프로세스가 관리 IPC와 트레이를 제한하고 조회 대기열, 자동 로그인 복구, 자동 작업 실행을 막는다. 동의해도 기존 일시정지와 기능별 선택은 유지한다.

`AutomationController.quick()`는 사용자가 **오늘 한 번에 실행**을 누를 때 호출한다. 예전 예약 시각을 넘긴 호출은 취소한다. `WorkflowStore`는 구 `morning` 설정을 끄고 진행 중이던 예약을 취소로 기록한다. `morning-schedule-v1.json`은 인터엠디 퀴즈 상태 확인용 시드만 보존하고 예전 일괄 실행 날짜와 시각은 폐기한다. 강의별 입장, 설문과 키메디 닥터라운지의 일정은 별도로 처리한다.

기존 `quizAuto` 선택은 닥터빌 당일 정답 확인에만 사용한다. `DoctorvilleQuizRunner`가 당일 참여 상태와 제품 일치를 확인한 뒤 `doctorville-quiz-read.js`로 정답 번호를 읽는다. 퀴즈 창을 열어야 하면 해당 창을 여는 버튼이 하나로 확인될 때만 누르고, 확인된 퀴즈 ID로 GET 요청을 보낸다. 자동 답안 선택·제출·재시도 경로가 없으며 예전 전송 기록은 남긴다. 오늘 목록 복사 시 한국 날짜가 일치하는 정답만 맨 위에 넣는다. 진단과 오류보고에는 정답을 넣지 않는다.

# preview.33 / D32 실행 정책과 읽기 경로

[현재 구현·저장/이관·API·수용 경계](PORTING_DIRECTION_V156.md)가 아래 과거 구조의 한미5회/디톡스 자동입장/v1 workflow 호환 설명에 우선한다. entry-support가 알려진9사이트와 자동 허용8사이트를 분리한다. hmp-policy의 schema2/0·25·조건부35를 실제 EntryRunner/WorkflowStore/ledger/주입 번들에서 교차검증한다. hmp-browser는 기존 DOM 판독기를 보존하되 schema2를 먼저 검증하고 내부 렌더러 fuse 이름만 분리한다. 예약 key/공식 ID·실행/로그 참조는 유지한다.

workflows-v1.json 파일명의 내부 schemaVersion은2다. v1→2 이관 전 identity-state-snapshots/before-entry-policy-v156에 불투명 로컬 스냅샷을 만들고 원자적으로 저장한다. 구 HMP slot0~4 원장은 유지하며 신규 정책은32~34를 사용한다. 구 앱의 v1 전용 reader는 schema2에서 저장 오류로 중단하므로 옛5회 정책으로 자동 재개하지 못한다. 자동 데이터 되돌리기 API는 없다. 이전 snapshot을 최신 소비/unknown/취소 원장 위에 덮지 않는다.

CatalogRunner는 기존 전체/사이트 예산 안에서 NativeCatalogRead→단일 화면 경로를 소유한다. Node fetch는 브라우저 jar/Set-Cookie를 공유하지 않고 종근당은 인증된 당일 daily lease admission, 닥플은 정확한 normal partition의 토큰만 요청 메모리에서 사용한다. 계정/프로필/쿠키 세대 변경은 stale 폐기이며 로그인/부분/불명 결과는 화면 검토로 이어진다. main에서 실제 API 경로를 연결하며 외부 URL/코드/파일 IPC는 늘리지 않는다.

hidden-resources는 실제 숨은 webContents별 GET media만 취소한다. dispatch 전 entry 역할로 전환하고 원래 플레이어/팝업/수동 창은 제한하지 않는다. 기존 debugger의 Network 이벤트는 URL/헤더/본문 저장 없이 제한된 자원 수치만 센다. resource-use는 현 프로세스 수치이며 사용자 오류보고 내보내기에만 포함된다. distribution에 개발자 journal/추가 preload/API/화면을 넣지 않는다.

# preview.29 이식 계층

모바일 v139의 판독 snapshot과 PC host/필수 저장/Windows UI를 구분한다. [기능별 증거](PORTING_V139.json)와 [구현 계약](PORTING_V139.md)에 baseline과 차이를 기록했다. docple-policy의 공개 ID, entry-checkpoints의 두 슬롯, ActionFuses의 날짜와 별개인 퀴즈 pending/종근당 daily lease, PcOptions의 사용자 선택, SurveyRunner의 읽기/실제 countdown과 보고 미리보기를 기존 조정기에 연결한다. 계정/시도 저장소와 updater/helper의 신뢰 경계를 유지한다.

# PC 구조

preview.28/D27은 update-trust.js의 고정 Ed25519 공개키로 고정 저장소 updates/preview.json 또는 stable.json을 검증한다. PcUpdater는 서명된 같은 채널/에디션의 상향 버전과 검증된 호환 목록만 보관하고 로컬 최상위 관리 창의 매개변수 없는 확인/설치 IPC만 받는다. 피드에는 임의 규칙/명령·인증 토큰이 없다. 공개 다운로드는 Electron net.request의 각 리디렉션을 검증하고 세션 쿠키를 사용하지 않는다. ZIP reader는 크기/CRC/경로·Windows 별칭·중복/링크를 제한하고 전체 app 파일·package 버전/에디션/source commit·모든 기존 runtime 해시를 검증한다.

developer 전용 update-download.js는 별도 GitHub 업데이트 프로필·Node/preload/관리 IPC 없는 sandbox 창에서 사용자 로그인을 받는다. 원래 로그인/2FA 내용을 읽거나 입력하지 않고 고정 Draft 페이지의 제목만 확인해 고정 첨부를 한 번 요청한다. 다운로드 체인의 출처·이름·크기를 제한하며 최종 서명/SHA 검증은 공통 updater가 수행한다. 다른 origin의 최상위 이동·새 창·권한·다른 파일은 차단한다. distribution에는 이 구현을 넣지 않고 같은 자리에 거절 stub만 넣는다. 임상 사이트 프로필·호스트 허용 정책은 유지한다.

설치 준비는 같은 resources의 무작위 전용 폴더에 app 전체·필수 해시 plan·설치된 고정 helper를 준비한다. 현재 작업/수동 창/임박 입장 시 ready_busy로 미룬다. 실행 guard를 먼저 세워 새 dispatch를 막고 기존 Electron을 run-as-Node로 실행한 helper의 IPC 준비 ACK 뒤 종료한다. helper는 부모 종료 후 app→previous-app, staged app→app으로 교체하고 같은 EXE를 재시작한다. 새 앱은 UI 로드와 전체 주 프로세스 준비 뒤 nonce/버전/PID ACK를 보낸다. helper commit까지 자동 작업을 막고 시작 실패 시 새 프로세스를 종료하고 이전 app을 복구한다. 백업은 유지하며 데이터·세션·시도 파일은 읽거나 교체하지 않는다. 서명 개인키·계정/토큰은 helper plan과 배포물에 없다. 설치 권한/런타임 불일치는 명시적으로 실패하거나 전체 묶음을 안내한다.

# 구조와 신뢰 경계

preview.27의 entry-revision.js는 닥터빌의 당일 미입장 예약을 최신 조회와 새 상세로 확인한다. EntryRunner의 최대40개 메모리 후보는 새 조회와 미실행 읽기 재시도 뒤 준비하고 AutomationController의 schedule 읽기 작업으로 검증한다. 별도 검사 창은 원래 고정 main→관찰 단일 상세만 GET하고 schedule-inspect를 두 번 읽는다. 예약 snapshot·조회 checkedAt/identity·선택·중지·날짜·문서 세대/정확한 URL·미소비를 계속 확인한다. 같은 상세의 캐시 시각 충돌은 새 상세의 독립 날짜·완전 제목·첫 시작 시각으로 해소한다. 다른 정시 입장/닥터라운지에 양보하며 같은 예약의 예전 due보다 일정 확인을 먼저 하고, 진행 중 후보는 미래 후보보다 우선한다. 읽기에는 클릭/계정 제출/필수 시도 소비가 없다.

검증 뒤 time/start/due/deadline/nextAt, 새 identity 해시, 최근8개 scheduleChanges와 최신 읽기 결과를 한 번에 저장한다. 기존 key·receipt·attempts·retries·필수 원장은 유지한다. 실패/expired도 외부 시도가 없고 미소비면 복구 대상이다. 확인된 미래 강의는 입장 버튼이 아직 열리지 않아도 재예약한다. 새 시작+10분 뒤에는 새 상세의 원래 ready 버튼과 명시적인 미종료 종료시각을 요구하고 nextAt=현재, deadline=min(현재+10분,종료)로 복구한다. 실제 입장도 현재 조회 링크와 저장한 identity가 같은 상세를 다시 열어 오래된 목록 시각을 넘기고 종료시각·버튼·대상·영속 시도를 재확인한다. 취소·시도/소비·불확실·종료는 재제출하지 않는다. v1 row의 선택 필드는 기존 reader가 무시하고 보존할 수 있으며 일반 진단에는 identity를 내보내지 않는다. 갱신 prepare의 schedule_updated를 실제 입장 version/시도로 소급하지 않는다. 닥터빌 원래 판독의 ready도 PC 판독을 반드시 거쳐 첫 시작 시각을 대조한다. 다른 사이트/반복 입장에는 갱신 정책을 자동 확대하지 않는다.


preview.25는 entry-reference.js에서 호스트의 CatalogStore를 단일 관찰 링크의 출처로 사용한다. UI/IPC가 URL을 지정하지 않고, 조회의 사이트/날짜/제목/시작시각을 모두 대조한 단일 고정 seminarDetail 링크만 읽는다. 이 참고는 입장 권한이 아니며 새 상세의 실제 일정/버튼·영속 시도·기한·문서 결합을 다시 확인한다. 여러 식별 링크·unsafe URL은 중단한다. 날짜 누락 분류에서만 연결하며 날짜/시각 충돌을 캐시로 덮지 않는다. 사전 검사는 계정 복구 없이 같은 상세1회 GET만 읽고 정시 작업에 양보한다. 현재 소비된 회차는 사전 검사/경고를 추가하지 않고 한미 다음 슬롯은 유지한다. 개발자 opt-in TXT의 추가 entryJournal은 명시적 내보내기 때만 생성하며 배포용 추가 기록기/IPC는 없다.

preview.24는 닥터빌 목록에서 같은 부모의 두 열(날짜/강의) 관계만 날짜 공유 근거로 사용한다. 6단계 조상·행당400요소/12000글자·날짜 열12요소·형제400행 이내이고, 빈 날짜 열의 연속은 같은 부모의 동일 구조 단일 카드 행에 한정한다. 전역의 마지막 날짜 제목을 입장 근거로 사용하지 않는다. 숨긴/무관한 행·영역 경계·날짜 충돌·요일 오류·중복은 중단하며 실제 클릭 전에 다시 판독한다. 개발자 회차의 실패 종류별 개수는 관찰이며 행동 권한/필수 시도 저장 형식은 바꾸지 않는다.

preview.23의 닥터빌 상세 판독은 기존 허용 호스트의 고정 seminarDetail 경로·단일 숫자 seminarId에서만 제목 후보를 넓힌다. 200요소/2000글자 안의 같은 대상 영역에서 제목 외부의 완전한 날짜와 시작시각을 확인하며, 범위 안의 끝 시각은 새 시작으로 보지 않는다. 요일·다중 일정·중복 대상·추가 쿼리는 차단하고 원래 입장 버튼만 기존 호스트의 제출 전 영속 기록 뒤 실행한다. 종료·신청취소 표식은 상태 근거이며 취소 처리기·추가 계정·동의를 실행하지 않는다.

preview.22의 src/registration.js는 명시적인 관리 창 요청만 처리한다. 새 신청 시도 파일을 외부 동작 전에 저장하고 기존 입장/계정/진단 저장과 분리한다. 눈에 보이는 원래 사이트 창은 기존 하드닝과 전용 프로필을 유지한다. 원래 신청 버튼 호출은 격리 world1002에서 현재 URL/문서 세대·정확한 대상·기한에 묶이며 사이트에 새 preload/IPC를 주지 않는다. 자동 작업 창의 pc-registration.js는 inspect만 허용한다. 미확인 뒤에는 읽기만 하고 개인 입력·결제·동의·보안 확인은 자동 처리하지 않는다. 기존 v1 파일 형식/사이트 허용 범위를 변경하지 않는다.

preview.21의 PC 관찰 계약·선택 보고·현재 입력 검증·업데이트 확인은 [QUALITY_WORKFLOW](QUALITY_WORKFLOW.md)를 따른다. 추가 회차 모듈은 editions/developer/entry-report.js에만 있고 배포용 빌드에 넣지 않는다. 원래 작업 경계의 best-effort 진단 훅은 행동 권한이 아니며 기존 필수 저장·소유 창·취소·기한을 유지한다.

기준: PC 0.1.0-preview.9. Electron 45.0.0, JavaScript ES modules, 로컬 파일 저장을 사용한다.

## 디렉터리

| 경로 | 책임 |
|---|---|
| `src/main.js`, `src/preload.cjs` | 앱 수명주기·트레이·신뢰된 관리 창의 제한된 IPC |
| `ui/` | 관리 화면. 사이트 원문이나 저장 비밀번호를 렌더링하지 않음 |
| `src/security.js`, `src/sites.js` | 고정 사이트·이동·팝업 허용 범위와 원격 창 보안 설정 |
| `src/catalog-*.js`, `src/electron-catalog-page.js` | 조회 대기열·판독·문서 수명·정규화·같은 날짜 캐시 보존 |
| `src/credential-*.js` | 준비 폼·시도 제한·별도 계정 검증·암호화 저장·로그인 복구·최소 진단 |
| `src/automation-controller.js`, `src/*-runner.js` | 출석·퀴즈·브랜드관·입장·자정 작업 조정 |
| `src/local-state.js`, `src/workflow-store.js` | 외부 동작 전 기록과 기능 설정·작업 이력 |
| `src/automation-page.js` | 원격 자동 작업 창. 허용된 엔진만 호출 |
| `editions/` | 개발자 전용 기록기·추가 preload·화면과 배포용 대체 모듈 |
| `vendor/` | Android에서 명시적으로 가져온 조회·자동 작업·계정 스냅샷과 해시 |
| `scripts/`, `test/` | 준비·빌드·원본 동기화·합성 검사·소스 묶음 생성 |

## 실행 경로

관리 UI → 제한된 IPC → 주 프로세스 정책/기록 → 전용 사이트 창 → 기존 사이트 처리기 → 관찰한 완료 근거 순서다. 원격 페이지가 관리 IPC를 호출하거나 새 예약을 만들 수 없다. 관리 IPC는 정확한 관리 창·최상위 프레임·로컬 URL을 모두 검사한다.

일반 수동 창과 자동 작업 창은 사이트별 전용 프로필을 공유한다. 수동 창을 조작 중이면 같은 사이트 자동 작업을 양보한다. 후보 계정 검증은 별도 비영속 프로필에서 수행하며 기존 로그인만으로 후보가 맞다고 판정하지 않는다. 새 계정이 검증·암호화 저장된 뒤 자동 복구를 허용한 경우 작업 프로필을 별도로 확인하고 목록을 갱신한다.

팝업은 검토된 부모와 목적지만 허용한다. 원격 창은 Node 없음, sandbox·contextIsolation·webSecurity 켜짐, webview 차단을 유지한다. 로그인 직전의 제출 권한은 새 문서로 넘기지 않는다. 제출 후 결과 읽기는 새 문서의 로딩이 끝나면 URL·세대를 다시 캡처한다.

## 조정과 저장

한 조정기가 입장 기한, 닥터라운지, 한미 준비 확인, 일반 작업을 처리한다. 이미 전송한 요청의 확인은 마친 뒤 양보한다. 새 날짜·절전·종료로 놓친 작업을 무조건 몰아서 실행하지 않는다. D26의 당일 닥터빌 미입장 복구는 현재 사이트가 확인한 새 실행 기회에 한정한다.

| 파일 | 보관 내용·주의점 |
|---|---|
| `state-v1.json` | 기본 중지, 실행 epoch, 제출 전 예약/시도/불확실 잠금 |
| `catalog-v1.json` | 선택 사이트와 날짜별 안전한 강의 결과 |
| `workflows-v1.json` | 기능별 기본 꺼짐, 당일 확인·예약·이력 |
| `pc-terms-v1.json` | 약관 버전·동의 여부·동의 시각. 기존 설정 및 계정 저장소와 분리 |
| `doctorville-quiz-answer-v1.json` | 당일 퀴즈 확인 날짜·시각과 정답 번호. 누락·손상돼도 설정과 예약을 초기화하지 않음 |
| `credentials-v1.json` | 앱 ID·사이트에 연결한 DPAPI 암호문과 동의. 평문 없음 |
| `credential-attempts-v1.json` | 시각·고정 상태·거절 잠금. 최근15분·당일 제한 유지 |
| `developer-diagnostics-v1.json` | 개발자용에서 사용자가 켠 동안만 제한된 로컬 기록 |
| `browser/` | 해당 에디션의 브라우저 저장소. 다른 기기나 개인 브라우저에서 복사하지 않음 |

사용자 데이터는 `%APPDATA%/DoctorGleanPC-Developer` 또는 `%APPDATA%/DoctorGleanPC`에 있다. 이름·앱 ID·partition을 임의 변경하면 기존 자료를 잃은 것처럼 보일 수 있으므로 호환 변경으로 다룬다. 원자적 쓰기·검증 실패 때 자동 동작을 막으며 잘못된 파일을 자동 초기화하지 않는다.

## 결과와 진단

조회 완료 범위, 로그인 필요, 연결 실패를 구분한다. 세션 flush는 로그인 증거가 아니다. 출석·퀴즈의 최근 완료 증거를 보완적으로 사용하되 더 늦은 로그인 실패를 우선한다. 계정 저장은 별도 검증 결과이며 작업 프로필 로그인·강의 조회와 구분한다.

계정 진단에는 단계, 고정 상태, 문서 버전, 허용 origin 여부, 로그인 폼 여부, 로그인/로그아웃 표시 여부, 차단 개수와 소요 시간만 남긴다. URL·계정값·쿠키·토큰·HTML·정답은 남기지 않는다. 로그인 버튼 전달도 실제 인증 요청·서버 인증 성공과 구분한다. v8의 PC 전용 credential-page-state는 검토한 제공자 입력 형식 안내를 읽기만 한다. 디톡스의 안정된 POST 결과는 고정 보호 목록의1회 GET으로 확인하며 POST를 재전송하지 않는다. Network 관찰은 알려진 닥터빌·디톡스·후다닥 인증 경로의 개수·HTTP 상태만 보관하고 본문·헤더·콘솔 원문은 보관하지 않는다. 반복 관찰은 합치고 초기 probe/fill을 보존한다.

작업 중인 v10에는 PC 전용 `credential-session*.js`가 있다. 닥플의 기존 출석 calendar GET을 읽기 전용으로 사용하고 서버 응답·문서·현재 토큰·한국 날짜를 함께 확인한다. 쿠키값은 페이지 closure에만 두고 반환·기록하지 않는다. 정해진 요청은1회이며 실패·교체된 증거로 재제출하지 않는다. 이 확인으로 이미 인증된 작업 페이지를 불필요하게 로그인시키지 않는다. 복구 후 같은 에디션·사이트 프로필을 flush한 뒤 작업 창을 닫는다.

`doctorville-quiz-page.js`는 원래 퀴즈 탐색이 PC 중복 링크에서 멈출 때만 쓰는 보완 판독이다. 날짜와 제품명을 확인하고 같은 제품의 관찰된 링크만 사용한다. fragment·표준 추적 인자 외의 차이, 서로 다른 제품은 모호성으로 남긴다. 원본 함수를 실행하거나 제품 ID·API·정답을 추측하지 않는다.

## 엔진 스냅샷

원본은 Android v0.7.113이다. 이 저장소에 Android 제품을 합치지 않는다. 일반 PC 개발에 Android 원본은 필요 없다. 갱신할 때만 관리자가 읽기 전용 Android 경로를 지정한다.

```sh
node scripts/sync-engine.mjs /path/to/webinar-android
node scripts/sync-automation.mjs /path/to/webinar-android
node scripts/sync-credentials.mjs /path/to/webinar-android
```

`vendor/*/manifest.json`의 출처·SHA, 생성물 변경과 관련 회귀 검사를 함께 검토한다. `vendor/`만 손으로 고치거나 PC 변경 때문에 Android 원본의 제품 코드·APK·릴리스를 변경하지 않는다.

디톡스의 PC 전용 판독은 공개 CSS로 확인한 닫힌 프로필 상자의 정확한 로그아웃 요소와 안전한 목적지/원래 함수 참조를 읽는다. 후보 계정은 실제 요청/정상 응답과 보호 목록 재확인이 함께 필요하다. 원래 함수·접근자를 호출하거나 메뉴/로그아웃을 클릭하지 않는다. 작업 프로필·수동 세션의 읽기 전용 판독도 같은 범위에 묶는다. 수동 목록 열기 실패의1회 로그인 GET 대체는 고정 URL에만 적용하며 중단된 정상 이동이나 다른 사이트에는 적용하지 않는다.
