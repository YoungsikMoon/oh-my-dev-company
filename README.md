# Oh My Dev Company

[한국어 안내](README.ko.md) · [Download for Windows x64](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest) · [Screenshots](docs/tour.md) · Korean interface · [MIT](LICENSE)

**Project → Domain → Channel**

Oh My Dev Company (OMDC) is a Windows development environment where one developer works with an AI team. Register your application as a **project**, group related features into **domains** like Forum and Surveys, and use **channels** to separate feature requests, bugs and general work.

In **Team Portal → Surveys → Feature development**, you can focus on requests such as copying a survey or exporting responses to Excel.

[![Team Portal with Forum and Surveys expanded and the Copy survey task open in Feature development](docs/images/domain-workspace.jpg)](docs/tour.md)

| [Sidebar](docs/images/domain-tree.jpg) | Selection | Tasks in this example |
| --- | --- | --- |
| Project | **팀 포털** (Team Portal) | All 5 tasks across Forum and Surveys |
| Domain | **설문** (Surveys) | 3 survey feature requests and 1 survey bug |
| Channel | **기능 개발** (Feature development) | Only the 3 survey feature requests |

Describe the outcome once. The AI technical director can route parts of the task to other channels, pass results to a reviewer and report back in the original conversation. Follow the work in the live graph, inspect changes in an isolated Git workspace and decide what goes into your local branch or to GitHub.

