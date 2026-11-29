const fs = require("fs");
const path = require("path");

function parseScalar(raw) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (val === "true") return true;
  if (val === "false") return false;
  if (val === "null" || val === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(val)) return Number(val);
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    try {
      if (val.startsWith('"')) return JSON.parse(val);
    } catch {
      /* fallback */
    }
    return val.slice(1, -1);
  }
  if ((val.startsWith("[") && val.endsWith("]")) || (val.startsWith("{") && val.endsWith("}"))) {
    try {
      return JSON.parse(val);
    } catch {
      if (val.startsWith("[") && val.endsWith("]")) {
        return val
          .slice(1, -1)
          .split(",")
          .map((item) => parseScalar(item))
          .filter((item) => item !== "");
      }
    }
  }
  return val;
}

function parseFrontmatter(rawText) {
  const normalized = String(rawText || "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { data: {}, body: normalized };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  const eofEndIdx = endIdx === -1 && normalized.endsWith("\n---") ? normalized.length - 4 : -1;
  const splitIdx = endIdx !== -1 ? endIdx : eofEndIdx;
  if (splitIdx === -1) {
    return { data: {}, body: normalized };
  }

  const yamlBlock = normalized.slice(4, splitIdx);
  const body = normalized.slice(splitIdx + (endIdx !== -1 ? 5 : 4)).replace(/^\n+/, "");
  const data = {};
  const lines = yamlBlock.split("\n");

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }

    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) {
      i += 1;
      continue;
    }

    const key = match[1];
    const rest = match[2].trim();

    if (rest) {
      data[key] = parseScalar(rest);
      i += 1;
      continue;
    }

    // Parse indented list (- item or - key: val)
    const items = [];
    let j = i + 1;
    while (j < lines.length) {
      const sub = lines[j];
      if (!sub.trim()) {
        j += 1;
        continue;
      }
      if (!/^\s+/.test(sub)) break;
      const itemMatch = sub.match(/^\s+-\s*(.*)$/);
      if (itemMatch) {
        const itemContent = itemMatch[1].trim();
        const kvMatch = itemContent.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (kvMatch) {
          const obj = { [kvMatch[1]]: parseScalar(kvMatch[2]) };
          let k = j + 1;
          while (k < lines.length) {
            const nextSub = lines[k];
            if (/^\s{4,}[A-Za-z0-9_-]+\s*:/.test(nextSub)) {
              const inner = nextSub.trim().match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
              if (inner) obj[inner[1]] = parseScalar(inner[2]);
              k += 1;
            } else {
              break;
            }
          }
          items.push(obj);
          j = k;
          continue;
        }
        items.push(parseScalar(itemContent));
      }
      j += 1;
    }
    data[key] = items;
    i = j;
  }

  return { data, body };
}

function formatYamlValue(val) {
  if (val === null || val === undefined) return '""';
  if (typeof val === "boolean" || typeof val === "number") return String(val);
  return JSON.stringify(String(val));
}

function serializePostToMarkdown(post) {
  const lines = ["---"];
  const scalarFields = [
    ["id", post.id],
    ["slug", post.slug],
    ["title", post.title],
    ["status", post.status],
    ["category", post.category],
    ["categoryId", post.categoryId],
    ["deck", post.deck],
    ["excerpt", post.excerpt],
    ["place", post.place],
    ["placeChar", post.placeChar],
    ["coords", post.coords],
    ["coverImage", post.image],
    ["coverAlt", post.imageAlt],
    ["heroCaption", post.heroCaption],
    ["keywords", post.keywords],
    ["readTime", post.readTime],
    ["isFeatured", Boolean(post.isFeatured)],
    ["publishedAt", post.status === "draft" && post.firstPublishedAt === null
      ? post.draftPublishDate
      : post.publishedAt],
    ["updatedAt", post.updatedAt],
  ];

  for (const [key, val] of scalarFields) {
    if (key === "categoryId" && val === null) {
      lines.push("categoryId: null");
      continue;
    }
    if (val === undefined || val === null || val === "") continue;
    lines.push(`${key}: ${formatYamlValue(val)}`);
  }

  if (Array.isArray(post.featuredTitle) && post.featuredTitle.length > 0) {
    lines.push(`featuredTitle: ${JSON.stringify(post.featuredTitle)}`);
  }

  if (Array.isArray(post.tags) && post.tags.length > 0) {
    lines.push("tags:");
    for (const tag of post.tags) {
      lines.push(`  - ${formatYamlValue(tag)}`);
    }
  }

  if (Array.isArray(post.notes) && post.notes.length > 0) {
    lines.push("notes:");
    for (const note of post.notes) {
      lines.push(`  - label: ${formatYamlValue(note.label)}`);
      lines.push(`    value: ${formatYamlValue(note.value)}`);
    }
  }

  lines.push("---", "");
  lines.push(String(post.contentMd || "").trimEnd(), "");
  return lines.join("\n");
}

