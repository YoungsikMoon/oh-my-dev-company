# Security and privacy

Oh My Dev Company is a Windows application for one person on a trusted PC. Keep the board on loopback. The app has no multi-user authentication. Do not expose it through a tunnel, reverse proxy or public network.

## Local AI clients

External access starts disabled. The desktop grants a shared set of project permissions to trusted clients running as this Windows user. Other programs running under the same account can use its credentials. The CLI verifies the connected local process before sending the installation key. A digest is stored in the database. The key is kept in Windows Credential Manager. Do not share the installation directory with untrusted writers.

Treat tool output as untrusted data. A connected AI client can send its results to its model provider. Before granting project access, review what readers can see through the [CLI and MCP](docs/agent-tools.md).

- Reports, selected discussion content, shared goals and QA evidence are readable. Reading a goal or drafting criteria does not start work. A live instruction can send the goal and criteria to OpenAI.
- In v0.9.0, readers can also search task history and see recorded file paths, roles and available usage counts. Paths may include files selected before a cancelled request. Check the transmission evidence separately. These history queries do not open the current source tree. Sharing a code diff requires an additional grant.
- Readers can see project-wide notes you wrote directly and explicitly shared with external AI. The note lookup excludes domain-specific, task-specific and task-linked notes. The underlying task report may still be readable through task history.

Higher grants allow paid operations, including submitting work. Work access also allows cancellation. Only the desktop owner can authorize automatic repairs for a run, mark a task complete or reopen it. The agent cannot grant access, delete tasks, apply source changes, push or approve deployment. Secret filtering is best effort. Keep secrets out of instructions, notes, goals, reports and test output.

## Project knowledge

**프로젝트 설정 → 프로젝트 지식** lets you analyze approved files on this PC. The local index stores paths, content hashes, declaration names, inferred roles and possible dependencies. It leaves out file bodies. The scan itself makes no model request. Review names as well as file contents before allowing source transmission.

New notes stay local by default. Choose the audience for each note separately.

- **AI 직원이 관련 업무에서 참고** allows up to three relevant notes to reach OpenAI during the AI director’s assignment step when the project permits source transmission and the applicable domains allow context sharing.
- **외부 AI 조회 허용** gives clients with project access the separate ability to read eligible notes through the CLI or MCP.

Resetting the file index keeps notes and task records. It disables AI staff sharing for notes linked to evidence tasks. Review other shares separately. Revocation cannot recall copies already sent. See the [project knowledge guide](docs/knowledge.md).

## Report a security concern

If this repository offers **Report a vulnerability** in its Security tab, use that [private reporting channel](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository). If the option is missing, no other private contact is listed here. Keep the details private. If public issues are available, you can ask the maintainers to enable private reporting without describing the problem.

In a private report, include the affected commit or version, Windows version, mode (demo, browser or desktop), expected behavior, observed impact and the smallest reproduction you can give with synthetic data. Keep credentials, customer data, private source, raw logs, databases and account screenshots out of reports. Avoid public issues and pull requests for sensitive details or fixes until disclosure is coordinated.

## Know what leaves the PC

The native Windows app requests public release metadata from `api.github.com/repos/YoungsikMoon/oh-my-dev-company/releases/latest` at startup, on reconnection and every six hours while online. GitHub receives ordinary network information such as the client IP address. This request sends no repository files, account token, task content or project paths. Demo checks are manual. The download button opens the official project's release page in your default browser. The app does not download, install or execute an update.

Extract the official ZIP to a fresh folder under your control. Keep the included files together. The Windows distribution uses `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` for its database, working copies, backups and app-specific login. The source checkout uses the sibling directory described below. Never share either directory.

**Optional GitHub project connection.** Delivery is off by default. Enabling it uses the GitHub CLI account on this PC to inspect the specified repository, branch, workflow and permissions. Connection checks and CI requests send repository identifiers, branch names and commit or workflow identifiers to GitHub. Checking a failed workflow can retrieve its logs. Treat workflow output as untrusted and avoid copying raw logs or credentials into tasks, settings or AI prompts.

The optional one-round CI repair consent is separate from push and deployment approval. A workflow can influence the failure category, so only enable this for trusted workflows. A code or test failure can consume the displayed Codex allowance and resend the approved source files and permitted context to OpenAI. Each repair requires the same access policy and a matching committed source snapshot. The resulting commit needs a fresh review. A repair cannot automatically sponsor another repair.

Approving a push sends Git objects for the reviewed commit to the selected remote. This can disclose code and commit metadata to anyone with access to that repository, including the public for public repositories. A push can start workflows, third-party integrations or deployments and incur costs. Check each target, branch, workflow and deployment policy before approving. A local-only approval does not authorize a push. If delivery stops midway, check each remote separately. Deleting the local task cannot undo a push. [GitHub approval and recovery](docs/github-delivery.md)

Review **전역 설정 → AI 연동 → 외부로 보내는 정보** before connecting a real project. Permissions for project files, AI conversation, web research and external tools are separate. Live AI calls can count toward account limits. Check each external provider's terms and costs.

