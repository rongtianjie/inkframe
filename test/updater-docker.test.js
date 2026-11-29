const test = require("node:test");
const assert = require("node:assert/strict");
const { composeArgs, verifyContainer, verifyDatabase, mergeImageOverride, buildRelayArgs } = require("../updater/docker");

test("uses a fixed project, profile, and ordered Compose files", () => {
  assert.deepEqual(composeArgs("/srv/site", "ink", ["ps", "app"]), [
    "--project-directory", "/srv/site", "--env-file", "/srv/site/.env", "-p", "ink",
    "--profile", "updates",
    "-f", "/srv/site/docker-compose.hub.yml", "-f", "/srv/site/docker-compose.updater.yml",
    "-f", "/srv/site/.inkframe-update/image.yml", "ps", "app",
  ]);
});

test("rejects containers and volumes from another project", () => {
  const container = { Config: { Labels: { "com.docker.compose.project": "ink", "com.docker.compose.service": "app" } },
    Mounts: [{ Type: "volume", Name: "ink_uploads", Destination: "/app/uploads" }] };
  assert.equal(verifyContainer(container, "ink", "app", "/app/uploads", "ink_uploads"), container);
  assert.throws(() => verifyContainer(container, "other", "app", "/app/uploads", "ink_uploads"));
  assert.throws(() => verifyContainer(container, "ink", "app", "/app/uploads", "other_uploads"));
});

test("refuses a snapshot if updater database settings differ from the app", () => {
  const app = { Config: { Env: ["DATABASE_URL=postgresql://blog:password@postgres:5432/blog"] } };
  const postgres = { Config: { Env: ["POSTGRES_DB=blog", "POSTGRES_USER=blog"] } };
  assert.doesNotThrow(() => verifyDatabase(app, postgres, { database: "blog", user: "blog" }));
  assert.throws(() => verifyDatabase(app, postgres, { database: "other", user: "blog" }), /不一致/);
});

test("merges app and updater image digests without overwriting each other", () => {
  const appRef = "docker.io/johnnyrong/inkframe@sha256:" + "a".repeat(64);
  const updaterRef = "docker.io/johnnyrong/inkframe-updater@sha256:" + "b".repeat(64);
  const afterUpdater = JSON.parse(mergeImageOverride("services: {}\n", { updater: updaterRef }));
  assert.deepEqual(afterUpdater, { services: { updater: { image: updaterRef } } });
  const afterApp = JSON.parse(mergeImageOverride(JSON.stringify(afterUpdater), { app: appRef }));
  assert.deepEqual(afterApp, { services: { updater: { image: updaterRef }, app: { image: appRef } } });
});

test("builds isolated relay container arguments without impersonating the updater service", () => {
  const updater = {
    Mounts: [
      { Type: "bind", Source: "/var/run/docker.sock", Destination: "/var/run/docker.sock", RW: true },
      { Type: "bind", Source: "/opt/ink", Destination: "/opt/ink", RW: false },
      { Type: "volume", Name: "ink_update_state", Destination: "/state", RW: true },
    ],
    NetworkSettings: { Networks: { ink_updates: {} } },
  };
  const { relayName, args } = buildRelayArgs(updater, {
    project: "ink",
    jobId: "12345678-1234-1234-1234-1234567890ab",
    imageRef: "docker.io/johnnyrong/inkframe-updater@sha256:" + "c".repeat(64),
    env: { UPDATE_DEPLOY_DIR: "/opt/ink", UPDATE_COMPOSE_PROJECT: "ink", UPDATE_INTERNAL_TOKEN: "secret-token" },
  });
  assert.equal(relayName, "ink-updater-relay-12345678");
  assert.ok(args.includes("io.inkframe.role=updater-relay"));
  assert.ok(!args.includes("com.docker.compose.service=updater"));
  assert.ok(args.includes("/opt/ink:/opt/ink:ro"));
  assert.ok(args.includes("ink_update_state:/state"));
  assert.deepEqual(args.slice(-4), ["node", "updater/server.js", "relay", "12345678-1234-1234-1234-1234567890ab"]);
});
