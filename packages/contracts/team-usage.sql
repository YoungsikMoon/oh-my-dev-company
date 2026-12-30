-- Only aggregate counters. Removing a task does not refund today's dispatches
-- or preserve its id, prompt or any per-task evidence in the daily ledger.
CREATE TABLE IF NOT EXISTS project_team_usage(
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL CHECK(calls>=0),
  replies INTEGER NOT NULL DEFAULT 0 CHECK(replies BETWEEN 0 AND calls),
  known INTEGER NOT NULL DEFAULT 0 CHECK(known BETWEEN 0 AND replies),
  tokens INTEGER NOT NULL DEFAULT 0 CHECK(tokens>=0),
  PRIMARY KEY(projectId,day)
);
