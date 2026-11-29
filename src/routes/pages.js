const express = require("express");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { resolveSessionUser, verifyPreviewToken } = require("../middleware/auth");
const { getSiteData, findVisiblePost, discoverTemplates, isValidTemplate } = require("./public");

const router = express.Router();

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getAssetVersion() {
  return encodeURIComponent(config.appVersion || "1.0.0");
}

function appendAssetVersion(url, version = getAssetVersion()) {
  const raw = String(url || "").trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || /[?&]v=/.test(raw)) {
    return raw;
  }
  return `${raw}${raw.includes("?") ? "&" : "?"}v=${version}`;
}

function renderHtmlTemplate(filePath, values) {
  return fs.readFileSync(filePath, "utf8").replace(
    /\{\{([A-Z_]+)\}\}/g,
    (placeholder, key) => values[key] ?? placeholder
  );
}

function renderAdminShell(req, res) {
  const html = renderHtmlTemplate(path.join(config.publicDir, "admin", "index.html"), {
    ASSET_VERSION: getAssetVersion(),
  });
  res.set("Cache-Control", "no-cache");
  res.type("html").send(html);
}

router.get(["/admin", "/admin/*"], renderAdminShell);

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
      previewPostId: previewPayload?.postId,
      previewTemplate,
    });
    const { slug } = req.params;
    let post = slug ? findVisiblePost(siteData.posts, slug) : null;
    if (slug && previewPayload?.postId && previewPayload.slug === slug) {
      post = siteData.posts.find((item) => item.id === previewPayload.postId);
    }
    const isPreview = Boolean(previewTemplate || includeDrafts || previewPostSlug);
    if (isPreview) {
      res.set("Cache-Control", "private, no-store");
      res.set("X-Robots-Tag", "noindex, nofollow");
      res.set("Referrer-Policy", "no-referrer");
    } else {
      res.set("Cache-Control", "no-cache");
    }
    if (slug && !post) {
      res.set("Cache-Control", "no-store");
      return res.status(404).type("html").send(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>文章不存在</title><h1>文章不存在或尚未公开</h1><a href="/">返回首页</a></html>'
      );
    }
    if (post && post.slug !== slug) {
      if (!isPreview) res.set("Cache-Control", "no-cache");
      const query = isPreview ? new URLSearchParams(req.query).toString() : "";
      return res.redirect(isPreview ? 302 : 301, `/story/${encodeURIComponent(post.slug)}${query ? `?${query}` : ""}`);
    }

    const tpl = encodeURIComponent(siteData.activeTemplate);
    const siteMeta = siteData.settings.site || {};
    const siteTitle = siteMeta.title || "个人博客";
    const title = post ? `${post.title} — ${siteTitle}` : siteTitle;
    const description = post ? post.excerpt || post.deck || siteMeta.description : siteMeta.description;
    let imageTag = "";
    if (post?.image) {
      try {
        const image = new URL(post.image, `${req.protocol}://${req.get("host")}`);
        if (["http:", "https:"].includes(image.protocol)) {
          imageTag = `<meta property="og:image" content="${escapeHtml(image.href)}">`;
        }
      } catch {
        // A malformed cover does not prevent reading the article.
      }
    }

    const assetVersion = getAssetVersion();
    const values = {
      ASSET_VERSION: assetVersion,
      SITE_TITLE: escapeHtml(title),
      SITE_DESCRIPTION: escapeHtml(description),
      OG_TYPE: post ? "article" : "website",
      OG_IMAGE: imageTag,
      THEME_COLOR: escapeHtml(siteMeta.themeColor || "#f6f1e7"),
      FAVICON: escapeHtml(appendAssetVersion(siteMeta.favicon || "/favicon.svg", assetVersion)),
      TEMPLATE_KEY: tpl,
      TEMPLATE_CSS: appendAssetVersion(`/templates/${tpl}/template.css`, assetVersion),
      TEMPLATE_JS: appendAssetVersion(`/templates/${tpl}/template.js`, assetVersion),
      BOOT_DATA: `<script>window.__BLOG_BOOT__ = ${JSON.stringify(siteData).replace(/</g, "\\u003c")};</script>`,
    };
    const html = renderHtmlTemplate(path.join(config.publicDir, "index.html"), values);

    res.type("html").send(html);
  } catch (err) {
    next(err);
  }
}

router.get("/", renderBlogShell);
router.get(["/story/:slug", "/favorites"], renderBlogShell);

module.exports = router;
