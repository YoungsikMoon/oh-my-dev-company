# Oh My Dev Company

**English** · [한국어](README.ko.md) · [All guides](docs/readme/README.md)

[日本語](docs/readme/ja/README.md) · [简体中文](docs/readme/zh-Hans/README.md) · [繁體中文](docs/readme/zh-Hant/README.md) · [Español](docs/readme/es/README.md) · [Français](docs/readme/fr/README.md) · [Deutsch](docs/readme/de/README.md) · [Português (Brasil)](docs/readme/pt-BR/README.md)

**Run an AI development team from a single conversation.** Give the AI director a goal, refine the plan together and follow the work from implementation to independent review. You decide when to apply changes, push to GitHub and close the task.

**[Download v1.3.0 for Windows x64](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip.sha256) · [Release notes](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v1.3.0) · [Screenshots](docs/tour-en.md) · [MIT](LICENSE)

[![An order management task in OMDC with a conversation, workflow and report awaiting review](docs/images/office-en-130.jpg)](docs/tour-en.md#workspace)

## v1.4.0 preview (unreleased)

The download above is still v1.3.0. In the development build you can try the following changes.

- Keep your channel selections and add suggestions from the project folder. Inspect the [checks available per package](docs/development-checks.md) before granting access.
- For an automatically staffed development task, ask QA to design independent checks before seeing the implementation. Reserve at least four calls, including one for this review. Staff in the same role can work on separate files. Follow consultations and reassignment in the workflow.
- Open **Dashboard → Quality and AI usage** for up to 100 recent rounds in scope. Filter by participating domain, channel or staff member. Calls and rework follow the selected participant. Check results describe the rounds they worked on. Inspect unverified items in the report.
- Review [delivery targets and pull requests](docs/github-delivery.md). If a status lookup fails, recheck the existing run. Creating and merging a pull request require separate approvals.

![Dashboard showing checks and AI usage for three sample tasks](docs/images/quality-en-140.jpg)

See [verification scope and limitations](docs/verification-1-4-0.md) for live Codex and simulated scenarios.

## What’s new in v1.3.0

Upgrading from v1.1.0? You can now review work completed in other tools alongside your AI team’s tasks. **Chat** and **Final report** put changes, check results, remaining risks and decisions first. You can reopen older reports without changing the original text or calling AI again.

For work done by your OMDC team, open **Code changes** to see the changes by file and the check results. Expand **Commit and technical details** to confirm the branch and commit before approval. **Mark complete** closes the review. Local changes require approval by default. GitHub pushes always require separate approval.

### Review work completed in another tool

1. Open **New task → Record external work**. Choose the project, domain and channel, then enter a title, the original request and the result.
2. Expand **Add changes and evidence (optional)** to add a summary, individual check results and open questions. Choose **Record for review** to get a new task number under **Awaiting review**.
3. Open **Final report**. The **External work** label means the results came from the submitter. OMDC records them without running AI, sending source files, verifying the results or changing your project files.

[![An external work report showing the submitter’s summary, check results and remaining risks](docs/images/external-en-130.jpg)](docs/images/external-en-130.jpg)

If a check failed or was skipped, review the warning before closing the task. Expand **Technical details and original text** to read the full submission.

## Start in your language

1. [Install or upgrade on Windows](#run-on-windows). Extract the entire ZIP and open **omdc.exe**. Keep `WebView2Loader.dll` in the same folder as the executable.
2. On first launch, select **English** or **한국어**. OMDC remembers your choice. Existing workspaces open with their saved preferences.
3. Select **Open sample project** to explore a simulated task without signing in. For a separate demo, run `.\omdc.exe --demo`.

[See the language picker on first launch](docs/tour-en.md#first-launch)

## Meet your AI team

Each new project starts with ten AI roles. For example, Jensen Huang coordinates assignments as AI director, Susan Kare reviews the interface and Grace Hopper checks the result. Open **Team & roles** to rename a member or change their responsibilities. These names are editable aliases and imply no participation or endorsement by the people named.

[![Organization chart for a sample project, with each AI member’s role, specialty and reporting line](docs/images/org-en-130.jpg)](docs/images/org-en-130.jpg)

Follow work across **Project → Domain → Channel**. Developers make changes in an isolated Git copy. The reviewer checks the result before you decide what to accept.

## Choose your language

In **Settings → Language**, switch the interface immediately or choose **Use system language**. The app supports English and Korean.

**AI response language** defaults to **Match display language**. Choose **Match the request** or fix a language. To ask for one report in Korean, add “Write the report in Korean.” Existing conversations, employee names and reports stay as saved. [Language guide](docs/i18n.md)

[![Set the display and AI response languages independently](docs/images/language-en-130.jpg)](docs/images/language-en-130.jpg)

## Find a task and review the result

Open **Dashboard** to find work that needs attention. Open **Final report** to see what needs your decision.

- **Find a task.** The sidebar shows active categories first. Expand **Show more statuses** for the rest. Search waits for a Korean character to finish composing. Use **Filter & sort** to narrow the list by status and assignee. **Reset filters** keeps your search text and current view.
- **Keep your place in chat.** Typing in long conversations is faster. Sending a question brings it into view. Scroll up to read an earlier answer and the conversation stays in place.
- **Check an interrupted message.** If the delivery status is unclear, choose **Check and retry**. OMDC checks for a saved message and resends the same request only if it finds no record.
- **Review the result.** Read the conclusion, the decision you need to make and any remaining risks. Expand the original report to inspect the evidence. Reading a report leaves the task in **Awaiting review**. Mark it complete when you’re ready to close it.

[![Discuss an instruction with the director before starting work](docs/images/new-task-en-130.jpg)](docs/images/new-task-en-130.jpg)

## Ask about an image and a document together

> Compare the shipment counts in the screenshot with the targets in the Word document. Which site needs help first?

[![Previewing a shipment chart and a Word document in the sample conversation before sending](docs/images/attachments-en-130.jpg)](docs/images/attachments-en-130.jpg)

1. Use the paperclip or drop up to six items into task chat or a planning conversation. Mix images with PDFs, Word, Excel or PowerPoint files, code, logs and CSV files.
2. Click the file name to [preview the text extracted on this PC](docs/images/attachment-preview-en-130.jpg). For scanned pages or embedded pictures, attach the relevant image separately.
3. In a live project, check the file names and text for sensitive details. Select **Send to OpenAI for this request only** to share the approved images, file names and extracted text. The demo keeps attachments in the sample conversation.

You can ask a question on a completed task. It stays complete after the reply. Starting a follow-up requires your confirmation. [Example and limits](docs/tour-en.md#attachments)

## Follow the team’s work

[![OMDC workflow in a sample project with the replay position and the team’s recorded steps](docs/images/flow-en-130.jpg)](docs/images/flow-en-130.jpg)

In this simulated task, open the card marked **Revision request** to see why QA requested a revision. Follow the next two cards to check the fix and the second review. Choose **Go live** to return to the latest step.

When every step shares a channel, the workflow shows its path once in the header. If work crosses channels, each card shows its own path. Click the zoom percentage to return to **100%** or select **Timeline** for a list. In full screen, Esc closes the details panel first. Press it again to exit full screen.

## Run on Windows

1. **Upgrading from a ZIP?** Close OMDC first. Back up the database, its companion files and any work copies you need under `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude the `codex-home` credential folder. The new ZIP uses the same data in normal mode. [Backup and recovery](README.ko.md#기록-보관과-이전-버전-이관)
2. Verify the [ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip) against its [SHA-256 file](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip.sha256). Extract the **entire archive** to a new local folder. The executable is unsigned and Windows may display a warning. Keep all files together. Node.js is included. The app requires [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Double-click **omdc.exe**. On a new installation, select a language to open **Get started**. Choose **Open sample project** to explore a [sample task](#3-follow-a-sample-task) in a separate window. **Practice assigning a task** lets you draft a request without calling AI or creating a task. If you already have projects, run `.\omdc.exe --demo` from the extracted folder. [Demo screen](docs/tour-en.md#workspace)
4. **For real work**, use a supported Microsoft Store Codex app. Choose **Sign in with ChatGPT** and sign in through your browser. Instructions and approved materials go to OpenAI and may count toward your account quota. Development tasks also require Git.

[Project setup walkthrough](docs/tour-en.md#registration)

Choose **Add project** or **Project → ＋ Add** and select a local folder. New projects created in English start in **General → General tasks**. Open **Channels and appearance** for more channels. Choose [**Enable director chat**](#conversation-and-follow-ups) for your project, then open **New task → Discuss**. Review the proposed task and materials before selecting **Start task**.

Click the version beside the app name to see [release history](CHANGELOG.md), check for stable updates or open the download page. Normal mode checks GitHub on startup, when connectivity returns and every six hours while online. The demo checks only on request. Installation is manual.

Source builds use a separate data location. When upgrading from 0.5, OMDC verifies a database backup before migrating to schema v4. Reports awaiting your completion decision appear under **Awaiting review**. Existing local notes stay private until you choose to share them.

## Autonomous development

Choose what your team can read, share and do in **Global settings → Autonomous development (ADE)**. Running a task can send selected materials and check results to OpenAI and use your account quota. Opt into inheritance separately for projects registered later. For existing projects, enable ADE and set file access in each project's AI workspace. Re-enabling a revoked grant does not restore the old scope.

The director can delegate work and independent QA reviews the combined result. Automatic local application is optional and can be disabled per task. Review the isolated copy if checks are incomplete or the working tree, branch or commit changed. ADE does not authorize pushes, deployments or production database changes. Local checks and external tools retain separate permissions.

## Project settings and safeguards

- **Find decisions faster.** The owner dashboard groups approvals, stalled runs and CI issues by project. Open a finished project to see its completed tasks. [Recover unsent drafts](docs/owner.md) after a restart and decide whether to send them.
- **Keep useful project rules.** Review AI suggestions with their evidence. Decide which notes to save or share in [Project knowledge](docs/knowledge.md). OMDC flags older notes and some conflicting rules for review.
- **Check the proposed changes.** Inspect package settings. In trusted projects, enable local [Python and Rust checks](docs/development-checks.md) or [browser QA](docs/browser-qa.md) for selected static pages with simulated APIs. Compare masked layouts locally. Moving or removing source files requires separate permission.
- **Limit team calls.** Set a daily limit per project and get a warning at 80%. OMDC reserves calls for independent QA. Director chat, planning and standalone skills fall outside this limit. [How calls are counted](docs/team-usage.md)
- **Review the exact change.** OMDC rechecks the approved report and target before applying or pushing. If a CLI or MCP response is lost, check the task before retrying. A recovered receipt confirms that OMDC saved the request. Check the task for its outcome. [Integration guide](docs/agent-tools.md)
- **Keep work within scope.** If a team member puts a parallel task on hold, OMDC rechecks the task before sending any queued requests. CLI and MCP clients can request status and specific fields for just the selected project.

**What we tested.** In a [three-task Codex comparison](docs/verification-0-15-0.md), the 0.15.0 build used 32.4% fewer total tokens than 0.14.0. Each task ran once per version. A separate two-module trial stopped at its call limit after the first review. Billing was not measured.

## Follow a sample task

Open **Keep order filters when returning to the list** in the sample project. QA found that refreshing the page took the user back to page 1. [Inspect the revision request](docs/tour-en.md#workflow) to see how the developer and reviewer handled it.

### Keep a rule for the next task

Open **Project settings → Project knowledge**. Save “Exclude canceled orders from payment totals” for the orders domain. Notes start out private to this PC. You decide separately what the team and external AI clients can read. Search for a function name to find related files and possible tests within the folders you allow.

### Check what each person received

In **Final report**, expand **Review evidence and execution history**, then **Usage and inputs by member** to see file, note and handoff counts alongside recorded input and output tokens. Cached input is part of the input total.

[Knowledge and sharing (Korean)](docs/knowledge.md) · [CLI and MCP queries](docs/agent-tools.md)

## Set a goal and review the evidence

1. Describe the task and review the director’s draft. Choose **Track goal from the first run** to include acceptance criteria from the first run.
2. In live auto-assignment mode, you can opt into repairs for that run. If a check fails, the director can propose a different approach within the same scope and send the revised work through independent QA. Uncertain evidence, stalled progress or an exhausted budget stops further repairs.
3. Review the history and remaining checks in **Goal**. You decide whether to apply changes, push to GitHub and mark the task complete.

The demo uses synthetic data. Live QA and repairs require a Codex connection.

<details>
<summary>What happens when QA rejects a change?</summary>

The director reviews the failed criteria, the assigned developer revises the patch, and independent QA checks the full set again. [Inspect a revision in the sample workflow](docs/tour-en.md#workflow).

</details>

[Track a goal](docs/goal-mode.md) · [Read progress using the CLI, skill or MCP](docs/agent-tools.md) · [Goal mode verification and limits](docs/verification-0-8-0.md)

[Try the demo](#try-the-demo) · [Set up domains](#how-it-works) · [Connect a project](#use-a-real-project) · [GitHub and Actions](#optional-github-delivery) · [Privacy](SECURITY.md) · [Changes](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

## Ask your AI about work in OMDC

In the desktop app, go to **Settings → External AI**. Grant **Read only** to one project. Register the bundled skill and MCP server, reopen Codex and try this request.

> Which OMDC tasks need my review? For each one, list only the remaining uncertainty and the decision I need to make.

Use the CLI or MCP to look up **shared project notes, historical file paths, test results and token usage** separately. Check `task files` for moved and deleted paths. Verify historical paths against the current checkout. If you already use the integration, update the skill and MCP executable path, then restart Codex.

External access is off by default. **Chat and manage tasks** lets a client submit and cancel tasks or record external work. Only the desktop owner can authorize automatic repairs, complete or reopen tasks, apply changes or approve a push. If you move the ZIP installation, check the connection key and registered paths.

For external work, the CLI and MCP let you preview the destination, use a request ID to avoid duplicates and include before-and-after measurements. To read just the summary, checks and risks, use `task external 1 --project Demo --fields summary,checks,risks --json` with your task number and project name. [External work and MCP examples (Korean)](docs/agent-tools.md#외부에서-끝낸-작업-등록)

## How it works

1. **Set up the project.** New projects put the channels you choose in **General**. Start with one channel or select **＋ → Add domain** to create areas such as Forum and Surveys. On upgrade, channels without a domain get a default domain with AI sharing off. Channel IDs, task history and existing domains stay intact.
2. **Choose where the team can work.** Turn on **Domain settings → AI workspace → Share context with AI** for each participating domain. Sharing is off by default. Tasks started in a private domain stay in their original channel. Sharing domain context does not grant file or tool access.
3. **Describe the outcome.** In **New task**, discuss the request, review the suggested title, channel, permissions and materials, then start the task. The director can assign independent parts to different channels in the same project and pass results to reviewers.
4. **Follow the work.** Open **Workflow**. Select a node to see who handled a step, its domain and channel, what it depended on and what the team verified. Replay the recorded work to follow a review or a revision.

**File assignment checks.** Several people can read the same file. Only one developer can edit it. If OMDC rejects a file assignment, select **Assignment** to see why. Open the next assignment step to inspect the director's revised plan. OMDC checks that plan against the original sharing settings and permissions before anyone starts work.

The correction uses one extra Codex call. For example, a plan with one initial assignment, one correction, two parallel reviews and independent QA uses five calls. If the call limit is too low or the revised plan fails validation, OMDC stops before the team starts and reports the reason.

[![Workflow step showing why QA requested a revision to how the order list restores its page number](docs/images/flow-detail-en-130.jpg)](docs/images/flow-detail-en-130.jpg)

To reorganize a project, drag a channel into another domain or choose **⋯ → Move channel**. Tasks and their conversations, attachments and reports move together. Copy unsent drafts first. They are deleted when the channel changes domains. With **Get AI suggestions**, review the materials before sending them to OpenAI, then edit and apply the suggestions you want.

Permitted work can use domain guidance, role and skill preferences and up to three relevant, reviewed notes. Path hints never grant access. A director can draft a note from the latest completed report after you review what will be sent. Review the draft before saving. See the [domain guide and database migration notes](docs/domains.md) and [demo workspace](docs/tour-en.md#workspace).

### Continue the conversation after a report

With AI chat enabled for the project, type your question in **Chat**. The director uses the task history and reports to answer. Ask for a prompt to turn a discussion into an editable draft. Starting a new round requires your confirmation.

1. **Share a result.** Try “I confirmed the filters stayed in place when I went back to page 3. Please add that to the report.” For a private comment you previously saved, select **Send to director** on that comment.
2. **Review the proposed update.** Choose **Update report**. Check what you supplied and what the team verified. Save it as v2 to keep the original and the evidence together.
3. **Decide when to close the task.** The report stays in **Awaiting review** until you mark the task complete. You can still ask questions afterward.

### Review the result

[![The sample order task awaiting review with the final report and the option to mark the task complete](docs/images/report-en-130.jpg)](docs/images/report-en-130.jpg)

| Decision | Where to look |
| --- | --- |
| Is the analysis supported? | Open a source citation in **Chat** to see the verified lines for that file and round. Analysis is read-only. |
| Is the proposed change ready? | Inspect **Code changes**, then check tests, QA feedback and remaining risks in **Final report**. Approve the exact commit to update your local branch. |
| Should it go to GitHub? | If you connected a repository, review the targets, commit and deployment effects. After you approve a push, the task shows the matching Actions run and required checks for each target. |

Reading a report clears its unread flag. Use **Reopen** to reopen a completed task. OMDC saves your decision for that round in its local database. Required source approvals and any GitHub delivery checks must finish first. A follow-up round or a new delivery needs fresh review.

Open a closed task and choose **⋯ → Delete task** to delete it. Deletion removes all rounds, messages, attachments, reports, linked domain notes and isolated development copies. Pending changes are discarded. Original files, Git history and previously applied changes are preserved.

A React interface runs in a browser or Tauri window. A Rust server on loopback stores work in SQLite. A Node.js worker handles the AI and project tools. Live AI uses a separately installed, verified Windows Codex app. Oh My Dev Company is an independent project. OpenAI does not sponsor or endorse it.

## Try the demo

New to OMDC? Practice a first request using the sample store. The practice session runs without sign-in or live AI calls.

**No account or Codex installation required.** The demo uses temporary sample data and simulated responses. AI calls, repository changes and GitHub delivery are disabled. For a fresh Windows ZIP installation, choose **Open sample project** on the welcome screen. With existing projects, run `.\omdc.exe --demo` from the extracted folder. [Follow the sample task](#3-follow-a-sample-task). The build steps below are for source checkouts.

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
2. Select the sample task about keeping order filters when returning to the list. In **Chat**, click the branch icon beside a message to inspect its **Workflow**.
3. Check **Artifacts**, **Code changes** and **Final report**. To try another round, use **Additional instructions** on the latest report.
4. Choose **New task**, describe the outcome, and select **Discuss**. Answer the sample question, select **Draft a prompt**, then **Start demo**. This offline walkthrough uses a scripted reply. If you register a folder, use the temporary `project` path printed at startup.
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

1. In **Settings → AI connection**, review **Data shared externally**. Choose **Sign in with ChatGPT**, authenticate in your browser and return to the app. The app checks the account and available models. Account changes and sign-out apply across projects.
2. Select **Project → ＋ Add**, choose a small local folder or paste its path and press Enter. Confirm the suggested name and select **Add project**. In **Team**, you can rename the fictional team members. Use **AI team** to review roles, models and access.
3. Under **Get started → Task materials and sharing**, choose **Choose files** and pick one non-sensitive document such as a sample README. Allow sharing for this project and choose **Save project AI settings**. The selection persists until you remove it. You can analyze a manually selected document without Git.
4. Try “List the setup steps in this README and flag any missing prerequisites.” Select **Discuss** for a planning conversation with the AI director or **Write instructions** to write the task yourself. Review the scope before choosing **Start task**. Open the final report and verify the cited lines.

### Plan before starting work

[![Reviewing the task draft, acceptance criteria and restrictions before starting work on order filters](docs/images/task-draft-en-130.jpg)](docs/images/task-draft-en-130.jpg)

Describe the outcome in **New task**. If the scope is clear, choose **Create draft** to go straight to a draft. Otherwise choose **Discuss** to discuss the request. The director can ask about important decisions and suggest answers. Watch progress and replies as they arrive. Press **Draft a prompt** or ask for a prompt in chat. Edit the proposed title and instructions, check the channel, scope and files, or choose **Keep discussing** to continue. Only the final start button creates a task. Copy any draft you need before restarting the app. Planning attachments stay in memory and are shared only for the request you confirm. Select work materials separately before starting a task.

### Conversation and follow-ups

Choose **Enable director chat** to enable AI chat for a project. Enter sends a message and Shift+Enter adds a line break. Ask questions, discuss changes, or ask for a prompt. **Follow-up prompt** also creates an editable draft. Chat and drafts can send the project name, your text, relevant instructions, messages, reports, file names and verification summaries to OpenAI.

- **Send options → Comment only** saves a private note. Use **Send to director** on a specific note to share its text for one request. Previous attachments stay local.
- OMDC saves your question before waiting for the reply. Switching tasks keeps the request running. Check the saved status after a restart. **Retry** requests another answer and can incur additional usage.
- Choose **Review task** to review a follow-up. For a separate goal, **Discuss as a new task** opens the proposal as a new planning draft without launching it.
- Share results after the final report and choose **Update report** on the proposed update. Review the evidence before saving. The original report and each accepted addition remain available under **Final report**. Chat and report updates preserve your decision to complete a task.
- In chat or task planning, use **Attach files** (paperclip), drag and drop, or paste up to six files and images in total. A paste that exceeds the input limit becomes a text attachment. Click a file to review its text or **×** to remove it.
- JPG, PNG and WebP images (15 MiB each) are converted to JPEG. Text, code, logs and CSV files (120 KiB each, UTF-8 or BOM-marked UTF-16) and PDF (up to 100 pages), DOCX, XLSX and PPTX documents (10 MiB each) share a 30,000-character limit. Document extraction uses text and cached cell values. Review the preview for missing formatting, images and scanned pages.
- Confirm each AI request separately. Sending attachments alone in task chat asks for a summary. Saved chat attachments reopen with the message on this PC. Later requests and runs do not automatically include them. Unsent attachments do not survive a restart.
- A follow-up starts only after you confirm the proposed instruction and scope. **Starting a new round makes the previous round's unapplied candidate ineligible for approval.** Apply it first if you want the next round to build on that work.

### Optional skills, plugins and MCP

Start with no extra tools. Review sources in **Settings** and permissions in **AI workspace**.

| Feature | What happens when you use it |
| --- | --- |
| Skill | A reusable set of instructions. Permit selected skills and assign them to staff or enable automatic selection. Selected instructions accompany the task. **Run directly** sends the selected skill, your request and approved materials to OpenAI for one run. |
| Plugin | A collection of skills and connection settings. Inspect each component before granting access. Importing a plugin does not run its scripts or hooks. |
| MCP server | A connection to a tool provider. Test only trusted servers. An approved read-only query sends configured values to the server and shares the text result with Codex. |

**Apply recommendations** adds eligible global and project skills, turns on extended selection and includes web research. Before saving, open **Details** to disable **Web research** if needed. During research, search terms derived from the title and instructions may reach an external search service. A direct skill run with separate permission can send queries based on the supplied request and materials. Review tool use in the workflow. [Tool guide in Korean](docs/05-codex-tools.md)

### Review code and protect local data

- Development needs Git at `C:\Program Files\Git\cmd\git.exe` and a standalone SHA-1 repository on a local branch. A work copy can include **all tracked files at the base commit**. Automated checks focus on JavaScript and TypeScript. Inspect the branch, diff and tests before choosing **Approve and apply locally**, then confirm the target branch. Run your project's full tests before shipping.
- Use a trusted single-user PC. Keep the server on loopback. It has no multi-user authentication. Live mode keeps plaintext records, review copies, backups and the dedicated `codex-home` in `../ai-office-os-data/`. Keep this directory out of Git and exclude credentials from backups. Deleting project records leaves review copies and backups on disk.
- Press Ctrl+K to search projects, channels and tasks. Search text can appear in local URLs. Unsent drafts are lost on refresh. If a reply is lost, check the outcome before submitting again.

### Optional GitHub delivery

These steps cover direct push. For protected branches, see [pull request creation and merge](docs/github-delivery.md#pr-생성과-병합).

GitHub delivery is **off by default**. It requires a local Git repository and an authenticated GitHub CLI. The demo cannot access remote repositories.

1. **Connect.** Open **Project settings → GitHub · Actions → Connection settings**. Configure up to four remote and branch pairs, a workflow file triggered by a push and the required job names for each target. Check deployment hooks yourself. OMDC relies on your deployment setting and monitors only the configured workflow.
2. **Approve.** In **Final report → Review GitHub delivery**, inspect the single commit, diff, remote branches, deployment impact and target order. Local approval alone does not authorize a push. You can approve both actions together. Automatic or uncertain deployment requires separate consent. Use your repository's pull request process for protected branches.
3. **Check the result.** Each target must pass its checks before the next one proceeds. OMDC matches the repository, branch, commit, workflow and push event. If the response is lost, OMDC checks the remote commit before taking further action. Earlier successful pushes remain in place if another target fails.
4. **Handle a failure.** For a code defect or failed test, ask the director to draft a correction. Eligible tasks with a fixed file selection can opt into one automatic correction round. This resends the listed materials to OpenAI and can use your account allowance. Applying or pushing a new commit always requires fresh approval.

[GitHub setup, approval and recovery](docs/github-delivery.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Build fails or the linker is missing | Check Node 24.x, Cargo, the C++ workload and Windows SDK. Reopen PowerShell after installation and rerun `doctor`. |
| Windows helper pending | Run the web build, then `npm.cmd run native:build` and `npm.cmd run doctor` from the same checkout. |
| Codex is installed but unverified | Update OMDC and select **Recheck PC** in Codex connection settings. Check the Store and CLI versions separately. If the build is still unverified, use the demo while it is reviewed. |
| Isolation check fails | Use a dedicated parent. Keep `../ai-office-os-data/` and its ancestors free of `.git`, `.codex`, `.agents`, `AGENTS.md` and `AGENTS.override.md`. Leave existing personal settings intact. |
| Local board does not open | Use the address printed by the running instance. The demo uses a temporary port. Live mode uses port 3426. Close any previous live instance first. |

## Development and license

See [Contributing](CONTRIBUTING.md) for Windows tests and cleanup, [Security](SECURITY.md) for private reporting and [Release checks](docs/release.md) for maintainers. [Architecture and source map (Korean)](docs/03-architecture.md) · [Guides (Korean)](README.ko.md#문서-읽는-순서) · [Example task](examples/order-flow.json)

Project source is licensed under [MIT](LICENSE). Open **Settings → About** to see the version, [Korean changelog](CHANGELOG.md) and searchable [third-party notices](THIRD_PARTY_NOTICES.md). Third-party components retain their own licenses.
