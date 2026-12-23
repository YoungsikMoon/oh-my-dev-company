-- The unread filter counts posts, while a badge can count multiple reports per post.
WITH reports AS (
    SELECT postId, count(*) unreadReports
    FROM comments WHERE kind='report' AND readAt IS NULL GROUP BY postId
), totals AS (
    SELECT p.boardId, count(*) total, count(r.id) running,
           count(reports.postId) unread, sum(reports.unreadReports) unreadReports
    FROM posts p
    LEFT JOIN runs r ON r.postId=p.id AND r.closedAt IS NULL
    LEFT JOIN reports ON reports.postId=p.id
    GROUP BY p.boardId
)
SELECT b.*, coalesce(t.total,0) total, coalesce(t.running,0) running,
       coalesce(t.unread,0) unread, coalesce(t.unreadReports,0) unreadReports
FROM boards b LEFT JOIN totals t ON t.boardId=b.id ORDER BY b.position
