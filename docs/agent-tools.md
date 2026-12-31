# OMDC 외부 AI 연동

0.15.0부터 CLI와 MCP로 지시하다 응답이 끊기면 먼저 기존 업무를 조회하세요. 승인받은 요청을 다시 확인할 때는 같은 요청 ID와 같은 입력을 사용하세요. `recovered: true`는 저장된 접수 기록을 찾았다는 뜻입니다. 실제 완료 여부는 해당 업무와 회차를 조회해야 알 수 있습니다. 결과가 불분명하면 새 ID로 재전송하지 마세요.

0.14.0부터 대화·업무 관리 권한에서 `task preview` 또는 MCP `task.preview`의 선택 필드 `dailyWarning`으로 한도 경고를 확인할 수 있습니다. `dailyBlocked: true`이면 지시를 중단하고 앱에서 남은 호출 수를 확인하세요. 다른 업무의 예약 때문에 실제 시작 시점에 허용량이 바뀔 수 있습니다. 외부 AI에 한도 변경 권한이나 프로젝트의 하루 토큰 집계를 제공하지 않습니다. [집계 범위](team-usage.md)

0.10.0부터 프로젝트 조회의 정책 요약으로 파일 추가, 이동·삭제, 언어별 검사 허용 여부를 구분합니다. `task files`의 `deleted`는 검토한 변경에서 삭제된 경로입니다. 이동 양쪽이 공개 가능한 경우에만 `movedFrom` 또는 `movedTo`가 포함됩니다. 원본 반영 상태는 별도로 확인하세요.

0.12.0의 `project knowledge`와 MCP 지식 조회는 유효한 최근 90일의 직접 작성한 공통 기억만 다룹니다. 만료되었거나, 외부 공유가 해제되었거나, 승인 전인 제안은 제외합니다. 조회 결과가 비어 있더라도 기억 자체가 없다고 단정하지 마세요. [기억 확인과 공유](knowledge.md)

0.11.0부터 프로젝트 정책의 `browserChecks`는 허용 여부입니다. CLI·MCP에서 실제 판정은 해당 회차의 검사 결과로 확인합니다. 캡처는 외부 도구에 제공하지 않습니다. [화면 검사 범위](browser-qa.md)

0.13.0의 [업무 현황과 미전송 초안](owner.md)은 대표 전용입니다. CLI와 MCP가 연결 중 끊겼다면 새 요청을 만들기 전에 기존 업무와 최신 회차부터 조회하세요. 실행과 확인에 쓰는 권한은 그대로 유지됩니다.

## 처음 연결하기

1. Windows에서 일반 모드로 `omdc.exe`를 연다. **전역 설정 → 외부 AI 연동 → 프로젝트 연결**에서 한 프로젝트에 **조회만**을 선택한다.
2. 같은 화면에서 OMDC CLI 연결을 진단한다. **Codex 스킬**을 설치하면 AI가 업무를 찾고 필요한 근거만 조회하는 방법을 참고한다. **MCP 서버**를 등록하면 AI가 명령어를 조립할 필요 없이 도구를 호출할 수 있다. 둘은 독립적으로 설치하고 제거할 수 있다.
3. Codex를 다시 열어 “OMDC 예제 프로젝트에서 내가 검토할 업무와 남은 위험만 알려 줘”라고 요청한다. 예제 대신 실제 허용한 프로젝트 이름을 쓴다. 응답을 확인한 뒤 꼭 필요한 권한만 추가한다.

연결은 기본으로 꺼져 있다. OMDC 안에서 AI 직원이 외부 도구를 쓰도록 허용하는 설정과 별개다. 외부 AI가 OMDC를 다시 호출하는 반복 작업을 만들지 않는다. 데모, 브라우저 서버 또는 다른 Windows 계정에서는 일반 모드의 키를 사용할 수 없다.

