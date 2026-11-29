const { randomUUID } = require("node:crypto");
const { repository, updaterRepository, migrationCompatibility, imageDigest, stableVersion } = require("./releases");

const terminal = new Set(["succeeded", "failed", "rolled_back"]);
const MAX_LOGS = 100;

function problem(message, status = 409, code) {
  return Object.assign(new Error(message), { status, code });
}

function shortDigest(digest) {
  return typeof digest === "string" && digest.startsWith("sha256:") ? digest.slice(7, 19) : String(digest || "-");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildSteps({ selfUpdateNeeded, appUpdateNeeded }) {
  const steps = [{ key: "prepare", label: "准备并校验镜像", status: "pending" }];
  if (selfUpdateNeeded) {
    steps.push({ key: "self_update", label: "更新更新器（接力替换）", status: "pending" });
  }
  if (appUpdateNeeded) {
    steps.push(
      { key: "maintenance", label: "进入维护模式", status: "pending" },
      { key: "backup", label: "备份数据库与上传文件", status: "pending" },
      { key: "switch", label: "切换主应用镜像", status: "pending" },
      { key: "verify", label: "验证新版健康状态", status: "pending" },
      { key: "reopen", label: "解除维护模式", status: "pending" }
    );
  }
  return steps;
}

function appendLog(job, level, phase, message) {
  if (!Array.isArray(job.logs)) job.logs = [];
  job.logs.push({ ts: new Date().toISOString(), level, phase, message });
  if (job.logs.length > MAX_LOGS) {
    job.logs = job.logs.slice(-MAX_LOGS);
  }
}

function setStep(job, key, status, detail) {
  if (!Array.isArray(job.steps)) return;
  const step = job.steps.find((item) => item.key === key);
  if (!step) return;
  const now = new Date().toISOString();
  if (status === "in_progress" && !step.startedAt) step.startedAt = now;
  if (status === "done" || status === "failed" || status === "skipped") {
    if (!step.startedAt) step.startedAt = now;
    step.finishedAt = now;
  }
  step.status = status;
  if (detail !== undefined) step.detail = detail;
}

function ensureRollbackStep(job, status, detail) {
  if (!Array.isArray(job.steps)) job.steps = [];
  let step = job.steps.find((item) => item.key === "rollback");
  const now = new Date().toISOString();
  if (!step) {
    step = { key: "rollback", label: "回滚主应用与快照数据", status, startedAt: now };
    job.steps.push(step);
  }
  step.status = status;
  if (status === "done" || status === "failed") step.finishedAt = now;
  if (detail !== undefined) step.detail = detail;
}

function markActiveStepFailed(job, detail) {
  if (!Array.isArray(job.steps)) return;
  const active = job.steps.find((item) => item.status === "in_progress");
  if (active) setStep(job, active.key, "failed", detail);
}

function computeProgress(job) {
  if (!job) return 0;
  if (job.phase === "succeeded") return 100;
  const steps = Array.isArray(job.steps) ? job.steps.filter((item) => item.key !== "rollback") : [];
  if (!steps.length) return 0;
  let score = 0;
  for (const step of steps) {
    if (step.status === "done" || step.status === "skipped") score += 1;
    else if (step.status === "in_progress") score += 0.5;
  }
  return Math.min(100, Math.round((score / steps.length) * 100));
}

function createJobs({
  store,
  docker,
  backups,
  findRelease,
  maintenance,
  intervalMinutes,
  imageRepository = repository,
  updaterImageRepository = updaterRepository,
}) {
  let pending = Promise.resolve();
  let running = false;
  function serialize(work) {
    const operation = pending.then(work);
    pending = operation.catch(() => {});
    return operation;
  }
  function save(state, job, phase, values = {}) {
    Object.assign(job, values, { phase, updatedAt: new Date().toISOString() });
    return store.write(state);
  }
  async function discover(state, deployment) {
    const { currentVersion, updaterVersion, appDigest, updaterDigest, platform, imageId, updaterImageId } = deployment;
    const release = await findRelease({
      currentVersion,
      updaterVersion,
      currentAppDigest: appDigest,
      currentUpdaterDigest: updaterDigest,
      platform,
    });
    if (!release || state.release?.digest !== release.digest || state.release?.updaterDigest !== release.updaterDigest ||
        state.baseline !== imageId || (state.updaterBaseline ?? null) !== (updaterImageId ?? null)) {
      state.prepared = null;
    }
    state.release = release;
    state.currentVersion = currentVersion;
    state.updaterVersion = updaterVersion ?? null;
    state.baseline = imageId;
    state.updaterBaseline = updaterImageId ?? null;
    state.checkedAt = new Date().toISOString();
    state.checkError = null;
    return release;
  }
  async function prepare(state, deployment, job) {
    const release = state.release;
    const appUpdateNeeded = release.appUpdateNeeded !== false &&
      (!deployment.appDigest || release.digest !== deployment.appDigest);
    const selfUpdateNeeded = Boolean(
      release.updaterDigest &&
      release.updaterDigest !== deployment.updaterDigest &&
      typeof docker.pullUpdater === "function"
    );

    let appImage = null;
    if (appUpdateNeeded) {
      if (job) appendLog(job, "info", "preparing", `正在检查并拉取主应用镜像 ${release.version} (${shortDigest(release.digest)})`);
      appImage = await docker.pull(release.digest);
      if (appImage.platform !== deployment.platform || appImage.labels["org.opencontainers.image.version"] !== release.version) {
        throw problem("镜像的平台或版本标签与候选版本不一致");
      }
    } else if (job) {
      appendLog(job, "info", "preparing", `主应用已处于目标版本 ${deployment.currentVersion}，无需切换主应用镜像`);
    }

    let updaterImage = null;
    if (selfUpdateNeeded) {
      if (job) appendLog(job, "info", "preparing", `正在检查并拉取更新器镜像 ${release.version} (${shortDigest(release.updaterDigest)})`);
      updaterImage = await docker.pullUpdater(release.updaterDigest);
      const updaterLabel = updaterImage.labels["org.opencontainers.image.version"];
      if (updaterImage.platform !== deployment.platform || (stableVersion.test(updaterLabel) && updaterLabel !== release.version)) {
        throw problem("更新器镜像的平台或版本标签与候选版本不一致");
      }
    }

    const compatibility = appUpdateNeeded
      ? migrationCompatibility(appImage.labels, deployment.currentVersion)
      : "compatible";
    state.prepared = {
      digest: release.digest,
      updaterDigest: release.updaterDigest ?? null,
      imageId: appImage?.imageId ?? deployment.imageId,
      updaterImageId: updaterImage?.imageId ?? deployment.updaterImageId ?? null,
      compatibility,
      appUpdateNeeded,
      selfUpdateNeeded,
    };
    await store.write(state);
    return state.prepared;
  }
  async function openSite(state, job) {
    setStep(job, "reopen", "in_progress");
    await maintenance(false);
    job.maintenance = false;
    setStep(job, "reopen", "done", "站点已恢复正常访问");
    appendLog(job, "info", job.phase, "已解除维护模式，网站恢复正常访问");
    await store.write(state);
  }
  async function rollback(state, job) {
    try {
      if (!job.maintenance) return await save(state, job, "failed");
      ensureRollbackStep(job, "in_progress", "正在恢复维护前状态");
      appendLog(job, "warn", "rolling_back", "开始执行自动回滚以恢复升级前状态");
      await save(state, job, "rolling_back", { recoveryError: null });
      await maintenance(true);
      if (job.mayHaveWritten) {
        appendLog(job, "info", "rolling_back", "正在停止新版主应用容器");
        await docker.stopApp();
        await docker.verifyDataResources(job.previous);
        appendLog(job, "info", "rolling_back", "正在从升级前快照恢复数据库与上传文件");
        await backups.restoreBackup(job.backup);
        appendLog(job, "info", "rolling_back", "正在切回旧版主应用镜像并重建容器");
        await docker.setAppImage(job.previous.imageRef);
        await docker.recreateApp();
      } else {
        appendLog(job, "info", "rolling_back", "数据未发生变更，正在重新启动原主应用容器");
        await docker.restartPreviousApp(job.previous);
      }
      await docker.waitAppHealthy({ expectedImageId: job.previous.imageId });
      state.currentVersion = job.previous.currentVersion;
      ensureRollbackStep(job, "done", `已回滚至 ${job.previous.currentVersion}`);
      appendLog(job, "info", "rolling_back", `旧版主应用 (${job.previous.currentVersion}) 已恢复健康`);
      await save(state, job, job.mayHaveWritten ? "rolled_back" : "failed");
    } catch (error) {
      ensureRollbackStep(job, "failed", error.message);
      appendLog(job, "error", "recovery_required", `回滚失败，需要人工处理：${error.message}`);
      await save(state, job, "recovery_required", { recoveryError: error.message });
      console.error(`[updater] recovery_required job=${job.id}: ${error.message}`);
      return;
    }
    await openSite(state, job);
  }
  async function deploy(state, job) {
    try {
      const current = await docker.inspectDeployment();
      if (current.imageId !== job.previous.imageId || current.postgresId !== job.previous.postgresId) {
        throw new Error("部署在确认后已变更，请重新检查");
      }
      setStep(job, "maintenance", "in_progress");
      appendLog(job, "info", "maintenance", "正在开启维护模式并停止旧版主应用");
      await save(state, job, "maintenance", { maintenance: true });
      await maintenance(true);
      await docker.stopApp();
      setStep(job, "maintenance", "done", "旧版应用已停止写入");

      setStep(job, "backup", "in_progress");
      appendLog(job, "info", "backup", "正在备份 PostgreSQL 数据库与上传文件卷");
      await save(state, job, "backup");
      const backup = await backups.createBackup({ jobId: job.id, deployment: job.previous });
      const dbMeta = backup?.files?.["db.dump"];
      const uploadsMeta = backup?.files?.["uploads.tar.gz"];
      const backupDetail = dbMeta && uploadsMeta
        ? `数据库 ${formatBytes(dbMeta.bytes)} / 上传文件 ${formatBytes(uploadsMeta.bytes)}（SHA-256 校验通过）`
        : "备份与完整性校验通过";
      setStep(job, "backup", "done", backupDetail);
      appendLog(job, "info", "backup", `备份完成：${backupDetail}`);

      setStep(job, "switch", "in_progress");
      appendLog(job, "info", "switching", `正在将主应用切换至 ${job.version} (${shortDigest(job.digest)})`);
      await save(state, job, "switching", { backup, mayHaveWritten: true });
      await docker.setAppImage(`${imageRepository}@${job.digest}`);
      await docker.recreateApp();
      setStep(job, "switch", "done", `已创建 ${job.version} 容器`);

      setStep(job, "verify", "in_progress");
      appendLog(job, "info", "verifying", "正在等待新版主应用通过健康检查与数据库迁移");
      await save(state, job, "verifying");
      await docker.waitAppHealthy({ expectedImageId: job.imageId });
      setStep(job, "verify", "done", "健康检查与维护拦截验证通过");
      appendLog(job, "info", "verifying", `新版主应用 ${job.version} 已就绪`);

      state.currentVersion = job.version;
      state.release = null;
      state.prepared = null;
      await save(state, job, "succeeded");
    } catch (error) {
      markActiveStepFailed(job, error.message);
      appendLog(job, "error", job.phase, `升级失败：${error.message}`);
      await save(state, job, job.phase, { error: error.message });
      await rollback(state, job);
      return;
    }
    await openSite(state, job);
  }
  async function finishWithoutAppSwitch(state, job) {
    state.release = null;
    state.prepared = null;
    appendLog(job, "info", "succeeded", `更新器已对齐至 ${job.version}，主应用无需重启`);
    await save(state, job, "succeeded");
  }
  async function prepareAndDeploy(state, job) {
    try {
      if (!Array.isArray(job.steps) || !job.steps.length) {
        job.steps = buildSteps({ selfUpdateNeeded: job.selfUpdateNeeded, appUpdateNeeded: job.appUpdateNeeded !== false });
      }
      setStep(job, "prepare", "in_progress");
      appendLog(job, "info", "preparing", `开始执行升级任务 ${job.version}`);
      await save(state, job, "preparing");
      const deployment = await docker.inspectDeployment();
      const release = await discover(state, deployment);
      if (deployment.imageId !== job.previous.imageId || release?.version !== job.version ||
          release.digest !== job.digest || !release.deployable ||
          (job.updaterDigest && release.updaterDigest && release.updaterDigest !== job.updaterDigest)) {
        throw problem("候选镜像或当前版本已变化，请重新检查");
      }
      const prepared = await prepare(state, deployment, job);
      job.imageId = prepared.imageId;
      job.updaterImageId = prepared.updaterImageId;
      job.appUpdateNeeded = prepared.appUpdateNeeded;
      job.selfUpdateNeeded = prepared.selfUpdateNeeded;
      const prepareStep = job.steps.find((item) => item.key === "prepare");
      job.steps = buildSteps({
        selfUpdateNeeded: prepared.selfUpdateNeeded && typeof docker.launchRelay === "function",
        appUpdateNeeded: prepared.appUpdateNeeded,
      });
      if (prepareStep) {
        const currentPrepare = job.steps.find((item) => item.key === "prepare");
        if (currentPrepare) currentPrepare.startedAt = prepareStep.startedAt;
      }
      setStep(job, "prepare", "done", `兼容性：${prepared.compatibility}`);
      appendLog(job, "info", "preparing", `镜像准备完成，迁移兼容性判定：${prepared.compatibility}`);
      if (prepared.compatibility !== "compatible" && !job.acknowledgeRisk) {
        appendLog(job, "warn", "awaiting_confirmation", "存在迁移兼容性风险，等待管理员确认后继续");
        await save(state, job, "awaiting_confirmation", { compatibility: prepared.compatibility });
        return;
      }

      if (prepared.selfUpdateNeeded && typeof docker.launchRelay === "function") {
        setStep(job, "self_update", "in_progress", "正在启动接力容器替换更新器");
        appendLog(job, "info", "self_updating", "主应用保持在线，启动一次性接力容器执行 updater 自更新");
        job.previousImageConfig = typeof docker.readImageConfig === "function"
          ? await docker.readImageConfig() : undefined;
        await save(state, job, "self_updating");
        const { relayContainerId, relayName } = await docker.launchRelay({
          jobId: job.id,
          updaterImageRef: `${updaterImageRepository}@${job.updaterDigest}`,
        });
        appendLog(job, "info", "self_updating", `接力容器 ${relayName || shortDigest(relayContainerId)} 已启动，等待新更新器接管`);
        await save(state, job, "self_updating", { relayContainerId, relayName });
        return;
      }
    } catch (error) {
      markActiveStepFailed(job, error.message);
      appendLog(job, "error", "failed", error.message);
      await save(state, job, "failed", { error: error.message });
      return;
    }

    if (job.appUpdateNeeded === false) {
      return finishWithoutAppSwitch(state, job);
    }
    return deploy(state, job);
  }
  function launch(work) {
    running = true;
    serialize(async () => {
      try {
        await work();
      } catch (error) {
        console.error("[updater] Task interrupted:", error.message);
      } finally {
        running = false;
      }
    });
  }

  return {
    waitForIdle: () => pending,
    async getStatus() {
      const state = await store.read();
      const current = await docker.inspectDeployment().catch(() => null);
      const job = state.job;
      return {
        enabled: true,
        busy: running,
        scheduledCheckEnabled: state.scheduledCheckEnabled === true,
        intervalMinutes,
        currentVersion: job?.maintenance ? state.currentVersion : current?.currentVersion ?? state.currentVersion ?? null,
        updaterVersion: current?.updaterVersion ?? state.updaterVersion ?? null,
        updaterDigest: current?.updaterDigest ?? null,
        checkedAt: state.checkedAt ?? null,
        checkError: state.checkError ?? null,
        release: state.release ? {
          ...state.release,
          baseline: state.baseline,
          updaterBaseline: state.updaterBaseline ?? null,
        } : null,
        prefetched: Boolean(state.prepared),
        compatibility: state.prepared?.compatibility ?? "unknown",
        job: job ? {
          id: job.id,
          phase: job.phase,
          version: job.version,
          digest: job.digest,
          updaterDigest: job.updaterDigest ?? null,
          baseline: job.previous.imageId,
          updaterBaseline: job.previous.updaterImageId ?? null,
          appUpdateNeeded: job.appUpdateNeeded !== false,
          selfUpdateNeeded: Boolean(job.selfUpdateNeeded),
          progress: computeProgress(job),
          steps: job.steps || [],
          logs: job.logs || [],
          createdAt: job.createdAt,
          updatedAt: job.updatedAt,
          error: job.error,
          recoveryError: job.recoveryError,
          compatibility: job.compatibility,
          requestId: job.phase === "awaiting_confirmation" ? job.requestId : undefined,
        } : null,
      };
    },
    setCheckSettings({ scheduledCheckEnabled }) {
      if (typeof scheduledCheckEnabled !== "boolean") throw problem("定期检查设置无效", 400);
      return serialize(async () => {
        const state = await store.read();
        state.scheduledCheckEnabled = scheduledCheckEnabled;
        await store.write(state);
        return { scheduledCheckEnabled, intervalMinutes };
      });
    },
    check({ prefetch, scheduled = false }) {
      if (running) return Promise.reject(problem("有升级任务正在执行"));
      return serialize(async () => {
        const state = await store.read();
        if (scheduled && !state.scheduledCheckEnabled) return null;
        if (state.job && !terminal.has(state.job.phase) && state.job.phase !== "awaiting_confirmation") throw problem("请先完成当前升级或恢复");
        try {
          const deployment = await docker.inspectDeployment();
          const release = await discover(state, deployment);
          if (prefetch && release?.deployable) await prepare(state, deployment);
          await store.write(state);
          return release;
        } catch (error) {
          state.checkError = error.message;
          await store.write(state);
          throw error;
        }
      });
    },
    submitUpgrade({ version, digest, updaterDigest, baseline, updaterBaseline, acknowledgeRisk, requestId }) {
      if (!stableVersion.test(version) || !imageDigest.test(digest) ||
          (updaterDigest !== undefined && updaterDigest !== null && !imageDigest.test(updaterDigest)) ||
          typeof requestId !== "string" || !/^[\w-]{1,80}$/.test(requestId)) {
        throw problem("升级请求无效", 400);
      }
      return serialize(async () => {
        const state = await store.read();
        const existing = state.job;
        if (existing?.requestId === requestId) {
          if (existing.version !== version || existing.digest !== digest || existing.previous.imageId !== baseline) {
            throw problem("重复请求与原任务不符");
          }
          if (existing.phase === "awaiting_confirmation" && acknowledgeRisk === true) {
            appendLog(existing, "info", "queued", "管理员已确认迁移风险，恢复执行升级");
            await save(state, existing, "queued", { acknowledgeRisk: true });
            launch(() => prepareAndDeploy(state, existing));
          }
          return { jobId: existing.id };
        }
        if (running || (existing && !terminal.has(existing.phase) && existing.phase !== "awaiting_confirmation") ||
            existing?.maintenance) throw problem("请先完成当前升级或恢复");
        if (acknowledgeRisk === true) throw problem("风险确认已失效，请重新提交升级");
        const deployment = await docker.inspectDeployment();
        const release = state.release;
        if (baseline !== deployment.imageId || state.baseline !== deployment.imageId ||
            (updaterBaseline && deployment.updaterImageId && updaterBaseline !== deployment.updaterImageId) ||
            release?.version !== version || release.digest !== digest || !release.deployable ||
            (release.updaterDigest && updaterDigest && release.updaterDigest !== updaterDigest)) {
          throw problem("候选镜像已变化或不可用，请重新检查");
        }
        const appUpdateNeeded = release.appUpdateNeeded !== false &&
          (!deployment.appDigest || release.digest !== deployment.appDigest);
        const selfUpdateNeeded = Boolean(
          (updaterDigest || release.updaterDigest) &&
          (updaterDigest || release.updaterDigest) !== deployment.updaterDigest &&
          typeof docker.launchRelay === "function"
        );
        const job = {
          id: randomUUID(),
          requestId,
          version,
          digest,
          updaterDigest: updaterDigest ?? release.updaterDigest ?? null,
          previous: deployment,
          appUpdateNeeded,
          selfUpdateNeeded,
          steps: buildSteps({ selfUpdateNeeded, appUpdateNeeded }),
          logs: [],
          createdAt: new Date().toISOString(),
        };
        appendLog(job, "info", "queued", `已提交升级任务：目标版本 ${version}`);
        state.job = job;
        await save(state, job, "queued");
        launch(() => prepareAndDeploy(state, job));
        return { jobId: job.id };
      });
    },
    completeSelfUpdate(jobId) {
      if (typeof jobId !== "string" || !jobId) throw problem("接力任务参数无效", 400);
      return serialize(async () => {
        const state = await store.read();
        const job = state.job;
        if (!job || job.id !== jobId || job.phase !== "self_updating") {
          throw problem("没有匹配的待交接自更新任务", 409);
        }
        setStep(job, "self_update", "done", `更新器已升级至 ${job.version}`);
        state.updaterVersion = job.version;
        appendLog(job, "info", "self_updating", `新版 updater (${job.version}) 已接管任务`);
        if (job.appUpdateNeeded === false) {
          await finishWithoutAppSwitch(state, job);
          return { accepted: true, completed: true };
        }
        await save(state, job, "self_updating");
        launch(() => deploy(state, job));
        return { accepted: true, completed: false };
      });
    },
    async resumePendingJob(retryId) {
      if (running) throw problem("有升级任务正在执行");
      return serialize(async () => {
        const state = await store.read();
        const job = state.job;
        if (retryId && (job?.id !== retryId || job.phase !== "recovery_required")) throw problem("没有匹配的待恢复任务", 404);
        if (!job || (!retryId && ["recovery_required", "awaiting_confirmation"].includes(job.phase))) return;
        if (terminal.has(job.phase)) {
          if (job.maintenance) await openSite(state, job);
        } else if (job.phase === "self_updating" && !retryId) {
          const relayRunning = job.relayContainerId && typeof docker.isContainerRunning === "function"
            ? await docker.isContainerRunning(job.relayContainerId) : false;
          if (relayRunning) return;
          const currentUpdater = typeof docker.inspectCurrentUpdater === "function"
            ? await docker.inspectCurrentUpdater().catch(() => null) : null;
          if (currentUpdater?.imageId && job.updaterImageId && currentUpdater.imageId === job.updaterImageId) {
            setStep(job, "self_update", "done", `更新器已升级至 ${job.version}`);
            state.updaterVersion = job.version;
            appendLog(job, "info", "self_updating", "检测到更新器已完成替换，自动接管后续流程");
            if (job.appUpdateNeeded === false) {
              await finishWithoutAppSwitch(state, job);
            } else {
              launch(() => deploy(state, job));
            }
          } else {
            setStep(job, "self_update", "failed", "接力更新器意外中断");
            appendLog(job, "warn", "failed", "更新器自更新中断，已保留原版本");
            await save(state, job, "failed", { error: "更新器自更新中断，已保留原版本" });
          }
        } else if (["queued", "preparing"].includes(job.phase) && !retryId) {
          launch(() => prepareAndDeploy(state, job));
        } else {
          launch(() => rollback(state, job));
        }
      });
    },
  };
}

async function runRelay({ store, docker, jobId, notifyComplete, updaterImageRepository = updaterRepository }) {
  const state = await store.read();
  const job = state.job;
  if (!job || job.id !== jobId || job.phase !== "self_updating") {
    throw new Error("未找到匹配的待执行自更新任务");
  }
  const writeLog = async (level, message) => {
    appendLog(job, level, job.phase, message);
    job.updatedAt = new Date().toISOString();
    await store.write(state);
  };
  try {
    await writeLog("info", "接力容器已启动，正在更新更新器镜像覆盖配置");
    await docker.setUpdaterImage(`${updaterImageRepository}@${job.updaterDigest}`);
    await writeLog("info", "正在重建 updater 容器（主应用保持在线）");
    await docker.recreateUpdater();
    await writeLog("info", "正在等待新版 updater 通过健康检查");
    await docker.waitUpdaterHealthy({ expectedImageId: job.updaterImageId });
    await writeLog("info", "新版 updater 健康检查通过，正在交接任务");
    await notifyComplete(job.id);
  } catch (error) {
    await writeLog("error", `updater 自更新失败：${error.message}，开始自动回滚更新器`);
    try {
      if (job.previousImageConfig && typeof docker.restoreImageConfig === "function") {
        await docker.restoreImageConfig(job.previousImageConfig);
      } else if (job.previous?.updaterImageRef) {
        await docker.setUpdaterImage(job.previous.updaterImageRef);
      }
      await docker.recreateUpdater();
      await docker.waitUpdaterHealthy({ expectedImageId: job.previous?.updaterImageId });
      setStep(job, "self_update", "failed", error.message);
      job.phase = "failed";
      job.error = `更新器自更新失败并已自动回滚：${error.message}`;
      await writeLog("warn", "更新器已回滚至原版本，网站全程未受影响");
    } catch (rollbackError) {
      setStep(job, "self_update", "failed", rollbackError.message);
      job.phase = "failed";
      job.error = `更新器自更新及回滚均失败：${rollbackError.message}`;
      await writeLog("error", job.error);
    }
    throw error;
  }
}

module.exports = { createJobs, runRelay, buildSteps, computeProgress };
