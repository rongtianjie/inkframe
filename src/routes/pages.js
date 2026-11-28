const express = require("express");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { resolveSessionUser, verifyPreviewToken } = require("../middleware/auth");
const { getSiteData, discoverTemplates, isValidTemplate } = require("./public");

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
    const previewPayload = req.query.preview_token
      ? verifyPreviewToken(String(req.query.preview_token))
      : null;
    const wantsDraftPreview = req.query.preview === "1";

    let admin = null;
    if (requestedTpl || wantsDraftPreview) {
      admin = await resolveSessionUser(req);
    }

    const templates = discoverTemplates();
    let previewTemplate = null;
    if (requestedTpl && isValidTemplate(String(requestedTpl), templates)) {
      if (admin || (previewPayload && previewPayload.template === String(requestedTpl))) {
        previewTemplate = String(requestedTpl);
      }
    } else if (previewPayload?.template && isValidTemplate(String(previewPayload.template), templates)) {
      previewTemplate = String(previewPayload.template);
    }

    let previewPostSlug = null;
    let includeDrafts = false;
    if (previewPayload?.slug) {
      previewPostSlug = previewPayload.slug;
    } else if (wantsDraftPreview && admin) {
      includeDrafts = true;
    }

    const siteData = await getSiteData({
      includeDrafts,
      previewPostSlug,
      previewTemplate,
    });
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
