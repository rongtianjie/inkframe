const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { loadMigrations, getLatestSchemaVersion } = require("../src/db/migrate");

test("loadMigrations loads repository migrations in sequential order", () => {
  const migrations = loadMigrations();
  assert.ok(migrations.length >= 2);
  assert.equal(migrations[0].version, 1);
  assert.equal(migrations[1].version, 2);
  assert.equal(getLatestSchemaVersion(), migrations[migrations.length - 1].version);
});

test("loadMigrations rejects gaps and duplicate version numbers", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "mig-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
  await writeFile(path.join(dir, "0003_gap.sql"), "SELECT 3;");
  assert.throws(() => loadMigrations(dir), /编号不连续/);

  await writeFile(path.join(dir, "0002_second.sql"), "SELECT 2;");
  assert.equal(loadMigrations(dir).length, 3);

  await writeFile(path.join(dir, "0002_dup.js"), "module.exports = async () => {};");
  assert.throws(() => loadMigrations(dir), /重复的迁移版本号/);
});
