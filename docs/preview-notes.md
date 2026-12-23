# Oh My Dev Company v0.5.0-alpha.1

**Windows x64 · 한국어 화면 · MIT**

[English](#english) · [설치 방법](../README.ko.md#windows에서-실행하기) · [화면 둘러보기](tour.md) · [변경 이력](../CHANGELOG.md)

## 한국어

**새 업무 지시**에 “설문 결과를 엑셀로 받고 싶어요”처럼 원하는 결과를 적어 보세요. AI 기술이사와 필요한 조건을 정하고, 완성된 지시문을 확인한 뒤 업무를 시작할 수 있습니다.

### 처음 사용한다면

**Assets**에서 `OMDC-0.5.0-alpha.1-windows-x64.zip`을 받으세요. 기존 앱을 닫고 ZIP 전체를 새 폴더에 풀어 **omdc.exe**를 실행하세요. 로그인 없이 가상 주문 프로젝트를 체험하려면 같은 폴더에서 `.\omdc.exe --demo`를 실행하세요. 모의 실행은 AI를 호출하거나 원본 코드를 변경하지 않습니다.

### 이번 버전의 변경 사항

1. **의논하기**를 누르면 기술이사가 결과에 영향을 줄 수 있는 모호한 부분을 질문합니다. 답변과 진행 상황이 실시간으로 표시되며 중간에 멈출 수 있습니다.
2. **프롬프트 만들기**를 누르거나 “프롬프트 주세요”라고 입력하세요. 대화를 바탕으로 제목, 지시 내용, 완료 기준을 작성하고 채널과 실행 방식을 제안합니다.
3. 초안을 직접 편집하거나 **더 의논하기**로 다듬으세요. 전송할 자료를 확인하고 **이대로 업무 지시**를 눌러야 업무가 등록됩니다.

실제 의논에는 프로젝트별 기술이사 대화 허용이 필요합니다. 대화, 지침과 허용한 맥락이 OpenAI에 전달됩니다. 의논 중에는 프로젝트 파일을 보내지 않으며 이미지 전송은 요청마다 동의를 받습니다.

### 주요 기능

- 앱 이름 옆에 현재 버전이 표시됩니다. 새 버전이 있으면 앱 정보에서 GitHub 다운로드 페이지를 열 수 있습니다.
- 프로젝트 아래에 주문, 배송 같은 도메인을 만들고 각 도메인에 일반 업무, 기능 개발, 결함 관리 채널을 둘 수 있습니다.
- 업무 대화에서 참조한 파일을 열면 관련 행을 함께 표시합니다. 개발 업무에서는 수정 파일과 변경 내용을 원본 반영 전에 검토할 수 있습니다.
- 종료된 업무는 **⋯ → 업무 삭제**에서 삭제합니다. 모든 회차의 대화, 첨부, 보고서, 연결된 지식과 격리 작업본을 함께 정리합니다. 원본에 이미 반영한 변경은 유지합니다.

### 사용 전 확인

한 사람이 로컬 PC에서 사용하는 알파 버전입니다. 실행 파일은 코드 서명이 없어 Windows 경고가 표시될 수 있습니다. 실제 AI 기능에는 지원하는 Microsoft Store용 Codex와 로그인이 필요합니다. 전송 자료 및 계정 사용량에 관한 [안내](../SECURITY.md#know-what-leaves-the-pc)를 확인하세요. 서버는 이 PC에서만 사용하세요.

## English

**Windows x64 · Korean interface · MIT**

Describe the outcome you want, such as exporting survey responses to Excel. Discuss the details with the AI technical director and review the proposed task before work starts.

### Try it

Close the previous app, extract the entire `OMDC-0.5.0-alpha.1-windows-x64.zip` archive into a new folder and run **omdc.exe**. For a simulated order project, run `.\omdc.exe --demo` from that folder. The demo needs no login, makes no AI calls and leaves the original code untouched.

### Changes in this release

1. Choose **의논하기** (discuss) to clarify decisions that could affect the result. Follow progress and replies as they arrive or stop a response.
2. Select **프롬프트 만들기** (draft prompt) for a proposed title, instructions, acceptance criteria, channel and execution mode.
3. Edit the draft or keep discussing it. Check the selected materials and click **이대로 업무 지시** (start this task) to create the task.

Live planning requires director chat for the project. It sends the conversation, applicable rules and permitted context to OpenAI. Planning excludes project files. Images require consent per request.

### Highlights

- Select the version beside the app name to check for updates and open the official release page.
- Group project channels by domain, such as orders or shipping. Each domain can have its own general, development and issue channels.
- Open a file reference in chat to see the cited lines highlighted together. Review changed files and diffs before applying a proposal.
- Select **⋯ → 업무 삭제** to delete a closed task. This removes its messages, attachments, reports, linked notes and isolated copies across all rounds. Previously applied changes stay in your branch.

### Limitations

This is a single-user preview with a Korean interface. The executable is unsigned and may trigger a Windows warning. Live AI requires a compatible Microsoft Store Codex build and sign-in. Review [data sharing and account usage](../SECURITY.md#know-what-leaves-the-pc) first. Keep the server on loopback.
