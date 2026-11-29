const fsp = require("fs/promises");
const db = require("../db/pool");
const {
  createBackupArchive,
  recordBackupRun,
  isBackupBusy,
} = require("./backupService");
const {
  getBackupSettingsRow,
  resolveRemoteClient,
} = require("../utils/storage");

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const MANAGED_BACKUP_RE = /^inkframe-backup-.*\.zip$/i;

let schedulerTimer = null;

async function applyRetentionPolicy(remoteClient, retentionCount) {
  if (!Number.isInteger(retentionCount) || retentionCount <= 0) return 0;
  const items = await remoteClient.listBackups();
  const managed = items.filter((item) => MANAGED_BACKUP_RE.test(item.filename));
  if (managed.length <= retentionCount) return 0;

  let deleted = 0;
  const toDelete = managed.slice(retentionCount);
  for (const item of toDelete) {
    try {
      await remoteClient.deleteFile(item.remoteKey || item.filename);
      deleted += 1;
    } catch (err) {
      console.warn(
        `[backup] Failed to prune old remote backup ${item.remoteKey || item.filename}: ${err.message}`
      );
    }
  }
  return deleted;
}

/**
 * Create a backup archive, upload it to the active (or overridden) remote storage,
 * and optionally prune old remote backups per retentionCount.
 */
async function uploadBackupToRemote({
  kind = "upload",
  applyRetention = false,
  override = null,
} = {}) {
  const settingsRow = await getBackupSettingsRow();
  const remoteClient = await resolveRemoteClient(override);
  let archive = null;

  try {
    archive = await createBackupArchive();
    const uploaded = await remoteClient.uploadFile(archive.filename, archive.archivePath);

    await recordBackupRun({
      kind,
      protocol: remoteClient.protocol,
      filename: archive.filename,
      remoteKey: uploaded.remoteKey,
      sizeBytes: archive.sizeBytes,
      schemaVersion: archive.schemaVersion,
      appVersion: archive.appVersion,
      status: "succeeded",
    });

    let prunedCount = 0;
    if (applyRetention && settingsRow) {
      prunedCount = await applyRetentionPolicy(
        remoteClient,
        Number(settingsRow.retention_count ?? 7)
      );
    }

    return {
      protocol: remoteClient.protocol,
      filename: archive.filename,
      remoteKey: uploaded.remoteKey,
      sizeBytes: archive.sizeBytes,
      schemaVersion: archive.schemaVersion,
      appVersion: archive.appVersion,
      prunedCount,
    };
  } catch (err) {
    await recordBackupRun({
      kind,
      protocol: remoteClient.protocol,
      filename: archive?.filename || "",
      sizeBytes: archive?.sizeBytes || 0,
      schemaVersion: archive?.schemaVersion || 0,
      appVersion: archive?.appVersion || "",
      status: "failed",
      error: err.message,
    });
    throw err;
  } finally {
    if (archive?.archivePath) {
      await fsp.rm(archive.archivePath, { force: true }).catch(() => {});
    }
  }
}

async function runScheduledTick() {
  if (isBackupBusy()) return;
  let row;
  try {
    row = await getBackupSettingsRow();
  } catch {
    return;
  }
  if (!row || !row.schedule_enabled || row.active_protocol === "none") return;

  const intervalMs = Math.max(1, Number(row.schedule_interval_hours || 24)) * 3600 * 1000;
  const lastAt = row.last_scheduled_at ? new Date(row.last_scheduled_at).getTime() : 0;
  if (lastAt && Date.now() - lastAt < intervalMs) return;

  try {
    const result = await uploadBackupToRemote({
      kind: "scheduled",
      applyRetention: true,
    });
    await db.query(
      `UPDATE backup_settings
       SET last_scheduled_at = NOW(), last_scheduled_status = 'succeeded', last_scheduled_error = ''
       WHERE id = 1`
    );
    console.log(
      `[backup] Scheduled backup uploaded (${result.protocol}): ${result.remoteKey}`
    );
  } catch (err) {
    await db
      .query(
        `UPDATE backup_settings
         SET last_scheduled_at = NOW(), last_scheduled_status = 'failed', last_scheduled_error = $1
         WHERE id = 1`,
        [String(err.message || "未知错误")]
      )
      .catch(() => {});
    console.error(`[backup] Scheduled backup failed: ${err.message}`);
  }
}

function startBackupScheduler(intervalMs = CHECK_INTERVAL_MS) {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    runScheduledTick().catch((err) => {
      console.error("[backup] Scheduler tick error:", err.message);
    });
  }, intervalMs);
  schedulerTimer.unref();
}

function stopBackupScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  uploadBackupToRemote,
  applyRetentionPolicy,
  runScheduledTick,
  startBackupScheduler,
  stopBackupScheduler,
};
