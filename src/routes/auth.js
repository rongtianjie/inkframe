const express = require("express");
const db = require("../db/pool");
const { hashPassword, verifyPassword } = require("../utils/password");
const {
  setSessionCookie,
  clearSessionCookie,
  resolveSessionUser,
  requireAdmin,
} = require("../middleware/auth");

const router = express.Router();

// Simple in-memory rate limit for login attempts
const loginAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 15;

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    return { allowed: true };
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryMinutes: Math.ceil((WINDOW_MS - (now - entry.firstAt)) / 60000) };
  }
  return { allowed: true };
}

function recordFailure(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

function clearFailures(ip) {
  loginAttempts.delete(ip);
}

router.post("/login", async (req, res, next) => {
  try {
    const ip = req.ip || "unknown";
    const limit = checkRateLimit(ip);
    if (!limit.allowed) {
      return res.status(429).json({
        error: `登录尝试过多，请 ${limit.retryMinutes} 分钟后再试`,
      });
    }

    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "请输入用户名和密码" });
    }

    const result = await db.query(
      "SELECT id, username, password_hash FROM users WHERE username = $1",
      [username]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      recordFailure(ip);
      return res.status(401).json({ error: "用户名或密码错误" });
    }

    clearFailures(ip);
    setSessionCookie(res, user);
    res.json({ user: { id: user.id, username: user.username } });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get("/me", async (req, res, next) => {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      return res.json({ authenticated: false, user: null });
    }
    res.json({ authenticated: true, user });
  } catch (err) {
    next(err);
  }
});

router.put("/password", requireAdmin, async (req, res, next) => {
  try {
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const newUsername = req.body?.newUsername
      ? String(req.body.newUsername).trim()
      : null;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "请填写当前密码与新密码" });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: "新密码长度至少为 6 位" });
    }
    if (newUsername !== null && newUsername.length < 2) {
      return res.status(400).json({ error: "用户名长度至少为 2 位" });
    }

    const result = await db.query(
      "SELECT id, username, password_hash FROM users WHERE id = $1",
      [req.admin.id]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
      return res.status(400).json({ error: "当前密码不正确" });
    }

    const nextHash = await hashPassword(newPassword);
    const nextUsername = newUsername || user.username;
    const updated = await db.query(
      "UPDATE users SET username = $1, password_hash = $2, updated_at = NOW() WHERE id = $3 RETURNING id, username, password_hash",
      [nextUsername, nextHash, user.id]
    );

    setSessionCookie(res, updated.rows[0]);
    res.json({
      ok: true,
      user: { id: updated.rows[0].id, username: updated.rows[0].username },
    });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "该用户名已存在" });
    }
    next(err);
  }
});

module.exports = router;