| 프로젝트 권한 | 허용하는 일 |
| --- | --- |
| 조회만 | 업무와 담당자, 공유된 목표, 자동 보완 이력, 보고서, 검증·CI 기록을 확인하고 목표 초안을 정리한다. |
| 조회·대화 | 댓글을 쓰고 기술이사에게 질문하거나 지시 초안을 만든다. 실제 Codex 호출에는 계정 사용량이 발생할 수 있다. |
| 대화·업무 관리 | 업무 실행, 취소와 보고서 보완을 요청한다. 변경 코드 본문은 프로젝트별 별도 허용이 필요하다. |

**업무 완료와 완료 취소는 대표가 앱에서 결정한다.** v0.8.0부터 이전 클라이언트가 보내는 `task.complete`와 `task.reopen`도 서버에서 거부한다. 외부 AI는 목표 설정이나 자동 보완을 승인할 수 없고, 원본 반영·GitHub 푸시·배포 승인, 업무 삭제, 권한 변경도 할 수 없다. CI 조회는 OMDC에 기록된 결과를 보여 준다.

## 이전 해결 사례와 사용량 찾기

예를 들어 “지난번 검색 조건이 풀리던 문제를 어느 업무에서 고쳤고 어떤 파일이 바뀌었나요?”라고 묻는다. **조회만** 권한으로 가능한 작업이다. 먼저 적은 양을 검색한 뒤 해당 업무와 회차의 근거를 확인한다.

```powershell
.\omdc-cli.exe task list --project "예제" --query "검색 조건" --fields number,title,status --limit 3 --json
.\omdc-cli.exe project knowledge "예제" --query "검색" --limit 2 --json
.\omdc-cli.exe project sources "예제" --query "검색" --limit 3 --json
.\omdc-cli.exe task impact 1 --project "예제" --round 1 --json
.\omdc-cli.exe task usage 1 --project "예제" --fields calls,known,tokens,input,output,cachedInput --json
.\omdc-cli.exe task usage 1 --project "예제" --round 1 --full --limit 2 --json
```

| 질문 | MCP 도구와 동작 | 범위 |
| --- | --- | --- |
| 비슷한 업무를 했나? | `omdc_task_list`의 `project`와 `query` | 최근 업무 최대 200건의 제목과 보고서·보완본 중 외부에 표시할 수 있는 내용에서 검색한다. 지시 원문과 댓글, 내부 로그는 검색하지 않는다. `full`의 `matched`에서 제목 일치 또는 일치한 최신 보고서의 회차와 버전을 확인한다. |
| 대표가 공유한 지침이 있나? | `omdc_workspace`의 `project.knowledge` | 대표가 외부 AI에 공유한 프로젝트 공통 기억만 제공한다. AI 직원용 공유와는 별도다. 기본 120자 미리보기를 검색하고 `full`로 최대 420자까지 조회한다. |
| 관련 파일의 후보는? | `omdc_workspace`의 `project.sources` | 최근 최대 50회차에서 업무 제목 또는 상대 경로에 검색어가 있는 파일을 찾는다. 일치하는 파일마다 가장 최근 기록의 업무 번호와 회차를 표시한다. |
| 실제 변경 범위는? | `omdc_task_read`의 `impact` | 해당 회차의 전송 대상(`selected`), 전송 근거가 있는 파일(`read`), 수정 제안(`proposed`), 최종 기록(`changed`)을 구분한다. 한 파일에 여러 항목이 해당될 수 있다. `full`의 `priorChanges`는 이전 50회차 중 같은 경로를 실제로 변경한 최근 3건까지 표시한다. 경로가 같아도 현재 코드의 의존 관계는 추가로 확인해야 한다. |
| AI 작업량은? | `omdc_task_read`의 `usage` | 해당 회차 실행 기록에서 주 호출과 보조 호출의 토큰을 집계한다. `full`로 개별 시도와 도구별 수치를 살펴본다. |

