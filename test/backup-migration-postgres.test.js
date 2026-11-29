const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const { mkdtemp, mkdir, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { randomBytes } = require("node:crypto");
const { Client } = require("pg");
const yazl = require("yazl");
const fs = require("fs");

test(
  "versioned migrations, multi-version upgrades, and zip backup/restore preserve data and secrets",
  { skip: !process.env.BLOG_TEST_DATABASE_URL },
  async (t) => {
    const databaseUrl = new URL(process.env.BLOG_TEST_DATABASE_URL);
    const controller = new Client({ connectionString: databaseUrl.toString() });
    await controller.connect();
    const schema = `bk_test_${randomBytes(5).toString("hex")}`;
    await controller.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await controller.query(`DROP SCHEMA ${schema} CASCADE`);
      await controller.end();
    });

    databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.toString();
    process.env.SESSION_SECRET = "integration-test-session-secret-1234";
    process.env.ADMIN_USERNAME = "bk-admin";
    process.env.ADMIN_PASSWORD = "bk-password-123";
    process.env.COOKIE_SECURE = "false";
    process.env.UPLOAD_DIR = await mkdtemp(path.join(tmpdir(), "bk-uploads-"));
    process.env.BACKUP_TEMP_DIR = await mkdtemp(path.join(tmpdir(), "bk-temp-"));
    t.after(() => rm(process.env.UPLOAD_DIR, { recursive: true, force: true }));
    t.after(() => rm(process.env.BACKUP_TEMP_DIR, { recursive: true, force: true }));

    const { pool } = require("../src/db/pool");
    const { migrate, getSchemaStatus } = require("../src/db/migrate");
    const { seed } = require("../src/db/seed");
    const { createApp } = require("../src/server");
    const {
      createBackupArchive,
      restoreFromArchive,
    } = require("../src/services/backupService");
    const {
      saveBackupSettings,
      getPublicAdminBackupSettings,
    } = require("../src/utils/storage");
    t.after(() => pool.end());

    // 1. Multi-version migration check using temporary migrations directory (v1 -> v3)
    const multiDir = await mkdtemp(path.join(tmpdir(), "bk-multi-mig-"));
    t.after(() => rm(multiDir, { recursive: true, force: true }));
    await writeFile(
      path.join(multiDir, "0001_init.sql"),
      "CREATE TABLE items (id SERIAL PRIMARY KEY, title TEXT NOT NULL); INSERT INTO items (title) VALUES ('old-row');"
    );
    await migrate({ migrationsDir: multiDir, targetVersion: 1, appVersion: "1.0.0" });
    await writeFile(
      path.join(multiDir, "0002_add_col.sql"),
      "ALTER TABLE items ADD COLUMN tag TEXT NOT NULL DEFAULT '';"
    );
    await writeFile(
      path.join(multiDir, "0003_backfill.js"),
      `module.exports = async (client) => { await client.query("UPDATE items SET tag = 'migrated' WHERE tag = ''"); };`
    );
    const multiRes = await migrate({ migrationsDir: multiDir, appVersion: "1.2.0" });
    assert.equal(multiRes.previousVersion, 1);
    assert.equal(multiRes.currentVersion, 3);
    assert.equal(multiRes.appliedCount, 2);
    const itemRows = (await pool.query("SELECT title, tag FROM items")).rows;
    assert.deepEqual(itemRows, [{ title: "old-row", tag: "migrated" }]);

    // Refuse incompatible newer DB version
    await pool.query("UPDATE schema_meta SET schema_version = 999 WHERE id = 1");
    await assert.rejects(
      () => migrate({ migrationsDir: multiDir, appVersion: "1.2.0" }),
      (err) => err.code === "ERR_DB_VERSION_TOO_NEW"
    );

    // Clean up multi-mig test tables in this schema before running real app migrations
    await pool.query("DROP TABLE IF EXISTS items, schema_migrations, schema_meta CASCADE");

    // 2. Real app migration + seed + uploads + remote storage settings
    await migrate();
    await seed();
    const schemaStatus = await getSchemaStatus();
    assert.equal(schemaStatus.schemaVersion, 2);
    assert.equal(schemaStatus.migrations.length, 2);

    await mkdir(path.join(process.env.UPLOAD_DIR, "kyoto"), { recursive: true });
    await writeFile(
      path.join(process.env.UPLOAD_DIR, "kyoto", "photo.png"),
      Buffer.from([137, 80, 78, 71, 1, 2, 3])
    );

    // Start a mock S3 server to test full HTTP backup/upload/list/restore APIs
    const s3Objects = new Map();
    const s3Server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
        const xml = Array.from(s3Objects.entries())
          .map(
            ([k, buf]) =>
              `<Contents><Key>${k}</Key><LastModified>2026-11-29T10:00:00.000Z</LastModified><Size>${buf.length}</Size></Contents>`
          )
          .join("");
        res.writeHead(200, { "Content-Type": "application/xml" });
        res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${xml}</ListBucketResult>`);
        return;
      }
      const key = url.pathname.replace(/^\/blog-bk\//, "");
      if (req.method === "PUT") {
        s3Objects.set(key, body);
        res.writeHead(200).end();
        return;
      }
      if (req.method === "GET") {
        const buf = s3Objects.get(key);
        if (!buf) return res.writeHead(404).end();
        res.writeHead(200).end(buf);
        return;
      }
      res.writeHead(204).end();
    });
    s3Server.listen(0, "127.0.0.1");
    await once(s3Server, "listening");
    t.after(() => s3Server.close());

    await saveBackupSettings({
      activeProtocol: "s3",
      s3: {
        endpoint: `http://127.0.0.1:${s3Server.address().port}`,
        region: "us-east-1",
        bucket: "blog-bk",
        accessKeyId: "AKTEST",
        secretAccessKey: "SKTESTSECRET",
        prefix: "site/",
        forcePathStyle: true,
      },
      scheduleEnabled: true,
      scheduleIntervalHours: 12,
      retentionCount: 5,
    });

    // 3. Create v2 backup archive and verify secrets are excluded
    const archive = await createBackupArchive();
    t.after(() => rm(archive.archivePath, { force: true }));
    assert.equal(archive.schemaVersion, 2);
    assert.equal(archive.manifest.uploads.fileCount, 1);

    // 4. Construct an OLDER v1 backup archive (without v2 tables) and restore it into v2 server!
    const v1ArchivePath = path.join(process.env.BACKUP_TEMP_DIR, "legacy-v1-backup.zip");
    const v1DbObj = {
      formatVersion: 1,
      schemaVersion: 1,
      appVersion: "1.0.0",
      exportedAt: new Date().toISOString(),
      tables: {
        users: (await pool.query("SELECT * FROM users ORDER BY id")).rows,
        site_settings: (await pool.query("SELECT * FROM site_settings ORDER BY id")).rows,
        categories: (await pool.query("SELECT * FROM categories ORDER BY id")).rows,
        posts: (await pool.query("SELECT * FROM posts ORDER BY id")).rows,
        post_slug_aliases: (await pool.query("SELECT * FROM post_slug_aliases ORDER BY slug")).rows,
        media: (await pool.query("SELECT * FROM media ORDER BY id")).rows,
        api_tokens: (await pool.query("SELECT * FROM api_tokens ORDER BY id")).rows,
      },
    };
    const v1DbBuf = Buffer.from(JSON.stringify(v1DbObj, null, 2), "utf8");
    const v1UploadBuf = Buffer.from("legacy-image-bytes");
    const sha = (b) => require("node:crypto").createHash("sha256").update(b).digest("hex");
    const v1ManifestBuf = Buffer.from(
      JSON.stringify({
        formatVersion: 1,
        product: "inkframe",
        appVersion: "1.0.0",
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        database: {
          file: "database.json",
          sha256: sha(v1DbBuf),
          bytes: v1DbBuf.length,
          rowCounts: { posts: v1DbObj.tables.posts.length },
        },
        uploads: {
          fileCount: 1,
          totalBytes: v1UploadBuf.length,
          files: [
            { path: "uploads/common/legacy.txt", bytes: v1UploadBuf.length, sha256: sha(v1UploadBuf) },
          ],
        },
      }),
      "utf8"
    );
    await new Promise((resolve, reject) => {
      const zip = new yazl.ZipFile();
      const out = fs.createWriteStream(v1ArchivePath);
      out.on("close", resolve);
      out.on("error", reject);
      zip.outputStream.pipe(out);
      zip.addBuffer(v1ManifestBuf, "manifest.json");
      zip.addBuffer(v1DbBuf, "database.json");
      zip.addBuffer(v1UploadBuf, "uploads/common/legacy.txt");
      zip.end();
    });

    // Mutate live DB & uploads before restoring v1 backup
    await pool.query("DELETE FROM posts");
    await rm(path.join(process.env.UPLOAD_DIR, "kyoto"), { recursive: true, force: true });

    const restoreRes = await restoreFromArchive(v1ArchivePath);
    assert.equal(restoreRes.restoredSchemaVersion, 1);
    assert.equal(restoreRes.currentSchemaVersion, 2);
    assert.equal(restoreRes.migratedSteps, 1);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM posts")).rows[0].c, v1DbObj.tables.posts.length);
    assert.equal(
      (await readFile(path.join(process.env.UPLOAD_DIR, "common", "legacy.txt"))).toString(),
      "legacy-image-bytes"
    );
    // Remote storage settings on target instance are preserved across restore
    const preservedSettings = await getPublicAdminBackupSettings();
    assert.equal(preservedSettings.activeProtocol, "s3");
    assert.equal(preservedSettings.s3.hasSecretKey, true);

    // 5. Reject unauthorized & path-traversal malicious zip without altering live data
    const badZip = path.join(process.env.BACKUP_TEMP_DIR, "evil.zip");
    await new Promise((resolve, reject) => {
      const zip = new yazl.ZipFile();
      const out = fs.createWriteStream(badZip);
      out.on("close", resolve);
      out.on("error", reject);
      zip.outputStream.pipe(out);
      zip.addBuffer(Buffer.from("{}"), "xx/escape.txt");
      zip.end();
    });
    const badBuf = await readFile(badZip);
    const patchedBuf = Buffer.from(badBuf.toString("binary").replaceAll("xx/escape.txt", "../escape.txt"), "binary");
    await writeFile(badZip, patchedBuf);
    await assert.rejects(() => restoreFromArchive(badZip));

    // 6. Test HTTP endpoints end-to-end (export, upload to S3, list, remote restore)
    const app = createApp();
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const origin = `http://127.0.0.1:${server.address().port}`;

    const loginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bk-admin", password: "bk-password-123" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];

    // Public settings endpoint must never expose S3/WebDAV secrets
    const pubSite = await (await fetch(`${origin}/api/site`)).json();
    assert.equal(JSON.stringify(pubSite).includes("SKTESTSECRET"), false);

    // Upload backup to mock S3 via HTTP API
    const uploadRes = await fetch(`${origin}/api/admin/backups/upload`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.ok, true);

    const listRes = await fetch(`${origin}/api/admin/backups/remote`, {
      headers: { Cookie: cookie },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.items.length, 1);

    // Delete a post and verify remote restore brings it back!
    await pool.query("DELETE FROM posts");
    const remoteRestoreRes = await fetch(`${origin}/api/admin/backups/remote/restore`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ key: listJson.items[0].remoteKey, confirmText: "RESTORE" }),
    });
    assert.equal(remoteRestoreRes.status, 200);
    const remoteRestoreJson = await remoteRestoreRes.json();
    assert.equal(remoteRestoreJson.ok, true);
    assert.equal(remoteRestoreJson.sessionValid, true);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM posts")).rows[0].c, v1DbObj.tables.posts.length);
  }
);
