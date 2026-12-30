# 03. OMDC 프로젝트 구조와 실행 경로

[화면과 사용 흐름](01-product.md) · [협업과 실행 한도](02-workflow.md) · [인수 기준](04-delivery.md) · [출시 점검](release.md)

OMDC는 Windows PC에서 실행되는 데스크톱 앱이다. **프로젝트 → 도메인 → 채널**은 업무를 분류하는 단위다. 소스 코드는 실행 환경과 책임에 따라 나눈다. 예를 들어 개발과 품질 관리에서 같은 업무를 열어도 두 채널은 한 업무의 실행 이력을 공유한다.

## 기능을 변경할 때 시작할 위치

| 변경하려는 동작 | 먼저 볼 곳 | 확인할 경계 |
| --- | --- | --- |
| 창 열기, 설치 위치, 앱 종료 | [apps/desktop](../apps/desktop/src/main.rs) | Tauri 창이 연결하는 포트, 데모 구분, [데이터 경로 선택](../apps/native/src/installation.rs) |
| 대표실 화면과 실시간 갱신 | [apps/web](../apps/web/src/App.tsx) | [조회와 명령](../apps/web/src/api.ts), [업무 상세](../apps/web/src/TaskRoom.tsx), [그래프](../apps/web/src/graphLayout.ts) |
| AI 도구 목록과 설정 | [카탈로그](../apps/web/src/AiCatalog.tsx) | [검색과 필터 상태](../apps/web/src/useCatalogBrowser.ts), [항목](../apps/web/src/CatalogEntry.tsx), [상세 정보](../apps/web/src/CatalogEntryDetails.tsx) |
| 로컬 API, 세션, 저장과 승인 | [apps/native](../apps/native/src/http.rs) | Rust의 [명령](../apps/native/src/commands.rs), [조회](../apps/native/src/queries.rs), [GitHub 반영](../apps/native/src/github.rs) |
| 직원 배정, 모델 실행, 격리 개발 | [apps/server](../apps/server/native-worker.ts) | [실행 대기열](../apps/server/liveQueue.ts), [직원 협업](../apps/server/team.ts), [개발과 검사](../apps/server/development.ts) |
| 업무 필드와 조회 기준 | [packages/contracts](../packages/contracts/index.ts) | TypeScript 타입, [업무 요약 SQL](../packages/contracts/post-summary.sql), Rust 입력 검사를 함께 확인 |
| 외부 AI의 OMDC 조회와 업무 요청 | [CLI와 MCP](../apps/native/src/bin/omdc-cli.rs) | [프로젝트별 권한](../apps/native/src/agent/mod.rs), [스킬 사용 안내](../skills/omdc/SKILL.md), [연동 검사](../scripts/agent-verify.mjs) |
| 회귀 검사와 배포물 | [tests](../tests) · [scripts](../scripts) | [테스트 격리와 정리](../scripts/qa.mjs), [Windows CI](../.github/workflows/windows.yml), [ZIP 구성](../scripts/portable-package.mjs) |

## 실행 환경과 권한

```text
대표 → Tauri 창 → React 화면 → Rust 로컬 API → SQLite
                                ├─ Node 작업기 → Codex, 격리 Git 작업본, 검사
                                └─ GitHub 처리기 → 승인한 커밋 반영, CI 조회

외부 AI → CLI 또는 MCP 서버 → Rust /api/v1/agent → 프로젝트별 허용 작업
```

- **데스크톱**은 [Rust 로컬 서버](../apps/native/src/lib.rs)를 앱 안에서 실행한다. 일반 모드는 루프백 포트 3426을 쓴다. 데모는 임시 포트와 별도 데이터를 사용한다. 대표 세션과 외부 AI 연결 키는 별개다.
- **Node 작업기**는 Rust가 [브리지](../apps/native/src/bridge.rs)를 통해 호출한다. 부모가 데이터베이스 경로를 지정하고 작업기는 업무 실행 결과를 기록한다. TypeScript의 [별도 HTTP 서버](../apps/server/server.ts)는 호환성 검사와 화면 검증에 사용한다. 배포 ZIP에서는 이 서버와 [진입 파일](../apps/server/main.ts)을 제외한다.
- [직원 협업](../apps/server/team.ts)은 한 업무의 [실행 한도와 공통 자료](../apps/server/teamSession.ts)를 공유한다. [직원별 실행](../apps/server/teamAttempt.ts)은 [역할 배정](../apps/server/teamTurn.ts), [지시 구성](../apps/server/teamPrompt.ts), [제출 검증](../apps/server/teamSubmission.ts), [이벤트와 사용량 기록](../apps/server/teamEvents.ts)을 연결한다.
- Node의 [Store](../apps/server/store.ts)는 기존 호출 방식을 유지한다. [DB 트랜잭션](../apps/server/storeDb.ts)과 [조회](../apps/server/storeQueries.ts), [회차 생성](../apps/server/storeRounds.ts), [이벤트](../apps/server/storeEvents.ts), [댓글과 완료 처리](../apps/server/storeComments.ts)를 구분한다.
- **외부 AI**는 [MCP](../apps/native/src/bin/cli/mcp.rs)나 CLI로 같은 권한 검사를 거친다. 직원이 업무에 쓸 도구를 정하는 [AI 작업 환경](05-codex-tools.md)과 외부 앱에 권한을 주는 [외부 AI 연동](agent-tools.md)을 구분한다. 원본 반영, GitHub 승인과 업무 완료는 대표가 결정한다.

