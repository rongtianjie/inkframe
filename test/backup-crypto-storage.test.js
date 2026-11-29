const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

const { encryptSecret, decryptSecret } = require("../src/utils/crypto");
const { createS3Client, parseS3ListXml } = require("../src/utils/storage/s3");
const { createWebdavClient, parseWebdavPropfindXml } = require("../src/utils/storage/webdav");
const { createBackupRouter } = require("../src/routes/backup");

test("encryptSecret and decryptSecret roundtrip and reject tampering or wrong secret", () => {
  const cipher = encryptSecret("super-secret-key", "session-secret-a");
  assert.ok(cipher.startsWith("v1:"));
  assert.notEqual(cipher.includes("super-secret-key"), true);
  assert.equal(decryptSecret(cipher, "session-secret-a"), "super-secret-key");
  assert.throws(() => decryptSecret(cipher, "session-secret-b"));

  const tampered = cipher.slice(0, -2) + (cipher.endsWith("00") ? "ff" : "00");
  assert.throws(() => decryptSecret(tampered, "session-secret-a"));
});

test("S3 client signs requests, parses XML listings, and handles upload/list/download/delete", async (t) => {
  const store = new Map();
  let lastAuthHeader = "";
  const server = http.createServer(async (req, res) => {
    lastAuthHeader = req.headers.authorization || "";
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);

    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") || "";
      const entries = Array.from(store.entries())
        .filter(([k]) => k.startsWith(prefix))
        .map(
          ([k, buf]) => `
            <Contents>
              <Key>${k}</Key>
              <LastModified>2026-11-29T10:00:00.000Z</LastModified>
              <ETag>"abc"</ETag>
              <Size>${buf.length}</Size>
            </Contents>`
        )
        .join("");
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${entries}</ListBucketResult>`);
      return;
    }

    const key = url.pathname.replace(/^\/my-bucket\//, "");
    if (req.method === "PUT") {
      store.set(key, body);
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === "GET") {
      const data = store.get(key);
      if (!data) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(data);
      return;
    }
    if (req.method === "DELETE") {
      store.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(405).end();
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const workDir = await mkdtemp(path.join(tmpdir(), "s3-client-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const s3 = createS3Client({
    endpoint: `http://127.0.0.1:${server.address().port}`,
    region: "auto",
    bucket: "my-bucket",
    accessKeyId: "AKIA123",
    secretAccessKey: "SECRET456",
    prefix: "backups/",
    forcePathStyle: true,
  });

  await s3.testConnection();
  assert.match(lastAuthHeader, /^AWS4-HMAC-SHA256 Credential=AKIA123\//);

  const srcZip = path.join(workDir, "sample.zip");
  await writeFile(srcZip, Buffer.from("PK\x03\x04hello-s3"));
  const uploaded = await s3.uploadFile("inkframe-backup-v2-1.zip", srcZip);
  assert.equal(uploaded.remoteKey, "backups/inkframe-backup-v2-1.zip");

  const list = await s3.listBackups();
  assert.equal(list.length, 1);
  assert.equal(list[0].filename, "inkframe-backup-v2-1.zip");
  assert.equal(list[0].sizeBytes, 12);

  const dlPath = path.join(workDir, "downloaded.zip");
  await s3.downloadFile(list[0].remoteKey, dlPath);
  assert.equal((await readFile(dlPath)).toString(), "PK\x03\x04hello-s3");

  await s3.deleteFile(list[0].remoteKey);
  assert.equal((await s3.listBackups()).length, 0);

  const parsed = parseS3ListXml(
    `<ListBucketResult><Contents><Key>a/b&amp;c.zip</Key><Size>42</Size></Contents><IsTruncated>false</IsTruncated></ListBucketResult>`
  );
  assert.equal(parsed.items[0].key, "a/b&c.zip");
  assert.equal(parsed.items[0].size, 42);
});

