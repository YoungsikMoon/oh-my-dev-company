[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/docs/tour.md)

## OMDC v1.0.0 · Windows x64 정식판

**[ZIP 다운로드 / Download ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip.sha256)

ZIP SHA-256 `b8179eca910805234f65045dc391a07140712908f08ccf8adf838049076fb4b2`

첫 업무는 원하는 결과를 한 문장으로 설명해 보세요. AI 기술이사와 대화해 실행할 지시를 확정하고, 직원들의 분업과 검토를 한 화면에서 따라갈 수 있습니다. 원본 반영, GitHub 푸시, 업무 완료는 대표가 결정합니다.

### v0.9.0 이후 달라진 점

- **첫 실행** — 새 대표실에서 로그인 없이 예시 프로젝트를 열거나 업무 지시를 연습할 수 있습니다. 프로젝트를 등록하면 기본 도메인과 일반 업무 채널로 시작합니다.
- **대화와 파일** — 이미지와 문서를 함께 첨부하고 전송할 내용을 확인하세요. 긴 대화의 입력 지연을 줄였습니다. 전송 도중 응답이 끊기면 저장 여부부터 확인합니다.
- **검토와 완료** — 업무 현황에서 내 결정이 필요한 항목을 찾고, 최종 보고에서 결론과 남은 위험을 먼저 확인하세요. 검토를 마치면 **업무 완료**를 누르세요.
- **외부 AI 연동** — CLI와 MCP에서 프로젝트별 현황을 조회할 수 있습니다. 병렬 업무가 보류되면 아직 보내지 않은 작업 요청도 멈춥니다.

### 설치와 업데이트

1. 기존 ZIP 사용자는 OMDC를 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`의 업무 DB, 부속 파일과 필요한 작업본을 백업하세요. 인증 폴더 `codex-home`은 제외하세요. 새 ZIP도 기존 데이터 경로를 사용합니다.
2. 체크섬을 확인하고 **ZIP 전체를 새 폴더**에 푼 다음 **omdc.exe**를 여세요. [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)가 필요합니다. 실행 파일은 미서명 상태여서 Windows 경고가 표시될 수 있습니다.
3. 처음이라면 **예시 프로젝트 열기**를 선택하세요. 기존 대표실에서는 압축을 푼 폴더에서 `.\omdc.exe --demo`로 체험할 수 있습니다. 데모에서는 실제 AI 호출, 원본 변경과 GitHub 반영이 차단됩니다.
4. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요합니다. 지시와 허용한 자료가 OpenAI에 전송되며 계정 사용량이 발생할 수 있습니다. 개발 업무에는 Git이 필요합니다. [외부 AI 연동](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/docs/agent-tools.md)을 사용한다면 스킬과 MCP 경로를 새 폴더에 맞추고 Codex를 다시 시작하세요.

## English

OMDC’s first stable release runs on Windows x64 and has a Korean interface. Discuss a task with the AI director, confirm the plan and follow handoffs across domains. You control local changes, GitHub delivery and task completion.

### Since v0.9.0

- Start with an empty office or open a sample project in a separate window. Practice drafting a task without an account.
- Review images and documents together before sharing them. Long conversations are more responsive. If delivery is interrupted, check whether the message was saved before retrying.
- Find tasks awaiting your decision and review the conclusion and remaining risks in the final report. Choose **업무 완료** to close a task.
- Scope CLI and MCP status queries to one project. A hold on parallel work now stops queued requests from being sent.

### Install or upgrade

1. Close OMDC. Back up the database, companion files and work copies in `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude `codex-home`. Normal mode reuses the existing ZIP installation’s data.
2. Check the SHA-256, extract **all files into a new folder** and launch **omdc.exe**. WebView2 is required. Windows may warn about the unsigned executable.
3. Choose **예시 프로젝트 열기** on the welcome screen or run `.\omdc.exe --demo`. The demo disables live AI calls, changes to original files and GitHub delivery.
4. Live AI work requires a supported Codex installation and sign-in. Instructions and permitted materials go to OpenAI and may use your account quota. Development tasks require Git. If you use external AI, update the skill and MCP paths and restart Codex.

[Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/CHANGELOG.md) · [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/SECURITY.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0/THIRD_PARTY_NOTICES.md)
