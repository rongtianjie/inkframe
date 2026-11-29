const http = require("node:http");
const { timingSafeEqual } = require("node:crypto");
const { createDocker } = require("./docker");
const { createJobs } = require("./jobs");
const { createBackupStore } = require("./backup");
const { atomicWrite, durableUnlink, openState } = require("./state");
const { findRelease } = require("./releases");

const port = 3579;
const marker = "/control/maintenance";

function authorize(header, token) {
  const provided = Buffer.from(header || "");
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function readJson(req) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 4096) throw Object.assign(new Error("请求过大"), { status: 413 });
  }
  try {
    const body = JSON.parse(data || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw Object.assign(new Error("请求格式无效"), { status: 400 });
  }
}

function createServer(jobs, token, configureSchedule) {
  return http.createServer(async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    }
    if (!authorize(req.headers.authorization, token)) return reply(401, { error: "更新器认证失败" });
    try {
      switch (`${req.method} ${req.url}`) {
        case "GET /status":
          return reply(200, await jobs.getStatus());
        case "PUT /settings": {
          const settings = await jobs.setCheckSettings(await readJson(req));
          configureSchedule(settings);
          return reply(200, settings);
        }
        case "POST /check":
          await jobs.check({ prefetch: false });
          return reply(200, await jobs.getStatus());
        case "POST /deploy":
          return reply(202, await jobs.submitUpgrade(await readJson(req)));
        case "POST /recover":
          if (req.socket.remoteAddress !== "::ffff:127.0.0.1" && req.socket.remoteAddress !== "127.0.0.1") {
            return reply(403, { error: "请从更新容器内重试恢复" });
          }
          await jobs.resumePendingJob((await readJson(req)).jobId || "invalid");
          return reply(202, { accepted: true });
        default:
          return reply(404, { error: "未找到更新操作" });
      }
    } catch (error) {
      const status = error.status || 503;
      return reply(status, { error: error.message, code: error.code });
    }
  });
}

async function start(env = process.env) {
  if (process.argv[2] === "recover") {
    const response = await fetch(`http://127.0.0.1:${port}/recover`, {
      method: "POST", headers: { authorization: `Bearer ${env.UPDATE_INTERNAL_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ jobId: process.argv[3] }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    console.log("已提交恢复任务");
    return;
  }
  const intervalMinutes = Number(env.UPDATE_CHECK_INTERVAL_MINUTES || 360);
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440 * 7 ||
      !env.UPDATE_INTERNAL_TOKEN || env.UPDATE_INTERNAL_TOKEN.length < 32) throw new Error("更新器设置无效");
  const docker = createDocker({ directory: env.UPDATE_DEPLOY_DIR, project: env.UPDATE_COMPOSE_PROJECT, database: env.POSTGRES_DB, user: env.POSTGRES_USER });
  const store = openState("/state/updates.json");
  const jobs = createJobs({
    store, docker, findRelease, intervalMinutes,
    backups: createBackupStore({ directory: "/backups", uploads: "/uploads", database: env.POSTGRES_DB, user: env.POSTGRES_USER, docker }),
    async maintenance(enabled) {
      if (enabled) await atomicWrite(marker, "maintenance\n");
      else await durableUnlink(marker);
    },
  });
  await jobs.resumePendingJob();
  let timer;
  function configureSchedule({ scheduledCheckEnabled }) {
    clearInterval(timer);
    if (scheduledCheckEnabled) {
      timer = setInterval(() => jobs.check({ prefetch: true, scheduled: true })
        .catch((error) => console.error("[updater] Scheduled check:", error.message)), intervalMinutes * 60000);
    }
  }
  configureSchedule(await store.read());
  createServer(jobs, env.UPDATE_INTERNAL_TOKEN, configureSchedule).listen(port, "0.0.0.0");
}

if (require.main === module) start().catch((error) => {
  console.error("[updater]", error.message);
  process.exitCode = 1;
});

module.exports = { createServer };
