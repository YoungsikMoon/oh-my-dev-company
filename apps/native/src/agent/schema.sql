-- Additive extension to schema 4. The desktop and Node workers can open older databases.
CREATE TABLE IF NOT EXISTS agent_settings (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 revision INTEGER NOT NULL DEFAULT 0,
 keyHash TEXT NOT NULL DEFAULT '',
 skillManifest TEXT NOT NULL DEFAULT '',
 mcpBlock TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT OR IGNORE INTO agent_settings(singleton) VALUES (1);
CREATE TABLE IF NOT EXISTS agent_grants (
 projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 access TEXT NOT NULL CHECK(access IN ('read','chat','work')),
 diff INTEGER NOT NULL CHECK(diff IN (0,1))
) STRICT;
CREATE TABLE IF NOT EXISTS agent_log (
 seq INTEGER PRIMARY KEY, at TEXT NOT NULL, client TEXT NOT NULL, op TEXT NOT NULL,
 status TEXT NOT NULL, bytes INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS agent_requests (
 id TEXT PRIMARY KEY, op TEXT NOT NULL, fingerprint TEXT NOT NULL,
 projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 postId TEXT REFERENCES posts(id) ON DELETE CASCADE,
 createdAt TEXT NOT NULL, result TEXT, status INTEGER
) STRICT;
