-- The caller holds BEGIN IMMEDIATE and verifies foreign_key_check before COMMIT.
-- Defer (never disable) the posts.boardId FK while replacing the project-wide
-- name constraint. Reinsert into the original table name so SQLite resolves
-- every deferred reference. Preserve row IDs, order and all existing settings.
PRAGMA defer_foreign_keys=ON;
-- Preserve the pre-v3 authorization revision for existing queued work. UI
-- ordering changes participate in optimistic locking but do not alter grants.
ALTER TABLE projects ADD COLUMN orderChanges INTEGER NOT NULL DEFAULT 0 CHECK(orderChanges>=0 AND orderChanges<version);
CREATE TABLE domains (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
    name TEXT NOT NULL COLLATE NOCASE, position INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
    settings TEXT NOT NULL CHECK(json_valid(settings)),
    UNIQUE(projectId,id), UNIQUE(projectId,name), UNIQUE(projectId,position)
) STRICT;
CREATE TABLE domain_memories (
    id TEXT PRIMARY KEY, domainId TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
    text TEXT NOT NULL, updatedAt TEXT NOT NULL, postId TEXT, runId TEXT,
    needsReview INTEGER NOT NULL DEFAULT 0 CHECK(needsReview IN(0,1)),
    CHECK ((postId IS NULL)=(runId IS NULL)),
    FOREIGN KEY(postId,runId) REFERENCES runs(postId,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX domain_memory_order ON domain_memories(domainId,updatedAt DESC,id);
CREATE UNIQUE INDEX domain_memory_report ON domain_memories(domainId,runId);

CREATE TEMP TABLE saved_boards AS SELECT rowid AS oldRowId,* FROM boards;
DROP TABLE boards;
CREATE TABLE boards (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
    name TEXT NOT NULL COLLATE NOCASE, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL,
    position INTEGER NOT NULL, workflow TEXT NOT NULL, collaboration TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
    domainId TEXT,
    UNIQUE(projectId,position), UNIQUE(projectId,id),
    FOREIGN KEY(projectId,domainId) REFERENCES domains(projectId,id)
) STRICT;
INSERT INTO boards(rowid,id,projectId,name,description,icon,position,workflow,collaboration,active,archived)
    SELECT oldRowId,id,projectId,name,description,icon,position,workflow,collaboration,active,archived
    FROM saved_boards;
DROP TABLE saved_boards;
CREATE UNIQUE INDEX root_board_name ON boards(projectId,name) WHERE domainId IS NULL;
CREATE UNIQUE INDEX domain_board_name ON boards(projectId,domainId,name) WHERE domainId IS NOT NULL;
-- A new approval can supersede facts in older reports in the same domain.
-- Keep manually maintained rules and other domains independent of this event.
CREATE TRIGGER review_domain_reports AFTER INSERT ON events WHEN NEW.kind='delivery.applied'
BEGIN
    UPDATE domain_memories SET needsReview=1
    WHERE runId IS NOT NULL AND domainId=(
        SELECT b.domainId FROM posts p JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId
        WHERE p.id=NEW.postId
    );
END;
CREATE TRIGGER fixed_board BEFORE UPDATE OF projectId,id ON boards BEGIN SELECT RAISE(ABORT,'fixed owner'); END;
PRAGMA user_version=3;