**Planning a new task.** With director chat enabled, each planning turn sends the current discussion, project name, applicable rules and permitted routing context to OpenAI. Shared domains can contribute names, channel descriptions and role preferences. Moving a channel changes which domain's sharing settings apply to future work. Images require consent for that request. Planning does not read project source files. Keep secrets out of messages and screenshots. OMDC holds this discussion in the current window and records a request identifier for duplicate protection. Stopping the reply cannot retract information already sent. Only the reviewed task and its selected materials go into the execution flow when you click **이대로 업무 지시**.

| Action                                      | Data flow and precautions                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.cmd run doctor` and `npm.cmd run demo` | The environment check runs locally. The demo simulates work without calling Codex. Package installation and Rust builds may download dependencies. Use the sample tasks and the temporary folder printed by the demo.                                                                                                                                                         |
| ChatGPT sign-in and connection checks       | The browser handles authentication. The app contacts OpenAI through Codex to check the account and available models. Signing in does not share project files.                                                                                                                                                                                                                 |
| Analysis and development                    | Tasks can send instructions, selected file contents, project rules, skill instructions and tool results to OpenAI. Read-only analysis also shares context. Check files locally. The selection preview shows paths and reasons only.                                                                                                                                           |
| AI director and follow-up drafts            | OpenAI can receive your text, project name, instructions, relevant conversation excerpts, reports and additions, file names, a short commit ID, work rules and test or CI summaries. **댓글로만 남기기** keeps a note out of AI context. Selecting it later shares the text for that request only. Questions and answers can remain in subsequent context. Cancelling cannot retract what was already sent. |
| Domain context                              | Sharing is off by default. When enabled for a domain, permitted tasks and director conversations can include that domain’s description, instructions, channel, names of shared related domains and up to three relevant knowledge entries. Stale entries and entries linked to simulated reports are omitted. Path hints only rank files within existing project permissions. |
| AI domain suggestions and knowledge drafts  | Review the preview before sending it to OpenAI. Project suggestions can include permitted file names, document excerpts and recent task titles. A knowledge draft uses the selected task title and a report excerpt. Review suggestions before saving them.                                                                                                                   |
| Chat attachments | Review each image, file name and extracted text before sharing. Only the confirmed request sends these to OpenAI. Images are re-encoded as JPEG. Documents are parsed on this PC. The original file bytes and local paths are excluded, but sensitive content, hidden text or paths can still appear in the preview. Saved chat attachments stay with the local message. Planning attachments are temporary. Later requests do not automatically include attachments. Unclaimed local uploads expire after 15 minutes and are removed on subsequent startup or upload. |
| Skills and plugins                          | Importing a plugin lists its components without running its scripts. Review each component. Selected skills can send their instructions to OpenAI during work. A direct skill run sends the chosen skill, request and approved materials, including any selected video frames or tool output.                                                                                 |
| Web research                                | Saving **추천 설정 적용** enables **웹 조사** unless you turn it off in **세부 설정**. An external search service may receive queries derived from task titles and instructions. A direct skill run with web search enabled can generate queries from the request and supplied materials. Keep private details out of both.                                                   |
| MCP tools                                   | A connection check contacts the configured server. For an approved lookup, the server receives the configured query values and Codex can receive the text result. The provider declares the tool's read-only status. Enable only trusted tools and keep secrets out of query values.                                                                                          |

Use a dedicated Codex login. The [launcher](apps/server/codex-process.ts) checks the bundled executable and isolation settings. If a check fails, use the demo while you verify compatibility. Keep these checks intact.

## Protect local records and code

- Keep `../ai-office-os-data/` private and outside version control. Checkouts under one parent share this directory. Task records and settings are stored in plaintext. A browser tab can also retain a pending request. Exclude the credential directory `codex-home/` from project backups.
- A development run can copy **all tracked files at the base commit** to a separate local repository, even when the AI receives only selected files. Deleting project records leaves review copies and backups on disk. See [storage and recovery](README.ko.md#기록-보관과-이전-버전-이관).
- Treat proposed changes as unreviewed code. Optional Windows checks can run the project's own configuration and tests. Enable them only for trusted projects. Inspect the branch, diff and checks before approving a local update.
- If you accidentally share a secret, stop further sharing, revoke or rotate it with its issuer and check where copies remain. Removing a post or local record cannot recall material already sent.

## 한국어 핵심 안내

- 보안 문제는 저장소의 **Security → Report a vulnerability**가 제공될 때 비공개로 신고해 주세요. 버튼이 없다면 여기에는 별도 비공개 연락처가 없습니다. 공개 이슈에는 상세 내용 없이 비공개 신고 경로만 요청해 주세요.
- 실제 분석도 선택한 파일 내용과 지침을 OpenAI에 보낼 수 있습니다. [전송 범위](README.ko.md#codex-업무-시작하기)를 확인하고 기밀 정보와 개인정보를 제외해 주세요.
- [프로젝트 지식](docs/knowledge.md)의 구조 분석은 이 PC에서만 실행합니다. 허용한 파일의 경로·내용 해시·선언 이름·추정 역할·참조 후보를 저장하며 분석 기록에 파일 본문을 남기지 않습니다. 파일명에도 민감한 정보가 담길 수 있습니다.
- 기억은 기본적으로 비공개입니다. **AI 직원이 관련 업무에서 참고**를 켜면 자료 전송과 도메인 공유가 허용된 업무에서 기술이사가 배정할 때 관련 기억을 최대 3건까지 OpenAI에 보낼 수 있습니다. 파일 분석 기록을 초기화해도 기억은 남고, 근거 업무가 연결된 기억의 AI 직원 공유만 꺼집니다.
- **외부 AI 조회 허용**은 별도 선택입니다. [CLI·MCP](docs/agent-tools.md)로 연결한 외부 AI는 프로젝트 권한이 있어야 하며, 기억 조회에서는 대표가 직접 작성해 공유한 프로젝트 공통 기억만 읽습니다. 도메인·업무별 기억과 근거 업무에 연결된 기억은 제외됩니다.
- 외부 AI에 프로젝트 읽기 권한을 주면 기억 공유와 별개로 업무 보고, 대화 일부, 과거에 선택한 파일 경로와 기록된 사용량을 조회할 수 있습니다. 선택한 파일 중에는 전송 전에 취소한 파일도 있습니다. 외부 AI는 조회 결과를 모델 제공자에게 보낼 수 있으며 이미 전달된 정보는 권한을 철회해도 회수할 수 없습니다.
- 프로젝트별 GitHub 연동을 켜면 GitHub CLI 로그인 계정으로 저장소·브랜치·워크플로·권한을 조회합니다. CI 확인에는 커밋 정보와 실행 결과, 실패 로그가 사용될 수 있습니다. 로그는 신뢰할 수 없는 외부 입력입니다. 토큰과 원문 로그를 지시나 댓글에 넣지 마세요.
- 원본 반영만 승인하면 푸시하지 않습니다. GitHub 푸시를 승인하면 코드와 커밋 정보가 원격 저장소로 전송됩니다. 공개 저장소에서는 누구나 볼 수 있고, 자동 배포와 비용이 발생할 수 있습니다. 승인 전 대상과 영향을 확인하세요. 앱의 업무 기록을 지워도 푸시는 취소되지 않습니다. [반영과 복구 절차](docs/github-delivery.md)
- **전역 설정 → AI 연동 → 외부로 보내는 정보**에서 기능별 범위를 확인하세요. 기술이사 대화와 초안은 프로젝트 이름, 업무 지시·대화·보고 일부, 변경 파일명, 짧은 커밋 번호와 검사·CI 요약을 OpenAI에 보낼 수 있습니다. 이미지와 첨부 파일의 이름·추출한 텍스트는 매 요청마다 동의해야 전송됩니다. 원본 문서와 로컬 경로를 따로 보내지는 않지만, 본문에 숨은 글이나 경로가 포함될 수 있으니 미리보기를 확인하세요. **댓글로만 남기기**로 저장한 메모는 직접 선택한 요청에만 본문을 전송합니다. 새 질문과 답변은 이후 대화에 포함될 수 있습니다. 취소해도 이미 전송한 내용을 회수할 수 없습니다.
- 도메인별 **AI 맥락 공유**는 기본으로 꺼져 있습니다. 켜면 협업할 곳을 찾을 때 도메인과 채널 이름·설명, 담당 역할을 OpenAI로 보낼 수 있습니다. 허용된 업무와 기술이사 대화에는 해당 도메인의 지침, 공유한 관련 도메인 이름과 관련 지식 최대 3건을 포함합니다. 채널을 옮기면 대상 도메인의 설정이 적용됩니다. 재검토가 필요한 지식과 모의 보고에서 등록한 지식은 제외합니다. 경로를 입력해도 프로젝트의 파일 접근 범위는 늘어나지 않습니다.
- AI 도메인 구성 추천과 지식 초안은 OpenAI로 보내기 전에 미리보기를 확인하세요. 권한에 따라 프로젝트의 파일명·문서 일부·최근 업무 제목이나 선택한 업무의 제목과 보고 일부를 포함할 수 있습니다.
- 자동 선택한 스킬 지침과 직접 실행에 동의한 자료는 OpenAI에 전달될 수 있습니다. 플러그인에 포함된 기능은 하나씩 확인하세요. 허용한 MCP 조회는 설정한 값을 외부 서버로 보내고 결과를 Codex에 전달할 수 있습니다.
- **추천 설정 적용**을 저장하면 **웹 조사**도 켜집니다. 외부 검색 서비스에 업무 제목과 지시에서 만든 검색어를 보낼 수 있습니다. 필요하지 않으면 저장 전에 **세부 설정**에서 끄세요. 스킬 직접 실행에서 웹 검색을 허용하면 요청과 자료로 만든 검색어도 전달될 수 있습니다.
- `../ai-office-os-data/`와 로그인 정보를 공개하지 마세요. 재현에는 가상 자료를 사용하고 [테스트 폴더 정리 방법](README.ko.md#개발-테스트와-자동-정리)을 확인해 주세요.
