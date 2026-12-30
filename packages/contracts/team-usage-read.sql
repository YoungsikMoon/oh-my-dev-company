-- Use a fixed reset time even when changing the workstation time zone.
-- Only running rounds can own capacity. Closing a round or reconciling an
-- unknown result releases the unused part without refunding any dispatch.
WITH target(projectId,day) AS (SELECT :project,date('now','+9 hours'))
SELECT json_object(
 'day',t.day,'calls',coalesce(u.calls,0),'replies',coalesce(u.replies,0),
 'known',coalesce(u.known,0),'tokens',coalesce(u.tokens,0),
 'held',coalesce((SELECT sum(json_extract(r.plan,'$.daily.total')-json_extract(r.plan,'$.daily.used'))
  FROM runs r CROSS JOIN posts p ON p.id=r.postId
  WHERE r.closedAt IS NULL AND r.status='running' AND p.projectId=t.projectId
  AND json_extract(r.plan,'$.daily.day')=t.day),0)
) AS usage FROM target t LEFT JOIN project_team_usage u ON u.projectId=t.projectId AND u.day=t.day
