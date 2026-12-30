// A post ID is globally unique. Every reference below it includes the post ID,
// so the project is unambiguous even for replies, older rounds and SSE events.
export const schema = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS ai_global (
    id INTEGER PRIMARY KEY CHECK(id=1),
    data TEXT NOT NULL CHECK(json_valid(data))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS ai_tool_contents (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS ai_profiles (
    projectId TEXT PRIMARY KEY REFERENCES projects(id),
    data TEXT NOT NULL CHECK(json_valid(data))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS posts (
    number INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    projectId TEXT NOT NULL REFERENCES projects(id),
    title TEXT NOT NULL,
    instruction TEXT NOT NULL,
    mode TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS board_order ON posts(projectId, updatedAt DESC, id DESC);
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    postId TEXT NOT NULL REFERENCES posts(id),
    round INTEGER NOT NULL CHECK (round > 0),
    instruction TEXT NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    plan TEXT,
    createdAt TEXT NOT NULL,
    closedAt TEXT,
    UNIQUE (postId, round),
    UNIQUE (postId, id)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_run ON runs(postId) WHERE closedAt IS NULL;
  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    postId TEXT NOT NULL REFERENCES posts(id),
    runId TEXT NOT NULL,
    parentId TEXT,
    kind TEXT NOT NULL CHECK(kind IN ('note','reply','instruction','report')),
    body TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    readAt TEXT,
    UNIQUE (postId, id),
    FOREIGN KEY (postId, parentId) REFERENCES comments(postId, id),
    FOREIGN KEY (postId, runId) REFERENCES runs(postId, id),
    CHECK ((kind IN ('reply','instruction')) = (parentId IS NOT NULL)),
    CHECK (kind = 'report' OR readAt IS NULL)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS one_report ON comments(runId) WHERE kind = 'report';
  CREATE INDEX IF NOT EXISTS comment_order ON comments(postId);
  CREATE INDEX IF NOT EXISTS unread_reports ON comments(postId) WHERE kind='report' AND readAt IS NULL;
  CREATE TABLE IF NOT EXISTS chat_images (
    id TEXT PRIMARY KEY,
    postId TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    commentId TEXT UNIQUE,
    imageCount INTEGER NOT NULL CHECK(imageCount BETWEEN 1 AND 6),
    images TEXT NOT NULL,
    expiresAt INTEGER,
    FOREIGN KEY (postId, commentId) REFERENCES comments(postId, id) ON DELETE CASCADE,
    CHECK ((commentId IS NULL) = (expiresAt IS NOT NULL))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS chat_images_pending ON chat_images(expiresAt) WHERE expiresAt IS NOT NULL;
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    postId TEXT NOT NULL REFERENCES posts(id),
    runId TEXT,
    seq INTEGER,
    kind TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    payload TEXT,
    evidence TEXT,
    UNIQUE (runId, seq),
    FOREIGN KEY (postId, runId) REFERENCES runs(postId, id),
    CHECK ((runId IS NULL) = (seq IS NULL)),
    CHECK ((runId IS NULL) = (payload IS NULL))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS commands (
    key TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    postId TEXT NOT NULL REFERENCES posts(id),
    runId TEXT,
    commentId TEXT,
    FOREIGN KEY (postId, runId) REFERENCES runs(postId, id),
    FOREIGN KEY (postId, commentId) REFERENCES comments(postId, id)
  ) STRICT;
`;
