const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const db = require("../db/pool");
const config = require("../config");
const { DEFAULT_SETTINGS } = require("../db/seed");
const { requireAdmin } = require("../middleware/auth");
const { estimateReadTime, slugify, splitFeaturedTitle } = require("../utils/markdown");
const {
  TEMPLATES,
  TEMPLATE_IDS,
  deepMergeSettings,
  serializePost,
} = require("./public");

const router = express.Router();
router.use(requireAdmin);

fs.mkdirSync(config.uploadDir, { recursive: true });

const ALLOWED_MIME = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/avif", ".avif"],
  ["image/svg+xml", ".svg"],
]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.uploadDir),
  filename: (req, file, cb) => {
    const ext =
      ALLOWED_MIME.get(file.mimetype) ||
      path.extname(file.originalname).toLowerCase() ||
      ".bin";
    const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadBytes },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(new Error("仅支持 JPG、PNG、WebP、GIF、AVIF 或 SVG 格式图片"));
    }
    cb(null, true);
  },
});

/* -------------------------- Posts CRUD -------------------------- */

router.get("/posts", async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT p.*, c.name AS category_name, c.slug AS category_slug
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC
    `);
    res.json({
      posts: result.rows.map((r, i) => serializePost(r, i)),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/posts/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const result = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.id = $1`,
      [id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "文章不存在" });
    res.json({ post: serializePost(result.rows[0], 0) });
  } catch (err) {
    next(err);
  }
});

function parseTags(raw) {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t : `#${t}`));
  }
  return [];
}

function parseNotes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((n) => ({
      label: String(n?.label || "").trim(),
      value: String(n?.value || "").trim(),
    }))
    .filter((n) => n.label && n.value);
}

async function ensureUniqueSlug(desiredSlug, excludeId = null) {
  let candidate = slugify(desiredSlug);
  let suffix = 1;
  while (true) {
    const res = await db.query(
      "SELECT id FROM posts WHERE slug = $1 AND ($2::int IS NULL OR id <> $2)",
      [candidate, excludeId]
    );
    if (res.rows.length === 0) return candidate;
    suffix += 1;
    candidate = `${slugify(desiredSlug)}-${suffix}`;
  }
}

