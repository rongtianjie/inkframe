const test = require("node:test");
const assert = require("node:assert/strict");
const { createJobs, runRelay } = require("../updater/jobs");

const digest = "sha256:" + "a".repeat(64);
const updaterDigest = "sha256:" + "b".repeat(64);
const oldUpdaterDigest = "sha256:" + "c".repeat(64);

function setup({
  backupFails = false,
  imageFails = false,
  compatibility = "compatible",
  initial = {},
  withSelfUpdate = false,
  appUpdateNeeded = true,
  relayFails = false,
  currentUpdaterId = "old-updater",
  relayRunning = false,
} = {}) {
  let state = structuredClone(initial);
  let target;
  let imageConfig = 'services: {}\n';
  const actions = [];
  const deployment = {
    currentVersion: appUpdateNeeded ? "v1.0.0" : "v1.1.0",
    updaterVersion: withSelfUpdate ? "v1.0.0" : "v1.1.0",
    appDigest: appUpdateNeeded ? oldUpdaterDigest : digest,
    updaterDigest: withSelfUpdate ? oldUpdaterDigest : updaterDigest,
    appId: "app-1",
    imageRef: "old-ref",
    imageId: "old",
    updaterId: "updater-1",
    updaterImageRef: "old-updater-ref",
    updaterImageId: "old-updater",
    platform: "linux/amd64",
    postgresId: "pg-1",
  };
  const store = {
    read: async () => structuredClone(state),
    write: async (value) => { state = structuredClone(value); },
  };
  const docker = {
    inspectDeployment: async () => deployment,
    verifyDataResources: async () => {},
    readImageConfig: async () => imageConfig,
    restoreImageConfig: async (raw) => { actions.push("restore-image-config"); imageConfig = raw; },
    pull: async () => {
      actions.push("pull");
      return {
        imageId: "new",
        platform: deployment.platform,
        labels: {
          "org.opencontainers.image.version": "v1.1.0",
          "io.inkframe.upgrade.compatible-from": compatibility === "compatible" ? "v1.0.0" : "",
          "io.inkframe.upgrade.compatible-through": "v1.0.0",
        },
      };
    },
    ...(withSelfUpdate ? {
      pullUpdater: async () => {
        actions.push("pull-updater");
        return {
          imageId: "new-updater",
          platform: deployment.platform,
          labels: { "org.opencontainers.image.version": "v1.1.0" },
        };
      },
      launchRelay: async ({ jobId }) => {
        actions.push("launch-relay");
        return { relayContainerId: "relay-" + jobId.slice(0, 8), relayName: "relay" };
      },
      setUpdaterImage: async (ref) => { actions.push("set-updater-image:" + ref); },
      recreateUpdater: async () => {
        actions.push("recreate-updater");
        if (!relayFails) {
          deployment.updaterVersion = "v1.1.0";
          deployment.updaterDigest = updaterDigest;
          deployment.updaterImageId = "new-updater";
        }
      },
      waitUpdaterHealthy: async ({ expectedImageId }) => {
        if (relayFails && expectedImageId === "new-updater") throw new Error("new updater crashed");
        actions.push("updater-healthy:" + expectedImageId);
      },
      isContainerRunning: async () => relayRunning,
      inspectCurrentUpdater: async () => ({ id: "updater-cur", imageId: currentUpdaterId }),
    } : {}),
    setAppImage: async (ref) => { actions.push(ref === "old-ref" ? "old" : "switch"); target = ref; },
    stopApp: async () => actions.push("stop"),
    restartPreviousApp: async () => actions.push("restart old"),
    recreateApp: async () => actions.push("recreate"),
    waitAppHealthy: async ({ expectedImageId }) => {
      if (imageFails && expectedImageId === "new") throw new Error("new failed");
      actions.push(target === "old-ref" ? "old healthy" : "healthy");
    },
  };
  const releaseObj = {
    version: "v1.1.0",
    digest,
    ...(withSelfUpdate ? { updaterDigest, appUpdateNeeded, updaterUpdateNeeded: true } : {}),
    deployable: true,
  };
  const jobs = createJobs({
    store,
    findRelease: async () => releaseObj,
    docker,
    backups: {
      createBackup: async () => {
        actions.push("backup");
        if (backupFails) throw new Error("disk full");
        return { id: 1, files: { "db.dump": { bytes: 1024, sha256: "deadbeef" }, "uploads.tar.gz": { bytes: 2048, sha256: "cafebabe" } } };
      },
      restoreBackup: async () => actions.push("restore"),
    },
    maintenance: async (enabled) => actions.push(enabled ? "close" : "open"),
    intervalMinutes: 360,
  });
  return { jobs, actions, store, docker, getState: () => state };
}

