const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
const yazl = require("yazl");
const yauzl = require("yauzl");
const db = require("../db/pool");
const config = require("../config");
const {
  migrateWithClient,
  getLatestSchemaVersion,
  getSchemaStatus,
} = require("../db/migrate");
const { TEMP_FOLDER, moveFileSyncCrossDevice } = require("../utils/media");

const BACKUP_FORMAT_VERSION = 1;
const BACKUP_PRODUCT = "inkframe";
const EXPORT_TABLES = [
  "users",
  "site_settings",
  "categories",
  "posts",
  "post_slug_aliases",
  "media",
  "api_tokens",
];
const SERIAL_TABLES = ["users", "categories", "posts", "media", "api_tokens"];
const MAX_ARCHIVE_ENTRIES = 50000;

let activeOperationLock = null;
let restoringFlag = false;

function isRestoring() {
  return restoringFlag;
}

function isBackupBusy() {
  return Boolean(activeOperationLock);
}

/**
 * Serialize backup and restore operations in-process so concurrent jobs do not collide.
 */
async function withBackupLock(label, fn) {
  if (activeOperationLock) {
    const err = new Error(`当前已有备份/恢复任务正在执行（${activeOperationLock}），请稍后再试`);
    err.status = 409;
    throw err;
  }
  activeOperationLock = label;
  try {
    return await fn();
  } finally {
    activeOperationLock = null;
  }
}

function formatBackupTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

function buildBackupFilename(schemaVersion, date = new Date()) {
  return `inkframe-backup-v${schemaVersion}-${formatBackupTimestamp(date)}.zip`;
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function collectUploadFiles(rootDir, relPosix = "", out = []) {
  if (!fs.existsSync(rootDir)) return out;
  const entries = await fsp.readdir(path.join(rootDir, relPosix), { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (!relPosix && entry.name === TEMP_FOLDER) continue;
    const nextRel = relPosix ? `${relPosix}/${entry.name}` : entry.name;
    const absPath = path.join(rootDir, nextRel);
    const stat = await fsp.lstat(absPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`上传目录包含不支持的符号链接: ${nextRel}`);
    }
    if (stat.isDirectory()) {
      await collectUploadFiles(rootDir, nextRel, out);
    } else if (stat.isFile()) {
      out.push({
        relPosix: nextRel,
        absPath,
        bytes: stat.size,
        sha256: await sha256File(absPath),
      });
    }
  }
  return out;
}

function writeZipArchive(outputPath, entries) {
  return new Promise((resolve, reject) => {
    const zipfile = new yazl.ZipFile();
    const out = fs.createWriteStream(outputPath, { mode: 0o600 });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      reject(err);
    };

    zipfile.outputStream.on("error", fail);
    out.on("error", fail);
    out.on("close", () => {
      if (settled) return;
      settled = true;
      resolve();
    });

    zipfile.outputStream.pipe(out);
    for (const item of entries) {
      if (item.buffer) {
        zipfile.addBuffer(item.buffer, item.zipPath);
      } else {
        zipfile.addFile(item.filePath, item.zipPath);
      }
    }
    zipfile.end();
  });
}

/**
 * Create a full backup .zip archive (database JSON snapshot + uploads files) in backupTempDir.
 */
