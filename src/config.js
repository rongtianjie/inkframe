const path = require("path");
require("dotenv").config();

const ROOT_DIR = path.resolve(__dirname, "..");

const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://blog:change_me_db_password@localhost:5432/blog",
  adminUsername: (process.env.ADMIN_USERNAME || "admin").trim(),
  adminPassword: process.env.ADMIN_PASSWORD || "admin123456",
  sessionSecret:
    process.env.SESSION_SECRET || "dev-only-change-me-session-secret",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  uploadDir: path.resolve(ROOT_DIR, process.env.UPLOAD_DIR || "uploads"),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
  rootDir: ROOT_DIR,
  publicDir: path.join(ROOT_DIR, "public"),
};

module.exports = config;