### 화면과 조회 범위

대표실은 관리 화면, 새 업무 지시, 업무 결과 탭을 열 때 필요한 코드를 불러온다. [빌드 단계](../scripts/notices/web.ts)에서는 [오픈소스 고지 원본](../apps/web/src/thirdParty.json)을 검색용 목록과 원문 묶음으로 분리한다. 앱에서 항목을 펼치면 설치된 파일에서 해당 원문을 읽는다. 웹 빌드와 네이티브 테스트 후 `npm.cmd run qa -- scripts/workspace-ui-verify.mjs`로 번들 크기, 탭 전환, 초안 보존, 고지 원문과 도구 검색을 데모에서 검사할 수 있다.

- [대표실](../apps/web/src/App.tsx)은 [초안](../apps/web/src/useWorkspaceDrafts.ts)과 [명령 전송](../apps/web/src/useWorkspaceCommands.ts)을 분리한다. 등록 결과가 늦게 도착해도 요청 키가 일치하는 초안만 지운다.
- [화면 이동과 조회](../apps/web/src/useWorkspace.ts)는 `/board` 주소의 `project`, `domain`, `board`, `post`로 선택을 복원한다. `q`, `status`, `assignee`, `sort`, `page`는 목록 조건이다. 목록의 한 행은 업무 하나다. 업무 상세는 목록과 독립적으로 조회해 읽음 처리 후 필터에서 빠져도 열어 둔다.
- [업무 상세](../apps/web/src/TaskRoom.tsx)는 `tab`으로 대화·그래프·결과물·코드 변경·최종 보고를 구분한다. `roundRun`은 해당 업무의 보고로 확인되는 이전 회차만 가리킨다. 대화에서 직원 메시지를 선택하면 그 회차와 `node`를 그래프에 전달한다. 독립 주소 `/runs/{id}`도 유지한다.
- [대화](../apps/web/src/chatTimeline.ts)는 업무 지시·댓글과 회차의 제출 기록을 시간순으로 합친다. 그래프와 같은 [이벤트 투영](../apps/web/src/graphLayout.ts)을 사용한다. 과거 회차의 협업 메시지는 요청할 때 조회한다. 실제 개발 보고의 `appliedAt`이 확인될 때만 반영 이력을 표시한다.
- [기술이사 요청](../apps/server/directorMessages.ts)은 `comments`와 `director_messages`에 질문과 요청 키를 한 번에 저장한 뒤 DB 잠금을 풀고 Codex를 호출한다. 업무별로 응답 중인 요청은 하나다. 화면은 처리 중에만 업무 상세에서 공개 답변의 일부를 갱신한다. 완성한 답변과 상태는 같은 트랜잭션에서 확정한다. 중단과 재시도는 질문과 시도 키를 모두 대조한다. 앱 기동 시 이전에 끝나지 않은 요청을 실패로 전환하며 자동 재전송하지 않는다.
- [보고 보완](../apps/server/reportAddenda.ts)은 회차·원문·대화·버전과 저장된 기술이사 제안을 대조한다. 승인한 문단을 `report_addenda`에 추가한다. 이 작업은 `task_completion`, 원본 반영, GitHub 승인 또는 검증 결과를 변경하지 않는다.
- 선택 검증 명령 `npm.cmd run qa -- scripts/native.mjs director-test --live-codex`는 별도 임시 DB와 가상 업무에서 Rust와 Codex의 통신을 확인한다. 기존 로그인 계정으로 최대 네 번 요청하므로 사용량이 발생한다. 일반 테스트에서는 이 검사와 외부 GitHub 검증을 건너뛴다.
- 화면 배치, 테마, 프로젝트 순서, 즐겨찾기와 고정은 로컬 화면 설정이다. 회차별 완료 시각과 변경 번호는 업무 DB의 `task_completion`에 저장한다. 처음 연결할 때 기존 기기에서 명시적으로 표시한 완료 기록은 같은 최신 회차에 새 결정이 없을 때만 옮긴다. 초안과 대화의 스크롤 위치는 창 메모리에 둔다. 응답이 유실된 요청은 원래 본문과 중복 방지 키를 세션 저장소에 보관할 수 있다.

