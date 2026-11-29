const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, writeFile, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawn } = require("node:child_process");
const { createBackupStore } = require("../updater/backup");

test("rejects damaged backups before restore and replaces the uploads tree", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "inkframe-backup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const uploads = join(root, "uploads");
  await mkdir(uploads);
  await writeFile(join(uploads, "existing.jpg"), "before");
  const calls = [];
  const backup = createBackupStore({
    directory: root, uploads, database: "blog", user: "blog",
    docker: { postgresCommand(_id, command) {
      calls.push(command);
      return spawn(command === "pg_dump" ? "printf" : "cat", command === "pg_dump" ? ["database-fixture"] : []);
    } },
  });
  const deployment = { postgresId: "a".repeat(64), uploadsVolume: "test_uploads" };
  const id = "cddf81bf-2e22-46d5-98d2-6ac49da33bdc";
  const manifest = await backup.createBackup({ jobId: id, deployment });
  await writeFile(join(uploads, "existing.jpg"), "after");
  await writeFile(join(uploads, "new.jpg"), "new");
  await backup.restoreBackup(manifest);
  assert.equal(await readFile(join(uploads, "existing.jpg"), "utf8"), "before");
  await assert.rejects(readFile(join(uploads, "new.jpg")), { code: "ENOENT" });
  const previousCalls = calls.length;
  await writeFile(join(root, id, "db.dump"), "damaged");
  await assert.rejects(backup.restoreBackup(manifest), /校验/);
  assert.equal(calls.length, previousCalls);
});
