CREATE TABLE IF NOT EXISTS backup_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_protocol TEXT NOT NULL DEFAULT 'none' CHECK (active_protocol IN ('none', 's3', 'webdav')),
  s3_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  s3_secret_enc TEXT NOT NULL DEFAULT '',
  webdav_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  webdav_password_enc TEXT NOT NULL DEFAULT '',
  schedule_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  schedule_interval_hours INTEGER NOT NULL DEFAULT 24 CHECK (schedule_interval_hours >= 1 AND schedule_interval_hours <= 8760),
  retention_count INTEGER NOT NULL DEFAULT 7 CHECK (retention_count >= 0 AND retention_count <= 365),
  last_scheduled_at TIMESTAMPTZ,
  last_scheduled_status TEXT NOT NULL DEFAULT '',
  last_scheduled_error TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backup_runs (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('download', 'upload', 'scheduled', 'restore')),
  protocol TEXT NOT NULL DEFAULT 'local',
  filename TEXT NOT NULL DEFAULT '',
  remote_key TEXT NOT NULL DEFAULT '',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  schema_version INTEGER NOT NULL DEFAULT 0,
  app_version TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_backup_runs_created ON backup_runs (created_at DESC);
