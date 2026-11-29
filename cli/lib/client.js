const fs = require("fs");
const path = require("path");

const EXT_TO_MIME = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".avif", "image/avif"],
  [".svg", "image/svg+xml"],
]);

class FieldNotesClient {
  constructor({ url, token }) {
    this.baseUrl = String(url || "").replace(/\/+$/, "");
    this.token = String(token || "").trim();
  }

  toAbsoluteUrl(relOrAbs) {
    if (!relOrAbs) return null;
    if (/^https?:\/\//i.test(relOrAbs)) return relOrAbs;
    return `${this.baseUrl}${relOrAbs.startsWith("/") ? "" : "/"}${relOrAbs}`;
  }

  async request(method, apiPath, body = undefined) {
    const url = `${this.baseUrl}${apiPath}`;
    const headers = {
      Authorization: `Bearer ${this.token}`,
    };
    const init = { method, headers };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let res;
    try {
      res = await fetch(url, init);
    } catch (err) {
      throw new Error(`请求远端服务失败 (${url}): ${err.message}`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const version = res.status === 409 && data.currentUpdatedAt ? `（当前版本 ${data.currentUpdatedAt}）` : "";
      const msg = (data.error || `HTTP ${res.status}`) + version;
      const error = new Error(msg);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async uploadMediaFile(localFilePath, options = {}) {
    const absPath = path.resolve(localFilePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`本地图片文件不存在: ${absPath}`);
    }
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      throw new Error(`路径不是有效文件: ${absPath}`);
    }

    const ext = path.extname(absPath).toLowerCase();
    const mime = EXT_TO_MIME.get(ext);
    if (!mime) {
      throw new Error(`不支持的图片格式 (${ext})，仅支持 JPG/PNG/WebP/GIF/AVIF/SVG`);
    }

    const buffer = fs.readFileSync(absPath);
    const form = new FormData();
    const qs = new URLSearchParams();
    if (options.postId !== undefined && options.postId !== null && options.postId !== "") {
      const val = String(options.postId);
      qs.set("postId", val);
      form.append("postId", val);
    } else if (options.postSlug) {
      const val = String(options.postSlug);
      qs.set("postSlug", val);
      form.append("postSlug", val);
    } else if (options.folder) {
      const val = String(options.folder);
      qs.set("folder", val);
      form.append("folder", val);
    }
    if (options.forDraft) {
      qs.set("forDraft", "true");
      form.append("forDraft", "true");
    }
    form.append("file", new Blob([buffer], { type: mime }), path.basename(absPath));

    const query = qs.toString();
    const url = `${this.baseUrl}/api/admin/media${query ? `?${query}` : ""}`;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
        body: form,
      });
    } catch (err) {
      throw new Error(`上传图片失败 (${url}): ${err.message}`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `上传图片失败 (HTTP ${res.status})`);
    }
    return data.file;
  }

  health() {
    return this.request("GET", "/api/health");
  }

  whoami() {
    return this.request("GET", "/api/admin/whoami");
  }

  listPosts(params = {}) {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.categoryId !== undefined && params.categoryId !== null) {
      qs.set("categoryId", String(params.categoryId));
    }
    if (params.q) qs.set("q", params.q);
    if (params.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return this.request("GET", `/api/admin/posts${query ? `?${query}` : ""}`);
  }

  getPost(id) {
    return this.request("GET", `/api/admin/posts/${Number(id)}`);
  }

  getPostBySlug(slug) {
    return this.request("GET", `/api/admin/posts/by-slug/${encodeURIComponent(slug)}`);
  }

  createPost(payload) {
    return this.request("POST", "/api/admin/posts", payload);
  }

  patchPost(id, payload) {
    return this.request("PATCH", `/api/admin/posts/${Number(id)}`, payload);
  }

  publishPost(id, payload = {}) {
    return this.request("POST", `/api/admin/posts/${Number(id)}/publish`, payload);
  }

  unpublishPost(id, payload = {}) {
    return this.request("POST", `/api/admin/posts/${Number(id)}/unpublish`, payload);
  }

  deletePost(id) {
    return this.request("DELETE", `/api/admin/posts/${Number(id)}`);
  }

  listCategories() {
    return this.request("GET", "/api/admin/categories");
  }

  createCategory(payload) {
    return this.request("POST", "/api/admin/categories", payload);
  }

  updateCategory(id, payload) {
    return this.request("PUT", `/api/admin/categories/${Number(id)}`, payload);
  }

  deleteCategory(id, { force = false, reassignTo = null } = {}) {
    const qs = new URLSearchParams();
    if (force) qs.set("force", "true");
    if (reassignTo !== null && reassignTo !== undefined) {
      qs.set("reassignTo", String(reassignTo));
    }
    const query = qs.toString();
    return this.request("DELETE", `/api/admin/categories/${Number(id)}${query ? `?${query}` : ""}`);
  }

  getSettings() {
    return this.request("GET", "/api/admin/settings");
  }

  patchSettings(payload) {
    return this.request("PATCH", "/api/admin/settings", payload);
  }

  getTemplatePreviewLink(template) {
    return this.request("POST", "/api/admin/settings/preview-link", { template });
  }

  listMedia(params = {}) {
    const qs = new URLSearchParams();
    if (params.folder) qs.set("folder", String(params.folder));
    if (params.postId !== undefined && params.postId !== null && params.postId !== "") {
      qs.set("postId", String(params.postId));
    }
    const query = qs.toString();
    return this.request("GET", `/api/admin/media${query ? `?${query}` : ""}`);
  }

  deleteMedia(id) {
    return this.request("DELETE", `/api/admin/media/${Number(id)}`);
  }
}

module.exports = { FieldNotesClient };
