const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createUpdatesRouter } = require("../src/routes/updates");

test("update actions require a same-origin admin session", async (t) => {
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
  const url = `http://127.0.0.1:${server.address().port}/updates/settings`;
  const call = (auth, origin, body = '{"scheduledCheckEnabled":true}') => fetch(url, {
    method: "PUT", headers: { "x-auth-type": auth, origin, "content-type": "application/json" }, body,
  });
  assert.equal((await call("token", "https://ink.example")).status, 403);
  assert.equal((await call("session", "https://other.example")).status, 403);
  assert.equal((await call("session", "https://ink.example", "{}")).status, 400);
  assert.equal((await call("session", "https://ink.example")).status, 200);
  assert.deepEqual(calls, [["PUT", "/settings", { scheduledCheckEnabled: true }]]);
});