조회할 프로젝트를 명시하고 검색어는 120자 이내로 입력한다. 검색은 부분 문자열 기준이며 `%`와 `_`는 그대로 찾는다. `recentOnly`가 참이면 더 오래된 기록은 검색에서 제외됐다. 파일 후보와 영향 범위는 이전 실행 당시의 기록이다. 두 조회 모두 `selected`에 전송 전 취소된 파일도 포함한다. `read`는 실제 실행(`live`)에서 자료 전송이나 모델 응답, 사용량이 확인된 파일만 센다. AI가 그 내용을 활용했는지는 알 수 없다. `read`가 거짓이면 전송 여부를 단정하지 않는다. 현재 폴더, 소스 본문과 로컬 색인을 열지 않는다. `closedChangesKnown`이 거짓이면 최종 변경 여부를 단정하지 않는다. 변경 기록과 원본 반영 여부는 각각 `task files`와 `task brief`로 대조한다.

사용량에서 `attempts`는 작업 시도, `calls`는 전송 또는 모델 응답이 기록된 주 호출과 별도 보조 호출 수, `known`은 토큰이 확인된 호출 수다. 일부만 기록되면 전체 `tokens`는 `null`이고 `knownTokens`에 확인한 합계만 표시한다. `cachedInput`은 `input`에 포함된다. `memoryCount`는 전달한 기억 항목 수다. 모델이 실제로 채택했는지는 알 수 없다. `promptBytes`와 `savedBytes`는 각각 전송한 프롬프트 텍스트와 중복을 제거한 텍스트의 UTF-8 바이트 수다. 상세 보기의 `excludedSourceCount`와 `excludedSourceBytes`는 경로만 알리고 전달하지 않은 읽기 전용 파일 본문의 수와 크기다. 토큰 절감량이나 실제 청구액으로 환산하지 않는다. `live`로 모의 실행을 구분한다.

앱과 CLI 버전이 다르면 `capabilities`의 `contextReads`와 `taskQuery`를 확인한다. 새 조회 명령은 0.9.0 이상에서 지원한다. 기존 API 1 명령과 여섯 MCP 도구의 이름은 유지한다.

## 목표를 검토하고 초안 제안하기

“예제 프로젝트 1번의 미달 기준과 자동 보완이 멈춘 이유를 알려 줘. 새로 실행하지는 마.”처럼 요청한다. 처음에는 요약을 읽고 필요한 부분만 추가로 연다.

```powershell
.\omdc-cli.exe task brief 1 --project "예제" --fields revision,status,goal --json
.\omdc-cli.exe task goal 1 --project "예제" --fields shared,objective,criteria,review --json
.\omdc-cli.exe task goal-history 1 --project "예제" --limit 3 --json
.\omdc-cli.exe task goal-history 1 --project "예제" --round 2 --limit 1 --full --json
.\omdc-cli.exe task goal-draft 1 --project "예제" --text "주문 검색 조건 유지`n목록으로 돌아와도 필터 유지`n현재 페이지 번호 유지" --budget 2 --json
```

MCP에서는 `omdc_task_read`의 `action`을 각각 `brief`, `goal`, `goal-history`, `goal-draft`로 지정한다. 변화가 있을 때만 받으려면 `omdc_task_wait`에 같은 업무의 최신 `sinceRevision`과 `fields`를 전달한다.

- **목표**에서 `shared`가 참이면 해당 실행에서 공유한 목표와 기준을 읽을 수 있다. 로컬에만 저장한 내용은 공유하지 않는다. `--round`를 지정하면 그 회차의 목표를 읽는다. 새 목표에 이전 판정을 붙이지 않는다.
- **보완 이력**은 최근 단계가 먼저 나온다. `--full`로 확인 가능한 판정 근거, 검증 결과, 커밋과 파일을 요청한다. `calls`와 `tokens`는 단계별 기록값이므로 그대로 더해 총사용량으로 간주하지 않는다. 검증 기록은 참고 자료이며 실행할 명령이 아니다.
- **목표 초안**은 첫 줄에 목표(240자 이내), 다음 줄에 서로 다른 기준 1~6개(각 180자 이내)를 적는다. `--budget`은 1~5회이며 생략하면 1회다. `--stdin`도 지원한다. 서버에서 형식을 확인하고 돌려줄 뿐 목표 저장, 모델 호출, 업무 실행은 하지 않는다. 대표가 제안을 검토한 뒤 [앱에서 직접 설정](goal-mode.md)한다.

