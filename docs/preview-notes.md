# Oh My Dev Company v0.7.1

[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/docs/tour.md) · [변경 이력](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/CHANGELOG.md)

## 한국어

**이제 여러 프로젝트에서 대표의 결정이 필요한 업무를 한곳에서 확인할 수 있습니다.** 첫 보고에서 빠진 조건은 목표로 저장하고 다음 회차에서 다시 검토하세요.

- **대표 확인**에서 결과 대조, 반영 승인, 보고 검토가 필요한 업무를 순서대로 엽니다. 보고를 읽어도 업무가 자동으로 완료되지 않습니다.
- **목표 추적**에서 완료 기준을 최대 6개, 추가 실행을 1~5회로 정합니다. 목표를 담아 지시하면 독립 QA가 확인한 근거와 보완할 점, 미확인 사항을 구분합니다. [사용 방법](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/docs/goal-mode.md)
- **새 업무 지시**에서 요청이 명확하면 초안부터 검토할 수 있습니다. 중요한 조건이 빠지면 기술이사가 질문합니다. 첫 화면에서 로그인 없이 연습할 수도 있습니다.
- **외부 AI 연동**을 처음 공개합니다. CLI, Codex 스킬과 MCP 서버를 포함합니다. 프로젝트별 접근은 기본으로 꺼져 있습니다. **조회만**으로 시작하고, 실제 업무를 맡길 때만 권한을 추가하세요. [권한과 CLI 예시](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/docs/agent-tools.md)

### Windows x64 설치와 업데이트

1. 기존 앱을 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 폴더를 백업하세요.
2. 아래 **Assets**에서 `OMDC-0.7.1-windows-x64.zip`과 같은 이름의 `.sha256` 파일을 받으세요. 체크섬을 확인한 뒤 ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 체험하려면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요합니다. 지시와 허용한 자료가 OpenAI로 전송되며 계정 사용량이 발생할 수 있습니다. [전송 범위](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/SECURITY.md#know-what-leaves-the-pc)

## English

**See which tasks need your decision across projects.** Open the relevant report, change or execution record directly. Reading the report leaves the task open for review.

- Set up to six acceptance criteria and a budget of one to five follow-up rounds. When you include the goal in a live task, QA records evidence, gaps and unverified claims.
- Go straight to an editable draft or discuss the requirements first. Practice with a sample before signing in.
- Connect the bundled CLI, Codex skill and MCP server. Access is off by default. Start with read-only access to a single project. Applying changes to the original and approving a push remain desktop actions.

### Windows x64 installation

Close the previous app and back up `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Download the **Windows x64 ZIP** and its matching **.sha256** file under Assets. Verify the checksum, extract the entire ZIP to a new folder, and open **omdc.exe**. The app is unsigned and the interface is in Korean. Windows may display a warning.

Run `.\omdc.exe --demo` to try the sample without signing in. Live AI work requires a supported Codex installation and sign-in. Instructions and permitted materials go to OpenAI and can count toward account usage. [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.7.1/SECURITY.md)
