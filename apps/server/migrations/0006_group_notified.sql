-- Group records (expenses, payments) already announced by push, so a re-sent push batch
-- (LiveStore rebases and retries) never notifies twice.
CREATE TABLE group_notified (
  group_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, record_id)
);
