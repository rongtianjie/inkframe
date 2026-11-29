const { execFile, spawn } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const { promisify } = require("node:util");
const path = require("node:path");
const { atomicWrite } = require("./state");
const { repository, updaterRepository, stableVersion, imageDigest } = require("./releases");

const execute = promisify(execFile);

function composeArgs(directory, project, args) {
  return [
    "--project-directory", directory, "--env-file", path.join(directory, ".env"), "-p", project,
    "--profile", "updates",
    "-f", path.join(directory, "docker-compose.hub.yml"),
    "-f", path.join(directory, "docker-compose.updater.yml"),
    "-f", path.join(directory, ".inkframe-update/image.yml"), ...args,
  ];
}

function verifyContainer(container, project, service, destination, name) {
  const labels = container.Config.Labels || {};
  if (labels["com.docker.compose.project"] !== project || labels["com.docker.compose.service"] !== service ||
      !container.Mounts.some((mount) => mount.Type === "volume" && mount.Destination === destination && mount.Name === name)) {
    throw new Error(`容器或数据卷不属于当前部署 (${service})`);
  }
  return container;
}

async function run(command, args, timeout = 120000) {
  try {
    return (await execute(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
  } catch {
    throw new Error(`${command} 操作失败 (${args[0]})`);
  }
}

function verifyDatabase(app, postgres, expected) {
  const value = (container, name) => container.Config.Env?.find((item) => item.startsWith(name + "="))?.slice(name.length + 1);
  let connection;
  try {
    connection = new URL(value(app, "DATABASE_URL"));
    if (connection.protocol === "postgresql:" && connection.hostname === "postgres" &&
        connection.port === "5432" && !connection.search && !connection.hash &&
        decodeURIComponent(connection.pathname.slice(1)) === expected.database &&
        decodeURIComponent(connection.username) === expected.user &&
        value(postgres, "POSTGRES_DB") === expected.database && value(postgres, "POSTGRES_USER") === expected.user) return;
  } catch {}
  throw new Error("数据库备份配置与当前应用或 PostgreSQL 容器不一致");
}

function parseImageOverride(raw) {
  const text = (raw || "").trim();
  if (!text) return { services: {} };
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const services = parsed.services && typeof parsed.services === "object" && !Array.isArray(parsed.services)
        ? parsed.services : {};
      return { services: { ...services } };
    }
  } catch {}
  const services = {};
  let section = null;
  let currentService = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^\s*/)[0].length;
    const trimmed = line.trim();
    if (indent === 0) {
      section = trimmed.startsWith("services:") ? "services" : null;
      currentService = null;
    } else if (section === "services" && indent === 2 && /^(app|updater):\s*$/.test(trimmed)) {
      currentService = trimmed.slice(0, -1);
      services[currentService] = {};
    } else if (section === "services" && currentService && indent >= 4 && trimmed.startsWith("image:")) {
      const val = trimmed.slice("image:".length).trim().replace(/^['"]|['"]$/g, "");
      if (val) services[currentService].image = val;
    }
  }
  return { services };
}

function mergeImageOverride(raw, updates) {
  const doc = parseImageOverride(raw);
  const services = { ...doc.services };
  for (const [name, image] of Object.entries(updates)) {
    if (image === undefined) continue;
    if (image === null) {
      delete services[name];
    } else {
      services[name] = { ...(services[name] || {}), image };
    }
  }
  return JSON.stringify({ services }) + "\n";
}

