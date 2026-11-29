const test = require("node:test");
const assert = require("node:assert/strict");
const { composeArgs, verifyContainer } = require("../updater/docker");
test("uses a fixed project and ordered Compose files", () => {
  assert.deepEqual(composeArgs("/srv/site", "ink", ["ps", "app"]), [
    "--project-directory", "/srv/site", "--env-file", "/srv/site/.env", "-p", "ink", "-f",
    "/srv/site/docker-compose.hub.yml", "-f", "/srv/site/docker-compose.updater.yml",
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
  const { verifyDatabase } = require("../updater/docker");
  const app = { Config: { Env: ["DATABASE_URL=postgresql://blog:password@postgres:5432/blog"] } };
  const postgres = { Config: { Env: ["POSTGRES_DB=blog", "POSTGRES_USER=blog"] } };
  assert.doesNotThrow(() => verifyDatabase(app, postgres, { database: "blog", user: "blog" }));
  assert.throws(() => verifyDatabase(app, postgres, { database: "other", user: "blog" }), /不一致/);
});
