const express = require("express");
const path = require("path");
const fs = require("fs");
const cookieParser = require("cookie-parser");
const config = require("./config");
const { waitForDatabase } = require("./db/pool");
const { migrate } = require("./db/migrate");
const { seed } = require("./db/seed");
const authRoutes = require("./routes/auth");
const { router: publicRoutes } = require("./routes/public");
const adminRoutes = require("./routes/admin");
const pageRoutes = require("./routes/pages");
const { createMaintenanceMiddleware } = require("./updates/maintenance");
const { isRestoring } = require("./services/backupService");
const { startBackupScheduler, stopBackupScheduler } = require("./services/backupScheduler");

function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(createMaintenanceMiddleware({ markerPath: process.env.INKFRAME_MAINTENANCE_FILE }));
  app.use((req, res, next) => {
    if (!isRestoring()) return next();
    if (req.path === "/api/health" && req.method === "GET") return next();
    return res
      .set({ "Retry-After": "10", "Cache-Control": "no-store" })
      .status(503)
      .json({ error: "系统正在恢复备份，请稍后刷新重试" });
  });

  app.use(express.json({ limit: "4mb" }));
  app.use(express.urlencoded({ extended: true, limit: "4mb" }));
  app.use(cookieParser());

  // Serve self-hosted frontend vendor libraries without relying on external CDNs
  const vendorAssets = {
    "/vendor/marked.js": "node_modules/marked/lib/marked.umd.js",
    "/vendor/turndown.js": "node_modules/turndown/dist/turndown.js",
    "/vendor/purify.js": "node_modules/dompurify/dist/purify.min.js",
  };
  for (const [routePath, relPath] of Object.entries(vendorAssets)) {
    const absPath = path.join(config.rootDir, relPath);
    app.get(routePath, (req, res) => {
      res.sendFile(absPath, { maxAge: "1h" });
    });
  }

  // Ensure uploads dir exists and serve uploaded media
  fs.mkdirSync(config.uploadDir, { recursive: true });
  app.use("/uploads", express.static(config.uploadDir, { maxAge: "7d" }));

  // Prevent serving raw HTML templates with unreplaced {{...}} placeholders directly
  app.get("/index.html", (req, res) => {
    res.set("Cache-Control", "no-cache").redirect(302, "/");
  });
  app.get("/admin/index.html", (req, res) => {
    res.set("Cache-Control", "no-cache").redirect(302, "/admin");
  });

  // Serve static public assets (avoid auto-serving raw public/index.html)
  app.use(
    express.static(config.publicDir, {
      index: false,
      maxAge: "1h",
    })
  );

  // API endpoints
  app.use("/api/auth", authRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api", publicRoutes);

  // Page routes (/admin, /, /story/:slug, /favorites)
  app.use("/", pageRoutes);

  // Error handler
  app.use((err, req, res, next) => {
    console.error("[server] Error:", err);
    if (req.path.startsWith("/api/")) {
      return res.status(500).json({ error: err.message || "服务器内部错误" });
    }
    res.status(500).send("Internal Server Error");
  });

  return app;
}

async function start() {
  await waitForDatabase();
  await migrate();
  await seed();

  const app = createApp();
  startBackupScheduler();
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`[server] Blog listening on http://0.0.0.0:${config.port}`);
  });
  process.once("SIGTERM", stopBackupScheduler);
  process.once("SIGINT", stopBackupScheduler);
  if (process.env.INKFRAME_MAINTENANCE_FILE) {
    process.once("SIGTERM", () => {
      const deadline = setTimeout(() => {
        server.closeAllConnections();
        process.exit(1);
      }, 25000).unref();
      server.close(() => {
        clearTimeout(deadline);
        process.exit(0);
      });
    });
  }
}

if (require.main === module) {
  start().catch((err) => {
    console.error("[server] Failed to start:", err);
    process.exit(1);
  });
}

module.exports = { createApp, start };
