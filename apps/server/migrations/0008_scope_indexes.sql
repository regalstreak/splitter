-- Scale: nothing reads a whole scope. Rows get a sort time (`at`) so lists and month ranges are
-- index range scans, sync pages through (version, tbl, id), and a category rule finds a merchant's
-- transactions through an index instead of a scan.
ALTER TABLE scope_rows ADD COLUMN at INTEGER NOT NULL DEFAULT 0;
UPDATE scope_rows SET at = COALESCE(CASE tbl
  WHEN 'transactions' THEN json_extract(data, '$.occurredAt')
  WHEN 'expenses' THEN json_extract(data, '$.spentAt')
  WHEN 'settlements' THEN json_extract(data, '$.settledAt')
  WHEN 'activity' THEN json_extract(data, '$.at')
END, 0) WHERE data IS NOT NULL;
DROP INDEX IF EXISTS scope_rows_version;
CREATE INDEX scope_rows_sync ON scope_rows(scope, version, tbl, id);
CREATE INDEX scope_rows_at ON scope_rows(scope, tbl, at);
CREATE INDEX scope_rows_merchant ON scope_rows(scope, tbl, json_extract(data, '$.merchantKey'));