## 데이터 구조와 제약

- **저장 위치**는 실행 파일의 설치 형태에 따라 정한다. 소스 빌드는 저장소 옆의 `ai-office-os-data`, Windows ZIP은 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 사용한다. 데이터, 로그인 정보와 작업본을 소스 공개나 테스트에 포함하지 않는다. [보안 안내](../SECURITY.md)
- **프로젝트와 업무**는 [도메인](../packages/contracts/domains.sql)과 [업무 경로](../packages/contracts/task-routes.sql)를 구분한다. 최초 지시와 후속 회차는 같은 업무에 남긴다. 협업 채널의 참여 기록으로 해당 업무를 조회한다.
- **목표와 보고**는 [목표와 한도](../packages/contracts/task-goals.sql), [보고 보완본](../packages/contracts/report-addenda.sql), [완료 결정](../packages/contracts/task-completion.sql)을 따로 저장한다. 보고를 읽거나 보완해도 대표의 완료 결정이 생기지 않는다.
- **프로젝트 지식**은 [저장한 기억과 공유 범위](../packages/contracts/knowledge.sql), [파일 구조 분석](../apps/server/knowledgeIndex.ts)을 구분한다. 관련 파일을 찾았다고 본문 전송이 허용되지는 않는다. [공유 조건](knowledge.md)
- **기존 설치 이관**은 [Rust 초기화](../apps/native/src/db.rs)와 [Node 이관](../apps/server/migration.ts) 경로를 함께 확인한다. 새 데이터베이스 생성과 기존 데이터베이스를 두 번 여는 경우를 [이관 검사](../tests/migration.test.ts)와 [지식 이관 검사](../tests/knowledge-upgrade.test.ts)로 대조한다.

## HTTP와 실시간 계약

현재 로컬 서버의 대표실 경로는 `/api/v1` 아래에 있다. [HTTP 처리](../apps/native/src/http.rs)와 [조회 구현](../apps/native/src/queries.rs)을 기준으로 한다. 변경 요청에는 `Idempotency-Key`를 보내고, 응답이 불명확하면 같은 키와 본문으로 확인한다. Rust 서버는 업무·댓글·추가 지시 생성 시 201, 일반 조회와 읽음·중단·반영 성공 시 200을 반환한다.

세션 확인이 필요하면 401, 요청이 허용되지 않으면 403, 대상이 없거나 소속이 다르면 404, 버전이나 상태가 충돌하면 409, 입력값이 잘못되면 422를 반환한다. 오류 메시지에는 원본 파일이나 인증 정보를 포함하지 않는다.

