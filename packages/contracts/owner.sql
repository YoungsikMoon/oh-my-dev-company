-- Desktop session only. One statement gives counts and the page the same
-- snapshot. No message text, prompt, plan, credentials or tool output returned.
WITH active_projects AS MATERIALIZED (
  SELECT id,name FROM projects WHERE archived=0 AND ($project IS NULL OR id=$project)
),
-- Use the project index for a selected project without forcing index lookups
-- for every project in the global overview. Only one branch can produce rows.
scoped_posts AS (
  SELECT id,number,title,projectId,boardId FROM posts WHERE $project IS NULL
  UNION ALL
  SELECT id,number,title,projectId,boardId FROM posts WHERE projectId=$project
),
current AS MATERIALIZED (
  SELECT p.id,p.number,p.title,p.projectId,p.boardId,r.id runId,r.status,
    json_type(r.settings,'$.live')='object' AS actual,
    json_extract(r.settings,'$.external') AS external,
    g.state remote, c.completedAt, json_extract(g.data,'$.startedAt') remoteStart,
    CASE WHEN g.state IS NOT NULL THEN coalesce(json_extract(g.data,'$.updatedAt'),r.closedAt,r.createdAt)
      ELSE coalesce((SELECT e.createdAt FROM events e WHERE e.runId=r.id ORDER BY seq DESC LIMIT 1),
                    r.closedAt,r.createdAt) END activityAt,
    CASE WHEN r.status='succeeded' AND r.closedAt IS NOT NULL
      THEN EXISTS(SELECT 1 FROM comments m WHERE m.runId=r.id AND m.kind='report') ELSE 0 END reported,
    CASE WHEN r.mode='development' AND r.closedAt IS NOT NULL AND json_type(r.settings,'$.live')='object'
          AND json_valid(r.plan) THEN json_type(r.plan,'$.delivery') IS 'object' AND
          json_extract(r.plan,'$.delivery.appliedAt') IS NULL ELSE 0 END pending,
    CASE WHEN r.closedAt IS NOT NULL AND c.completedAt IS NULL THEN
      (SELECT CASE WHEN tg.state='paused' THEN 'decision' ELSE json_extract(gs.step,'$.outcome') END
        FROM task_goals tg JOIN goal_control gc ON gc.goalId=tg.id AND gc.automatic=1
        JOIN goal_steps gs ON gs.goalId=tg.id AND gs.runId=r.id
        WHERE tg.postId=p.id AND tg.state!='ended' ORDER BY gs.seq DESC LIMIT 1)
      END AS repair
  FROM scoped_posts p JOIN active_projects a ON a.id=p.projectId
  JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId AND b.active=1 AND b.archived=0
  JOIN domains d ON d.id=b.domainId AND d.projectId=p.projectId AND d.archived=0
  JOIN runs r ON r.postId=p.id AND r.round=(SELECT MAX(round) FROM runs WHERE postId=p.id)
  LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
  LEFT JOIN task_completion c ON c.runId=r.id
),
-- A 30-minute gap calls for inspection, never an automatic failure. A new
-- comment does not reset this clock. A newer round retires all earlier alerts.
classified AS (
  SELECT *,CASE
    WHEN status='reconciling' THEN 'reconcile'
    WHEN remote IN ('unknown','incomplete') THEN 'remoteUnknown'
    WHEN remote='failed' THEN 'ciFailure'
    WHEN remote='cancelled' THEN 'ciCancelled'
    WHEN remote='waiting' THEN 'push'
    WHEN remote IN ('applying','pushing','checking') THEN
      CASE WHEN unixepoch(coalesce(remoteStart,activityAt))<=unixepoch('now')-1800
        THEN CASE WHEN remote='checking' THEN 'slowCi' ELSE 'slowPush' END
        WHEN remote='checking' THEN 'ci' ELSE 'pushing' END
    WHEN reported AND pending THEN 'approve'
    WHEN reported AND completedAt IS NOT NULL THEN 'complete'
    WHEN repair IN ('missing','unknown','decision','limit','repair') THEN 'repairStopped'
    WHEN reported AND (remote IS NULL OR remote='succeeded') THEN 'review'
    WHEN status IN ('running','queued','cancelling','finalizing') THEN
      CASE WHEN unixepoch(activityAt)<=unixepoch('now')-1800 THEN 'stalled'
        WHEN status='queued' THEN 'queued' ELSE 'active' END
    END reason
  FROM current
),
tasks AS MATERIALIZED (
  SELECT *,CASE
    WHEN reason IN ('active','queued','pushing','ci') THEN 'progress'
    WHEN reason='complete' THEN 'completed'
    WHEN reason IS NOT NULL THEN 'decisions' END bucket
  FROM classified
),
summary AS (
  SELECT count(*) FILTER(WHERE bucket IN ('decisions','progress')) overview,
    count(*) FILTER(WHERE bucket='decisions') decisions,
    count(*) FILTER(WHERE bucket='progress') progress,
    count(*) FILTER(WHERE bucket='completed') completed,
    (SELECT count(*) FROM active_projects) projects FROM tasks
),
page AS MATERIALIZED (
  SELECT *,
    CASE WHEN reason IN ('reconcile','remoteUnknown') THEN 0
         WHEN reason IN ('ciFailure','ciCancelled','repairStopped','slowCi','slowPush','stalled') THEN 1
         WHEN reason IN ('approve','push') THEN 2 WHEN reason='review' THEN 3 WHEN reason='queued' THEN 5 ELSE 4 END priority,
    CASE WHEN bucket='decisions' THEN activityAt END oldest
  FROM tasks WHERE bucket=$section OR ($section='overview' AND bucket IN ('decisions','progress'))
  ORDER BY priority,oldest,activityAt DESC,number DESC LIMIT $size OFFSET $skip
),
-- Inspect metrics only for the requested page. Events report cumulative
-- samples; keep one value per attempt and the final separate tool-call list.
attempts AS MATERIALIZED (
  SELECT e.runId,e.seq,e.payload->>'$.attempt.node' node,e.payload->>'$.attempt.role' role,
    lead(e.seq) OVER (PARTITION BY e.runId,e.payload->>'$.attempt.node' ORDER BY e.seq) nextSeq,
    (SELECT f.seq FROM events f WHERE f.runId=e.runId AND f.seq>=e.seq AND
       f.payload->>'$.finish'=e.payload->>'$.attempt.id' ORDER BY f.seq LIMIT 1) finish
  -- Drive indexed event lookups from this page, never parse every event first.
  FROM page p CROSS JOIN events e ON e.runId=p.runId
  WHERE json_type(e.payload,'$.attempt.id')='text'
),
observed AS MATERIALIZED (
  SELECT a.runId,a.seq,
    max(CASE WHEN e.kind='context.sent' OR e.payload->>'$.execution.confirmed'=1 THEN 1 ELSE 0 END) sent,
    max(CASE WHEN typeof(coalesce(e.payload->>'$.execution.tokens',e.payload->>'$.activity.tokens'))='integer'
      AND coalesce(e.payload->>'$.execution.tokens',e.payload->>'$.activity.tokens') BETWEEN 0 AND 9007199254740991
      THEN coalesce(e.payload->>'$.execution.tokens',e.payload->>'$.activity.tokens') END) tokens,
    max(CASE WHEN json_type(e.payload,'$.execution')='object' THEN e.seq END) lastDetail
  FROM attempts a LEFT JOIN events e ON e.runId=a.runId AND e.seq>=a.seq
    AND (a.nextSeq IS NULL OR e.seq<a.nextSeq) AND (a.finish IS NULL OR e.seq<=a.finish)
    AND coalesce(e.payload->>'$.execution.node',e.payload->>'$.activity.node')=a.node
  GROUP BY a.runId,a.seq
),
calls AS (
  SELECT runId,tokens FROM observed WHERE sent=1 OR tokens IS NOT NULL
  UNION ALL
  SELECT o.runId,CASE WHEN t.value->>'$.tokens' BETWEEN 0 AND 9007199254740991
      AND json_type(t.value,'$.tokens')='integer' THEN t.value->>'$.tokens' END
  FROM observed o JOIN events e ON e.runId=o.runId AND e.seq=o.lastDetail
  JOIN json_each(e.payload,'$.execution.toolCalls') t
),
usage AS (
 SELECT runId,count(*) calls,count(tokens) known,sum(tokens) tokens FROM calls GROUP BY runId
),
project_page AS (
 SELECT a.id,a.name,count(t.id) total,
    count(*) FILTER(WHERE t.bucket='decisions') decisions,
    count(*) FILTER(WHERE t.bucket='progress') progress,
    count(*) FILTER(WHERE t.bucket='completed') completed
 FROM active_projects a LEFT JOIN tasks t ON t.projectId=a.id WHERE $section='projects'
 GROUP BY a.id ORDER BY decisions DESC,progress DESC,a.name,a.id LIMIT $size OFFSET $skip
)
SELECT CASE WHEN $project IS NULL OR s.projects>0 THEN json_object(
 'counts',json_object('overview',overview,'decisions',decisions,'progress',progress,'completed',completed,'projects',projects),
 'total',CASE $section WHEN 'overview' THEN overview WHEN 'decisions' THEN decisions WHEN 'progress' THEN progress
     WHEN 'completed' THEN completed ELSE projects END,
 'projects',json((SELECT json_group_array(json_object('id',id,'name',name,'total',total,'decisions',decisions,
      'progress',progress,'completed',completed)) FROM project_page)),
 'items',json((SELECT json_group_array(json(item)) FROM (SELECT json_object('id',p.id,'number',p.number,'title',p.title,'projectId',p.projectId,
     'boardId',p.boardId,'reason',p.reason,'actual',coalesce(p.actual,0),'activityAt',p.activityAt,
     'external',p.external,
     'qaPassed',coalesce((SELECT EXISTS(
        SELECT 1 FROM events f, json_each(f.payload,'$.changes') x
         WHERE f.runId=a.runId AND f.seq=a.finish AND f.kind='attempt.finished'
           AND x.key=a.node AND x.value='passed')
        FROM attempts a WHERE a.runId=p.runId AND a.role='qa' AND a.node!='A0' ORDER BY a.seq DESC LIMIT 1),0),
     'calls',coalesce(u.calls,0),'tokens',u.tokens,'known',coalesce(u.known,0),
     'staff',json((SELECT json_group_array(DISTINCT m.value->>'$.name') FROM json_each(r.settings,'$.members') m
         WHERE m.value->>'$.projectId'=p.projectId AND json_type(m.value,'$.name')='text'
         AND EXISTS(SELECT 1 FROM attempts a WHERE a.runId=p.runId AND a.role=m.value->>'$.role' AND a.finish IS NULL)))
   ) AS item FROM page p JOIN runs r ON r.id=p.runId LEFT JOIN usage u ON u.runId=p.runId
   ORDER BY p.priority,p.oldest,p.activityAt DESC,p.number DESC)))
 ) END AS result FROM summary s
