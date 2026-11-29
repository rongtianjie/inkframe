const test = require("node:test");
const assert = require("node:assert/strict");
const { createJobs } = require("../updater/jobs");
const digest = "sha256:" + "a".repeat(64);
function setup({ backupFails = false, imageFails = false, compatibility = "compatible", initial = {} } = {}) {
  let state = initial;
  let target;
  const actions = [];
  const deployment = { currentVersion: "v1.0.0", imageRef: "old-ref", imageId: "old", platform: "linux/amd64" };
  const jobs = createJobs({
    store: { read: async () => structuredClone(state), write: async (value) => { state = structuredClone(value); } },
    findRelease: async () => ({ version: "v1.1.0", digest, deployable: true }),
    docker: { inspectDeployment: async () => deployment, verifyDataResources: async () => {},
      pull: async () => { actions.push("pull"); return { imageId: "new", platform: deployment.platform, labels: {
        "org.opencontainers.image.version": "v1.1.0",
        "io.inkframe.upgrade.compatible-from": compatibility === "compatible" ? "v1.0.0" : "",
        "io.inkframe.upgrade.compatible-through": "v1.0.0" } }; },
      setAppImage: async (ref) => { actions.push(ref === "old-ref" ? "old" : "switch"); target = ref; },
      stopApp: async () => actions.push("stop"), restartPreviousApp: async () => actions.push("restart old"), recreateApp: async () => actions.push("recreate"),
      waitAppHealthy: async ({ expectedImageId }) => {
        if (imageFails && expectedImageId === "new") throw new Error("new failed");
        actions.push(target === "old-ref" ? "old healthy" : "healthy");
      },
    },
    backups: {
      createBackup: async () => { actions.push("backup"); if (backupFails) throw new Error("disk full"); return { id: 1 }; },
      restoreBackup: async () => actions.push("restore"),
    },
    maintenance: async (enabled) => actions.push(enabled ? "close" : "open"),
    intervalMinutes: 360,
  });
  return { jobs, actions };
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