test("manual check does not pull and scheduled prefetch does not deploy", async () => {
  const { jobs, actions } = setup();
  assert.equal((await jobs.getStatus()).scheduledCheckEnabled, false);
  await jobs.setCheckSettings({ scheduledCheckEnabled: true });
  await jobs.check({ prefetch: false });
  assert.deepEqual(actions, []);
  await jobs.check({ prefetch: true, scheduled: true });
  assert.deepEqual(actions, ["pull"]);
  await jobs.setCheckSettings({ scheduledCheckEnabled: false });
  await jobs.check({ prefetch: true, scheduled: true });
  assert.deepEqual(actions, ["pull"]);
});

test("backup failure restarts old app without switching the image", async () => {
  const { jobs, actions } = setup({ backupFails: true });
  await jobs.check({ prefetch: false });
  const body = { version: "v1.1.0", digest, baseline: "old", requestId: "one" };
  const first = await jobs.submitUpgrade(body);
  await jobs.waitForIdle();
  assert.deepEqual(await jobs.submitUpgrade(body), first);
  assert.deepEqual(actions, ["pull", "close", "stop", "backup", "close", "restart old", "healthy", "open"]);
  assert.equal((await jobs.getStatus()).job.phase, "failed");
});

test("failed boot restores backup and verifies old image before reopening", async () => {
  const { jobs, actions } = setup({ imageFails: true });
  await jobs.check({ prefetch: false });
  await jobs.submitUpgrade({ version: "v1.1.0", digest, baseline: "old", requestId: "one" });
  await jobs.waitForIdle();
  assert.deepEqual(actions, ["pull", "close", "stop", "backup", "switch", "recreate", "close", "stop", "restore", "old", "recreate", "old healthy", "open"]);
  assert.equal((await jobs.getStatus()).job.phase, "rolled_back");
});

test("unknown compatibility requires confirmation bound to the selected baseline and digest", async () => {
  const { jobs, actions } = setup({ compatibility: "unknown" });
  await jobs.check({ prefetch: false });
  const body = { version: "v1.1.0", digest, baseline: "old", requestId: "one" };
  await assert.rejects(jobs.submitUpgrade({ ...body, acknowledgeRisk: true }), { status: 409 });
  await jobs.submitUpgrade(body);
  await jobs.waitForIdle();
  assert.equal((await jobs.getStatus()).job.phase, "awaiting_confirmation");
  assert.deepEqual(actions, ["pull"]);
  await jobs.submitUpgrade({ ...body, acknowledgeRisk: true });
  await jobs.waitForIdle();
  assert.equal((await jobs.getStatus()).job.phase, "succeeded");
});

test("resuming a job interrupted during switching rolls back before reopening", async () => {
  const previous = { currentVersion: "v1.0.0", imageRef: "old-ref", imageId: "old" };
  const { jobs, actions } = setup({ initial: { job: {
    id: "interrupted", phase: "switching", maintenance: true, mayHaveWritten: true, previous, backup: { id: 1 },
  } } });
  await jobs.resumePendingJob();
  await jobs.waitForIdle();
  assert.deepEqual(actions, ["close", "stop", "restore", "old", "recreate", "old healthy", "open"]);
  assert.equal((await jobs.getStatus()).job.phase, "rolled_back");
});

test("resuming after successful verification only reopens the application", async () => {
  const previous = { imageId: "old" };
  const { jobs, actions } = setup({ initial: { job: { id: "interrupted", phase: "succeeded", maintenance: true, previous } } });
  await jobs.resumePendingJob();
  assert.deepEqual(actions, ["open"]);
});

test("rejects stale admin confirmation even when the candidate digest is unchanged", async () => {
  const { jobs, actions } = setup();
  await jobs.check({ prefetch: false });
  await assert.rejects(jobs.submitUpgrade({ version: "v1.1.0", digest, baseline: "stale", requestId: "drift" }), { status: 409 });
  assert.deepEqual(actions, []);
});

