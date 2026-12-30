[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/docs/tour.md) · [정식판 / Stable v0.9.0](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v0.9.0)

## OMDC v1.0.0-rc.3 · Windows x64 출시 후보

**[ZIP 다운로드 / Download ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.3/OMDC-1.0.0-rc.3-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.3/OMDC-1.0.0-rc.3-windows-x64.zip.sha256)

ZIP SHA-256  `db67ef93a3a927042d6fb96de48e80a54df935bb45590c34d59f7c4c9353dac5`

RC3에서는 대표실에서 검토할 업무를 찾고, 대화와 업무 흐름을 따라가며, 최종 보고에서 결정할 내용을 먼저 확인할 수 있습니다. 앱의 업데이트 확인은 사전 릴리스를 제외하므로 위 링크에서 직접 받으세요.

### RC2 이후 달라진 점

- **대표실**에서 업무가 있는 상태를 먼저 보여 줍니다. 나머지는 **상태 더 보기**로 펼치세요. 업무 목록에서 제목을 더 길게 읽고 **필터 및 정렬**로 담당자와 상태를 선택할 수 있습니다.
- **대화**에서 직접 질문을 보내면 새 메시지로 이동합니다. 위로 스크롤하면 읽던 위치가 유지됩니다. [첨부 자료](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/docs/tour.md#attachments)를 보낼 때는 개수와 종류를 확인한 뒤 **이번 요청에만 OpenAI로 전송**을 선택하세요.
- **업무 흐름**에서 공통 경로는 상단에 한 번만, 채널이 다르면 각 카드에 표시합니다. 작업 제목은 두 줄까지 보입니다. 배율을 눌러 100%로 보거나 작은 창에서 **순서 보기**를 사용하세요.
- **최종 보고**에서 결론, 대표 결정, 미확인 사항을 먼저 확인하고 원문과 근거를 펼쳐 보세요. 검토를 마친 뒤 대표가 **업무 완료**를 누릅니다.

### 설치와 업데이트

1. 기존 ZIP 사용자는 OMDC를 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 아래의 업무 DB와 부속 파일, 필요한 작업본을 백업하세요. 인증 폴더 `codex-home`은 제외하세요. 일반 모드는 이전 버전과 같은 데이터를 사용합니다.
2. 체크섬을 확인하고 **ZIP 전체를 새 폴더**에 푸세요. [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)가 필요합니다. 실행 파일은 미서명 상태여서 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 연습하려면 해당 폴더에서 `.\omdc.exe --demo`를 실행하세요. 일반 모드는 **omdc.exe**를 더블클릭합니다. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요하며, 지시와 허용한 자료가 OpenAI에 전송되고 계정 사용량이 발생할 수 있습니다. 개발 업무에는 Git이 필요합니다.
4. 기존 [외부 AI 연동](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/docs/agent-tools.md) 사용자는 **전역 설정 → 외부 AI 연동**에서 스킬과 MCP 경로를 새 위치에 맞추고 Codex를 다시 시작하세요.

**체험 범위** — 화면 예시는 가상 프로젝트를 사용합니다. 데모에서는 실제 AI 호출, 원본 변경, GitHub 반영이 비활성화됩니다.

## English

This **Windows x64 release candidate** has a Korean interface. Use the direct downloads above. The in-app update check skips prereleases.

### What changed in RC3

- **Find a task.** The sidebar prioritizes statuses with tasks. Use **상태 더 보기** to show the rest and **필터 및 정렬** to filter by assignee or status.
- **Keep your place in chat.** Sending a question brings it into view. Scroll up to keep reading earlier replies. Review the attachment count and types before sharing images, file names and extracted text with OpenAI for a single request.
- **Trace a handoff.** Workflow cards show up to two lines of the title. Shared channel paths appear once in the header. Click the zoom percentage for 100% or select **순서 보기** for a list.
- **Review a result.** Read the conclusion, the decision you need to make and the remaining risks. Expand the original report to inspect the evidence. Choose **업무 완료** when you’re ready to close the task.

### Install or upgrade

1. Close OMDC. Back up the database, companion files and work copies in `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude `codex-home`. Normal mode shares that data with earlier ZIP installations.
2. Check the SHA-256, extract **all files into a new folder** and launch **omdc.exe**. WebView2 is required. Windows may warn about the unsigned executable. Try `.\omdc.exe --demo` for a temporary workspace without sign-in.
3. Live AI work requires a supported Codex installation and sign-in. OMDC sends instructions and permitted materials to OpenAI and may use your account quota. Development tasks require Git. If you use external AI, update the skill and MCP path in OMDC and restart Codex.

**Demo scope.** The screenshots use a sample project. The demo disables live AI calls, changes to your original files and GitHub delivery.

[Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/CHANGELOG.md) · [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/SECURITY.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.3/THIRD_PARTY_NOTICES.md)