| 경로 | 입력 또는 반환 계약 |
|---|---|
| `GET /session` | 세션 쿠키, 전역 이벤트 `cursor`와 데모·실제 실행 구분 |
| `GET /projects`, `POST /projects` | 등록 목록과 로컬 프로젝트 등록. 등록 자체로 업무를 실행하지 않는다 |
| `GET /posts` | `projectId`, `domainId`, `boardId`, `status`, `q`, `assignee`, `sort`, `offset`, `limit`. 응답은 `items`, `total`, `counts`, `statusCounts`, `cursor` |
| `POST /posts` | `projectId`, `title`, `instruction`, `mode`와 선택한 `boardId`, `workflow`, `criteria`, `restrictions`. 실제 업무에는 `live`가 필요하고 데모는 이를 거부한다 |
| `GET /posts/{id}` | 원문·최신 회차 요약과 `comments` 배열. `projectId`, `domainId`, `boardId`를 지정하면 업무 소속도 대조한다 |
| `POST /posts/{id}/comments` | `body`와 선택적 `parentId`. 실행 플래그는 허용하지 않는다 |
| `POST /posts/{id}/follow-ups` | `reportId`, `expectedRound`, `expectedVersion`, `mode`, `instruction`을 확인하고 같은 업무에 다음 회차를 만든다. 새 업무와 같은 실행 범위 규칙을 적용한다 |
| `POST /reports/{id}/read` | 지정한 보고만 읽음 처리. 실행·반영 버전은 유지한다 |
| `GET /runs/{id}` | 회차 설정, 상태, `seq`, 이벤트와 근거. `at`을 지정하면 그 순번까지의 결과만 반환한다 |
| `GET /runs/{id}/events?after=…` | 지정한 회차 순번 이후의 `events`와 현재 `seq` |
| `POST /runs/{id}/cancel` | 해당 회차의 중단 요청. 접수와 실제 종료를 구분한다 |
| `GET /runs/{id}/delivery` | 실제 개발 결과의 원본 기준·브랜치·후보 커밋·차이·검사와 반영 여부를 검증해 반환한다 |
| `POST /runs/{id}/apply` | 미리보기의 `reportId`, `base`, `commit`, `tree`, `approvalScope`를 제출한다. 서버가 반영 직전 같은 트랜잭션에서 보고서 버전·프로젝트 권한·업무·커밋을 대조한다. 범위가 달라지면 409를 반환하며 다시 검토해야 한다. GitHub 일괄 승인 중에는 내부 작업기만 저장된 승인으로 반영한다. |
| `GET /events?after=…` | 전역 이벤트 ID를 기준으로 업무 목록·상세·그래프가 공유하는 SSE 알림 |

### 업무 목록과 상세

- `boardId`에는 소속 `projectId`가 필요하다. 프로젝트를 지정하지 않으면 보관한 프로젝트와 채널을 제외한다. `q`는 제목, 최초 지시와 공개 댓글 본문을 검색한다. `assignee`는 최신 회차에서 실제 배정된 역할과 해당 회차의 직원 명단을 대조한 직원 ID다.
- `sort=updated`가 기본이며 `created`를 선택할 수 있다. 시각 내림차순, 동률이면 ID 역순이다. `offset`은 기본 0, `limit`은 기본 30이고 1~100을 허용한다. `cursor`는 같은 읽기 시점의 전역 이벤트 ID다. 페이지는 `offset`으로 이동한다.
- `status=done`은 종료된 회차를 찾는다. 성공한 회차에 남은 승인이나 GitHub 후속 처리가 없을 때 대표의 완료 기록을 기준으로 `pendingReview`(검토 대기)와 `succeeded`(업무 완료)를 구분한다. `attention`은 대표 확인 대상이다. 전체 필터와 집계는 [조회 조건](../apps/native/src/queries.rs)을 따른다.
- `preview`와 `previewAt`은 마지막 공개 댓글을 사용하며 없으면 최초 지시를 사용한다. `assignees`, `waitingForAnswer`, `reviewing`, `reworking`은 최신 회차 기록에서 구한다. `approvalPending`은 실제 개발 결과의 미반영 후보 여부다. 원본 반영 가능 여부는 별도로 검증한다.

다음은 데모에서 `POST /posts/b26/follow-ups`에 보내는 예시다.

```json
{
  "reportId": "c1",
  "expectedRound": 1,
  "expectedVersion": 3,
  "mode": "analysis",
  "instruction": "모바일에서도 검색 조건이 유지되는지 확인해 주세요."
}
```

실제 지시에는 해당 프로젝트의 실행 설정을 대조할 `live`가 추가된다. 현재 추가 지시는 원본을 기준으로 새 회차를 시작한다.

### 연결을 다시 열어도 같은 그래프를 보이는 방법

1. [웹 클라이언트](../apps/web/src/api.ts)가 `GET /session`으로 전역 커서를 받고 `/events?after=…`를 연다. 서버는 유효한 [SSE 이벤트 ID](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)가 `Last-Event-ID` 헤더에 있으면 URL의 `after`보다 우선한다.
2. 일반 알림에는 전역 ID, 프로젝트·업무·회차 식별자, 회차 순번과 종류가 들어간다. 본문·소스·직원 대화는 조회 API에서 받는다. 전역 ID와 회차별 `seq`는 구분한다. 댓글·읽음·반영 알림처럼 회차 순번이 없는 이벤트도 있다.
3. 알림을 받으면 TanStack Query에서 관련 목록과 업무 상세, 회차를 다시 조회한다. 처음 조회한 회차의 `seq`가 알림보다 작으면 한 번 더 확인한다. 현재 화면은 회차 스냅샷을 받아 선택한 시점까지만 그래프에 투영한다. 과거 탐색 중 새 활동이 도착해도 **현재로**를 누르기 전에는 시점을 유지한다.
4. `project.changed`, `ai.changed`와 `delivery.applied`는 관련 설정이나 검토 결과도 갱신한다. `project.deleted`는 해당 프로젝트의 캐시를 정리한다. 연결 오류나 `reset`이 오면 스트림을 닫고 새 세션으로 연결한다. 연결이 열리면 활성 조회를 갱신한다. 재연결만으로 승인이나 실행을 재전송하지 않는다.

