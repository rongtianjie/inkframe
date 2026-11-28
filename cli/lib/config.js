const fs = require("fs");
const os = require("os");
const path = require("path");

function getConfigPath() {
  if (process.env.FIELD_NOTES_CONFIG) {
    return path.resolve(process.env.FIELD_NOTES_CONFIG);
  }
  return path.join(os.homedir(), ".config", "field-notes", "config.json");
}

function loadConfigFile() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return { activeProfile: null, profiles: {} };
  }
  try {
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      activeProfile: parsed.activeProfile || null,
      profiles: parsed.profiles && typeof parsed.profiles === "object" ? parsed.profiles : {},
    };
  } catch (err) {
    throw new Error(`无法读取配置文件 ${configPath}: ${err.message}`);
  }
}

function saveConfigFile(data) {
  const configPath = getConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(data, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  return configPath;
}

function normalizeBaseUrl(url) {
  const str = String(url || "").trim().replace(/\/+$/, "");
  if (!str) return "";
  if (!/^https?:\/\//i.test(str)) {
    throw new Error(`无效的服务端 URL: ${url}（必须以 http:// 或 https:// 开头）`);
  }
  return str;
}

function setProfile(name, { url, token, activate = true }) {
  const profileName = String(name || "").trim();
  if (!profileName) throw new Error("Profile 名称不能为空");
  const cleanUrl = normalizeBaseUrl(url);
  if (!cleanUrl) throw new Error("必须提供服务端 URL");
  const cleanToken = String(token || "").trim();
  if (!cleanToken) throw new Error("必须提供 API Token");

  const cfg = loadConfigFile();
  cfg.profiles[profileName] = {
    url: cleanUrl,
    token: cleanToken,
    updatedAt: new Date().toISOString(),
  };
  if (activate || !cfg.activeProfile) {
    cfg.activeProfile = profileName;
  }
  const savedPath = saveConfigFile(cfg);
  return { configPath: savedPath, profileName, activeProfile: cfg.activeProfile };
}

function useProfile(name) {
  const profileName = String(name || "").trim();
  const cfg = loadConfigFile();
  if (!cfg.profiles[profileName]) {
    throw new Error(`Profile "${profileName}" 不存在`);
  }
  cfg.activeProfile = profileName;
  saveConfigFile(cfg);
  return cfg;
}

function removeProfile(name) {
  const profileName = String(name || "").trim();
  const cfg = loadConfigFile();
  if (!cfg.profiles[profileName]) {
    throw new Error(`Profile "${profileName}" 不存在`);
  }
  delete cfg.profiles[profileName];
  if (cfg.activeProfile === profileName) {
    const remaining = Object.keys(cfg.profiles);
    cfg.activeProfile = remaining[0] || null;
  }
  saveConfigFile(cfg);
  return cfg;
}

function resolveConnection({ profile = null, url = null, token = null } = {}) {
  const cfg = loadConfigFile();
  const requestedProfile = profile || process.env.FIELD_NOTES_PROFILE || cfg.activeProfile;
  const profileEntry = requestedProfile ? cfg.profiles[requestedProfile] : null;

  if ((profile || process.env.FIELD_NOTES_PROFILE) && !profileEntry && !url && !token) {
    throw new Error(`未找到名为 "${requestedProfile}" 的 Profile`);
  }

  const resolvedUrl = normalizeBaseUrl(
    url || process.env.FIELD_NOTES_URL || profileEntry?.url || ""
  );
  const resolvedToken = String(
    token || process.env.FIELD_NOTES_TOKEN || profileEntry?.token || ""
  ).trim();

  if (!resolvedUrl || !resolvedToken) {
    throw new Error(
      "未配置远端博客连接信息。请先运行 `node cli/index.js profile add prod --url <URL> --token <TOKEN>`，或设置环境变量 FIELD_NOTES_URL 与 FIELD_NOTES_TOKEN。"
    );
  }

  return {
    url: resolvedUrl,
    token: resolvedToken,
    profileName: requestedProfile || "env",
  };
}

module.exports = {
  getConfigPath,
  loadConfigFile,
  saveConfigFile,
  setProfile,
  useProfile,
  removeProfile,
  resolveConnection,
};