async function createBackupArchive() {
  return withBackupLock("create_backup", async () => {
    await fsp.mkdir(config.backupTempDir, { recursive: true, mode: 0o700 });
    const runId = crypto.randomBytes(8).toString("hex");
    const dbJsonPath = path.join(config.backupTempDir, `db-${runId}.json`);
    const createdAt = new Date();

    const client = await db.pool.connect();
    let schemaVersion = 0;
    let appVersion = config.appVersion;
    const tables = {};
    const rowCounts = {};
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const status = await getSchemaStatus(client);
      schemaVersion = status.schemaVersion || getLatestSchemaVersion();
      appVersion = status.appVersion || config.appVersion;

      for (const tableName of EXPORT_TABLES) {
        const existsRes = await client.query("SELECT to_regclass($1) IS NOT NULL AS exists", [
          tableName,
        ]);
        if (!existsRes.rows[0]?.exists) continue;
        const orderBy =
          tableName === "post_slug_aliases"
            ? "ORDER BY slug ASC"
            : "ORDER BY id ASC";
        const { rows } = await client.query(`SELECT * FROM ${tableName} ${orderBy}`);
        tables[tableName] = rows;
        rowCounts[tableName] = rows.length;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const filename = buildBackupFilename(schemaVersion, createdAt);
    const archivePath = path.join(config.backupTempDir, `${runId}-${filename}`);

    try {
      const dbPayload = JSON.stringify(
        {
          formatVersion: BACKUP_FORMAT_VERSION,
          schemaVersion,
          appVersion,
          exportedAt: createdAt.toISOString(),
          tables,
        },
        null,
        2
      );
      await fsp.writeFile(dbJsonPath, dbPayload, { encoding: "utf8", mode: 0o600 });
      const dbStat = await fsp.stat(dbJsonPath);
      const dbSha = await sha256File(dbJsonPath);

      const uploadFiles = await collectUploadFiles(config.uploadDir);
      const totalUploadBytes = uploadFiles.reduce((sum, item) => sum + item.bytes, 0);

      const manifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        product: BACKUP_PRODUCT,
        appVersion,
        schemaVersion,
        createdAt: createdAt.toISOString(),
        database: {
          file: "database.json",
          sha256: dbSha,
          bytes: dbStat.size,
          rowCounts,
        },
        uploads: {
          fileCount: uploadFiles.length,
          totalBytes: totalUploadBytes,
          files: uploadFiles.map((item) => ({
            path: `uploads/${item.relPosix}`,
            bytes: item.bytes,
            sha256: item.sha256,
          })),
        },
      };

      const zipEntries = [
        {
          zipPath: "manifest.json",
          buffer: Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
        },
        {
          zipPath: "database.json",
          filePath: dbJsonPath,
        },
        ...uploadFiles.map((item) => ({
          zipPath: `uploads/${item.relPosix}`,
          filePath: item.absPath,
        })),
      ];

      await writeZipArchive(archivePath, zipEntries);
      const archiveStat = await fsp.stat(archivePath);

      return {
        archivePath,
        filename,
        sizeBytes: archiveStat.size,
        schemaVersion,
        appVersion,
        manifest,
      };
    } catch (err) {
      await fsp.rm(archivePath, { force: true }).catch(() => {});
      throw err;
    } finally {
      await fsp.rm(dbJsonPath, { force: true }).catch(() => {});
    }
  });
}

function validateSafeZipEntryName(rawName) {
  if (!rawName || typeof rawName !== "string") {
    throw new Error("备份压缩包包含空路径条目");
  }
  if (rawName.includes("\0") || rawName.includes("\\") || rawName.startsWith("/")) {
    throw new Error(`备份压缩包包含非法路径: ${rawName}`);
  }
  const normalized = path.posix.normalize(rawName);
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    throw new Error(`备份压缩包包含不安全的路径穿越条目: ${rawName}`);
  }
  return normalized;
}

function extractZipSafe(zipPath, targetDir, maxTotalBytes) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        return reject(new Error(`无法解析备份 ZIP 文件: ${openErr?.message || "格式无效"}`));
      }

      let entryCount = 0;
      let totalBytes = 0;
      const extractedFiles = [];
      let finished = false;

      const fail = (err) => {
        if (finished) return;
        finished = true;
        try {
          zipfile.close();
        } catch {
          /* ignore */
        }
        reject(err);
      };

      zipfile.on("error", fail);
      zipfile.on("end", () => {
        if (finished) return;
        finished = true;
        resolve(extractedFiles);
      });

      zipfile.on("entry", async (entry) => {
        try {
          entryCount += 1;
          if (entryCount > MAX_ARCHIVE_ENTRIES) {
            return fail(new Error("备份压缩包文件数量超出安全上限"));
          }

          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            return fail(new Error(`备份压缩包不允许包含符号链接: ${entry.fileName}`));
          }

          const relPosix = validateSafeZipEntryName(entry.fileName);
          if (entry.fileName.endsWith("/")) {
            if (relPosix !== "uploads" && !relPosix.startsWith("uploads/")) {
              return fail(new Error(`备份压缩包包含未授权目录: ${relPosix}`));
            }
            const dirPath = path.resolve(targetDir, relPosix);
            if (!dirPath.startsWith(path.resolve(targetDir) + path.sep)) {
              return fail(new Error(`非法目录路径: ${relPosix}`));
            }
            await fsp.mkdir(dirPath, { recursive: true });
            zipfile.readEntry();
            return;
          }

          const allowed =
            relPosix === "manifest.json" ||
            relPosix === "database.json" ||
            relPosix.startsWith("uploads/");
          if (!allowed) {
            return fail(new Error(`备份压缩包包含未授权文件: ${relPosix}`));
          }

          totalBytes += Number(entry.uncompressedSize || 0);
          if (totalBytes > maxTotalBytes) {
            return fail(new Error("备份解压体积超出安全限制"));
          }

          const destPath = path.resolve(targetDir, relPosix);
          if (!destPath.startsWith(path.resolve(targetDir) + path.sep)) {
            return fail(new Error(`非法文件路径: ${relPosix}`));
          }

          await fsp.mkdir(path.dirname(destPath), { recursive: true });
          zipfile.openReadStream(entry, async (streamErr, readStream) => {
            if (streamErr || !readStream) {
              return fail(streamErr || new Error(`读取备份条目失败: ${relPosix}`));
            }
            let written = 0;
            readStream.on("data", (chunk) => {
              written += chunk.length;
              if (written > maxTotalBytes) {
                readStream.destroy(new Error("备份条目实际解压大小超出安全限制"));
              }
            });
            try {
              await pipeline(readStream, fs.createWriteStream(destPath, { mode: 0o600 }));
              extractedFiles.push(relPosix);
              zipfile.readEntry();
            } catch (pipeErr) {
              fail(pipeErr);
            }
          });
        } catch (err) {
          fail(err);
        }
      });

      zipfile.readEntry();
    });
  });
}

