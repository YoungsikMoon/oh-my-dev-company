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
