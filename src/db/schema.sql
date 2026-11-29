CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS site_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_template TEXT NOT NULL DEFAULT 'editorial',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  featured_title JSONB NOT NULL DEFAULT '[]'::jsonb,
  deck TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  content_md TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  place TEXT NOT NULL DEFAULT '',
  place_char TEXT NOT NULL DEFAULT '',
  coords TEXT NOT NULL DEFAULT '',
  cover_image TEXT NOT NULL DEFAULT '',
  cover_alt TEXT NOT NULL DEFAULT '',
  hero_caption TEXT NOT NULL DEFAULT '',
  notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  keywords TEXT NOT NULL DEFAULT '',
  read_time TEXT NOT NULL DEFAULT '3 分钟',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft')),
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE posts ADD COLUMN IF NOT EXISTS first_published_at TIMESTAMPTZ;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS draft_publish_date TIMESTAMPTZ;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS trashed_at TIMESTAMPTZ;
UPDATE posts SET first_published_at = published_at
WHERE status = 'published' AND first_published_at IS NULL;

CREATE TABLE IF NOT EXISTS post_slug_aliases (
  slug TEXT PRIMARY KEY,
  post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  is_public BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_post_slug_aliases_post_id ON post_slug_aliases (post_id);

CREATE INDEX IF NOT EXISTS idx_posts_status_published ON posts (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts (category_id);

CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  url TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'common',
  post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE media ADD COLUMN IF NOT EXISTS folder TEXT NOT NULL DEFAULT 'common';
ALTER TABLE media ADD COLUMN IF NOT EXISTS post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_media_folder ON media (folder);
CREATE INDEX IF NOT EXISTS idx_media_post_id ON media (post_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '["posts:read","categories:read","media:read","profile:read","site:read"]'::jsonb,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  app_version TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  duration_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS schema_meta (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  schema_version INTEGER NOT NULL,
  app_version TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