async function importTableRows(client, tableName, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;

  const colRes = await client.query(
    `SELECT column_name, data_type
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1
     ORDER BY ordinal_position ASC`,
    [tableName]
  );
  if (colRes.rows.length === 0) return;

  const colTypes = new Map(colRes.rows.map((r) => [r.column_name, r.data_type]));
  const availableCols = colRes.rows.map((r) => r.column_name);

  // Use the union of keys from rows filtered to columns that exist in this schema version
  const rowKeys = new Set();
  for (const row of rows) {
    if (row && typeof row === "object") {
      for (const k of Object.keys(row)) {
        if (colTypes.has(k)) rowKeys.add(k);
      }
    }
  }
  const cols = availableCols.filter((c) => rowKeys.has(c));
  if (cols.length === 0) return;

  const quotedCols = cols.map((c) => `"${c}"`).join(", ");
  const chunkSize = Math.max(1, Math.floor(1000 / cols.length));

  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const slice = rows.slice(offset, offset + chunkSize);
    const params = [];
    const valuesSql = slice.map((row) => {
      const placeholders = cols.map((col) => {
        let val = row[col];
        const dataType = colTypes.get(col);
        if (val !== null && val !== undefined && (dataType === "json" || dataType === "jsonb")) {
          val = typeof val === "string" ? val : JSON.stringify(val);
        }
        params.push(val === undefined ? null : val);
        return `$${params.length}`;
      });
      return `(${placeholders.join(", ")})`;
    });

    await client.query(
      `INSERT INTO ${tableName} (${quotedCols}) VALUES ${valuesSql.join(", ")}`,
      params
    );
  }
}

async function resetSerialSequences(client) {
  for (const tableName of SERIAL_TABLES) {
    const existsRes = await client.query("SELECT to_regclass($1) IS NOT NULL AS exists", [
      tableName,
    ]);
    if (!existsRes.rows[0]?.exists) continue;
    await client.query(
      `SELECT setval(
         pg_get_serial_sequence($1, 'id'),
         COALESCE((SELECT MAX(id) FROM ${tableName}), 1),
         (SELECT MAX(id) IS NOT NULL FROM ${tableName})
       )`,
      [tableName]
    );
  }
}

async function stageExtractedUploads(extractedDir, stagingDir) {
  await fsp.rm(stagingDir, { recursive: true, force: true });
  await fsp.mkdir(stagingDir, { recursive: true });
  const extractedUploadsDir = path.join(extractedDir, "uploads");
  if (!fs.existsSync(extractedUploadsDir)) return;

  async function copyTree(srcDir, destDir) {
    const entries = await fsp.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        await fsp.mkdir(destPath, { recursive: true });
        await copyTree(srcPath, destPath);
      } else if (entry.isFile()) {
        await fsp.copyFile(srcPath, destPath);
      }
    }
  }
  await copyTree(extractedUploadsDir, stagingDir);
}

