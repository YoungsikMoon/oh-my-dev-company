-- Owner-only, opt-in snapshot. Bound event work to the latest 100 rounds.
-- Never return prompts, reports, patches, raw tool arguments or logs.
WITH recent AS MATERIALIZED (
 SELECT p.id,p.number,p.projectId,p.boardId,b.domainId,r.id runId,r.round,r.status,
        r.createdAt,r.closedAt,c.completedAt,
        CASE WHEN json_extract(r.settings,'$.external') THEN 'external'
          WHEN json_type(r.settings,'$.live')='object' THEN 'live' ELSE 'simulation' END origin
 FROM posts p JOIN projects o ON o.id=p.projectId AND o.archived=0
 JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId AND b.active=1 AND b.archived=0
 JOIN domains d ON d.id=b.domainId AND d.projectId=p.projectId AND d.archived=0
 JOIN runs r ON r.postId=p.id
 LEFT JOIN task_completion c ON c.runId=r.id
 WHERE $project IS NULL OR p.projectId=$project
 ORDER BY r.createdAt DESC,p.number DESC,r.round DESC LIMIT 100
),
attempts AS MATERIALIZED (
 SELECT e.runId,e.seq,e.createdAt,e.payload->>'$.attempt.node' node,e.payload->>'$.attempt.role' role,
   lead(e.seq) OVER (PARTITION BY e.runId,e.payload->>'$.attempt.node' ORDER BY e.seq) nextSeq,
   (SELECT f.seq FROM events f WHERE f.runId=e.runId AND f.seq>=e.seq AND
    f.payload->>'$.finish'=e.payload->>'$.attempt.id' ORDER BY f.seq LIMIT 1) finish,
   (SELECT f.seq FROM events f WHERE f.runId=e.runId AND f.seq<=e.seq AND
    f.payload->>'$.add[0].id'=e.payload->>'$.attempt.node' ORDER BY f.seq DESC LIMIT 1) assigned
 FROM recent p CROSS JOIN events e ON e.runId=p.runId
 WHERE p.origin='live' AND json_type(e.payload,'$.attempt.id')='text'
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
staff AS MATERIALIZED (
 SELECT a.runId,a.seq,json_object(
  'node',a.node,'role',a.role,'worker',t.payload->>'$.add[0].worker',
  'employee',m.value->>'$.id','name',m.value->>'$.name',
  'board',t.payload->>'$.add[0].route.boardId','domain',t.payload->>'$.add[0].route.domainId',
  'rework',json_type(t.payload,'$.reworkOf') IS 'text',
  'verdict',(SELECT value FROM json_each(f.payload,'$.changes') WHERE key=a.node AND f.kind='attempt.finished'),
  'sent',o.sent OR o.tokens IS NOT NULL,'tokens',o.tokens,
  'model',coalesce(e.payload->>'$.execution.model',s.payload->>'$.execution.model'),
  'tools',json((SELECT json_group_array(CASE WHEN json_type(x.value,'$.tokens')='integer'
         AND x.value->>'$.tokens' BETWEEN 0 AND 9007199254740991 THEN x.value->>'$.tokens' END)
         FROM json_each(e.payload,'$.execution.toolCalls') x))
 ) data
 FROM attempts a JOIN observed o ON o.runId=a.runId AND o.seq=a.seq
 JOIN recent p ON p.runId=a.runId JOIN runs r ON r.id=a.runId
 JOIN events s ON s.runId=a.runId AND s.seq=a.seq
 LEFT JOIN events e ON e.runId=a.runId AND e.seq=o.lastDetail
 LEFT JOIN events f ON f.runId=a.runId AND f.seq=a.finish
 LEFT JOIN events t ON t.runId=a.runId AND t.seq=a.assigned
 LEFT JOIN json_each(r.settings,'$.members') m ON m.value->>'$.role'=a.role AND m.value->>'$.projectId'=p.projectId
),
rounds AS (
 SELECT p.*,g.state remote,
 (SELECT count(*) FROM json_each(g.data,'$.results') x
   WHERE x.value->>'$.status'='succeeded' AND x.value->>'$.runId' IS NOT NULL) ciPassed,
 (SELECT count(*) FROM json_each(g.data,'$.results') x
   WHERE x.value->>'$.status'='failed' AND x.value->>'$.runId' IS NOT NULL) ciFailed,
 (SELECT min(a.createdAt) FROM attempts a WHERE a.runId=p.runId) started,
 (SELECT e.payload->'$.report.brief' FROM events e WHERE e.runId=p.runId
   AND e.kind='round.closed' ORDER BY seq DESC LIMIT 1) brief
 FROM recent p LEFT JOIN github_runs g ON g.runId=p.runId AND g.projectId=p.projectId
)
SELECT CASE WHEN $project IS NULL OR EXISTS(SELECT 1 FROM projects WHERE id=$project AND archived=0)
 THEN json_group_array(json_object(
   'runId',runId,'post',id,'number',number,'project',projectId,'domain',domainId,'board',boardId,'round',round,
   'status',status,'origin',origin,'complete',completedAt IS NOT NULL,'remote',remote,
   'ciPassed',ciPassed,'ciFailed',ciFailed,'review',brief->>'$.review',
   'pending',coalesce(json_array_length(brief,'$.unverified'),0),
   'unverified',(SELECT count(*) FROM json_each(brief,'$.checks') k WHERE k.value->>'$.status'='unverified'),
   'failed',(SELECT count(*) FROM json_each(brief,'$.checks') k WHERE k.value->>'$.status'='failed'),
   'passed',(SELECT count(*) FROM json_each(brief,'$.checks') k WHERE k.value->>'$.status'='passed'),
   'elapsed',round((julianday(closedAt)-julianday(started))*86400000),
   'wait',round((julianday(started)-julianday(createdAt))*86400000),
   'staff',json((SELECT json_group_array(json(data)) FROM
     (SELECT data FROM staff s WHERE s.runId=rounds.runId ORDER BY s.seq)))
 )) END result FROM rounds
