# 설치 전 둘러보기 · Product tour

[한국어 안내](../README.ko.md) · [English guide](../README.md) · [Windows x64 v1.1.0 ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.1.0/OMDC-1.1.0-windows-x64.zip) · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.1.0/OMDC-1.1.0-windows-x64.zip.sha256) · [릴리스 노트 · Release notes](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v1.1.0)

## v1.1.0 · 첫 실행 · First launch

**omdc.exe**를 열어 **한국어** 또는 **English**를 선택하세요. 새 대표실에 들어가기 전에 언어를 먼저 고릅니다. 기존 사용자는 저장한 언어로 바로 시작합니다.

Select **English** or **한국어** when you first open **omdc.exe**. Returning users keep their previous settings.

[![첫 화면의 한국어와 영어 버튼 · The two language choices on first launch](images/first-run-110.jpg)](images/first-run-110.jpg)

## 예시 프로젝트 · Sample workspace

**예시 프로젝트 열기**에서 로그인 없이 가상의 주문 관리 업무를 둘러보세요. 실제 업무나 계정 정보는 사용하지 않았습니다.

Choose **Open sample project** to explore a simulated order management task. These screenshots use synthetic data.

| 한국어 | English |
| --- | --- |
| [![검토할 업무와 대화](images/office-ko-110.jpg)](images/office-ko-110.jpg) | [![Review a task and its conversation](images/office-en-110.jpg)](images/office-en-110.jpg) |
| [![새 업무 의논](images/new-task-ko-110.jpg)](images/new-task-ko-110.jpg) | [![Discuss a new task](images/new-task-en-110.jpg)](images/new-task-en-110.jpg) |
| [![직원 간 전달과 QA 검토](images/flow-ko-110.jpg)](images/flow-ko-110.jpg) | [![Handoffs and review](images/flow-en-110.jpg)](images/flow-en-110.jpg) |
| [![AI 직원 10명의 보고 관계](images/org-ko-110.jpg)](images/org-ko-110.jpg) | [![AI team and reporting lines](images/org-en-110.jpg)](images/org-en-110.jpg) |
| [![표시 언어와 AI 응답 언어](images/language-ko-110.jpg)](images/language-ko-110.jpg) | [![Display and response languages](images/language-en-110.jpg)](images/language-en-110.jpg) |