async function swapUploadsDirectory(stagingDir, runId) {
  await fsp.mkdir(config.uploadDir, { recursive: true });
  const tempRoot = path.join(config.uploadDir, TEMP_FOLDER);
  await fsp.mkdir(tempRoot, { recursive: true });
  const prevDir = path.join(tempRoot, `restore_prev_${runId}`);
  await fsp.rm(prevDir, { recursive: true, force: true });
  await fsp.mkdir(prevDir, { recursive: true });

  const movedBack = [];
  try {
    const currentEntries = await fsp.readdir(config.uploadDir, { withFileTypes: true });
    for (const entry of currentEntries) {
      if (entry.name === TEMP_FOLDER) continue;
      const src = path.join(config.uploadDir, entry.name);
      const dest = path.join(prevDir, entry.name);
      moveFileSyncCrossDevice(src, dest);
      movedBack.push(entry.name);
    }

    const nextEntries = await fsp.readdir(stagingDir, { withFileTypes: true });
    for (const entry of nextEntries) {
      const src = path.join(stagingDir, entry.name);
      const dest = path.join(config.uploadDir, entry.name);
      moveFileSyncCrossDevice(src, dest);
    }

    await fsp.rm(prevDir, { recursive: true, force: true });
    await fsp.rm(stagingDir, { recursive: true, force: true });
  } catch (err) {
    // Roll back partial swap if anything fails
    try {
      const partialEntries = await fsp.readdir(config.uploadDir, { withFileTypes: true });
      for (const entry of partialEntries) {
        if (entry.name === TEMP_FOLDER) continue;
        await fsp.rm(path.join(config.uploadDir, entry.name), {
          recursive: true,
          force: true,
        });
      }
      for (const name of movedBack) {
        moveFileSyncCrossDevice(
          path.join(prevDir, name),
          path.join(config.uploadDir, name)
        );
      }
      await fsp.rm(prevDir, { recursive: true, force: true });
    } catch (rollbackErr) {
      console.error("[backup] Uploads rollback failed:", rollbackErr);
    }
    throw err;
  }
}

/**
 * Validate and restore a full .zip backup archive atomically, running schema migrations
 * if the archive came from an older schema version.
 */
