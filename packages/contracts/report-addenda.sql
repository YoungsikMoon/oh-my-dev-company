-- Version 1 is the original, immutable report comment. Later versions append
-- only the accepted change, keeping the exact source and director answer.
CREATE TABLE IF NOT EXISTS report_addenda (
    id TEXT PRIMARY KEY,
    postId TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    runId TEXT NOT NULL,
    reportId TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version >= 2),
    answerId TEXT NOT NULL UNIQUE,
    commentId TEXT NOT NULL,
    body TEXT NOT NULL CHECK (length(trim(body)) > 0),
    createdAt TEXT NOT NULL,
    UNIQUE (reportId,version),
    FOREIGN KEY (postId,runId) REFERENCES runs(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,reportId) REFERENCES comments(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,answerId) REFERENCES comments(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,commentId) REFERENCES comments(postId,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS report_addenda_post ON report_addenda(postId,version);
