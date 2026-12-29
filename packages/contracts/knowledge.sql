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
