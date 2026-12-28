# 설치 전 둘러보기 · Product tour

[한국어 안내](../README.ko.md) · [English guide](../README.md) · [Windows x64 다운로드](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest)

설문 복사를 예로 들어 [파일 배정 보완](#2-파일-배정이-바뀐-지점을-찾습니다), [기술이사와 대화](#5-직접-확인한-결과를-대화에-남깁니다), [최종 보고 보완](#6-보고서를-보완하고-완료를-결정합니다)을 살펴보세요. 이미지를 누르면 원래 크기로 열립니다.

> **업무 흐름**과 **파일 배정 보완** 상세, **앱 정보**는 v0.6.0-alpha.5에서 촬영했습니다. 대표실과 대화, 보고서 등 기존 팀 포털 화면은 v0.6.0-alpha.4에서 촬영했습니다. 모두 가상 예시입니다. 앱의 기본 데모는 [주문 관리 예시](images/board-before.jpg)로 시작합니다. 실제 AI 대화에는 로그인과 프로젝트별 대화 허용이 필요합니다.
>
> These Korean screenshots use a fictional team. The workflow, assignment details and app information show v0.6.0-alpha.5. The remaining Team Portal screens show v0.6.0-alpha.4. Sections 2–3 show a separate read-only survey review. The offline demo opens a different sample project.

## 1. 설문을 복사하는 업무를 찾습니다

대표가 원하는 결과는 두 가지입니다. 기존 문항과 보기를 새 설문으로 복사하고, 이전 응답과 참여자 정보는 제외합니다.

[왼쪽 메뉴](images/domain-tree.jpg)에서 **팀 포털**을 누르면 전체 5건, **설문**을 누르면 4건, **설문 → 기능 개발**을 누르면 3건이 보입니다. 가운데 목록에서 **설문 복사 기능**을 엽니다. 오른쪽 대화에는 담당자가 요청한 내용과 검토 결과, 기술이사의 최종 보고가 남습니다.

[![팀 포털의 설문 복사 업무와 AI 직원의 대화 · Survey feature and team conversation](images/domain-workspace.jpg)](images/domain-workspace.jpg)

## 2. 파일 배정이 바뀐 지점을 찾습니다

이번에는 **팀 포털 → 설문 → 정적 분석**에서 별도로 지시한 **설문 복사 안전성 검토**입니다. **업무 흐름**을 보면 처음에는 운영 담당자가 읽을 파일이 빠졌습니다. 기술이사가 같은 회차에서 배정을 바로잡은 뒤 두 담당자의 검토가 나란히 진행됩니다.

[![기술이사의 파일 배정 보완과 운영·백엔드 검토, 독립 QA · Corrected assignments and parallel reviews](images/workflow.jpg)](images/workflow.jpg)

## 3. 기술이사가 어떻게 다시 배정했는지 확인합니다

**파일 배정 보완**을 누르면 오른쪽에 사유와 결과가 열립니다. 운영 담당자는 응답과 참여자 정보가 제외되는지, 백엔드 개발자는 문항과 보기가 복사되는지 같은 `survey.ts`에서 확인합니다. 독립 QA가 두 결과를 대조합니다.

[![누락된 검토 자료와 보완 후 업무 분담 · Why the director revised the file assignment](images/workflow-detail.jpg)](images/workflow-detail.jpg)

자동 배정에서 이 보완은 기존 공유 범위와 호출 한도 안에서 한 번만 가능합니다. 담당자와 독립 QA가 검토할 호출 횟수를 확보하지 못하거나 새 배정안도 검증에 실패하면 작업을 시작하기 전에 멈추고 사유를 알립니다.

## 4. 검토 채널에서 같은 업무를 엽니다

1단계의 개발 업무로 돌아갑니다. **품질 관리 → 기능 검증**에는 **협업 · 최초 지시** 표시가 붙은 업무가 한 건 있습니다. 여기서도 같은 **설문 복사 기능 #5**가 열립니다. 두 채널에서 대화와 보고를 공유하며 전체 업무 수는 5건으로 유지됩니다.

[![품질 관리 채널에서 연 설문 복사 업무와 최초 지시 위치 · The same task from the QA channel](images/domain-handoff.jpg)](images/domain-handoff.jpg)

## 5. 직접 확인한 결과를 대화에 남깁니다

최종 보고를 받은 뒤에도 **대화**에서 바로 질문할 수 있습니다. 예시 화면에서는 대표가 설문 복사 시나리오 12건을 확인했다고 공유합니다. 문항 8개가 그대로 복사됐고 이전 응답과 참여자 정보는 따라오지 않았습니다. 기술이사는 이 결과를 팀의 검증 기록과 구분해 보고서에 추가할 내용을 제안합니다. 화면에 나온 수치는 설명용입니다.

[![대표가 공유한 설문 복사 결과와 기술이사의 보완 답변 · A conversation about the owner's test results](images/director-chat.jpg)](images/director-chat.jpg)

나만 볼 메모는 **전송 옵션 → 댓글로만 남기기**로 저장하세요. 이전 메모를 공유하고 싶을 때는 그 글에서 **기술이사에게 전달**을 선택합니다. 기존 첨부 이미지는 함께 전송되지 않습니다.

## 6. 보고서를 보완하고 완료를 결정합니다

기술이사의 답변에서 **최종 보고 보완**을 누르고 근거를 확인한 뒤 **v2로 저장**합니다. **최종 보고**에서 보완한 내용과 **v1 원본 보고 보기**를 함께 확인하세요. 새로운 결과를 추가해도 업무는 **검토 대기**에 남습니다.

[![보완된 최종 보고 v2와 완료 결정 · Report history and the owner's completion decision](images/report-v2.jpg)](images/report-v2.jpg)

추가 확인이 필요하면 **추가 검증 요청**에서 다음 지시를 작성합니다. 검토를 마쳤다면 **업무 완료**를 누르세요. 완료 후에도 대화할 수 있고 **완료 취소**로 다시 검토할 수 있습니다. 원본 반영이나 GitHub 푸시는 별도 승인 절차를 거칩니다.

## 7. 내 프로젝트에 맞게 구성합니다

[새 프로젝트 등록](images/domain-start.jpg)에서 **간편 시작**을 선택하면 **기본 → 일반 업무**가 만들어집니다. 프로젝트 이름 옆 **⋯ → 도메인 및 채널**에서 [도메인을 추가](images/domain-create.jpg)하거나 [추천 구성을 검토](images/domain-review.jpg)할 수 있습니다. 추천 화면에는 모의 응답을 사용했습니다. 팀 포털에서는 게시판과 설문이 각각 기능 개발 채널을 갖고, 품질 관리에서 검토를 맡습니다.

[![도메인 3개와 채널 6개를 관리하는 팀 포털 · Manage three domains and six channels](images/domain-management.jpg)](images/domain-management.jpg)

실제 프로젝트를 연결할 때는 [도메인별 지침과 맥락 공유](domains.md), [전송 자료와 저장 위치](../SECURITY.md)를 확인하세요. GitHub를 사용하는 프로젝트는 **프로젝트 설정 → GitHub · Actions**에서 연결합니다. [반영 대상과 승인 순서](../README.ko.md#github-반영과-ci-확인)를 검토한 뒤 진행하세요. 데모에서는 외부 저장소 연결을 제공하지 않습니다.

앱 이름 옆 버전 번호를 누르면 [한국어 변경 이력과 업데이트 안내](images/version.jpg)를 볼 수 있습니다.
