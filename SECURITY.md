# Security and privacy

Oh My Dev Company is a Windows source preview for one person on a trusted PC. Keep the board on loopback. The app has no multi-user authentication. Do not expose it through a tunnel, reverse proxy or public network.

## Report a security concern

If this repository offers **Report a vulnerability** in its Security tab, use that [private reporting channel](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository). If the option is missing, no other private contact is listed here. Keep the details private. If public issues are available, you can ask the maintainers to enable private reporting without describing the problem.

In a private report, include the affected commit or version, Windows version, mode (demo, browser or desktop), expected behavior, observed impact and the smallest reproduction you can give with synthetic data. Keep credentials, customer data, private source, raw logs, databases and account screenshots out of reports. Avoid public issues and pull requests for sensitive details or fixes until disclosure is coordinated.

## Know what leaves the PC

The native Windows app requests public release metadata from `api.github.com/repos/YoungsikMoon/oh-my-dev-company/releases/latest` at startup, on reconnection and every six hours while online. GitHub receives ordinary network information such as the client IP address. This request sends no repository files, account token, task content or project paths. Demo checks are manual. The download button opens the official project's release page in your default browser. The app does not download, install or execute an update.

Extract the official ZIP to a fresh folder under your control. Keep the included files together. The Windows distribution uses `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` for its database, working copies, backups and app-specific login. The source checkout uses the sibling directory described below. Never share either directory.

Review **전역 설정 → AI 연동 → 외부로 보내는 정보** before connecting a real project. Permissions for project files, AI conversation, web research and external tools are separate. Live AI calls can count toward account limits. Check each external provider's terms and costs.

**Planning a new task.** With director chat enabled, each planning turn sends the current discussion, project name, applicable rules, eligible channel names and any shared domain context to OpenAI. Images require consent for that request. Planning does not read project source files. Keep secrets out of messages and screenshots. OMDC holds this discussion in the current window and records a request identifier for duplicate protection. Stopping the reply cannot retract information already sent. Only the reviewed task and its selected materials go into the execution flow when you click **이대로 업무 지시**.

| Action                                      | Data flow and precautions                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.cmd run doctor` and `npm.cmd run demo` | The environment check runs locally. The demo simulates work without calling Codex. Package installation and Rust builds may download dependencies. Use the sample tasks and the temporary folder printed by the demo.                                                                                                                                                         |
| ChatGPT sign-in and connection checks       | The browser handles authentication. The app contacts OpenAI through Codex to check the account and available models. Signing in does not share project files.                                                                                                                                                                                                                 |
| Analysis and development                    | Tasks can send instructions, selected file contents, project rules, skill instructions and tool results to OpenAI. Read-only analysis also shares context. Check files locally. The selection preview shows paths and reasons only.                                                                                                                                           |
| AI director and follow-up drafts            | OpenAI receives your current text, relevant instructions, recent messages, reports and work rules for this task. Before sending, **댓글로만 남기기** saves a local comment excluded from AI context. After a response, **새 작업 없이 댓글로 저장** prevents a new run. It cannot retract the AI request.                                                                     |
| Domain context                              | Sharing is off by default. When enabled for a domain, permitted tasks and director conversations can include that domain’s description, instructions, channel, names of shared related domains and up to three relevant knowledge entries. Stale entries and entries linked to simulated reports are omitted. Path hints only rank files within existing project permissions. |
| AI domain suggestions and knowledge drafts  | Review the preview before sending it to OpenAI. Project suggestions can include permitted file names, document excerpts and recent task titles. A knowledge draft uses the selected task title and a report excerpt. Review suggestions before saving them.                                                                                                                   |
| Chat images                                 | Sharing requires a separate choice for each request. Inspect each image first. Saved images are re-encoded as JPEG and kept with the local message. Later requests do not automatically include them. Unclaimed local image uploads expire after 15 minutes and are removed on subsequent startup or upload.                                                                  |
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
- **전역 설정 → AI 연동 → 외부로 보내는 정보**에서 기능별 범위를 확인하세요. 기술이사 대화와 초안은 업무 대화와 보고 일부를 OpenAI에 보냅니다. 이미지 전송은 요청마다 따로 선택합니다. 전송 전에는 **댓글로만 남기기**로 PC에만 저장할 수 있습니다. AI가 답변한 뒤 댓글로 저장해도 이미 전송된 요청을 회수할 수 없습니다.
- 도메인별 **AI 맥락 공유**는 기본으로 꺼져 있습니다. 켜면 허용된 업무와 기술이사 대화에 해당 도메인의 설명·지침, 채널, 공유한 관련 도메인 이름과 관련 지식 최대 3건을 포함합니다. 재검토가 필요한 지식과 모의 보고에서 등록한 지식은 제외합니다. 경로를 입력해도 프로젝트의 파일 접근 범위는 늘어나지 않습니다.
- AI 도메인 구성 추천과 지식 초안은 OpenAI로 보내기 전에 미리보기를 확인하세요. 권한에 따라 프로젝트의 파일명·문서 일부·최근 업무 제목이나 선택한 업무의 제목과 보고 일부를 포함할 수 있습니다.
- 자동 선택한 스킬 지침과 직접 실행에 동의한 자료는 OpenAI에 전달될 수 있습니다. 플러그인에 포함된 기능은 하나씩 확인하세요. 허용한 MCP 조회는 설정한 값을 외부 서버로 보내고 결과를 Codex에 전달할 수 있습니다.
- **추천 설정 적용**을 저장하면 **웹 조사**도 켜집니다. 외부 검색 서비스에 업무 제목과 지시에서 만든 검색어를 보낼 수 있습니다. 필요하지 않으면 저장 전에 **세부 설정**에서 끄세요. 스킬 직접 실행에서 웹 검색을 허용하면 요청과 자료로 만든 검색어도 전달될 수 있습니다.
- `../ai-office-os-data/`와 로그인 정보를 공개하지 마세요. 재현에는 가상 자료를 사용하고 [테스트 폴더 정리 방법](README.ko.md#개발-테스트와-자동-정리)을 확인해 주세요.