test("WebDAV client creates nested directories, uploads, lists, downloads, and deletes backups", async (t) => {
  const files = new Map();
  const mkcols = [];
  const server = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || "";
    if (auth !== `Basic ${Buffer.from("alice:pass123").toString("base64")}`) {
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);

    if (req.method === "MKCOL") {
      mkcols.push(url.pathname);
      res.writeHead(201).end();
      return;
    }
    if (req.method === "PROPFIND") {
      const depth = req.headers.depth || "0";
      if (depth === "0") {
        res.writeHead(207, { "Content-Type": "application/xml" });
        res.end(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${url.pathname}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>`);
        return;
      }
      const itemsXml = Array.from(files.entries())
        .map(
          ([name, buf]) => `
            <d:response>
              <d:href>${url.pathname}${encodeURIComponent(name)}</d:href>
              <d:propstat><d:prop>
                <d:getcontentlength>${buf.length}</d:getcontentlength>
                <d:getlastmodified>Sun, 29 Nov 2026 10:00:00 GMT</d:getlastmodified>
                <d:resourcetype/>
              </d:prop></d:propstat>
            </d:response>`
        )
        .join("");
      res.writeHead(207, { "Content-Type": "application/xml" });
      res.end(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${url.pathname}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${itemsXml}</d:multistatus>`);
      return;
    }
    if (req.method === "PUT") {
      const name = decodeURIComponent(path.posix.basename(url.pathname));
      files.set(name, body);
      res.writeHead(201).end();
      return;
    }
    if (req.method === "GET") {
      const name = decodeURIComponent(path.posix.basename(url.pathname));
      const data = files.get(name);
      if (!data) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200).end(data);
      return;
    }
    if (req.method === "DELETE") {
      const name = decodeURIComponent(path.posix.basename(url.pathname));
      files.delete(name);
      res.writeHead(204).end();
      return;
    }
    res.writeHead(405).end();
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const workDir = await mkdtemp(path.join(tmpdir(), "webdav-client-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const dav = createWebdavClient({
    url: `http://127.0.0.1:${server.address().port}/dav`,
    username: "alice",
    password: "pass123",
    remotePath: "/blog/backups",
  });

  await dav.testConnection();
  assert.deepEqual(mkcols, ["/dav/blog/", "/dav/blog/backups/"]);

  const srcZip = path.join(workDir, "sample.zip");
  await writeFile(srcZip, Buffer.from("PK\x03\x04hello-dav"));
  await dav.uploadFile("inkframe-backup-v2-2.zip", srcZip);

  const list = await dav.listBackups();
  assert.equal(list.length, 1);
  assert.equal(list[0].filename, "inkframe-backup-v2-2.zip");

  const dlPath = path.join(workDir, "dav-dl.zip");
  await dav.downloadFile("inkframe-backup-v2-2.zip", dlPath);
  assert.equal((await readFile(dlPath)).toString(), "PK\x03\x04hello-dav");

  await dav.deleteFile("inkframe-backup-v2-2.zip");
  assert.equal((await dav.listBackups()).length, 0);

  const parsed = parseWebdavPropfindXml(
    `<multistatus><response><href>/dav/dir/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response><response><href>/dav/dir/test.zip</href><propstat><prop><getcontentlength>10</getcontentlength><resourcetype/></prop></propstat></response></multistatus>`,
    "/dav/dir/"
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].filename, "test.zip");
});

test("backup endpoints require an admin session and same-origin header", async (t) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = { id: 1, username: "admin", authType: req.headers["x-auth-type"] };
    next();
  });
  app.use(createBackupRouter({ origin: "https://blog.example" }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const base = `http://127.0.0.1:${server.address().port}/backups`;
  assert.equal(
    (
      await fetch(`${base}/status`, {
        headers: { "x-auth-type": "token" },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await fetch(`${base}/settings`, {
        method: "PUT",
        headers: {
          "x-auth-type": "session",
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ activeProtocol: "none" }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await fetch(`${base}/remote/restore`, {
        method: "POST",
        headers: {
          "x-auth-type": "session",
          origin: "https://blog.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ key: "a.zip", confirmText: "WRONG" }),
      })
    ).status,
    400
  );
});
