const fs = require("fs");
const path = require("path");
const config = require("../config");

const TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const TEMPLATES_DIR = path.join(config.publicDir, "templates");

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Scan public/templates/*\/manifest.json dynamically so newly added templates
 * become available without editing hardcoded lists or restarting the server.
 */
function discoverTemplates() {
  let entries = [];
  try {
    entries = fs.readdirSync(TEMPLATES_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const list = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    if (!TEMPLATE_ID_RE.test(id)) continue;

    const dir = path.join(TEMPLATES_DIR, id);
    const manifestPath = path.join(dir, "manifest.json");
    const cssPath = path.join(dir, "template.css");
    const jsPath = path.join(dir, "template.js");

    if (!isRegularFile(manifestPath) || !isRegularFile(cssPath) || !isRegularFile(jsPath)) {
      continue;
    }

    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (err) {
      console.warn(`[templates] Skipping "${id}": invalid manifest.json (${err.message})`);
      continue;
    }

    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      console.warn(`[templates] Skipping "${id}": manifest.json must be an object`);
      continue;
    }

    if (manifest.id && String(manifest.id) !== id) {
      console.warn(
        `[templates] Skipping "${id}": manifest.id ("${manifest.id}") does not match directory name`
      );
      continue;
    }

    const orderNum = Number(manifest.order);
    list.push({
      id,
      name: String(manifest.name || id).trim() || id,
      englishName: String(manifest.englishName || id).trim() || id,
      description: String(manifest.description || "").trim(),
      accent: String(manifest.accent || "#1f2937").trim() || "#1f2937",
      bg: String(manifest.bg || "#ffffff").trim() || "#ffffff",
      order: Number.isFinite(orderNum) ? orderNum : 100,
    });
  }

  list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return list.map(({ order, ...meta }) => meta);
}

function isValidTemplate(id, templates = discoverTemplates()) {
  if (!id) return false;
  return templates.some((t) => t.id === id);
}

function resolveTemplateId(candidate, templates = discoverTemplates()) {
  if (candidate && isValidTemplate(candidate, templates)) return candidate;
  if (isValidTemplate("editorial", templates)) return "editorial";
  return templates[0]?.id || "editorial";
}

module.exports = {
  TEMPLATES_DIR,
  discoverTemplates,
  isValidTemplate,
  resolveTemplateId,
};