[Set up domains and channels](#how-it-works) · [Try the demo](#try-the-demo) · [Use a real project](#use-a-real-project) · [Privacy](SECURITY.md) · [Changes](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

## Run on Windows

**Version status** · The Windows download and [screenshots](docs/tour.md) are for **0.5.0-alpha.1**. This checkout contains **0.6.0-alpha.1**, an **unreleased** development version. To try cross-domain collaboration or GitHub integration, [build this checkout](#2-build-from-source). The demo simulates work and disables external repository access.

1. Download **OMDC-0.5.0-alpha.1-windows-x64.zip** under [Releases](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest). Use the matching `.sha256` file to verify the archive. This preview is unsigned and Windows may display a warning.
2. Extract the **entire ZIP** to a new local folder and double-click **omdc.exe**. Keep its companion files together. The ZIP includes Node.js. You need [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/), Git for development and a compatible Microsoft Store Codex app for live AI work.
3. For a simulated workspace without sign-in, run `.\omdc.exe --demo` from that folder. [See the demo screens](docs/tour.md).

Select the version beside the app name for release notes, **업데이트 확인** (check for updates) and **다운로드 페이지** (open the latest release). The Windows app checks GitHub on startup, when connectivity returns and every six hours while online. The demo checks only on request. To update, close the app, extract the new ZIP into a fresh folder and launch it. Updates are manual.

Windows ZIP builds share private data in `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Source builds use a different location. Back up the data folder with the app closed before upgrading. Keep credentials and work databases out of shared archives.

## How it works

New projects place the channels you select in an editable **기본** (Default) domain. Start with General, or use **＋ → 도메인 추가** (add domain) next to the project to create new areas. Forum and Surveys can each have a Feature development channel.

On upgrade, OMDC backs up the older database. Channels without a domain move to a new private Default domain, keeping their IDs and task history. Existing domains keep their channels and permissions. Drag a channel into another domain or choose **⋯ → 채널 이동** (move channel). Its tasks, conversations, attachments and reports move with it. You can also [preview an AI suggestion](docs/images/domain-review.jpg). Review the material before sending it to OpenAI, then edit the suggestions and add only the domains and channels you want.

Domain sharing starts **off**. To let the director assign work across domains, enable **도메인 설정 → AI 작업 환경 → AI 맥락 공유 허용** for each participating domain. Each channel can open the same task. The original conversation keeps the full history and final report.

Permitted work can use domain guidance, role and skill preferences and up to three relevant, reviewed notes. Path hints never grant access. A director can draft a note from the latest completed report after you review what will be sent. Review the draft before saving. See the [domain guide and database migration notes](docs/domains.md) and [demo workspace](docs/images/domain-workspace.jpg).

| Stage | What you control |
| --- | --- |
| Assign | Check the task’s location and scope. **Analysis** is read-only. **Development** prepares a proposed change in a separate local Git repository. |
| Follow | Open a team message to see its node in the workflow. Inspect the assignment, dependencies, tool results and checks. Replay the recorded events at any time. |
| Review | Open a source citation to see all verified lines for that file and round. Review the diff, tests and QA results. Decide whether to apply the exact commit to the original local branch. |
| GitHub (optional) | Check the repository, branch, commit and deployment impact before approving a push. Follow GitHub Actions and required checks for that commit in the same task. |

Open a closed task and choose **⋯ → 업무 삭제** to delete it. Deletion removes all rounds, messages, attachments, reports, linked domain notes and isolated development copies. Pending changes are discarded. Original files, Git history and previously applied changes are preserved.

A React interface runs in a browser or Tauri window. A Rust server on loopback stores work in SQLite. A Node.js worker handles the AI and project tools. Live AI uses a separately installed, verified Windows Codex app. Oh My Dev Company is an independent project. OpenAI does not sponsor or endorse it.

## Try the demo

**No account or Codex installation required.** The demo uses a temporary workspace, sample data and simulated responses. It makes no AI calls and cannot apply changes to a repository.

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

1. Open the **exact local address printed in the terminal**. The demo chooses a temporary port. [See the first screen](docs/images/board-before.jpg).
2. Select **주문 목록 검색 조건 유지** (keep order list filters). In **대화** (conversation), click the branch icon beside a message to inspect its **업무 흐름** (workflow).
3. Check **결과물** (artifacts), **코드 변경** (changes) and **최종 보고** (final report). To try another round, use **추가 지시** (follow up) on the latest report.
4. Choose **새 업무 지시** (new task), describe the outcome, and select **의논하기** (discuss). Answer the sample question, select **프롬프트 만들기** (draft prompt), then **모의 실행 시작** (start simulation). This offline walkthrough uses a scripted reply. If you register a folder, use the temporary `project` path printed at startup.
5. Press Ctrl+C in PowerShell to stop the demo and remove its data under `.runtime/qa-*/`.

## Use a real project

**Read [what leaves this PC](SECURITY.md#know-what-leaves-the-pc) before enabling AI.** Live analysis and development can send instructions, selected file contents, rules, skills and tool results to OpenAI. Review the actual files locally. The selection preview shows paths and reasons. Live calls, including AI chat, draft generation, direct skills and optional research, can count toward your account's usage limits. External services may have separate terms or costs.

### Connect and sign in

After the web build, stop the demo and run the following in the same checkout.

```powershell
npm.cmd run native:build
npm.cmd run doctor
npm.cmd start
```

The native build prepares the Windows helper. The second check verifies the Codex installation and isolation settings. For live AI, the Microsoft Store x64 Codex app must contain a [reviewed CLI build](apps/server/codexBuilds.ts) with a matching hash. See `doctor` for the current list. An app update can temporarily block AI calls.

Open [the local board](http://127.0.0.1:3426/board). For the desktop window, stop the server with Ctrl+C and run `npm.cmd run desktop`. Use one live instance at a time. Both modes need the checkout, web assets and Node worker.

1. In **전역 설정 → AI 연동** (global settings → AI connection), review **외부로 보내는 정보** (outbound data). Choose **ChatGPT로 로그인** (sign in), authenticate in your browser and return to the app. The app checks the account and available models. Account changes and sign-out apply across projects.
2. Select **프로젝트 → ＋ 추가** (add project), choose a small local folder, verify its path and pick channels. In **조직도** (organization), you can rename the fictional team members. Use **AI 직원 관리** (AI staff) to review roles, models and access.
3. Under **처음 시작하기 → 업무 자료와 전송 허용** (getting started → materials and permission), choose **파일 선택** and pick one non-sensitive document such as a sample README. Allow sharing for this project and choose **프로젝트 AI 설정 저장**. The selection persists until you remove it. You can analyze a manually selected document without Git.
4. Try “List the setup steps in this README and flag any missing prerequisites.” Select **의논하기** (discuss) for a planning conversation with the AI director or **직접 작성** to write the task yourself. Review the scope before choosing **이대로 업무 지시** (start this task). Open the final report and verify the cited lines.

### Plan before starting work

Describe the outcome in **새 업무 지시**. The director can ask about important decisions and suggest answers. Watch progress and replies as they arrive. Press **프롬프트 만들기** or ask for a prompt in chat. Edit the proposed title and instructions, check the channel, scope and files, or choose **더 의논하기** to continue. Only the final start button creates a task. Copy any draft you need before restarting the app. A planning image is shared for one request and must be attached again if needed during execution.

### Conversation and follow-ups

Enter sends a message. Shift+Enter adds a line break. Local comments are the default. Choose **기술이사 대화 켜기** to let the AI director answer questions and propose work. After a report, **후속 작업 프롬프트** creates an editable draft. Both functions send your message and selected context from the task's instructions, conversation, reports and rules to OpenAI.

- **Before sending**, use **댓글로만 남기기** to save a local comment excluded from AI context. **After an AI response**, **새 작업 없이 댓글로 저장** saves your text without starting another round. The original AI request has already been sent.
- Paste, drop or pick up to six JPG, PNG or WebP images, 15 MB each. Confirm sharing separately for each AI request. Saved images stay with their message on this PC. Later requests and runs do not automatically receive them.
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

GitHub delivery starts **off**. In the native app, open **프로젝트 설정 → GitHub · Actions** and use your existing GitHub CLI login. Configure each target remote, branch, workflow file and required job names. Check the repository and any external services before recording whether a push can trigger a deployment. OMDC relies on the setting you choose. Use a pull request for a protected branch.

Local approval alone does not authorize a push. Approve GitHub separately or explicitly approve both actions for the reviewed commit. Check the status of each target and its workflow in the task. If the connection drops, compare the recorded remote commit and CI status before considering another attempt. [GitHub setup, approval and recovery](docs/github-delivery.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Build fails or the linker is missing | Check Node 24.x, Cargo, the C++ workload and Windows SDK. Reopen PowerShell after installation and rerun `doctor`. |
| Windows helper pending | Run the web build, then `npm.cmd run native:build` and `npm.cmd run doctor` from the same checkout. |
| Codex is installed but unverified | Compare the detected build with the supported list. Keep signature and hash checks enabled. Use the demo while compatibility is reviewed. |
| Isolation check fails | Use a dedicated parent. Keep `../ai-office-os-data/` and its ancestors free of `.git`, `.codex`, `.agents`, `AGENTS.md` and `AGENTS.override.md`. Leave existing personal settings intact. |
| Local board does not open | Use the address printed by the running instance. The demo uses a temporary port. Live mode uses port 3426. Close any previous live instance first. |

## Development and license

See [Contributing](CONTRIBUTING.md) for Windows tests and cleanup, [Security](SECURITY.md) for private reporting and [Release checks](docs/release.md) for maintainers. [Design notes in Korean](README.ko.md#문서-읽는-순서) · [Example task](examples/order-flow.json)

Project source is licensed under [MIT](LICENSE). Open **전역 설정 → 앱 정보** to see the version, [Korean changelog](CHANGELOG.md) and searchable [third-party notices](THIRD_PARTY_NOTICES.md). Third-party components retain their own licenses.