## Codex 연결과 직원 간 인계

[업무 계획](../apps/server/taskPlan.ts)에서 정한 범위와 [배정](../apps/server/teamRouting.ts)을 대조한다. [직원별 자료](../apps/server/teamMaterials.ts)와 [선행 업무 맥락](../apps/server/teamContext.ts)을 구성하고 [Codex 실행기](../apps/server/codex.ts)를 호출한다. 로컬 인계 도구 [office_inbox](../apps/server/inbox-server.ts)는 해당 실행에 준비한 인계 내용을 조회한다. 질문·답변과 재검토 순서는 [협업 규칙](02-workflow.md)을 따른다.

[목표 보완](../apps/server/goalLoop.ts)은 해당 실행에 허용된 한도와 독립 검토 결과를 사용한다. [사용량 집계](../apps/web/src/runMetrics.ts)에서 실제 확인한 토큰과 누락된 기록을 구분한다. 파일 전달 기록만으로 모델이 내용을 채택했다고 판단하지 않는다.

## Git 작업 공간과 원본 반영

1. [Git 작업본](../apps/server/developmentGit.ts)에서 원본 기준과 대상 파일을 확인한다. 검증에는 [검사 실행기](../apps/server/developmentChecks.ts)와 [격리 환경](../apps/server/localSandbox.ts)을 사용한다.
2. [원본 반영](../apps/server/delivery.ts)은 최신 개발 회차와 검증한 후보가 일치하는지 다시 확인한다. 새 회차는 현재 원본을 기준으로 시작한다. 이전 회차의 미반영 변경은 자동으로 합치지 않는다.
3. [GitHub 승인과 CI](github-delivery.md)는 원본 반영과 별도다. 원격 결과가 불명확하면 [반영 상태](../apps/native/src/github/state.rs)와 실제 원격 상태를 대조한다. [CI 조회](../apps/native/src/github/ci.rs) 결과는 커밋·브랜치·워크플로를 기준으로 확인한다.

## 변경 영향과 검증

- 화면에서 상태 하나를 추가할 때는 공용 타입, Rust와 Node 양쪽의 조회 결과, 목록 필터와 집계를 대조한다. API에 필드가 생겨도 외부 AI에 전달할 수 있는지는 별도로 검토한다.
- 작업기 파일을 새 디렉터리로 옮기기 전에 [패키징 목록](../scripts/portable-package.mjs)을 확인한다. 현재 `apps/server`와 `packages/contracts` 바로 아래의 지정한 확장자만 수집한다. 소스 빌드와 ZIP에서 모두 실행해 본다.
- [구조 설명 표준 ISO/IEC/IEEE 42010](https://www.iso.org/standard/74393.html)은 실행 환경과 책임의 관계를 설명할 때, [제품 품질 모델 ISO/IEC 25010](https://www.iso.org/standard/25010)은 변경 영향과 시험 범위를 검토할 때 참고했다. 구체적인 합격 조건은 [OMDC 인수 기준](04-delivery.md)에 따른다.

## 운영과 복구

- [세션과 요청 검사](../apps/native/src/http.rs)는 루프백 주소, 요청 출처와 클라이언트를 확인한다. 일반 모드와 데모를 구분하고 외부 AI에 대표 세션을 넘기지 않는다.
- [시작과 종료](../apps/native/src/runtime.rs)에서 중단된 기술이사 요청을 정리한다. 실행 결과나 종료 여부가 불명확하면 같은 요청을 새로 보내기 전에 저장된 결과와 작업본부터 확인한다.
- 버전 변경 전에는 앱을 종료한 뒤 업무 DB와 보존할 작업본을 함께 백업한다. 인증 정보가 들어 있는 폴더는 분리한다. [데이터 보관과 이관](../README.ko.md#기록-보관과-이전-버전-이관)
