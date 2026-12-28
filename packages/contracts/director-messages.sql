-- One durable owner message per exchange. Reattempts must replace the request
-- identity before starting a new call so an older worker cannot finish it.
CREATE TABLE IF NOT EXISTS director_messages (
    commentId TEXT PRIMARY KEY,
    postId TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    runId TEXT NOT NULL,
    requestKey TEXT NOT NULL UNIQUE,
    requestHash TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('reading','writing','completed','failed','cancelled')),
    preview TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    answerId TEXT UNIQUE,
    kind TEXT,
    mode TEXT,
    workflow TEXT,
    sharedCommentId TEXT,
    updatedAt TEXT NOT NULL,
    FOREIGN KEY (postId,commentId) REFERENCES comments(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,answerId) REFERENCES comments(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,sharedCommentId) REFERENCES comments(postId,id) ON DELETE CASCADE,
    FOREIGN KEY (postId,runId) REFERENCES runs(postId,id) ON DELETE CASCADE,
    CHECK ((state='completed')=(answerId IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_active_director_message
    ON director_messages(postId) WHERE state IN ('reading','writing');
CREATE INDEX IF NOT EXISTS director_message_history ON director_messages(postId,updatedAt);
