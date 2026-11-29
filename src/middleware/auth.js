const crypto = require("crypto");
const config = require("../config");
const db = require("../db/pool");

const COOKIE_NAME = "blog_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const ALL_SCOPES = [
  "posts:read",
  "posts:write",
  "posts:delete",
  "categories:read",
  "categories:write",
  "categories:delete",
  "media:read",
  "media:write",
  "media:delete",
  "profile:read",
  "profile:write",
  "site:read",
  "site:write",
];

const VALID_SCOPES = new Set(ALL_SCOPES);

const SCOPE_PRESETS = {
  read: ["posts:read", "categories:read", "media:read", "profile:read", "site:read"],
  editor: [
    "posts:read",
    "posts:write",
    "categories:read",
    "categories:write",
    "media:read",
    "media:write",
    "profile:read",
    "profile:write",
    "site:read",
  ],
  admin: [...ALL_SCOPES],
};

function normalizeScopes(input, preset = null) {
  if (preset && SCOPE_PRESETS[preset]) {
    return [...SCOPE_PRESETS[preset]];
  }
  if (Array.isArray(input)) {
    const filtered = input
      .map((s) => String(s || "").trim())
      .filter((s) => VALID_SCOPES.has(s));
    if (filtered.length > 0) {
      return Array.from(new Set(filtered));
    }
  }
  return [...SCOPE_PRESETS.read];
}

function hashApiToken(rawToken) {
  return crypto
    .createHash("sha256")
    .update(String(rawToken || ""))
    .digest("hex");
}

function signPayload(payloadStr) {
  return crypto
    .createHmac("sha256", config.sessionSecret)
    .update(payloadStr)
    .digest("base64url");
}

function pwFingerprint(passwordHash) {
  return crypto
    .createHmac("sha256", config.sessionSecret)
    .update(String(passwordHash))
    .digest("hex")
    .slice(0, 12);
}

function createSignedPayload(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

function verifySignedPayload(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function createSessionToken(user) {
  return createSignedPayload({
    uid: user.id,
    username: user.username,
    pw: pwFingerprint(user.password_hash),
    exp: Date.now() + SESSION_TTL_MS,
  });
}

function verifySessionToken(token) {
  const payload = verifySignedPayload(token);
  if (!payload || !payload.uid) return null;
  return payload;
}

function createPreviewToken({ slug = null, postId = null, template = null, ttlMs = PREVIEW_TTL_MS } = {}) {
  return createSignedPayload({
    type: "preview",
    slug: slug || null,
    postId,
    template: template || null,
    exp: Date.now() + ttlMs,
  });
}

function verifyPreviewToken(token) {
  const payload = verifySignedPayload(token);
  if (!payload || payload.type !== "preview") return null;
  return payload;
}

function setSessionCookie(res, user) {
  const token = createSessionToken(user);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/",
  });
}

async function resolveSessionUser(req) {
  const token = req.cookies?.[COOKIE_NAME];
  const payload = verifySessionToken(token);
  if (!payload) return null;

  const result = await db.query(
    "SELECT id, username, password_hash FROM users WHERE id = $1",
    [payload.uid]
  );
  const user = result.rows[0];
  if (!user) return null;
  if (pwFingerprint(user.password_hash) !== payload.pw) return null;

  return {
    id: user.id,
    username: user.username,
    authType: "session",
    scopes: [...ALL_SCOPES],
  };
}

async function resolveBearerTokenUser(req) {
  const authHeader = String(req.headers?.authorization || "");
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const tokenHash = hashApiToken(rawToken);
  const result = await db.query(
    `SELECT t.id AS token_id, t.name AS token_name, t.scopes, t.expires_at, t.revoked_at,
            u.id AS user_id, u.username
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1`,
    [tokenHash]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.revoked_at) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;

  db.query("UPDATE api_tokens SET last_used_at = NOW() WHERE id = $1", [row.token_id]).catch(
    () => {}
  );

  return {
    id: row.user_id,
    username: row.username,
    authType: "token",
    tokenId: row.token_id,
    tokenName: row.token_name,
    scopes: normalizeScopes(row.scopes),
  };
}

async function requireAdmin(req, res, next) {
  try {
    const authHeader = String(req.headers?.authorization || "");
    let user = null;
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      user = await resolveBearerTokenUser(req);
      if (!user) {
        return res.status(401).json({ error: "API Token 无效、已过期或已被吊销" });
      }
    } else {
      user = await resolveSessionUser(req);
    }

    if (!user) {
      return res.status(401).json({ error: "未登录或登录已过期，请先登录" });
    }
    req.admin = user;
    next();
  } catch (err) {
    next(err);
  }
}

function hasScopes(admin, requiredScopes = [], mode = "all") {
  if (!admin) return false;
  if (admin.authType === "session") return true;
  const owned = new Set(admin.scopes || []);
  if (mode === "any") {
    return requiredScopes.some((s) => owned.has(s));
  }
  return requiredScopes.every((s) => owned.has(s));
}

function requireScope(...scopes) {
  return (req, res, next) => {
    if (!hasScopes(req.admin, scopes, "all")) {
      return res.status(403).json({
        error: `当前 API Token 缺少权限：${scopes.join(", ")}`,
        requiredScopes: scopes,
      });
    }
    next();
  };
}

function requireAnyScope(...scopes) {
  return (req, res, next) => {
    if (!hasScopes(req.admin, scopes, "any")) {
      return res.status(403).json({
        error: `当前 API Token 缺少所需权限之一：${scopes.join(" / ")}`,
        requiredScopes: scopes,
      });
    }
    next();
  };
}

function requireSessionOnly(req, res, next) {
  if (!req.admin || req.admin.authType !== "session") {
    return res.status(403).json({ error: "此操作仅限管理员网页登录会话执行" });
  }
  next();
}

module.exports = {
  COOKIE_NAME,
  ALL_SCOPES,
  SCOPE_PRESETS,
  normalizeScopes,
  hashApiToken,
  createPreviewToken,
  verifyPreviewToken,
  setSessionCookie,
  clearSessionCookie,
  resolveSessionUser,
  requireAdmin,
  hasScopes,
  requireScope,
  requireAnyScope,
  requireSessionOnly,
};
