-- Keep every board, post, immutable run snapshot and event in place. Only
-- unassigned channels get a new private parent, even if "기본" already exists.
CREATE TEMP TABLE legacy_parents AS
    SELECT projectId, lower(hex(randomblob(16))) AS id
    FROM boards WHERE domainId IS NULL GROUP BY projectId;
INSERT INTO domains(id,projectId,name,position,settings)
    SELECT p.id, p.projectId,
        CASE WHEN EXISTS(SELECT 1 FROM domains d WHERE d.projectId=p.projectId AND d.name='기본')
             THEN '기본 · ' || substr(p.id,1,12) ELSE '기본' END,
        (SELECT coalesce(max(d.position),-1)+1 FROM domains d WHERE d.projectId=p.projectId),
        '{"description":"","icon":"folder","color":"#4f46e5","instructions":"","paths":[],"tables":[],"relatedIds":[],"roles":[],"skills":[],"share":false}'
    FROM legacy_parents p;
UPDATE boards SET domainId=(SELECT id FROM legacy_parents p WHERE p.projectId=boards.projectId)
    WHERE domainId IS NULL;
DROP TABLE legacy_parents;

-- Preserve rowids and child references without rebuilding the boards table.
-- The v3 composite foreign key enforces same-project ownership.
CREATE TRIGGER require_board_domain BEFORE INSERT ON boards WHEN NEW.domainId IS NULL
BEGIN SELECT RAISE(ABORT,'missing board domain'); END;
CREATE TRIGGER retain_board_domain BEFORE UPDATE OF domainId ON boards WHEN NEW.domainId IS NULL
BEGIN SELECT RAISE(ABORT,'missing board domain'); END;

CREATE TABLE IF NOT EXISTS github_settings(projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, version INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
CREATE TABLE IF NOT EXISTS github_runs(runId TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, state TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS github_one_active ON github_runs(projectId) WHERE state IN ('applying','pushing','checking','unknown');
CREATE TRIGGER guard_delivery_round BEFORE INSERT ON runs
WHEN EXISTS (SELECT 1 FROM github_runs g JOIN runs r ON r.id=g.runId
             WHERE r.postId=NEW.postId AND g.state IN ('applying','pushing','checking','unknown'))
BEGIN SELECT RAISE(ABORT,'github delivery in progress'); END;
CREATE TRIGGER guard_delivery_deletion BEFORE DELETE ON runs
WHEN EXISTS (SELECT 1 FROM github_runs WHERE runId=OLD.id AND state IN ('applying','pushing','checking','unknown'))
BEGIN SELECT RAISE(ABORT,'github delivery in progress'); END;
PRAGMA user_version=4;
