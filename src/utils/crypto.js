const crypto = require("crypto");
const config = require("../config");

const CIPHER_PREFIX = "v1:";
const KEY_SALT = "inkframe-backup-secrets-v1";
const KEY_INFO = "aes-256-gcm";

/**
 * Derive a 32-byte encryption key from BACKUP_ENCRYPTION_KEY or SESSION_SECRET.
 */
function deriveKey(secretOverride = null) {
  const secret = String(
    secretOverride ?? (config.backupEncryptionKey || config.sessionSecret)
  );
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(secret, "utf8"), KEY_SALT, KEY_INFO, 32)
  );
}

/**
 * Encrypt a plaintext string using AES-256-GCM.
 */
function encryptSecret(plaintext, secretOverride = null) {
  if (plaintext === null || plaintext === undefined || plaintext === "") {
    return "";
  }
  const key = deriveKey(secretOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt an AES-256-GCM ciphertext produced by encryptSecret.
 */
function decryptSecret(ciphertext, secretOverride = null) {
  if (!ciphertext) return "";
  const raw = String(ciphertext);
  if (!raw.startsWith(CIPHER_PREFIX)) {
    throw new Error("不支持的密钥加密格式");
  }
  const parts = raw.slice(CIPHER_PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("加密密钥结构损坏");
  }
  const [ivHex, tagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const encrypted = Buffer.from(dataHex, "hex");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("加密参数长度无效");
  }
  const key = deriveKey(secretOverride);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

module.exports = {
  encryptSecret,
  decryptSecret,
};
