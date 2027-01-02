-- Apply migrations/0004_recorded_at.sql and this migration before deploying the new Worker.
CREATE TABLE feedback_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
