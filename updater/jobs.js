const { randomUUID } = require("node:crypto");
const { repository, migrationCompatibility, imageDigest, stableVersion } = require("./releases");

const terminal = new Set(["succeeded", "failed", "rolled_back"]);

function problem(message, status = 409, code) {
  return Object.assign(new Error(message), { status, code });
}

function createJobs({ store, docker, backups, findRelease, maintenance, intervalMinutes, imageRepository = repository }) {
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
    const { currentVersion, platform, imageId } = deployment;
    const release = await findRelease({ currentVersion, platform });
    if (!release || state.release?.digest !== release.digest || state.baseline !== imageId) {
      state.prepared = null;
    }
    state.release = release;
    state.currentVersion = currentVersion;
    state.baseline = imageId;
    state.checkedAt = new Date().toISOString();
    state.checkError = null;
    return release;
  }
  async function prepare(state, deployment) {
    const image = await docker.pull(state.release.digest);
    if (image.platform !== deployment.platform || image.labels["org.opencontainers.image.version"] !== state.release.version) {
      throw problem("镜像的平台或版本标签与候选版本不一致");
    }
    state.prepared = { digest: state.release.digest, imageId: image.imageId, compatibility: migrationCompatibility(image.labels, deployment.currentVersion) };
    await store.write(state);
    return state.prepared;
  }
  async function openSite(state, job) {
    await maintenance(false);
    job.maintenance = false;
    await store.write(state);
  }
  async function rollback(state, job) {
    try {
      if (!job.maintenance) return await save(state, job, "failed");
      await save(state, job, "rolling_back", { recoveryError: null });
      await maintenance(true);
      if (job.mayHaveWritten) {
        await docker.stopApp();
        await docker.verifyDataResources(job.previous);
        await backups.restoreBackup(job.backup);
        await docker.setAppImage(job.previous.imageRef);
        await docker.recreateApp();
      } else {
        await docker.restartPreviousApp(job.previous);
      }
      await docker.waitAppHealthy({ expectedImageId: job.previous.imageId });
      state.currentVersion = job.previous.currentVersion;
      await save(state, job, job.mayHaveWritten ? "rolled_back" : "failed");
    } catch (error) {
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
      await save(state, job, "maintenance", { maintenance: true });
      await maintenance(true);
      await docker.stopApp();
      await save(state, job, "backup");
      const backup = await backups.createBackup({ jobId: job.id, deployment: job.previous });
      await save(state, job, "switching", { backup, mayHaveWritten: true });
      await docker.setAppImage(`${imageRepository}@${job.digest}`);
      await docker.recreateApp();
      await save(state, job, "verifying");
      await docker.waitAppHealthy({ expectedImageId: job.imageId });
      state.currentVersion = job.version;
      state.release = null;
      state.prepared = null;
      await save(state, job, "succeeded");
    } catch (error) {
      await save(state, job, job.phase, { error: error.message });
      await rollback(state, job);
      return;
    }
    await openSite(state, job);
  }
  async function prepareAndDeploy(state, job) {
    try {
      await save(state, job, "preparing");
      const deployment = await docker.inspectDeployment();
      const release = await discover(state, deployment);
      if (deployment.imageId !== job.previous.imageId || release?.version !== job.version ||
          release.digest !== job.digest || !release.deployable) {
        throw problem("候选镜像或当前版本已变化，请重新检查");
      }
      const prepared = await prepare(state, deployment);
      job.imageId = prepared.imageId;
      if (prepared.compatibility !== "compatible" && !job.acknowledgeRisk) {
        await save(state, job, "awaiting_confirmation", { compatibility: prepared.compatibility });
        return;
      }
    } catch (error) {
      await save(state, job, "failed", { error: error.message });
      return;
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
        enabled: true, busy: running, scheduledCheckEnabled: state.scheduledCheckEnabled === true, intervalMinutes,
        currentVersion: job?.maintenance ? state.currentVersion : current?.currentVersion ?? state.currentVersion ?? null,
        checkedAt: state.checkedAt ?? null, checkError: state.checkError ?? null,
        release: state.release ? { ...state.release, baseline: state.baseline } : null,
        prefetched: Boolean(state.prepared), compatibility: state.prepared?.compatibility ?? "unknown",
        job: job ? {
          id: job.id, phase: job.phase, version: job.version, digest: job.digest, baseline: job.previous.imageId, error: job.error,
          recoveryError: job.recoveryError, compatibility: job.compatibility,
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
    submitUpgrade({ version, digest, baseline, acknowledgeRisk, requestId }) {
      if (!stableVersion.test(version) || !imageDigest.test(digest) || typeof requestId !== "string" || !/^[\w-]{1,80}$/.test(requestId)) {
        throw problem("升级请求无效", 400);
      }
      return serialize(async () => {
        const state = await store.read();
        const existing = state.job;
        if (existing?.requestId === requestId) {
          if (existing.version !== version || existing.digest !== digest || existing.previous.imageId !== baseline) throw problem("重复请求与原任务不符");
          if (existing.phase === "awaiting_confirmation" && acknowledgeRisk === true) {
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
        if (baseline !== deployment.imageId || state.baseline !== deployment.imageId || release?.version !== version || release.digest !== digest || !release.deployable) {
          throw problem("候选镜像已变化或不可用，请重新检查");
        }
        const job = { id: randomUUID(), requestId, version, digest, previous: deployment };
        state.job = job;
        await save(state, job, "queued");
        launch(() => prepareAndDeploy(state, job));
        return { jobId: job.id };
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
        } else if (["queued", "preparing"].includes(job.phase) && !retryId) {
          launch(() => prepareAndDeploy(state, job));
        } else {
          launch(() => rollback(state, job));
        }
      });
    },
  };
}

module.exports = { createJobs };