## 적은 정보로 업무를 확인하는 방법

앱과 같은 폴더의 PowerShell 예시다. 프로젝트 이름과 번호는 가상 값이다. 업무 번호가 같은 프로젝트가 여러 개일 수 있으므로 프로젝트나 고유 ID를 명시한다.

```powershell
.\omdc-cli.exe status --json
.\omdc-cli.exe status --project "예제" --fields projectId,counts --json
.\omdc-cli.exe project tree "예제" --json
.\omdc-cli.exe task list --project "예제" --status review_pending --limit 5 --json
.\omdc-cli.exe task brief 1 --project "예제" --fields status,qa,revision,round,seq,goal --json
.\omdc-cli.exe task risks 1 --project "예제" --json
.\omdc-cli.exe task events 1 --project "예제" --after 12 --json
.\omdc-cli.exe task wait 1 --project "예제" --until attention_required --fields status,round,revision,qa,nextAction --timeout 60 --json
.\omdc-cli.exe task wait 1 --project "예제" --since-revision 35 --fields status,revision,goal --timeout 60 --json
.\omdc-cli.exe task submit --help
```

- **프로젝트별 현황**은 v1.0.0에서 사용할 수 있다. `status`는 허용된 프로젝트 전체를 집계한다. 한 프로젝트만 확인할 때는 `--project`로 범위를 정하고 응답의 `projectId`를 확인한다. MCP에서도 `omdc_status`에 `project`와 `fields`를 지정한다. 이전 버전에서 `projectId`가 없으면 응답을 프로젝트별 수치로 사용하지 않는다.
- `--json`은 성공 시 `ok`와 `data`, 오류 시 `error.code`와 `error.message`를 반환한다. `--schema`로 명령별 인자를 확인한다. 긴 지시는 UTF-8 표준 입력과 `--stdin`을 사용한다.
- 요약을 먼저 보고 필요한 회차와 근거만 추가로 요청한다. `--fields`, `--limit`, `--cursor`, `--max-bytes`로 범위를 줄인다. 이벤트는 마지막으로 받은 순번 다음부터 조회한다. 회차가 바뀌면 순번을 다시 확인한다.
- 반복 조회 대신 `task wait` 또는 `ci wait`를 사용한다. 대기 시간이 지나거나 연결이 끊기면 상태를 다시 읽는다. 대기를 끝내도 실행 중인 업무는 계속된다.
- `task wait --since-revision 35`의 35는 직전 조회에서 받은 업무 버전으로 바꾼다. 검토 대기·완료 상태에서도 댓글, 대표 결정, 목표 변경, 새 회차를 기다릴 수 있다. 이때 `--after`는 함께 쓰지 않는다. 한 회차의 이벤트만 기다리려면 `--round 2 --until changed --after 12`를 사용한다. 대기 명령의 `--fields`는 `state` 안의 항목만 고르며 `matched`, `terminal`, `timedOut`은 유지한다.
- 요약의 `goal`에서 상태, 한도, 남은 실행 횟수, 기준 수를 확인한다. `goal.review`에는 해당 회차 최종 판정의 검증·미달·미확인 개수가 담긴다. 판정이 없으면 `null`이다. 자동 보완을 사용하면 `automatic`, `autoUsed`에 설정 여부와 사용 횟수가, 단계 기록이 있으면 `lastOutcome`에 최근 결과가 표시된다. 목표를 일시정지했거나 자동 보완이 켜져 있거나 한도를 소진했거나 업무를 완료한 경우 외부 도구의 후속 업무 미리보기와 실행을 차단한다.
- `task comment`는 메모를 남긴다. `task chat`과 `task reply`는 기술이사에게 전달한다. `task discuss`, `task draft`, `task followup`으로 의논하거나 초안을 만든 뒤 내용을 검토한다. 실제 지시는 `task submit`에서 시작한다. 프로젝트에 설정한 실행 한도는 자동으로 적용된다. 도메인만 정하고 채널을 기술이사에게 맡기려면 `task draft`에 `--domain`을 지정한다. 채널까지 확정했다면 `--channel`을 함께 사용한다. 미리보기는 `task preview` 또는 `--dry-run`을 사용한다. 미리보기 자체는 권한이나 실제 실행 성공을 보장하지 않는다.
- 유료 호출과 변경 요청에는 사용자 지시를 확인한 뒤 `--confirm`과 요청마다 고유한 `--request-id`를 준다. 기존 업무에는 최신 요약의 `--revision`도 필요하다. 응답이 유실되면 동일한 요청 ID와 입력으로 결과를 확인한다. 충돌·결과 불명 상태에서 새 ID로 재실행하지 않는다. 승인 대기와 QA 통과를 구분한다.

