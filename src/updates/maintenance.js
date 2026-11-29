const { access } = require("node:fs/promises");

function createMaintenanceMiddleware({ markerPath }) {
  return async (req, res, next) => {
    if (!markerPath || req.path === "/api/health" && req.method === "GET") return next();
    try {
      await access(markerPath);
    } catch (error) {
      if (error.code === "ENOENT") return next();
    }
    return res.set({ "Retry-After": "10", "Cache-Control": "no-store" }).status(503).json({ error: "Inkframe 正在维护，请稍后重试" });
  };
}

module.exports = { createMaintenanceMiddleware };
