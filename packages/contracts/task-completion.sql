-- A successful run proves that a report exists, not that it was accepted.
-- Keep an empty row after reopening so older requests cannot reapply a decision.
CREATE TABLE IF NOT EXISTS task_completion (
    runId TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    completedAt TEXT,
    revision INTEGER NOT NULL CHECK(revision > 0)
) STRICT;

-- Delivery can change the final outcome of an already reported run. Invalidate
-- the previous decision (including a pending click from a different window).
CREATE TRIGGER IF NOT EXISTS reset_completion_on_delivery AFTER INSERT ON github_runs
BEGIN
    INSERT INTO task_completion(runId,completedAt,revision) VALUES(NEW.runId,NULL,1)
    ON CONFLICT(runId) DO UPDATE SET completedAt=NULL,revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS reset_completion_on_redelivery AFTER UPDATE OF state ON github_runs
WHEN NEW.state<>OLD.state AND (OLD.state='succeeded' OR NEW.state='applying')
BEGIN
    INSERT INTO task_completion(runId,completedAt,revision) VALUES(NEW.runId,NULL,1)
    ON CONFLICT(runId) DO UPDATE SET completedAt=NULL,revision=revision+1;
END;
