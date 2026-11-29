const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { marked } = require("marked");
const TurndownService = require("turndown");
const db = require("../src/db/pool");
const admin = require("../src/routes/admin");
const { executeOperation } = require("../cli/lib/operations");

test("rich text conversion preserves GFM structures", () => {
  const { createConverter, restoreMarkdown, canEditRichText } = require("../public/admin/editor-markdown");
  const converter = createConverter(TurndownService);
  const input = "| Name | Value |\n| :--- | ---: |\n| one | two |\n\n- [x] Done\n- [ ] Next\n\n```js\nconst n = 1;\n```";
  const output = converter.turndown(marked.parse(input, { gfm: true }));
  assert.match(output, /\| :--- \| ---: \|/);
  assert.match(output, /- +\[x\] Done/);
  assert.match(output, /- +\[ \] Next/);
  assert.match(output, /```js\nconst n = 1;/);
  assert.equal(converter.turndown(marked.parse("~~struck~~")), "~~struck~~");
  assert.equal(restoreMarkdown("\r\n\r\nhello", "<p>hello</p>", "<p>hello</p>", converter), "\r\n\r\nhello");
  assert.equal(canEditRichText("| A |\n| --- |\n| <mark>hi</mark> |", marked), false);
  assert.equal(canEditRichText('```js title="example"\nlet x = 1;\n```', marked), false);
});

test("an unplanned draft date is not written into Markdown frontmatter", () => {
  const { parseFrontmatter, serializePostToMarkdown } = require("../cli/lib/markdown");
  const draft = {
    id: 1, status: "draft", firstPublishedAt: null, draftPublishDate: null,
    publishedAt: "2026-10-01T00:00:00.000Z", contentMd: "Draft",
  };
  assert.equal(parseFrontmatter(serializePostToMarkdown(draft)).data.publishedAt, undefined);
  draft.draftPublishDate = "2020-01-02T13:45:00.000Z";
  assert.equal(parseFrontmatter(serializePostToMarkdown(draft)).data.publishedAt, draft.draftPublishDate);
});

test("stale saves check the version under a database lock", async (t) => {
  const statements = [];
  const query = async (sql) => {
    statements.push(sql);
    return { rows: /SELECT \* FROM posts/.test(sql) ? [{ id: 1, updated_at: "2026-11-02T00:00:00Z" }] : [] };
  };
  t.mock.method(db, "query", query);
  t.mock.method(db.pool, "connect", async () => ({ query, release() {} }));
  const route = admin.stack.find(({ route }) => route?.path === "/posts/:id" && route.methods.patch).route;
  const handler = route.stack.at(-1).handle;
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ params: { id: "1" }, body: { expectedUpdatedAt: "2026-11-01T00:00:00Z" } }, res, error => { throw error; });
  assert.equal(res.code, 409);
  assert.ok(statements.some(sql => /FOR UPDATE/.test(sql)));
  assert.ok(!statements.some(sql => /UPDATE posts SET/.test(sql)));
});

test("Markdown push passes the pulled version to the update API", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = fs;
  const fileDir = mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "blog-cli-test-"));
  t.after(() => rmSync(fileDir, { recursive: true, force: true }));
  const filePath = require("node:path").join(fileDir, "post.md");
  writeFileSync(filePath, '---\nid: 1\ntitle: Old Draft\nupdatedAt: "2026-10-01T00:00:00.000Z"\n---\n\nPost');
  let patch;
  const client = {
    getPost: async () => ({ post: { updatedAt: "2026-10-01T00:00:00.000Z" } }),
    patchPost: async (id, body) => { patch = body; return { post: { id } }; },
  };
  await executeOperation(client, "push_markdown", { filePath });
  assert.equal(patch.expectedUpdatedAt, "2026-10-01T00:00:00.000Z");
});
