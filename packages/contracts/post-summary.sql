-- Shared by Axum and Node. Callers append the scope and search predicates.
-- Only public comments update the preview, never tool output or a future plan.
SELECT p.*, (json_extract(r.settings,'$.live') IS NOT NULL) actual,
       json_extract(r.settings,'$.external') external,
       -- A submitted headline may claim success even when the submitter
       -- marked a check failed. No effect on actual QA or approval state.
       CASE WHEN json_extract(r.settings,'$.external') THEN (
           SELECT CASE max(CASE json_extract(c.value,'$.status')
              WHEN 'failed' THEN 2 WHEN 'passed' THEN 0 ELSE 1 END)
              WHEN 2 THEN 'failed' WHEN 1 THEN 'partial' END
           FROM json_each(r.settings,'$.externalReport.checks') c
       ) END externalCheck,
       r.round, r.id runId, r.status, g.state githubState,
       decision.completedAt, coalesce(decision.revision,0) completionRevision,
       r.closedAt IS NOT NULL AND (g.state IS NULL OR g.state IN ('succeeded','failed','cancelled','incomplete')) done,
       (SELECT json_group_array(boardId ORDER BY boardId)
        FROM task_routes WHERE postId=p.id) participantBoards,
       (SELECT COUNT(*) FROM comments c WHERE c.postId=p.id) commentCount,
       EXISTS (SELECT 1 FROM comments c WHERE c.postId=p.id
               AND c.kind='report' AND c.readAt IS NULL) unread,
       -- Keep both lookups out of the count and page-selection queries.
       substr(coalesce((SELECT body FROM comments WHERE postId=p.id ORDER BY rowid DESC LIMIT 1),p.instruction),1,200) preview,
       coalesce((SELECT createdAt FROM comments WHERE postId=p.id ORDER BY rowid DESC LIMIT 1),p.createdAt) previewAt,
       -- The roster is a snapshot of eligible staff. Include only assigned roles.
       (WITH roles AS MATERIALIZED (
            SELECT DISTINCT json_extract(n.value,'$.role') role
            FROM events e, json_each(e.payload,'$.add') n
            WHERE e.runId=r.id AND e.kind IN ('plan.requested','task.assigned','attempt.finished')
        )
        SELECT json_group_array(json_object(
            'id',json_extract(m.value,'$.id'), 'role',roles.role,
            'name',json_extract(m.value,'$.name'), 'position',json_extract(m.value,'$.position')
        ) ORDER BY m.key)
        FROM roles JOIN json_each(r.settings,'$.members') m
          ON json_extract(m.value,'$.role')=roles.role
        WHERE json_extract(m.value,'$.projectId')=p.projectId) assignees,
       -- Only live employee waits count. The final report node always starts waiting.
       CASE WHEN r.status='running' AND r.closedAt IS NULL THEN EXISTS (
           SELECT 1 FROM events e, json_each(e.payload,'$.changes') change
           WHERE e.runId=r.id AND e.kind='attempt.finished' AND change.value='waiting'
             AND NOT EXISTS (
                 SELECT 1 FROM events next, json_each(next.payload,'$.changes') resolved
                 WHERE next.runId=e.runId AND next.seq>e.seq AND resolved.key=change.key
             )
       ) ELSE 0 END waitingForAnswer,
       CASE WHEN r.status='running' AND r.closedAt IS NULL THEN EXISTS (
           SELECT 1 FROM events e
           WHERE e.runId=r.id AND e.kind='attempt.started'
             AND json_extract(e.payload,'$.attempt.role')='qa'
             AND NOT EXISTS (
                 SELECT 1 FROM events next
                 WHERE next.runId=e.runId AND next.seq>e.seq AND next.kind='attempt.finished'
                   AND json_extract(next.payload,'$.finish')=json_extract(e.payload,'$.attempt.id')
             )
       ) ELSE 0 END reviewing,
       -- A rejected node remains in history after the repair. A new QA attempt supersedes it.
       CASE WHEN r.status='running' AND r.closedAt IS NULL THEN EXISTS (
           SELECT 1 FROM events e, json_each(e.payload,'$.changes') change
           WHERE e.runId=r.id AND e.kind IN ('attempt.finished','integration.finished')
             AND change.value='changes_requested'
             AND NOT EXISTS (
                 SELECT 1 FROM events next
                 WHERE next.runId=e.runId AND next.seq>e.seq AND next.kind='attempt.started'
                   AND json_extract(next.payload,'$.attempt.role')='qa'
             )
       ) ELSE 0 END reworking,
       CASE WHEN r.status='succeeded' AND r.mode='development' AND r.closedAt IS NOT NULL
                  AND json_extract(r.settings,'$.live') IS NOT NULL AND json_valid(r.plan)
            THEN json_type(r.plan,'$.delivery') IS 'object'
                 AND json_extract(r.plan,'$.delivery.appliedAt') IS NULL
                 AND EXISTS (SELECT 1 FROM comments c WHERE c.runId=r.id AND c.kind='report')
            ELSE 0 END approvalPending
FROM posts p JOIN runs r ON r.postId=p.id
  AND r.round=(SELECT MAX(round) FROM runs WHERE postId=p.id)
LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
LEFT JOIN task_completion decision ON decision.runId=r.id
JOIN projects owner ON owner.id=p.projectId
JOIN boards channel ON channel.id=p.boardId AND channel.projectId=p.projectId
LEFT JOIN domains area ON area.id=channel.domainId AND area.projectId=p.projectId
