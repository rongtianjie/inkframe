const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { randomBytes } = require("node:crypto");
const { Client } = require("pg");

test("isolated PostgreSQL preserves publication, former addresses, and concurrent edits", {
  skip: !process.env.BLOG_TEST_DATABASE_URL,
}, async (t) => {
  const databaseUrl = new URL(process.env.BLOG_TEST_DATABASE_URL);
  const controller = new Client({ connectionString: databaseUrl.toString() });
  await controller.connect();
  const schema = `blog_test_${randomBytes(5).toString("hex")}`;
  await controller.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    await controller.query(`DROP SCHEMA ${schema} CASCADE`);
    await controller.end();
  });

  databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = databaseUrl.toString();
  process.env.ADMIN_USERNAME = "test-admin";
  process.env.ADMIN_PASSWORD = "isolated-test-password";
  process.env.COOKIE_SECURE = "false";
  process.env.UPLOAD_DIR = await mkdtemp(path.join(tmpdir(), "blog-uploads-"));
  t.after(() => rm(process.env.UPLOAD_DIR, { force: true, recursive: true }));

  const { createApp } = require("../src/server");
  const { migrate } = require("../src/db/migrate");
  const { seed } = require("../src/db/seed");
  const { pool } = require("../src/db/pool");
  t.after(() => pool.end());
  await migrate();
  await seed();
  const existing = (await pool.query("SELECT id, slug, published_at, content_md FROM posts ORDER BY id")).rows;
  assert.ok(existing.length > 0);
  await pool.query("ALTER TABLE posts DROP COLUMN first_published_at");
  await pool.query("DROP TABLE IF EXISTS schema_migrations, schema_meta");
  await migrate();
  await migrate();
  assert.deepEqual((await pool.query("SELECT id, slug, published_at, content_md FROM posts ORDER BY id")).rows, existing);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM posts WHERE first_published_at IS NULL")).rows[0].count, 0);

  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const write = async (method, route, body, status = 200) => {
    const response = await fetch(`${origin}/api/admin${route}`, {
      method, headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const output = await response.json();
    assert.equal(response.status, status, JSON.stringify(output));
    return output;
  };
  const read = (route) => fetch(origin + route, { redirect: "manual" });
  const { previewUrl: templatePreview } = await write("POST", "/settings/preview-link", { template: "minimal" });
  const previewResponse = await read(templatePreview);
  assert.match(await previewResponse.text(), /data-template="minimal"/);
  assert.equal(previewResponse.headers.get("x-robots-tag"), "noindex, nofollow");
  const iframePreview = await fetch(`${origin}/?preview_template=gallery`, { headers: { Cookie: cookie } });
  assert.match(await iframePreview.text(), /data-template="gallery"/);

  const oldFeatured = (await pool.query("SELECT id FROM posts WHERE status = 'published' AND is_featured")).rows[0].id;
  const { post: draft, links } = await write("POST", "/posts", {
    title: "Migration article", slug: "first", contentMd: "$$x^2$$ and $&", isFeatured: true,
    publishedAt: "2020-01-02T13:45:00.000Z",
  }, 201);
  assert.equal(draft.status, "draft");
  assert.equal((await read("/story/first")).status, 404);
  assert.equal((await read("/api/posts/first")).status, 404);
  const preview = await read(links.previewUrl);
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get("cache-control"), /no-store/);
  assert.equal((await pool.query("SELECT is_featured FROM posts WHERE id = $1", [oldFeatured])).rows[0].is_featured, true);

  const { post: renamedDraft } = await write("PATCH", `/posts/${draft.id}`, { slug: "unpublished-name" });
  assert.equal(renamedDraft.slug, "unpublished-name");
  const previousPreview = await read(links.previewUrl);
  assert.equal(previousPreview.status, 302);
  assert.match(previousPreview.headers.get("location"), /^\/story\/unpublished-name\?/);
  assert.equal((await read(previousPreview.headers.get("location"))).status, 200);
  const { post: restoredDraft } = await write("PATCH", `/posts/${draft.id}`, { slug: "first" });

  const id = draft.id;
  const { post: live } = await write("POST", `/posts/${id}/publish`, { expectedUpdatedAt: restoredDraft.updatedAt });
  assert.equal(live.publishedAt, "2020-01-02T13:45:00.000Z");
  assert.equal((await read("/story/unpublished-name")).status, 404);
  assert.equal((await pool.query("SELECT is_featured FROM posts WHERE id = $1", [oldFeatured])).rows[0].is_featured, false);
  await write("PATCH", `/posts/${id}`, { slug: "ignored" }, 409);
  await write("PUT", `/posts/${id}`, { slug: "ignored", renameSlug: true }, 409);
  await write("PATCH", `/posts/${id}`, { slug: "second", renameSlug: true });
  await write("PATCH", `/posts/${id}`, { slug: "third", renameSlug: true });
  const moved = await read("/story/first");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "/story/third");
  assert.equal(moved.headers.get("cache-control"), "no-cache");
  assert.equal((await (await read("/api/posts/second")).json()).post.id, id);
  const another = await write("POST", "/posts", { title: "Different article", slug: "first" }, 201);
  assert.notEqual(another.post.slug, "first");

  const { token } = await write("POST", "/tokens", { name: "CLI integration", preset: "editor" }, 201);
  const { FieldNotesClient } = require("../cli/lib/client");
  const { executeOperation } = require("../cli/lib/operations");
  const client = new FieldNotesClient({ url: origin, token });
  const filePath = path.join(process.env.UPLOAD_DIR, "local-post.md");
  await pool.query("UPDATE posts SET published_at = '2020-01-02T13:45:00.000456Z' WHERE id = $1", [id]);
  await executeOperation(client, "pull_markdown", { id, outputPath: filePath });
  await writeFile(filePath, (await readFile(filePath, "utf8")).replace("$$x^2$$ and $&", "CLI content"));
  await write("PATCH", `/posts/${id}`, { deck: "Web edit" });
  await assert.rejects(executeOperation(client, "push_markdown", { filePath }), { status: 409 });
  const { post: latest } = await client.getPost(id);
  assert.equal(latest.contentMd, "$$x^2$$ and $&");
  await executeOperation(client, "pull_markdown", { id, outputPath: filePath });
  await writeFile(filePath, (await readFile(filePath, "utf8")).replace("$$x^2$$ and $&", "CLI content"));
  const synced = await executeOperation(client, "push_markdown", { filePath, syncFrontmatter: true });
  assert.equal(synced.post.contentMd.trim(), "CLI content");
  assert.equal(synced.post.categoryId, null);

  const simultaneous = await Promise.all(["one", "two"].map((deck) =>
    fetch(`${origin}/api/admin/posts/${id}`, {
      method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ deck, expectedUpdatedAt: synced.post.updatedAt }),
    })
  ));
  assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 409]);
  const { post: withdrawn } = await write("POST", `/posts/${id}/unpublish`, {});
  assert.equal(withdrawn.publishedAt, live.publishedAt);
  const { rows: [stored] } = await pool.query("SELECT published_at::text AS published_at FROM posts WHERE id = $1", [id]);
  assert.match(stored.published_at, /\.000456\+/);
  assert.equal((await read("/story/first")).status, 404);
  assert.equal((await read("/story/third")).status, 404);
  assert.equal((await read(links.previewUrl)).status, 302);
  await write("POST", `/posts/${id}/publish`, {});
  const upload = new FormData();
  upload.set("file", new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" }), "shared.png");
  const uploadResponse = await fetch(`${origin}/api/admin/media?forDraft=true`, {
    method: "POST", headers: { Cookie: cookie }, body: upload,
  });
  assert.equal(uploadResponse.status, 201);
  const { file } = await uploadResponse.json();
  await write("PATCH", "/settings", { settings: { about: { avatarUrl: origin + file.url + "?v=1" } } });
  const { post: referencingPost } = await write("PATCH", `/posts/${id}`, {
    contentMd: `![shared](${file.url})`,
  });
  assert.equal(referencingPost.contentMd, `![shared](${file.url})`);
  assert.equal((await read(file.url)).status, 200);
  const blocked = await write("DELETE", `/media/${file.id}`, undefined, 409);
  assert.equal(blocked.references.some((entry) => entry.id === id), true);
  assert.equal(blocked.references.some((entry) => entry.field === "about.avatarUrl"), true);

  await write("DELETE", `/posts/${id}`);
  assert.equal((await read("/story/first")).status, 404);
  assert.equal((await read("/story/third")).status, 404);
  assert.equal((await read(links.previewUrl)).status, 404);
  await write("GET", `/posts/${id}`, undefined, 404);
  assert.equal((await write("GET", "/posts?trashed=true")).posts.some((post) => post.id === id), true);
  assert.equal((await write("GET", "/posts")).posts.some((post) => post.id === id), false);
  await write("PATCH", "/settings", { settings: { about: { avatarUrl: "" } } });
  assert.equal((await write("DELETE", `/media/${file.id}`, undefined, 409)).references[0].trashed, true);
  const { post: recovered } = await write("POST", `/posts/${id}/restore`, {});
  assert.equal(recovered.id, id);
  assert.equal(recovered.status, "published");
  assert.equal((await read("/story/first")).status, 301);
  assert.equal((await read("/story/third")).status, 200);
  await write("PATCH", `/posts/${id}`, { contentMd: "without image" });
  await write("DELETE", `/media/${file.id}`);
  assert.equal((await read(file.url)).status, 404);
});
