const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, "&");
}

function extractXmlTag(xml, tag) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tag}>`, "i");
  const match = re.exec(xml);
  return match ? decodeXmlEntities(match[1].trim()) : "";
}

function parseWebdavPropfindXml(xml, dirPathname) {
  const items = [];
  const respRe = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
  const cleanDir = dirPathname.replace(/\/+$/, "");
  let match;
  while ((match = respRe.exec(xml)) !== null) {
    const block = match[1];
    const hrefRaw = extractXmlTag(block, "href");
    if (!hrefRaw) continue;
    let pathname;
    try {
      pathname = new URL(hrefRaw, "http://localhost").pathname;
    } catch {
      pathname = hrefRaw;
    }
    const normalizedPath = pathname.replace(/\/+$/, "");
    if (normalizedPath === cleanDir) continue;

    const resourceType = extractXmlTag(block, "resourcetype");
    if (/<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(resourceType) || pathname.endsWith("/")) {
      continue;
    }

    const decodedName = decodeURIComponent(path.posix.basename(normalizedPath));
    if (!decodedName.toLowerCase().endsWith(".zip")) continue;

    const size = Number(extractXmlTag(block, "getcontentlength") || 0);
    const lastModifiedRaw = extractXmlTag(block, "getlastmodified");
    const lastModified = lastModifiedRaw ? new Date(lastModifiedRaw).toISOString() : null;
    items.push({
      filename: decodedName,
      remoteKey: decodedName,
      sizeBytes: Number.isFinite(size) ? size : 0,
      lastModified: lastModified && !Number.isNaN(Date.parse(lastModified)) ? lastModified : null,
    });
  }
  return items;
}

function normalizeRemotePath(remotePath) {
  const segments = String(remotePath || "")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..");
  return segments;
}

/**
 * Create a WebDAV remote storage client using Basic Auth and built-in fetch.
 */
function createWebdavClient(cfg, { fetchImpl = fetch } = {}) {
  const urlRaw = String(cfg?.url || "").trim();
  const username = String(cfg?.username || "").trim();
  const password = String(cfg?.password || "");
  const remoteSegments = normalizeRemotePath(cfg?.remotePath || "");

  if (!urlRaw || !username || !password) {
    throw new Error("WebDAV 配置不完整，请填写服务地址、用户名与密码");
  }

  let baseUrl;
  try {
    baseUrl = new URL(urlRaw);
  } catch {
    throw new Error("WebDAV 服务地址 URL 格式无效");
  }
  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new Error("WebDAV 仅支持 http 或 https 协议");
  }

  const authHeader = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;

  function buildUrl(extraSegments = [], isDir = false) {
    const u = new URL(baseUrl.toString());
    const baseSegs = u.pathname.split("/").filter(Boolean);
    const all = [...baseSegs, ...extraSegments].map((s) => encodeURIComponent(decodeSafe(s)));
    u.pathname = `/${all.join("/")}${isDir && all.length ? "/" : ""}`;
    u.search = "";
    return u;
  }

  function decodeSafe(str) {
    try {
      return decodeURIComponent(str);
    } catch {
      return str;
    }
  }

  async function ensureDirectory() {
    const acc = [];
    for (const seg of remoteSegments) {
      acc.push(seg);
      const dirUrl = buildUrl(acc, true);
      const res = await fetchImpl(dirUrl.toString(), {
        method: "MKCOL",
        headers: { authorization: authHeader },
        signal: AbortSignal.timeout(15000),
      });
      if (![200, 201, 204, 301, 302, 405].includes(res.status)) {
        throw new Error(`创建 WebDAV 目录失败 (HTTP ${res.status})`);
      }
    }
  }

  const propfindBody = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:resourcetype/>
  </d:prop>
</d:propfind>`;

  async function testConnection() {
    const rootUrl = buildUrl([], true);
    const res = await fetchImpl(rootUrl.toString(), {
      method: "PROPFIND",
      headers: {
        authorization: authHeader,
        depth: "0",
        "content-type": "application/xml; charset=utf-8",
      },
      body: propfindBody,
      signal: AbortSignal.timeout(15000),
    });
    if (![200, 207].includes(res.status)) {
      throw new Error(`WebDAV 连接测试失败 (HTTP ${res.status})`);
    }
    if (remoteSegments.length > 0) {
      await ensureDirectory();
    }
    return { ok: true };
  }

  function safeFilename(filename) {
    const base = path.posix.basename(String(filename || ""));
    if (!base || base === "." || base === "..") {
      throw new Error("无效备份文件名");
    }
    return base;
  }

  async function uploadFile(filename, localPath) {
    const name = safeFilename(filename);
    await ensureDirectory();
    const stat = await fsp.stat(localPath);
    const targetUrl = buildUrl([...remoteSegments, name], false);
    const stream = Readable.toWeb(fs.createReadStream(localPath));

    const res = await fetchImpl(targetUrl.toString(), {
      method: "PUT",
      headers: {
        authorization: authHeader,
        "content-type": "application/zip",
        "content-length": String(stat.size),
      },
      body: stream,
      duplex: "half",
      signal: AbortSignal.timeout(300000),
    });
    if (![200, 201, 204].includes(res.status)) {
      throw new Error(`WebDAV 上传备份失败 (HTTP ${res.status})`);
    }
    return { remoteKey: name, sizeBytes: stat.size };
  }

  async function listBackups() {
    const dirUrl = buildUrl(remoteSegments, true);
    const res = await fetchImpl(dirUrl.toString(), {
      method: "PROPFIND",
      headers: {
        authorization: authHeader,
        depth: "1",
        "content-type": "application/xml; charset=utf-8",
      },
      body: propfindBody,
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404) return [];
    if (![200, 207].includes(res.status)) {
      throw new Error(`获取 WebDAV 备份列表失败 (HTTP ${res.status})`);
    }
    const xml = await res.text();
    const items = parseWebdavPropfindXml(xml, dirUrl.pathname);
    items.sort((a, b) => {
      const ta = a.lastModified ? Date.parse(a.lastModified) : 0;
      const tb = b.lastModified ? Date.parse(b.lastModified) : 0;
      if (tb !== ta) return tb - ta;
      return b.filename.localeCompare(a.filename);
    });
    return items;
  }

  async function downloadFile(remoteKeyOrFilename, destPath) {
    const name = safeFilename(remoteKeyOrFilename);
    const targetUrl = buildUrl([...remoteSegments, name], false);
    const res = await fetchImpl(targetUrl.toString(), {
      method: "GET",
      headers: { authorization: authHeader },
      signal: AbortSignal.timeout(300000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`WebDAV 下载备份失败 (HTTP ${res.status})`);
    }
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destPath, { mode: 0o600 }));
  }

  async function deleteFile(remoteKeyOrFilename) {
    const name = safeFilename(remoteKeyOrFilename);
    const targetUrl = buildUrl([...remoteSegments, name], false);
    const res = await fetchImpl(targetUrl.toString(), {
      method: "DELETE",
      headers: { authorization: authHeader },
      signal: AbortSignal.timeout(20000),
    });
    if (![200, 202, 204, 404].includes(res.status)) {
      throw new Error(`WebDAV 删除备份失败 (HTTP ${res.status})`);
    }
  }

  return {
    protocol: "webdav",
    testConnection,
    uploadFile,
    listBackups,
    downloadFile,
    deleteFile,
  };
}

module.exports = {
  createWebdavClient,
  parseWebdavPropfindXml,
};