router.post("/posts", async (req, res, next) => {
  try {
    const b = req.body || {};
    const title = String(b.title || "").trim();
    if (!title) return res.status(400).json({ error: "文章标题不能为空" });

    const slug = await ensureUniqueSlug(b.slug || title);
    const contentMd = String(b.contentMd ?? b.content_md ?? "");
    const status = b.status === "draft" ? "draft" : "published";
    const isFeatured = Boolean(b.isFeatured ?? b.is_featured);
    const categoryId = b.categoryId ? Number(b.categoryId) : null;
    const featuredTitle = splitFeaturedTitle(title, b.featuredTitle);
    const tags = parseTags(b.tags);
    const notes = parseNotes(b.notes);
    const readTime = String(b.readTime || "").trim() || estimateReadTime(contentMd);
    const publishedAt = b.publishedAt ? new Date(b.publishedAt) : new Date();
    const safePublishedAt = Number.isNaN(publishedAt.getTime())
      ? new Date()
      : publishedAt;

    if (isFeatured) {
      await db.query("UPDATE posts SET is_featured = FALSE WHERE is_featured = TRUE");
    }

    const inserted = await db.query(
      `INSERT INTO posts (
        slug, title, featured_title, deck, excerpt, content_md,
        category_id, tags, place, place_char, coords,
        cover_image, cover_alt, hero_caption, notes, keywords,
        read_time, status, is_featured, published_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16,
        $17, $18, $19, $20
      ) RETURNING id`,
      [
        slug,
        title,
        JSON.stringify(featuredTitle),
        String(b.deck || "").trim(),
        String(b.excerpt || "").trim(),
        contentMd,
        categoryId,
        JSON.stringify(tags),
        String(b.place || "").trim(),
        String(b.placeChar || "").trim(),
        String(b.coords || "").trim(),
        String(b.image || b.coverImage || "").trim(),
        String(b.imageAlt || b.coverAlt || "").trim(),
        String(b.heroCaption || "").trim(),
        JSON.stringify(notes),
        String(b.keywords || "").trim(),
        readTime,
        status,
        isFeatured,
        safePublishedAt.toISOString(),
      ]
    );

    const fetched = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`,
      [inserted.rows[0].id]
    );
    res.status(201).json({ post: serializePost(fetched.rows[0], 0) });
  } catch (err) {
    next(err);
  }
});

router.put("/posts/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });

    const existing = await db.query("SELECT * FROM posts WHERE id = $1", [id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "文章不存在" });

    const b = req.body || {};
    const title = String(b.title ?? existing.rows[0].title).trim();
    if (!title) return res.status(400).json({ error: "文章标题不能为空" });

    const slug = await ensureUniqueSlug(b.slug || existing.rows[0].slug, id);
    const contentMd = String(b.contentMd ?? existing.rows[0].content_md);
    const status = b.status === "draft" ? "draft" : "published";
    const isFeatured =
      b.isFeatured !== undefined ? Boolean(b.isFeatured) : existing.rows[0].is_featured;
    const categoryId =
      b.categoryId === null || b.categoryId === ""
        ? null
        : b.categoryId !== undefined
        ? Number(b.categoryId)
        : existing.rows[0].category_id;
    const featuredTitle = splitFeaturedTitle(
      title,
      b.featuredTitle !== undefined ? b.featuredTitle : existing.rows[0].featured_title
    );
    const tags = b.tags !== undefined ? parseTags(b.tags) : existing.rows[0].tags;
    const notes = b.notes !== undefined ? parseNotes(b.notes) : existing.rows[0].notes;
    const readTime = String(b.readTime || "").trim() || estimateReadTime(contentMd);
    const publishedAt = b.publishedAt
      ? new Date(b.publishedAt)
      : new Date(existing.rows[0].published_at);
    const safePublishedAt = Number.isNaN(publishedAt.getTime())
      ? new Date(existing.rows[0].published_at)
      : publishedAt;

    if (isFeatured) {
      await db.query(
        "UPDATE posts SET is_featured = FALSE WHERE is_featured = TRUE AND id <> $1",
        [id]
      );
    }

    await db.query(
      `UPDATE posts SET
        slug = $1,
        title = $2,
        featured_title = $3,
        deck = $4,
        excerpt = $5,
        content_md = $6,
        category_id = $7,
        tags = $8,
        place = $9,
        place_char = $10,
        coords = $11,
        cover_image = $12,
        cover_alt = $13,
        hero_caption = $14,
        notes = $15,
        keywords = $16,
        read_time = $17,
        status = $18,
        is_featured = $19,
        published_at = $20,
        updated_at = NOW()
      WHERE id = $21`,
      [
        slug,
        title,
        JSON.stringify(featuredTitle),
        String(b.deck ?? existing.rows[0].deck).trim(),
        String(b.excerpt ?? existing.rows[0].excerpt).trim(),
        contentMd,
        categoryId,
        JSON.stringify(tags),
        String(b.place ?? existing.rows[0].place).trim(),
        String(b.placeChar ?? existing.rows[0].place_char).trim(),
        String(b.coords ?? existing.rows[0].coords).trim(),
        String(b.image ?? b.coverImage ?? existing.rows[0].cover_image).trim(),
        String(b.imageAlt ?? b.coverAlt ?? existing.rows[0].cover_alt).trim(),
        String(b.heroCaption ?? existing.rows[0].hero_caption).trim(),
        JSON.stringify(notes),
        String(b.keywords ?? existing.rows[0].keywords).trim(),
        readTime,
        status,
        isFeatured,
        safePublishedAt.toISOString(),
        id,
      ]
    );

    const fetched = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`,
      [id]
    );
    res.json({ post: serializePost(fetched.rows[0], 0) });
  } catch (err) {
    next(err);
  }
});

