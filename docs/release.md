# Source release checks

[한국어 및 영문 릴리스 노트](preview-notes.md) · [외부 구성 요소 검토](dependency-review.md)

## 최초 공개 직전 점검표

- [ ] 공개용 저장소에서 `git rev-list --all --count`가 0이고 `git remote`가 비어 있는지 확인한다. 개발용 Git 이력과 기존 프로젝트의 실제 데이터는 연결하지 않는다.
- [ ] 이 저장소의 작성자와 커미터가 모두 의도한 공개 이름과 [GitHub 비공개 이메일](https://docs.github.com/en/account-and-profile/concepts/email-addresses)을 사용하는지 확인한다. 전역 Git 설정은 유지한다.
- [ ] `git diff --cached --stat`, `git diff --cached --check`와 `git status --short`로 첫 커밋의 파일을 확인한다. 최신 데모 이미지와 MIT 원문, 의존성 고지, SQL, 테스트, 잠금 파일, 워크플로를 포함한다.
- [ ] `npm.cmd run public:check`로 공개 대상 경로, 개인 정보 패턴, 이미지 메타데이터와 로컬 이력을 점검한다. 이 검사는 무시되지 않은 신규 파일도 검사한다. 새 경로가 필요하면 `scripts/public-files.ts`의 대상 목록과 테스트도 검토한다.
- [ ] `npm.cmd run qa -- scripts/scan-secrets.mjs`로 실제 Git 인덱스와 모든 로컬 참조를 검사한다. 최초 공개 전에는 커밋이 없으므로 인덱스만 검사한다. 검사 도구는 고정된 버전을 내려받아 체크섬을 검증한 뒤 로컬에서 실행한다.
- [ ] [기여 안내](../CONTRIBUTING.md)에 따라 새 복사본에서 빌드, 데모, 새 프로젝트 등록, 모의 보고, 전체 Windows 테스트, 데스크톱 테스트와 정리를 확인한다. 의존성 감사와 고지는 [검토 안내](dependency-review.md)를 따른다.
- [ ] 소스와 이미지의 공개 권한, 알려진 제약, 실제 태그 버전, 양쪽 언어의 노트와 날짜를 확인한다. GitHub Releases 본문에 붙여 넣을 때 상대 링크는 실제 공개된 해당 버전의 문서 링크로 바꾼다.
- [ ] 공개 승인을 받은 후에만 변경 기록의 공개 상태와 날짜를 갱신하고 점검을 다시 실행한다. 최초 공개에는 소스만 포함한다.

## 버전과 한국어 변경 이력 관리

1. [변경 이력](../CHANGELOG.md) 맨 위에 새 버전을 추가한다. 기존 기록은 유지하고 제목은 `## 0.3.0-alpha.2 (2026-12-23 · 미공개)`, 항목은 `- **기능 이름** 이전 버전에서 달라진 점을 한국어로 설명합니다.` 형식으로 적는다. 예시의 버전과 날짜는 실제 값으로 바꾼다. 공개할 때 실제 공개일과 `공개` 표시를 사용한다.
2. 새 기능을 추가하면 부 버전, 수정만 있으면 패치 버전을 올린다. 같은 버전의 사전 배포는 `-alpha.1`, `-alpha.2`, `-beta.1`, `-rc.1`처럼 구분한다. 정식 버전은 접미사 없이 적는다.
3. `npm.cmd run version:sync`를 실행한다. 첫 항목의 버전이 npm, Rust, Tauri, 잠금 파일, 앱과 AI 클라이언트에 반영된다. 이 명령은 태그를 만들거나 업로드하지 않는다. `npm.cmd run version:check`로 확인한다. 웹 빌드에도 이 검사가 포함된다.
4. 의존성, Rust 도구 모음 또는 빌드 대상이 바뀌었다면 해당 환경에서 `npm.cmd run notices`로 고지문을 다시 만들고 `npm.cmd run notices:check`로 확인한다. 웹과 네이티브 앱을 다시 빌드하고 **전역 설정 → 앱 정보**에서 현재 버전, 한국어 변경 이력, 오픈소스 고지를 확인한다.

## Local review

- Confirm the version in the npm and Cargo manifests and locks, the Tauri configuration, the client version and the [changelog](../CHANGELOG.md). Keep the changelog marked unreleased until publication.
- Inspect the exact Git tree, author and committer email addresses, and **all history** that would be shared. Run a local secret scanner with redacted output. Check screenshots visually. Only use the simulated demo for images.
- Exclude the sibling data directory, credentials, review copies, local toolchains, build outputs and test fixtures with real data. Never archive a development workspace for release.
- Confirm rights to distribute the source and assets under the [license](../LICENSE). Review [third-party notices](../THIRD_PARTY_NOTICES.md). Binary distribution requires its own review of the components actually shipped.
- In a fresh Windows x64 checkout with its own parent, follow the [demo instructions](../README.md#try-the-demo) and [test instructions](../CONTRIBUTING.md). Verify that stopping the demo removes its temporary workspace. Record any skipped tests.

## Codex compatibility

1. Verify the installed Windows x64 Store package, executable path, publisher signature, CLI version and SHA-256. Use an empty temporary home for compatibility work. Never copy authentication files into a test.
2. Inspect `codex features list` and the experimental schemas from `codex app-server generate-json-schema --experimental --out <temporary-directory>`. Compare enabled features, methods, event names and isolation fields against [the launcher](../apps/server/codex-process.ts) and [the client](../apps/server/codex.ts).
3. With the application's restricted startup flags, check initialization and configuration in an empty home. Expect the client to stop at the missing login. Check the mock protocol tests, including rejected capabilities and missing isolation evidence. Treat authenticated live service testing as a separate decision requiring an account and usage budget.
4. Update the [reviewed build list](../apps/server/codexBuilds.ts) with the digest and exact CLI version together. Confirm unknown builds still fail closed. After building the native helper, run `npm.cmd run doctor` and `npm.cmd run qa -- --test tests/codex.test.ts tests/codex-diagnostics.test.ts`.

## When a GitHub repository exists

- [ ] 대상 계정과 저장소 이름, 공개 범위, 기본 브랜치를 확인한다. 공개 전 검토가 끝난 커밋만 전송한다.
- [ ] [비공개 취약점 신고](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)를 활성화하고 신고 경로와 알림 수신을 확인한다.
- [ ] [비밀정보 검사](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning)와 푸시 보호, Dependabot 알림 및 보안 업데이트를 켠다. 새 알림을 확인한다.
- [ ] Actions 기본 권한을 읽기로 제한한다. Windows CI의 `audit`, `verify`를 실제 실행하고 성공한 검사만 기본 브랜치의 필수 검사로 지정한다.
- [ ] 태그를 만들기 전에 해당 버전의 소스 파일과 릴리스 노트를 다시 대조한다. 설치 프로그램과 실행 파일은 배포 구성 요소 검토를 마친 경우에만 별도 배포한다.

See [Security](../SECURITY.md) for the private reporting channel and [Windows CI](../.github/workflows/windows.yml) for required checks. Confirm the owner, visibility, release date and limits before tagging a source preview.
