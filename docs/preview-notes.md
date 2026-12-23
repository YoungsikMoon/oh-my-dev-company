# Oh My Dev Company v0.4.0-alpha.4

**Windows x64 · 한국어 화면 · MIT**

[English](#english) · [설치 방법](../README.ko.md#windows에서-실행하기) · [화면 둘러보기](tour.md) · [변경 이력](../CHANGELOG.md)

## 한국어

한 업무 안에서 AI 직원에게 일을 맡기고, 검토 과정과 변경 파일을 따라가며, 원본 브랜치에 반영할 내용을 직접 결정해 보세요. 대화에 이미지를 첨부하거나 기술이사에게 다음 업무의 초안을 요청할 수도 있습니다.

### 처음 사용한다면

Windows x64용 ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 로그인 없이 가상 주문 프로젝트를 체험하려면 같은 폴더에서 `.\omdc.exe --demo`를 실행하세요. 모의 실행은 AI를 호출하거나 원본 코드를 변경하지 않습니다.

### 이번 버전의 변경 사항

일부 Windows 환경에서 파일 경로를 확인하지 못해 Vitest 검사가 멈추던 문제를 수정했습니다. 기존 격리 권한을 유지하며 작업본 안에서만 파일을 확인합니다. 배포 전에는 예제 파일로 검사 도구가 작동하는지 먼저 확인합니다.

### 주요 기능

- 앱 이름 옆에 현재 버전이 표시됩니다. 새 버전이 있으면 앱 정보에서 GitHub 다운로드 페이지를 열 수 있습니다.
- 프로젝트 아래에 주문, 배송 같은 도메인을 만들고 각 도메인에 일반 업무, 기능 개발, 결함 관리 채널을 둘 수 있습니다.
- 업무 대화에서 참조한 파일을 열면 관련 행을 함께 표시합니다. 개발 업무에서는 수정 파일과 변경 내용을 원본 반영 전에 검토할 수 있습니다.
- 종료된 업무는 **⋯ → 업무 삭제**에서 삭제합니다. 모든 회차의 대화, 첨부, 보고서, 연결된 지식과 격리 작업본을 함께 정리합니다. 원본에 이미 반영한 변경은 유지합니다.

### 사용 전 확인

한 사람이 로컬 PC에서 사용하는 초기 버전입니다. 실행 파일은 코드 서명이 없어 Windows 경고가 표시될 수 있습니다. 실제 AI 기능에는 지원하는 Microsoft Store용 Codex와 로그인이 필요합니다. 전송 자료 및 계정 사용량에 관한 [안내](../SECURITY.md#know-what-leaves-the-pc)를 확인하세요. 서버는 이 PC에서만 사용하세요.

## English

**Windows x64 · Korean interface · MIT**

Assign a software task to an AI team, follow the review in a workflow graph, inspect the files and decide whether to apply the changes to your local branch. You can attach an image to a question or ask the technical director to draft a follow-up.

### Try it

Extract the entire Windows x64 ZIP and run **omdc.exe**. For a simulated order project, run `.\omdc.exe --demo` from that folder. The demo needs no login, makes no AI calls and leaves the original code untouched.

### Changes in this release

Fixed a Windows issue that stopped Vitest when the system denied a file path lookup. The fallback checks files only inside the isolated copy and keeps existing permissions intact. Windows release checks now test the tools on a sample file before running the full suite.

### Highlights

- Select the version beside the app name to check for updates and open the official release page.
- Group project channels by domain, such as orders or shipping. Each domain can have its own general, development and issue channels.
- Open a file reference in chat to see the cited lines highlighted together. Review changed files and diffs before applying a proposal.
- Select **⋯ → 업무 삭제** to delete a closed task. This removes its messages, attachments, reports, linked notes and isolated copies across all rounds. Previously applied changes stay in your branch.

### Limitations

This is a single-user preview with a Korean interface. The executable is unsigned and may trigger a Windows warning. Live AI requires a compatible Microsoft Store Codex build and sign-in. Review [data sharing and account usage](../SECURITY.md#know-what-leaves-the-pc) first. Keep the server on loopback.
