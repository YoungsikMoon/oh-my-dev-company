[한국어](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/README.ko.md) · [English](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/README.md) · [9개 언어 안내 / All guides](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/readme/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/tour.md)

## OMDC v1.3.0 · Windows x64

**[ZIP 다운로드 / Download ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip.sha256)

ZIP SHA-256 `2cfc3724fce89fdbe3b2500908380ab4ed554bfe57f244dd38a5a2d54dff6a5a`

### 달라진 점과 남은 위험을 한눈에 확인하세요

- **대화와 최종 보고**에서 핵심 결론, 검사 결과, 남은 위험과 대표가 결정할 일을 먼저 읽을 수 있습니다. 이전 보고서를 다시 열 때 AI를 호출하지 않으며 원문은 그대로 유지됩니다.
- **코드 변경**에서 파일별 변경 규모와 검사 결과를 확인하세요. 커밋 번호와 원문은 상세에서 볼 수 있습니다.
- **새 업무 지시 → 외부 작업 등록**에서 다른 도구로 마친 작업을 AI 재실행 없이 기록하세요. 제출자가 남긴 자료와 OMDC가 직접 확인한 결과를 구분합니다. 업무는 대표가 검토하고 완료할 때까지 **검토 대기**로 남습니다.
- [CLI와 MCP](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/agent-tools.md)로 외부 작업의 변경 내역, 검사 결과, 측정값 중 필요한 항목만 가져올 수 있습니다.

이전 공개판 v1.1.0에서 바로 업데이트할 수 있습니다. 업무 완료와 원본 반영, GitHub 푸시는 각각 별도로 결정합니다.

### 설치와 업데이트

1. 업데이트 전에 앱을 닫고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 아래의 DB와 부속 파일, 필요한 작업본을 백업하세요. 인증 정보가 들어 있는 `codex-home`은 제외하세요.
2. 체크섬을 확인하고 **ZIP 전체를 새 로컬 폴더**에 푼 뒤 **omdc.exe**를 여세요. `WebView2Loader.dll`을 실행 파일과 같은 폴더에 두세요. WebView2가 필요합니다. 실행 파일에 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. **예시 프로젝트 열기** 또는 `.\omdc.exe --demo`로 로그인 없이 체험하세요. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요합니다. 지시와 허용한 자료가 OpenAI에 전송되며 계정 사용량이 발생할 수 있습니다. 개발 업무에는 Git이 필요합니다.
4. [외부 AI 연동](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/agent-tools.md)을 사용한다면 새 폴더에 맞게 스킬과 MCP 경로를 확인한 뒤 Codex를 다시 시작하세요.

### See what changed and what still needs attention

- **Chat and Final report** lead with the outcome, checks, open risks and decisions. Reopen past reports without another AI call or changes to the original text.
- **Code changes** groups edits by file and shows check results. Expand the details to see commit IDs and the original record.
- Choose **New task → Record external work** to bring in a result from another tool without running AI again. OMDC identifies submitted evidence separately from its own checks. The task stays **Awaiting review** until the owner reviews it and marks it complete.
- Use the [CLI or MCP](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/agent-tools.md) to retrieve only the changes, checks or measurements you need.

You can upgrade directly from v1.1.0. Completing a task, applying changes to the source and pushing to GitHub are separate decisions. [See the English screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/docs/tour-en.md).

### Install or upgrade

1. Before upgrading, close OMDC and back up the database, companion files and work copies under `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude the `codex-home` credentials folder.
2. Verify the checksum, extract the **entire ZIP to a new local folder** and open **omdc.exe**. Keep `WebView2Loader.dll` beside the executable. WebView2 is required. Windows may warn about the unsigned executable.
3. Choose **Open sample project** or run `.\omdc.exe --demo` without signing in. Live AI work requires a supported Codex installation and sign-in. Instructions and approved materials go to OpenAI and may count toward your account quota. Development tasks require Git.
4. If you use external AI tools, check your skill and MCP paths against the new folder and restart Codex.

[Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/CHANGELOG.md) · [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/SECURITY.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.3.0/THIRD_PARTY_NOTICES.md)
