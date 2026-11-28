const crypto = require("crypto");
const config = require("../config");
const db = require("../db/pool");

const COOKIE_NAME = "blog_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

function createSessionToken(user) {
  const payload = {
    uid: user.id,
    username: user.username,
    pw: pwFingerprint(user.password_hash),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

function verifySessionToken(token) {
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
    if (!payload || !payload.uid || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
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

  return { id: user.id, username: user.username };
}

async function requireAdmin(req, res, next) {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      return res.status(401).json({ error: "未登录或登录已过期，请先登录" });
    }
    req.admin = user;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  COOKIE_NAME,
  setSessionCookie,
  clearSessionCookie,
  resolveSessionUser,
  requireAdmin,
};
