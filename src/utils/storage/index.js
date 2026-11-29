const db = require("../../db/pool");
const { encryptSecret, decryptSecret } = require("../crypto");
const { createS3Client } = require("./s3");
const { createWebdavClient } = require("./webdav");

const DEFAULT_BACKUP_SETTINGS = {
  activeProtocol: "none",
  s3: {
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    accessKeyId: "",
    prefix: "inkframe-backups/",
    forcePathStyle: false,
    hasSecretKey: false,
  },
  webdav: {
    url: "",
    username: "",
    remotePath: "/inkframe-backups",
    hasPassword: false,
  },
  scheduleEnabled: false,
  scheduleIntervalHours: 24,
  retentionCount: 7,
  lastScheduledAt: null,
  lastScheduledStatus: "",
  lastScheduledError: "",
  secretDecryptError: false,
  updatedAt: null,
};

async function getBackupSettingsRow(connection = db) {
  const { rows } = await connection.query("SELECT * FROM backup_settings WHERE id = 1");
  return rows[0] || null;
}

function serializeBackupSettings(row) {
  if (!row) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS_COPY()));
  const s3 = row.s3_config || {};
  const webdav = row.webdav_config || {};
  let secretDecryptError = false;
  if (row.s3_secret_enc) {
    try {
      decryptSecret(row.s3_secret_enc);
    } catch {
      secretDecryptError = true;
    }
  }
  if (row.webdav_password_enc) {
    try {
      decryptSecret(row.webdav_password_enc);
    } catch {
      secretDecryptError = true;
    }
  }

  return {
    activeProtocol: row.active_protocol || "none",
    s3: {
      endpoint: String(s3.endpoint || ""),
      region: String(s3.region || "us-east-1"),
      bucket: String(s3.bucket || ""),
      accessKeyId: String(s3.accessKeyId || ""),
      prefix: String(s3.prefix ?? "inkframe-backups/"),
      forcePathStyle: Boolean(s3.forcePathStyle),
      hasSecretKey: Boolean(row.s3_secret_enc),
    },
    webdav: {
      url: String(webdav.url || ""),
      username: String(webdav.username || ""),
      remotePath: String(webdav.remotePath ?? "/inkframe-backups"),
      hasPassword: Boolean(row.webdav_password_enc),
    },
    scheduleEnabled: Boolean(row.schedule_enabled),
    scheduleIntervalHours: Number(row.schedule_interval_hours || 24),
    retentionCount: Number(row.retention_count ?? 7),
    lastScheduledAt: row.last_scheduled_at || null,
    lastScheduledStatus: row.last_scheduled_status || "",
    lastScheduledError: row.last_scheduled_error || "",
    secretDecryptError,
    updatedAt: row.updated_at || null,
  };
}

function DEFAULT_SETTINGS_COPY() {
  return JSON.parse(JSON.stringify(DEFAULT_BACKUP_SETTINGS));
}

async function getPublicAdminBackupSettings(connection = db) {
  const row = await getBackupSettingsRow(connection);
  return serializeBackupSettings(row);
}

