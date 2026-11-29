const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createUpdatesRouter } = require("../src/routes/updates");
const { createServer } = require("../updater/server");

test("update actions require a same-origin admin session and forward dual-image deploy fields", async (t) => {
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.admin = { authType: req.headers["x-auth-type"] }; next(); });
  app.use(createUpdatesRouter({
    origin: "https://ink.example",
    request: async (...args) => { calls.push(args); return { status: 200, body: { enabled: true } }; },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/updates`;
  const call = (path, method, auth, origin, body) => fetch(base + path, {
    method, headers: { "x-auth-type": auth, origin, "content-type": "application/json" }, body,
  });
  assert.equal((await call("/settings", "PUT", "token", "https://ink.example", '{"scheduledCheckEnabled":true}')).status, 403);
  assert.equal((await call("/settings", "PUT", "session", "https://other.example", '{"scheduledCheckEnabled":true}')).status, 403);
  assert.equal((await call("/settings", "PUT", "session", "https://ink.example", "{}")).status, 400);
  assert.equal((await call("/settings", "PUT", "session", "https://ink.example", '{"scheduledCheckEnabled":true}')).status, 200);
  assert.equal((await call("/deploy", "POST", "session", "https://ink.example", JSON.stringify({
    version: "v1.1.0",
    digest: "sha256:a",
    updaterDigest: "sha256:b",
    baseline: "img-1",
    updaterBaseline: "upd-1",
    acknowledgeRisk: false,
    requestId: "req-1",
  }))).status, 200);
  assert.deepEqual(calls, [
    ["PUT", "/settings", { scheduledCheckEnabled: true }],
    ["POST", "/deploy", {
      version: "v1.1.0",
      digest: "sha256:a",
      updaterDigest: "sha256:b",
      baseline: "img-1",
      updaterBaseline: "upd-1",
      acknowledgeRisk: false,
      requestId: "req-1",
    }],
  ]);
});

test("updater server exposes unauthenticated /health and authenticated /relay-complete", async (t) => {
  const token = "a".repeat(32);
  const completed = [];
  const server = createServer({
    completeSelfUpdate: async (jobId) => {
      completed.push(jobId);
      return { accepted: true, completed: false };
    },
  }, token, () => {});
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(base + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  const unauth = await fetch(base + "/relay-complete", { method: "POST", body: '{"jobId":"job-1"}' });
  assert.equal(unauth.status, 401);
  const ok = await fetch(base + "/relay-complete", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: '{"jobId":"job-1"}',
  });
  assert.equal(ok.status, 202);
  assert.deepEqual(completed, ["job-1"]);
});