function buildRelayArgs(updaterContainer, { project, jobId, imageRef, env }) {
  const relayName = `${project}-updater-relay-${jobId.slice(0, 8)}`;
  const args = [
    "run", "-d", "--rm",
    "--name", relayName,
    "--label", `com.docker.compose.project=${project}`,
    "--label", "io.inkframe.role=updater-relay",
  ];
  for (const mount of updaterContainer.Mounts || []) {
    const src = mount.Type === "volume" ? mount.Name : mount.Source;
    if (!src || !mount.Destination) continue;
    args.push("-v", `${src}:${mount.Destination}${mount.RW ? "" : ":ro"}`);
  }
  const networks = Object.keys(updaterContainer.NetworkSettings?.Networks || {});
  const primaryNetwork = networks.find((name) => name.endsWith("_updates")) || networks[0];
  if (primaryNetwork) args.push("--network", primaryNetwork);
  const passEnv = [
    "UPDATE_DEPLOY_DIR",
    "UPDATE_COMPOSE_PROJECT",
    "UPDATE_INTERNAL_TOKEN",
    "POSTGRES_DB",
    "POSTGRES_USER",
    "UPDATE_IMAGE_REPOSITORY",
    "UPDATE_UPDATER_REPOSITORY",
  ];
  for (const key of passEnv) {
    if (env[key]) args.push("-e", `${key}=${env[key]}`);
  }
  args.push(imageRef, "node", "updater/server.js", "relay", jobId);
  return { relayName, args };
}

