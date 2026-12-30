[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/docs/tour.md) · [정식판 / Stable v0.9.0](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v0.9.0)

## OMDC v1.0.0-rc.1 · Windows x64 출시 후보

**[ZIP 다운로드 / Download ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.1/OMDC-1.0.0-rc.1-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.1/OMDC-1.0.0-rc.1-windows-x64.zip.sha256)

ZIP SHA-256  `08839b3b761f135a8c60df65717aa337adc344a7e584b181f379dba9b2317d96`

정식 출시 전에 새 업무 흐름을 시험해 볼 수 있는 버전입니다. 앱의 업데이트 확인은 사전 릴리스를 제외하므로 위 링크에서 직접 받으세요.

### v0.9.0 이후 달라진 점

- **대표실**에서 지연·승인 대기·CI 문제를 모아 보고, 과거 업무 흐름을 다시 볼 수 있습니다. 재시작하면 보내지 않은 초안을 확인할 수 있습니다.
- **AI 팀**의 일일 호출 한도를 프로젝트별로 정합니다. 독립 QA에 필요한 호출을 확보하고, AI가 제안한 규칙은 근거를 검토한 뒤 다음 업무에 공유할 수 있습니다.
- **검증과 승인**에 Python·Rust 검사와 가상 API를 이용한 정적 화면 검사를 추가했습니다. 원본 반영과 GitHub 푸시 전에 승인한 보고서와 대상이 여전히 일치하는지 확인합니다.
- **CLI·MCP**에서 파일 이동·삭제와 검사 결과를 조회할 수 있습니다. 응답이 끊겼다면 재시도 전에 해당 업무의 접수 여부부터 확인하세요. 접수 기록은 실행 성공을 보장하지 않습니다.

### 설치와 업데이트

1. 기존 ZIP 사용자는 OMDC를 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 아래의 업무 DB와 부속 파일, 필요한 작업본을 백업하세요. 인증 폴더 `codex-home`은 제외하세요. 일반 모드는 이전 버전과 같은 데이터를 사용합니다.
2. 체크섬을 확인하고 **ZIP 전체를 새 폴더**에 푸세요. [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)가 필요합니다. 실행 파일은 미서명 상태여서 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 연습하려면 해당 폴더에서 `.\omdc.exe --demo`를 실행하세요. 일반 모드는 **omdc.exe**를 더블클릭합니다. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요하며, 지시와 허용한 자료가 OpenAI에 전송되고 계정 사용량이 발생할 수 있습니다. 개발 업무에는 Git이 필요합니다.
4. 기존 [외부 AI 연동](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/docs/agent-tools.md) 사용자는 **전역 설정 → 외부 AI 연동**에서 스킬과 MCP 경로를 새 위치에 맞추고 Codex를 다시 시작하세요.

**검증 범위** — [이전 실사용 검증](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/docs/verification-0-15-0.md)에서 비교한 세 업무는 독립 QA를 통과했습니다. 별도의 두 모듈 통합 실험은 첫 QA 뒤 호출 한도에서 중단됐습니다. 새 PC의 최초 로그인과 실제 외부 GitHub 푸시·Actions 연동은 이 실험의 검증 범위에 포함되지 않았습니다.

## English

This **Windows x64 release candidate** has a Korean interface. Use the direct downloads above. The in-app update check skips prereleases.

Since v0.9.0, the owner dashboard brings together stalled tasks, pending approvals and CI issues. Replay a workflow, recover unsent drafts and set a daily limit for team calls. Review suggested project rules, opt into Python or Rust checks and compare selected static pages with simulated APIs. OMDC rechecks the approved report and target before applying or pushing. CLI and MCP clients can inspect moved or deleted files, test evidence and saved receipts after an interrupted response.

1. Close OMDC. Back up the database, companion files and work copies in `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude `codex-home`. Normal mode shares that data with earlier ZIP installations.
2. Check the SHA-256, extract **all files into a new folder** and launch **omdc.exe**. WebView2 is required. Windows may warn about the unsigned executable. Try `.\omdc.exe --demo` for a temporary workspace without sign-in.
3. Live AI work requires a supported Codex installation and sign-in. OMDC sends instructions and permitted materials to OpenAI and may use your account quota. Development tasks require Git. If you use external AI, update the skill and MCP path in OMDC and restart Codex.

**Verification scope.** Three earlier live comparison tasks passed independent review. A separate two-module trial reached its call limit after the first QA review. That trial did not cover first-time sign-in on a new PC or a push to an external GitHub repository with live Actions.

[Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/CHANGELOG.md) · [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/SECURITY.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.1/THIRD_PARTY_NOTICES.md)
