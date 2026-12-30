-- These private, local drafts never generate workspace events. An empty
-- tombstone preserves the revision across clears and lost responses.
CREATE TABLE IF NOT EXISTS owner_drafts(
 projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 slot TEXT NOT NULL,
 domainId TEXT REFERENCES domains(id) ON DELETE CASCADE,
 boardId TEXT REFERENCES boards(id) ON DELETE CASCADE,
 postId TEXT REFERENCES posts(id) ON DELETE CASCADE,
 parentId TEXT,
 text TEXT NOT NULL CHECK(length(text)<=3000),
 revision INTEGER NOT NULL CHECK(revision>0),
 updatedAt TEXT NOT NULL,
 lastKey TEXT,
 requestKey TEXT,
 PRIMARY KEY(projectId,slot),
 FOREIGN KEY(postId,parentId) REFERENCES comments(postId,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS draft_replies ON owner_drafts(postId,parentId);
CREATE UNIQUE INDEX IF NOT EXISTS draft_pending ON owner_drafts(requestKey) WHERE requestKey IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS draft_written ON owner_drafts(lastKey) WHERE lastKey IS NOT NULL;

-- A successful submission and draft consumption are a single transaction.
-- A subsequent edit clears the reservation, so late receipts cannot erase it.
CREATE TRIGGER IF NOT EXISTS draft_command AFTER INSERT ON commands
BEGIN
 UPDATE owner_drafts SET text='',revision=revision+1,lastKey=NULL,requestKey=NULL,
  updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE requestKey=NEW.key AND projectId=(SELECT projectId FROM posts WHERE id=NEW.postId)
 AND ((postId IS NULL AND NEW.commentId IS NULL AND EXISTS(
    SELECT 1 FROM runs r JOIN posts p ON p.id=r.postId JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId
    WHERE r.id=NEW.runId AND r.postId=NEW.postId AND r.round=1 AND r.closedAt IS NULL
    AND (owner_drafts.boardId IS NULL OR owner_drafts.boardId=b.id)
    AND (owner_drafts.domainId IS NULL OR owner_drafts.domainId=b.domainId)))
  OR (postId=NEW.postId AND EXISTS(SELECT 1 FROM comments c WHERE c.id=NEW.commentId AND c.postId=NEW.postId AND c.parentId IS owner_drafts.parentId)));
END;
CREATE TRIGGER IF NOT EXISTS draft_chat AFTER INSERT ON director_messages
BEGIN
 UPDATE owner_drafts SET text='',revision=revision+1,lastKey=NULL,requestKey=NULL,
  updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE requestKey=NEW.requestKey AND postId=NEW.postId AND NEW.sharedCommentId IS NULL
 AND EXISTS(SELECT 1 FROM comments c WHERE c.id=NEW.commentId AND c.postId=NEW.postId AND c.parentId IS owner_drafts.parentId);
END;
CREATE TRIGGER IF NOT EXISTS draft_folder AFTER UPDATE OF folder ON projects
WHEN NEW.folder IS NOT OLD.folder
BEGIN
 UPDATE owner_drafts SET text='',revision=revision+1,lastKey=NULL,requestKey=NULL WHERE projectId=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS draft_moved AFTER UPDATE OF domainId ON boards
WHEN NEW.domainId IS NOT OLD.domainId
BEGIN
 UPDATE owner_drafts SET text='',revision=revision+1,lastKey=NULL,requestKey=NULL
 WHERE boardId=NEW.id OR postId IN (SELECT id FROM posts WHERE boardId=NEW.id);
END;
