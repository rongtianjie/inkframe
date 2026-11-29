const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const config = require("../src/config");
const db = require("../src/db/pool");
const pages = require("../src/routes/pages");
const { createApp } = require("../src/server");

const post = { id: 42, slug: "current", slug_aliases: ["old"], title: "Title $&", content_md: "$$x^2$$ and $&", status: "published", published_at: new Date() };

function render(slug, query = {}) {
  const path = slug ? "/story/:slug" : "/";
  const handler = pages.stack.find(({ route }) => [route.path].flat().includes(path)).route.stack[0].handle;
  const res = {
    statusCode: 200,
    headers: {},
    type() { return this; },
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    send(html) { this.html = html; },
    redirect(code, location) { this.statusCode = code; this.location = location; },
  };
  return handler({ params: { slug }, query, protocol: "https", get: () => "blog.test" }, res, error => { throw error; }).then(() => res);
}

test("public page resolves current and historical addresses and preserves text", async (t) => {
  t.mock.method(db, "query", async (sql) => ({ rows: /FROM posts p/.test(sql) ? [post] : [] }));
  const home = await render();
  assert.doesNotMatch(home.html, /\{\{SITE_TITLE\}\}/);
  const story = await render("current");
  assert.equal(story.statusCode, 200);
  assert.match(story.html, /<title>Title \$&amp; — /);
  const boot = JSON.parse(story.html.match(/window\.__BLOG_BOOT__ = (.*?);<\/script>/)[1]);
  assert.equal(boot.posts[0].contentMd, post.content_md);
  const old = await render("old");
  assert.equal(old.statusCode, 301);
  assert.equal(old.location, "/story/current");
  assert.equal((await render("missing")).statusCode, 404);
});

test("legacy navigation and favorites resolve stable articles", () => {
  const storage = new Map([["fieldnotes.favorites.v1", '["old"]']]);
  const window = {
    location: { pathname: "/story/current", hash: "#/" },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  };
  vm.runInNewContext(fs.readFileSync("public/shared/blog-core.js", "utf8"), { window });
  const article = { id: 42, slug: "current", slugAliases: ["old"] };
  const posts = new Map([[article.slug, article]]);
  const core = window.BlogCore;
  assert.equal(core.parseRoute(posts).name, "home");
  window.location.hash = "#/story/old";
  assert.equal(core.parseRoute(posts).slug, "current");
  assert.equal(core.createFavoritesStore([article]).has("current"), true);
});

test("ordinary article clicks preserve the current page state and keep a real link", () => {
  const location = { origin: "https://blog.test", href: "https://blog.test/", search: "" };
  const visits = [];
  const window = { location, history: { pushState: (_, title, url) => visits.push(url) } };
  vm.runInNewContext(fs.readFileSync("public/shared/blog-core.js", "utf8"), { window, URL, URLSearchParams });
  const link = { href: "https://blog.test/story/current", target: "", hasAttribute: () => false };
  const event = { target: { closest: () => link }, button: 0, preventDefault() { this.defaultPrevented = true; } };
  const posts = new Map([["current", { id: 42, slug: "current" }]]);
  const render = () => visits.push("rendered");
  window.BlogCore.handleBlogLink({ ...event, ctrlKey: true }, posts, render);
  assert.deepEqual(visits, []);
  window.BlogCore.handleBlogLink(event, posts, render);
  assert.deepEqual(visits, ["/story/current", "rendered"]);
  assert.equal(event.defaultPrevented, true);
});

test("public and admin pages inject APP_VERSION onto static asset URLs", async (t) => {
  const originalVersion = config.appVersion;
  config.appVersion = "1.2.3-rc1";
  t.after(() => {
    config.appVersion = originalVersion;
  });

  let customFavicon = false;
  t.mock.method(db, "query", async (sql) => {
    if (/FROM posts p/.test(sql)) return { rows: [post] };
    if (/FROM site_settings/.test(sql)) {
      return customFavicon
        ? { rows: [{ active_template: "editorial", settings: { site: { favicon: "https://cdn.example/icon.svg" } } }] }
        : { rows: [] };
    }
    return { rows: [] };
  });

  const home = await render();
  assert.equal(home.headers["Cache-Control"], "no-cache");
  assert.doesNotMatch(home.html, /\{\{ASSET_VERSION\}\}/);
  assert.match(home.html, /href="\/favicon\.svg\?v=1\.2\.3-rc1"/);
  assert.match(home.html, /href="\/templates\/[^"]+\/template\.css\?v=1\.2\.3-rc1"/);
  assert.match(home.html, /src="\/templates\/[^"]+\/template\.js\?v=1\.2\.3-rc1"/);
  assert.match(home.html, /src="\/shared\/blog-core\.js\?v=1\.2\.3-rc1"/);
  assert.match(home.html, /src="\/vendor\/marked\.js\?v=1\.2\.3-rc1"/);
  assert.match(home.html, /src="\/vendor\/purify\.js\?v=1\.2\.3-rc1"/);

  customFavicon = true;
  const externalFaviconHome = await render();
  assert.match(externalFaviconHome.html, /href="https:\/\/cdn\.example\/icon\.svg"/);

  const adminHandler = pages.stack.find(({ route }) => [route.path].flat().includes("/admin")).route.stack[0].handle;
  const adminRes = {
    headers: {},
    type() { return this; },
    set(name, value) { this.headers[name] = value; return this; },
    send(html) { this.html = html; },
  };
  adminHandler({}, adminRes);
  assert.equal(adminRes.headers["Cache-Control"], "no-cache");
  assert.doesNotMatch(adminRes.html, /\{\{ASSET_VERSION\}\}/);
  for (const asset of [
    "/favicon.svg",
    "/admin/admin.css",
    "/vendor/marked.js",
    "/vendor/turndown.js",
    "/vendor/purify.js",
    "/admin/editor-markdown.js",
    "/admin/admin.js",
  ]) {
    assert.ok(adminRes.html.includes(`${asset}?v=1.2.3-rc1`), `expected versioned asset ${asset}`);
  }
});

test("app redirects direct raw HTML template requests and caches versioned static assets", async (t) => {
  const app = createApp();
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  t.after(() => server.close());

  const base = `http://127.0.0.1:${server.address().port}`;
  const adminHtmlRes = await fetch(`${base}/admin`);
  assert.equal(adminHtmlRes.status, 200);
  assert.equal(adminHtmlRes.headers.get("cache-control"), "no-cache");
  const adminHtml = await adminHtmlRes.text();
  assert.match(adminHtml, new RegExp(`/admin/admin\\.js\\?v=${encodeURIComponent(config.appVersion).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

  for (const [rawPath, expectedLocation] of [["/index.html", "/"], ["/admin/index.html", "/admin"]]) {
    const res = await fetch(`${base}${rawPath}`, { redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), expectedLocation);
    assert.equal(res.headers.get("cache-control"), "no-cache");
  }

  for (const assetPath of [`/admin/admin.js?v=${config.appVersion}`, `/vendor/marked.js?v=${config.appVersion}`]) {
    const res = await fetch(`${base}${assetPath}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=3600");
  }
});
