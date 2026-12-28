# Oh My Dev Company v0.8.0

[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/docs/tour.md) · [변경 이력](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/CHANGELOG.md)

## 한국어

**첫 업무 지시부터 완료 기준을 정할 수 있습니다.** 자동 보완을 허용하면 미달한 조건을 기술이사가 검토하고 담당자가 수정한 뒤 독립 QA가 전체 기준을 다시 확인합니다.

- **목표 추적**에서 완료 기준을 최대 6개, 추가 실행 한도를 1~5회로 정합니다. 후속 지시와 자동 보완이 이 한도를 함께 사용합니다. [설정과 중단 방법](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/docs/goal-mode.md)
- **자동 보완**은 기본으로 꺼져 있습니다. 실제 자동 배정 업무에서 실행할 때마다 선택합니다. 같은 실패가 반복되거나 근거가 부족하면 멈춥니다. 이번 실행에는 프로젝트 호출 한도와 30분 제한이 적용됩니다.
- **업무 흐름**에서 보완 사유와 변경 파일, 검사 결과를 확인합니다. 목표에 도달해도 원본 반영, GitHub 푸시와 업무 완료는 대표가 직접 결정합니다.
- **CLI·MCP와 Codex 스킬**에서 목표 초안, 공유한 기준, 진행 상황과 보완 이력을 다룹니다. **권한 변경**으로 기존 클라이언트도 업무 완료와 완료 취소를 요청할 수 없습니다. [명령과 권한](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/docs/agent-tools.md)

### Windows x64 설치와 업데이트

1. 기존 ZIP 사용자는 앱을 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 백업하세요.
2. **Assets**에서 `OMDC-0.8.0-windows-x64.zip`과 같은 이름의 `.sha256` 파일을 받아 체크섬을 확인하세요. ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 체험하려면 해당 폴더에서 `.\omdc.exe --demo`를 실행하세요. 실제 AI 작업에는 지원하는 Codex 앱과 로그인이 필요합니다. 지시와 허용한 자료는 OpenAI로 전송되며 계정 사용량이 발생할 수 있습니다. [데이터 전송 범위](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/SECURITY.md#know-what-leaves-the-pc)

## English

**Set acceptance criteria before the first run.** For each live, automatically assigned task, you can allow the director to revise the plan after a failed check. The developer works in the isolated copy and independent QA checks the full set of criteria again.

- Track up to six criteria. Follow-ups and repairs share a budget of one to five additional attempts. Automatic repairs default to off. They stop on uncertain evidence, repeated failures, the call limit or the 30-minute deadline.
- Review changes and evidence in the workflow. Applying changes, pushing to GitHub and closing tasks still require your decision.
- Draft goals, read shared criteria and follow repair history using the CLI, MCP or Codex skill. **Permission change** applies to older clients too. Only the desktop owner can complete or reopen tasks.

### Windows x64

Close the previous version and back up the data folder above. Download the Windows ZIP and its SHA-256 file from **Assets**. Verify the checksum, extract the entire ZIP to a new folder and launch **omdc.exe**. Windows may warn about unsigned software. Run `.\omdc.exe --demo` to try the Korean interface without signing in. Live work sends approved material to OpenAI and may count toward account usage.

[Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/SECURITY.md) · [Verification and limitations](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.8.0/docs/verification-0-8-0.md)
