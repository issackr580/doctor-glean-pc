# PC판 현재 인계 — preview.67

현재 공개 배포용과 협업자용 Draft는 **0.1.0-preview.67**입니다. 실행 소스는 `2f967202216a3ffcc07d7b644d777eddf9b97f92`입니다. [일반판](https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-v0.1.0-preview.67) · [개발자용 Draft](https://github.com/issackr580/doctor-glean-pc/releases/tag/untagged-5884fe2228facec1d1fd) · [검증 및 게시 기록](releases/0.1.0-preview.67.md)

[서명 피드](../updates/preview.json)는 일반판과 개발자판 모두 preview.67입니다. Windows x64용 preview.66에서 **설정·도움말 → PC 업데이트 확인**을 누르세요. 일반판은 **다운로드·업데이트**, 개발자판은 **GitHub에서 설치**를 선택합니다. 에디션을 바꾸거나 preview.65 이하에서 설치할 때는 [전체 ZIP](releases/0.1.0-preview.67.md#설치)을 새 폴더에 풉니다.

[자동화 사용 중단 공지](https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-notice-2026-12-23)는 계속 유효합니다.

[사이트 요청 제어와 v161 인수표](PORTING_DIRECTION_V161.md)를 먼저 확인합니다.

## preview.33 이력

| 항목 | 기준 |
|---|---|
| 소스 | `1c762e6842091d08b7d55375fdbc113d9da87ed8` / `pc-source-v0.1.0-preview.33` |
| 배포용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-v0.1.0-preview.33 |
| 개발자용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/untagged-f038b48c19817359e0f9 — 협업자 Draft ID441558216 |
| 피드 | updates/preview.json, 기존 PC Ed25519 고정 공개키 |

[PC-023 실제 조사/차이·이관/API·수용 경계](PORTING_DIRECTION_V156.md)·D32·[v33 기록](releases/0.1.0-preview.33.md)을 따른다. Android v156 문서는 방향/계약의 근거이며 현재 PC/실계정 성공의 증거가 아니다. main ef947fe/preview.32에서 별도 작업본으로 구현했다. 디톡스는 자동입장 전 경계 중단, 계정/조회/수동·저장 true/과거 이력 보존이다. 한미는 시작0/25분·엄격한 새25분 실패에만35분·각90초이며 구+10 slot1을 proof로 쓰지 않는다. 구 key/ID·전송/취소/수동/unknown·회차/receipt를 초기화하지 않는다.

실제 시작 전 snapshot 후 workflows-v1.json 내부schema2로 이관하고 신규 HMP ledger32~34/worker schema를 대조한다. 구 앱은 새 파일을 저장 오류로 거절한다. 되돌릴 때 옛 snapshot으로 최신 소비/unknown/취소를 덮지 않고 자동 작업을 바로 재개하지 않는다. 실제 사용자 Windows APPDATA는 이 클라우드에 없어 여기서 백업 완료를 주장하지 않는다.

종근당 월/일·닥플 LIVE 읽기는 실제 main·정확한 계정/normal 프로필·쿠키 세대·전체 페이지/ID/일정/상태·원래 예산을 공유한다. 실패는 원래 화면1회, stale은 폐기다. 원래 링크 없는 응답으로 URL을 만들지 않는다. 닥플 실제 회원 링크 필드·메디게이트 집계·키메디/기타 API는 검토다. 신규 상태 변경 API/heartbeat/보상 생성은 없다. 숨은 작업 media GET만 제한하고 이미지/캡차/API/POST/수동·입장 화면은 보존한다. 자원 수치의 OS 전체량·실제 재생시간은 null/미측정이다.

Node444·구문·Linux Electron45/Xvfb 합성 HTTPS 조회155·일일30·계정121·입장461·replay136·신청193·업데이트23, Electron 전체1119개·최종 Windows resources/app의 Linux 관리 창 개발자155/배포141·에디션 데이터 분리·깨끗한 소스252파일·의존성/Node444/구문 재현·같은 에디션20~32의 실제 ZIP runtime·전체 app 패치 교체26경우. 고정 입력 SHA `22a1d08ad9f6fdab81ed79f4bf218c0cf0536c776f84f8e7d7debcd36600d32d` 전후 일치.12서버 자산 전체·독립 공개/404와 실제 서버 패치 서명/28선택을 확인했다. [수동 runner](https://github.com/issackr580/doctor-glean-pc/actions/runs/43006603342)는 고정 소스/로컬 파일 해시 대조 뒤 빈 Draft에만 업로드했고 배포용만 공개했다. 임시 workflow는 제거했다. 기존 서명/업데이터·에디션/프로필·선택/동의/중지·원장은 유지하며 모바일/vendor·과거 릴리스는 변경하지 않았다.

실제 확인은 익명 종근당 월/일 JSON 계약까지다. Windows/DPAPI·회원 API/로그인/강의 입장/재생/출석/보상·버튼 설치와 같은 기간 OS 전송량/성공률은 별도 미확인이다. 합성 성공/창 생존을 실제 시청·절감률로 확대하지 않는다. 아래 인계는 과거 실행 기준이다.

## 이전 v32 인계 (역사적 기준)

# PC판 과거 인계 — preview.32

| 항목 | 기준 |
|---|---|
| 소스 | `ccfdbb4922d4c146468a7353c87c05ee883d027f` / `pc-source-v0.1.0-preview.32` |
| 배포용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-v0.1.0-preview.32 |
| 개발자용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/untagged-d9c5dc40971182a3fc2e — 협업자 Draft ID441412790 |
| 피드 | updates/preview.json, 기존 PC Ed25519 고정 공개키 |

[PC-022](NOV11_ENTRY_REVIEW.md)·D31·[v32 기록](releases/0.1.0-preview.32.md)을 따른다. 사용자 Windows v31 평일 실패와 합성 반례는 별개다. 닥터빌의 굵은 분류/강연자와 제목을 분리하고, 메디게이트 신청완료 카드의 관측된 단일 공식 상세를 다시 읽는다. 같은 일정 실패의 준비 간격은 먼 미래5분/시작10분 안1분이며 새 일정은 즉시 확인한다. 정시 실행·기존 소비/취소/unknown·D26 복구는 유지한다. 경고는 원문 없이 같은 문서의 명시적 장애만 기존 계정 복구로 전달하고 내장 프레임·문서 교체·dispatch 이후에는 재사용하지 않는다. 제한된 추가 카운터는 개발자 journal에만 남는다.

Node396·구문·Linux Electron45/Xvfb 합성 HTTPS 조회155·일일30·계정121·입장437·replay136·신청193·업데이트23, Electron 전체1095개. 최종 Windows resources/app의 Linux 관리 창 개발자155/배포141·에디션 데이터 분리·깨끗한 소스240파일·의존성/Node396/구문 재현. 같은 에디션20~31의 실제 ZIP runtime·전체 app 패치 교체24경우. 입력 SHA `64c8fd53226faf5ac0a1d5328491caedef22db5176b5552bf508cab0937a1775` 전후 일치.12서버 자산 전체 검증·독립 공개/404와 실제 서버 패치 서명/26선택을 확인했고 임시 수동 workflow는 제거했다. 기존 서명/업데이트·설정·계정·저장 형식·예약 key/실행/회차는 유지한다. 모바일/vendor·이전 릴리스는 변경하지 않았다. 디톡스 실제 상세 누락 원인, Windows/DPAPI·실계정 입장/시청/보상·버튼 설치는 별도 확인이다.

## 이전 v31 인계 (역사적 기준)

# PC판 현재 인계 — preview.31

| 항목 | 기준 |
|---|---|
| 제품 | Windows PC 전용, Electron45.0.0 / Node24/npm11 |
| 실행판 | 0.1.0-preview.31 |
| 실행 소스 | 8678d498b62abeb750c1166c43ad081742b8ea72 / pc-source-v0.1.0-preview.31 |
| 배포용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/pc-v0.1.0-preview.31 |
| 개발자용 | https://github.com/issackr580/doctor-glean-pc/releases/tag/untagged-a27ff258b377eab34f98 — 관리자·쓰기 권한 collaborator Draft, ID436838597 |
| 피드 | updates/preview.json, 고정 PC Ed25519 공개키·실제 서버 패치 메타데이터 |

[PC-020](STATUS.md)·D30·[ID 이식 조사/지원 화면/저장 호환](PORTING_ID_V148.md)·[수용표](PORTING_ID_V148_ACCEPTANCE.json)·[v31 기록](releases/0.1.0-preview.31.md)을 읽는다. 실제 main bcc976a/preview.30의 별도 작업본에서 구현했고 [PR75](https://github.com/issackr580/doctor-glean-pc/pull/75)로 병합했다. 첨부 참고 코드나 과거 모바일 문서로 PC 구현을 추정하지 않았다.

닥터빌·키메디·메디게이트·후다닥·닥플·한미는 관측된 site+namespace+공식 ID를 수집→예약→목록/상세→입장 직전까지 전달한다. 같은 ID는 제목 변경을 허용하고 다른 ID는 별개다. 날짜/회차·시작·신청/종료·버튼·로그인/보안·원래 기한은 별도다. HMP goDetail은 원래 화면의 보이는 단일 숫자 리터럴만 읽고 실행/eval하지 않는다. ID로 detail/player URL을 만들지 않는다. 인터엠디·블루팜·디톡스는 기존 legacy다.

기존 단일 예약 key에만 ID 별칭을 붙인다. 실행/로그·시도/취소/수동/unknown·회차/일정/receipt를 재키잉/초기화하지 않는다. 같은 ID의 복수 옛 key는 새 조회 전 재시작에도 추가 실행을 막는다. 기존 원자적 ledger/workflow 저장 성공 뒤 같은 worker·계정/선택 epoch·격리 문서 nonce·원래 카드/버튼/root를 다시 확인한다. 저장 실패0클릭·불확실 재전송0회다. 기능/사이트 기본 선택과 Windows DPAPI/에디션·사이트 세션은 유지하며 모바일 인증/키/암호문·APK를 복사하지 않았다.

46계약/320항목을 실제 PC 정책 어댑터로 검사했다. 기존 PC legacy 키가 모바일과 달라 reference DTO의 새 ID 없는 출력만 투영하고 pcKey를 함께 제공한다. Node393·구문·Linux Electron45/Xvfb 합성 HTTPS 조회115·일일30·계정121·입장402·replay136·신청193·업데이트23, Electron 전체1020개와 최종 Windows resources/app의 Linux 관리 창 개발자115/배포101·에디션 데이터 분리·깨끗한 소스234파일·의존성/Node393/구문 재현·같은 에디션20~30의 실제 ZIP runtime·전체 app 패치 교체22경우를 확인했다. 고정 입력 SHA `7e1b10e6d1486b8f00fe488eb25afb6403b4ff52f3f269b2f49f2865e4b65ea3` 전후 일치. [소유자 수동 runner](https://github.com/issackr580/doctor-glean-pc/actions/runs/42269812067) 뒤12자산 재다운로드·서버 SHA/체크섬·ZIP 전체·독립 공개/404 경계를 확인했다. 배포용만 공개하고 개발자용은 Draft다. 서명 피드와 실제 서버 ZIP을 검증한 뒤 문서/피드를 별도 PR로 반영하고 임시 workflow를 제거한다.

앱의 첫 시작 시 로컬 JSON을 복구 전에 같은 에디션의 identity-state-snapshots에 불투명 백업한다. 사용자 Windows APPDATA는 클라우드에 없어 이 작업에서 백업했다고 주장하지 않는다. 되돌릴 때 자동 작업을 중지하고 더 새로운 소비/unknown/취소 기록을 유지해야 한다. v30 저장소의 선택적 필드 read/write 호환만 합성으로 확인했으며 v30은 새 ID 실행 정책을 이해하지 못한다. 되돌린 뒤 옛 자동 작업을 바로 재개하지 않는다. 자동 상태 복원/소비 리셋 API는 없다.

실제 Windows/DPAPI·회원 DOM/로그인·강의 입장/시청/출석/보상·알림/절전/복귀/재부팅·사용자 GitHub 로그인/버튼 설치는 별도 미확인이다. 기존 PC에는 장기 시청/디톡스180초+완료·월간 서로다른3강의/메디게이트 native 집계 재시도 proof가 없어 완료로 표시하지 않는다. 클릭/이동은 시청·적립 증거가 아니다. 기존 D26 일정 보정/당일 미입장 복구와 반복 슬롯은 유지한다.

실행 소스/검증 보고는 위의 고정 소스 기준이다. 이 인계와 피드는 제품 동작을 바꾸지 않는 후속 커밋이다. 다음 제품 변경은 새 버전으로 하고 RELEASE_PROCESS/UPDATES를 따른다. 서명 개인키·개인 ZIP/로그·계정/쿠키/토큰·Android APK/키는 소스/실행물에 넣지 않는다. Windows Authenticode와 PC 업데이트 서명은 별개다.
