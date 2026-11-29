const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("./pool");
const config = require("../config");

const DEFAULT_MIGRATIONS_DIR = path.join(__dirname, "migrations");
const MIGRATION_FILE_RE = /^(\d+)_([a-z0-9_]+)\.(sql|js)$/i;

/**
 * Load ordered schema migration definitions from disk.
 */
function loadMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`迁移目录不存在: ${migrationsDir}`);
  }
  const entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
  const seenVersions = new Set();
  const migrations = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = MIGRATION_FILE_RE.exec(entry.name);
    if (!match) continue;
    const version = Number(match[1]);
    if (!Number.isInteger(version) || version <= 0) {
      throw new Error(`无效迁移版本号: ${entry.name}`);
    }
    if (seenVersions.has(version)) {
      throw new Error(`存在重复的迁移版本号 ${version}: ${entry.name}`);
    }
    seenVersions.add(version);

    const filePath = path.join(migrationsDir, entry.name);
    const rawContent = fs.readFileSync(filePath, "utf8");
    const checksum = crypto.createHash("sha256").update(rawContent).digest("hex");
    migrations.push({
      version,
      name: `${match[1]}_${match[2]}`,
      filename: entry.name,
      type: match[3].toLowerCase(),
      filePath,
      checksum,
      sql: match[3].toLowerCase() === "sql" ? rawContent : null,
    });
  }

  migrations.sort((a, b) => a.version - b.version);
  for (let i = 0; i < migrations.length; i++) {
    const expected = i + 1;
    if (migrations[i].version !== expected) {
      throw new Error(
        `迁移脚本编号不连续：期望版本 ${expected}，实际找到 ${migrations[i].version} (${migrations[i].filename})`
      );
    }
  }
  return migrations;
}

function getLatestSchemaVersion(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const migrations = loadMigrations(migrationsDir);
  return migrations.length > 0 ? migrations[migrations.length - 1].version : 0;
}

async function ensureTrackingTables(client) {
  await client.query(`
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
  `);
}

async function runSingleMigration(client, migration, appVersion) {
  const startedAt = Date.now();
  if (migration.type === "sql") {
    await client.query(migration.sql);
  } else {
    const mod = require(migration.filePath);
    const fn = typeof mod === "function" ? mod : mod.up;
    if (typeof fn !== "function") {
      throw new Error(`JS 迁移脚本 ${migration.filename} 未导出可执行函数`);
    }
    await fn(client);
  }
  const durationMs = Math.max(0, Date.now() - startedAt);
  await client.query(
    `INSERT INTO schema_migrations (version, name, checksum, app_version, duration_ms)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (version) DO UPDATE SET
       name = EXCLUDED.name,
       checksum = EXCLUDED.checksum,
       app_version = EXCLUDED.app_version,
       duration_ms = EXCLUDED.duration_ms,
       applied_at = NOW()`,
    [migration.version, migration.name, migration.checksum, appVersion, durationMs]
  );
  await client.query(
    `INSERT INTO schema_meta (id, schema_version, app_version, updated_at)
     VALUES (1, $1, $2, NOW())
     ON CONFLICT (id) DO UPDATE SET
       schema_version = EXCLUDED.schema_version,
       app_version = EXCLUDED.app_version,
       updated_at = NOW()`,
    [migration.version, appVersion]
  );
}

/**
 * Execute pending schema migrations on a connected pg client.
 * When manageTransaction is true (default), each migration step runs in its own transaction.
 */