async function restoreFromArchive(zipFilePath, options = {}) {
  return withBackupLock("restore_backup", async () => {
    const runId = crypto.randomBytes(8).toString("hex");
    await fsp.mkdir(config.backupTempDir, { recursive: true, mode: 0o700 });
    const extractDir = path.join(config.backupTempDir, `restore-${runId}`);
    const tempUploadRoot = path.join(config.uploadDir, TEMP_FOLDER);
    const stagingDir = path.join(tempUploadRoot, `restore_staging_${runId}`);
    const latestSchemaVersion = getLatestSchemaVersion();
    const maxExtractBytes = Math.max(config.maxBackupBytes * 4, 256 * 1024 * 1024);

    await fsp.mkdir(extractDir, { recursive: true, mode: 0o700 });
    await fsp.mkdir(tempUploadRoot, { recursive: true });

    try {
      const extractedFiles = await extractZipSafe(zipFilePath, extractDir, maxExtractBytes);
      const extractedSet = new Set(extractedFiles);

      if (!extractedSet.has("manifest.json") || !extractedSet.has("database.json")) {
        const err = new Error("无效备份包：缺少 manifest.json 或 database.json");
        err.status = 400;
        throw err;
      }

      const manifestRaw = await fsp.readFile(path.join(extractDir, "manifest.json"), "utf8");
      let manifest;
      try {
        manifest = JSON.parse(manifestRaw);
      } catch {
        const err = new Error("无效备份包：manifest.json 不是有效的 JSON");
        err.status = 400;
        throw err;
      }

      if (
        !manifest ||
        manifest.formatVersion !== BACKUP_FORMAT_VERSION ||
        manifest.product !== BACKUP_PRODUCT ||
        !Number.isInteger(manifest.schemaVersion) ||
        manifest.schemaVersion < 1
      ) {
        const err = new Error("无效或不受支持的备份清单格式");
        err.status = 400;
        throw err;
      }

      if (manifest.schemaVersion > latestSchemaVersion) {
        const err = new Error(
          `备份的数据库结构版本 (v${manifest.schemaVersion}) 高于当前程序支持的版本 (v${latestSchemaVersion})，请先升级服务程序后再恢复此备份`
        );
        err.status = 400;
        throw err;
      }

      const dbFilePath = path.join(extractDir, "database.json");
      const dbStat = await fsp.stat(dbFilePath);
      const dbSha = await sha256File(dbFilePath);
      if (
        !manifest.database ||
        dbStat.size !== manifest.database.bytes ||
        dbSha !== manifest.database.sha256
      ) {
        const err = new Error("备份数据库文件完整性校验失败");
        err.status = 400;
        throw err;
      }

      let dbData;
      try {
        dbData = JSON.parse(await fsp.readFile(dbFilePath, "utf8"));
      } catch {
        const err = new Error("无效备份包：database.json 解析失败");
        err.status = 400;
        throw err;
      }
      if (!dbData || !dbData.tables || typeof dbData.tables !== "object") {
        const err = new Error("无效备份包：缺少数据库表数据");
        err.status = 400;
        throw err;
      }

      const expectedUploads = Array.isArray(manifest.uploads?.files)
        ? manifest.uploads.files
        : [];
      const expectedUploadSet = new Set();
      for (const item of expectedUploads) {
        if (!item?.path || !item.path.startsWith("uploads/")) {
          const err = new Error("备份清单包含非法附件路径");
          err.status = 400;
          throw err;
        }
        const safeRel = validateSafeZipEntryName(item.path);
        const absFile = path.join(extractDir, safeRel);
        if (!extractedSet.has(safeRel) || !fs.existsSync(absFile)) {
          const err = new Error(`备份包缺少附件文件: ${safeRel}`);
          err.status = 400;
          throw err;
        }
        const stat = await fsp.stat(absFile);
        const sha = await sha256File(absFile);
        if (stat.size !== item.bytes || sha !== item.sha256) {
          const err = new Error(`备份附件文件校验失败: ${safeRel}`);
          err.status = 400;
          throw err;
        }
        expectedUploadSet.add(safeRel);
      }

      for (const rel of extractedFiles) {
        if (rel.startsWith("uploads/") && !expectedUploadSet.has(rel)) {
          const err = new Error(`备份包包含清单外未校验的附件文件: ${rel}`);
          err.status = 400;
          throw err;
        }
      }

      // Stage uploads onto the uploads volume before entering DB transaction
      await stageExtractedUploads(extractDir, stagingDir);

      // Enter maintenance lock while replacing database & uploads
      restoringFlag = true;
      const client = await db.pool.connect();
      let advisoryLocked = false;
      let migrationResult = null;
      try {
        await client.query(
          "SELECT pg_advisory_lock(hashtext('inkframe_schema_migrate:' || current_schema()))"
        );
        advisoryLocked = true;

        // Preserve current instance's backup settings & history across restore
        const preservedSettingsRes = await client
          .query("SELECT * FROM backup_settings WHERE id = 1")
          .catch(() => ({ rows: [] }));
        const preservedRunsRes = await client
          .query(
            "SELECT kind, protocol, filename, remote_key, size_bytes, schema_version, app_version, status, error, created_at FROM backup_runs ORDER BY id ASC LIMIT 200"
          )
          .catch(() => ({ rows: [] }));

        await client.query("BEGIN");

        await client.query(`
          DROP TABLE IF EXISTS
            api_tokens,
            media,
            post_slug_aliases,
            posts,
            categories,
            site_settings,
            users,
            backup_runs,
            backup_settings,
            schema_migrations,
            schema_meta
          CASCADE;
        `);

        // Rebuild exact schema at backup's schemaVersion
        await migrateWithClient(client, {
          targetVersion: manifest.schemaVersion,
          manageTransaction: false,
          appVersion: manifest.appVersion || config.appVersion,
        });

        // Import data rows in FK order
        for (const tableName of EXPORT_TABLES) {
          const rows = dbData.tables[tableName];
          if (Array.isArray(rows) && rows.length > 0) {
            await importTableRows(client, tableName, rows);
          }
        }
        await resetSerialSequences(client);

        // Migrate forward automatically if backup came from an older schemaVersion
        if (manifest.schemaVersion < latestSchemaVersion) {
          migrationResult = await migrateWithClient(client, {
            manageTransaction: false,
            appVersion: config.appVersion,
          });
        } else {
          await client.query(
            `UPDATE schema_meta SET app_version = $1, updated_at = NOW() WHERE id = 1`,
            [config.appVersion]
          );
          migrationResult = {
            previousVersion: manifest.schemaVersion,
            currentVersion: manifest.schemaVersion,
            latestVersion: latestSchemaVersion,
            appliedCount: 0,
            appVersion: config.appVersion,
          };
        }

        // Restore preserved remote storage settings
        if (preservedSettingsRes.rows[0]) {
          const s = preservedSettingsRes.rows[0];
          await client.query(
            `INSERT INTO backup_settings (
               id, active_protocol, s3_config, s3_secret_enc, webdav_config, webdav_password_enc,
               schedule_enabled, schedule_interval_hours, retention_count,
               last_scheduled_at, last_scheduled_status, last_scheduled_error, updated_at
             ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             ON CONFLICT (id) DO UPDATE SET
               active_protocol = EXCLUDED.active_protocol,
               s3_config = EXCLUDED.s3_config,
               s3_secret_enc = EXCLUDED.s3_secret_enc,
               webdav_config = EXCLUDED.webdav_config,
               webdav_password_enc = EXCLUDED.webdav_password_enc,
               schedule_enabled = EXCLUDED.schedule_enabled,
               schedule_interval_hours = EXCLUDED.schedule_interval_hours,
               retention_count = EXCLUDED.retention_count,
               last_scheduled_at = EXCLUDED.last_scheduled_at,
               last_scheduled_status = EXCLUDED.last_scheduled_status,
               last_scheduled_error = EXCLUDED.last_scheduled_error,
               updated_at = EXCLUDED.updated_at`,
            [
              s.active_protocol,
              JSON.stringify(s.s3_config || {}),
              s.s3_secret_enc || "",
              JSON.stringify(s.webdav_config || {}),
              s.webdav_password_enc || "",
              Boolean(s.schedule_enabled),
              s.schedule_interval_hours || 24,
              s.retention_count ?? 7,
              s.last_scheduled_at || null,
              s.last_scheduled_status || "",
              s.last_scheduled_error || "",
              s.updated_at || new Date(),
            ]
          );
        }

        for (const r of preservedRunsRes.rows) {
          await client.query(
            `INSERT INTO backup_runs (
               kind, protocol, filename, remote_key, size_bytes, schema_version, app_version, status, error, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              r.kind,
              r.protocol,
              r.filename,
              r.remote_key,
              r.size_bytes,
              r.schema_version,
              r.app_version,
              r.status,
              r.error,
              r.created_at,
            ]
          );
        }

        const zipStat = await fsp.stat(zipFilePath);
        await client.query(
          `INSERT INTO backup_runs (
             kind, protocol, filename, remote_key, size_bytes, schema_version, app_version, status
           ) VALUES ('restore', $1, $2, $3, $4, $5, $6, 'succeeded')`,
          [
            options.protocol || "local",
            options.filename || path.basename(zipFilePath),
            options.remoteKey || "",
            zipStat.size,
            manifest.schemaVersion,
            manifest.appVersion || "",
          ]
        );

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        if (advisoryLocked) {
          await client
            .query(
              "SELECT pg_advisory_unlock(hashtext('inkframe_schema_migrate:' || current_schema()))"
            )
            .catch(() => {});
        }
        client.release();
      }

      // Swap uploads directory after DB commit
      await swapUploadsDirectory(stagingDir, runId);

      return {
        ok: true,
        restoredSchemaVersion: manifest.schemaVersion,
        currentSchemaVersion: migrationResult.currentVersion,
        migratedSteps: migrationResult.appliedCount,
        backupAppVersion: manifest.appVersion || "",
        currentAppVersion: config.appVersion,
        rowCounts: manifest.database.rowCounts || {},
        uploadCount: expectedUploads.length,
      };
    } finally {
      restoringFlag = false;
      await fsp.rm(extractDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

async function recordBackupRun({
  kind,
  protocol = "local",
  filename = "",
  remoteKey = "",
  sizeBytes = 0,
  schemaVersion = 0,
  appVersion = config.appVersion,
  status,
  error = "",
}) {
  await db
    .query(
      `INSERT INTO backup_runs (
         kind, protocol, filename, remote_key, size_bytes, schema_version, app_version, status, error
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        kind,
        protocol,
        filename,
        remoteKey,
        Number(sizeBytes || 0),
        Number(schemaVersion || 0),
        String(appVersion || ""),
        status,
        String(error || ""),
      ]
    )
    .catch((err) => {
      console.error("[backup] Failed to record backup run:", err.message);
    });
}

async function listBackupRuns(limit = 20) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const { rows } = await db.query(
    `SELECT id, kind, protocol, filename, remote_key, size_bytes, schema_version, app_version, status, error, created_at
     FROM backup_runs
     ORDER BY created_at DESC, id DESC
     LIMIT $1`,
    [safeLimit]
  );
  return rows;
}

module.exports = {
  BACKUP_FORMAT_VERSION,
  BACKUP_PRODUCT,
  EXPORT_TABLES,
  isRestoring,
  isBackupBusy,
  createBackupArchive,
  restoreFromArchive,
  recordBackupRun,
  listBackupRuns,
  buildBackupFilename,
};
