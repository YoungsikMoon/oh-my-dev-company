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

CREATE VIEW IF NOT EXISTS active_work AS
    SELECT p.projectId,c.boardId,p.id postId
    FROM posts p JOIN runs r ON p.id=r.postId JOIN task_channels c ON c.postId=p.id
    LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
    WHERE r.closedAt IS NULL OR g.state IN ('applying','pushing','checking','unknown','waiting');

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
