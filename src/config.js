const path = require("path");
const os = require("os");
require("dotenv").config();

const ROOT_DIR = path.resolve(__dirname, "..");
const pkg = require(path.join(ROOT_DIR, "package.json"));

const buildVersion =
  process.env.BUILD_VERSION && process.env.BUILD_VERSION !== "dev"
    ? process.env.BUILD_VERSION.replace(/^v(?=\d)/, "").trim()
    : "";

const config = {
  appVersion: (process.env.APP_VERSION || buildVersion || pkg.version || "1.0.0").trim(),
  port: Number(process.env.PORT || 3100),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://blog:change_me_db_password@localhost:5432/blog",
  adminUsername: (process.env.ADMIN_USERNAME || "admin").trim(),
  adminPassword: process.env.ADMIN_PASSWORD || "admin123456",
  sessionSecret:
    process.env.SESSION_SECRET || "dev-only-change-me-session-secret",
  backupEncryptionKey: process.env.BACKUP_ENCRYPTION_KEY || "",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  uploadDir: path.resolve(ROOT_DIR, process.env.UPLOAD_DIR || "uploads"),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
  maxBackupBytes: Number(process.env.MAX_BACKUP_MB || 512) * 1024 * 1024,
  backupTempDir: path.resolve(
    ROOT_DIR,
    process.env.BACKUP_TEMP_DIR || path.join(os.tmpdir(), "inkframe-backups")
  ),
  rootDir: ROOT_DIR,
  publicDir: path.join(ROOT_DIR, "public"),
};

module.exports = config;