## 외부에서 끝낸 작업 등록

프로젝트의 **대화·업무 관리** 권한으로 `task record`를 사용한다. 원래 요청은 `--text`, 변경 내용과 검증 결과, 미확인 사항은 `--report`에 적는다. 긴 보고서는 `--report` 대신 `--report-stdin`으로 UTF-8 표준 입력에서 읽을 수 있다. 인증 정보나 로컬 절대 경로는 제외한다.

```powershell
.\omdc-cli.exe task record --project "예제" --domain "개발" --channel "기능 개발" --title "목록 조회 개선" --text "조회 지연을 줄여 주세요." --report "격리 환경에서 쿼리를 수정하고 회귀 검사를 통과했습니다. 원본은 그대로입니다." --dry-run --json
```

1. 미리보기에서 프로젝트, 도메인, 채널과 `selectedFiles: 0`, `callLimit: 0`을 확인한다.
2. 등록 지시를 확인한 뒤 `--dry-run`을 `--request-id <고유한-ID>`와 `--confirm`으로 바꾼다. MCP에서는 `omdc_task_write`의 `action`을 `record`로 지정하고 `project`, `domain`, `channel`, `title`, `text`, `report`를 전달한다. 미리보기에는 `dryRun`, 등록에는 `requestId`와 `confirm`을 사용한다.
3. 반환된 `postId`로 `task brief`와 `task report`를 조회한다. 새 업무는 `external: true`, `review_pending`으로 등록된다. OMDC는 소스 전송, AI 실행, QA 검증, 원본 반영을 수행하지 않는다. 대표가 앱에서 보고를 검토한 뒤 직접 업무를 완료한다.

### 외부 자료를 항목별로 등록하고 확인하기

1.3부터는 위의 필수 입력을 유지하면서 선택 자료를 함께 보낼 수 있다. 먼저 `capabilities`의 `externalReport`가 참인지 확인한다. 1.2에서는 기존 `report`만 사용한다. 결론과 사용자가 체감할 변화를 먼저 쓰고, 실패한 검사와 대표가 결정할 사항은 본문에도 짧게 남긴다. 근거가 없는 커밋 설명이나 결과 수치는 비워 둔다.

다음은 PowerShell 7에서 가상의 자료를 미리 보는 예다. CLI에서는 `--details`에 JSON 문자열을 주거나 `--details-stdin`으로 UTF-8 JSON을 전달한다. 표준 입력은 한 항목에만 사용할 수 있다. MCP에서는 `omdc_task_write`의 `record`에 `details` 객체를 추가한다.

