const express = require("express");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { resolveSessionUser } = require("../middleware/auth");
const { getSiteData, TEMPLATE_IDS } = require("./public");

const router = express.Router();

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

router.get(["/admin", "/admin/*"], (req, res) => {
  res.sendFile(path.join(config.publicDir, "admin", "index.html"));
});

async function renderBlogShell(req, res, next) {
  try {
    const requestedTpl = req.query.preview_template;
    let previewTemplate = null;
    if (requestedTpl && TEMPLATE_IDS.has(String(requestedTpl))) {
      const admin = await resolveSessionUser(req);
      if (admin) previewTemplate = String(requestedTpl);
    }

    const siteData = await getSiteData({ previewTemplate });
    const tpl = siteData.activeTemplate;
    const siteMeta = siteData.settings.site || {};

    const templatePath = path.join(config.publicDir, "index.html");
    let html = fs.readFileSync(templatePath, "utf8");

    const bootScript = `<script>window.__BLOG_BOOT__ = ${JSON.stringify(siteData).replace(/</g, "\\u003c")};</script>`;
    const title = escapeHtml(siteMeta.title || "个人博客");
    const desc = escapeHtml(siteMeta.description || "");
    const themeColor = escapeHtml(siteMeta.themeColor || "#f6f1e7");
    const favicon = escapeHtml(siteMeta.favicon || "/favicon.svg");

    html = html
      .replace("{{SITE_TITLE}}", title)
      .replace("{{SITE_DESCRIPTION}}", desc)
      .replace("{{THEME_COLOR}}", themeColor)
      .replace("{{FAVICON}}", favicon)
      .replace("{{TEMPLATE_KEY}}", escapeHtml(tpl))
      .replace("{{TEMPLATE_CSS}}", `/templates/${encodeURIComponent(tpl)}/template.css`)
      .replace("{{TEMPLATE_JS}}", `/templates/${encodeURIComponent(tpl)}/template.js`)
      .replace("{{BOOT_DATA}}", bootScript);

    res.type("html").send(html);
  } catch (err) {
    next(err);
  }
}

router.get("/", renderBlogShell);
router.get(["/story/:slug", "/favorites"], renderBlogShell);

module.exports = router;
