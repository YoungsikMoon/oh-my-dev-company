# Oh My Dev Company v0.6.0-alpha.5

**Windows x64 · 한국어 화면 · MIT**

[English](#english) · [설치 방법](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/README.ko.md#windows에서-실행하기) · [화면 둘러보기](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/docs/tour.md) · [변경 이력](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/CHANGELOG.md)

## 한국어

**자동 배정 중 검토할 파일이 빠지면 AI 기술이사가 배정을 다시 검토합니다.** v0.6.0-alpha.5부터 같은 회차 안에서 한 번 보완할 수 있습니다.

- **검토와 수정 구분** — 여러 담당자가 같은 파일을 읽을 수 있습니다. 한 파일의 수정은 한 명에게만 맡깁니다.
- **자동 보완** — 검토 파일을 빠뜨리거나 한 파일을 두 명에게 수정하도록 배정하면 기술이사가 기존 공유 범위 안에서 계획을 다시 세웁니다. OMDC가 새 배정안을 검증한 뒤 담당자들이 작업을 시작합니다.
- **호출 한도와 독립 검토 유지** — 보완에는 Codex 호출 1회가 추가됩니다. 담당자와 독립 QA에 필요한 호출 횟수를 확보할 수 없거나 새 배정안도 검증에 실패하면 작업을 시작하기 전에 멈추고 이유를 알립니다.
- **보완 이력 확인** — **업무 흐름**에서 **업무 배정**과 **파일 배정 보완**을 각각 열어 처음 배정이 거절된 이유와 수정 결과를 확인하세요.

[설문 복사 안전성 검토 예시](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/docs/images/workflow.jpg)에서는 운영 담당자에게 검토할 파일이 빠졌습니다. [배정을 보완한 뒤](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/docs/images/workflow-detail.jpg) 두 담당자가 같은 `survey.ts`에서 문항과 보기가 복사되는지, 응답과 참여자 정보는 빠지는지 나누어 검토합니다. 독립 QA가 두 결과를 대조합니다.

### 설치와 업데이트

1. ZIP 버전을 사용 중이라면 기존 앱을 닫고 데이터 폴더 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 백업하세요.
2. **Assets**에서 **OMDC-0.6.0-alpha.5-windows-x64.zip**과 함께 제공하는 `.sha256` 파일을 받고 체크섬을 확인하세요. ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 체험하려면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 실제 AI 업무는 지원되는 Codex 앱과 로그인, 프로젝트별 허용이 필요합니다. 업무 내용과 허용한 자료를 OpenAI에 전송하며 자동 보완을 포함해 계정 사용량이 발생할 수 있습니다. [전송 정보와 권한](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/SECURITY.md#know-what-leaves-the-pc)

## English

**The AI technical director can correct an automatic file assignment once in the same round.** Starting in v0.6.0-alpha.5, a missing review file or a conflicting edit assignment can be resolved without submitting the task again. The Windows interface is in Korean.

- **Assign files by role.** Multiple reviewers can read the same file. Only one developer can edit it.
- **Check the revised plan.** The director works within the original sharing permissions. OMDC validates the revised assignments before the team starts.
- **Preserve independent QA.** The correction uses one extra Codex call. If the remaining calls cannot cover the work and independent QA, or if validation fails again, OMDC stops before work begins and explains why.
- **Inspect both attempts.** Open **업무 흐름** (workflow), then select **업무 배정** (initial assignment) and **파일 배정 보완** (correction) to compare the issue and its resolution.

In the [survey review example](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/docs/images/workflow.jpg), the operations specialist initially has no file to review. After the [director corrects the assignment](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/docs/images/workflow-detail.jpg), operations and backend specialists read the same `survey.ts` file to check what the copy includes and excludes. An independent QA reviewer compares their findings.

### Install or upgrade

1. If upgrading a ZIP installation, close OMDC and back up `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`.
2. Download **OMDC-0.6.0-alpha.5-windows-x64.zip** and its matching `.sha256` file from **Assets**. Verify the checksum, extract the entire ZIP to a new folder and run **omdc.exe**. The executable is unsigned and Windows may display a warning.
3. Run `.\omdc.exe --demo` from the extracted folder to try a sample without signing in. Live AI tasks require a supported Codex app, sign-in and project permissions. Task details and approved materials go to OpenAI. Requests, including automatic corrections, can count toward account usage. [Review data sharing](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.5/SECURITY.md#know-what-leaves-the-pc).
