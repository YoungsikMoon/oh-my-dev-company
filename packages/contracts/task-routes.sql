-- An assignment grants discovery in its channel, never a new post or write scope.
CREATE TABLE IF NOT EXISTS task_routes (
    postId TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    boardId TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    PRIMARY KEY (postId,boardId)
) STRICT;
CREATE INDEX IF NOT EXISTS routes_by_board ON task_routes(boardId,postId);
CREATE VIEW IF NOT EXISTS task_channels AS
    SELECT id postId,boardId FROM posts
    UNION ALL
    SELECT postId,boardId FROM task_routes;

-- Record executed assignments only. A draft plan or nominated GitHub route does
-- not qualify. Later board moves keep history linked through the stable ID.
CREATE TRIGGER IF NOT EXISTS record_assignment AFTER INSERT ON events
WHEN NEW.runId IS NOT NULL AND json_type(NEW.payload,'$.add')='array'
BEGIN
    INSERT OR IGNORE INTO task_routes(postId,boardId)
    SELECT p.id,b.id
    FROM runs r JOIN posts p ON p.id=r.postId
    JOIN json_each(NEW.payload,'$.add') node
    JOIN boards b ON b.projectId=p.projectId AND b.id=json_extract(node.value,'$.route.boardId')
        AND b.domainId=json_extract(node.value,'$.route.domainId')
    WHERE r.id=NEW.runId AND p.id=NEW.postId AND p.boardId<>b.id;
END;

CREATE VIEW IF NOT EXISTS delivery_channels AS
    SELECT g.runId,p.id postId,b.id boardId
    FROM github_runs g JOIN runs r ON r.id=g.runId
    JOIN posts p ON p.id=r.postId AND p.projectId=g.projectId
    JOIN json_each(g.data,'$.stages') stage
    JOIN boards b ON b.projectId=p.projectId AND b.id=json_extract(stage.value,'$.route.boardId')
        AND b.domainId=json_extract(stage.value,'$.route.domainId')
    WHERE b.id<>p.boardId;
-- Keep lifetime discovery separate from workload. Use the indexed events of the
-- requested run and actual GitHub stages so old databases need no data backfill.
CREATE VIEW IF NOT EXISTS run_channels AS
    SELECT p.projectId,p.id postId,r.id runId,b.id boardId,b.domainId
    FROM posts p JOIN runs r ON r.postId=p.id JOIN task_channels c ON c.postId=p.id
    JOIN boards b ON b.id=c.boardId AND b.projectId=p.projectId
    WHERE p.boardId=b.id OR EXISTS (
        SELECT 1 FROM events e JOIN json_each(e.payload,'$.add') node
        WHERE e.runId=r.id AND e.postId=p.id
          AND json_extract(node.value,'$.route.boardId')=b.id
          AND json_extract(node.value,'$.route.domainId')=b.domainId
    ) OR EXISTS (
        SELECT 1 FROM delivery_channels d WHERE d.runId=r.id AND d.boardId=b.id
    );

-- v1.3 defined this view against every channel ever involved in the post.
DROP VIEW IF EXISTS active_work;
CREATE VIEW active_work AS
    SELECT c.projectId,c.boardId,c.postId
    FROM runs r JOIN run_channels c ON c.runId=r.id
    LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=c.projectId
    WHERE r.closedAt IS NULL OR g.state IN ('applying','pushing','checking','unknown','waiting');

CREATE TRIGGER IF NOT EXISTS record_delivery AFTER INSERT ON github_runs
BEGIN
    INSERT OR IGNORE INTO task_routes(postId,boardId)
    SELECT postId,boardId FROM delivery_channels WHERE runId=NEW.runId;
END;
CREATE TRIGGER IF NOT EXISTS record_delivery_step AFTER UPDATE OF data ON github_runs
BEGIN
    INSERT OR IGNORE INTO task_routes(postId,boardId)
    SELECT postId,boardId FROM delivery_channels WHERE runId=NEW.runId;
END;