function isLocalImageRef(target) {
  const ref = String(target || "").trim();
  if (!ref) return false;
  if (/^(https?:|data:|blob:|#)/i.test(ref)) return false;
  if (ref.startsWith("/uploads/") || ref.startsWith("/assets/")) return false;
  return true;
}

function hasLocalImageRefs(markdown, coverImage) {
  const coverRef = String(coverImage || "").trim().replace(/^<|>$/g, "");
  if (isLocalImageRef(coverRef)) return true;

  const segments = String(markdown || "").split(/(```[\s\S]*?```)/g);
  const mdImgRegex = /!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;
  for (let i = 0; i < segments.length; i += 2) {
    let m;
    while ((m = mdImgRegex.exec(segments[i])) !== null) {
      if (isLocalImageRef(m[2])) return true;
    }
    mdImgRegex.lastIndex = 0;
  }
  return false;
}

async function resolveAndUploadLocalImage(
  target,
  baseDir,
  client,
  cache = new Map(),
  uploadOptions = {}
) {
  const cleaned = String(target || "").trim().replace(/^<|>$/g, "");
  if (!isLocalImageRef(cleaned)) {
    return { url: cleaned, uploaded: false };
  }

  const candidatePath = path.isAbsolute(cleaned)
    ? cleaned
    : path.resolve(baseDir || process.cwd(), cleaned);

  if (!fs.existsSync(candidatePath)) {
    return { url: cleaned, uploaded: false, missingPath: candidatePath };
  }

  if (cache.has(candidatePath)) {
    return { url: cache.get(candidatePath), uploaded: false, cached: true };
  }

  const uploadedFile = await client.uploadMediaFile(candidatePath, uploadOptions);
  cache.set(candidatePath, uploadedFile.url);
  return { url: uploadedFile.url, uploaded: true, file: uploadedFile };
}

async function processMarkdownLocalImages(
  markdown,
  baseDir,
  client,
  cache = new Map(),
  uploadOptions = {}
) {
  const src = String(markdown || "");
  // Split around fenced code blocks so code examples aren't rewritten
  const segments = src.split(/(```[\s\S]*?```)/g);
  const uploadedFiles = [];

  for (let i = 0; i < segments.length; i += 2) {
    let chunk = segments[i];
    const matches = [];
    const mdImgRegex = /!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;
    let m;
    while ((m = mdImgRegex.exec(chunk)) !== null) {
      matches.push({
        full: m[0],
        alt: m[1],
        target: m[2],
        titlePart: m[3] || "",
      });
    }

    for (const item of matches) {
      const res = await resolveAndUploadLocalImage(
        item.target,
        baseDir,
        client,
        cache,
        uploadOptions
      );
      if (res.uploaded && res.file) {
        uploadedFiles.push({ localPath: item.target, url: res.url });
      }
      if (res.url !== item.target) {
        const replacement = `![${item.alt}](${res.url}${item.titlePart})`;
        chunk = chunk.replace(item.full, replacement);
      }
    }
    segments[i] = chunk;
  }

  return {
    markdown: segments.join(""),
    uploadedImages: uploadedFiles,
  };
}

function extractTitleFromMarkdown(body) {
  const lines = String(body || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^#\s+(.+)$/);
    if (match) {
      const remaining = [...lines.slice(0, i), ...lines.slice(i + 1)]
        .join("\n")
        .replace(/^\n+/, "");
      return { title: match[1].trim(), body: remaining };
    }
    break;
  }
  return { title: "", body };
}

module.exports = {
  parseFrontmatter,
  serializePostToMarkdown,
  isLocalImageRef,
  hasLocalImageRefs,
  resolveAndUploadLocalImage,
  processMarkdownLocalImages,
  extractTitleFromMarkdown,
};