async function migrateWithClient(client, options = {}) {
  const migrationsDir = options.migrationsDir || DEFAULT_MIGRATIONS_DIR;
  const appVersion = String(options.appVersion || config.appVersion || "1.0.0");
  const manageTransaction = options.manageTransaction !== false;
  const migrations = loadMigrations(migrationsDir);
  const latestVersion =
    migrations.length > 0 ? migrations[migrations.length - 1].version : 0;

  if (options.targetVersion !== undefined && options.targetVersion !== null) {
    if (
      !Number.isInteger(options.targetVersion) ||
      options.targetVersion < 1 ||
      options.targetVersion > latestVersion
    ) {
      throw new Error(
        `目标数据库版本无效 (v${options.targetVersion})，当前程序仅支持 v1..v${latestVersion}`
      );
    }
  }
  const desiredMaxVersion = options.targetVersion ?? latestVersion;

  await ensureTrackingTables(client);

  const appliedRes = await client.query(
    "SELECT version, name, checksum, app_version, applied_at FROM schema_migrations ORDER BY version ASC"
  );
  const metaRes = await client.query(
    "SELECT schema_version, app_version FROM schema_meta WHERE id = 1"
  );
  const metaRow = metaRes.rows[0] || null;
  const maxApplied =
    appliedRes.rows.length > 0
      ? appliedRes.rows[appliedRes.rows.length - 1].version
      : 0;
  const currentDbVersion = Math.max(metaRow ? metaRow.schema_version : 0, maxApplied);

  if (options.targetVersion == null && currentDbVersion > latestVersion) {
    const err = new Error(
      `数据库结构版本 (v${currentDbVersion}) 高于当前服务程序支持的版本 (v${latestVersion})，为避免数据损坏已停止启动。请升级服务程序或恢复对应版本的数据库备份。`
    );
    err.code = "ERR_DB_VERSION_TOO_NEW";
    throw err;
  }

  const appliedMap = new Map(appliedRes.rows.map((row) => [row.version, row]));
  for (const migration of migrations) {
    if (migration.version <= currentDbVersion && appliedMap.has(migration.version)) {
      const recorded = appliedMap.get(migration.version);
      if (recorded.checksum !== migration.checksum) {
        console.warn(
          `[db] Warning: migration ${migration.filename} checksum changed after being applied.`
        );
      }
    }
  }

  const pending = migrations.filter(
    (m) => m.version > currentDbVersion && m.version <= desiredMaxVersion
  );

  if (pending.length > 0) {
    const legacyCheck =
      currentDbVersion === 0
        ? await client.query("SELECT to_regclass('posts') IS NOT NULL AS has_posts")
        : { rows: [{ has_posts: false }] };
    if (currentDbVersion === 0 && legacyCheck.rows[0]?.has_posts) {
      console.log(
        `[db] Detected pre-versioning legacy database; migrating smoothly from baseline v1 to v${desiredMaxVersion}.`
      );
    } else {
      console.log(
        `[db] Migrating database schema from v${currentDbVersion} to v${desiredMaxVersion} (${pending.length} step(s))...`
      );
    }

    for (const migration of pending) {
      if (manageTransaction) {
        await client.query("BEGIN");
      }
      try {
        await runSingleMigration(client, migration, appVersion);
        if (manageTransaction) {
          await client.query("COMMIT");
        }
        console.log(`[db] Applied migration ${migration.filename}`);
      } catch (err) {
        if (manageTransaction) {
          await client.query("ROLLBACK").catch(() => {});
        }
        throw err;
      }
    }
  } else if (desiredMaxVersion > 0) {
    await client.query(
      `INSERT INTO schema_meta (id, schema_version, app_version, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         app_version = EXCLUDED.app_version,
         updated_at = NOW()
       WHERE schema_meta.app_version IS DISTINCT FROM EXCLUDED.app_version`,
      [currentDbVersion || desiredMaxVersion, appVersion]
    );
  }

  return {
    previousVersion: currentDbVersion,
    currentVersion: pending.length > 0 ? desiredMaxVersion : currentDbVersion,
    latestVersion,
    appliedCount: pending.length,
    appVersion,
  };
}

/**
 * Acquire schema advisory lock and run migrations using the shared pool.
 */
async function migrate(options = {}) {
  if (options.client) {
    return migrateWithClient(options.client, options);
  }
  const client = await db.pool.connect();
  let locked = false;
  try {
    await client.query(
      "SELECT pg_advisory_lock(hashtext('inkframe_schema_migrate:' || current_schema()))"
    );
    locked = true;
    return await migrateWithClient(client, options);
  } finally {
    if (locked) {
      await client
        .query(
          "SELECT pg_advisory_unlock(hashtext('inkframe_schema_migrate:' || current_schema()))"
        )
        .catch(() => {});
    }
    client.release();
  }
}

/**
 * Read current database schema version, app version, and migration history.
 */
async function getSchemaStatus(connection = db, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const latestVersion = getLatestSchemaVersion(migrationsDir);
  const metaRes = await connection
    .query("SELECT schema_version, app_version, updated_at FROM schema_meta WHERE id = 1")
    .catch(() => ({ rows: [] }));
  const historyRes = await connection
    .query(
      "SELECT version, name, checksum, app_version, applied_at, duration_ms FROM schema_migrations ORDER BY version ASC"
    )
    .catch(() => ({ rows: [] }));
  const meta = metaRes.rows[0] || null;
  return {
    schemaVersion: meta?.schema_version || 0,
    latestSchemaVersion: latestVersion,
    appVersion: config.appVersion,
    recordedAppVersion: meta?.app_version || "",
    updatedAt: meta?.updated_at || null,
    migrations: historyRes.rows,
  };
}

module.exports = {
  migrate,
  migrateWithClient,
  loadMigrations,
  getLatestSchemaVersion,
  getSchemaStatus,
};
