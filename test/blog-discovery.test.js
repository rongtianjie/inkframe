const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const test = require("node:test");

const window = {};
runInNewContext(
  readFileSync(path.join(__dirname, "../public/shared/blog-core.js"), "utf8"),
  { window, URL, URLSearchParams }
);
const core = window.BlogCore;

test("search matches words in the article body and respects category", () => {
  const post = { title: "江南散记", contentMd: "在古镇遇见乌篷船。", categorySlug: "travel" };
  assert.equal(core.filterPosts([post], "travel", "乌篷船").length, 1);
  assert.equal(core.filterPosts([post], "notes", "乌篷船").length, 0);
});

test("related posts prefer shared tags, then category", () => {
  const current = { slug: "current", tags: ["#散步"], categorySlug: "travel" };
  const posts = [
    { slug: "recent", categorySlug: "notes" },
    current,
    { slug: "category", categorySlug: "travel" },
    { slug: "tag", tags: ["散步"], categorySlug: "notes" },
  ];
  assert.equal(core.relatedPosts(posts, current).map((post) => post.slug).join(","), "tag,category");
});

test("shared filter URLs preserve preview parameters and clear defaults", () => {
  const location = new URL("https://blog.example/?preview_token=token#stories");
  assert.equal(core.postFilterHref({ category: "travel", query: "乌篷船" }, location),
    "/?preview_token=token&category=travel&q=%E4%B9%8C%E7%AF%B7%E8%88%B9#stories");
  assert.equal(core.postFilterHref({ category: "all", query: "" },
    new URL("https://blog.example/?q=test&category=travel")), "/");
});
