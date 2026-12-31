# OMDC v1.3.0 in screenshots

[English guide](../README.md) · [한국어](tour.md) · [Download for Windows x64](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip) · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.3.0/OMDC-1.3.0-windows-x64.zip.sha256)

Follow an order task from the first discussion to the final report, then see how to [record work completed in another tool](#external). All data is fictional. Select a screenshot to see it at full size.

<a id="first-launch"></a>

## Choose a language

Extract the ZIP and open **omdc.exe**. The first screen offers both languages. Choose **English**. Returning users keep their saved settings.

[![First launch with buttons for Korean and English](images/first-run-130.jpg)](images/first-run-130.jpg)

<a id="workspace"></a>

## Open the sample project

Select **Open sample project** to try the demo without signing in. If you already have projects, run `.\omdc.exe --demo` in the extracted folder. The demo uses temporary data and simulated replies.

In **Orders → General → General tasks**, open **Keep order filters when returning to the list**. The conversation shows what the team tried and what still needs your review.

[![Order task, conversation and review status in the sample workspace](images/office-en-130.jpg)](images/office-en-130.jpg)

### Meet the team

Open **Team & roles** to see who assigns work and who reviews it. The names are editable AI aliases. They imply no participation or endorsement by the people named.

[![Ten AI team members with responsibilities and reporting lines](images/org-en-130.jpg)](images/org-en-130.jpg)

## Discuss a task

Choose **New task → Discuss**. Ask the director to keep your filters and page number when you return to the order list.

[![Discussion with the director about returning to the order list](images/new-task-en-130.jpg)](images/new-task-en-130.jpg)

Choose **Draft a prompt**. Check the proposed title, acceptance criteria and restrictions before starting a run. You can edit the draft or continue the discussion.

[![Draft with criteria for restoring the order list and a restriction on changing the original project](images/task-draft-en-130.jpg)](images/task-draft-en-130.jpg)

<a id="attachments"></a>

## Check attachments before sending

In a sample conversation, drop in a shipment chart and a Word document with site targets. You can try the preview without sending anything to OpenAI.

[![A shipment chart and a Word document attached to a draft question](images/attachments-en-130.jpg)](images/attachments-en-130.jpg)

Select the document to check the text extracted on this PC. Remove sensitive material before sharing. In a live project, select **Send to OpenAI for this request only** to include the approved material.

[![Preview of the extracted targets and counting rules](images/attachment-preview-en-130.jpg)](images/attachment-preview-en-130.jpg)

The combined limit is **six attachments** and **30,000 extracted characters** per message.

| Material | Limit | What to check |
| --- | --- | --- |
| JPG, PNG, WebP | 15 MiB per image | OMDC converts display images to JPEG. |
| Code, logs, CSV, text | 120 KiB per file | Use UTF-8 or UTF-16 with a byte order mark. |
| PDF, DOCX, XLSX, PPTX | 10 MiB per file, up to 100 pages per PDF | OMDC reads text and saved cell values. Attach scans and pictures separately. |

<a id="workflow"></a>

## Trace a revision

Open **Workflow**. The designer and developer work in parallel. The two branches meet at independent QA.

[![Workflow for the order task with parallel work and an independent review](images/flow-en-130.jpg)](images/flow-en-130.jpg)

Select **Revision request**. Refreshing page 3 reset the list to page 1. The detail panel shows the earlier steps, the review finding and the person assigned to fix it. Follow **Fix the page reset** and **Verify the fix** to check the result.

[![The QA finding and the handoff to the developer responsible for fixing the page reset](images/flow-detail-en-130.jpg)](images/flow-detail-en-130.jpg)

## Review the report

In **Chat** and **Final report**, review the changes and check results first. Read **Risks and unknowns** and **Owner decision**. Expand **Original report and evidence** to see what the team reviewed. Reopening an older report preserves the original text and makes no new AI call.

The task stays in **Awaiting review** until you choose **Mark complete**. Applying code or pushing to GitHub requires separate approval.

[![Final report awaiting the owner’s decision](images/report-en-130.jpg)](images/report-en-130.jpg)

<a id="external"></a>

## Record work completed in another tool

1. Open **New task** and choose **Record external work** before starting a discussion. Select the project, domain and task channel.
2. Fill in **Title**, **Original request** and **Results and verification**. Expand **Add changes and evidence (optional)** to record individual checks, remaining risks and whether you applied the changes to the source.
3. Choose **Record for review** to get a new task number. Open the task under **Awaiting review** and select **Final report**.

Recording external work leaves the source untouched. OMDC does not run AI, send source files or independently verify the submitted results.

In this example, the submitter reports that returning to the order list restores the filters and scroll position. According to the submission, the time to load 100 sample orders fell from **240 ms to 180 ms**. Performance with real data remains unverified.

[![External report showing the submitted load times and the status of the original source](images/external-en-130.jpg)](images/external-en-130.jpg)

OMDC labels this evidence **Submitted externally** and keeps it separate from its own checks. The task awaits the owner’s review. The submitter marked the changes as **Not applied**.

The CLI and MCP let you include before-and-after measurements and retrieve only the fields you need. [Examples in Korean](agent-tools.md)

## Change your preferences

In **Settings → Language**, choose the display and AI response languages independently. Your existing conversations keep their original wording.

[![Separate settings for the interface and AI response languages](images/language-en-130.jpg)](images/language-en-130.jpg)

<a id="registration"></a>

## Connect your project

Return to the regular window. Choose **Add project**, select a local folder and confirm its name. New English projects start in **General → General tasks**. Review permissions before connecting Codex or sharing files. [Set up a real project](../README.md#use-a-real-project)