```powershell
$details = @{
  summary = '검색한 목록을 다시 열 때 대기 시간이 줄었습니다.'
  changes = @('목록을 다시 열면 직전 검색 결과를 보여 줍니다.')
  commits = @(@{id='a1b2c3d4'; title='검색 결과 재사용'})
  files = @(@{path='src/list.ts'; kind='modified'; added=3; removed=1})
  checks = @(@{name='작은 화면'; status='failed'; detail='검색 버튼이 가려집니다.'})
  metrics = @(@{name='같은 검색 재시도'; before='2초'; after='1초'})
  risks = @('실제 운영 환경에서는 아직 측정하지 않았습니다.')
  original = 'unchanged'
  next = '작은 화면에서 버튼을 다시 확인한 뒤 반영 여부를 결정해 주세요.'
}
$details | ConvertTo-Json -Depth 4 -Compress | .\omdc-cli.exe task record --project "예제" --domain "개발" --channel "기능 개발" --title "목록 조회 개선" --text "조회 지연을 줄여 주세요." --report "다시 여는 시간이 줄었지만 작은 화면 검사는 실패했습니다. 원본은 그대로입니다." --details-stdin --dry-run --json
```

미리보기에서 `detailFields`로 접수할 항목을 확인한다. 자료가 있어도 `selectedFiles`는 0이다. 입력한 경로는 설명이며 파일이나 작업본을 열지 않는다. 접수할 때도 같은 자료를 함께 전달한다. 공백을 압축한 `details`의 한도는 UTF-8 기준 32 KiB이며, 연동 요청 전체는 64 KiB 이하다. 하나 이상의 항목을 입력하고 상세 한도는 `omdc-cli schema task record --json`에서 확인한다.

| 항목 | 입력 방법 |
| --- | --- |
| `summary`, `next` | 핵심 결과와 필요한 결정·후속 조치를 각 600자 이내로 쓴다. |
| `changes`, `risks` | 주요 변경과 미확인 사항을 각각 20건까지, 건당 400자 이내로 쓴다. |
| `commits` | 50건까지 7~64자리 16진수 `id`를 기록하고 확인한 `title`만 덧붙인다. |
| `files` | 100건까지 `/`로 구분한 상대 경로 `path`를 쓴다. `kind`는 `added`, `modified`, `deleted`, `moved` 중 하나다. `added`, `removed`는 줄 수를 알 때만 적는다. |
| `checks` | 32건까지 `name`과 `status`를 쓴다. `passed`, `failed`, `skipped`, `unknown` 중 하나를 고르고 필요하면 `detail`에 근거를 적는다. |
| `metrics` | 20건까지 `name`에 측정 조건을, `before`와 `after`에 단위가 같은 측정값을 문자열로 쓴다. |
| `original` | 제출자가 파악한 원본 상태를 `applied`, `unchanged`, `unknown` 중 하나로 표시한다. |

등록 후에는 `task external` 또는 `omdc_task_read`의 `external`을 사용한다. 기본 응답은 제출된 요약, 위험, 원본 상태, 후속 조치와 항목별 건수다. 검사 자료가 있으면 `counts.failed`가 실패 건수를 알려 준다. 업무 번호와 회차는 실제 값으로 바꾼다.

```powershell
.\omdc-cli.exe task external 1 --project "예제" --round 1 --fields checks,risks --json
.\omdc-cli.exe task external 1 --project "예제" --round 1 --fields commits,files --json
```

MCP의 `fields`에는 `["checks","risks"]`처럼 배열을 쓴다. 전체 자료가 필요할 때만 `--full`을 사용한다. `external: true`는 제출자가 작성했다는 표시다. `available: false`이면 구조화된 자료가 없는 회차이므로 `task report`에서 본문을 읽는다. 누락된 검사는 통과로 해석하지 않는다. 경로가 제외되면 `omittedFiles`로 개수를, 민감한 문구 등이 가려지면 `redactedOrShortened`로 확인한다.

