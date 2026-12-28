# Oh My Dev Company v0.6.0-alpha.2

**Windows x64 · 한국어 화면 · MIT**

[English](#english) · [설치 방법](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/README.ko.md#windows에서-실행하기) · [화면 둘러보기](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/docs/tour.md) · [변경 이력](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/CHANGELOG.md)

## 한국어

**Codex 앱 `26.1218.6710.0`을 설치한 뒤 호환성 안내로 막혔다면** OMDC를 업데이트하고 **전역 설정 → AI 연동**을 여세요. 설치본 검증이 끝나면 **연결 확인**을 눌러 계정과 모델을 확인하세요. 처음이라면 **ChatGPT로 로그인**을 선택하세요. 이번 버전은 해당 Windows x64 Store 앱에 포함된 CLI `0.180.0-alpha.5.1`을 지원합니다. 실행 파일은 [검증된 빌드 목록](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/apps/server/codexBuilds.ts)과 대조합니다.

### 0.5에서 달라진 점

- **한 업무를 여러 채널에서 처리합니다.** 예를 들어 설문 도메인의 개발자가 기능을 만들고 품질 관리 도메인이 검토하면 두 채널에서 같은 업무와 보고서를 볼 수 있습니다. 참여할 도메인마다 **AI 맥락 공유 허용**을 켜세요. 파일과 도구 권한은 따로 관리합니다.
- **업무 흐름에서 인계 과정을 확인합니다.** 노드를 누르면 담당 직원과 도메인, 채널, 선행 작업과 결과가 보입니다. 검토자가 요청한 보완과 재검증 이력을 다시 살펴볼 수 있습니다.
- **원본 반영과 GitHub 푸시를 승인합니다.** 기존 GitHub CLI 계정으로 **프로젝트 설정 → GitHub · Actions**를 연결하세요. 원본 반영만 승인하면 푸시하지 않습니다. 한 커밋에 두 작업을 함께 승인할 수도 있습니다.
- **푸시한 커밋의 검사 결과를 확인합니다.** 대상별 GitHub Actions 실행과 필수 작업 결과를 업무에서 확인하세요. 코드나 테스트 문제는 기술이사에게 보완을 요청할 수 있습니다. 조건을 충족한 업무에서 보완을 한 번 자동 시작하도록 허용하면 표시된 자료를 OpenAI에 다시 보냅니다. 새 커밋에는 새 승인이 필요합니다.

GitHub 연결과 자동 보완은 기본으로 꺼져 있습니다. 푸시가 배포를 시작할 수 있으므로 워크플로와 외부 배포 설정을 직접 확인하세요. [GitHub 설정, 승인과 장애 복구](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/docs/github-delivery.md)

### 설치와 업데이트

1. 기존 앱을 닫으세요. 이전 ZIP을 사용했다면 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 백업하세요.
2. **Assets**의 **OMDC-0.6.0-alpha.2-windows-x64.zip**과 `.sha256`을 받아 체크섬을 확인하세요. ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 실행 파일은 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 0.5에서 처음 업데이트할 때 앱이 기존 DB를 백업하고 새 형식으로 전환합니다. 소속이 없던 채널은 공유가 꺼진 새 **기본** 도메인으로 이동합니다. 채널 ID와 업무 기록은 유지됩니다.

로그인 없이 체험하려면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 모의 업무는 AI를 호출하거나 원본을 바꾸거나 GitHub로 푸시하지 않습니다. 실제 AI 기능에는 지원하는 Codex와 로그인이 필요합니다. [전송 자료와 계정 사용량](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/SECURITY.md#know-what-leaves-the-pc)을 확인하세요.

## English

**Windows x64 · Korean interface · MIT**

If a Store update to **Codex `26.1218.6710.0`** blocked live AI, install this release and open **전역 설정 → AI 연동**. After local verification, select **연결 확인** to check the account and models, or **ChatGPT로 로그인** to sign in for the first time. This release recognizes the [reviewed CLI build](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/apps/server/codexBuilds.ts) `0.180.0-alpha.5.1` included with that app.

### Changes since 0.5

- **Share one task across channels.** Allow context sharing for the participating domains. A developer and a reviewer in different channels can open the same task and report. File and tool permissions remain separate.
- **Follow handoffs.** Select a workflow node to inspect the employee, domain, channel, dependencies and results. Replay the review and any revisions.
- **Approve local changes and GitHub pushes.** Connect your existing GitHub CLI account in project settings. Local approval alone does not authorize a push. You can explicitly approve both actions for the same commit.
- **Track Actions in the task.** Check the workflow and required jobs for the approved commit on each target. For a code defect or test failure, ask the director for a correction. Eligible tasks can opt into one automatic correction round, which resends the listed materials to OpenAI. The new commit requires fresh approval.

GitHub delivery and automatic corrections start disabled. Check workflow and external deployment settings yourself before approving a push. [GitHub setup and recovery in Korean](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/docs/github-delivery.md)

### Install or upgrade

1. Close the previous app. If upgrading a ZIP build, back up `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`.
2. Under **Assets**, download **OMDC-0.6.0-alpha.2-windows-x64.zip** and verify its checksum against the `.sha256` file. Extract the entire ZIP into a new folder and run **omdc.exe**. The executable is unsigned and Windows may display a warning.
3. On first launch after upgrading from 0.5, OMDC backs up the database and migrates channels without a domain to a new Default domain with sharing off. Channel IDs and task history are preserved.

### Try the demo

Run `.\omdc.exe --demo` in the extracted folder. The demo needs no login, makes no AI calls and cannot change the original repository or push to GitHub. Live AI requires a compatible Codex installation and sign-in. Review [data sharing and account usage](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.2/SECURITY.md#know-what-leaves-the-pc) before starting.
