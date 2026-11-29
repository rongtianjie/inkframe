const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const db = require("../db/pool");
const config = require("../config");
const { DEFAULT_SETTINGS } = require("../db/seed");
const {
  requireAdmin,
  requireScope,
  requireAnyScope,
  hasScopes,
  createPreviewToken,
} = require("../middleware/auth");
const { estimateReadTime, slugify, splitFeaturedTitle } = require("../utils/markdown");
const {
  TEMP_FOLDER,
  safeResolveUploadPath,
  buildMediaUrl,
  resolveUploadTarget,
  moveFileSyncCrossDevice,
  cleanupEmptyUploadDir,
  archivePostMedia,
  findMediaReferences,
} = require("../utils/media");
const {
  discoverTemplates,
  isValidTemplate,
  resolveTemplateId,
} = require("../utils/templates");
const {
  deepMergeSettings,
  mergeSettingsPatch,
  serializePost,
} = require("./public");
const tokensRouter = require("./tokens");

const router = express.Router();
router.use(requireAdmin);
router.use(require("./updates").updatesRoutes());
router.use(require("./backup").createBackupRouter());
router.use(tokensRouter);

const TEMP_UPLOAD_DIR = path.join(config.uploadDir, TEMP_FOLDER);
fs.mkdirSync(config.uploadDir, { recursive: true });
fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });

const ALLOWED_MIME = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/avif", ".avif"],
  ["image/svg+xml", ".svg"],
]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
    cb(null, TEMP_UPLOAD_DIR);
  },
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

function buildPostLinks(post) {
  const encodedSlug = encodeURIComponent(post.slug);
  const url = `/story/${encodedSlug}`;
  const previewToken = createPreviewToken({ slug: post.slug, postId: post.id });
  return {
    url,
    previewUrl: `${url}?preview_token=${encodeURIComponent(previewToken)}`,
  };
}

