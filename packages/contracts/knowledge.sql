-- Local derived metadata is disposable. No file bodies or credentials.
CREATE TABLE IF NOT EXISTS project_knowledge(
  projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot))
) STRICT;
CREATE TABLE IF NOT EXISTS project_memory(
  id TEXT PRIMARY KEY,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  domainId TEXT REFERENCES domains(id) ON DELETE CASCADE,
  postId TEXT REFERENCES posts(id) ON DELETE CASCADE,
  sourcePostId TEXT REFERENCES posts(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 420),
  source TEXT NOT NULL CHECK(source IN ('owner','verified','inferred')),
  shareAI INTEGER NOT NULL CHECK(shareAI IN (0,1)),
  shareAgent INTEGER NOT NULL CHECK(shareAgent IN (0,1)),
  evidence TEXT,
  updatedAt TEXT NOT NULL,
  CHECK(shareAgent=0 OR (domainId IS NULL AND postId IS NULL AND sourcePostId IS NULL AND source='owner')),
  CHECK(shareAI=0 OR source!='inferred')
) STRICT;
CREATE INDEX IF NOT EXISTS project_memory_scope ON project_memory(projectId,updatedAt DESC);
CREATE TABLE IF NOT EXISTS knowledge_requests(
  requestId TEXT PRIMARY KEY,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS knowledge_root_reset AFTER UPDATE OF folder ON projects
WHEN OLD.folder IS NOT NEW.folder
BEGIN
  UPDATE project_knowledge SET snapshot=NULL,revision=revision+1 WHERE projectId=NEW.id;
  UPDATE project_memory SET shareAI=0,shareAgent=0,evidence=NULL WHERE projectId=NEW.id;
END;

-- A proposal belongs to one finished QA attempt and never enters the event
-- stream. Dismissing or accepting it discards the text immediately.
CREATE TABLE IF NOT EXISTS memory_proposals(
 runId TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
 domainId TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
 seq INTEGER NOT NULL,
 text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 420),
 files TEXT NOT NULL CHECK(json_valid(files))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_changes(
 seq INTEGER PRIMARY KEY,
 projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 memoryId TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('added','changed','renewed','hidden','merged','deleted','dismissed')),
 at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS memory_change_scope ON memory_changes(projectId,seq DESC);
CREATE INDEX IF NOT EXISTS memory_birth ON memory_changes(projectId,memoryId,seq);

CREATE TRIGGER IF NOT EXISTS memory_proposal_root_reset AFTER UPDATE OF folder ON projects
WHEN OLD.folder IS NOT NEW.folder
BEGIN
 DELETE FROM memory_proposals WHERE runId IN (SELECT r.id FROM runs r JOIN posts p ON p.id=r.postId WHERE p.projectId=NEW.id);
END;

-- The digest binds the owner's approval to the reviewed contents. Keep
-- neither a second copy of the proposal nor an unredacted source excerpt.
CREATE TABLE IF NOT EXISTS memory_receipts(
 memoryId TEXT PRIMARY KEY REFERENCES project_memory(id) ON DELETE CASCADE,
 runId TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 proof TEXT NOT NULL,
 approvedCommit TEXT NOT NULL
) STRICT;

CREATE TRIGGER IF NOT EXISTS discard_previous_proposal AFTER INSERT ON runs
BEGIN
 DELETE FROM memory_proposals WHERE runId IN (SELECT id FROM runs WHERE postId=NEW.postId AND id<>NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS discard_failed_proposal AFTER UPDATE OF status ON runs
WHEN NEW.status IN ('failed','cancelled')
BEGIN
 DELETE FROM memory_proposals WHERE runId=NEW.id;
END;
