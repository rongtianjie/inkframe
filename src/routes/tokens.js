const express = require("express");
const crypto = require("crypto");
const db = require("../db/pool");
const {
  ALL_SCOPES,
  SCOPE_PRESETS,
  normalizeScopes,
  hashApiToken,
  requireSessionOnly,
} = require("../middleware/auth");

const router = express.Router();

router.get("/whoami", (req, res) => {
  res.json({
    user: {
      id: req.admin.id,
      username: req.admin.username,
    },
    authType: req.admin.authType,
    tokenId: req.admin.tokenId || null,
    tokenName: req.admin.tokenName || null,
    scopes: req.admin.scopes || [],
    allScopes: ALL_SCOPES,
    presets: SCOPE_PRESETS,
  });
});

router.get("/tokens", requireSessionOnly, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id, name, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [req.admin.id]
    );
    res.json({
      tokens: result.rows,
      allScopes: ALL_SCOPES,
      presets: SCOPE_PRESETS,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/tokens", requireSessionOnly, async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res.status(400).json({ error: "请输入 Token 名称" });
    }
    if (name.length > 80) {
      return res.status(400).json({ error: "Token 名称不能超过 80 个字符" });
    }

    const preset = req.body?.preset ? String(req.body.preset).trim() : null;
    const scopes = normalizeScopes(req.body?.scopes, preset);

    let expiresAt = null;
    if (req.body?.expiresInDays !== undefined && req.body?.expiresInDays !== null && req.body?.expiresInDays !== "") {
      const days = Number(req.body.expiresInDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        return res.status(400).json({ error: "有效期天数必须在 1 到 3650 之间" });
      }
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }

    const rawToken = `fn_${crypto.randomBytes(24).toString("base64url")}`;
    const tokenPrefix = `${rawToken.slice(0, 12)}...`;
    const tokenHash = hashApiToken(rawToken);

    const inserted = await db.query(
      `INSERT INTO api_tokens (user_id, name, token_prefix, token_hash, scopes, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at`,
      [req.admin.id, name, tokenPrefix, tokenHash, JSON.stringify(scopes), expiresAt]
    );

    res.status(201).json({
      token: rawToken,
      record: inserted.rows[0],
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/tokens/:id", requireSessionOnly, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "无效 Token ID" });
    }

    if (req.query.purge === "1") {
      const deleted = await db.query(
        "DELETE FROM api_tokens WHERE id = $1 AND user_id = $2 AND revoked_at IS NOT NULL RETURNING id",
        [id, req.admin.id]
      );
      if (!deleted.rows[0]) {
        return res.status(404).json({ error: "未找到已吊销的 Token 记录" });
      }
      return res.json({ ok: true, purged: true });
    }

    const updated = await db.query(
      `UPDATE api_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING id, revoked_at`,
      [id, req.admin.id]
    );
    if (!updated.rows[0]) {
      return res.status(404).json({ error: "Token 不存在" });
    }
    res.json({ ok: true, revokedAt: updated.rows[0].revoked_at });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