async function fetchSerializedPostById(id, connection = db) {
  const fetched = await connection.query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM posts p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1 AND p.trashed_at IS NULL`,
    [id]
  );
  if (!fetched.rows[0]) return null;
  return serializePost(fetched.rows[0], 0);
}

function checkExpectedUpdatedAt(existingRow, expectedUpdatedAt) {
  if (!expectedUpdatedAt) return null;
  const expectedMs = new Date(expectedUpdatedAt).getTime();
  const actualMs = new Date(existingRow.updated_at).getTime();
  if (Number.isNaN(expectedMs) || expectedMs !== actualMs) {
    return {
      error: "文章已被其他端修改，请先重新获取最新内容后再保存",
      currentUpdatedAt: existingRow.updated_at,
    };
  }
  return null;
}

/* -------------------------- Posts CRUD -------------------------- */

router.get("/posts", requireScope("posts:read"), async (req, res, next) => {
  try {
    const conditions = [req.query.trashed === "true" ? "p.trashed_at IS NOT NULL" : "p.trashed_at IS NULL"];
    const params = [];

    const status = req.query.status ? String(req.query.status).trim() : "";
    if (status === "draft" || status === "published") {
      params.push(status);
      conditions.push(`p.status = $${params.length}`);
    }

    if (req.query.categoryId !== undefined && req.query.categoryId !== "") {
      const catId = Number(req.query.categoryId);
      if (Number.isInteger(catId)) {
        params.push(catId);
        conditions.push(`p.category_id = $${params.length}`);
      }
    }

    const q = req.query.q ? String(req.query.q).trim() : "";
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      conditions.push(
        `(p.title ILIKE $${idx} OR p.deck ILIKE $${idx} OR p.excerpt ILIKE $${idx} OR p.place ILIKE $${idx} OR p.keywords ILIKE $${idx} OR p.slug ILIKE $${idx})`
      );
    }

    let limitClause = "";
    if (req.query.limit !== undefined && req.query.limit !== "") {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      params.push(limit);
      limitClause = `LIMIT $${params.length}`;
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p
       LEFT JOIN categories c ON c.id = p.category_id
       ${where}
       ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC
       ${limitClause}`,
      params
    );
    res.json({
      posts: result.rows.map((row, index) => ({ ...serializePost(row, index), trashedAt: row.trashed_at })),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/posts/by-slug/:slug", requireScope("posts:read"), async (req, res, next) => {
  try {
    const slug = req.params.slug;
    const result = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM posts p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.trashed_at IS NULL AND (p.slug = $1 OR EXISTS (
         SELECT 1 FROM post_slug_aliases a WHERE a.slug = $1 AND a.post_id = p.id AND a.is_public
       ))`,
      [slug]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "文章不存在" });
    const post = serializePost(result.rows[0], 0);
    res.json({ post, links: buildPostLinks(post) });
  } catch (err) {
    next(err);
  }
});

router.get("/posts/:id", requireScope("posts:read"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const post = await fetchSerializedPostById(id);
    if (!post) return res.status(404).json({ error: "文章不存在" });
    res.json({ post, links: buildPostLinks(post) });
  } catch (err) {
    next(err);
  }
});

router.post("/posts/:id/preview-link", requireScope("posts:read"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const post = await fetchSerializedPostById(id);
    if (!post) return res.status(404).json({ error: "文章不存在" });
    const links = buildPostLinks(post);
    res.json({
      slug: post.slug,
      status: post.status,
      ...links,
    });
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

async function withPostTransaction(operation) {
  const connection = await db.pool.connect();
  const mediaCopies = [];
  let committing = false;
  let releaseError;
  try {
    await connection.query("BEGIN");
    // Serialize article address changes and operations that can change media references.
    await connection.query("SELECT pg_advisory_xact_lock(1963274301)");
    const result = await operation(connection, mediaCopies);
    committing = true;
    await connection.query("COMMIT");
    for (const { source } of mediaCopies) cleanupMediaCopy(source);
    return result;
  } catch (error) {
    try {
      await connection.query("ROLLBACK");
      // After a failed COMMIT acknowledgement the database outcome can be unknown.
      if (!committing) for (const { destination } of mediaCopies) cleanupMediaCopy(destination);
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    connection.release(releaseError);
  }
}

function cleanupMediaCopy(filename) {
  try {
    fs.rmSync(filename, { force: true });
    cleanupEmptyUploadDir(path.dirname(filename));
  } catch (error) {
    console.warn("[media] Unable to clean up file:", error.message);
  }
}

async function ensureUniqueSlug(connection, desiredSlug, excludeId = null, strict = false) {
  const base = slugify(desiredSlug);
  let candidate = base;
  let suffix = 1;
  while (true) {
    const res = await connection.query(
      `SELECT 1 FROM posts WHERE slug = $1 AND id IS DISTINCT FROM $2::int
       UNION ALL
       SELECT 1 FROM post_slug_aliases
       WHERE slug = $1 AND (post_id IS NULL OR post_id IS DISTINCT FROM $2::int)`,
      [candidate, excludeId]
    );
    if (!res.rows.length) return candidate;
    if (strict) return null;
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
}

function parsePublicationDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

async function clearOtherFeaturedPosts(connection, postId) {
  await connection.query(
    `UPDATE posts SET is_featured = FALSE,
        updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
     WHERE status = 'published' AND is_featured AND trashed_at IS NULL AND id IS DISTINCT FROM $1::int`,
    [postId]
  );
}

router.post("/posts", requireScope("posts:write"), async (req, res, next) => {
  try {
    const b = req.body || {};
    const title = String(b.title || "").trim();
    if (!title) return res.status(400).json({ error: "文章标题不能为空" });

    const post = await withPostTransaction(async (connection, mediaCopies) => {
      const slug = await ensureUniqueSlug(connection, b.slug || title);
      const contentMd = String(b.contentMd ?? b.content_md ?? "");
      const status = b.status === "published" ? "published" : "draft";
      const isFeatured = Boolean(b.isFeatured ?? b.is_featured);
      const categoryId = b.categoryId ? Number(b.categoryId) : null;
      const featuredTitle = splitFeaturedTitle(title, b.featuredTitle);
      const tags = parseTags(b.tags);
      const notes = parseNotes(b.notes);
      const readTime = String(b.readTime || "").trim() || estimateReadTime(contentMd);
      const requestedDate = parsePublicationDate(b.publishedAt);
      const publishedAt = requestedDate || new Date().toISOString();
      if (isFeatured && status === "published") await clearOtherFeaturedPosts(connection, null);

      const rawCoverImage = String(b.image || b.coverImage || "").trim();
      const inserted = await connection.query(
        `INSERT INTO posts (
          slug, title, featured_title, deck, excerpt, content_md,
          category_id, tags, place, place_char, coords,
          cover_image, cover_alt, hero_caption, notes, keywords,
          read_time, status, is_featured, published_at, first_published_at, draft_publish_date
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11,
          $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22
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
          rawCoverImage,
          String(b.imageAlt || b.coverAlt || "").trim(),
          String(b.heroCaption || "").trim(),
          JSON.stringify(notes),
          String(b.keywords || "").trim(),
          readTime,
          status,
          isFeatured,
          publishedAt,
          status === "published" ? new Date().toISOString() : null,
          status === "draft" ? requestedDate : null,
        ]
      );

      const newPostId = inserted.rows[0].id;
      const archived = await archivePostMedia(connection, {
        mediaCopies,
        postId: newPostId,
        targetSlug: slug,
        coverImage: rawCoverImage,
        contentMd,
        includeDraftOnly: false,
      });
      if (archived.coverImage !== rawCoverImage || archived.contentMd !== contentMd) {
        await connection.query("UPDATE posts SET cover_image = $1, content_md = $2 WHERE id = $3", [
          archived.coverImage,
          archived.contentMd,
          newPostId,
        ]);
      }

      return fetchSerializedPostById(newPostId, connection);
    });
    res.status(201).json({ post, links: buildPostLinks(post) });
  } catch (err) {
    next(err);
  }
});

