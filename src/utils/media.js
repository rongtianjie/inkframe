const fs = require("fs");
const path = require("path");
const config = require("../config");

const COMMON_FOLDER = "common";
const DRAFTS_FOLDER = "_drafts";
const TEMP_FOLDER = "_tmp";
const RESERVED_FOLDERS = new Set([
  COMMON_FOLDER,
  DRAFTS_FOLDER,
  TEMP_FOLDER,
  "posts",
  "assets",
]);

function sanitizeMediaFolder(raw) {
  const str = String(raw || "")
    .toLowerCase()
    .trim();
  if (str === COMMON_FOLDER) return COMMON_FOLDER;
  if (str === DRAFTS_FOLDER) return DRAFTS_FOLDER;

  const cleaned = str
    .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned === TEMP_FOLDER) {
    return "";
  }
  return cleaned;
}

function safeResolveUploadPath(relPath) {
  const rootDir = path.resolve(config.uploadDir);
  const resolved = path.resolve(rootDir, String(relPath || ""));
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    throw new Error("非法的上传文件路径");
  }
  return resolved;
}

function buildMediaUrl(folder, basename) {
  return `/uploads/${encodeURIComponent(folder)}/${encodeURIComponent(basename)}`;
}

function parseBooleanFlag(val) {
  return val === true || val === "true" || val === "1" || val === 1;
}

function safeDecodeURIComponent(val) {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

async function resolveUploadTarget(db, input = {}) {
  const rawPostId = input.postId;
  const rawPostSlug = input.postSlug ?? input.slug;
  const rawFolder = input.folder;
  const forDraft = parseBooleanFlag(input.forDraft ?? input.draft);

  if (rawPostId !== undefined && rawPostId !== null && String(rawPostId).trim() !== "") {
    const postId = Number(rawPostId);
    if (!Number.isInteger(postId) || postId <= 0) {
      const err = new Error("无效文章 ID");
      err.status = 400;
      throw err;
    }
    const found = await db.query("SELECT id, slug FROM posts WHERE id = $1 AND trashed_at IS NULL", [postId]);
    if (!found.rows[0]) {
      const err = new Error("目标文章不存在");
      err.status = 404;
      throw err;
    }
    const folder = sanitizeMediaFolder(found.rows[0].slug) || `post-${found.rows[0].id}`;
    return { folder, postId: found.rows[0].id };
  }

  if (rawPostSlug !== undefined && rawPostSlug !== null && String(rawPostSlug).trim() !== "") {
    const cleaned = sanitizeMediaFolder(rawPostSlug);
    if (forDraft) {
      if (!cleaned || RESERVED_FOLDERS.has(cleaned)) {
        return { folder: DRAFTS_FOLDER, postId: null };
      }
      const existing = await db.query("SELECT id FROM posts WHERE slug = $1", [cleaned]);
      if (existing.rows[0]) {
        return { folder: DRAFTS_FOLDER, postId: null };
      }
      return { folder: cleaned, postId: null };
    }

    const rawTrimmed = safeDecodeURIComponent(String(rawPostSlug).trim());
    const existing = await db.query(
      "SELECT id, slug FROM posts WHERE trashed_at IS NULL AND (slug = $1 OR slug = $2) LIMIT 1",
      [rawTrimmed, cleaned]
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return {
        folder: sanitizeMediaFolder(row.slug) || `post-${row.id}`,
        postId: row.id,
      };
    }
    if (!cleaned || RESERVED_FOLDERS.has(cleaned)) {
      return { folder: DRAFTS_FOLDER, postId: null };
    }
    return { folder: cleaned, postId: null };
  }

  if (forDraft) {
    return { folder: DRAFTS_FOLDER, postId: null };
  }

  if (rawFolder !== undefined && rawFolder !== null && String(rawFolder).trim() !== "") {
    const cleaned = sanitizeMediaFolder(rawFolder);
    if (cleaned) {
      return { folder: cleaned, postId: null };
    }
  }

  return { folder: COMMON_FOLDER, postId: null };
}

function moveFileSyncCrossDevice(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    fs.copyFileSync(srcPath, destPath);
    fs.unlinkSync(srcPath);
  }
}

function cleanupEmptyUploadDir(dirPath) {
  const rootDir = path.resolve(config.uploadDir);
  const absDir = path.resolve(dirPath);
  if (absDir === rootDir || !absDir.startsWith(rootDir + path.sep)) return;
  const rel = path.relative(rootDir, absDir);
  if (!rel || rel === COMMON_FOLDER || rel === DRAFTS_FOLDER || rel === TEMP_FOLDER) return;
  try {
    const entries = fs.readdirSync(absDir);
    if (entries.length === 0) {
      fs.rmdirSync(absDir);
    }
  } catch {
    /* ignore */
  }
}

function extractReferencedUploadUrls(coverImage, contentMd) {
  const urls = new Set();
  const text = `${String(coverImage || "")}\n${String(contentMd || "")}`;
  const regex = /\/uploads\/[^\s)"'<>\\]+/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    urls.add(match[0]);
  }
  return Array.from(urls);
}

