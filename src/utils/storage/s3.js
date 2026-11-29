const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

function encodeRfc3986(str) {
  return encodeURIComponent(String(str)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function sha256FileHex(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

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

function parseS3ListXml(xml) {
  const items = [];
  const contentsRe = /<(?:[a-zA-Z0-9_-]+:)?Contents\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Contents>/gi;
  let match;
  while ((match = contentsRe.exec(xml)) !== null) {
    const block = match[1];
    const key = extractXmlTag(block, "Key");
    const size = Number(extractXmlTag(block, "Size") || 0);
    const lastModified = extractXmlTag(block, "LastModified");
    const etag = extractXmlTag(block, "ETag").replace(/^"|"$/g, "");
    if (key) {
      items.push({ key, size, lastModified, etag });
    }
  }
  const isTruncated = extractXmlTag(xml, "IsTruncated").toLowerCase() === "true";
  const nextContinuationToken = extractXmlTag(xml, "NextContinuationToken");
  return { items, isTruncated, nextContinuationToken };
}

function normalizePrefix(prefix) {
  const cleaned = String(prefix || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  return cleaned ? `${cleaned}/` : "";
}

/**
 * Create an S3-compatible remote storage client using AWS SigV4 and built-in fetch.
 */
function createS3Client(cfg, { fetchImpl = fetch } = {}) {
  const endpointRaw = String(cfg?.endpoint || "").trim();
  const bucket = String(cfg?.bucket || "").trim();
  const region = String(cfg?.region || "us-east-1").trim() || "us-east-1";
  const accessKeyId = String(cfg?.accessKeyId || "").trim();
  const secretAccessKey = String(cfg?.secretAccessKey || "").trim();
  const prefix = normalizePrefix(cfg?.prefix || "");
  const forcePathStyle = Boolean(cfg?.forcePathStyle);

  if (!endpointRaw || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("S3 配置不完整，请填写 Endpoint、Bucket、Access Key 与 Secret Key");
  }

  let endpointUrl;
  try {
    endpointUrl = new URL(endpointRaw);
  } catch {
    throw new Error("S3 Endpoint URL 格式无效");
  }
  if (!["http:", "https:"].includes(endpointUrl.protocol)) {
    throw new Error("S3 Endpoint 仅支持 http 或 https 协议");
  }

  function buildTargetUrl(objectKey = "", queryObj = {}) {
    const base = new URL(endpointUrl.toString());
    const basePath = base.pathname.replace(/\/+$/, "");
    const cleanKey = String(objectKey || "").replace(/^\/+/, "");
    const keySegments = cleanKey
      ? cleanKey.split("/").map((seg) => encodeRfc3986(seg)).join("/")
      : "";

    if (forcePathStyle) {
      base.pathname = `${basePath}/${encodeRfc3986(bucket)}${keySegments ? `/${keySegments}` : ""}`;
    } else {
      base.hostname = `${bucket}.${base.hostname}`;
      base.pathname = `${basePath}/${keySegments}`;
    }

    const sortedKeys = Object.keys(queryObj)
      .filter((k) => queryObj[k] !== undefined && queryObj[k] !== null)
      .sort();
    base.search = sortedKeys
      .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryObj[k])}`)
      .join("&");
    return base;
  }

  function signHeaders({ method, url, payloadHash, extraHeaders = {} }) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);

    const headers = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };

    const canonicalHeadersList = Object.keys(headers)
      .map((k) => [k.toLowerCase(), String(headers[k]).trim().replace(/\s+/g, " ")])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    const canonicalHeaders = canonicalHeadersList
      .map(([k, v]) => `${k}:${v}\n`)
      .join("");
    const signedHeaders = canonicalHeadersList.map(([k]) => k).join(";");

    const canonicalQuery = url.search
      ? url.search
          .slice(1)
          .split("&")
          .filter(Boolean)
          .sort()
          .join("&")
      : "";

    const canonicalRequest = [
      method.toUpperCase(),
      url.pathname || "/",
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, "s3");
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = crypto
      .createHmac("sha256", kSigning)
      .update(stringToSign, "utf8")
      .digest("hex");

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const outHeaders = { ...headers, authorization };
    delete outHeaders.host;
    return outHeaders;
  }

  async function request({ method, objectKey = "", query = {}, body, payloadHash, extraHeaders = {}, timeoutMs = 30000 }) {
    const url = buildTargetUrl(objectKey, query);
    const hash = payloadHash ?? sha256Hex(body || "");
    const headers = signHeaders({ method, url, payloadHash: hash, extraHeaders });
    const fetchOpts = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== undefined) {
      fetchOpts.body = body;
      if (typeof body.getReader === "function") {
        fetchOpts.duplex = "half";
      }
    }
    return fetchImpl(url.toString(), fetchOpts);
  }

  function resolveKey(filename) {
    const clean = path.posix.basename(String(filename || ""));
    if (!clean || clean === "." || clean === "..") {
      throw new Error("无效备份文件名");
    }
    return `${prefix}${clean}`;
  }

  async function testConnection() {
    const res = await request({
      method: "GET",
      query: { "list-type": "2", "max-keys": "1", ...(prefix ? { prefix } : {}) },
      timeoutMs: 15000,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const msg = extractXmlTag(text, "Message") || `HTTP ${res.status}`;
      throw new Error(`S3 连接测试失败: ${msg}`);
    }
    return { ok: true };
  }

  async function uploadFile(filename, localPath) {
    const key = resolveKey(filename);
    const stat = await fsp.stat(localPath);
    const payloadHash = await sha256FileHex(localPath);
    const stream = Readable.toWeb(fs.createReadStream(localPath));

    const res = await request({
      method: "PUT",
      objectKey: key,
      body: stream,
      payloadHash,
      extraHeaders: {
        "content-type": "application/zip",
        "content-length": String(stat.size),
      },
      timeoutMs: 300000,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const msg = extractXmlTag(text, "Message") || `HTTP ${res.status}`;
      throw new Error(`S3 上传备份失败: ${msg}`);
    }
    return { remoteKey: key, sizeBytes: stat.size };
  }

  async function listBackups() {
    const results = [];
    let continuationToken = "";
    for (let page = 0; page < 10; page++) {
      const query = {
        "list-type": "2",
        "max-keys": "100",
        ...(prefix ? { prefix } : {}),
        ...(continuationToken ? { "continuation-token": continuationToken } : {}),
      };
      const res = await request({ method: "GET", query, timeoutMs: 20000 });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const msg = extractXmlTag(text, "Message") || `HTTP ${res.status}`;
        throw new Error(`获取 S3 备份列表失败: ${msg}`);
      }
      const xml = await res.text();
      const parsed = parseS3ListXml(xml);
      for (const item of parsed.items) {
        if (!item.key.toLowerCase().endsWith(".zip")) continue;
        const name = path.posix.basename(item.key);
        results.push({
          filename: name,
          remoteKey: item.key,
          sizeBytes: item.size,
          lastModified: item.lastModified || null,
        });
      }
      if (!parsed.isTruncated || !parsed.nextContinuationToken) break;
      continuationToken = parsed.nextContinuationToken;
    }
    results.sort((a, b) => {
      const ta = a.lastModified ? Date.parse(a.lastModified) : 0;
      const tb = b.lastModified ? Date.parse(b.lastModified) : 0;
      if (tb !== ta) return tb - ta;
      return b.filename.localeCompare(a.filename);
    });
    return results;
  }

  async function downloadFile(remoteKeyOrFilename, destPath) {
    const key = remoteKeyOrFilename.includes("/") || !prefix
      ? String(remoteKeyOrFilename).replace(/^\/+/, "")
      : resolveKey(remoteKeyOrFilename);
    if (prefix && !key.startsWith(prefix)) {
      throw new Error("禁止访问配置前缀之外的对象");
    }
    const res = await request({
      method: "GET",
      objectKey: key,
      timeoutMs: 300000,
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      const msg = extractXmlTag(text, "Message") || `HTTP ${res.status}`;
      throw new Error(`S3 下载备份失败: ${msg}`);
    }
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destPath, { mode: 0o600 }));
  }

  async function deleteFile(remoteKeyOrFilename) {
    const key = remoteKeyOrFilename.includes("/") || !prefix
      ? String(remoteKeyOrFilename).replace(/^\/+/, "")
      : resolveKey(remoteKeyOrFilename);
    if (prefix && !key.startsWith(prefix)) {
      throw new Error("禁止删除配置前缀之外的对象");
    }
    const res = await request({
      method: "DELETE",
      objectKey: key,
      timeoutMs: 20000,
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => "");
      const msg = extractXmlTag(text, "Message") || `HTTP ${res.status}`;
      throw new Error(`S3 删除备份失败: ${msg}`);
    }
  }

  return {
    protocol: "s3",
    testConnection,
    uploadFile,
    listBackups,
    downloadFile,
    deleteFile,
    _signHeaders: signHeaders,
    _buildTargetUrl: buildTargetUrl,
  };
}

module.exports = {
  createS3Client,
  parseS3ListXml,
};