router.delete("/posts/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const result = await db.query("DELETE FROM posts WHERE id = $1 RETURNING id", [id]);
    if (!result.rows[0]) return res.status(404).json({ error: "文章不存在" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ----------------------- Categories CRUD ------------------------ */

router.get("/categories", async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT c.id, c.name, c.slug, c.sort_order, COUNT(p.id)::int AS post_count
      FROM categories c
      LEFT JOIN posts p ON p.category_id = c.id
      GROUP BY c.id
      ORDER BY c.sort_order ASC, c.id ASC
    `);
    res.json({ categories: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post("/categories", async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "分类名称不能为空" });
    const slug = slugify(req.body?.slug || name);
    const sortOrder = Number(req.body?.sortOrder || 0);

    const inserted = await db.query(
      "INSERT INTO categories (name, slug, sort_order) VALUES ($1, $2, $3) RETURNING *",
      [name, slug, sortOrder]
    );
    res.status(201).json({ category: { ...inserted.rows[0], post_count: 0 } });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "分类名称或 Slug 已存在" });
    }
    next(err);
  }
});

router.put("/categories/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效分类 ID" });
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "分类名称不能为空" });
    const slug = slugify(req.body?.slug || name);
    const sortOrder = Number(req.body?.sortOrder || 0);

    const updated = await db.query(
      "UPDATE categories SET name = $1, slug = $2, sort_order = $3 WHERE id = $4 RETURNING *",
      [name, slug, sortOrder, id]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: "分类不存在" });
    res.json({ category: updated.rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "分类名称或 Slug 已存在" });
    }
    next(err);
  }
});

router.delete("/categories/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效分类 ID" });
    const result = await db.query("DELETE FROM categories WHERE id = $1 RETURNING id", [id]);
    if (!result.rows[0]) return res.status(404).json({ error: "分类不存在" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* -------------------- Site Settings & Template ------------------ */

router.get("/settings", async (req, res, next) => {
  try {
    const result = await db.query(
      "SELECT active_template, settings FROM site_settings WHERE id = 1"
    );
    const row = result.rows[0] || { active_template: "editorial", settings: {} };
    res.json({
      activeTemplate: TEMPLATE_IDS.has(row.active_template)
        ? row.active_template
        : "editorial",
      templates: TEMPLATES,
      settings: deepMergeSettings(DEFAULT_SETTINGS, row.settings),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/settings", async (req, res, next) => {
  try {
    const currentRes = await db.query(
      "SELECT active_template, settings FROM site_settings WHERE id = 1"
    );
    const current = currentRes.rows[0] || {
      active_template: "editorial",
      settings: DEFAULT_SETTINGS,
    };

    const nextTemplate = req.body?.activeTemplate
      ? String(req.body.activeTemplate)
      : current.active_template;
    if (!TEMPLATE_IDS.has(nextTemplate)) {
      return res.status(400).json({ error: "不支持的模板类型" });
    }

    const nextSettings = req.body?.settings
      ? deepMergeSettings(DEFAULT_SETTINGS, req.body.settings)
      : deepMergeSettings(DEFAULT_SETTINGS, current.settings);

    await db.query(
      `INSERT INTO site_settings (id, active_template, settings, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         active_template = EXCLUDED.active_template,
         settings = EXCLUDED.settings,
         updated_at = NOW()`,
      [nextTemplate, JSON.stringify(nextSettings)]
    );

    res.json({
      activeTemplate: nextTemplate,
      templates: TEMPLATES,
      settings: nextSettings,
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------- Media Library ----------------------- */

router.get("/media", async (req, res, next) => {
  try {
    const result = await db.query(
      "SELECT id, filename, original_name, mime_type, size_bytes, url, created_at FROM media ORDER BY created_at DESC, id DESC"
    );
    res.json({ media: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post("/media", (req, res, next) => {
  upload.single("file")(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || "上传失败" });
    }
    if (!req.file) {
      return res.status(400).json({ error: "请选择需要上传的图片文件" });
    }
    try {
      const url = `/uploads/${req.file.filename}`;
      const inserted = await db.query(
        `INSERT INTO media (filename, original_name, mime_type, size_bytes, url)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [
          req.file.filename,
          req.file.originalname,
          req.file.mimetype,
          req.file.size,
          url,
        ]
      );
      res.status(201).json({ file: inserted.rows[0] });
    } catch (dbErr) {
      next(dbErr);
    }
  });
});

router.delete("/media/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效媒体 ID" });

    const deleted = await db.query(
      "DELETE FROM media WHERE id = $1 RETURNING filename",
      [id]
    );
    if (!deleted.rows[0]) return res.status(404).json({ error: "图片不存在" });

    const filePath = path.join(config.uploadDir, deleted.rows[0].filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