function uploadPathKey(url) {
  return safeDecodeURIComponent(url.split(/[?#]/, 1)[0]);
}

async function findMediaReferences(db, urls, excludePostId = null) {
  const byUrl = new Map(urls.map((url) => [url, []]));
  const byPath = new Map(urls.map((url) => [uploadPathKey(url), byUrl.get(url)]));
  if (!byPath.size) return byUrl;

  const record = (value, reference) => {
    const matches = new Set();
    for (const url of extractReferencedUploadUrls("", value)) {
      const entries = byPath.get(uploadPathKey(url));
      if (entries) matches.add(entries);
    }
    for (const entries of matches) entries.push(reference);
  };

  const { rows: posts } = await db.query(
    `SELECT id, title, cover_image, content_md, trashed_at FROM posts
     WHERE id IS DISTINCT FROM $1::int
       AND (strpos(cover_image, '/uploads/') > 0 OR strpos(content_md, '/uploads/') > 0)
     ORDER BY id`,
    [excludePostId]
  );
  for (const post of posts) {
    const reference = { id: post.id, title: post.title, trashed: Boolean(post.trashed_at) };
    record(post.cover_image, { ...reference, field: "image" });
    record(post.content_md, { ...reference, field: "contentMd" });
  }

  const { rows: [site] } = await db.query("SELECT settings FROM site_settings WHERE id = 1");
  const scanSetting = (value, field) => {
    if (typeof value === "string") record(value, { field });
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        scanSetting(item, field ? `${field}.${key}` : key);
      }
    }
  };
  scanSetting(site?.settings, "");
  return byUrl;
}

async function archivePostMedia(
  db,
  { postId, targetSlug, coverImage = "", contentMd = "", includeDraftOnly = false, mediaCopies }
) {
  const targetFolder = sanitizeMediaFolder(targetSlug) || `post-${postId}`;
  const refs = extractReferencedUploadUrls(coverImage, contentMd);
  if (refs.length === 0) {
    return { coverImage, contentMd, movedCount: 0, linkedCount: 0 };
  }

  // Match both exact stored url and decoded/encoded variants
  const lookupVariants = new Set();
  const variantToRefs = new Map();
  for (const ref of refs) {
    const candidates = [ref];
    const rel = ref.replace(/^\/uploads\//, "");
    const parts = rel.split("/").filter(Boolean);
    if (parts.length >= 2) {
      const decFolder = safeDecodeURIComponent(parts[0]);
      const decFile = safeDecodeURIComponent(parts.slice(1).join("/"));
      candidates.push(buildMediaUrl(decFolder, decFile));
      candidates.push(`/uploads/${decFolder}/${decFile}`);
    }
    for (const c of candidates) {
      lookupVariants.add(c);
      if (!variantToRefs.has(c)) variantToRefs.set(c, new Set());
      variantToRefs.get(c).add(ref);
    }
  }

  const res = await db.query(
    `SELECT id, filename, url, folder, post_id
     FROM media
     WHERE url = ANY($1::text[]) AND post_id IS NULL
     ORDER BY id FOR UPDATE`,
    [Array.from(lookupVariants)]
  );

  const candidates = res.rows.filter((row) =>
    row.folder !== COMMON_FOLDER && (!includeDraftOnly || row.folder === DRAFTS_FOLDER)
  );
  const shared = await findMediaReferences(db, candidates.map((row) => row.url), postId);
  const replacements = new Map();
  let movedCount = 0;
  let linkedCount = 0;

  for (const row of candidates) {
    if (shared.get(row.url).length) continue;

    const basename = path.posix.basename(row.filename);
    const oldSrc = safeResolveUploadPath(row.filename);

    if (row.folder === targetFolder) {
      await db.query("UPDATE media SET post_id = $1 WHERE id = $2", [postId, row.id]);
      linkedCount += 1;
      continue;
    }

    const newFilename = path.posix.join(targetFolder, basename);
    const newUrl = buildMediaUrl(targetFolder, basename);
    const newDest = safeResolveUploadPath(newFilename);

    if (fs.existsSync(oldSrc)) {
      if (mediaCopies) {
        fs.mkdirSync(path.dirname(newDest), { recursive: true });
        fs.copyFileSync(oldSrc, newDest, fs.constants.COPYFILE_EXCL);
        mediaCopies.push({ source: oldSrc, destination: newDest });
      } else {
        moveFileSyncCrossDevice(oldSrc, newDest);
        cleanupEmptyUploadDir(path.dirname(oldSrc));
      }
    }

    await db.query(
      `UPDATE media
       SET filename = $1, folder = $2, url = $3, post_id = $4
       WHERE id = $5`,
      [newFilename, targetFolder, newUrl, postId, row.id]
    );

    replacements.set(row.url, newUrl);
    const matchedRefs = variantToRefs.get(row.url);
    if (matchedRefs) {
      for (const r of matchedRefs) {
        if (r !== newUrl) replacements.set(r, newUrl);
      }
    }
    movedCount += 1;
    linkedCount += 1;
  }

  let nextCover = coverImage;
  let nextContent = contentMd;
  if (replacements.size > 0) {
    for (const [oldUrl, newUrl] of replacements.entries()) {
      if (nextCover) nextCover = nextCover.split(oldUrl).join(newUrl);
      if (nextContent) nextContent = nextContent.split(oldUrl).join(newUrl);
    }
  }

  return {
    coverImage: nextCover,
    contentMd: nextContent,
    movedCount,
    linkedCount,
  };
}

module.exports = {
  COMMON_FOLDER,
  DRAFTS_FOLDER,
  TEMP_FOLDER,
  RESERVED_FOLDERS,
  sanitizeMediaFolder,
  safeResolveUploadPath,
  buildMediaUrl,
  resolveUploadTarget,
  moveFileSyncCrossDevice,
  cleanupEmptyUploadDir,
  archivePostMedia,
  findMediaReferences,
};
