-- Server-authoritative data (replaces LiveStore sync). A scope is one group (g:<id>) or one user's
-- private data (u:<id>). Every row is JSON, tagged with the scope version that last wrote it, so
-- clients fetch only what changed since the version they have.
CREATE TABLE scope_rows (
  scope TEXT NOT NULL,
  tbl TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT,               -- JSON row, NULL when deleted
  version INTEGER NOT NULL,
  PRIMARY KEY (scope, tbl, id)
);
CREATE INDEX scope_rows_version ON scope_rows(scope, version);

-- One row per committed version. Inserting version N+1 is the write lock: a concurrent writer
-- that read the same version hits the primary key and retries on fresh state.
CREATE TABLE scope_versions (
  scope TEXT NOT NULL,
  version INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (scope, version)
);

-- Command ids already applied (clients retry; a command is applied at most once).
CREATE TABLE applied_commands (
  scope TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (scope, id)
);
