const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { atomicWrite } = require("./state");
const { repository, stableVersion, imageDigest } = require("./releases");

const execute = promisify(execFile);

function composeArgs(directory, project, args) {
  return [
    "--project-directory", directory, "--env-file", path.join(directory, ".env"), "-p", project,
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

function createDocker({ directory, project, database, user, imageRepository = repository }) {
  if (!path.isAbsolute(directory) || directory === "/" || !/^[a-z0-9][a-z0-9_-]*$/.test(project)) {
    throw new Error("更新器需要绝对部署目录和有效的 Compose 项目名");
  }
  const repoName = imageRepository.replace(/^docker\.io\//, "");
  const isRepoDigest = (value) => {
    const [name, digest] = value.replace(/^docker\.io\//, "").split("@");
    return name === repoName && imageDigest.test(digest);
  };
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
    return postgres;
  }

  function verifyAppMaintenance(app) {
    if (!app.Config.Env?.includes("INKFRAME_MAINTENANCE_FILE=/inkframe-update/maintenance") ||
        !app.Mounts.some((mount) => mount.Name === project + "_update_control" && mount.Destination === "/inkframe-update" && !mount.RW)) {
      throw new Error("应用未启用共享维护状态");
    }
  }

  async function inspectDeployment() {
    const app = verifyContainer(await service("app"), project, "app", "/app/uploads", project + "_uploads");
    const postgres = await checkDataResources();
    verifyDatabase(app, postgres, { database, user });
    const image = await inspect("image", app.Image);
    const label = image.Config.Labels?.["org.opencontainers.image.version"];
    const configured = app.Config.Image.replace(/^docker\.io\//, "");
    const tagPrefix = repoName + ":";
    const configuredTag = configured.startsWith(tagPrefix) ? configured.slice(tagPrefix.length).split("@")[0] : null;
    const currentVersion = stableVersion.test(label) ? label : configuredTag;
    const repoDigest = isRepoDigest(configured) && image.RepoDigests?.some((value) => value.replace(/^docker\.io\//, "") === configured)
      ? configured : image.RepoDigests?.find(isRepoDigest);
    if ((!configuredTag && !isRepoDigest(configured)) || !stableVersion.test(currentVersion) || !repoDigest) {
      throw new Error("无法确认当前 Hub 镜像版本和摘要");
    }
    verifyAppMaintenance(app);
    return {
      currentVersion, appId: app.Id, imageId: app.Image, imageRef: `${imageRepository}@${repoDigest.split("@")[1]}`,
      platform: `${image.Os}/${image.Architecture}`, postgresId: postgres.Id, database, user,
      uploadsVolume: project + "_uploads", project,
    };
  }

  return {
    inspectDeployment,
    async verifyDataResources(deployment) {
      if (deployment.project !== project || deployment.uploadsVolume !== project + "_uploads" ||
          (await checkDataResources()).Id !== deployment.postgresId) throw new Error("应用数据卷或数据库容器已变更");
    },
    async pull(digest) {
      if (!imageDigest.test(digest)) throw new Error("镜像摘要无效");
      const ref = `${imageRepository}@${digest}`;
      let image = await inspect("image", ref).catch(() => null);
      if (!image) {
        await run("docker", ["pull", ref], 900000);
        image = await inspect("image", ref);
      }
      return { imageId: image.Id, labels: image.Config.Labels || {}, platform: `${image.Os}/${image.Architecture}` };
    },
    async setAppImage(ref) {
      if (!isRepoDigest(ref)) throw new Error("镜像引用超出允许范围");
      await atomicWrite(path.join(directory, ".inkframe-update/image.yml"), JSON.stringify({ services: { app: { image: ref } } }) + "\n");
      await compose(["config", "--quiet"]);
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
    postgresCommand(id, command, args) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("数据库容器 ID 无效");
      return spawn("docker", ["exec", "-i", id, command, ...args], { stdio: ["pipe", "pipe", "ignore"] });
    },
  };
}

module.exports = { createDocker, composeArgs, verifyContainer, verifyDatabase };