**외부 제출 내용은 승인이나 OMDC의 검증 이력에 영향을 주지 않는다.** `task tests`는 OMDC가 기록한 검사만, `task brief`의 `originalModified`는 OMDC의 원본 변경 여부만 나타낸다. 제출자가 반영했다고 적더라도 OMDC는 실제 원본이나 Git 이력을 조회하지 않는다.

## Codex 및 다른 MCP 클라이언트

표준 입출력으로 `omdc-cli.exe mcp serve`를 실행한다. 서버는 `omdc_status`, `omdc_workspace`, `omdc_task_list`, `omdc_task_read`, `omdc_task_wait`, `omdc_task_write` 여섯 도구를 제공한다. 프로젝트와 API 권한은 CLI와 동일하다. 같은 동작을 두 경로에서 반복 호출하지 않는다. [MCP 도구 목록 캐시 규격](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching)에 따라 서버와 도구 목록에만 60초짜리 비공개 캐시 정보를 제공한다. 앱에서 등록하면 Codex 설정 파일의 `[mcp_servers.omdc]`에 실행 경로와 인자만 들어간다. 스킬은 Codex 홈의 `skills/omdc` (기본 `~/.codex/skills/omdc`)에 설치한다. 기존 동명 항목과 직접 수정한 파일은 덮어쓰지 않는다.

## 개인정보와 연결 해제

같은 Windows 계정의 앱들이 공유하는 권한이다. 신뢰하는 클라이언트에만 연결한다. 클라이언트가 받은 자료를 자체 모델에 보낼 수 있다. 인증값·개인정보는 지시문에 넣지 않는다. 민감한 패턴을 가리는 처리에는 한계가 있다. 키는 설치 폴더별로 Windows 자격 증명 관리자에 저장하고 DB에는 키의 해시를 보관한다. 앱 위치를 옮기면 고급 설정에서 키를 재발급하고 스킬·MCP 경로를 확인한다.

앱의 최근 호출 기록은 명령, 호출 경로, 시각, 결과와 응답 바이트 수를 보여 준다. 최근 500건의 합계는 모델 토큰 수나 요금이 아니다. 별도로 중복 실행 방지용 처리 기록과 의논 초안을 로컬 DB에 보관한다. 초안 참조는 하루 동안 유효하다. 만료 후 다음 쓰기 처리에서 대화·초안 응답 캐시를 비운다. 키 재발급이나 연결 해제 시 전체 캐시를, 특정 프로젝트의 대화 권한을 해제하면 해당 프로젝트의 캐시를 비운다. 이미 생성된 업무와 채팅 이력, 중복 실행 방지 기록은 남는다.

## 개발 검증

`npm.cmd run build`, `npm.cmd run native:test`, `npm.cmd run qa -- scripts/agent-verify.mjs` 순으로 실행한다. 마지막 검사는 임의 포트와 임시 키를 사용해 데모 업무와 외부 보고를 등록하고, CLI·MCP의 선택 조회 결과와 권한 차단, 재접속, 중복 요청, 응답 크기를 대조한다. 실제 모델이나 GitHub를 사용하지 않는다. 응답 길이는 요청 내용과 회차에 따라 달라진다.

v0.7.0 격리 시나리오에서 같은 업무의 HTTP 상세 응답은 2,485바이트, CLI 요약은 704바이트였다. `id,status,round,revision,qa` 다섯 항목을 골라 조회한 결과는 CLI 129바이트, MCP 387바이트였다. 이 비교에는 모델에 전달하는 스킬 지침, 도구 목록, 이전 대화가 포함되지 않는다. 실제 사용 토큰이나 청구액 절감률을 뜻하지 않는다.

같은 데모의 검토 대기 응답에서 `status,round,revision,qa,nextAction`만 선택하면 CLI는 762바이트에서 171바이트로, MCP는 1,719바이트에서 481바이트로 줄었다. MCP는 텍스트와 구조화 응답을 모두 포함한다.
