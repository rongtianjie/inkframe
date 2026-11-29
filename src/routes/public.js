const express = require("express");
const db = require("../db/pool");
const { DEFAULT_SETTINGS } = require("../db/seed");
const { resolveSessionUser, verifyPreviewToken } = require("../middleware/auth");
const { splitFeaturedTitle } = require("../utils/markdown");
const {
  discoverTemplates,
  isValidTemplate,
  resolveTemplateId,
} = require("../utils/templates");

const router = express.Router();

function deepMergeSettings(defaults, stored) {
  const base = JSON.parse(JSON.stringify(defaults));
  if (!stored || typeof stored !== "object") return base;
  for (const key of Object.keys(base)) {
    if (stored[key] && typeof stored[key] === "object" && !Array.isArray(stored[key])) {
      base[key] = { ...base[key], ...stored[key] };
    }
  }
  return base;
}

function mergeSettingsPatch(current, patch) {
  const base = deepMergeSettings(DEFAULT_SETTINGS, current);
  if (!patch || typeof patch !== "object") return base;
  for (const key of Object.keys(base)) {
    const incoming = patch[key];
    if (incoming && typeof incoming === "object" && !Array.isArray(incoming)) {
      for (const field of Object.keys(incoming)) {
        if (incoming[field] !== undefined) {
          base[key][field] = incoming[field];
        }
      }
    }
  }
  return base;
}

function formatDateDot(isoOrDate) {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

function serializePost(row, index = 0) {
  const featuredTitle = splitFeaturedTitle(row.title, row.featured_title);
  return {
    id: row.id,
    slug: row.slug,
    slugAliases: row.slug_aliases || [],
    num: String(index + 1).padStart(2, "0"),
    title: row.title,
    featuredTitle,
    deck: row.deck || "",
    excerpt: row.excerpt || "",
    contentMd: row.content_md || "",
    categoryId: row.category_id,
    category: row.category_name || "未分类",
    categorySlug: row.category_slug || "uncategorized",
    tags: Array.isArray(row.tags) ? row.tags : [],
    place: row.place || "",
    placeChar: row.place_char || (row.place ? row.place.slice(0, 4) : "随笔"),
    coords: row.coords || "",
    image: row.cover_image || "",
    imageAlt: row.cover_alt || row.title,
    heroCaption: row.hero_caption || "",
    notes: Array.isArray(row.notes) ? row.notes : [],
    keywords: row.keywords || "",
    readTime: row.read_time || "3 分钟",
    status: row.status,
    isFeatured: Boolean(row.is_featured),
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    firstPublishedAt: row.first_published_at || (row.status === "published" ? row.published_at : null),
    draftPublishDate: row.draft_publish_date || null,
    date: formatDateDot(row.published_at),
  };
}

async function getSiteData({
  includeDrafts = false,
  previewPostSlug = null,
  previewPostId = null,
  previewTemplate = null,
} = {}) {
  const templates = discoverTemplates();
  const settingsRes = await db.query(
    "SELECT active_template, settings FROM site_settings WHERE id = 1"
  );
  const row = settingsRes.rows[0] || { active_template: "editorial", settings: {} };
  const activeTemplate =
    previewTemplate && isValidTemplate(previewTemplate, templates)
      ? previewTemplate
      : resolveTemplateId(row.active_template, templates);

  const settings = deepMergeSettings(DEFAULT_SETTINGS, row.settings);

  const catsRes = await db.query(`
    SELECT c.id, c.name, c.slug, c.sort_order,
           COUNT(p.id) FILTER (WHERE p.status = 'published' AND p.trashed_at IS NULL)::int AS post_count
    FROM categories c
    LEFT JOIN posts p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.id ASC
  `);

  const posts = await getVisiblePosts({ includeDrafts, previewPostSlug, previewPostId });

  return {
    activeTemplate,
    templates,
    settings,
    categories: catsRes.rows,
    posts,
  };
}

async function getVisiblePosts({ includeDrafts, previewPostSlug, previewPostId, requestedSlug, requestedId } = {}) {
  const params = [];
  const conditions = ["p.trashed_at IS NULL"];
  const matchesSlug = (slug) => {
    params.push(slug);
    return `(p.slug = $${params.length} OR EXISTS (
      SELECT 1 FROM post_slug_aliases a WHERE a.post_id = p.id AND a.slug = $${params.length} AND a.is_public
    ))`;
  };
  const matchesId = (id) => `p.id = $${params.push(id)}`;

  if (!includeDrafts) {
    const visibility = ["p.status = 'published'"];
    if (previewPostId) visibility.push(matchesId(previewPostId));
    else if (previewPostSlug) visibility.push(matchesSlug(previewPostSlug));
    conditions.push(`(${visibility.join(" OR ")})`);
  }
  if (requestedId) conditions.push(matchesId(requestedId));
  else if (requestedSlug) conditions.push(matchesSlug(requestedSlug));

  const result = await db.query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug,
            ARRAY(SELECT a.slug FROM post_slug_aliases a WHERE a.post_id = p.id AND a.is_public) AS slug_aliases
     FROM posts p
     LEFT JOIN categories c ON c.id = p.category_id
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC`,
    params
  );
  return result.rows.map(serializePost);
}

router.get("/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ ok: true, db: "connected" });
  } catch (err) {
    res.status(503).json({ ok: false, error: err.message });
  }
});

router.get("/site", async (req, res, next) => {
  try {
    const requestedTpl = req.query.preview_template;
    const previewPayload = req.query.preview_token
      ? verifyPreviewToken(String(req.query.preview_token))
      : null;

    const templates = discoverTemplates();
    let previewTemplate = null;
    if (requestedTpl && isValidTemplate(String(requestedTpl), templates)) {
      const admin = await resolveSessionUser(req);
      if (admin || (previewPayload && previewPayload.template === String(requestedTpl))) {
        previewTemplate = String(requestedTpl);
      }
    } else if (previewPayload?.template && isValidTemplate(String(previewPayload.template), templates)) {
      previewTemplate = String(previewPayload.template);
    }

    const data = await getSiteData({
      previewTemplate,
      previewPostSlug: previewPayload?.slug || null,
      previewPostId: previewPayload?.postId || null,
    });
    if (previewTemplate || previewPayload?.slug) res.set("Cache-Control", "private, no-store");
    res.json(data);
  } catch (err) {
    next(err);
  }
});

function findVisiblePost(posts, slug) {
  return posts.find((post) => post.slug === slug || post.slugAliases?.includes(slug));
}

router.get("/posts/:slug", async (req, res, next) => {
  try {
    const slug = req.params.slug;
    const previewPayload = verifyPreviewToken(String(req.query.preview_token || ""));
    const includeDrafts = req.query.preview === "1" && Boolean(await resolveSessionUser(req));
    const signedId = previewPayload?.postId;
    const matchesSignedPath = Boolean(signedId && previewPayload.slug === slug);
    const posts = await getVisiblePosts({
      includeDrafts,
      previewPostSlug: previewPayload?.slug,
      previewPostId: signedId,
      requestedSlug: slug,
      requestedId: matchesSignedPath ? signedId : null,
    });
    const post = posts[0];
    if (includeDrafts || previewPayload?.slug) res.set("Cache-Control", "private, no-store");
    if (!post) {
      res.set("Cache-Control", "no-store");
      return res.status(404).json({ error: "文章不存在" });
    }
    res.json({ post });
  } catch (err) {
    next(err);
  }
});

module.exports = {
  router,
  discoverTemplates,
  isValidTemplate,
  deepMergeSettings,
  mergeSettingsPatch,
  getSiteData,
  findVisiblePost,
  serializePost,
};
