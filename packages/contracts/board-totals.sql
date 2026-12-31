-- The unread filter counts posts, while a badge can count multiple reports per post.
WITH reports AS (
    SELECT postId, count(*) unreadReports
    FROM comments WHERE kind='report' AND readAt IS NULL GROUP BY postId
), tasks AS MATERIALIZED (
    -- Freeze just the counters so channel, domain and project totals share one scan.
    SELECT p.id,p.projectId,p.boardId,r.id runId,
           (r.closedAt IS NULL OR coalesce(g.state NOT IN ('succeeded','failed','cancelled','incomplete'),0)) running,
           reports.postId IS NOT NULL unread,coalesce(reports.unreadReports,0) unreadReports
    FROM posts p
    JOIN runs r ON r.postId=p.id AND r.round=(SELECT MAX(round) FROM runs WHERE postId=p.id)
    LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
    LEFT JOIN reports ON reports.postId=p.id
), participation AS MATERIALIZED (
    SELECT b.id channelId,b.domainId,t.id,t.unread,t.unreadReports,
           CASE WHEN t.running THEN EXISTS (
               SELECT 1 FROM run_channels a WHERE a.runId=t.runId AND a.boardId=b.id
           ) ELSE 0 END running
    FROM task_channels c JOIN tasks t ON t.id=c.postId
    JOIN boards b ON b.id=c.boardId AND b.projectId=t.projectId
), totals AS (
    SELECT channelId, count(*) total,sum(running) running,sum(unread) unread,sum(unreadReports) unreadReports
    FROM participation GROUP BY channelId
), domain_totals AS (
    SELECT domainId,sum(running) running,sum(unreadReports) unreadReports
    FROM (SELECT domainId,id,max(running) running,max(unreadReports) unreadReports
          FROM participation GROUP BY domainId,id)
    GROUP BY domainId
), project_totals AS (
    SELECT projectId,count(*) total,sum(running) running,sum(unread) unread,sum(unreadReports) unreadReports
    FROM tasks GROUP BY projectId
)
SELECT b.*, coalesce(t.total,0) total, coalesce(t.running,0) running,
       coalesce(t.unread,0) unread, coalesce(t.unreadReports,0) unreadReports,
       coalesce(d.running,0) domainRunning, coalesce(d.unreadReports,0) domainUnreadReports,
       coalesce(p.total,0) projectTotal, coalesce(p.running,0) projectRunning,
       coalesce(p.unread,0) projectUnread, coalesce(p.unreadReports,0) projectUnreadReports
FROM boards b
LEFT JOIN totals t ON t.channelId=b.id
LEFT JOIN domain_totals d ON d.domainId=b.domainId
LEFT JOIN project_totals p ON p.projectId=b.projectId
ORDER BY b.position