async function saveBackupSettings(input = {}, connection = db) {
  const existing = await getBackupSettingsRow(connection);
  const activeProtocol = String(input.activeProtocol || existing?.active_protocol || "none");
  if (!["none", "s3", "webdav"].includes(activeProtocol)) {
    const err = new Error("不支持的远程存储协议");
    err.status = 400;
    throw err;
  }

  const prevS3 = existing?.s3_config || {};
  const inS3 = input.s3 && typeof input.s3 === "object" ? input.s3 : {};
  const nextS3Config = {
    endpoint: String(inS3.endpoint ?? prevS3.endpoint ?? "").trim(),
    region: String(inS3.region ?? prevS3.region ?? "us-east-1").trim() || "us-east-1",
    bucket: String(inS3.bucket ?? prevS3.bucket ?? "").trim(),
    accessKeyId: String(inS3.accessKeyId ?? prevS3.accessKeyId ?? "").trim(),
    prefix: String(inS3.prefix ?? prevS3.prefix ?? "inkframe-backups/").trim(),
    forcePathStyle:
      inS3.forcePathStyle !== undefined
        ? Boolean(inS3.forcePathStyle)
        : Boolean(prevS3.forcePathStyle),
  };

  let nextS3SecretEnc = existing?.s3_secret_enc || "";
  if (inS3.clearSecretKey) {
    nextS3SecretEnc = "";
  } else if (typeof inS3.secretAccessKey === "string" && inS3.secretAccessKey.trim() !== "") {
    nextS3SecretEnc = encryptSecret(inS3.secretAccessKey.trim());
  }

  const prevDav = existing?.webdav_config || {};
  const inDav = input.webdav && typeof input.webdav === "object" ? input.webdav : {};
  const nextDavConfig = {
    url: String(inDav.url ?? prevDav.url ?? "").trim(),
    username: String(inDav.username ?? prevDav.username ?? "").trim(),
    remotePath: String(inDav.remotePath ?? prevDav.remotePath ?? "/inkframe-backups").trim(),
  };

  let nextDavPassEnc = existing?.webdav_password_enc || "";
  if (inDav.clearPassword) {
    nextDavPassEnc = "";
  } else if (typeof inDav.password === "string" && inDav.password !== "") {
    nextDavPassEnc = encryptSecret(inDav.password);
  }

  const scheduleEnabled =
    input.scheduleEnabled !== undefined
      ? Boolean(input.scheduleEnabled)
      : Boolean(existing?.schedule_enabled);
  const scheduleIntervalHours = Math.min(
    8760,
    Math.max(
      1,
      Math.round(
        Number(input.scheduleIntervalHours ?? existing?.schedule_interval_hours ?? 24) || 24
      )
    )
  );
  const retentionCount = Math.min(
    365,
    Math.max(
      0,
      Math.round(Number(input.retentionCount ?? existing?.retention_count ?? 7))
    )
  );
  if (!Number.isFinite(retentionCount)) {
    const err = new Error("保留份数配置无效");
    err.status = 400;
    throw err;
  }

  const { rows } = await connection.query(
    `INSERT INTO backup_settings (
       id, active_protocol, s3_config, s3_secret_enc, webdav_config, webdav_password_enc,
       schedule_enabled, schedule_interval_hours, retention_count, updated_at
     ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, NOW())
     ON CONFLICT (id) DO UPDATE SET
       active_protocol = EXCLUDED.active_protocol,
       s3_config = EXCLUDED.s3_config,
       s3_secret_enc = EXCLUDED.s3_secret_enc,
       webdav_config = EXCLUDED.webdav_config,
       webdav_password_enc = EXCLUDED.webdav_password_enc,
       schedule_enabled = EXCLUDED.schedule_enabled,
       schedule_interval_hours = EXCLUDED.schedule_interval_hours,
       retention_count = EXCLUDED.retention_count,
       updated_at = NOW()
     RETURNING *`,
    [
      activeProtocol,
      JSON.stringify(nextS3Config),
      nextS3SecretEnc,
      JSON.stringify(nextDavConfig),
      nextDavPassEnc,
      scheduleEnabled,
      scheduleIntervalHours,
      retentionCount,
    ]
  );

  return serializeBackupSettings(rows[0]);
}

function buildRemoteClientFromResolved(protocol, configObj) {
  if (protocol === "s3") {
    return createS3Client(configObj);
  }
  if (protocol === "webdav") {
    return createWebdavClient(configObj);
  }
  const err = new Error("未启用远程存储协议，请先在配置中选择 S3 或 WebDAV");
  err.status = 400;
  throw err;
}

/**
 * Instantiate a remote client either from saved DB settings or with unsaved form overrides (for testConnection).
 */
async function resolveRemoteClient(override = null, connection = db) {
  const row = await getBackupSettingsRow(connection);
  const protocol = String(override?.protocol || row?.active_protocol || "none");

  if (protocol === "s3") {
    const saved = row?.s3_config || {};
    const inS3 = override?.s3 || {};
    const secretAccessKey =
      typeof inS3.secretAccessKey === "string" && inS3.secretAccessKey.trim() !== ""
        ? inS3.secretAccessKey.trim()
        : row?.s3_secret_enc
        ? decryptSecret(row.s3_secret_enc)
        : "";
    return buildRemoteClientFromResolved("s3", {
      endpoint: inS3.endpoint ?? saved.endpoint,
      region: inS3.region ?? saved.region,
      bucket: inS3.bucket ?? saved.bucket,
      accessKeyId: inS3.accessKeyId ?? saved.accessKeyId,
      prefix: inS3.prefix ?? saved.prefix,
      forcePathStyle:
        inS3.forcePathStyle !== undefined ? inS3.forcePathStyle : saved.forcePathStyle,
      secretAccessKey,
    });
  }

  if (protocol === "webdav") {
    const saved = row?.webdav_config || {};
    const inDav = override?.webdav || {};
    const password =
      typeof inDav.password === "string" && inDav.password !== ""
        ? inDav.password
        : row?.webdav_password_enc
        ? decryptSecret(row.webdav_password_enc)
        : "";
    return buildRemoteClientFromResolved("webdav", {
      url: inDav.url ?? saved.url,
      username: inDav.username ?? saved.username,
      remotePath: inDav.remotePath ?? saved.remotePath,
      password,
    });
  }

  return buildRemoteClientFromResolved("none", {});
}

module.exports = {
  getBackupSettingsRow,
  serializeBackupSettings,
  getPublicAdminBackupSettings,
  saveBackupSettings,
  resolveRemoteClient,
};
