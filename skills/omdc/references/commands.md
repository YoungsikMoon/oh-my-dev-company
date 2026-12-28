# OMDC · local API 1

Use the CLI next to the configured desktop executable or the equivalent MCP tools. Ask for the specific command's help when needed. JSON responses have `ok` and either `data` or `error.code` plus `error.message`. Example names are fictional.

```text
omdc-cli status --json
omdc-cli project tree "Example" --json
omdc-cli task list --project "Example" --limit 5 --json
omdc-cli task brief 1 --project "Example" --fields status,round,revision,goal --json
omdc-cli task report 1 --project "Example" --round 4 --json
omdc-cli task events 1 --project "Example" --after 12 --json
omdc-cli task wait 1 --project "Example" --until attention_required --fields status,round,revision,qa,nextAction --timeout 60 --json
omdc-cli task wait 1 --project "Example" --since-revision 35 --fields status,revision,goal --timeout 60 --json
omdc-cli ci status 1 --project "Example" --json
```

Read the latest brief first for the task ID, current revision, run and round. Pass only the needed ID and scope. On a new round restart the event cursor. A wait timeout means to resume observing. For a review, check QA, risks, missing tests and any pending approval as well as the report.

Pass the last task revision to `--since-revision` (MCP `sinceRevision`) to wait for any update, even on a completed task. For workflow events only, pass `--until changed --round <round> --after <seq>` instead. Never mix these cursors. Wait fields select keys inside `state`. A paused goal or zero remaining rounds blocks follow-up. Leave goal decisions to the owner. A null goal review means no assessment for this round.

Use `task preview` for a local plan. Use `task discuss` or `task draft` only if the user wants AI assistance. Supply long instructions via UTF-8 stdin. Keep the returned draft ID for submission. Check the resolved scope, mode and call limit before authorizing execution. For paid or state-changing actions pass `--confirm --request-id <unique-id>` only after authorization. Keep the ID on retries. Include the current `--revision` when changing an existing task.

`task comment` stores a note. `task chat` contacts the director. `task reply --message <id>` anchors a response. `task followup` prepares a draft without launching work. Keep original-file approval, push and deployment in the desktop app.
