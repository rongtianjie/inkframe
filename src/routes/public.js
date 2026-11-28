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
    date: formatDateDot(row.published_at),
  };
}

async function getSiteData({
  includeDrafts = false,
  previewPostSlug = null,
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
           COUNT(p.id) FILTER (WHERE p.status = 'published')::int AS post_count
    FROM categories c
    LEFT JOIN posts p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.id ASC
  `);

  let postsRes;
  if (includeDrafts) {
    postsRes = await db.query(`
      SELECT p.*, c.name AS category_name, c.slug AS category_slug
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC
    `);
  } else if (previewPostSlug) {
    postsRes = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.status = 'published' OR p.slug = $1
       ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC`,
      [previewPostSlug]
    );
  } else {
    postsRes = await db.query(`
      SELECT p.*, c.name AS category_name, c.slug AS category_slug
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'published'
      ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC
    `);
  }

  const posts = postsRes.rows.map((r, i) => serializePost(r, i));

  return {
    activeTemplate,
    templates,
    settings,
    categories: catsRes.rows,
    posts,
  };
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
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get("/posts/:slug", async (req, res, next) => {
  try {
    const slug = decodeURIComponent(req.params.slug);
    const preview = req.query.preview === "1";
    const previewPayload = req.query.preview_token
      ? verifyPreviewToken(String(req.query.preview_token))
      : null;
    let allowDraft = false;
    if (previewPayload && (!previewPayload.slug || previewPayload.slug === slug)) {
      allowDraft = true;
    } else if (preview) {
      const admin = await resolveSessionUser(req);
      allowDraft = Boolean(admin);
    }

    const resPost = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.slug = $1 ${allowDraft ? "" : "AND p.status = 'published'"}`,
      [slug]
    );
    if (!resPost.rows[0]) {
      return res.status(404).json({ error: "文章不存在" });
    }
    res.json({ post: serializePost(resPost.rows[0], 0) });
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
  serializePost,
};