**조직도**에서 AI 직원의 별칭과 담당 업무를 편집하세요. 기본 별칭은 실제 인물의 참여나 보증을 뜻하지 않습니다. **전역 설정 → 언어**에서 [화면과 AI 응답 언어](i18n.md#한국어-안내)를 따로 선택할 수 있습니다.

Open **Team & roles** to edit the AI aliases and responsibilities. The names imply no participation or endorsement by the people named. In **Settings → Language**, choose your [display and AI response languages](i18n.md) separately.

## v1.0.0 · 이전 버전 화면 · Previous version

ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 여세요. 기존 데이터가 없으면 시작 화면이 열립니다. **예시 프로젝트 열기**를 누르면 로그인 없이 별도 창에서 업무를 둘러볼 수 있습니다. 이미 프로젝트가 있다면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 예시 창을 닫으면 임시 데이터가 삭제됩니다.

Extract the entire ZIP into a new folder and open **omdc.exe**. With no existing data, OMDC opens the welcome screen. Choose **예시 프로젝트 열기** to explore a sample project in a separate window without signing in. If you already have projects, run `.\omdc.exe --demo` from the extracted folder. Closing the sample window removes its temporary data.

[![로그인과 예시 프로젝트 선택 · Choose sign-in or a sample project](images/desktop-start-100.jpg)](images/desktop-start-100.jpg)

*첫 화면은 등록된 프로젝트와 로그인한 계정이 없는 가상 데스크톱 환경입니다. 다른 v1.0.0 화면은 데모에서 촬영했습니다.*

*The welcome screen shows a simulated desktop with no projects or signed-in account. The other v1.0.0 screenshots come from the demo.*

<a id="registration"></a>

## 프로젝트 등록 · Set up a project

내 폴더로 시작하려면 **프로젝트 등록** 또는 **프로젝트 → ＋ 추가**를 여세요. **폴더 선택**을 누르거나 경로를 붙여 넣고 Enter를 누르세요. 자동 입력된 이름을 확인한 뒤 **프로젝트 등록**을 누르면 **기본 → 일반 업무**에서 시작합니다. 채널과 표시 설정은 **채널 구성과 프로젝트 꾸미기**에서 바꿀 수 있습니다. AI에 자료를 보내려면 별도로 허용해야 합니다.

To use your own folder, choose **프로젝트 등록** or **프로젝트 → ＋ 추가**. Select a folder or paste its path and press Enter. Confirm the suggested name and select **프로젝트 등록** to start in **기본 → 일반 업무**. Expand **채널 구성과 프로젝트 꾸미기** to customize channels or appearance. Sharing files with AI requires separate permission.

[![기본 도메인과 일반 업무 채널을 확인하는 등록 화면 · Project setup](images/registration-100.jpg)](images/registration-100.jpg)

## 지시부터 최종 검토까지 · From request to review

일반 모드에서 **ChatGPT로 로그인**을 누르고 브라우저에서 인증하세요. 프로젝트에서 기술이사 대화를 켠 뒤 **새 업무 지시 → 의논하기**에서 원하는 결과를 설명하세요. **프롬프트 만들기**로 초안을 받아 지시문과 전송 자료를 확인하고 **이대로 업무 지시**를 누르면 실행됩니다.

In normal mode, choose **ChatGPT로 로그인** and sign in through your browser. Enable director chat for your project, then describe your goal in **새 업무 지시 → 의논하기**. Select **프롬프트 만들기** to draft the task. Review the instructions and materials before selecting **이대로 업무 지시** to start.

### 검토할 업무 찾기 · Find a task

대표실에서 **업무 현황**을 열어 진행 상황을 확인하세요. 비어 있는 상태는 **상태 더 보기**로 펼칠 수 있습니다. 제목이나 대화 내용이 기억나면 업무 목록에서 검색하고, 담당자나 상태로 찾으려면 **필터 및 정렬**을 여세요. 한글 조합 중에는 검색을 기다립니다. **필터 초기화**를 눌러도 검색어와 현재 위치는 그대로입니다.

Open **업무 현황** for an overview. Use **상태 더 보기** to see empty categories. Search by title or conversation, or open **필터 및 정렬** to filter by assignee and status. Search waits until Korean input is composed. **필터 초기화** keeps your query and current view.

**대표 확인**에서 검토를 기다리는 업무를 선택하면 최종 보고가 열립니다. 보고를 읽은 뒤 **업무 완료**나 **보완 요청**을 선택하세요.

Select a task awaiting review under **대표 확인**. Read the final report, then choose **업무 완료** to close the task or **보완 요청** to request changes.

[![검토 대기 중인 보고의 결론과 다음 결정 · Review a report before closing a task](images/decision-100.jpg)](images/decision-100.jpg)

<a id="attachments"></a>

### 이미지와 문서 함께 읽기 · Compare a screenshot with a document

**주문 관리 → 기본 → 일반 업무**에서 가상의 출고 현황을 검토하는 예시입니다. 출고 건수는 이미지에 있고 센터별 목표는 Word 문서에 있습니다. 두 자료를 입력창으로 끌어 놓고 질문을 적었습니다.

> 이미지 속 출고 건수와 문서의 목표를 비교해 주세요. 어느 센터부터 지원하면 좋을까요?

In **주문 관리 → 기본 → 일반 업무**, a sample shipment chart shows actual counts and a Word document lists targets by site. Drop both into the composer and ask which site needs help first.

[![출고 현황 이미지와 검수 기준 문서를 첨부하고 전송 전에 확인하는 화면 · Two attachments before sending](images/attachments-100.jpg)](images/attachments-100.jpg)

**출고 검수 기준.docx**를 눌러 이 PC에서 읽은 본문을 확인하세요. 필요한 항목이 빠졌거나 민감한 정보가 보이면 첨부를 빼고 자료를 수정하세요. 기술이사에게 보낼 때는 첨부 개수와 자료 종류를 확인한 뒤 **이번 요청에만 OpenAI로 전송**을 선택합니다.

Open **출고 검수 기준.docx** to check the extracted text on this PC. Remove and revise the document if anything is missing or sensitive. Review the file count and types, then choose **이번 요청에만 OpenAI로 전송** to share approved images, file names and extracted text with OpenAI for this request only.

[![Word에서 추출한 센터별 목표와 집계 기준 · Preview the extracted text before sharing](images/attachment-preview-100.jpg)](images/attachment-preview-100.jpg)

| 자료 | 한도 | 확인할 점 |
| --- | --- | --- |
| JPG, PNG, WebP | 장당 15 MiB | 화면에 표시할 이미지를 JPEG로 변환합니다. |
| 코드, 로그, CSV, 텍스트 | 파일당 120 KiB | UTF-8 또는 BOM이 있는 UTF-16을 사용하세요. |
| PDF, DOCX, XLSX, PPTX | 파일당 10 MiB, PDF 최대 100쪽 | 본문과 저장된 셀 값을 읽습니다. 스캔한 페이지와 그림은 별도 이미지로 첨부하세요. |

이미지와 파일을 합쳐 **6개**, 파일에서 읽은 텍스트는 합계 **30,000자**까지입니다. 데모에서는 기존 예시 업무의 **대화**에서 미리보기를 체험할 수 있습니다. 위 두 장은 전송 전 화면입니다. 실제 AI 답변을 받으려면 일반 모드에서 기술이사 대화를 켜고 로그인해야 합니다.

The demo lets you preview files in an existing sample task. These screenshots show the step before sending. Live answers require normal mode, sign-in and director chat enabled for the project. Attach up to **six items** with **30,000 extracted characters** in total.

| Material | Limit | What to check |
| --- | --- | --- |
| JPG, PNG, WebP | 15 MiB per image | OMDC converts display images to JPEG. |
| Code, logs, CSV, text | 120 KiB per file | Use UTF-8 or UTF-16 with a byte order mark. |
| PDF, DOCX, XLSX, PPTX | 10 MiB per file, up to 100 pages per PDF | OMDC reads text and saved cell values. Attach scans and pictures separately. |

대화 중 전송 결과가 불확실하면 **확인 후 재시도**를 누르세요. 저장된 기록이 없을 때만 같은 요청을 다시 보냅니다.

If message delivery is unclear, select **확인 후 재시도**. OMDC checks for an existing record and resends the same request only if it finds none.

### 첫 지시 연습 · First task

프로젝트가 없을 때 **업무 지시 연습**을 누르면 AI 호출이나 업무 등록 없이 초안을 확인할 수 있습니다. 아래 화면은 데모에서 실행 안내를 펼친 모습입니다. 예시 업무가 있다면 바로 **업무 흐름**을 열어보세요.

With no projects, use **업무 지시 연습** to try a draft without calling AI or creating a task. The demo screen below shows the expanded startup instructions. If a sample task is available, open **업무 흐름** to explore its workflow.

[![첫 업무 연습과 데모 실행 안내 · Practice without signing in](images/first-run-100.jpg)](images/first-run-100.jpg)

### 검토와 보완 · Review and rework

예시 업무에서 두 직원이 나눠 작업한 뒤 QA가 보완을 요청했습니다. 수정과 재검증을 거쳐 보고를 준비하는 시점입니다. 상단은 현재 업무 상태, **기록 보기**는 선택한 과거 시점을 표시합니다. **현재로**를 누르면 최신 기록으로 돌아옵니다.

[![두 직원의 작업이 독립 검증에서 합쳐지고 보완과 재검증으로 이어지는 화면 · Replay the QA handoff](images/replay-100.jpg)](images/replay-100.jpg)

이 예시의 모든 작업은 **기본 / 일반 업무**에서 진행해 상단에 경로가 한 번 표시됩니다. 채널이 다르면 각 카드에 경로가 보입니다. 작업 제목은 두 줄까지 표시합니다. 카드를 클릭하거나 키보드로 선택하고 Enter를 눌러 전체 제목과 담당자, 검토 근거를 확인하세요. 배율을 누르면 **100%**로 돌아가며 좁은 화면에서는 **순서 보기**를 사용할 수 있습니다. 전체 화면에서 Esc를 누르면 상세 창이 닫히고 한 번 더 누르면 전체 화면에서 나옵니다.

Two people worked in parallel before QA requested a revision. This replay shows report preparation after the fix and second review. The header shows the current task status and **기록 보기** shows the selected point in time. Choose **현재로** to return to the latest step.

The sample uses one channel, so its path appears once in the header. For work across channels, each card shows its own path. Titles wrap to two lines. Click a card or select it and press Enter to see the full title, assignee and evidence. Click the zoom percentage for a **100%** view or choose **순서 보기** for a list. In full screen, press Esc once to close the panel and again to exit full screen.

### 완료한 업무 다시 열기 · Completed tasks

**업무 현황 → 프로젝트**에서 완료한 업무만 있는 프로젝트를 선택하면 **업무 완료** 목록이 열립니다. 업무 제목을 눌러 대표가 검토한 최종 보고를 다시 확인하세요.

[![주문 관리 프로젝트의 완료 목록 · Reopen a finished task](images/owner-100.jpg)](images/owner-100.jpg)

**최종 보고**에서 결론과 대표가 결정할 일, 미확인 사항을 먼저 살펴보세요. 원문과 근거를 펼치면 검증 결과를 대조할 수 있습니다. 완료한 업무에서 질문해도 완료 상태가 유지됩니다. 다음 항목부터는 이전 버전의 화면입니다.

Open a finished project under **업무 현황 → 프로젝트** to see its completed tasks. Choose a title to read the conclusion, the owner’s decision and remaining risks. Expand the report to inspect the evidence. Asking a question leaves the task complete. The following sections show earlier versions.

## v0.9.0 · 업무에서 배운 규칙을 다음 업무에 쓰기

아래는 가상 프로젝트의 실제 앱 화면입니다. 각 이미지를 누르면 원래 크기로 볼 수 있습니다.

### 1. 대표가 지시하고 팀이 검토합니다 · Task and review

**예시 상점 → 주문 관리 → 기능 개발**에서 주문 목록의 검색 조건을 복원해 달라고 요청했습니다. QA가 작업 취소 시나리오를 빠뜨린 점을 발견합니다. 개발자가 보완하고 QA가 다시 검토한 뒤, 기술이사가 보고하면 **검토 대기**가 됩니다. **업무 완료**는 대표가 직접 결정합니다.

[![대표의 첫 지시부터 QA 보완과 기술이사의 최종 보고까지 · A simulated order search task awaiting owner review](images/domain-workspace-090.jpg)](images/domain-workspace-090.jpg)

### 2. 프로젝트 규칙과 관련 파일을 찾습니다 · Project knowledge

**프로젝트 설정 → 프로젝트 지식**에서 공유 범위를 확인하세요. 결제 합계 규칙은 AI 직원과 공유했고 검색 조건 유지는 이 PC에만 남겨 두었습니다. 아래에서 `calculateTotals`를 검색하면 함수가 있는 파일과 이 파일을 참조할 수 있는 목록 화면과 테스트가 나옵니다.

[![기억 두 건의 공유 범위와 함수 검색 결과 · Sharing controls and related files](images/knowledge-090.jpg)](images/knowledge-090.jpg)

### 3. 전달한 자료와 사용량을 확인합니다 · Usage and handoffs

별도 개발 예시에서 **최종 보고 → 직원별 사용량과 전달 자료**를 열었습니다. 총 입력 12,847토큰 중 4,608토큰은 캐시에서 가져왔습니다. 출력 2,129토큰을 더하면 14,976토큰입니다. 이 화면의 토큰 수는 오프라인 모의 값입니다. 실제 측정값은 [Codex 비교 기록](verification-0-9-0.md)에서 확인할 수 있습니다.

[![업무 배정부터 독립 검토까지 각 직원에게 전달한 자료와 모의 토큰 수 · Offline sample usage by role](images/usage-090.jpg)](images/usage-090.jpg)

### 4. 버전과 변경 이력을 확인합니다 · Version and updates

상단의 **v0.9.0**을 누르면 이전 버전에서 바뀐 내용을 읽고 최신 버전이나 오픈소스 고지를 확인할 수 있습니다.

[![v0.9.0 앱 정보와 한국어 변경 이력 · Release history and update controls](images/version-090.jpg)](images/version-090.jpg)

[프로젝트 지식 사용법](knowledge.md) · [외부 AI 연동](agent-tools.md) · [Windows에서 실행하기](../README.ko.md#windows에서-실행하기)

## 첫 업무에 목표 설정하기 · Goals

아래는 v0.8.0에서 촬영한 목표 설정과 자동 보완 예시입니다.

**첫 회차부터 목표 추적**을 선택하면 초안의 제목과 완료 기준을 바로 다듬을 수 있습니다.

[![첫 업무 지시에서 완료 기준과 한도를 확인하는 화면 · First-run criteria](images/goal-new.jpg)](images/goal-new.jpg)

모의 실행에서는 각 기준에 **미확인**이 표시됩니다. 실제 자동 보완은 사용자가 실행할 때 별도로 허용해야 합니다.

[![실제 QA가 없다고 표시한 데모 화면 · Demo without live QA](images/goal-status.jpg)](images/goal-status.jpg)

기준을 바꾸면 이전 판정이 적용되지 않습니다. **변경 적용** 전에 바뀌는 내용과 남은 횟수를 확인합니다.

[![다크 모드에서 기준 변경 전후 확인 · Compare revisions before saving](images/goal-edit.jpg)](images/goal-edit.jpg)

아래는 미달한 조건을 기술이사가 검토하고, 개발자가 수정한 뒤 독립 QA가 다시 확인한 업무입니다. 응답은 모의 Codex로 재현했습니다. 격리된 Git 작업본과 테스트 결과, 승인 대기 상태는 실행 기록을 그대로 불러왔습니다.

[![보완 사유와 독립 QA 재검증 후 원본 승인 대기 · Replayed repair and review](images/goal-replay.jpg)](images/goal-replay.jpg)

[실제 검증 범위](verification-0-8-0.md) · [목표와 보완 한도](goal-mode.md)

## 지시문 검토와 후속 업무 · Drafts and follow-ups

다음은 v0.7.1에서 가상 주문 업무로 초안을 검토하고 후속 조건을 정하는 예시입니다.

### 1. 지시문을 먼저 검토합니다

**새 업무 지시**에서 원하는 결과를 적습니다. **의논하기**로 필요한 조건을 확인하거나 **초안 만들기**로 바로 초안을 요청하세요. 기본 데모의 별도 프로젝트인 **주문 관리 → 기본 → 일반 업무**에서 같은 문제를 의논해 봅니다. 아래 예시에서는 주문 상태, 검색어, 페이지 번호를 유지할지 확인하고, 원본에는 반영하지 말라고 제한했습니다. 시작하기 전에는 지시문을 직접 고치거나 **더 의논하기**를 선택할 수 있습니다.

[![주문 취소 후 검색 조건을 유지하는 업무의 완료 기준과 원본 반영 제한 · Draft before execution](images/task-draft.jpg)](images/task-draft.jpg)

처음 쓰는 사람은 [로그인 없이 업무 지시 연습](images/first-task.jpg)에서 예시 상점의 매출 문제를 의논할 수 있습니다. 연습을 닫으면 내용이 사라집니다.

### 2. 대표가 결정할 일을 모아 봅니다

**대표 확인**에서 원격 반영 결과가 불분명한 업무, 승인이 필요한 변경, 최종 보고를 모아 봅니다. 이 화면에서는 세 프로젝트의 보고 가운데 **주문 목록 검색 조건 유지**를 열었습니다. 재검수가 끝났지만 원본에는 반영하지 않았습니다. 보고를 열어도 업무는 **검토 대기**로 남습니다.

[![세 프로젝트의 대표 확인 목록과 주문 업무의 1차 최종 보고 · Review queue and report](images/owner-review.jpg)](images/owner-review.jpg)

### 3. 놓치기 쉬운 조건을 다음 검토로 넘깁니다

첫 보고를 검토한 뒤 상단 **목표**를 엽니다. 아래에서는 새로고침할 때는 같은 페이지가 열려야 하고 계정을 바꾸면 검색 조건이 초기화돼야 합니다. **다음 지시 준비**에서 이 조건을 확인한 뒤 실행합니다.

[![검색 조건, 계정 전환 등 기준 네 가지와 후속 회차 한도 · Goal and remaining rounds](images/goal-tracking.jpg)](images/goal-tracking.jpg)

모의 실행에서는 실제 QA 판정이 생기지 않습니다. 실제로는 목표와 기준을 포함한 후속 지시가 독립 QA까지 진행되면 확인 근거와 미확인 사항이 표시됩니다. [목표와 한도](goal-mode.md) · [CLI·스킬·MCP 연결](agent-tools.md)

## 이전 화면으로 보는 도메인 간 협업 · Earlier collaboration examples

아래는 가상 프로젝트 **팀 포털**의 설문 복사 사례입니다. 파일 배정과 검토 흐름은 v0.6.0-alpha.5, 대화와 보고서 등은 v0.6.0-alpha.4에서 촬영했습니다. The following screenshots show earlier versions of the simulated survey review.

### 1. 설문 복사 업무를 찾습니다

[왼쪽 메뉴](images/domain-tree.jpg)에서 **팀 포털 → 설문 → 기능 개발**을 선택하고 **설문 복사 기능**을 엽니다. 기존 문항과 보기를 복사하되 응답과 참여자 정보는 제외해야 합니다.

### 2. 파일 배정이 바뀐 지점을 찾습니다

이번에는 **팀 포털 → 설문 → 정적 분석**에서 별도로 지시한 **설문 복사 안전성 검토**입니다. **업무 흐름**을 보면 처음에는 운영 담당자가 읽을 파일이 빠졌습니다. 기술이사가 같은 회차에서 배정을 바로잡은 뒤 두 담당자의 검토가 나란히 진행됩니다.

[![기술이사의 파일 배정 보완과 운영·백엔드 검토, 독립 QA · Corrected assignments and parallel reviews](images/workflow.jpg)](images/workflow.jpg)

### 3. 기술이사가 어떻게 다시 배정했는지 확인합니다

**파일 배정 보완**을 누르면 오른쪽에 사유와 결과가 열립니다. 운영 담당자는 응답과 참여자 정보가 제외되는지, 백엔드 개발자는 문항과 보기가 복사되는지 같은 `survey.ts`에서 확인합니다. 독립 QA가 두 결과를 대조합니다.

[![누락된 검토 자료와 보완 후 업무 분담 · Why the director revised the file assignment](images/workflow-detail.jpg)](images/workflow-detail.jpg)

자동 배정에서 이 보완은 기존 공유 범위와 호출 한도 안에서 한 번만 가능합니다. 담당자와 독립 QA가 검토할 호출 횟수를 확보하지 못하거나 새 배정안도 검증에 실패하면 작업을 시작하기 전에 멈추고 사유를 알립니다.

### 4. 검토 채널에서 같은 업무를 엽니다

1단계의 개발 업무로 돌아갑니다. **품질 관리 → 기능 검증**에는 **협업 · 최초 지시** 표시가 붙은 업무가 한 건 있습니다. 여기서도 같은 **설문 복사 기능 #5**가 열립니다. 두 채널에서 대화와 보고를 공유하며 전체 업무 수는 5건으로 유지됩니다.

[![품질 관리 채널에서 연 설문 복사 업무와 최초 지시 위치 · The same task from the QA channel](images/domain-handoff.jpg)](images/domain-handoff.jpg)

### 5. 직접 확인한 결과를 대화에 남깁니다

최종 보고를 받은 뒤에도 **대화**에서 바로 질문할 수 있습니다. 예시 화면에서는 대표가 설문 복사 시나리오 12건을 확인했다고 공유합니다. 문항 8개가 그대로 복사됐고 이전 응답과 참여자 정보는 따라오지 않았습니다. 기술이사는 이 결과를 팀의 검증 기록과 구분해 보고서에 추가할 내용을 제안합니다. 화면에 나온 수치는 설명용입니다.

[![대표가 공유한 설문 복사 결과와 기술이사의 보완 답변 · A conversation about the owner's test results](images/director-chat.jpg)](images/director-chat.jpg)

나만 볼 메모는 **전송 옵션 → 댓글로만 남기기**로 저장하세요. 이전 메모를 공유하고 싶을 때는 그 글에서 **기술이사에게 전달**을 선택합니다. 이전에 첨부한 이미지와 파일은 함께 전송되지 않습니다.

### 6. 보고서를 보완하고 완료를 결정합니다

기술이사의 답변에서 **최종 보고 보완**을 누르고 근거를 확인한 뒤 **v2로 저장**합니다. **최종 보고**에서 보완한 내용과 **v1 원본 보고 보기**를 함께 확인하세요. 새로운 결과를 추가해도 업무는 **검토 대기**에 남습니다.

[![보완된 최종 보고 v2와 완료 결정 · Report history and the owner's completion decision](images/report-v2.jpg)](images/report-v2.jpg)

추가 확인이 필요하면 **추가 검증 요청**에서 다음 지시를 작성합니다. 검토를 마쳤다면 **업무 완료**를 누르세요. 완료 후에도 대화할 수 있고 **완료 취소**로 다시 검토할 수 있습니다. 원본 반영이나 GitHub 푸시는 별도 승인 절차를 거칩니다.

### 7. 내 프로젝트에 맞게 구성합니다

[새 프로젝트 등록](images/domain-start.jpg)에서 **간편 시작**을 선택하면 **기본 → 일반 업무**가 만들어집니다. 프로젝트 이름 옆 **⋯ → 도메인 및 채널**에서 [도메인을 추가](images/domain-create.jpg)하거나 [추천 구성을 검토](images/domain-review.jpg)할 수 있습니다. 추천 화면에는 모의 응답을 사용했습니다. 팀 포털에서는 게시판과 설문이 각각 기능 개발 채널을 갖고, 품질 관리에서 검토를 맡습니다.

[![도메인 3개와 채널 6개를 관리하는 팀 포털 · Manage three domains and six channels](images/domain-management.jpg)](images/domain-management.jpg)

실제 프로젝트를 연결할 때는 [도메인별 지침과 맥락 공유](domains.md), [전송 자료와 저장 위치](../SECURITY.md)를 확인하세요. GitHub를 사용하는 프로젝트는 **프로젝트 설정 → GitHub · Actions**에서 연결합니다. [반영 대상과 승인 순서](../README.ko.md#github-반영과-ci-확인)를 검토한 뒤 진행하세요. 데모에서는 외부 저장소 연결을 제공하지 않습니다.
