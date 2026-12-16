-- Initial Forge cloud D1 schema. Every table is scoped by site_id so a single
-- D1 database can host documents and jobs for multiple deployed sites.

CREATE TABLE IF NOT EXISTS _forge_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS _forge_schema_migrations (
  site_id TEXT NOT NULL,
  id TEXT NOT NULL,
  hash TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  deployment_id TEXT NOT NULL,
  PRIMARY KEY (site_id, id)
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (site_id, collection, id)
);

CREATE INDEX IF NOT EXISTS idx_documents_site_collection
  ON documents (site_id, collection);

CREATE INDEX IF NOT EXISTS idx_documents_site_collection_created
  ON documents (site_id, collection, created_at, id);

CREATE INDEX IF NOT EXISTS idx_documents_site_updated_at
  ON documents (site_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS _forge_jobs (
  id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  name TEXT NOT NULL,
  schedule TEXT NOT NULL,
  payload TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER NOT NULL,
  last_run_at INTEGER,
  last_status TEXT,
  last_error TEXT,
  run_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (site_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_forge_jobs_site_name
  ON _forge_jobs (site_id, name);

CREATE INDEX IF NOT EXISTS idx_forge_jobs_site_next_run_at
  ON _forge_jobs (site_id, next_run_at);

CREATE INDEX IF NOT EXISTS idx_forge_jobs_due
  ON _forge_jobs (enabled, next_run_at);