async function updatePostRecord(id, b) {
  return withPostTransaction((connection, mediaCopies) => updateLockedPost(connection, mediaCopies, id, b));
}

async function updateLockedPost(connection, mediaCopies, id, b) {
  const existing = await connection.query("SELECT * FROM posts WHERE id = $1 AND trashed_at IS NULL FOR UPDATE", [id]);
  const row = existing.rows[0];
  if (!row) return { statusCode: 404, body: { error: "文章不存在" } };

  const lockError = checkExpectedUpdatedAt(row, b.expectedUpdatedAt);
  if (lockError) return { statusCode: 409, body: lockError };

  const title =
    b.title !== undefined ? String(b.title).trim() : String(row.title).trim();
  if (!title) return { statusCode: 400, body: { error: "文章标题不能为空" } };

  const firstPublishedAt = row.first_published_at || (row.status === "published" ? row.published_at : null);
  const desiredSlug = b.slug !== undefined && b.slug !== row.slug ? slugify(b.slug || title) : row.slug;
  let slug = row.slug;
  if (desiredSlug !== row.slug) {
    if (firstPublishedAt && b.renameSlug !== true) {
      return { statusCode: 409, body: { error: "已发布文章的地址需要通过改名操作更新" } };
    }
    slug = await ensureUniqueSlug(connection, desiredSlug, id, Boolean(firstPublishedAt));
    if (!slug) return { statusCode: 409, body: { error: "这个地址已被其他文章使用或保留" } };
    await connection.query("DELETE FROM post_slug_aliases WHERE slug = $1 AND post_id = $2", [slug, id]);
    await connection.query("INSERT INTO post_slug_aliases (slug, post_id, is_public) VALUES ($1, $2, $3)", [
      row.slug, id, Boolean(firstPublishedAt),
    ]);
  }
  const contentMd =
    b.contentMd !== undefined
      ? String(b.contentMd)
      : b.content_md !== undefined
      ? String(b.content_md)
      : row.content_md;

  const status = ["draft", "published"].includes(b.status) ? b.status : row.status;

  const rawFeatured = b.isFeatured !== undefined ? b.isFeatured : b.is_featured;
  const isFeatured = rawFeatured !== undefined ? Boolean(rawFeatured) : row.is_featured;

  const categoryId =
    b.categoryId === null || b.categoryId === ""
      ? null
      : b.categoryId !== undefined
      ? Number(b.categoryId)
      : row.category_id;

  const featuredTitle =
    b.featuredTitle !== undefined || b.title !== undefined
      ? splitFeaturedTitle(
          title,
          b.featuredTitle !== undefined ? b.featuredTitle : row.featured_title
        )
      : row.featured_title;

  const tags = b.tags !== undefined ? parseTags(b.tags) : row.tags;
  const notes = b.notes !== undefined ? parseNotes(b.notes) : row.notes;
  const readTime =
    b.readTime !== undefined
      ? String(b.readTime || "").trim() || estimateReadTime(contentMd)
      : b.contentMd !== undefined || b.content_md !== undefined
      ? estimateReadTime(contentMd)
      : row.read_time;

  const requestedDate = parsePublicationDate(b.publishedAt);
  const changeDraftDate = !firstPublishedAt && b.publishedAt !== undefined;
  const changePublicationDate = (status === "published" || firstPublishedAt) &&
    (!firstPublishedAt || requestedDate !== parsePublicationDate(row.published_at));

  if (isFeatured && status === "published") await clearOtherFeaturedPosts(connection, id);

  const rawCoverImage =
    b.image !== undefined
      ? String(b.image || "").trim()
      : b.coverImage !== undefined
      ? String(b.coverImage || "").trim()
      : row.cover_image;
  const coverAlt =
    b.imageAlt !== undefined
      ? String(b.imageAlt || "").trim()
      : b.coverAlt !== undefined
      ? String(b.coverAlt || "").trim()
      : row.cover_alt;

  const archived = await archivePostMedia(connection, {
    mediaCopies,
    postId: id,
    targetSlug: slug,
    coverImage: rawCoverImage,
    contentMd,
    includeDraftOnly: true,
  });

  await connection.query(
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
      published_at = COALESCE($20::timestamptz,
        CASE WHEN $18 = 'published' AND first_published_at IS NULL AND posts.status <> 'published'
          THEN COALESCE(draft_publish_date, clock_timestamp()) ELSE published_at END),
      first_published_at = COALESCE(first_published_at,
        CASE WHEN posts.status = 'published' THEN published_at
          WHEN $18 = 'published' THEN clock_timestamp() END),
      draft_publish_date = CASE WHEN $18 = 'published' THEN NULL
        WHEN $22 THEN $21::timestamptz ELSE draft_publish_date END,
      updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
    WHERE id = $23`,
    [
      slug,
      title,
      JSON.stringify(featuredTitle),
      String(b.deck ?? row.deck).trim(),
      String(b.excerpt ?? row.excerpt).trim(),
      archived.contentMd,
      categoryId,
      JSON.stringify(tags),
      String(b.place ?? row.place).trim(),
      String(b.placeChar ?? row.place_char).trim(),
      String(b.coords ?? row.coords).trim(),
      archived.coverImage,
      coverAlt,
      String(b.heroCaption ?? row.hero_caption).trim(),
      JSON.stringify(notes),
      String(b.keywords ?? row.keywords).trim(),
      readTime,
      status,
      isFeatured,
      changePublicationDate ? requestedDate : null,
      requestedDate,
      changeDraftDate,
      id,
    ]
  );

  const post = await fetchSerializedPostById(id, connection);
  return { statusCode: 200, body: { post, links: buildPostLinks(post) } };
}

router.put("/posts/:id", requireScope("posts:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const result = await updatePostRecord(id, { ...req.body, renameSlug: false });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.patch("/posts/:id", requireScope("posts:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const result = await updatePostRecord(id, req.body || {});
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.post("/posts/:id/publish", requireScope("posts:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const b = req.body || {};
    const patch = { status: "published" };
    if (b.publishedAt) patch.publishedAt = b.publishedAt;
    else if (b.resetPublishedAt) patch.publishedAt = new Date().toISOString();
    if (b.expectedUpdatedAt) patch.expectedUpdatedAt = b.expectedUpdatedAt;

    const result = await updatePostRecord(id, patch);
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.post("/posts/:id/unpublish", requireScope("posts:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const patch = { status: "draft" };
    if (req.body?.expectedUpdatedAt) patch.expectedUpdatedAt = req.body.expectedUpdatedAt;

    const result = await updatePostRecord(id, patch);
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.delete("/posts/:id", requireScope("posts:delete"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const trashed = await withPostTransaction((connection) => connection.query(
      `UPDATE posts SET trashed_at = clock_timestamp(),
         updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
       WHERE id = $1 AND trashed_at IS NULL RETURNING id`,
      [id]
    ));
    if (!trashed.rowCount) return res.status(404).json({ error: "文章不存在" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/posts/:id/restore", requireScope("posts:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效文章 ID" });
    const post = await withPostTransaction(async (connection) => {
      const restored = await connection.query(
        `UPDATE posts SET trashed_at = NULL,
           is_featured = is_featured AND (status <> 'published' OR NOT EXISTS (
             SELECT 1 FROM posts AS featured
             WHERE featured.trashed_at IS NULL AND featured.status = 'published' AND featured.is_featured
           )),
           updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
         WHERE id = $1 AND trashed_at IS NOT NULL RETURNING id`,
        [id]
      );
      return restored.rowCount ? fetchSerializedPostById(id, connection) : null;
    });
    if (!post) return res.status(404).json({ error: "回收站中没有这篇文章" });
    res.json({ post, links: buildPostLinks(post) });
  } catch (err) {
    next(err);
  }
});

/* ----------------------- Categories CRUD ------------------------ */

router.get("/categories", requireScope("categories:read"), async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT c.id, c.name, c.slug, c.sort_order, COUNT(p.id) FILTER (WHERE p.trashed_at IS NULL)::int AS post_count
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

router.post("/categories", requireScope("categories:write"), async (req, res, next) => {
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

router.put("/categories/:id", requireScope("categories:write"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效分类 ID" });

    const existing = await db.query("SELECT * FROM categories WHERE id = $1", [id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "分类不存在" });

    const name =
      req.body?.name !== undefined
        ? String(req.body.name).trim()
        : existing.rows[0].name;
    if (!name) return res.status(400).json({ error: "分类名称不能为空" });

    const slug =
      req.body?.slug !== undefined
        ? slugify(req.body.slug || name)
        : existing.rows[0].slug;
    const sortOrder =
      req.body?.sortOrder !== undefined
        ? Number(req.body.sortOrder || 0)
        : existing.rows[0].sort_order;

    const updated = await db.query(
      "UPDATE categories SET name = $1, slug = $2, sort_order = $3 WHERE id = $4 RETURNING *",
      [name, slug, sortOrder, id]
    );
    res.json({ category: updated.rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "分类名称或 Slug 已存在" });
    }
    next(err);
  }
});

router.delete("/categories/:id", requireScope("categories:delete"), async (req, res, next) => {
  const client = await db.pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      client.release();
      return res.status(400).json({ error: "无效分类 ID" });
    }

    const force = req.query.force === "true" || req.query.force === "1" || req.body?.force === true;
    const rawReassign = req.query.reassignTo ?? req.body?.reassignTo;
    const reassignTo =
      rawReassign !== undefined && rawReassign !== null && rawReassign !== ""
        ? Number(rawReassign)
        : null;

    if (reassignTo !== null && (!Number.isInteger(reassignTo) || reassignTo === id)) {
      client.release();
      return res.status(400).json({ error: "无效的目标迁移分类 ID" });
    }

    await client.query("BEGIN");

    const catRes = await client.query("SELECT id, name FROM categories WHERE id = $1", [id]);
    if (!catRes.rows[0]) {
      await client.query("ROLLBACK");
      client.release();
      return res.status(404).json({ error: "分类不存在" });
    }

    const countRes = await client.query(
      "SELECT COUNT(*)::int AS count FROM posts WHERE category_id = $1",
      [id]
    );
    const postCount = countRes.rows[0].count;

    if (postCount > 0 && !force && reassignTo === null) {
      await client.query("ROLLBACK");
      client.release();
      return res.status(409).json({
        error: `分类「${catRes.rows[0].name}」下仍有 ${postCount} 篇文章，请指定 reassignTo 迁移分类或传入 force=true 确认删除`,
        postCount,
      });
    }

    if (reassignTo !== null) {
      const targetRes = await client.query("SELECT id FROM categories WHERE id = $1", [reassignTo]);
      if (!targetRes.rows[0]) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(404).json({ error: "目标迁移分类不存在" });
      }
      await client.query("UPDATE posts SET category_id = $1 WHERE category_id = $2", [
        reassignTo,
        id,
      ]);
    }

    await client.query("DELETE FROM categories WHERE id = $1", [id]);
    await client.query("COMMIT");
    client.release();

    res.json({
      ok: true,
      affectedPosts: postCount,
      reassignedTo: reassignTo,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
    next(err);
  }
});

/* -------------------- Site Settings & Template ------------------ */

router.get("/settings", requireAnyScope("site:read", "profile:read"), async (req, res, next) => {
  try {
    const templates = discoverTemplates();
    const result = await db.query(
      "SELECT active_template, settings, updated_at FROM site_settings WHERE id = 1"
    );
    const row = result.rows[0] || { active_template: "editorial", settings: {}, updated_at: null };
    res.json({
      activeTemplate: resolveTemplateId(row.active_template, templates),
      templates,
      settings: deepMergeSettings(DEFAULT_SETTINGS, row.settings),
      updatedAt: row.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

async function saveSiteSettings({ activeTemplate, settings, patch = false }) {
  const templates = discoverTemplates();
  return withPostTransaction(async (connection) => {
    const { rows: [current] } = await connection.query(
      "SELECT active_template, settings FROM site_settings WHERE id = 1"
    );
    const previousTemplate = resolveTemplateId(current?.active_template, templates);
    const nextTemplate = activeTemplate ? String(activeTemplate) : previousTemplate;
    if (!isValidTemplate(nextTemplate, templates)) return null;

    const nextSettings = patch
      ? mergeSettingsPatch(current?.settings, settings)
      : deepMergeSettings(DEFAULT_SETTINGS, settings || current?.settings);
    const { rows: [saved] } = await connection.query(
      `INSERT INTO site_settings (id, active_template, settings, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         active_template = EXCLUDED.active_template,
         settings = EXCLUDED.settings,
         updated_at = NOW()
       RETURNING updated_at`,
      [nextTemplate, JSON.stringify(nextSettings)]
    );
    return { previousTemplate, activeTemplate: nextTemplate, templates, settings: nextSettings, updatedAt: saved.updated_at };
  });
}

router.put("/settings", requireScope("site:write"), async (req, res, next) => {
  try {
    const saved = await saveSiteSettings({ activeTemplate: req.body?.activeTemplate, settings: req.body?.settings });
    if (!saved) return res.status(400).json({ error: "不支持的模板类型" });
    const { activeTemplate, templates, settings, updatedAt } = saved;
    res.json({ activeTemplate, templates, settings, updatedAt });
  } catch (err) {
    next(err);
  }
});

router.patch("/settings", async (req, res, next) => {
  try {
    const body = req.body || {};
    const patchSettings = body.settings && typeof body.settings === "object" ? body.settings : {};
    const sectionKeys = Object.keys(patchSettings);
    const touchesSite =
      body.activeTemplate !== undefined ||
      sectionKeys.some((k) => k !== "about");
    const touchesProfile = sectionKeys.includes("about");

    const missingScopes = [];
    if (touchesSite && !hasScopes(req.admin, ["site:write"])) {
      missingScopes.push("site:write");
    }
    if (touchesProfile && !hasScopes(req.admin, ["profile:write"])) {
      missingScopes.push("profile:write");
    }
    if (!touchesSite && !touchesProfile && !hasScopes(req.admin, ["site:write", "profile:write"], "any")) {
      missingScopes.push("site:write");
    }
    if (missingScopes.length > 0) {
      return res.status(403).json({
        error: `当前 API Token 缺少权限：${missingScopes.join(", ")}`,
        requiredScopes: missingScopes,
      });
    }

    const saved = await saveSiteSettings({
      activeTemplate: body.activeTemplate,
      settings: patchSettings,
      patch: true,
    });
    if (!saved) return res.status(400).json({ error: "不支持的模板类型" });
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

router.post(
  "/settings/preview-link",
  requireAnyScope("site:read", "profile:read"),
  (req, res) => {
    const template = String(req.body?.template || "").trim();
    if (!isValidTemplate(template)) {
      return res.status(400).json({ error: "不支持的模板类型" });
    }
    const token = createPreviewToken({ template });
    res.json({
      template,
      previewUrl: `/?preview_template=${encodeURIComponent(template)}&preview_token=${encodeURIComponent(token)}`,
    });
  }
);

/* -------------------------- Media Library ----------------------- */

router.get("/media", requireScope("media:read"), async (req, res, next) => {
  try {
    const conditions = [];
    const params = [];

    const folder = req.query.folder ? String(req.query.folder).trim() : "";
    if (folder) {
      params.push(folder);
      conditions.push(`m.folder = $${params.length}`);
    }

    if (req.query.postId !== undefined && req.query.postId !== "") {
      const postId = Number(req.query.postId);
      if (Number.isInteger(postId)) {
        params.push(postId);
        conditions.push(`m.post_id = $${params.length}`);
      }
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [mediaRes, folderRes] = await Promise.all([
      db.query(
        `SELECT m.id, m.filename, m.original_name, m.mime_type, m.size_bytes, m.url,
                m.folder, m.post_id, p.title AS post_title, p.slug AS post_slug, m.created_at
         FROM media m
         LEFT JOIN posts p ON p.id = m.post_id
         ${where}
         ORDER BY m.created_at DESC, m.id DESC`,
        params
      ),
      db.query(
        `SELECT m.folder,
                COUNT(*)::int AS count,
                MAX(m.post_id)::int AS post_id,
                MAX(p.title) AS post_title,
                MAX(p.slug) AS post_slug
         FROM media m
         LEFT JOIN posts p ON p.id = m.post_id
         GROUP BY m.folder
         ORDER BY
           CASE m.folder WHEN 'common' THEN 0 WHEN '_drafts' THEN 1 ELSE 2 END,
           m.folder ASC`
      ),
    ]);

    res.json({ media: mediaRes.rows, folders: folderRes.rows });
  } catch (err) {
    next(err);
  }
});

router.post("/media", requireScope("media:write"), (req, res, next) => {
  upload.single("file")(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || "上传失败" });
    }
    if (!req.file) {
      return res.status(400).json({ error: "请选择需要上传的图片文件" });
    }

    const tmpPath = req.file.path;
    let movedDestPath = null;
    try {
      const { folder, postId } = await resolveUploadTarget(db, {
        postId: req.query.postId ?? req.body?.postId,
        postSlug: req.query.postSlug ?? req.query.slug ?? req.body?.postSlug ?? req.body?.slug,
        folder: req.query.folder ?? req.body?.folder,
        forDraft: req.query.forDraft ?? req.query.draft ?? req.body?.forDraft ?? req.body?.draft,
      });

      const storedFilename = path.posix.join(folder, req.file.filename);
      const destPath = safeResolveUploadPath(storedFilename);
      moveFileSyncCrossDevice(tmpPath, destPath);
      movedDestPath = destPath;

      const url = buildMediaUrl(folder, req.file.filename);
      const inserted = await db.query(
        `INSERT INTO media (filename, original_name, mime_type, size_bytes, url, folder, post_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          storedFilename,
          req.file.originalname,
          req.file.mimetype,
          req.file.size,
          url,
          folder,
          postId,
        ]
      );

      const fetched = await db.query(
        `SELECT m.id, m.filename, m.original_name, m.mime_type, m.size_bytes, m.url,
                m.folder, m.post_id, p.title AS post_title, p.slug AS post_slug, m.created_at
         FROM media m
         LEFT JOIN posts p ON p.id = m.post_id
         WHERE m.id = $1`,
        [inserted.rows[0].id]
      );
      res.status(201).json({ file: fetched.rows[0] });
    } catch (procErr) {
      try {
        if (movedDestPath && fs.existsSync(movedDestPath)) {
          fs.unlinkSync(movedDestPath);
          cleanupEmptyUploadDir(path.dirname(movedDestPath));
        } else if (tmpPath && fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        /* ignore cleanup error */
      }
      if (procErr.status) {
        return res.status(procErr.status).json({ error: procErr.message });
      }
      next(procErr);
    }
  });
});

router.delete("/media/:id", requireScope("media:delete"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "无效媒体 ID" });

    const result = await withPostTransaction(async (connection) => {
      const { rows: [media] } = await connection.query(
        "SELECT filename, url FROM media WHERE id = $1 FOR UPDATE", [id]
      );
      if (!media) return null;
      const references = (await findMediaReferences(connection, [media.url])).get(media.url);
      if (references.length) return { references };
      const filePath = safeResolveUploadPath(media.filename);
      await connection.query("DELETE FROM media WHERE id = $1", [id]);
      return { filePath };
    });
    if (!result) return res.status(404).json({ error: "图片不存在" });
    if (result.references) {
      const references = result.references.filter((reference) => reference.id
        ? hasScopes(req.admin, ["posts:read"])
        : hasScopes(req.admin, [reference.field.startsWith("about.") ? "profile:read" : "site:read"]));
      return res.status(409).json({ error: "图片仍在使用，移除引用后才能删除", references });
    }

    cleanupMediaCopy(result.filePath);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