test("self-updates updater via relay before upgrading app and records steps and logs", async () => {
  const { jobs, actions, store, docker } = setup({ withSelfUpdate: true });
  await jobs.check({ prefetch: false });
  const { jobId } = await jobs.submitUpgrade({
    version: "v1.1.0", digest, updaterDigest, baseline: "old", updaterBaseline: "old-updater", requestId: "self-1",
  });
  await jobs.waitForIdle();
  let status = await jobs.getStatus();
  assert.equal(status.job.phase, "self_updating");
  assert.deepEqual(actions, ["pull", "pull-updater", "launch-relay"]);

  await runRelay({
    store,
    docker,
    jobId,
    notifyComplete: async (id) => {
      await jobs.completeSelfUpdate(id);
    },
  });
  await jobs.waitForIdle();
  status = await jobs.getStatus();
  assert.equal(status.job.phase, "succeeded");
  assert.equal(status.job.progress, 100);
  assert.equal(status.updaterVersion, "v1.1.0");
  assert.ok(status.job.steps.every((step) => step.status === "done"));
  assert.ok(status.job.logs.some((entry) => entry.message.includes("SHA-256 校验通过")));
  assert.deepEqual(actions, [
    "pull", "pull-updater", "launch-relay",
    "set-updater-image:docker.io/johnnyrong/inkframe-updater@" + updaterDigest,
    "recreate-updater", "updater-healthy:new-updater",
    "close", "stop", "backup", "switch", "recreate", "healthy", "open",
  ]);
});

test("rolls back updater automatically when relay fails health check without touching app", async () => {
  const { jobs, actions, store, docker } = setup({ withSelfUpdate: true, relayFails: true });
  await jobs.check({ prefetch: false });
  const { jobId } = await jobs.submitUpgrade({
    version: "v1.1.0", digest, updaterDigest, baseline: "old", updaterBaseline: "old-updater", requestId: "self-fail",
  });
  await jobs.waitForIdle();
  await assert.rejects(runRelay({
    store,
    docker,
    jobId,
    notifyComplete: async () => { throw new Error("should not complete"); },
  }));
  const status = await jobs.getStatus();
  assert.equal(status.job.phase, "failed");
  assert.match(status.job.error, /自动回滚/);
  assert.ok(!actions.includes("stop"));
  assert.ok(actions.includes("restore-image-config"));
  assert.ok(actions.includes("updater-healthy:old-updater"));
});

test("alignment-only upgrade updates updater without restarting app or entering maintenance", async () => {
  const { jobs, actions, store, docker } = setup({ withSelfUpdate: true, appUpdateNeeded: false });
  await jobs.check({ prefetch: false });
  const { jobId } = await jobs.submitUpgrade({
    version: "v1.1.0", digest, updaterDigest, baseline: "old", updaterBaseline: "old-updater", requestId: "align-1",
  });
  await jobs.waitForIdle();
  await runRelay({
    store,
    docker,
    jobId,
    notifyComplete: async (id) => jobs.completeSelfUpdate(id),
  });
  await jobs.waitForIdle();
  const status = await jobs.getStatus();
  assert.equal(status.job.phase, "succeeded");
  assert.deepEqual(status.job.steps.map((s) => s.key), ["prepare", "self_update"]);
  assert.ok(!actions.includes("close"));
  assert.ok(!actions.includes("stop"));
  assert.ok(!actions.includes("backup"));
});

test("handles interrupted self_updating job cleanly on startup", async () => {
  const baseJob = {
    id: "relay-lost",
    phase: "self_updating",
    version: "v1.1.0",
    digest,
    updaterDigest,
    updaterImageId: "new-updater",
    relayContainerId: "relay-123",
    appUpdateNeeded: true,
    previous: { currentVersion: "v1.0.0", imageRef: "old-ref", imageId: "old", postgresId: "pg-1" },
    steps: [{ key: "prepare", label: "准备", status: "done" }, { key: "self_update", label: "更新更新器", status: "in_progress" }, { key: "maintenance", label: "维护", status: "pending" }],
    logs: [],
  };

  const activeRelay = setup({ withSelfUpdate: true, relayRunning: true, initial: { job: baseJob } });
  await activeRelay.jobs.resumePendingJob();
  assert.equal((await activeRelay.jobs.getStatus()).job.phase, "self_updating");

  const alreadySwapped = setup({ withSelfUpdate: true, relayRunning: false, currentUpdaterId: "new-updater", initial: { job: baseJob } });
  await alreadySwapped.jobs.resumePendingJob();
  await alreadySwapped.jobs.waitForIdle();
  assert.equal((await alreadySwapped.jobs.getStatus()).job.phase, "succeeded");

  const abortedRelay = setup({ withSelfUpdate: true, relayRunning: false, currentUpdaterId: "old-updater", initial: { job: baseJob } });
  await abortedRelay.jobs.resumePendingJob();
  assert.equal((await abortedRelay.jobs.getStatus()).job.phase, "failed");
});
