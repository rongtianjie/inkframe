const express = require("express");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const config = require("../config");
const { requireSessionOnly, resolveSessionUser } = require("../middleware/auth");
const { getSchemaStatus } = require("../db/migrate");
const {
  createBackupArchive,
  restoreFromArchive,
  recordBackupRun,
  listBackupRuns,
  isBackupBusy,
  isRestoring,
} = require("../services/backupService");
const { uploadBackupToRemote } = require("../services/backupScheduler");
const {
  getPublicAdminBackupSettings,
  saveBackupSettings,
  resolveRemoteClient,
} = require("../utils/storage");

function isAllowedOrigin(req, configuredOrigin) {
  const reqOrigin = req.get("origin");
  if (!reqOrigin) return false;
  if (configuredOrigin) {
    return reqOrigin === configuredOrigin;
  }
  try {
    const parsed = new URL(reqOrigin);
    const reqHost = req.get("host");
    return Boolean(reqHost && parsed.host === reqHost);
  } catch {
    return false;
  }
}

function createBackupUploadMiddleware() {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(config.backupTempDir, { recursive: true, mode: 0o700 });
      cb(null, config.backupTempDir);
    },
    filename: (req, file, cb) => {
      cb(null, `upload-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.zip`);
    },
  });

  const uploader = multer({
    storage,
    limits: { fileSize: config.maxBackupBytes },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      if (
        ext !== ".zip" &&
        !["application/zip", "application/x-zip-compressed", "application/octet-stream"].includes(
          file.mimetype
        )
      ) {
        return cb(new Error("仅支持上传 .zip 格式的备份文件"));
      }
      cb(null, true);
    },
  }).single("file");

  return (req, res, next) => {
    uploader(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({
          error: `备份文件大小超出限制（上限 ${Math.round(config.maxBackupBytes / (1024 * 1024))} MB）`,
        });
      }
      return res.status(400).json({ error: err.message || "备份文件上传失败" });
    });
  };
}

