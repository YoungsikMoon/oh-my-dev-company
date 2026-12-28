-- Each goal is bound to one thread. Ended goals and their reviews remain in history.
CREATE TABLE IF NOT EXISTS task_goals (
  id TEXT PRIMARY KEY NOT NULL,
  postId TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  objective TEXT NOT NULL,
  criteria TEXT NOT NULL CHECK(json_valid(criteria) AND json_array_length(criteria) BETWEEN 1 AND 6),
  baseRound INTEGER NOT NULL CHECK(baseRound > 0),
  budget INTEGER NOT NULL CHECK(budget BETWEEN 1 AND 5),
  state TEXT NOT NULL CHECK(state IN ('active','paused','ended')),
  updatedAt TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS current_task_goal ON task_goals(postId) WHERE state!='ended';
CREATE INDEX IF NOT EXISTS goals_by_post ON task_goals(postId);

-- Old goals remain manual. One consent generation per goal, independent of pause/resume.
CREATE TABLE IF NOT EXISTS goal_control (
  goalId TEXT PRIMARY KEY NOT NULL REFERENCES task_goals(id) ON DELETE CASCADE,
  automatic INTEGER NOT NULL DEFAULT 0 CHECK(automatic IN (0,1)),
  autoUsed INTEGER NOT NULL DEFAULT 0 CHECK(autoUsed BETWEEN 0 AND 5)
) STRICT;

CREATE TABLE IF NOT EXISTS goal_steps (
  seq INTEGER PRIMARY KEY,
  goalId TEXT NOT NULL REFERENCES task_goals(id) ON DELETE CASCADE,
  runId TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  step TEXT NOT NULL CHECK(json_valid(step)),
  createdAt TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS goal_step_phase ON goal_steps(runId,json_extract(step,'$.attempt'),json_extract(step,'$.node'));
CREATE INDEX IF NOT EXISTS goal_steps_by_goal ON goal_steps(goalId,seq);

CREATE TABLE IF NOT EXISTS goal_dispatch (
  runId TEXT PRIMARY KEY NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  goalId TEXT NOT NULL REFERENCES task_goals(id) ON DELETE CASCADE,
  startedAt INTEGER NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0 CHECK(calls BETWEEN 0 AND 14),
  used INTEGER NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND 5),
  revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
) STRICT;
