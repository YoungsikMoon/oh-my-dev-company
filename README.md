# Oh My Dev Company

[한국어 안내](README.ko.md) · [Screenshot tour](docs/tour.md) · Windows x64 · Korean interface · [MIT](LICENSE)

**Oh My Dev Company (OMDC) is a Windows app for managing an AI development team in one conversation.** Describe the outcome you want, discuss it with the AI director and review the proposed task before you start.

Follow the handoffs across **Project → Domain → Channel**. Developers work in an isolated Git copy and a separate reviewer checks the result. You decide whether to apply the changes locally, push to GitHub or mark the task complete.

**[Download v1.0.0 for Windows x64](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip.sha256) · [Release notes](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v1.0.0) · [Changelog](CHANGELOG.md)

[Install or upgrade on Windows](#run-on-windows). **On a fresh installation**, open **omdc.exe** and choose **예시 프로젝트 열기** to explore without signing in. **Upgrading?** Back up your data first. Your existing projects stay in place. [Open the demo separately](#try-the-demo).

[![Welcome screen in a simulated Windows desktop environment with sign-in, project setup and sample work](docs/images/desktop-start-100.jpg)](docs/tour.md)

*Welcome screen in a simulated desktop environment with no projects or signed-in account.*

## Find a task and review the result

Open **업무 현황** (dashboard) to find work that needs attention. Open **최종 보고** (final report) to see what needs your decision.

- **Find a task.** The sidebar shows active categories first. Expand **상태 더 보기** for the rest. Search waits for a Korean character to finish composing. Use **필터 및 정렬** to narrow the list by status and assignee. **필터 초기화** keeps your search text and current view.
- **Keep your place in chat.** Typing in long conversations is faster. Sending a question brings it into view. Scroll up to read an earlier answer and the conversation stays in place.
- **Check an interrupted message.** If the delivery status is unclear, choose **확인 후 재시도**. OMDC checks for a saved message and resends the same request only if it finds no record.
- **Review the result.** Read the conclusion, the decision you need to make and any remaining risks. Expand the original report to inspect the evidence. Reading a report leaves the task in **검토 대기** (awaiting review). Choose **업무 완료** when you’re ready to close it.

[![Review a report and decide whether to close the task or request changes](docs/images/decision-100.jpg)](docs/images/decision-100.jpg)

## Ask about an image and a document together

> Compare the shipment counts in the screenshot with the targets in the Word document. Which site needs help first?

[![Sample order task with a shipment chart and a Word document attached to one message](docs/images/attachments-100.jpg)](docs/images/attachments-100.jpg)

1. Use the paperclip or drop up to six items into task chat or a planning conversation. Mix images with PDFs, Word, Excel or PowerPoint files, code, logs and CSV files.
2. Click the file name to [preview the text extracted on this PC](docs/images/attachment-preview-100.jpg). For scanned pages or embedded pictures, attach the relevant image separately.
3. Check the file names and text for sensitive details. Select **이번 요청에만 OpenAI로 전송** to share the approved images, file names and extracted text with OpenAI for this request only.

You can ask a question on a completed task. It stays complete after the reply. Starting a follow-up requires your confirmation. [Example and limits](docs/tour.md#attachments)

## Follow the team’s work

[![OMDC workflow in a sample project with the replay position and the team’s recorded steps](docs/images/replay-100.jpg)](docs/images/replay-100.jpg)

In this simulated task, open the card marked **보완 요청** to see why QA requested a revision. Follow the next two cards to check the fix and the second review. Choose **현재로** to return to the latest step.

When every step shares a channel, the workflow shows its path once in the header. If work crosses channels, each card shows its own path. Click the zoom percentage to return to **100%** or select **순서 보기** for a list. In full screen, Esc closes the details panel first. Press it again to exit full screen.

## Run on Windows

1. **Upgrading from a ZIP?** Close OMDC first. Back up the database, its companion files and any work copies you need under `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude the `codex-home` credential folder. The new ZIP uses the same data in normal mode. [Backup and recovery](README.ko.md#기록-보관과-이전-버전-이관)
2. Verify the [ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip) against its [SHA-256 file](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0/OMDC-1.0.0-windows-x64.zip.sha256). Extract the **entire archive** to a new local folder. The executable is unsigned and Windows may display a warning. Keep all files together. Node.js is included. The app requires [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Double-click **omdc.exe**. With no existing data, OMDC opens **처음 시작하기**. Choose **예시 프로젝트 열기** to explore a [sample task](#3-follow-a-sample-task) in a separate window. **업무 지시 연습** lets you draft a request without calling AI or creating a task. If you already have projects, run `.\omdc.exe --demo` from the extracted folder. [Demo screen](docs/images/first-run-100.jpg)
4. **For real work**, use a supported Microsoft Store Codex app. Choose **ChatGPT로 로그인** and sign in through your browser. Instructions and approved materials go to OpenAI and may count toward your account quota. Development tasks also require Git.

[![Register a local folder using the default domain and general task channel](docs/images/registration-100.jpg)](docs/tour.md#registration)

Choose **프로젝트 등록** or **프로젝트 → ＋ 추가** and select a local folder. The default route is **기본 → 일반 업무**. Open **채널 구성과 프로젝트 꾸미기** for more channels. Choose [**기술이사 대화 켜기**](#conversation-and-follow-ups) for your project, then open **새 업무 지시 → 의논하기**. Review the proposed task and materials before selecting **이대로 업무 지시**.

Click the version beside the app name to see [release history](CHANGELOG.md), check for stable updates or open the download page. Normal mode checks GitHub on startup, when connectivity returns and every six hours while online. The demo checks only on request. Installation is manual.

Source builds use a separate data location. When upgrading from 0.5, OMDC verifies a database backup before migrating to schema v4. Reports awaiting your completion decision appear under **검토 대기**. Existing local notes stay private until you choose to share them.

## What changed since v0.9.0

- **Find decisions faster.** The [owner dashboard](docs/images/owner-013.jpg) groups approvals, stalled runs and CI issues by project. Open a finished project to see its [completed tasks](docs/images/owner-100.jpg). [Recover unsent drafts](docs/owner.md) after a restart and decide whether to send them.
- **Keep useful project rules.** Review [AI suggestions](docs/images/memory-012.jpg) with their evidence. Decide which notes to save or share in [Project knowledge](docs/knowledge.md). OMDC flags older notes and some conflicting rules for review.
- **Check the proposed changes.** Inspect [package settings](docs/images/environment-010.jpg). In trusted projects, enable local [Python and Rust checks](docs/development-checks.md) or [browser QA](docs/browser-qa.md) for selected static pages with simulated APIs. Compare [masked layouts](docs/images/browser-011.jpg) locally. Moving or removing source files requires separate permission.
- **Limit team calls.** Set a [daily limit per project](docs/images/usage-014.jpg) and get a warning at 80%. OMDC reserves calls for independent QA. Director chat, planning and standalone skills fall outside this limit. [How calls are counted](docs/team-usage.md)
- **Review the exact change.** OMDC rechecks the approved report and target before applying or pushing. If a CLI or MCP response is lost, check the task before retrying. A recovered receipt confirms that OMDC saved the request. Check the task for its outcome. [Integration guide](docs/agent-tools.md)
- **Keep work within scope.** If a team member puts a parallel task on hold, OMDC rechecks the task before sending any queued requests. CLI and MCP clients can request status and specific fields for just the selected project.

**What we tested.** In a [three-task Codex comparison](docs/verification-0-15-0.md), the 0.15.0 build used 32.4% fewer total tokens than 0.14.0. Each task ran once per version. A separate two-module trial stopped at its call limit after the first review. Billing was not measured.

## Follow a sample task

[![Team discussion about restoring order search filters in the sample store](docs/images/domain-workspace-090.jpg)](docs/tour.md)

The following v0.9.0 examples show how to keep a rule and inspect what the team received.

### Keep a rule for the next task

Open **프로젝트 설정 → 프로젝트 지식** (Project settings → Project knowledge). Save “Exclude canceled orders from payment totals” for the orders domain. Notes start out private to this PC. You decide separately what the team and external AI clients can read. Search for a function name to find related files and possible tests within the folders you allow.

[![The orders domain has one shared rule. A search for calculateTotals shows related source files and a test.](docs/images/knowledge-090.jpg)](docs/knowledge.md)

### Check what each person received

Expand **직원별 사용량과 전달 자료** in the final report to see file, note and handoff counts alongside recorded input and output tokens. Cached input is part of the input total. The screenshot uses an offline simulation with example counts.

[![Sample token counts and materials for assignment, development and independent review](docs/images/usage-090.jpg)](docs/tour.md)

[Knowledge and sharing (Korean)](docs/knowledge.md) · [CLI and MCP queries](docs/agent-tools.md) · [Version and changelog in v0.9.0](docs/images/version-090.jpg)

## Set a goal and review the evidence

1. Describe the task and review the director’s draft. Choose **첫 회차부터 목표 추적** to include acceptance criteria from the first run.
2. In live auto-assignment mode, you can opt into repairs for that run. If a check fails, the director can propose a different approach within the same scope and send the revised work through independent QA. Uncertain evidence, stalled progress or an exhausted budget stops further repairs.
3. Review the history and remaining checks in **목표**. You decide whether to apply changes, push to GitHub and mark the task complete.

[![Reviewing a goal and three acceptance criteria before starting a simulated task](docs/images/goal-new.jpg)](docs/goal-mode.md)

The demo uses synthetic data. Live QA and repairs require a Codex connection.

<details>
<summary>What happens when QA rejects a change?</summary>

The director reviews the failed criteria, the assigned developer revises the patch, and independent QA checks the full set again. This replay uses scripted model replies with real tests in an isolated Git workspace.

[![Replanning, revision, independent review and the owner approval step](docs/images/goal-replay.jpg)](docs/images/goal-replay.jpg)

</details>

[Track a goal](docs/goal-mode.md) · [Read progress using the CLI, skill or MCP](docs/agent-tools.md) · [Goal mode verification and limits](docs/verification-0-8-0.md)

[Try the demo](#try-the-demo) · [Set up domains](#how-it-works) · [Connect a project](#use-a-real-project) · [GitHub and Actions](#optional-github-delivery) · [Privacy](SECURITY.md) · [Changes](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

## Ask your AI about work in OMDC

In the desktop app, go to **전역 설정 → 외부 AI 연동** (Global Settings → External AI). Grant **조회만** (read only) to one project. Register the bundled skill and MCP server, reopen Codex and try this request.

> Which OMDC tasks need my review? For each one, list only the remaining uncertainty and the decision I need to make.

Use the CLI or MCP to look up **shared project notes, historical file paths, test results and token usage** separately. Check `task files` for moved and deleted paths. Verify historical paths against the current checkout. If you already use the integration, update the skill and MCP executable path, then restart Codex.

External access starts off. Work management permission also allows a client to submit and cancel tasks. Only the desktop owner can authorize automatic repairs, complete or reopen tasks, apply changes or approve a push. If you move the ZIP installation, check the connection key and registered paths. [CLI examples and permission levels](docs/agent-tools.md)

## How it works

1. **Set up the project.** New projects put the channels you choose in **기본** (Default). Start with one channel or select **＋ → 도메인 추가** (add domain) to create areas such as Forum and Surveys. On upgrade, channels without a domain get a new Default domain with AI sharing off. Channel IDs, task history and existing domains stay intact.
2. **Choose where the team can work.** Turn on **도메인 설정 → AI 작업 환경 → AI 맥락 공유 허용** for each participating domain. Sharing is off by default. Tasks started in a private domain stay in their original channel. Sharing domain context does not grant file or tool access.
3. **Describe the outcome.** In **새 업무 지시**, discuss the request, review the suggested title, channel, permissions and materials, then start the task. The director can assign independent parts to different channels in the same project and pass results to reviewers.
4. **Follow the work.** Open **업무 흐름** (workflow). Select a node to see who handled a step, its domain and channel, what it depended on and what the team verified. Replay the recorded work to follow a review or a revision.

**File assignment checks.** Several people can read the same file. Only one developer can edit it. If OMDC rejects a file assignment, select **업무 배정** to see why and **파일 배정 보완** to inspect the director's revised plan. OMDC checks that plan against the original sharing settings and permissions before anyone starts work.

The correction uses one extra Codex call. The [earlier survey review example](docs/images/workflow.jpg) takes five calls in total for the initial assignment, the correction, two parallel reviews and independent QA. If the call limit is too low or the revised plan fails validation, OMDC stops before the team starts and reports the reason.

[![Details of the missing file assignment and the director's correction](docs/images/workflow-detail.jpg)](docs/tour.md)

To reorganize a project, drag a channel into another domain or choose **⋯ → 채널 이동** (move channel). Tasks and their conversations, attachments and reports move together. Copy unsent drafts first. They are deleted when the channel changes domains. With **AI 추천으로 구성하기**, review the materials before sending them to OpenAI, then edit and apply the suggestions you want.

Permitted work can use domain guidance, role and skill preferences and up to three relevant, reviewed notes. Path hints never grant access. A director can draft a note from the latest completed report after you review what will be sent. Review the draft before saving. See the [domain guide and database migration notes](docs/domains.md) and [demo workspace](docs/images/domain-workspace-090.jpg).

### Continue the conversation after a report

With AI chat enabled for the project, type your question in **대화**. The director uses the task history and reports to answer. Ask for a prompt to turn a discussion into an editable draft. Starting a new round requires your confirmation.

The chat and report screenshots below show a separate survey development task in v0.6.0-alpha.4.

[![A follow-up in the survey task with the AI director’s reply and a saved report update](docs/images/director-chat.jpg)](docs/tour.md)

1. **Share a result.** Try “I tested cancelling a copy. The list stayed the same. Please update the report.” For a private comment you previously saved, select **기술이사에게 전달** (send to the director) on that comment.
2. **Review the proposed update.** Choose **최종 보고 보완** (supplement report). Check what you supplied and what the team verified. Save it as v2 to keep the original and the evidence together.
3. **Decide when to close the task.** The report stays in **검토 대기** (awaiting review) until you select **업무 완료** (complete). You can still ask questions afterward.

[![Version 2 of the survey report with its evidence, original report and review controls](docs/images/report-v2.jpg)](docs/tour.md)

### Review the result

[![Owner review showing reports from three simulated projects](docs/images/owner-review.jpg)](docs/tour.md)

| Decision | Where to look |
| --- | --- |
| Is the analysis supported? | Open a source citation in **대화** (conversation) to see the verified lines for that file and round. Analysis is read-only. |
| Is the proposed change ready? | Inspect **코드 변경** (diff), then check tests, QA feedback and remaining risks in **최종 보고** (final report). Approve the exact commit to update your local branch. |
| Should it go to GitHub? | If you connected a repository, review the targets, commit and deployment effects. After you approve a push, the task shows the matching Actions run and required checks for each target. |

Reading a report clears its unread flag. Use **완료 취소** to reopen a completed task. OMDC saves your decision for that round in its local database. Required source approvals and any GitHub delivery checks must finish first. A follow-up round or a new delivery needs fresh review.

Open a closed task and choose **⋯ → 업무 삭제** to delete it. Deletion removes all rounds, messages, attachments, reports, linked domain notes and isolated development copies. Pending changes are discarded. Original files, Git history and previously applied changes are preserved.

A React interface runs in a browser or Tauri window. A Rust server on loopback stores work in SQLite. A Node.js worker handles the AI and project tools. Live AI uses a separately installed, verified Windows Codex app. Oh My Dev Company is an independent project. OpenAI does not sponsor or endorse it.

## Try the demo

New to OMDC? [Practice a first request](docs/images/first-task.jpg) using the sample store. The practice session runs without sign-in or live AI calls.

**No account or Codex installation required.** The demo uses temporary sample data and simulated responses. AI calls, repository changes and GitHub delivery are disabled. For a fresh Windows ZIP installation, choose **예시 프로젝트 열기** on the welcome screen. With existing projects, run `.\omdc.exe --demo` from the extracted folder. [Follow the sample task](#3-follow-a-sample-task). The build steps below are for source checkouts.

### 1. Install the build tools

On Windows x64, install [Node.js](https://nodejs.org/en/download) **24.13.0 or later in the 24.x series** with npm, [Git for Windows](https://git-scm.com/install/windows), [Microsoft C++ Build Tools](https://v2.tauri.app/start/prerequisites/#windows) with the **Desktop development with C++** workload and Windows SDK, and [stable Rust](https://rustup.rs/) with Cargo and the x64 MSVC toolchain. The desktop window also requires [WebView2](https://v2.tauri.app/start/prerequisites/#webview2).

### 2. Build from source

Clone or unpack the source under a dedicated parent directory, outside other repositories. Checkouts under one parent share live data. In the folder containing `package.json`, open PowerShell and run these commands in order.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run doctor
npm.cmd run build
npm.cmd run demo
```

Allow time for the first npm and Cargo downloads. The first local check may report a pending Windows helper or unsupported Codex installation. You can still try the demo. Rebuild with `npm.cmd run build` after changing the interface.

### 3. Follow a sample task

1. The ZIP opens a desktop window. For a source build, open the **exact local address printed in the terminal**. The demo chooses a temporary port.
2. Select **주문 목록 검색 조건 유지** (keep order list filters). In **대화** (conversation), click the branch icon beside a message to inspect its **업무 흐름** (workflow).
3. Check **결과물** (artifacts), **코드 변경** (changes) and **최종 보고** (final report). To try another round, use **추가 지시** (follow up) on the latest report.
4. Choose **새 업무 지시** (new task), describe the outcome, and select **의논하기** (discuss). Answer the sample question, select **프롬프트 만들기** (draft prompt), then **모의 실행 시작** (start simulation). This offline walkthrough uses a scripted reply. If you register a folder, use the temporary `project` path printed at startup.
5. Close the demo window or press Ctrl+C in the source build's terminal to stop the demo and remove its temporary workspace.

## Use a real project

**Read [what leaves this PC](SECURITY.md#know-what-leaves-the-pc) before enabling AI.** Live analysis and development can send instructions, selected file contents, rules, skills and tool results to OpenAI. Review the actual files locally. The selection preview shows paths and reasons. Live calls, including AI chat, draft generation, direct skills and optional research, can count toward your account's usage limits. External services may have separate terms or costs.

### Connect and sign in

If you downloaded the **Windows ZIP**, close the demo and return to the normal **omdc.exe** window. If you built from source, stop the demo and run the following in the same checkout.

```powershell
npm.cmd run native:build
npm.cmd run doctor
npm.cmd start
```

The native build prepares the Windows helper. The second check verifies the Codex installation and isolation settings. Open [the local board](http://127.0.0.1:3426/board). For the desktop window, stop the server with Ctrl+C and run `npm.cmd run desktop`. Both source modes need the checkout, web assets and Node worker. Run only one live instance at a time.

**Codex compatibility.** OMDC supports reviewed builds of CLI `0.180.0-alpha.5.1` bundled with Microsoft Store Codex for Windows x64 (`26.1218.6710.0` and `26.1218.14179.0`). The compatibility review covers the signature and protocol. At runtime, OMDC checks the Store installation path and matches the executable's SHA-256 to a [reviewed CLI build](apps/server/codexBuilds.ts). A Store update can temporarily block live AI until the new build is reviewed.

1. In **전역 설정 → AI 연동** (global settings → AI connection), review **외부로 보내는 정보** (outbound data). Choose **ChatGPT로 로그인** (sign in), authenticate in your browser and return to the app. The app checks the account and available models. Account changes and sign-out apply across projects.
2. Select **프로젝트 → ＋ 추가** (add project), choose a small local folder or paste its path and press Enter. Confirm the suggested name and select **프로젝트 등록**. In **조직도** (organization), you can rename the fictional team members. Use **AI 직원 관리** (AI staff) to review roles, models and access.
3. Under **처음 시작하기 → 업무 자료와 전송 허용** (getting started → materials and permission), choose **파일 선택** and pick one non-sensitive document such as a sample README. Allow sharing for this project and choose **프로젝트 AI 설정 저장**. The selection persists until you remove it. You can analyze a manually selected document without Git.
4. Try “List the setup steps in this README and flag any missing prerequisites.” Select **의논하기** (discuss) for a planning conversation with the AI director or **직접 작성** to write the task yourself. Review the scope before choosing **이대로 업무 지시** (start this task). Open the final report and verify the cited lines.

### Plan before starting work

[![Editing the draft, acceptance criteria and restrictions before starting the order search task](docs/images/task-draft.jpg)](docs/tour.md)

Describe the outcome in **새 업무 지시**. If the scope is clear, choose **초안 만들기** to go straight to a draft. Otherwise choose **의논하기** to discuss the request. The director can ask about important decisions and suggest answers. Watch progress and replies as they arrive. Press **프롬프트 만들기** or ask for a prompt in chat. Edit the proposed title and instructions, check the channel, scope and files, or choose **더 의논하기** to continue. Only the final start button creates a task. Copy any draft you need before restarting the app. Planning attachments stay in memory and are shared only for the request you confirm. Select work materials separately before starting a task.

### Conversation and follow-ups

Choose **기술이사 대화 켜기** to enable AI chat for a project. Enter sends a message and Shift+Enter adds a line break. Ask questions, discuss changes, or ask for a prompt. **후속 작업 프롬프트** also creates an editable draft. Chat and drafts can send the project name, your text, relevant instructions, messages, reports, file names and verification summaries to OpenAI.

- **전송 옵션 → 댓글로만 남기기** saves a private note. Use **기술이사에게 전달** on a specific note to share its text for one request. Previous attachments stay local.
- OMDC saves your question before waiting for the reply. Switching tasks keeps the request running. Check the saved status after a restart. **다시 시도** requests another answer and can incur additional usage.
- Choose **작업 검토** to review a follow-up. For a separate goal, **새 업무로 의논** opens the proposal as a new planning draft without launching it.
- Share results after the final report and choose **최종 보고 보완** on the proposed update. Review the evidence before saving. The original report and each accepted addition remain available under **최종 보고**. Chat and report updates preserve your decision to complete a task.
- In chat or task planning, use **파일 첨부** (paperclip), drag and drop, or paste up to six files and images in total. A paste that exceeds the input limit becomes a text attachment. Click a file to review its text or **×** to remove it.
- JPG, PNG and WebP images (15 MiB each) are converted to JPEG. Text, code, logs and CSV files (120 KiB each, UTF-8 or BOM-marked UTF-16) and PDF (up to 100 pages), DOCX, XLSX and PPTX documents (10 MiB each) share a 30,000-character limit. Document extraction uses text and cached cell values. Review the preview for missing formatting, images and scanned pages.
- Confirm each AI request separately. Sending attachments alone in task chat asks for a summary. Saved chat attachments reopen with the message on this PC. Later requests and runs do not automatically include them. Unsent attachments do not survive a restart.
- A follow-up starts only after you confirm the proposed instruction and scope. **Starting a new round makes the previous round's unapplied candidate ineligible for approval.** Apply it first if you want the next round to build on that work.

### Optional skills, plugins and MCP

Start with no extra tools. Review sources in **전역 설정** (global settings) and permissions in **AI 작업 환경** (project AI workspace).

| Feature | What happens when you use it |
| --- | --- |
| Skill · 스킬 | A reusable set of instructions. Permit selected skills and assign them to staff or enable automatic selection. Selected instructions accompany the task. **직접 실행** sends the selected skill, your request and approved materials to OpenAI for one run. |
| Plugin · 플러그인 | A collection of skills and connection settings. Inspect each component before granting access. Importing a plugin does not run its scripts or hooks. |
| MCP server · MCP 서버 | A connection to a tool provider. Test only trusted servers. An approved read-only query sends configured values to the server and shares the text result with Codex. |

**추천 설정 적용** (recommended settings) adds eligible global and project skills, turns on extended selection and includes web research. Before saving, open **세부 설정** (details) to disable **웹 조사** if needed. During research, search terms derived from the title and instructions may reach an external search service. A direct skill run with separate permission can send queries based on the supplied request and materials. Review tool use in the workflow. [Tool guide in Korean](docs/05-codex-tools.md)

### Review code and protect local data

- Development needs Git at `C:\Program Files\Git\cmd\git.exe` and a standalone SHA-1 repository on a local branch. A work copy can include **all tracked files at the base commit**. Automated checks focus on JavaScript and TypeScript. Inspect the branch, diff and tests before choosing **승인 및 원본 반영** (approve and apply), then confirm the target branch. Run your project's full tests before shipping.
- Use a trusted single-user PC. Keep the server on loopback. It has no multi-user authentication. Live mode keeps plaintext records, review copies, backups and the dedicated `codex-home` in `../ai-office-os-data/`. Keep this directory out of Git and exclude credentials from backups. Deleting project records leaves review copies and backups on disk.
- Press Ctrl+K to search projects, channels and tasks. Search text can appear in local URLs. Unsent drafts are lost on refresh. If a reply is lost, check the outcome before submitting again.

### Optional GitHub delivery

GitHub delivery is **off by default**. It requires a local Git repository and an authenticated GitHub CLI. The demo cannot access remote repositories.

1. **Connect.** Open **프로젝트 설정 → GitHub · Actions → 연결 설정**. Configure up to four remote and branch pairs, a workflow file triggered by a push and the required job names for each target. Check deployment hooks yourself. OMDC relies on your deployment setting and monitors only the configured workflow.
2. **Approve.** In **최종 보고 → GitHub 반영 검토**, inspect the single commit, diff, remote branches, deployment impact and target order. Local approval alone does not authorize a push. You can approve both actions together. Automatic or uncertain deployment requires separate consent. Use your repository's pull request process for protected branches.
3. **Check the result.** Each target must pass its checks before the next one proceeds. OMDC matches the repository, branch, commit, workflow and push event. If the response is lost, OMDC checks the remote commit before taking further action. Earlier successful pushes remain in place if another target fails.
4. **Handle a failure.** For a code defect or failed test, ask the director to draft a correction. Eligible tasks with a fixed file selection can opt into one automatic correction round. This resends the listed materials to OpenAI and can use your account allowance. Applying or pushing a new commit always requires fresh approval.

[GitHub setup, approval and recovery](docs/github-delivery.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Build fails or the linker is missing | Check Node 24.x, Cargo, the C++ workload and Windows SDK. Reopen PowerShell after installation and rerun `doctor`. |
| Windows helper pending | Run the web build, then `npm.cmd run native:build` and `npm.cmd run doctor` from the same checkout. |
| Codex is installed but unverified | Update OMDC and select **PC 다시 점검** (recheck this PC) in Codex connection settings. Check the Store and CLI versions separately. If the build is still unverified, use the demo while it is reviewed. |
| Isolation check fails | Use a dedicated parent. Keep `../ai-office-os-data/` and its ancestors free of `.git`, `.codex`, `.agents`, `AGENTS.md` and `AGENTS.override.md`. Leave existing personal settings intact. |
| Local board does not open | Use the address printed by the running instance. The demo uses a temporary port. Live mode uses port 3426. Close any previous live instance first. |

## Development and license

See [Contributing](CONTRIBUTING.md) for Windows tests and cleanup, [Security](SECURITY.md) for private reporting and [Release checks](docs/release.md) for maintainers. [Architecture and source map (Korean)](docs/03-architecture.md) · [Guides (Korean)](README.ko.md#문서-읽는-순서) · [Example task](examples/order-flow.json)

Project source is licensed under [MIT](LICENSE). Open **전역 설정 → 앱 정보** to see the version, [Korean changelog](CHANGELOG.md) and searchable [third-party notices](THIRD_PARTY_NOTICES.md). Third-party components retain their own licenses.