function createDocker({
  directory,
  project,
  database,
  user,
  imageRepository = repository,
  updaterImageRepository = updaterRepository,
}) {
  if (!path.isAbsolute(directory) || directory === "/" || !/^[a-z0-9][a-z0-9_-]*$/.test(project)) {
    throw new Error("更新器需要绝对部署目录和有效的 Compose 项目名");
  }
  const appRepoName = imageRepository.replace(/^docker\.io\//, "");
  const updaterRepoName = updaterImageRepository.replace(/^docker\.io\//, "");
  const isRepoDigestFor = (repoName) => (value) => {
    const [name, digest] = value.replace(/^docker\.io\//, "").split("@");
    return name === repoName && imageDigest.test(digest);
  };
  const isAppRepoDigest = isRepoDigestFor(appRepoName);
  const isUpdaterRepoDigest = isRepoDigestFor(updaterRepoName);

  const compose = (args, timeout) => run("docker", ["compose", ...composeArgs(directory, project, args)], timeout);
  const inspect = async (kind, id) => JSON.parse(await run("docker", [kind, "inspect", id]))[0];
  async function service(name, allowMissing = false) {
    const id = await compose(["ps", "-a", "-q", name]);
    if (!id && allowMissing) return null;
    if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error(`需要恰好一个 ${name} 容器`);
    return inspect("container", id);
  }

  async function checkDataResources() {
    const postgres = verifyContainer(await service("postgres"), project, "postgres", "/var/lib/postgresql/data", project + "_pgdata");
    const updater = verifyContainer(await inspect("container", process.env.HOSTNAME), project, "updater", "/uploads", project + "_uploads");
    if (!updater.Mounts.some((mount) => mount.Name === project + "_update_control" && mount.Destination === "/control" && mount.RW)) {
      throw new Error("更新器未挂载正确的维护状态卷");
    }
    if (!postgres.State.Running) throw new Error("PostgreSQL 未运行");
    return { postgres, updater };
  }

  function verifyAppMaintenance(app) {
    if (!app.Config.Env?.includes("INKFRAME_MAINTENANCE_FILE=/inkframe-update/maintenance") ||
        !app.Mounts.some((mount) => mount.Name === project + "_update_control" && mount.Destination === "/inkframe-update" && !mount.RW)) {
      throw new Error("应用未启用共享维护状态");
    }
  }

  async function inspectDeployment() {
    const app = verifyContainer(await service("app"), project, "app", "/app/uploads", project + "_uploads");
    const { postgres, updater } = await checkDataResources();
    verifyDatabase(app, postgres, { database, user });
    const image = await inspect("image", app.Image);
    const label = image.Config.Labels?.["org.opencontainers.image.version"];
    const configured = app.Config.Image.replace(/^docker\.io\//, "");
    const tagPrefix = appRepoName + ":";
    const configuredTag = configured.startsWith(tagPrefix) ? configured.slice(tagPrefix.length).split("@")[0] : null;
    const currentVersion = stableVersion.test(label) ? label : configuredTag;
    const repoDigest = isAppRepoDigest(configured) && image.RepoDigests?.some((value) => value.replace(/^docker\.io\//, "") === configured)
      ? configured : image.RepoDigests?.find(isAppRepoDigest);
    if ((!configuredTag && !isAppRepoDigest(configured)) || !stableVersion.test(currentVersion) || !repoDigest) {
      throw new Error("无法确认当前 Hub 镜像版本和摘要");
    }
    verifyAppMaintenance(app);

    const updaterImage = await inspect("image", updater.Image);
    const updaterLabel = updaterImage.Config.Labels?.["org.opencontainers.image.version"];
    const updaterConfigured = updater.Config.Image.replace(/^docker\.io\//, "");
    const updaterTagPrefix = updaterRepoName + ":";
    const updaterConfiguredTag = updaterConfigured.startsWith(updaterTagPrefix)
      ? updaterConfigured.slice(updaterTagPrefix.length).split("@")[0] : null;
    const updaterVersion = stableVersion.test(updaterLabel)
      ? updaterLabel
      : (stableVersion.test(updaterConfiguredTag) ? updaterConfiguredTag : null);
    const updaterRepoDigest = isUpdaterRepoDigest(updaterConfigured) &&
      updaterImage.RepoDigests?.some((value) => value.replace(/^docker\.io\//, "") === updaterConfigured)
      ? updaterConfigured
      : updaterImage.RepoDigests?.find(isUpdaterRepoDigest);
    const updaterDigest = updaterRepoDigest ? updaterRepoDigest.split("@")[1] : null;
    const updaterImageRef = updaterDigest ? `${updaterImageRepository}@${updaterDigest}` : updater.Config.Image;

    return {
      currentVersion,
      updaterVersion,
      appId: app.Id,
      imageId: app.Image,
      imageRef: `${imageRepository}@${repoDigest.split("@")[1]}`,
      appDigest: repoDigest.split("@")[1],
      updaterId: updater.Id,
      updaterImageId: updater.Image,
      updaterImageRef,
      updaterDigest,
      platform: `${image.Os}/${image.Architecture}`,
      postgresId: postgres.Id,
      database,
      user,
      uploadsVolume: project + "_uploads",
      project,
    };
  }

  const imageFile = path.join(directory, ".inkframe-update/image.yml");

  async function readImageConfig() {
    try {
      return await readFile(imageFile, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return "services: {}\n";
      throw error;
    }
  }

  async function writeImageOverride(updates) {
    const existing = await readImageConfig();
    const next = mergeImageOverride(existing, updates);
    await atomicWrite(imageFile, next);
    await compose(["config", "--quiet"]);
  }

  async function pullImage(digest, targetRepo) {
    if (!imageDigest.test(digest)) throw new Error("镜像摘要无效");
    const ref = `${targetRepo}@${digest}`;
    let image = await inspect("image", ref).catch(() => null);
    if (!image) {
      await run("docker", ["pull", ref], 900000);
      image = await inspect("image", ref);
    }
    return { imageId: image.Id, labels: image.Config.Labels || {}, platform: `${image.Os}/${image.Architecture}` };
  }

  return {
    inspectDeployment,
    readImageConfig,
    async restoreImageConfig(raw) {
      await atomicWrite(imageFile, raw || "services: {}\n");
      await compose(["config", "--quiet"]);
    },
    async verifyDataResources(deployment) {
      const { postgres } = await checkDataResources();
      if (deployment.project !== project || deployment.uploadsVolume !== project + "_uploads" ||
          postgres.Id !== deployment.postgresId) throw new Error("应用数据卷或数据库容器已变更");
    },
    pull(digest) {
      return pullImage(digest, imageRepository);
    },
    pullUpdater(digest) {
      return pullImage(digest, updaterImageRepository);
    },
    async setAppImage(ref) {
      if (!isAppRepoDigest(ref)) throw new Error("镜像引用超出允许范围");
      await writeImageOverride({ app: ref });
    },
    async setUpdaterImage(ref) {
      if (!isUpdaterRepoDigest(ref)) throw new Error("更新器镜像引用超出允许范围");
      await writeImageOverride({ updater: ref });
    },
    async stopApp() {
      if (!await service("app", true)) return;
      await compose(["stop", "-t", "30", "app"]);
      if ((await service("app", true))?.State.Running) throw new Error("应用尚未停止");
    },
    async restartPreviousApp(previous) {
      const app = verifyContainer(await service("app"), project, "app", "/app/uploads", project + "_uploads");
      if (app.Id !== previous.appId || app.Image !== previous.imageId) throw new Error("升级前的应用容器已变更");
      if (!app.State.Running) await run("docker", ["start", app.Id]);
    },
    recreateApp() {
      return compose(["up", "-d", "--no-deps", "--pull", "never", "app"]);
    },
    recreateUpdater() {
      return compose(["up", "-d", "--no-deps", "--pull", "never", "updater"]);
    },
    async waitAppHealthy({ expectedImageId, timeoutMs = 120000 }) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const app = verifyContainer(await service("app"), project, "app", "/app/uploads", project + "_uploads");
        if (app.Image !== expectedImageId) throw new Error("运行镜像与更新任务不符");
        verifyAppMaintenance(app);
        if (app.State.Health?.Status === "healthy") {
          await run("docker", ["exec", app.Id, "node", "-e",
            'fetch(`http://127.0.0.1:${process.env.PORT || 3100}/`, { signal: AbortSignal.timeout(3000) }).then(r => { if (r.status !== 503) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })']);
          return;
        }
        if (app.State.Health?.Status === "unhealthy" || ["dead", "exited", "restarting"].includes(app.State.Status)) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error("应用未通过健康检查");
    },
    async waitUpdaterHealthy({ expectedImageId, timeoutMs = 90000 }) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const updater = await service("updater", true);
        if (updater) {
          verifyContainer(updater, project, "updater", "/uploads", project + "_uploads");
          if (expectedImageId && updater.Image !== expectedImageId) {
            throw new Error("更新器运行镜像与任务目标不符");
          }
          if (["dead", "exited", "restarting"].includes(updater.State.Status)) break;
          if (updater.State.Running && (!updater.State.Health || updater.State.Health.Status === "healthy")) {
            const ok = await fetch("http://updater:3579/health", { signal: AbortSignal.timeout(3000) })
              .then((res) => res.ok)
              .catch(() => false);
            if (ok) return;
          }
          if (updater.State.Health?.Status === "unhealthy") break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error("更新器未通过健康检查");
    },
    async launchRelay({ jobId, updaterImageRef }) {
      if (!isUpdaterRepoDigest(updaterImageRef)) throw new Error("接力容器镜像引用无效");
      const updater = verifyContainer(await inspect("container", process.env.HOSTNAME), project, "updater", "/uploads", project + "_uploads");
      const { relayName, args } = buildRelayArgs(updater, { project, jobId, imageRef: updaterImageRef, env: process.env });
      await run("docker", ["rm", "-f", relayName]).catch(() => {});
      const relayContainerId = await run("docker", args, 30000);
      return { relayContainerId, relayName };
    },
    async inspectCurrentUpdater() {
      const updater = verifyContainer(await inspect("container", process.env.HOSTNAME), project, "updater", "/uploads", project + "_uploads");
      return { id: updater.Id, imageId: updater.Image };
    },
    async isContainerRunning(id) {
      if (!id || !/^[a-zA-Z0-9_.-]{4,128}$/.test(id)) return false;
      try {
        const running = await run("docker", ["inspect", "-f", "{{.State.Running}}", id], 10000);
        return running === "true";
      } catch {
        return false;
      }
    },
    postgresCommand(id, command, args) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("数据库容器 ID 无效");
      return spawn("docker", ["exec", "-i", id, command, ...args], { stdio: ["pipe", "pipe", "ignore"] });
    },
  };
}

module.exports = {
  createDocker,
  composeArgs,
  verifyContainer,
  verifyDatabase,
  parseImageOverride,
  mergeImageOverride,
  buildRelayArgs,
};
