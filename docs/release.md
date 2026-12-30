# OMDC 공개 릴리스 점검

[기여 안내](../CONTRIBUTING.md) · [인수 기준](04-delivery.md) · [의존성 검토와 ZIP 만들기](dependency-review.md) · [릴리스 노트](preview-notes.md) · [0.15.0 미공개 후보 점검](pre-release-0-15-0.md) · [이전 후보](pre-release-0-14-0.md)

## 공개할 변경 확인

- [ ] 이전 공개 태그와 대상 브랜치, 저장소, 작성자와 커미터의 [공개 이메일 설정](https://docs.github.com/en/account-and-profile/concepts/email-addresses)을 확인한다. 개발용 브랜치와 공개용 브랜치를 구분한다면 공개 브랜치에 포함될 커밋과 파일을 각각 검토한다.
- [ ] `git status --short`, `git diff --cached --stat`, `git diff --cached --check`로 검토한 파일만 스테이징했는지 확인한다. 데이터베이스·인증 정보·작업본·로컬 도구는 제외한다. 잠금 파일, SQL, 테스트, 빌드 스크립트, 라이선스와 고지는 유지한다.
- [ ] 공개 화면은 가상 프로젝트로 촬영한다. 사용자 이름, 경로, 업무 내용이나 인증 정보가 보이지 않는지 직접 확인한다. 캡처는 `docs/images/`에 저장하고 README나 해당 가이드에서 상대 링크로 연결한다.
- [ ] 공개할 소스에서 `npm.cmd run public:check`로 파일 경로, 개인 정보 패턴, 이미지 참조·메타데이터와 로컬 이력을 검사한다. 무시되지 않은 신규 파일도 대상이다. [검사 코드](../scripts/public-files.ts)에서 거부한 파일은 필요성과 공개 범위를 먼저 검토한다.
- [ ] `npm.cmd run qa -- scripts/scan-secrets.mjs`로 Git 인덱스와 모든 로컬 참조를 검사한다. 별도 공개용 작업 트리를 검사할 때는 마지막 인수로 해당 저장소의 절대 경로를 지정한다. 공유된 Git 이력에 속한 다른 브랜치도 검사할 수 있다.
- [ ] [보안 안내](../SECURITY.md)의 신고 경로와 저장소의 비밀정보 검사, 푸시 보호, Dependabot 알림 및 Actions 권한을 확인한다.

## 공개 소스에서 재현하기

- 저장소의 전체 이력을 받은 뒤 `npm.cmd run qa -- scripts/upgrade-verify.mjs --public --native`로 v1.0.0-rc.3을 포함한 이전 공개판 10종의 가상 업무를 백업하고 복원한 뒤 재시작을 확인합니다. Rust 도구와 잠금 파일의 의존성이 미리 준비되어야 합니다.
- 웹 빌드 후 `npm.cmd run qa -- scripts/registration-verify.mjs`로 390px과 1440px에서 프로젝트 등록과 채널 선택을 확인합니다. 임시 폴더와 SQLite에 실제로 등록하고 원본 폴더가 비어 있는지 확인합니다. 예시 창 버튼은 브라우저에서 열기 요청까지만 검사합니다. 데스크톱 실행 파일은 별도로 확인하세요.
- 웹 빌드 후 `npm.cmd run qa -- scripts/chat-verify.mjs --screens`로 가상 첨부 자료의 미리보기와 공유 동의를 확인하고, `npm.cmd run qa -- scripts/chat-verify.mjs --native`로 데모에서 이미지와 PDF를 함께 저장하고 다시 여는지 확인합니다. `scripts/workspace-ui-verify.mjs`는 화면 코드에 파일당 500,000바이트 제한을 적용합니다. PDF를 선택할 때만 불러오는 별도 작업기는 잠금 파일의 PDF.js 작업기 크기와 1,300,000바이트 중 작은 값을 한도로 둡니다.
- 출시 후보의 두 모듈만 필요하면 `npm.cmd run qa -- scripts/field-connection.mjs`를 실행합니다. 뒤에 `--stop-after-qa`를 붙이면 첫 검토 후 강제로 호출을 중단했을 때 반려 근거가 보존되는지 검사합니다. 두 검사는 고정 응답을 사용합니다.
- `npm.cmd run qa -- scripts/list-benchmark.mjs current --scale`은 현재 버전의 12,000건 조회를 측정합니다. 과거 성능 비교용 `--paired`, `scenario-benchmark.mjs`와 `--public`을 생략한 버전 이관은 개발 브랜치의 미공개 이력이 있어야 합니다. 공개 저장소만으로는 [로컬 측정](verification-0-15-0.md)의 과거 비교군을 재생할 수 없습니다.

## 버전과 한국어 변경 이력 관리

1. [변경 이력](../CHANGELOG.md) 맨 위에 새 버전을 추가한다. 기존 기록은 유지하고 제목은 `## 0.3.0-alpha.2 (2026-12-23 · 미공개)`, 항목은 `- **기능 이름** 이전 버전에서 달라진 점을 한국어로 설명합니다.` 형식으로 적는다. 예시의 버전과 날짜는 실제 값으로 바꾼다. 공개할 때 실제 공개일과 `공개` 표시를 사용한다.
2. 새 기능을 추가하면 부 버전, 수정만 있으면 패치 버전을 올린다. 같은 버전의 사전 배포는 `-alpha.1`, `-alpha.2`, `-beta.1`, `-rc.1`처럼 구분한다. 정식 버전은 접미사 없이 적는다.
3. `npm.cmd run version:sync`를 실행한다. 첫 항목의 버전이 npm, Rust, Tauri, 잠금 파일, 앱과 AI 클라이언트에 반영된다. 이 명령은 태그를 만들거나 업로드하지 않는다. `npm.cmd run version:check`로 확인한다. 웹 빌드에도 이 검사가 포함된다.
4. 의존성, Rust 도구 모음 또는 빌드 대상이 바뀌었다면 해당 환경에서 `npm.cmd run notices`로 고지문을 다시 만들고 `npm.cmd run notices:check`로 확인한다. 웹과 네이티브 앱을 다시 빌드하고 **전역 설정 → 앱 정보**에서 현재 버전, 한국어 변경 이력, 오픈소스 고지를 확인한다.

## Codex compatibility

1. Verify the installed Windows x64 Store package, executable path, publisher signature, CLI version and SHA-256. Use an empty temporary home for compatibility work. Never copy authentication files into a test.
2. Inspect `codex features list` and the experimental schemas from `codex app-server generate-json-schema --experimental --out <temporary-directory>`. Compare enabled features, methods, event names and isolation fields against [the launcher](../apps/server/codex-process.ts) and [the client](../apps/server/codex.ts).
3. With the application's restricted startup flags, check initialization and configuration in an empty home. Expect the client to stop at the missing login. Check the mock protocol tests, including rejected capabilities and missing isolation evidence. Treat authenticated live service testing as a separate decision requiring an account and usage budget.
4. Update the [reviewed build list](../apps/server/codexBuilds.ts) with the digest and exact CLI version together. Confirm unknown builds still fail closed. After building the native helper, run `npm.cmd run doctor` and `npm.cmd run qa -- --test tests/codex.test.ts tests/codex-diagnostics.test.ts`.

## 검증과 배포

1. [기여 안내](../CONTRIBUTING.md)에 따라 의존성 설치, 서식·타입·Rust 검사와 Windows 전체 테스트를 실행한다. [의존성 검토](dependency-review.md)에 따라 두 npm 의존성 목록과 두 Cargo 잠금 파일을 검사한다. 선택 실행을 생략한 경우 범위를 기록한다.
2. 공개가 승인되면 버전과 날짜, 변경 이력의 공개 표시, 한·영 README와 릴리스 노트의 태그 링크를 맞춘다. `npm.cmd run portable:build`와 `npm.cmd run portable:package`로 공개용 ZIP과 SHA-256 파일을 새로 만든다. 로컬 전용 빌드와 구분하고 이전 패키지를 덮어쓰지 않는다.
3. Windows x64에서 방금 직접 만든 ZIP에 한해 `npm.cmd run release:verify`를 실행한다. 체크섬만으로 출처를 확인할 수 없다. 검사기는 ZIP과 로컬 빌드를 대조하고 포함된 런타임으로 빈 사용자 경로와 잘못된 상위 설정을 검사한다. 새 프로필 두 개에서 `omdc.exe --demo`를 실행해 창 응답, 버전과 예시 업무 표시, 변경 이력, 오픈소스 검색과 정상 종료를 확인한다. 모두 통과하면 [중간 파일을 자동 정리](#빌드-중간-파일-자동-정리)한다.
   - 화면 접근성 자동화가 불가능하면 미검증으로 남긴다. 계정 로그인은 별도 검증 대상이다. 예시 업무의 보고 화면과 고지문 본문은 `npm.cmd run qa -- scripts/workspace-ui-verify.mjs`로 확인한다.
   - `npm.cmd run qa -- scripts/first-run-verify.mjs`로 빈 데모에서 연습 지시의 초안 생성과 취소, 포커스 복귀와 기록이 남지 않는지 확인한다. 기존 버전에서 이관할 때에는 합성 업무로 보고·댓글·실행 이력과 재시작을 점검한다. 실제 대표실 데이터와 키를 사용하지 않는다.
4. 공개할 커밋을 확정하고 배포용 소스와 검증한 파일이 같은지 확인한다. 별도 작업 트리라면 각 트리가 깨끗한 상태에서 `git rev-parse 'HEAD^{tree}'` 결과를 비교한다. 게시 승인을 받은 커밋만 대상 브랜치에 반영한다.
5. [Windows CI](../.github/workflows/windows.yml)에서 해당 SHA의 `audit`과 `verify`가 모두 성공했는지 확인한다. 릴리스 초안의 대상 커밋, 태그, 한·영 안내, ZIP과 체크섬을 대조한다. 실행 파일의 서명 여부와 업데이트 전 백업 방법을 명시한다.
6. 게시 후 태그가 검증한 커밋을 가리키는지 확인한다. 공개 ZIP과 체크섬을 다시 내려받아 로컬 SHA-256과 대조한다. 정식판은 앱의 최신 버전 확인 대상인지도 점검한다.

## 빌드 중간 파일 자동 정리

`release:verify`는 기존 `npm.cmd run qa -- scripts/portable-smoke.mjs --check-isolation`과 같다. 정리 시점은 로컬 ZIP 검증을 통과한 직후다. 기존 검사 명령도 격리 검사 옵션 유무와 관계없이 성공하면 정리한다. 빌드와 패키징만 실행하거나 검증에 실패하면 정리하지 않는다. GitHub 게시는 별도 절차다.

- [정리 스크립트](../scripts/release-cleanup.mjs)는 검증한 작업 트리의 `.runtime/rust-local/target/debug/build`와 `.runtime/portable-target/release/build`만 대상으로 한다. 실행 파일, ZIP과 SHA-256, 백업, 다른 작업 트리와 업무 데이터는 유지한다.
- Cargo 잠금을 얻지 못하거나 경로에 정션이나 링크가 있거나 ZIP보다 새로운 파일이 있으면 해당 폴더를 건너뛴다. 결과와 여유 공간 변화를 로그에서 확인한다. 정리 경고는 검증 결과에 영향을 주지 않는다.
- 다음 빌드는 중간 파일을 다시 생성하므로 시간이 더 걸릴 수 있다. 연속 빌드를 위해 한 번만 보존하려면 PowerShell에서 `cmd.exe /d /c "set OMDC_KEEP_BUILD_CACHE=1&& npm.cmd run release:verify"`를 실행한다.

## Release checklist for maintainers

Review the exact commits and staged files, run the [Windows checks](../CONTRIBUTING.md) and verify the packaged demo in isolation. After approval, check both CI jobs on the intended commit. Match the draft tag, release notes, ZIP and checksum before publishing. Download the published assets and compare their hashes with the verified build.

Run `npm.cmd run release:verify` on the Windows ZIP you built locally. After both demo runs pass, the verifier clears the two Cargo intermediate directories in this checkout. Set `OMDC_KEEP_BUILD_CACHE=1` to retain them for the next build.
