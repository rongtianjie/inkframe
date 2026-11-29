const express = require("express");
const { createUpdaterClient } = require("../updates/client");

function createUpdatesRouter({ origin, request }) {
  const router = express.Router();
  router.use("/updates", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.admin?.authType !== "session") return res.status(403).json({ error: "请使用管理员会话管理更新" });
    if (req.method !== "GET" && (!origin || req.get("origin") !== origin)) {
      return res.status(403).json({ error: "更新请求来源无效" });
    }
    if (!request) {
      return req.method === "GET"
        ? res.json({ enabled: false })
        : res.status(503).json({ error: "更新组件未启用" });
    }
    next();
  });

  function proxy(method, target, pickBody) {
    return async (req, res, next) => {
      try {
        const body = pickBody?.(req.body || {});
        if (body === null) return res.status(400).json({ error: "更新设置无效" });
        const result = await request(method, target, body);
        return res.status(result.status).json(result.body);
      } catch (error) {
        next(error);
      }
    };
  }

  router.get("/updates", proxy("GET", "/status"));
  router.put("/updates/settings", proxy("PUT", "/settings", ({ scheduledCheckEnabled }) =>
    typeof scheduledCheckEnabled === "boolean" ? { scheduledCheckEnabled } : null));
  router.post("/updates/check", proxy("POST", "/check"));
  router.post("/updates/deploy", proxy("POST", "/deploy", ({ version, digest, updaterDigest, baseline, updaterBaseline, acknowledgeRisk, requestId }) =>
    ({ version, digest, updaterDigest, baseline, updaterBaseline, acknowledgeRisk, requestId })));
  return router;
}

function updatesRoutes(env = process.env) {
  return createUpdatesRouter({
    origin: env.INKFRAME_ADMIN_ORIGIN,
    request: createUpdaterClient({ url: env.INKFRAME_UPDATER_URL, token: env.INKFRAME_UPDATER_TOKEN }),
  });
}

module.exports = { createUpdatesRouter, updatesRoutes };