function createBackupRouter({ origin = process.env.INKFRAME_ADMIN_ORIGIN || "" } = {}) {
  const router = express.Router();
  const uploadBackup = createBackupUploadMiddleware();

  router.use("/backups", requireSessionOnly, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET" && !isAllowedOrigin(req, origin)) {
      return res.status(403).json({ error: "备份请求来源无效" });
    }
    next();
  });

  router.get("/backups/status", async (req, res, next) => {
    try {
      const [schema, settings, runs] = await Promise.all([
        getSchemaStatus(),
        getPublicAdminBackupSettings(),
        listBackupRuns(20),
      ]);
      res.json({
        schema,
        settings,
        runs,
        busy: isBackupBusy(),
        restoring: isRestoring(),
        maxBackupMb: Math.round(config.maxBackupBytes / (1024 * 1024)),
      });
    } catch (err) {
      next(err);
    }
  });

  router.put("/backups/settings", async (req, res, next) => {
    try {
      const settings = await saveBackupSettings(req.body || {});
      res.json({ settings });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });

  router.post("/backups/test", async (req, res, next) => {
    try {
      const client = await resolveRemoteClient(req.body || null);
      await client.testConnection();
      res.json({ ok: true, protocol: client.protocol });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message || "远程存储连接测试失败" });
    }
  });

  router.post("/backups/export", async (req, res, next) => {
    let archive = null;
    try {
      archive = await createBackupArchive();
      await recordBackupRun({
        kind: "download",
        protocol: "local",
        filename: archive.filename,
        sizeBytes: archive.sizeBytes,
        schemaVersion: archive.schemaVersion,
        appVersion: archive.appVersion,
        status: "succeeded",
      });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${archive.filename}"`
      );
      res.setHeader("Content-Length", String(archive.sizeBytes));

      const cleanup = () => {
        if (archive?.archivePath) {
          fsp.rm(archive.archivePath, { force: true }).catch(() => {});
          archive = null;
        }
      };
      res.on("finish", cleanup);
      res.on("close", cleanup);

      const stream = fs.createReadStream(archive.archivePath);
      stream.on("error", (streamErr) => {
        cleanup();
        if (!res.headersSent) next(streamErr);
        else res.destroy(streamErr);
      });
      stream.pipe(res);
    } catch (err) {
      if (archive?.archivePath) {
        await fsp.rm(archive.archivePath, { force: true }).catch(() => {});
      }
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });

  router.post("/backups/upload", async (req, res, next) => {
    try {
      const applyRetention = Boolean(req.body?.applyRetention);
      const result = await uploadBackupToRemote({
        kind: "upload",
        applyRetention,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message || "上传备份失败" });
    }
  });

  router.get("/backups/remote", async (req, res, next) => {
    try {
      const client = await resolveRemoteClient();
      const items = await client.listBackups();
      res.json({ protocol: client.protocol, items });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message || "获取远程备份列表失败" });
    }
  });

  router.get("/backups/remote/download", async (req, res, next) => {
    const key = String(req.query.key || "").trim();
    if (!key) return res.status(400).json({ error: "缺少备份对象路径" });

    await fsp.mkdir(config.backupTempDir, { recursive: true, mode: 0o700 });
    const tempFile = path.join(
      config.backupTempDir,
      `remote-dl-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.zip`
    );
    try {
      const client = await resolveRemoteClient();
      await client.downloadFile(key, tempFile);
      const stat = await fsp.stat(tempFile);
      const safeName = path.posix.basename(key).replace(/[^\w.-]/g, "_") || "backup.zip";

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("Content-Length", String(stat.size));

      const cleanup = () => fsp.rm(tempFile, { force: true }).catch(() => {});
      res.on("finish", cleanup);
      res.on("close", cleanup);
      fs.createReadStream(tempFile).pipe(res);
    } catch (err) {
      await fsp.rm(tempFile, { force: true }).catch(() => {});
      res.status(err.status || 400).json({ error: err.message || "下载远程备份失败" });
    }
  });

  router.delete("/backups/remote", async (req, res, next) => {
    const key = String(req.query.key || req.body?.key || "").trim();
    if (!key) return res.status(400).json({ error: "缺少要删除的备份标识" });
    try {
      const client = await resolveRemoteClient();
      await client.deleteFile(key);
      res.json({ ok: true });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message || "删除远程备份失败" });
    }
  });

  router.post("/backups/remote/restore", async (req, res, next) => {
    const key = String(req.body?.key || "").trim();
    const confirmText = String(req.body?.confirmText || "").trim();
    if (!key) return res.status(400).json({ error: "请选择要恢复的远程备份" });
    if (confirmText !== "RESTORE") {
      return res.status(400).json({ error: "请输入确认词 RESTORE 以执行恢复" });
    }

    await fsp.mkdir(config.backupTempDir, { recursive: true, mode: 0o700 });
    const tempFile = path.join(
      config.backupTempDir,
      `remote-restore-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.zip`
    );
    let clientProtocol = "remote";
    try {
      const client = await resolveRemoteClient();
      clientProtocol = client.protocol;
      await client.downloadFile(key, tempFile);
      const result = await restoreFromArchive(tempFile, {
        protocol: clientProtocol,
        filename: path.posix.basename(key),
        remoteKey: key,
      });
      const sessionValid = Boolean(await resolveSessionUser(req).catch(() => null));
      res.json({ ...result, sessionValid });
    } catch (err) {
      await recordBackupRun({
        kind: "restore",
        protocol: clientProtocol,
        filename: path.posix.basename(key),
        remoteKey: key,
        status: "failed",
        error: err.message,
      });
      res.status(err.status || 400).json({ error: err.message || "从远程恢复备份失败" });
    } finally {
      await fsp.rm(tempFile, { force: true }).catch(() => {});
    }
  });

  router.post("/backups/restore", uploadBackup, async (req, res, next) => {
    const uploadedPath = req.file?.path;
    const confirmText = String(req.body?.confirmText || "").trim();
    try {
      if (!uploadedPath) {
        return res.status(400).json({ error: "请上传 .zip 备份文件" });
      }
      if (confirmText !== "RESTORE") {
        return res.status(400).json({ error: "请输入确认词 RESTORE 以执行恢复" });
      }
      const result = await restoreFromArchive(uploadedPath, {
        protocol: "local",
        filename: req.file.originalname || path.basename(uploadedPath),
      });
      const sessionValid = Boolean(await resolveSessionUser(req).catch(() => null));
      res.json({ ...result, sessionValid });
    } catch (err) {
      await recordBackupRun({
        kind: "restore",
        protocol: "local",
        filename: req.file?.originalname || "",
        sizeBytes: req.file?.size || 0,
        status: "failed",
        error: err.message,
      });
      res.status(err.status || 400).json({ error: err.message || "恢复备份失败" });
    } finally {
      if (uploadedPath) {
        await fsp.rm(uploadedPath, { force: true }).catch(() => {});
      }
    }
  });

  return router;
}

module.exports = { createBackupRouter };
