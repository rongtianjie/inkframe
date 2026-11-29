(function () {
  "use strict";

  const root = document.getElementById("admin-root");
  const toastEl = document.getElementById("admin-toast");

  const turndown = window.EditorMarkdown && window.TurndownService && window.marked
    ? window.EditorMarkdown.createConverter(window.TurndownService)
    : null;

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2400);
  }

  async function api(url, options = {}) {
    const opts = { ...options };
    if (opts.body && !(opts.body instanceof FormData)) {
      opts.headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || `请求失败 (${res.status})`);
      error.details = data;
      throw error;
    }
    return data;
  }

  function mdToSafeHtml(md) {
    if (!window.marked) return `<p>${esc(md)}</p>`;
    const raw = window.marked.parse(String(md || ""), { gfm: true, breaks: false });
    return window.DOMPurify
      ? window.DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } })
      : raw;
  }

  function mdToAnchoredHtml(md) {
    const src = String(md || "");
    if (!window.marked || !window.marked.lexer || !window.marked.parser) {
      return mdToSafeHtml(src);
    }

    const tokens = window.marked.lexer(src);
    const out = [];
    let charCursor = 0;

    for (const token of tokens) {
      const idx = src.indexOf(token.raw, charCursor);
      const lineIdx =
        idx !== -1
          ? (src.slice(0, idx).match(/\n/g) || []).length
          : (src.slice(0, charCursor).match(/\n/g) || []).length;
      if (idx !== -1) {
        charCursor = idx + token.raw.length;
      }

      if (token.type === "space") continue;

      const single = Object.assign([token], { links: tokens.links });
      const rawHtml = window.marked.parser(single);
      const cleanHtml = window.DOMPurify
        ? window.DOMPurify.sanitize(rawHtml, { USE_PROFILES: { html: true } })
        : rawHtml;

      const temp = document.createElement("div");
      temp.innerHTML = cleanHtml;
      Array.from(temp.children).forEach((el) => {
        el.setAttribute("data-source-line", String(lineIdx));
      });
      out.push(temp.innerHTML);
    }

    return out.join("");
  }

  const state = {
    user: null,
    tab: "posts",
    posts: [],
    trashedPosts: [],
    trashView: false,
    postFilters: { query: "", status: "", category: "" },
    categories: [],
    media: [],
    mediaFolders: [],
    mediaFolderFilter: "__all__",
    mediaUploadTarget: "common",
    tokens: [],
    tokenPresets: {},
    allScopes: [],
    settingsData: null,
    editingPost: null,
    editorMode: "markdown",
    editorSession: null,
    modalHTML: "",
  };

  function canLeaveEditor() {
    if (!state.editorSession) return true;
    if (state.editorSession.saving) return false;
    if (!state.editorSession.isDirty()) return true;
    return confirm(state.editorSession.flushRecovery()
      ? "有未保存的修改。离开后可以在此浏览器恢复，仍要离开吗？"
      : "浏览器无法保存恢复稿。离开会丢失未保存的修改，仍要离开吗？");
  }

  window.addEventListener("beforeunload", (event) => {
    if (!state.editorSession?.isDirty() && !state.editorSession?.saving) return;
    state.editorSession?.flushRecovery();
    event.preventDefault();
    event.returnValue = "";
  });

  async function loadAllAdminData() {
    const [postsRes, catsRes, settingsRes, mediaRes, tokensRes] = await Promise.all([
      api("/api/admin/posts"),
      api("/api/admin/categories"),
      api("/api/admin/settings"),
      api("/api/admin/media"),
      api("/api/admin/tokens"),
    ]);
    state.posts = postsRes.posts || [];
    state.categories = catsRes.categories || [];
    state.settingsData = settingsRes;
    state.media = mediaRes.media || [];
    state.mediaFolders = mediaRes.folders || [];
    state.tokens = tokensRes.tokens || [];
    state.tokenPresets = tokensRes.presets || {};
    state.allScopes = tokensRes.allScopes || [];
  }

  /* ========================= Login View ========================= */

  function renderLogin(errorMsg = "") {
    root.innerHTML = `
      <div class="login-wrap">
        <form class="login-card" id="login-form">
          <h1>博客管理后台</h1>
          <p class="login-sub">请使用管理员账号登录以管理文章、主页与模板。</p>
          ${errorMsg ? `<div class="error-msg">${esc(errorMsg)}</div>` : ""}
          <div class="field">
            <label for="login-user">用户名</label>
            <input class="input" id="login-user" name="username" required autocomplete="username" autofocus>
          </div>
          <div class="field">
            <label for="login-pass">密码</label>
            <input class="input" id="login-pass" name="password" type="password" required autocomplete="current-password">
          </div>
          <button class="btn btn-primary" type="submit" style="width:100%;margin-top:8px;">登录后台</button>
          <div style="margin-top:18px;text-align:center;">
            <a href="/" style="font-size:13px;color:var(--a-muted);">← 返回博客首页</a>
          </div>
        </form>
      </div>
    `;

    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/api/auth/login", {
          method: "POST",
          body: {
            username: fd.get("username"),
            password: fd.get("password"),
          },
        });
        state.user = res.user;
        await loadAllAdminData();
        renderApp();
        toast("登录成功");
      } catch (err) {
        renderLogin(err.message);
      }
    });
  }

  /* ========================= App Shell ========================= */

  function renderApp() {
    const tabs = [
      { id: "posts", label: "文章管理" },
      { id: "homepage", label: "主页信息编辑" },
      { id: "templates", label: "主题模板" },
      { id: "categories", label: "分类管理" },
      { id: "media", label: "媒体图片库" },
      { id: "account", label: "账号与安全" },
      { id: "backups", label: "备份与恢复" },
      { id: "updates", label: "系统更新" },
    ];

    root.innerHTML = `
      <div class="app-shell">
        <aside class="sidebar">
          <div class="sidebar-brand">
            <strong>博客控制台</strong>
            <span>当前管理员：${esc(state.user?.username || "admin")}</span>
          </div>
          ${tabs
            .map(
              (t) =>
                `<button class="nav-btn${state.tab === t.id || (state.tab === "editor" && t.id === "posts") ? " is-active" : ""}" data-tab="${t.id}" type="button">${esc(t.label)}</button>`
            )
            .join("")}
          <div class="sidebar-foot">
            <a class="btn" href="/" target="_blank">访问前台博客 ↗</a>
            <button class="btn btn-danger" id="logout-btn" type="button">退出登录</button>
          </div>
        </aside>
        <main class="main-area" id="admin-main"></main>
      </div>
      <div id="modal-root"></div>
    `;

    root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canLeaveEditor()) return;
        state.editorSession?.stopRecoveryTimer();
        state.editorSession = null;
        state.tab = btn.dataset.tab;
        if (state.tab !== "editor") state.editingPost = null;
        renderApp();
      });
    });

    document.getElementById("logout-btn").addEventListener("click", async () => {
      if (!canLeaveEditor()) return;
      await api("/api/auth/logout", { method: "POST" });
      state.user = null;
      state.editorSession?.stopRecoveryTimer();
      state.editorSession = null;
      state.editingPost = null;
      state.tab = "posts";
      renderLogin();
      toast("已退出登录");
    });

    const main = document.getElementById("admin-main");
    if (state.tab === "posts") renderPostsTab(main);
    else if (state.tab === "editor") renderEditorTab(main);
    else if (state.tab === "homepage") renderHomepageTab(main);
    else if (state.tab === "templates") renderTemplatesTab(main);
    else if (state.tab === "categories") renderCategoriesTab(main);
    else if (state.tab === "media") renderMediaTab(main);
    else if (state.tab === "account") renderAccountTab(main);
    else if (state.tab === "backups") renderBackupsTab(main);
    else if (state.tab === "updates") renderUpdatesTab(main);
  }

  /* ======================= 1. Posts List ======================= */

  function renderUpdatesTab(main) {
    const url = "/api/admin/updates";
    const phases = {
      queued: "等待处理", preparing: "准备镜像", awaiting_confirmation: "等待迁移风险确认", maintenance: "进入维护", backup: "备份中", switching: "切换镜像",
      verifying: "验证新版", succeeded: "升级成功", failed: "升级已取消", rolling_back: "正在回滚",
      rolled_back: "已回滚", recovery_required: "恢复失败，需要管理员处理",
    };
    const finalPhases = new Set(["succeeded", "failed", "rolled_back", "recovery_required"]);
    let requestId;
    main.innerHTML = `<section class="panel"><h2>系统更新</h2>
      <p id="updates-status" role="status">正在读取更新状态…</p><div id="updates-controls"></div></section>`;
    const status = main.querySelector("#updates-status");
    const controls = main.querySelector("#updates-controls");
    let tracking = false;
    let busy = false;
    let current;

    function show(data) {
      current = data;
      if (!data.enabled) {
        status.textContent = "更新组件未启用。";
        controls.innerHTML = "";
        return;
      }
      const job = data.job;
      const active = data.busy || Boolean(job && !finalPhases.has(job.phase) && job.phase !== "awaiting_confirmation");
      const blocked = active || job?.phase === "recovery_required";
      const release = data.release;
      status.textContent = [
        `当前版本：${data.currentVersion || "未知"}`,
        release ? `可用版本：${release.version}${data.prefetched ? "（已预拉取）" : ""}${release.deployable ? "" : "（当前平台不可部署）"}` : "暂无可用的新版本",
        data.checkedAt ? `最近检查：${new Date(data.checkedAt).toLocaleString()}` : "",
        data.checkError, job ? `升级 ${job.version}：${phases[job.phase] || job.phase}` : "",
        job?.error, job?.recoveryError,
      ].filter(Boolean).join(" · ");
      controls.innerHTML = `
        <p><label><input type="checkbox" id="scheduled-check" ${data.scheduledCheckEnabled ? "checked" : ""}
          ${blocked ? "disabled" : ""}> 定期检查更新</label>（每 ${esc(data.intervalMinutes)} 分钟）</p>
        <button class="btn" type="button" id="manual-check" ${blocked ? "disabled" : ""}>检查更新</button>
        ${job?.phase === "awaiting_confirmation" && job.digest === release?.digest && job.baseline === release.baseline ? `<button class="btn btn-primary" type="button" id="confirm-update">确认迁移风险并升级</button>` : ""}
        ${release?.deployable && (job?.phase !== "awaiting_confirmation" || job.digest !== release.digest || job.baseline !== release.baseline) ? `<button class="btn btn-primary" type="button" id="deploy-update" ${blocked ? "disabled" : ""}>升级到 ${esc(release.version)}</button>` : ""}
      `;
      controls.querySelector("#scheduled-check").onchange = (event) => act(async () => {
        await api(url + "/settings", { method: "PUT", body: { scheduledCheckEnabled: event.target.checked } });
        await refresh();
      });
      controls.querySelector("#manual-check").onclick = () => act(async () => show(await api(url + "/check", { method: "POST" })));
      const deploy = controls.querySelector("#deploy-update");
      if (deploy) deploy.onclick = () => {
        if (!confirm(`升级到 ${release.version}？系统将先备份数据库和上传文件，期间网站会短暂不可用。`)) return;
        act(async () => {
          requestId ||= globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          await api(url + "/deploy", { method: "POST", body: { version: release.version, digest: release.digest, baseline: release.baseline, requestId } });
          requestId = null;
          tracking = true;
          await refresh();
        });
      };
      const confirmUpgrade = controls.querySelector("#confirm-update");
      if (confirmUpgrade) confirmUpgrade.onclick = () => {
        const risk = job.compatibility === "incompatible" ? "此版本的数据库变更与旧版不兼容。" : "此版本的数据库回滚兼容性未知。";
        if (!confirm(`${risk}失败时将从升级前的备份同时恢复数据库和上传文件。继续升级？`)) return;
        act(async () => {
          await api(url + "/deploy", {
            method: "POST",
            body: { version: job.version, digest: job.digest, baseline: job.baseline, requestId: job.requestId, acknowledgeRisk: true },
          });
          tracking = true;
          await refresh();
        });
      };
      tracking = active;
      if (tracking) setTimeout(() => { if (main.isConnected && !busy) refresh(); }, 2500);
    }

    async function refresh() {
      try {
        show(await api(url));
      } catch (error) {
        status.textContent = tracking ? "更新期间暂时无法连接，正在重试…" : error.message;
        if (tracking) setTimeout(() => { if (main.isConnected) refresh(); }, 2500);
      }
    }

    async function act(action) {
      if (busy) return;
      busy = true;
      controls.querySelectorAll("button, input").forEach((control) => { control.disabled = true; });
      try {
        await action();
      } catch (error) {
        if (current && !tracking) show(current);
        toast(error.message);
      } finally {
        busy = false;
      }
    }
    refresh();
  }

  function renderPostsTab(main) {
    const inTrash = state.trashView;
    const posts = inTrash ? state.trashedPosts : state.posts;
    const filters = state.postFilters;
    main.innerHTML = `
      <div class="page-header">
        <h1>${inTrash ? "文章回收站" : "文章管理"}（${posts.length}）</h1>
        <div class="post-list-actions">
          <button class="btn" id="post-trash-toggle" type="button">${inTrash ? "返回文章管理" : "回收站"}</button>
          ${inTrash ? "" : '<button class="btn btn-primary" id="new-post-btn" type="button">+ 新建文章</button>'}
        </div>
      </div>
      <div class="card">
        <div class="grid-3">
          <div class="field">
            <label for="posts-query">搜索文章</label>
            <input class="input" id="posts-query" type="search" value="${esc(filters.query)}" placeholder="标题、地址或关键词">
          </div>
          <div class="field">
            <label for="posts-status">发布状态</label>
            <select class="select" id="posts-status">
              <option value="">全部状态</option>
              <option value="draft"${filters.status === "draft" ? " selected" : ""}>草稿</option>
              <option value="published"${filters.status === "published" ? " selected" : ""}>已发布</option>
            </select>
          </div>
          <div class="field">
            <label for="posts-category">文章分类</label>
            <select class="select" id="posts-category">
              <option value="">全部分类</option>
              <option value="uncategorized"${filters.category === "uncategorized" ? " selected" : ""}>未分类</option>
              ${state.categories.map((category) => `<option value="${category.id}"${filters.category === String(category.id) ? " selected" : ""}>${esc(category.name)}</option>`).join("")}
            </select>
          </div>
        </div>
      </div>
      <div class="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>标题</th>
              <th>分类</th>
              <th>${inTrash ? "移入前状态" : "状态"}</th>
              <th>${inTrash ? "移入时间" : "发布日期"}</th>
              <th style="width:240px;">操作</th>
            </tr>
          </thead>
          <tbody id="post-rows"></tbody>
        </table>
      </div>
    `;

    const rows = main.querySelector("#post-rows");
    function renderRows() {
      const query = filters.query.trim().toLowerCase();
      const visible = posts.filter((post) => {
        const category = post.categoryId == null ? "uncategorized" : String(post.categoryId);
        return (!filters.status || filters.status === post.status) &&
          (!filters.category || filters.category === category) &&
          (!query || [post.title, post.slug, post.deck, post.excerpt, post.place, post.keywords, ...(post.tags || [])]
            .some((value) => String(value || "").toLowerCase().includes(query)));
      });
      const empty = posts.length ? "没有符合条件的文章。" : inTrash ? "回收站为空。" : "暂无文章。";
      rows.innerHTML = visible.length ? visible.map((post) => `
        <tr>
          <td>
            <strong>${esc(post.title)}</strong>
            ${!inTrash && post.isFeatured ? '<span class="badge badge-feat">精选置顶</span>' : ""}
            <div style="font-size:12px;color:var(--a-muted);">/${esc(post.slug)} · ${esc(post.readTime)}</div>
          </td>
          <td>${esc(post.category || "未分类")}</td>
          <td><span class="badge ${post.status === "published" ? "badge-pub" : "badge-draft"}">
            ${post.status === "published" ? "已发布" : "草稿"}
          </span></td>
          <td>${esc(inTrash ? new Date(post.trashedAt).toLocaleString("zh-CN") : post.date)}</td>
          <td>${inTrash
            ? `<button class="btn btn-sm" data-post-action="restore" data-id="${post.id}" type="button">恢复</button>`
            : `<button class="btn btn-sm" data-post-action="edit" data-id="${post.id}" type="button">编辑</button>
               <button class="btn btn-sm" data-post-action="status" data-id="${post.id}" type="button">${post.status === "published" ? "转草稿" : "发布"}</button>
               <button class="btn btn-sm btn-danger" data-post-action="trash" data-id="${post.id}" type="button">移入回收站</button>`
          }</td>
        </tr>`).join("") : `<tr><td colspan="5" style="text-align:center;color:var(--a-muted);padding:32px;">${empty}</td></tr>`;
    }

    for (const [id, key, event] of [
      ["posts-query", "query", "input"],
      ["posts-status", "status", "change"],
      ["posts-category", "category", "change"],
    ]) {
      main.querySelector(`#${id}`).addEventListener(event, (event) => {
        filters[key] = event.target.value;
        renderRows();
      });
    }
    renderRows();

    main.querySelector("#post-trash-toggle").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        if (!inTrash) state.trashedPosts = (await api("/api/admin/posts?trashed=true")).posts || [];
        state.trashView = !inTrash;
        if (state.tab === "posts") renderApp();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    });

    main.querySelector("#new-post-btn")?.addEventListener("click", () => {
      state.editingPost = {
        id: null,
        title: "",
        slug: "",
        deck: "",
        excerpt: "",
        contentMd: "",
        categoryId: state.categories[0]?.id || "",
        tags: [],
        place: "",
        placeChar: "",
        coords: "",
        image: "",
        imageAlt: "",
        heroCaption: "",
        notes: [],
        keywords: "",
        status: "draft",
        isFeatured: false,
        publishedAt: null,
      };
      state.editorMode = "markdown";
      state.tab = "editor";
      renderApp();
    });

    rows.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-post-action]");
      if (!button) return;
      const post = posts.find((item) => item.id === Number(button.dataset.id));
      if (!post) return;
      const route = `/api/admin/posts/${post.id}`;
      const action = button.dataset.postAction;
      const publish = post.status !== "published";
      const confirmation = {
        status: publish ? "确定公开发布这篇文章吗？" : "确定撤回这篇文章吗？",
        trash: "确定将文章移入回收站吗？已发布文章会暂时下线。",
        restore: publish ? "" : "恢复后文章将重新公开，确定恢复吗？",
      }[action];
      if (confirmation && !confirm(confirmation)) return;

      button.disabled = true;
      try {
        if (action === "edit") {
          const result = await api(route);
          state.editingPost = { ...result.post, previewUrl: result.links.previewUrl };
          state.editorMode = "markdown";
          state.tab = "editor";
        } else {
          if (action === "status") {
            await api(`${route}/${publish ? "publish" : "unpublish"}`, {
              method: "POST", body: { expectedUpdatedAt: post.updatedAt },
            });
            toast(publish ? "文章已发布" : "已转为草稿");
          } else if (action === "trash") {
            await api(route, { method: "DELETE" });
            toast("文章已移入回收站");
          } else {
            await api(`${route}/restore`, { method: "POST" });
            state.trashedPosts = state.trashedPosts.filter((item) => item.id !== post.id);
            toast("文章已恢复");
          }
          await loadAllAdminData();
        }
        renderApp();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  /* ==================== 2. Dual-Mode Post Editor ==================== */

  function renderEditorTab(main) {
    const p = state.editingPost;
    const isNew = !p.id;
    const notes = Array.isArray(p.notes) ? p.notes : [];
    const isPublished = p.status === "published";
    const postDate = p.firstPublishedAt ? p.publishedAt : p.draftPublishDate;
    const initialDate = postDate ? new Date(postDate).toISOString().slice(0, 10) : "";

    main.innerHTML = `
      <div class="page-header">
        <h1>${isNew ? "新建文章" : "编辑文章"}</h1>
        <div style="display:flex;gap:10px;">
          <button class="btn" id="back-posts-btn" type="button">← 返回列表</button>
          ${p.previewUrl ? `<a class="btn" id="preview-post-btn" href="${esc(p.previewUrl)}" target="_blank" rel="noopener noreferrer">预览已保存版本 ↗</a>` : ""}
          <button class="btn${isPublished ? " btn-primary" : ""}" id="save-post-btn" type="button">${isPublished ? "保存修改" : "保存草稿"}</button>
          ${isPublished ? "" : '<button class="btn btn-primary" id="publish-post-btn" type="button">发布</button>'}
        </div>
      </div>

      <div class="card">
        <div class="grid-2">
          <div class="field">
            <label>文章标题 *</label>
            <input class="input" id="post-title" value="${esc(p.title)}" placeholder="例如：在京都，把时间交给小巷。">
          </div>
          <div class="field">
            <label>URL Slug（留空自动生成）</label>
            <input class="input" id="post-slug" value="${esc(p.slug)}" placeholder="kyoto-notes"${p.firstPublishedAt ? " readonly" : ""}>
            ${p.firstPublishedAt ? '<button class="btn btn-sm" id="rename-post-btn" type="button">修改已发布地址</button>' : ""}
          </div>
        </div>

        <div class="grid-3">
          <div class="field">
            <label>分类</label>
            <select class="select" id="post-cat">
              <option value="">未分类</option>
              ${state.categories
                .map(
                  (c) =>
                    `<option value="${c.id}"${Number(p.categoryId) === Number(c.id) ? " selected" : ""}>${esc(c.name)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field">
            <label>状态</label>
            <p>${isPublished ? "已发布" : "草稿"}</p>
          </div>
          <div class="field">
            <label>发布日期</label>
            <input class="input" id="post-date" type="date" value="${esc(initialDate)}">
          </div>
        </div>

        <div class="grid-2">
          <div class="field">
            <label>副标题 / 导语</label>
            <input class="input" id="post-deck" value="${esc(p.deck)}" placeholder="一句简短的副标题">
          </div>
          <div class="field">
            <label>标签（逗号分隔）</label>
            <input class="input" id="post-tags" value="${esc((p.tags || []).join(", "))}" placeholder="#旅行, #随笔">
          </div>
        </div>

        <div class="field">
          <label>摘要（展示在首页卡片）</label>
          <textarea class="textarea" id="post-excerpt" rows="2">${esc(p.excerpt)}</textarea>
        </div>

        <div style="display:flex;align-items:center;gap:10px;margin-top:4px;">
          <input type="checkbox" id="post-featured"${p.isFeatured ? " checked" : ""}>
          <label for="post-featured" style="font-weight:600;cursor:pointer;">设为首页精选置顶文章</label>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">正文内容</h3>
        <div class="editor-mode-bar">
          <div class="mode-tabs">
            <button class="mode-tab${state.editorMode === "markdown" ? " is-active" : ""}" data-mode="markdown" type="button">Markdown 双栏</button>
            <button class="mode-tab${state.editorMode === "wysiwyg" ? " is-active" : ""}" data-mode="wysiwyg" type="button"${turndown ? "" : " disabled"}>富文本编辑器</button>
          </div>
          <div class="editor-tools">
            <button class="tool-btn" data-fmt="h2" type="button">H2 标题</button>
            <button class="tool-btn" data-fmt="bold" type="button">加粗</button>
            <button class="tool-btn" data-fmt="italic" type="button">斜体</button>
            <button class="tool-btn" data-fmt="quote" type="button">引用</button>
            <button class="tool-btn" data-fmt="code" type="button">代码块</button>
            <button class="tool-btn" data-fmt="image" type="button">插入图片</button>
            <button class="tool-btn is-active" id="sync-scroll-btn" type="button" aria-pressed="true"${state.editorMode === "markdown" ? "" : " hidden"}>同步滚动：开</button>
          </div>
        </div>

        <div id="md-editor-box" class="md-split"${state.editorMode === "markdown" ? "" : " hidden"}>
          <textarea class="md-input" id="md-textarea" placeholder="在此输入 Markdown 正文..."></textarea>
          <div class="md-mirror" id="md-mirror" aria-hidden="true"></div>
          <div class="md-preview" id="md-preview"></div>
        </div>

        <div id="wysiwyg-box" class="wysiwyg-wrap"${state.editorMode === "wysiwyg" ? "" : " hidden"}>
          <div class="wysiwyg-area" id="wysiwyg-area" contenteditable="true"></div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">封面与扩展字段（可选）</h3>
        <div class="grid-2">
          <div class="field">
            <label>封面图 URL</label>
            <div style="display:flex;gap:8px;">
              <input class="input" id="post-cover" value="${esc(p.image)}" placeholder="/uploads/... 或 https://...">
              <button class="btn" id="pick-cover-btn" type="button">选图/上传</button>
            </div>
          </div>
          <div class="field">
            <label>封面图 Alt 描述</label>
            <input class="input" id="post-cover-alt" value="${esc(p.imageAlt)}">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>封面图注</label>
            <input class="input" id="post-hero-caption" value="${esc(p.heroCaption)}">
          </div>
          <div class="field">
            <label>地点（如：日本 · 京都）</label>
            <input class="input" id="post-place" value="${esc(p.place)}">
          </div>
          <div class="field">
            <label>经纬度坐标</label>
            <input class="input" id="post-coords" value="${esc(p.coords)}" placeholder="35°00′N 135°46′E">
          </div>
        </div>
        <div class="field">
          <label>侧边栏便签（适用于杂志手记风侧边栏）</label>
          <div id="notes-rows">
            ${notes
              .map(
                (n, idx) => `
              <div class="kv-row" data-note-row="${idx}">
                <input class="input note-label" value="${esc(n.label)}" placeholder="项目名（如：交通）">
                <input class="input note-val" value="${esc(n.value)}" placeholder="说明内容">
                <button class="btn btn-danger btn-sm remove-note-btn" type="button">删除</button>
              </div>`
              )
              .join("")}
          </div>
          <button class="btn btn-sm" id="add-note-btn" type="button" style="align-self:flex-start;margin-top:4px;">+ 添加一条便签</button>
        </div>
      </div>
    `;

    const mdTextarea = document.getElementById("md-textarea");
    let markdownSource = String(p.contentMd || "");
    let normalizedMarkdown = "";

    function writeMarkdown(value) {
      markdownSource = value;
      mdTextarea.value = value;
      normalizedMarkdown = mdTextarea.value;
    }

    function readMarkdown() {
      return mdTextarea.value === normalizedMarkdown ? markdownSource : mdTextarea.value;
    }

    writeMarkdown(markdownSource);
    const mdMirror = document.getElementById("md-mirror");
    const mdPreview = document.getElementById("md-preview");
    const wysiwygArea = document.getElementById("wysiwyg-area");
    const syncScrollBtn = document.getElementById("sync-scroll-btn");

    let syncScrollEnabled = true;
    let cachedLineTops = null;
    let cachedAnchors = null;
    let activeScroller = null;
    let unlockTimer = null;
    let scrollRaf = null;

    function invalidateSyncCache() {
      cachedLineTops = null;
      cachedAnchors = null;
    }

    function measureLineTops() {
      if (cachedLineTops) return cachedLineTops;
      const width = mdTextarea.clientWidth;
      if (!width) return [0];

      mdMirror.style.width = `${width}px`;
      const lines = mdTextarea.value.split("\n");
      const frag = document.createDocumentFragment();
      for (let i = 0; i < lines.length; i++) {
        const div = document.createElement("div");
        div.textContent = lines[i] || "\u200b";
        frag.appendChild(div);
      }
      mdMirror.replaceChildren(frag);

      const baseTop = mdMirror.firstElementChild ? mdMirror.firstElementChild.offsetTop : 0;
      cachedLineTops = Array.from(mdMirror.children, (el) => el.offsetTop - baseTop);
      return cachedLineTops;
    }

    function buildAnchors() {
      if (cachedAnchors) return cachedAnchors;
      const lineTops = measureLineTops();
      const maxLeft = Math.max(0, mdTextarea.scrollHeight - mdTextarea.clientHeight);
      const maxRight = Math.max(0, mdPreview.scrollHeight - mdPreview.clientHeight);

      const scrollAnchors = [{ leftY: 0, rightY: 0 }];
      const fullAnchors = [{ leftY: 0, rightY: 0 }];

      const previewPadTop = parseFloat(getComputedStyle(mdPreview).paddingTop) || 0;
      const previewOrigin = mdPreview.getBoundingClientRect().top - mdPreview.scrollTop + previewPadTop;

      mdPreview.querySelectorAll("[data-source-line]").forEach((el) => {
        const line = Number(el.getAttribute("data-source-line"));
        const leftY = Math.max(0, lineTops[Math.min(line, lineTops.length - 1)] ?? 0);
        const rightY = Math.max(0, el.getBoundingClientRect().top - previewOrigin);

        const lastFull = fullAnchors[fullAnchors.length - 1];
        if (leftY > lastFull.leftY && rightY > lastFull.rightY) {
          fullAnchors.push({ leftY, rightY });
        }

        const lastScroll = scrollAnchors[scrollAnchors.length - 1];
        if (leftY < maxLeft && rightY < maxRight && leftY > lastScroll.leftY && rightY > lastScroll.rightY) {
          scrollAnchors.push({ leftY, rightY });
        }
      });

      const lastScroll = scrollAnchors[scrollAnchors.length - 1];
      scrollAnchors.push({
        leftY: Math.max(lastScroll.leftY, maxLeft),
        rightY: Math.max(lastScroll.rightY, maxRight),
      });

      const lastFull = fullAnchors[fullAnchors.length - 1];
      fullAnchors.push({
        leftY: Math.max(lastFull.leftY, mdTextarea.scrollHeight),
        rightY: Math.max(lastFull.rightY, mdPreview.scrollHeight),
      });

      cachedAnchors = { scrollAnchors, fullAnchors, lineTops, maxLeft, maxRight };
      return cachedAnchors;
    }

    function interpolate(anchors, pos, fromKey, toKey) {
      if (!anchors.length) return 0;
      if (pos <= anchors[0][fromKey]) return anchors[0][toKey];
      const last = anchors[anchors.length - 1];
      if (pos >= last[fromKey]) return last[toKey];

      let lo = 0;
      let hi = anchors.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (anchors[mid][fromKey] <= pos) lo = mid;
        else hi = mid;
      }
      const a = anchors[lo];
      const b = anchors[hi];
      const span = b[fromKey] - a[fromKey];
      const ratio = span > 0 ? (pos - a[fromKey]) / span : 0;
      return a[toKey] + ratio * (b[toKey] - a[toKey]);
    }

    function lockScroller(side) {
      activeScroller = side;
      clearTimeout(unlockTimer);
      unlockTimer = setTimeout(() => {
        if (activeScroller === side) activeScroller = null;
      }, 120);
    }

    function syncLeftToRight() {
      if (!syncScrollEnabled || state.editorMode !== "markdown") return;
      const { scrollAnchors, maxRight } = buildAnchors();
      const target = interpolate(scrollAnchors, mdTextarea.scrollTop, "leftY", "rightY");
      lockScroller("left");
      mdPreview.scrollTop = Math.min(maxRight, Math.max(0, target));
    }

    function syncRightToLeft() {
      if (!syncScrollEnabled || state.editorMode !== "markdown") return;
      const { scrollAnchors, maxLeft } = buildAnchors();
      const target = interpolate(scrollAnchors, mdPreview.scrollTop, "rightY", "leftY");
      lockScroller("right");
      mdTextarea.scrollTop = Math.min(maxLeft, Math.max(0, target));
    }

    function followCaretInPreview() {
      if (!syncScrollEnabled || state.editorMode !== "markdown") return;
      const { fullAnchors, lineTops, maxRight } = buildAnchors();
      const caretLine = mdTextarea.value.slice(0, mdTextarea.selectionStart).split("\n").length - 1;
      const caretLeftY = lineTops[Math.min(caretLine, lineTops.length - 1)] ?? 0;
      const caretRightY = interpolate(fullAnchors, caretLeftY, "leftY", "rightY");
      const visualOffset = Math.max(24, Math.min(mdPreview.clientHeight - 48, caretLeftY - mdTextarea.scrollTop));
      const desiredTop = Math.min(maxRight, Math.max(0, caretRightY - visualOffset));
      if (Math.abs(mdPreview.scrollTop - desiredTop) > 12) {
        lockScroller("left");
        mdPreview.scrollTop = desiredTop;
      }
    }

    function syncPreview() {
      mdPreview.innerHTML = mdToAnchoredHtml(mdTextarea.value);
      invalidateSyncCache();
    }

    let richSource = "";
    let richInitialHtml = "";
    const richNote = document.createElement("p");
    richNote.hidden = true;
    richNote.textContent = "正文包含富文本无法保真的 Markdown 结构。请切回 Markdown 模式编辑。";
    wysiwygArea.before(richNote);

    function openRichText(source) {
      richSource = source;
      const readOnly = !window.EditorMarkdown.canEditRichText(source, window.marked);
      wysiwygArea.contentEditable = String(!readOnly);
      richNote.hidden = !readOnly;
      wysiwygArea.innerHTML = mdToSafeHtml(source);
      richInitialHtml = wysiwygArea.innerHTML;
    }

    function readRichText() {
      return window.EditorMarkdown.restoreMarkdown(richSource, richInitialHtml, wysiwygArea.innerHTML, turndown);
    }

    if (state.editorMode === "markdown") syncPreview();
    else openRichText(p.contentMd || "");

    mdTextarea.addEventListener("input", () => {
      syncPreview();
      requestAnimationFrame(() => followCaretInPreview());
    });

    mdTextarea.addEventListener("keyup", (e) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
        requestAnimationFrame(() => followCaretInPreview());
      }
    });

    mdTextarea.addEventListener("click", () => {
      requestAnimationFrame(() => followCaretInPreview());
    });

    mdTextarea.addEventListener(
      "scroll",
      () => {
        if (!syncScrollEnabled || activeScroller === "right") return;
        cancelAnimationFrame(scrollRaf);
        scrollRaf = requestAnimationFrame(() => syncLeftToRight());
      },
      { passive: true }
    );

    mdPreview.addEventListener(
      "scroll",
      () => {
        if (!syncScrollEnabled || activeScroller === "left") return;
        cancelAnimationFrame(scrollRaf);
        scrollRaf = requestAnimationFrame(() => syncRightToLeft());
      },
      { passive: true }
    );

    mdPreview.addEventListener(
      "load",
      () => {
        invalidateSyncCache();
      },
      true
    );

    if ("ResizeObserver" in window) {
      const ro = new ResizeObserver(() => invalidateSyncCache());
      ro.observe(mdTextarea);
      ro.observe(mdPreview);
    }

    if (syncScrollBtn) {
      syncScrollBtn.addEventListener("click", () => {
        syncScrollEnabled = !syncScrollEnabled;
        syncScrollBtn.classList.toggle("is-active", syncScrollEnabled);
        syncScrollBtn.setAttribute("aria-pressed", String(syncScrollEnabled));
        syncScrollBtn.textContent = syncScrollEnabled ? "同步滚动：开" : "同步滚动：关";
        if (syncScrollEnabled && state.editorMode === "markdown") {
          invalidateSyncCache();
          syncLeftToRight();
        }
      });
    }

    // Mode toggle (Markdown <-> Rich Text WYSIWYG)
    main.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.mode;
        if (nextMode === state.editorMode) return;

        if (state.editorMode === "markdown") {
          openRichText(readMarkdown());
        } else {
          writeMarkdown(readRichText());
          syncPreview();
        }

        state.editorMode = nextMode;
        main.querySelectorAll("[data-mode]").forEach((b) =>
          b.classList.toggle("is-active", b.dataset.mode === nextMode)
        );
        document.getElementById("md-editor-box").hidden = nextMode !== "markdown";
        document.getElementById("wysiwyg-box").hidden = nextMode !== "wysiwyg";
        if (syncScrollBtn) syncScrollBtn.hidden = nextMode !== "markdown";
        if (nextMode === "markdown") {
          invalidateSyncCache();
          requestAnimationFrame(() => syncLeftToRight());
        }
      });
    });

    // Formatting toolbar
    function insertMarkdownSnippet(before, after = "", placeholder = "") {
      const start = mdTextarea.selectionStart;
      const end = mdTextarea.selectionEnd;
      const sel = mdTextarea.value.slice(start, end) || placeholder;
      const replacement = `${before}${sel}${after}`;
      mdTextarea.setRangeText(replacement, start, end, "end");
      mdTextarea.focus();
      syncPreview();
      requestAnimationFrame(() => followCaretInPreview());
      rememberEdits();
    }

    function slugifyInput(str) {
      return String(str || "")
        .toLowerCase()
        .trim()
        .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
        .replace(/^-+|-+$/g, "");
    }

    function getEditorUploadContext() {
      if (p.id) {
        return { postId: p.id, postSlug: p.slug || "", forDraft: false };
      }
      const slugInput = document.getElementById("post-slug")?.value.trim() || "";
      const titleInput = document.getElementById("post-title")?.value.trim() || "";
      return {
        postSlug: slugifyInput(slugInput || titleInput),
        forDraft: true,
      };
    }

    main.querySelectorAll("[data-fmt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fmt = btn.dataset.fmt;
        if (state.editorMode === "wysiwyg" && wysiwygArea.contentEditable === "false") {
          toast("这篇文章请使用 Markdown 模式编辑");
          return;
        }
        if (fmt === "image") {
          openMediaPicker((url, alt) => {
            if (state.editorMode === "markdown") {
              insertMarkdownSnippet(`\n![${alt || "图片"}](${url})\n`);
            } else {
              wysiwygArea.focus();
              document.execCommand(
                "insertHTML",
                false,
                `<p><img src="${esc(url)}" alt="${esc(alt || "图片")}"></p>`
              );
              rememberEdits();
            }
          }, getEditorUploadContext());
          return;
        }

        if (state.editorMode === "markdown") {
          if (fmt === "h2") insertMarkdownSnippet("\n## ", "\n", "小节标题");
          else if (fmt === "bold") insertMarkdownSnippet("**", "**", "加粗文字");
          else if (fmt === "italic") insertMarkdownSnippet("*", "*", "斜体文字");
          else if (fmt === "quote") insertMarkdownSnippet("\n> ", "\n", "引用内容");
          else if (fmt === "code") insertMarkdownSnippet("\n```\n", "\n```\n", "code here");
        } else {
          wysiwygArea.focus();
          if (fmt === "h2") document.execCommand("formatBlock", false, "h2");
          else if (fmt === "bold") document.execCommand("bold");
          else if (fmt === "italic") document.execCommand("italic");
          else if (fmt === "quote") document.execCommand("formatBlock", false, "blockquote");
          else if (fmt === "code") document.execCommand("formatBlock", false, "pre");
          rememberEdits();
        }
      });
    });

    // Notes dynamic rows
    const notesBox = document.getElementById("notes-rows");
    function bindNoteRemoves() {
      notesBox.querySelectorAll(".remove-note-btn").forEach((btn) => {
        btn.onclick = () => {
          btn.closest(".kv-row").remove();
          rememberEdits();
        };
      });
    }
    bindNoteRemoves();

    document.getElementById("add-note-btn").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "kv-row";
      row.innerHTML = `
        <input class="input note-label" placeholder="项目名（如：交通）">
        <input class="input note-val" placeholder="说明内容">
        <button class="btn btn-danger btn-sm remove-note-btn" type="button">删除</button>
      `;
      notesBox.appendChild(row);
      bindNoteRemoves();
      rememberEdits();
    });

    document.getElementById("pick-cover-btn").addEventListener("click", () => {
      openMediaPicker((url, alt) => {
        document.getElementById("post-cover").value = url;
        if (!document.getElementById("post-cover-alt").value && alt) {
          document.getElementById("post-cover-alt").value = alt;
        }
        rememberEdits();
      }, getEditorUploadContext());
    });

    const fields = {
      title: "post-title", slug: "post-slug", categoryId: "post-cat", publishedAt: "post-date",
      deck: "post-deck", tags: "post-tags", excerpt: "post-excerpt", image: "post-cover",
      imageAlt: "post-cover-alt", heroCaption: "post-hero-caption", place: "post-place", coords: "post-coords",
    };
    const inputs = Object.fromEntries(Object.entries(fields).map(([key, id]) => [key, document.getElementById(id)]));
    const featureCheckbox = document.getElementById("post-featured");
    const readForm = () => ({
      ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])),
      isFeatured: featureCheckbox.checked,
      notes: Array.from(notesBox.querySelectorAll(".kv-row"), (row) => ({
        label: row.querySelector(".note-label").value,
        value: row.querySelector(".note-val").value,
      })),
      contentMd: state.editorMode === "markdown" ? readMarkdown() : readRichText(),
    });
    const recoveryKey = `fieldnotes.editor.v1:${state.user?.id || state.user?.username}:${p.id || "new"}`;
    let baseline = JSON.stringify(readForm());
    let expectedUpdatedAt = p.updatedAt;
    let recoveredFromStaleVersion = false;
    const editor = {
      saving: false,
      isDirty: () => JSON.stringify(readForm()) !== baseline,
    };
    state.editorSession = editor;

    function clearRecovery() {
      try { localStorage.removeItem(recoveryKey); } catch { /* Browser storage may be disabled. */ }
    }

    let recoveryTimer;
    function rememberEdits() {
      clearTimeout(recoveryTimer);
      recoveryTimer = setTimeout(flushRecovery, 250);
    }

    function flushRecovery() {
      clearTimeout(recoveryTimer);
      if (!editor.isDirty()) {
        clearRecovery();
        return true;
      }
      try {
        localStorage.setItem(recoveryKey, JSON.stringify({ form: readForm(), expectedUpdatedAt }));
        return true;
      } catch {
        return false;
      }
    }

    editor.flushRecovery = flushRecovery;
    editor.stopRecoveryTimer = () => clearTimeout(recoveryTimer);
    try {
      const recovered = JSON.parse(localStorage.getItem(recoveryKey) || "null");
      if (recovered?.form) {
        const isStale = p.id && recovered.expectedUpdatedAt !== p.updatedAt;
        const prompt = isStale
          ? "本地恢复稿基于较旧版本。恢复后可复制内容，再重新打开最新版本手动合并。要查看恢复稿吗？"
          : "发现此文章未提交的编辑内容。要恢复吗？";
        if (confirm(prompt)) {
          const { form } = recovered;
          expectedUpdatedAt = recovered.expectedUpdatedAt;
          recoveredFromStaleVersion = Boolean(isStale);
          for (const [key, input] of Object.entries(inputs)) {
            if (typeof form[key] === "string" && !(key === "slug" && p.firstPublishedAt)) {
              input.value = form[key];
            }
          }
          featureCheckbox.checked = Boolean(form.isFeatured);
          notesBox.replaceChildren();
          for (const note of form.notes || []) {
            document.getElementById("add-note-btn").click();
            const row = notesBox.lastElementChild;
            row.querySelector(".note-label").value = note.label;
            row.querySelector(".note-val").value = note.value;
          }
          writeMarkdown(form.contentMd || "");
          syncPreview();
          if (isStale) {
            const copy = document.createElement("button");
            copy.className = "btn";
            copy.textContent = "复制恢复稿正文";
            copy.onclick = async () => {
              try {
                await navigator.clipboard.writeText(readForm().contentMd);
                toast("已复制 Markdown 正文");
              } catch {
                mdTextarea.focus();
                mdTextarea.select();
                toast("请手动复制选中的正文");
              }
            };
            main.querySelector(".page-header > div").appendChild(copy);
          }
        } else {
          clearRecovery();
        }
      }
    } catch {
      // A damaged recovery entry does not prevent normal editing.
    }

    main.addEventListener("input", rememberEdits);
    main.addEventListener("change", rememberEdits);

    function returnToPosts() {
      editor.stopRecoveryTimer();
      state.editorSession = null;
      state.tab = "posts";
      state.editingPost = null;
      renderApp();
    }

    document.getElementById("back-posts-btn").addEventListener("click", () => {
      if (canLeaveEditor()) returnToPosts();
    });
    document.getElementById("preview-post-btn")?.addEventListener("click", (event) => {
      if (editor.isDirty()) {
        event.preventDefault();
        toast("请先保存修改，再预览已保存版本");
      }
    });

    async function runEditorAction(action) {
      if (editor.saving) return;
      if (recoveredFromStaleVersion) return toast("请先复制恢复稿，在最新版本中手动合并");
      editor.saving = true;
      main.inert = true;
      try {
        await action();
      } catch (error) {
        toast(error.message);
      } finally {
        editor.saving = false;
        main.inert = false;
      }
    }

    async function openSavedPost(result) {
      const { post, links } = result;
      const index = state.posts.findIndex((item) => item.id === post.id);
      if (index === -1) state.posts.unshift(post);
      else state.posts[index] = post;
      try {
        const fresh = await api("/api/admin/posts");
        state.posts = fresh.posts;
      } catch {
        // The successful update is already reflected in the local list.
      }
      editor.stopRecoveryTimer();
      state.editingPost = { ...post, previewUrl: links.previewUrl };
      state.editorMode = "markdown";
      renderApp();
    }

    document.getElementById("rename-post-btn")?.addEventListener("click", () => {
      if (editor.isDirty()) return toast("请先保存修改，再更新文章地址");
      const requested = window.prompt("输入新地址。旧地址将跳转到新地址。", p.slug);
      if (!requested?.trim() || requested.trim() === p.slug) return;
      runEditorAction(async () => {
        const result = await api(`/api/admin/posts/${p.id}`, {
          method: "PATCH",
          body: { slug: requested.trim(), renameSlug: true, expectedUpdatedAt },
        });
        await openSavedPost(result);
        toast("文章地址已更新");
      });
    });

    async function savePost() {
      const form = readForm();
      const { publishedAt, ...payload } = form;
      payload.categoryId = form.categoryId || null;
      payload.notes = form.notes.map(({ label, value }) => ({ label: label.trim(), value: value.trim() }))
        .filter(({ label, value }) => label && value);
      if (publishedAt !== initialDate) payload.publishedAt = publishedAt || null;
      if (expectedUpdatedAt !== undefined) payload.expectedUpdatedAt = expectedUpdatedAt;
      if (!p.id) payload.status = "draft";

      if (!p.id || editor.isDirty()) flushRecovery();
      const result = await api(p.id ? `/api/admin/posts/${p.id}` : "/api/admin/posts", {
        method: p.id ? "PATCH" : "POST",
        body: payload,
      });
      clearTimeout(recoveryTimer);
      clearRecovery();
      baseline = JSON.stringify(form);
      expectedUpdatedAt = result.post.updatedAt;
      return result;
    }

    document.getElementById("save-post-btn").addEventListener("click", () => runEditorAction(async () => {
      await openSavedPost(await savePost());
      toast(isPublished ? "修改已保存" : "草稿已保存");
    }));

    document.getElementById("publish-post-btn")?.addEventListener("click", () => {
      if (!confirm("确定公开发布这篇文章吗？")) return;
      runEditorAction(async () => {
        const saved = !p.id || editor.isDirty() ? await savePost() : null;
        const id = saved?.post.id || p.id;
        let result;
        try {
          result = await api(`/api/admin/posts/${id}/publish`, {
            method: "POST",
            body: { expectedUpdatedAt },
          });
        } catch (error) {
          if (saved) await openSavedPost(saved);
          throw error;
        }
        await openSavedPost(result);
        toast("文章已发布");
      });
    });
  }

  /* ================== 3. Homepage Info Editor ================== */

  function renderHomepageTab(main) {
    const s = JSON.parse(JSON.stringify(state.settingsData.settings));
    const site = s.site || {};
    const hero = s.hero || {};
    const sec = s.storiesSection || {};
    const about = s.about || {};
    const closing = s.closing || {};
    const footer = s.footer || {};

    main.innerHTML = `
      <div class="page-header">
        <h1>主页与站点信息编辑</h1>
        <button class="btn btn-primary" id="save-home-btn" type="button">保存全部设置</button>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">站点品牌与 SEO</h3>
        <div class="grid-3">
          <div class="field"><label>品牌主名称</label><input class="input" id="s-brandName" value="${esc(site.brandName)}"></div>
          <div class="field"><label>品牌点缀符</label><input class="input" id="s-brandDot" value="${esc(site.brandDot)}"></div>
          <div class="field"><label>品牌副名称</label><input class="input" id="s-brandSub" value="${esc(site.brandSub)}"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>网页 Title</label><input class="input" id="s-title" value="${esc(site.title)}"></div>
          <div class="field"><label>Favicon 路径</label><input class="input" id="s-favicon" value="${esc(site.favicon)}"></div>
        </div>
        <div class="field"><label>站点描述（Meta Description）</label><textarea class="textarea" id="s-desc" rows="2">${esc(site.description)}</textarea></div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">Hero 顶部主视觉</h3>
        <div class="grid-2">
          <div class="field"><label>英文 Kicker</label><input class="input" id="h-kicker" value="${esc(hero.kicker)}"></div>
          <div class="field"><label>英文脚注</label><input class="input" id="h-footEn" value="${esc(hero.footEn)}"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>主标语第一行</label><input class="input" id="h-line1" value="${esc(hero.titleLine1)}"></div>
          <div class="field"><label>主标语第二行（强调色）</label><input class="input" id="h-line2" value="${esc(hero.titleLine2)}"></div>
        </div>
        <div class="grid-3">
          <div class="field"><label>右侧副文案</label><textarea class="textarea" id="h-aside" rows="2">${esc(hero.asideText)}</textarea></div>
          <div class="field"><label>期号标签</label><input class="input" id="h-issueNo" value="${esc(hero.issueNo)}"></div>
          <div class="field"><label>期号日期</label><input class="input" id="h-issueDate" value="${esc(hero.issueDate)}"></div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">文章列表区块</h3>
        <div class="grid-3">
          <div class="field"><label>Kicker</label><input class="input" id="sec-kicker" value="${esc(sec.kicker)}"></div>
          <div class="field"><label>区块标题</label><input class="input" id="sec-title" value="${esc(sec.title)}"></div>
          <div class="field"><label>精选标签文案</label><input class="input" id="sec-featTag" value="${esc(sec.featuredTag)}"></div>
        </div>
        <div class="field"><label>区块说明文字</label><textarea class="textarea" id="sec-desc" rows="2">${esc(sec.description)}</textarea></div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">关于作者档案</h3>
        <div class="grid-3">
          <div class="field"><label>作者名</label><input class="input" id="a-name" value="${esc(about.name)}"></div>
          <div class="field"><label>头衔 / 角色</label><input class="input" id="a-role" value="${esc(about.role)}"></div>
          <div class="field"><label>印章单字（无头像时显示）</label><input class="input" id="a-stamp" value="${esc(about.stamp)}"></div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>作者头像 URL（可选）</label>
            <div style="display:flex;gap:8px;">
              <input class="input" id="a-avatar" value="${esc(about.avatarUrl || "")}" placeholder="留空则展示文字印章">
              <button class="btn" id="pick-avatar-btn" type="button">选图/上传</button>
            </div>
          </div>
          <div class="field"><label>落款时间信息</label><input class="input" id="a-meta" value="${esc(about.meta)}"></div>
        </div>
        <div class="field"><label>导语</label><input class="input" id="a-lead" value="${esc(about.lead)}"></div>
        <div class="field"><label>个人简介（每段以空行分隔）</label><textarea class="textarea" id="a-paras" rows="4">${esc((about.paragraphs || []).join("\n\n"))}</textarea></div>
        <div class="grid-2">
          <div class="field"><label>签名</label><input class="input" id="a-sig" value="${esc(about.signature)}"></div>
          <div class="field"><label>个人名言</label><textarea class="textarea" id="a-quote" rows="2">${esc(about.quote)}</textarea></div>
        </div>
        <div class="field">
          <label>作者档案条目（Key / Value）</label>
          <div id="facts-rows">
            ${(about.facts || [])
              .map(
                (f) => `
              <div class="kv-row">
                <input class="input fact-k" value="${esc(f.label)}" placeholder="标签（如：现居）">
                <input class="input fact-v" value="${esc(f.value)}" placeholder="内容（如：杭州）">
                <button class="btn btn-danger btn-sm rm-row" type="button">删除</button>
              </div>`
              )
              .join("")}
          </div>
          <button class="btn btn-sm" id="add-fact-btn" type="button" style="align-self:flex-start;">+ 添加档案条目</button>
        </div>
        <div class="field">
          <label>社交链接（名称 / URL）</label>
          <div id="social-rows">
            ${(about.socialLinks || [])
              .map(
                (l) => `
              <div class="kv-row">
                <input class="input soc-k" value="${esc(l.label)}" placeholder="名称（如：GitHub）">
                <input class="input soc-v" value="${esc(l.url)}" placeholder="https://...">
                <button class="btn btn-danger btn-sm rm-row" type="button">删除</button>
              </div>`
              )
              .join("")}
          </div>
          <button class="btn btn-sm" id="add-social-btn" type="button" style="align-self:flex-start;">+ 添加社交链接</button>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;">编者按与页脚版权</h3>
        <div class="grid-2">
          <div class="field"><label>编者按引语</label><textarea class="textarea" id="c-quote" rows="2">${esc(closing.quote)}</textarea></div>
          <div class="field"><label>编者按署名</label><input class="input" id="c-cite" value="${esc(closing.cite)}"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>页脚简介</label><textarea class="textarea" id="f-desc" rows="2">${esc(footer.description)}</textarea></div>
          <div class="field"><label>页脚期号</label><input class="input" id="f-issue" value="${esc(footer.issue)}"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>版权与影像说明</label><textarea class="textarea" id="f-creditsBody" rows="2">${esc(footer.creditsBody)}</textarea></div>
          <div class="field"><label>影像来源备注</label><textarea class="textarea" id="f-creditsLinks" rows="2">${esc(footer.creditsLinks)}</textarea></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>底部版权行</label><input class="input" id="f-copy" value="${esc(footer.copyright)}"></div>
          <div class="field"><label>底部英文标语</label><input class="input" id="f-tagline" value="${esc(footer.tagline)}"></div>
        </div>
      </div>
    `;

    function bindRowDeletes(container) {
      container.querySelectorAll(".rm-row").forEach((b) => {
        b.onclick = () => b.closest(".kv-row").remove();
      });
    }
    bindRowDeletes(main);

    document.getElementById("add-fact-btn").addEventListener("click", () => {
      const div = document.createElement("div");
      div.className = "kv-row";
      div.innerHTML = `<input class="input fact-k" placeholder="标签"><input class="input fact-v" placeholder="内容"><button class="btn btn-danger btn-sm rm-row" type="button">删除</button>`;
      document.getElementById("facts-rows").appendChild(div);
      bindRowDeletes(div);
    });

    document.getElementById("add-social-btn").addEventListener("click", () => {
      const div = document.createElement("div");
      div.className = "kv-row";
      div.innerHTML = `<input class="input soc-k" placeholder="名称"><input class="input soc-v" placeholder="https://..."><button class="btn btn-danger btn-sm rm-row" type="button">删除</button>`;
      document.getElementById("social-rows").appendChild(div);
      bindRowDeletes(div);
    });

    document.getElementById("pick-avatar-btn").addEventListener("click", () => {
      openMediaPicker(
        (url) => {
          document.getElementById("a-avatar").value = url;
        },
        { folder: "common" }
      );
    });

    document.getElementById("save-home-btn").addEventListener("click", async () => {
      const facts = Array.from(document.querySelectorAll("#facts-rows .kv-row"))
        .map((r) => ({
          label: r.querySelector(".fact-k").value.trim(),
          value: r.querySelector(".fact-v").value.trim(),
        }))
        .filter((f) => f.label && f.value);

      const socialLinks = Array.from(document.querySelectorAll("#social-rows .kv-row"))
        .map((r) => ({
          label: r.querySelector(".soc-k").value.trim(),
          url: r.querySelector(".soc-v").value.trim(),
        }))
        .filter((l) => l.label && l.url);

      const nextSettings = {
        site: {
          brandName: document.getElementById("s-brandName").value.trim(),
          brandDot: document.getElementById("s-brandDot").value,
          brandSub: document.getElementById("s-brandSub").value.trim(),
          title: document.getElementById("s-title").value.trim(),
          description: document.getElementById("s-desc").value.trim(),
          themeColor: site.themeColor || "#f6f1e7",
          favicon: document.getElementById("s-favicon").value.trim() || "/favicon.svg",
        },
        hero: {
          kicker: document.getElementById("h-kicker").value.trim(),
          titleLine1: document.getElementById("h-line1").value.trim(),
          titleLine2: document.getElementById("h-line2").value.trim(),
          asideText: document.getElementById("h-aside").value.trim(),
          issueNo: document.getElementById("h-issueNo").value.trim(),
          issueDate: document.getElementById("h-issueDate").value.trim(),
          footEn: document.getElementById("h-footEn").value.trim(),
        },
        storiesSection: {
          kicker: document.getElementById("sec-kicker").value.trim(),
          title: document.getElementById("sec-title").value.trim(),
          description: document.getElementById("sec-desc").value.trim(),
          featuredTag: document.getElementById("sec-featTag").value.trim(),
        },
        about: {
          kicker: about.kicker || "About The Author",
          title: about.title || "关于作者",
          name: document.getElementById("a-name").value.trim(),
          role: document.getElementById("a-role").value.trim(),
          stamp: document.getElementById("a-stamp").value.trim(),
          avatarUrl: document.getElementById("a-avatar").value.trim(),
          lead: document.getElementById("a-lead").value.trim(),
          paragraphs: document
            .getElementById("a-paras")
            .value.split(/\n{2,}/)
            .map((x) => x.trim())
            .filter(Boolean),
          signature: document.getElementById("a-sig").value.trim(),
          meta: document.getElementById("a-meta").value.trim(),
          quote: document.getElementById("a-quote").value.trim(),
          facts,
          socialLinks,
        },
        closing: {
          quote: document.getElementById("c-quote").value.trim(),
          cite: document.getElementById("c-cite").value.trim(),
        },
        footer: {
          description: document.getElementById("f-desc").value.trim(),
          issue: document.getElementById("f-issue").value.trim(),
          creditsTitle: footer.creditsTitle || "版权与说明",
          creditsBody: document.getElementById("f-creditsBody").value.trim(),
          creditsLinks: document.getElementById("f-creditsLinks").value.trim(),
          copyright: document.getElementById("f-copy").value.trim(),
          tagline: document.getElementById("f-tagline").value.trim(),
        },
      };

      try {
        state.settingsData = await api("/api/admin/settings", {
          method: "PUT",
          body: { settings: nextSettings },
        });
        toast("主页设置已保存并生效");
      } catch (err) {
        toast(err.message);
      }
    });
  }

  /* =================== 4. Templates Switcher =================== */

  function renderTemplatesTab(main) {
    const { activeTemplate, templates } = state.settingsData;

    main.innerHTML = `
      <div class="page-header">
        <h1>主题模板切换</h1>
      </div>
      <div class="tpl-grid">
        ${templates
          .map((t) => {
            const active = t.id === activeTemplate;
            return `
            <div class="tpl-card${active ? " is-active" : ""}">
              <div class="tpl-swatch" style="background:${esc(t.bg)};color:${esc(t.accent)};">
                <span style="font-size:12px;font-weight:600;text-transform:uppercase;">${esc(t.englishName)}</span>
                <strong style="font-size:20px;">${esc(t.name)}</strong>
              </div>
              <div class="tpl-body">
                <div>
                  ${active ? '<span class="badge badge-pub">当前正在使用</span>' : '<span class="badge badge-draft">可选模板</span>'}
                </div>
                <p style="margin:0;color:var(--a-muted);font-size:13.5px;">${esc(t.description)}</p>
                <div class="tpl-actions">
                  <button class="btn" data-preview-tpl="${esc(t.id)}" type="button">实时预览</button>
                  <button class="btn btn-primary" data-apply-tpl="${esc(t.id)}" type="button"${active ? " disabled" : ""}>${active ? "已启用" : "启用模板"}</button>
                </div>
              </div>
            </div>`;
          })
          .join("")}
      </div>
    `;

    main.querySelectorAll("[data-preview-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tplId = btn.dataset.previewTpl;
        const tpl = templates.find((x) => x.id === tplId);
        const modalRoot = document.getElementById("modal-root");
        modalRoot.innerHTML = `
          <div class="modal-backdrop" id="preview-modal">
            <div class="modal-box">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                <strong>模板实时预览：${esc(tpl?.name || tplId)}</strong>
                <div style="display:flex;gap:8px;">
                  <a class="btn btn-sm" href="/?preview_template=${encodeURIComponent(tplId)}" target="_blank">新窗口打开 ↗</a>
                  <button class="btn btn-sm" id="close-preview" type="button">关闭</button>
                </div>
              </div>
              <iframe class="preview-iframe" src="/?preview_template=${encodeURIComponent(tplId)}"></iframe>
            </div>
          </div>
        `;
        document.getElementById("close-preview").onclick = () => (modalRoot.innerHTML = "");
        document.getElementById("preview-modal").onclick = (e) => {
          if (e.target.id === "preview-modal") modalRoot.innerHTML = "";
        };
      });
    });

    main.querySelectorAll("[data-apply-tpl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tplId = btn.dataset.applyTpl;
        state.settingsData = await api("/api/admin/settings", {
          method: "PUT",
          body: { activeTemplate: tplId },
        });
        renderApp();
        toast("已切换博客前台模板");
      });
    });
  }

  /* ==================== 5. Categories Tab ==================== */

  function renderCategoriesTab(main) {
    main.innerHTML = `
      <div class="page-header">
        <h1>分类管理</h1>
      </div>
      <div class="card">
        <form id="add-cat-form" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;">
          <div class="field" style="margin:0;flex:1;min-width:180px;">
            <label>分类名称</label>
            <input class="input" id="new-cat-name" required placeholder="例如：技术随笔">
          </div>
          <div class="field" style="margin:0;width:180px;">
            <label>Slug（可选）</label>
            <input class="input" id="new-cat-slug" placeholder="tech-notes">
          </div>
          <div class="field" style="margin:0;width:100px;">
            <label>排序</label>
            <input class="input" id="new-cat-sort" type="number" value="0">
          </div>
          <button class="btn btn-primary" type="submit">添加分类</button>
        </form>
      </div>

      <div class="card table-wrap">
        <table>
          <thead>
            <tr><th>名称</th><th>Slug</th><th>排序</th><th>文章数</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${state.categories
              .map(
                (c) => `
              <tr>
                <td><input class="input cat-name-in" data-id="${c.id}" value="${esc(c.name)}"></td>
                <td><input class="input cat-slug-in" data-id="${c.id}" value="${esc(c.slug)}"></td>
                <td><input class="input cat-sort-in" data-id="${c.id}" type="number" value="${c.sort_order}" style="width:80px;"></td>
                <td>${c.post_count}</td>
                <td>
                  <button class="btn btn-sm" data-save-cat="${c.id}" type="button">保存</button>
                  <button class="btn btn-sm btn-danger" data-del-cat="${c.id}" type="button">删除</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById("add-cat-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/admin/categories", {
          method: "POST",
          body: {
            name: document.getElementById("new-cat-name").value.trim(),
            slug: document.getElementById("new-cat-slug").value.trim(),
            sortOrder: Number(document.getElementById("new-cat-sort").value || 0),
          },
        });
        await loadAllAdminData();
        renderApp();
        toast("分类已创建");
      } catch (err) {
        toast(err.message);
      }
    });

    main.querySelectorAll("[data-save-cat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.saveCat);
        const row = btn.closest("tr");
        try {
          await api(`/api/admin/categories/${id}`, {
            method: "PUT",
            body: {
              name: row.querySelector(".cat-name-in").value.trim(),
              slug: row.querySelector(".cat-slug-in").value.trim(),
              sortOrder: Number(row.querySelector(".cat-sort-in").value || 0),
            },
          });
          await loadAllAdminData();
          renderApp();
          toast("分类已更新");
        } catch (err) {
          toast(err.message);
        }
      });
    });

    main.querySelectorAll("[data-del-cat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.delCat);
        if (!confirm("删除分类后，该分类下文章会变为「未分类」，确认删除？")) return;
        await api(`/api/admin/categories/${id}?force=true`, { method: "DELETE" });
        await loadAllAdminData();
        renderApp();
        toast("分类已删除");
      });
    });
  }

  /* ===================== 6. Media Library ===================== */

  function describeMediaFolder(folder, postTitle) {
    if (folder === "common") return "common · 通用";
    if (folder === "_drafts") return "_drafts · 待归档";
    return postTitle ? `${folder} · ${postTitle}` : folder;
  }

  function describeUploadTargetPath(ctx = {}) {
    if (ctx.postId) {
      return `/uploads/${ctx.postSlug || `post-${ctx.postId}`}/`;
    }
    if (ctx.forDraft) {
      return `/uploads/${ctx.postSlug || "_drafts"}/`;
    }
    if (ctx.postSlug) {
      return `/uploads/${ctx.postSlug}/`;
    }
    return `/uploads/${ctx.folder || "common"}/`;
  }

  async function uploadImageFile(file, uploadContext = {}) {
    const fd = new FormData();
    const qs = new URLSearchParams();
    if (uploadContext.postId) {
      qs.set("postId", String(uploadContext.postId));
      fd.append("postId", String(uploadContext.postId));
    } else if (uploadContext.postSlug) {
      qs.set("postSlug", String(uploadContext.postSlug));
      fd.append("postSlug", String(uploadContext.postSlug));
    } else if (uploadContext.folder) {
      qs.set("folder", String(uploadContext.folder));
      fd.append("folder", String(uploadContext.folder));
    }
    if (uploadContext.forDraft) {
      qs.set("forDraft", "true");
      fd.append("forDraft", "true");
    }
    fd.append("file", file);
    const query = qs.toString();
    const res = await api(`/api/admin/media${query ? `?${query}` : ""}`, {
      method: "POST",
      body: fd,
    });
    await loadAllAdminData();
    return res.file;
  }

  function renderMediaTab(main) {
    const folderMap = new Map();
    for (const f of state.mediaFolders || []) {
      folderMap.set(f.folder, f);
    }
    for (const m of state.media) {
      const f = m.folder || "common";
      if (!folderMap.has(f)) {
        folderMap.set(f, {
          folder: f,
          count: 0,
          post_id: m.post_id || null,
          post_title: m.post_title || null,
        });
      }
      if (!state.mediaFolders?.length) {
        folderMap.get(f).count += 1;
      }
    }

    const folderList = Array.from(folderMap.values());
    if (
      state.mediaFolderFilter !== "__all__" &&
      !folderMap.has(state.mediaFolderFilter)
    ) {
      state.mediaFolderFilter = "__all__";
    }

    const filteredMedia =
      state.mediaFolderFilter === "__all__"
        ? state.media
        : state.media.filter((m) => (m.folder || "common") === state.mediaFolderFilter);

    main.innerHTML = `
      <div class="page-header">
        <h1>媒体图片库（${state.media.length}）</h1>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <select class="select" id="media-upload-target" style="width:auto;min-width:210px;" title="选择上传保存的目标目录">
            <option value="common"${state.mediaUploadTarget === "common" ? " selected" : ""}>上传到：通用目录 (/uploads/common/)</option>
            ${state.posts
              .map((post) => {
                const val = `post:${post.id}`;
                return `<option value="${val}"${state.mediaUploadTarget === val ? " selected" : ""}>上传到文章：${esc(post.slug)}（${esc(post.title.slice(0, 16))}）</option>`;
              })
              .join("")}
          </select>
          <label class="btn btn-primary" style="cursor:pointer;">
            + 上传图片
            <input type="file" id="media-upload-input" accept="image/*" hidden>
          </label>
        </div>
      </div>

      <div class="media-filter-bar">
        <button class="media-folder-pill${state.mediaFolderFilter === "__all__" ? " is-active" : ""}" data-folder-filter="__all__" type="button">
          全部目录 (${state.media.length})
        </button>
        ${folderList
          .map(
            (f) => `
          <button class="media-folder-pill${state.mediaFolderFilter === f.folder ? " is-active" : ""}" data-folder-filter="${esc(f.folder)}" type="button" title="${esc(describeMediaFolder(f.folder, f.post_title))}">
            📁 ${esc(describeMediaFolder(f.folder, f.post_title))} (${f.count})
          </button>`
          )
          .join("")}
      </div>

      <div class="media-grid">
        ${
          filteredMedia.length
            ? filteredMedia
                .map(
                  (m) => `
              <div class="media-item">
                <img src="${esc(m.url)}" alt="${esc(m.original_name)}">
                <div class="media-meta">
                  <div class="media-folder-tag" title="${esc(describeMediaFolder(m.folder || "common", m.post_title))}">📁 ${esc(m.folder || "common")}${m.post_title ? ` · ${esc(m.post_title)}` : ""}</div>
                  <div class="media-name" title="${esc(m.original_name)}">${esc(m.original_name)}</div>
                  <div style="color:var(--a-muted);margin-bottom:8px;">${Math.round(m.size_bytes / 1024)} KB</div>
                  <div class="media-btns">
                    <button class="btn btn-sm" data-copy-url="${esc(m.url)}" type="button">复制链接</button>
                    <button class="btn btn-sm btn-danger" data-del-media="${m.id}" type="button">删除</button>
                  </div>
                </div>
              </div>`
                )
                .join("")
            : `<p style="color:var(--a-muted);">${state.media.length ? "当前目录下暂无图片。" : "尚未上传任何图片，点击右上角「上传图片」添加。"}</p>`
        }
      </div>
    `;

    document.getElementById("media-upload-target").addEventListener("change", (e) => {
      state.mediaUploadTarget = e.target.value;
    });

    main.querySelectorAll("[data-folder-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mediaFolderFilter = btn.dataset.folderFilter;
        renderApp();
      });
    });

    document.getElementById("media-upload-input").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const target = state.mediaUploadTarget;
        const uploadCtx = target.startsWith("post:")
          ? { postId: Number(target.slice(5)) }
          : { folder: "common" };
        const uploaded = await uploadImageFile(file, uploadCtx);
        state.mediaFolderFilter = uploaded.folder || "__all__";
        renderApp();
        toast(`图片已上传到 /uploads/${uploaded.folder}/`);
      } catch (err) {
        toast(err.message);
      }
    });

    main.querySelectorAll("[data-copy-url]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await navigator.clipboard?.writeText(btn.dataset.copyUrl);
        toast("已复制图片路径：" + btn.dataset.copyUrl);
      });
    });

    main.querySelectorAll("[data-del-media]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.delMedia);
        if (!confirm("确定删除此图片文件吗？")) return;
        btn.disabled = true;
        try {
          await api(`/api/admin/media/${id}`, { method: "DELETE" });
          await loadAllAdminData();
          renderApp();
          toast("图片已删除");
        } catch (error) {
          const references = error.details?.references || [];
          if (references.length) {
            const usedBy = references.map(({ title, field, trashed }) => title
              ? `「${title}」${trashed ? "（回收站）" : ""} · ${field === "image" ? "封面" : "正文"}`
              : `站点设置 · ${field}`);
            alert([error.message, ...usedBy].join("\n"));
          } else {
            toast(error.message);
          }
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function openMediaPicker(onPick, uploadContext = {}) {
    const modalRoot = document.getElementById("modal-root");
    const hasPostScope = Boolean(uploadContext.postId || uploadContext.postSlug);
    const matchingPostMedia = state.media.filter((m) => {
      if (uploadContext.postId) return Number(m.post_id) === Number(uploadContext.postId);
      if (uploadContext.postSlug) return m.folder === uploadContext.postSlug;
      return false;
    });
    let pickerScope = hasPostScope && matchingPostMedia.length > 0 ? "post" : "all";
    const targetPathHint = describeUploadTargetPath(uploadContext);

    function getScopedList() {
      if (pickerScope === "post") {
        return state.media.filter((m) => {
          if (uploadContext.postId) return Number(m.post_id) === Number(uploadContext.postId);
          if (uploadContext.postSlug) return m.folder === uploadContext.postSlug;
          return false;
        });
      }
      if (pickerScope === "common") {
        return state.media.filter((m) => (m.folder || "common") === "common");
      }
      return state.media;
    }

    function draw() {
      const items = getScopedList();
      modalRoot.innerHTML = `
        <div class="modal-backdrop" id="media-picker-modal">
          <div class="modal-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
              <div>
                <strong>选择或上传图片</strong>
                <div class="media-target-hint">新上传将存至：${esc(targetPathHint)}${uploadContext.forDraft ? "（保存文章后自动归档）" : ""}</div>
              </div>
              <div style="display:flex;gap:8px;">
                <label class="btn btn-primary btn-sm" style="cursor:pointer;">
                  + 上传新图片
                  <input type="file" id="picker-upload" accept="image/*" hidden>
                </label>
                <button class="btn btn-sm" id="close-picker" type="button">关闭</button>
              </div>
            </div>
            <div class="media-filter-bar" style="margin-bottom:14px;">
              ${
                hasPostScope
                  ? `<button class="media-folder-pill${pickerScope === "post" ? " is-active" : ""}" data-picker-scope="post" type="button">当前文章 (${matchingPostMedia.length})</button>`
                  : ""
              }
              <button class="media-folder-pill${pickerScope === "common" ? " is-active" : ""}" data-picker-scope="common" type="button">通用目录 common</button>
              <button class="media-folder-pill${pickerScope === "all" ? " is-active" : ""}" data-picker-scope="all" type="button">全部图片 (${state.media.length})</button>
            </div>
            <div class="media-grid">
              ${
                items.length
                  ? items
                      .map(
                        (m) => `
                    <div class="media-item" style="cursor:pointer;" data-pick-url="${esc(m.url)}" data-pick-alt="${esc(m.original_name)}">
                      <img src="${esc(m.url)}" alt="${esc(m.original_name)}">
                      <div class="media-meta">
                        <div class="media-folder-tag">📁 ${esc(m.folder || "common")}</div>
                        <div class="media-name">${esc(m.original_name)}</div>
                        <span style="color:var(--a-accent);font-weight:600;">点击选用</span>
                      </div>
                    </div>`
                      )
                      .join("")
                  : `<p style="color:var(--a-muted);">当前视图暂无图片，可切换筛选或点击右上角「上传新图片」。</p>`
              }
            </div>
          </div>
        </div>
      `;

      document.getElementById("close-picker").onclick = () => (modalRoot.innerHTML = "");
      document.getElementById("media-picker-modal").onclick = (e) => {
        if (e.target.id === "media-picker-modal") modalRoot.innerHTML = "";
      };

      modalRoot.querySelectorAll("[data-picker-scope]").forEach((btn) => {
        btn.onclick = () => {
          pickerScope = btn.dataset.pickerScope;
          draw();
        };
      });

      document.getElementById("picker-upload").onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const uploaded = await uploadImageFile(file, uploadContext);
          modalRoot.innerHTML = "";
          onPick(uploaded.url, uploaded.original_name);
          toast(`已上传至 /uploads/${uploaded.folder}/ 并选用`);
        } catch (err) {
          toast(err.message);
        }
      };

      modalRoot.querySelectorAll("[data-pick-url]").forEach((el) => {
        el.onclick = () => {
          const url = el.dataset.pickUrl;
          const alt = el.dataset.pickAlt;
          modalRoot.innerHTML = "";
          onPick(url, alt);
        };
      });
    }
    draw();
  }

  /* ===================== 7. Account Tab ===================== */

  const SCOPE_LABELS = {
    "posts:read": "读取文章与草稿",
    "posts:write": "编写/修改/发布文章",
    "posts:delete": "删除文章",
    "categories:read": "读取分类",
    "categories:write": "创建/修改分类",
    "categories:delete": "删除分类",
    "media:read": "读取媒体库",
    "media:write": "上传图片",
    "media:delete": "删除图片",
    "profile:read": "读取作者信息",
    "profile:write": "修改作者信息",
    "site:read": "读取主页与模板配置",
    "site:write": "修改主页配置与切换模板",
  };

  function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("zh-CN", { hour12: false });
  }

  function showTokenCreatedModal(rawToken, record) {
    const origin = window.location.origin;
    const modalRoot = document.getElementById("modal-root");
    const cliCmd = `node cli/index.js profile add prod --url ${origin} --token ${rawToken}`;
    const mcpSnippet = JSON.stringify(
      {
        mcpServers: {
          "field-notes": {
            command: "node",
            args: ["/path/to/homepage/cli/mcp.js"],
            env: {
              FIELD_NOTES_URL: origin,
              FIELD_NOTES_TOKEN: rawToken,
            },
          },
        },
      },
      null,
      2
    );

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="token-created-modal">
        <div class="modal-box" style="max-width:680px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <strong>API Token 已签发：${esc(record.name)}</strong>
            <button class="btn btn-sm" id="close-token-modal" type="button">关闭</button>
          </div>
          <p style="margin:0 0 12px;color:var(--a-danger);font-size:13px;">
            请立即复制保存以下 Token，关闭此弹窗后服务端将不再展示明文。
          </p>
          <div class="token-box">
            <code id="created-token-val">${esc(rawToken)}</code>
            <button class="btn btn-primary btn-sm" id="copy-raw-token" type="button">复制 Token</button>
          </div>
          <div class="field" style="margin-top:14px;">
            <label>本地 CLI 快速配置命令</label>
            <div class="token-box">
              <code>${esc(cliCmd)}</code>
              <button class="btn btn-sm" id="copy-cli-cmd" type="button">复制</button>
            </div>
          </div>
          <div class="field" style="margin-top:14px;margin-bottom:0;">
            <label>MCP 客户端环境变量配置示例</label>
            <pre class="code-pre">${esc(mcpSnippet)}</pre>
          </div>
        </div>
      </div>
    `;

    document.getElementById("close-token-modal").onclick = () => (modalRoot.innerHTML = "");
    document.getElementById("token-created-modal").onclick = (e) => {
      if (e.target.id === "token-created-modal") modalRoot.innerHTML = "";
    };
    document.getElementById("copy-raw-token").onclick = async () => {
      await navigator.clipboard?.writeText(rawToken);
      toast("已复制 API Token");
    };
    document.getElementById("copy-cli-cmd").onclick = async () => {
      await navigator.clipboard?.writeText(cliCmd);
      toast("已复制 CLI 配置命令");
    };
  }

  function renderAccountTab(main) {
    const presets = state.tokenPresets || {};
    const allScopes = state.allScopes || Object.keys(SCOPE_LABELS);
    const defaultScopes = presets.editor || ["posts:read", "posts:write", "categories:read", "categories:write", "media:read", "media:write", "profile:read", "profile:write", "site:read"];

    main.innerHTML = `
      <div class="page-header">
        <h1>账号与安全</h1>
      </div>

      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:16px;">
          <div>
            <h3 style="margin:0 0 4px;">AI Agent API Token 管理</h3>
            <p style="margin:0;color:var(--a-muted);font-size:13px;">
              为本地 MCP Server 或 CLI 签发可独立控制权限与吊销的访问令牌，无需在本地保存管理员密码。
            </p>
          </div>
        </div>

        <form id="create-token-form" class="token-form">
          <div class="grid-2">
            <div class="field" style="margin:0;">
              <label>Token 名称 *</label>
              <input class="input" id="tok-name" required placeholder="例如：MacBook Antigravity">
            </div>
            <div class="field" style="margin:0;">
              <label>有效期</label>
              <select class="select" id="tok-exp">
                <option value="">永不过期</option>
                <option value="30">30 天</option>
                <option value="90" selected>90 天</option>
                <option value="365">365 天</option>
              </select>
            </div>
          </div>

          <fieldset class="token-preset-field">
            <legend>权限预设</legend>
            <div class="token-preset-options" id="tok-preset">
              <button class="btn" type="button" value="read" aria-pressed="false">只读</button>
              <button class="btn" type="button" value="editor" aria-pressed="true">写作与作者配置</button>
              <button class="btn" type="button" value="admin" aria-pressed="false" title="包含主页、模板和删除权限">全量控制</button>
              <span class="token-preset-status" id="tok-preset-status" role="status"></span>
            </div>
          </fieldset>

          <div class="field" style="margin-top:14px;">
            <label>授权范围（Scopes）</label>
            <div class="scope-grid" id="scope-grid">
              ${allScopes
                .map((s) => {
                  const checked = defaultScopes.includes(s) ? " checked" : "";
                  return `
                  <label class="scope-chip">
                    <input type="checkbox" value="${esc(s)}"${checked}>
                    <span><strong>${esc(s)}</strong><small>${esc(SCOPE_LABELS[s] || s)}</small></span>
                  </label>`;
                })
                .join("")}
            </div>
          </div>

          <button class="btn btn-primary" type="submit">生成 API Token</button>
        </form>

        <div class="table-wrap" style="margin-top:20px;">
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>前缀</th>
                <th>权限范围</th>
                <th>最近使用</th>
                <th>有效期</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${
                state.tokens.length
                  ? state.tokens
                      .map((t) => {
                        const isRevoked = Boolean(t.revoked_at);
                        const isExpired =
                          !isRevoked &&
                          t.expires_at &&
                          new Date(t.expires_at).getTime() <= Date.now();
                        const statusBadge = isRevoked
                          ? '<span class="badge badge-draft">已吊销</span>'
                          : isExpired
                          ? '<span class="badge badge-draft">已过期</span>'
                          : '<span class="badge badge-pub">有效</span>';
                        const scopesList = Array.isArray(t.scopes) ? t.scopes : [];
                        return `
                        <tr>
                          <td><strong>${esc(t.name)}</strong></td>
                          <td><code>${esc(t.token_prefix)}</code></td>
                          <td><span style="font-size:12px;color:var(--a-muted);">${esc(scopesList.join(", "))}</span></td>
                          <td style="font-size:12.5px;">${esc(formatDateTime(t.last_used_at))}</td>
                          <td style="font-size:12.5px;">${t.expires_at ? esc(formatDateTime(t.expires_at)) : "永久"}</td>
                          <td>${statusBadge}</td>
                          <td>
                            ${
                              isRevoked
                                ? `<button class="btn btn-sm btn-danger" data-purge-token="${t.id}" type="button">清理记录</button>`
                                : `<button class="btn btn-sm btn-danger" data-revoke-token="${t.id}" type="button">吊销</button>`
                            }
                          </td>
                        </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="7" style="color:var(--a-muted);">尚未签发任何 API Token。</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="card" style="max-width:480px;">
        <h3 style="margin:0 0 14px;">修改管理员账号与密码</h3>
        <form id="pw-form">
          <div class="field">
            <label>新用户名</label>
            <input class="input" id="acc-user" value="${esc(state.user?.username || "")}" required>
          </div>
          <div class="field">
            <label>当前密码 *</label>
            <input class="input" id="acc-cur" type="password" required>
          </div>
          <div class="field">
            <label>新密码 *（至少 6 位）</label>
            <input class="input" id="acc-new" type="password" minlength="6" required>
          </div>
          <button class="btn btn-primary" type="submit">更新账号密码</button>
        </form>
      </div>
    `;

    const presetButtons = Array.from(main.querySelectorAll("#tok-preset button"));
    const presetStatus = document.getElementById("tok-preset-status");
    const scopeInputs = Array.from(main.querySelectorAll("#scope-grid input[type='checkbox']"));

    function updatePresetSelection(preset) {
      presetButtons.forEach((button) => {
        button.setAttribute("aria-pressed", String(button.value === preset));
      });
      const status = preset === "custom" ? "自定义" : "";
      if (presetStatus.textContent !== status) presetStatus.textContent = status;
    }

    presetButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const scopes = presets[button.value];
        if (!Array.isArray(scopes)) return;
        const selected = new Set(scopes);
        scopeInputs.forEach((cb) => {
          cb.checked = selected.has(cb.value);
        });
        updatePresetSelection(button.value);
      });
    });

    scopeInputs.forEach((cb) => {
      cb.addEventListener("change", () => updatePresetSelection("custom"));
    });

    document.getElementById("create-token-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const selectedScopes = scopeInputs.filter((cb) => cb.checked).map((cb) => cb.value);
      if (selectedScopes.length === 0) {
        toast("请至少勾选一项权限");
        return;
      }
      try {
        const expVal = document.getElementById("tok-exp").value;
        const res = await api("/api/admin/tokens", {
          method: "POST",
          body: {
            name: document.getElementById("tok-name").value.trim(),
            scopes: selectedScopes,
            expiresInDays: expVal ? Number(expVal) : null,
          },
        });
        await loadAllAdminData();
        renderApp();
        showTokenCreatedModal(res.token, res.record);
      } catch (err) {
        toast(err.message);
      }
    });

    main.querySelectorAll("[data-revoke-token]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.revokeToken);
        if (!confirm("吊销后使用该 Token 的本地 Agent 将立即无法连接，确认吊销？")) return;
        try {
          await api(`/api/admin/tokens/${id}`, { method: "DELETE" });
          await loadAllAdminData();
          renderApp();
          toast("Token 已吊销");
        } catch (err) {
          toast(err.message);
        }
      });
    });

    main.querySelectorAll("[data-purge-token]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.purgeToken);
        try {
          await api(`/api/admin/tokens/${id}?purge=1`, { method: "DELETE" });
          await loadAllAdminData();
          renderApp();
          toast("已清理记录");
        } catch (err) {
          toast(err.message);
        }
      });
    });

    document.getElementById("pw-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/auth/password", {
          method: "PUT",
          body: {
            newUsername: document.getElementById("acc-user").value.trim(),
            currentPassword: document.getElementById("acc-cur").value,
            newPassword: document.getElementById("acc-new").value,
          },
        });
        state.user = res.user;
        renderApp();
        toast("管理员账号与密码已更新");
      } catch (err) {
        toast(err.message);
      }
    });
  }

  /* ===================== 8. Backups Tab ===================== */

  function formatByteSize(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function showRestoreConfirmModal(sourceLabel, onConfirm) {
    const modalRoot = document.getElementById("modal-root");
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="restore-confirm-modal">
        <div class="modal-box" style="max-width:480px;">
          <h3 style="margin:0 0 8px;color:var(--a-danger);">确认执行全量备份恢复</h3>
          <p style="margin:0 0 12px;font-size:13.5px;line-height:1.6;">
            即将从 <strong>${esc(sourceLabel)}</strong> 恢复数据。此操作会<strong>全量覆盖</strong>当前数据库中的文章、分类、设置、媒体记录以及 <code>uploads/</code> 目录中的所有附件（当前的 S3/WebDAV 远程配置将保留）。
          </p>
          <p style="margin:0 0 12px;font-size:13px;color:var(--a-muted);">
            若备份来自旧版数据库结构，系统会在同一恢复事务中自动完成结构迁移并同步附件。
          </p>
          <div class="field">
            <label>请输入确认词 <code>RESTORE</code> 以继续</label>
            <input class="input" id="restore-confirm-input" autocomplete="off" placeholder="RESTORE">
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button class="btn" id="restore-cancel-btn" type="button">取消</button>
            <button class="btn btn-danger" id="restore-go-btn" type="button" disabled>确认恢复</button>
          </div>
        </div>
      </div>
    `;
    const input = document.getElementById("restore-confirm-input");
    const goBtn = document.getElementById("restore-go-btn");
    const close = () => {
      modalRoot.innerHTML = "";
    };
    document.getElementById("restore-cancel-btn").onclick = close;
    document.getElementById("restore-confirm-modal").onclick = (e) => {
      if (e.target.id === "restore-confirm-modal") close();
    };
    input.addEventListener("input", () => {
      goBtn.disabled = input.value.trim() !== "RESTORE";
    });
    goBtn.addEventListener("click", () => {
      if (input.value.trim() !== "RESTORE") return;
      close();
      onConfirm();
    });
    input.focus();
  }

  function renderBackupsTab(main) {
    let statusData = null;
    let remoteItems = [];
    let remoteLoaded = false;
    let remoteError = "";
    let busy = false;

    const KIND_LABELS = {
      download: "本地下载",
      upload: "手动上传远程",
      scheduled: "定时自动备份",
      restore: "备份恢复",
    };

    main.innerHTML = `
      <div class="page-header">
        <h1>备份与恢复</h1>
      </div>
      <div id="backups-content">
        <div class="card"><p style="margin:0;color:var(--a-muted);">正在加载备份状态与数据库版本信息…</p></div>
      </div>
    `;

    const container = document.getElementById("backups-content");

    async function loadStatus() {
      statusData = await api("/api/admin/backups/status");
      draw();
    }

    async function loadRemoteList() {
      if (!statusData || statusData.settings.activeProtocol === "none") {
        remoteItems = [];
        remoteLoaded = false;
        remoteError = "";
        return;
      }
      try {
        const res = await api("/api/admin/backups/remote");
        remoteItems = res.items || [];
        remoteLoaded = true;
        remoteError = "";
      } catch (err) {
        remoteItems = [];
        remoteLoaded = true;
        remoteError = err.message;
      }
    }

    function readStorageFormPayload() {
      const protocol = document.getElementById("bk-protocol")?.value || "none";
      const s3Secret = document.getElementById("bk-s3-secret")?.value || "";
      const davPass = document.getElementById("bk-dav-pass")?.value || "";
      return {
        activeProtocol: protocol,
        protocol,
        s3: {
          endpoint: document.getElementById("bk-s3-endpoint")?.value.trim() || "",
          region: document.getElementById("bk-s3-region")?.value.trim() || "us-east-1",
          bucket: document.getElementById("bk-s3-bucket")?.value.trim() || "",
          accessKeyId: document.getElementById("bk-s3-ak")?.value.trim() || "",
          secretAccessKey: s3Secret,
          prefix: document.getElementById("bk-s3-prefix")?.value.trim() || "",
          forcePathStyle: Boolean(document.getElementById("bk-s3-pathstyle")?.checked),
        },
        webdav: {
          url: document.getElementById("bk-dav-url")?.value.trim() || "",
          username: document.getElementById("bk-dav-user")?.value.trim() || "",
          password: davPass,
          remotePath: document.getElementById("bk-dav-path")?.value.trim() || "/inkframe-backups",
        },
        scheduleEnabled: Boolean(document.getElementById("bk-sched-enabled")?.checked),
        scheduleIntervalHours: Number(document.getElementById("bk-sched-hours")?.value || 24),
        retentionCount: Number(document.getElementById("bk-retention")?.value ?? 7),
      };
    }

    function toggleProtocolPanels(protocol) {
      const s3Panel = document.getElementById("bk-s3-panel");
      const davPanel = document.getElementById("bk-dav-panel");
      if (s3Panel) s3Panel.style.display = protocol === "s3" ? "" : "none";
      if (davPanel) davPanel.style.display = protocol === "webdav" ? "" : "none";
    }

    async function handleRestoreSuccess(res) {
      const migratedMsg =
        res.migratedSteps > 0
          ? `恢复成功（已自动从 v${res.restoredSchemaVersion} 迁移至 v${res.currentSchemaVersion}）`
          : `恢复成功（Schema v${res.currentSchemaVersion}，共 ${res.uploadCount} 个附件）`;
      toast(migratedMsg);
      if (!res.sessionValid) {
        alert(`${migratedMsg}。由于恢复包中的管理员账号或密码与当前不同，请重新登录。`);
        state.user = null;
        renderLogin();
        return;
      }
      await loadAllAdminData();
      await loadStatus();
    }

    function draw() {
      if (!statusData) return;
      const { schema, settings, runs, maxBackupMb } = statusData;
      const hasRemote = settings.activeProtocol !== "none";

      container.innerHTML = `
        <div class="card">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:14px;">
            <div>
              <h3 style="margin:0 0 6px;">完整备份与数据库版本状态</h3>
              <p style="margin:0;color:var(--a-muted);font-size:13.5px;">
                程序版本：<strong>${esc(schema.appVersion)}</strong> ·
                数据库 Schema 版本：<strong>v${esc(schema.schemaVersion)} / 最新 v${esc(schema.latestSchemaVersion)}</strong>
                ${settings.secretDecryptError ? ' · <span style="color:var(--a-danger);">远程密钥解密失败（可能已更换 SESSION_SECRET，请重新填写并保存）</span>' : ""}
              </p>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button class="btn btn-primary" id="bk-export-btn" type="button"${busy ? " disabled" : ""}>创建并下载备份 (.zip)</button>
              <button class="btn" id="bk-upload-remote-btn" type="button"${busy || !hasRemote ? " disabled" : ""}>立即备份并上传至 ${hasRemote ? esc(settings.activeProtocol.toUpperCase()) : "远程"}</button>
            </div>
          </div>
          <p style="margin:12px 0 0;color:var(--a-muted);font-size:12.5px;">
            备份包包含全部文章、别名、分类、媒体记录、站点设置、账号与 API Token 以及 <code>uploads/</code> 附件文件，不包含当前实例的 S3/WebDAV 密钥。
          </p>
        </div>

        <div class="card">
          <h3 style="margin:0 0 8px;">恢复备份</h3>
          <p style="margin:0 0 14px;color:var(--a-muted);font-size:13px;">
            支持直接上传本地 <code>.zip</code> 备份包，或从下方已配置的远程存储一键恢复。支持跨单版本或多版本自动迁移旧版数据库。
          </p>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
            <input class="input" id="bk-restore-file" type="file" accept=".zip,application/zip" style="max-width:360px;">
            <button class="btn btn-danger" id="bk-restore-upload-btn" type="button"${busy ? " disabled" : ""}>上传并恢复备份</button>
            <span style="font-size:12.5px;color:var(--a-muted);">单文件上限：${esc(maxBackupMb)} MB</span>
          </div>

          <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--a-line);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;">
              <strong>远程备份列表（${hasRemote ? esc(settings.activeProtocol.toUpperCase()) : "未启用"}）</strong>
              <button class="btn btn-sm" id="bk-refresh-remote-btn" type="button"${busy || !hasRemote ? " disabled" : ""}>刷新远程列表</button>
            </div>
            ${
              !hasRemote
                ? `<p style="margin:0;color:var(--a-muted);font-size:13px;">请先在下方配置并启用 S3 或 WebDAV 远程存储。</p>`
                : remoteError
                ? `<p style="margin:0;color:var(--a-danger);font-size:13px;">${esc(remoteError)}</p>`
                : !remoteLoaded
                ? `<p style="margin:0;color:var(--a-muted);font-size:13px;">点击「刷新远程列表」查看远端备份文件。</p>`
                : remoteItems.length === 0
                ? `<p style="margin:0;color:var(--a-muted);font-size:13px;">远端暂无 .zip 备份文件。</p>`
                : `
                  <div class="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>文件名</th>
                          <th>大小</th>
                          <th>修改时间</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${remoteItems
                          .map(
                            (item) => `
                            <tr>
                              <td><code>${esc(item.filename)}</code></td>
                              <td style="font-size:12.5px;">${esc(formatByteSize(item.sizeBytes))}</td>
                              <td style="font-size:12.5px;">${esc(formatDateTime(item.lastModified))}</td>
                              <td>
                                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                                  <a class="btn btn-sm" href="/api/admin/backups/remote/download?key=${encodeURIComponent(item.remoteKey)}">下载</a>
                                  <button class="btn btn-sm btn-danger" data-remote-restore="${esc(item.remoteKey)}" data-remote-name="${esc(item.filename)}" type="button"${busy ? " disabled" : ""}>恢复</button>
                                  <button class="btn btn-sm" data-remote-delete="${esc(item.remoteKey)}" type="button"${busy ? " disabled" : ""}>删除</button>
                                </div>
                              </td>
                            </tr>`
                          )
                          .join("")}
                      </tbody>
                    </table>
                  </div>`
            }
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 12px;">远程存储协议与定时备份设置</h3>
          <form id="bk-settings-form">
            <div class="grid-3">
              <div class="field">
                <label>启用的远程协议</label>
                <select class="select" id="bk-protocol">
                  <option value="none"${settings.activeProtocol === "none" ? " selected" : ""}>不启用</option>
                  <option value="s3"${settings.activeProtocol === "s3" ? " selected" : ""}>S3 兼容存储 (AWS / R2 / MinIO / OSS)</option>
                  <option value="webdav"${settings.activeProtocol === "webdav" ? " selected" : ""}>WebDAV (Nextcloud / Alist / 坚果云)</option>
                </select>
              </div>
              <div class="field">
                <label>定时备份间隔（小时）</label>
                <input class="input" id="bk-sched-hours" type="number" min="1" max="8760" value="${esc(settings.scheduleIntervalHours)}">
              </div>
              <div class="field">
                <label>远程保留份数（0 = 不自动清理）</label>
                <input class="input" id="bk-retention" type="number" min="0" max="365" value="${esc(settings.retentionCount)}">
              </div>
            </div>

            <div id="bk-s3-panel" style="display:${settings.activeProtocol === "s3" ? "" : "none"};margin-top:8px;padding-top:14px;border-top:1px solid var(--a-line);">
              <div class="grid-2">
                <div class="field">
                  <label>Endpoint URL *</label>
                  <input class="input" id="bk-s3-endpoint" value="${esc(settings.s3.endpoint)}" placeholder="https://s3.us-east-1.amazonaws.com">
                </div>
                <div class="field">
                  <label>Region</label>
                  <input class="input" id="bk-s3-region" value="${esc(settings.s3.region)}" placeholder="us-east-1 或 auto">
                </div>
                <div class="field">
                  <label>Bucket *</label>
                  <input class="input" id="bk-s3-bucket" value="${esc(settings.s3.bucket)}" placeholder="my-blog-backups">
                </div>
                <div class="field">
                  <label>对象路径前缀 (Prefix)</label>
                  <input class="input" id="bk-s3-prefix" value="${esc(settings.s3.prefix)}" placeholder="inkframe-backups/">
                </div>
                <div class="field">
                  <label>Access Key ID *</label>
                  <input class="input" id="bk-s3-ak" value="${esc(settings.s3.accessKeyId)}" autocomplete="off">
                </div>
                <div class="field">
                  <label>Secret Access Key ${settings.s3.hasSecretKey ? "（已加密保存，留空则保留原密钥）" : "*"}</label>
                  <input class="input" id="bk-s3-secret" type="password" autocomplete="new-password" placeholder="${settings.s3.hasSecretKey ? "••••••••（留空不变）" : "输入 Secret Access Key"}">
                </div>
              </div>
              <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;margin-bottom:10px;cursor:pointer;">
                <input type="checkbox" id="bk-s3-pathstyle"${settings.s3.forcePathStyle ? " checked" : ""}>
                使用 Path-Style 寻址（MinIO 或部分自建 S3 服务需勾选）
              </label>
            </div>

            <div id="bk-dav-panel" style="display:${settings.activeProtocol === "webdav" ? "" : "none"};margin-top:8px;padding-top:14px;border-top:1px solid var(--a-line);">
              <div class="grid-2">
                <div class="field">
                  <label>WebDAV 服务地址 (URL) *</label>
                  <input class="input" id="bk-dav-url" value="${esc(settings.webdav.url)}" placeholder="https://dav.example.com/dav">
                </div>
                <div class="field">
                  <label>远程存储目录</label>
                  <input class="input" id="bk-dav-path" value="${esc(settings.webdav.remotePath)}" placeholder="/inkframe-backups">
                </div>
                <div class="field">
                  <label>用户名 *</label>
                  <input class="input" id="bk-dav-user" value="${esc(settings.webdav.username)}" autocomplete="off">
                </div>
                <div class="field">
                  <label>密码 / 应用专用密码 ${settings.webdav.hasPassword ? "（已加密保存，留空则保留原密码）" : "*"}</label>
                  <input class="input" id="bk-dav-pass" type="password" autocomplete="new-password" placeholder="${settings.webdav.hasPassword ? "••••••••（留空不变）" : "输入密码"}">
                </div>
              </div>
            </div>

            <div style="margin-top:10px;padding-top:14px;border-top:1px solid var(--a-line);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
              <div>
                <label style="display:inline-flex;align-items:center;gap:8px;font-size:13.5px;cursor:pointer;">
                  <input type="checkbox" id="bk-sched-enabled"${settings.scheduleEnabled ? " checked" : ""}>
                  启用定时自动备份并上传至当前启用的远程存储
                </label>
                ${
                  settings.lastScheduledAt
                    ? `<div style="font-size:12px;color:var(--a-muted);margin-top:4px;">上次定时备份：${esc(formatDateTime(settings.lastScheduledAt))}（${esc(settings.lastScheduledStatus || "未知")}${settings.lastScheduledError ? `：${esc(settings.lastScheduledError)}` : ""}）</div>`
                    : ""
                }
              </div>
              <div style="display:flex;gap:8px;">
                <button class="btn" id="bk-test-btn" type="button"${busy ? " disabled" : ""}>测试连接</button>
                <button class="btn btn-primary" id="bk-save-btn" type="submit"${busy ? " disabled" : ""}>保存配置</button>
              </div>
            </div>
          </form>
        </div>

        <div class="grid-2">
          <div class="card">
            <h3 style="margin:0 0 12px;">最近备份与恢复记录</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>文件名</th>
                    <th>版本</th>
                    <th>状态</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    runs.length
                      ? runs
                          .map(
                            (r) => `
                            <tr>
                              <td>${esc(KIND_LABELS[r.kind] || r.kind)}<div style="font-size:11.5px;color:var(--a-muted);">${esc(r.protocol)}</div></td>
                              <td><code style="font-size:12px;">${esc(r.filename || "—")}</code><div style="font-size:11.5px;color:var(--a-muted);">${esc(formatByteSize(r.size_bytes))}</div></td>
                              <td style="font-size:12.5px;">v${esc(r.schema_version || 0)}</td>
                              <td>
                                <span class="badge ${r.status === "succeeded" ? "badge-pub" : "badge-draft"}">${r.status === "succeeded" ? "成功" : "失败"}</span>
                                ${r.error ? `<div style="font-size:11.5px;color:var(--a-danger);margin-top:2px;">${esc(r.error)}</div>` : ""}
                              </td>
                              <td style="font-size:12px;">${esc(formatDateTime(r.created_at))}</td>
                            </tr>`
                          )
                          .join("")
                      : `<tr><td colspan="5" style="color:var(--a-muted);">暂无记录</td></tr>`
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3 style="margin:0 0 12px;">数据库结构迁移历史</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>版本</th>
                    <th>迁移脚本</th>
                    <th>程序版本</th>
                    <th>耗时</th>
                    <th>执行时间</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    schema.migrations?.length
                      ? schema.migrations
                          .map(
                            (m) => `
                            <tr>
                              <td><strong>v${esc(m.version)}</strong></td>
                              <td><code>${esc(m.name)}</code></td>
                              <td style="font-size:12.5px;">${esc(m.app_version)}</td>
                              <td style="font-size:12.5px;">${esc(m.duration_ms)} ms</td>
                              <td style="font-size:12px;">${esc(formatDateTime(m.applied_at))}</td>
                            </tr>`
                          )
                          .join("")
                      : `<tr><td colspan="5" style="color:var(--a-muted);">暂无迁移记录</td></tr>`
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      document.getElementById("bk-protocol").addEventListener("change", (e) => {
        toggleProtocolPanels(e.target.value);
      });

      document.getElementById("bk-export-btn").addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        draw();
        try {
          const res = await fetch("/api/admin/backups/export", { method: "POST" });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `备份导出失败 (${res.status})`);
          }
          const disp = res.headers.get("Content-Disposition") || "";
          const match = /filename="([^"]+)"/.exec(disp);
          const filename = match ? match[1] : `inkframe-backup-${Date.now()}.zip`;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          toast("备份已创建并开始下载");
          await loadStatus();
        } catch (err) {
          toast(err.message);
        } finally {
          busy = false;
          draw();
        }
      });

      document.getElementById("bk-upload-remote-btn").addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        draw();
        try {
          const res = await api("/api/admin/backups/upload", {
            method: "POST",
            body: { applyRetention: false },
          });
          toast(`已备份并上传至远程：${res.result.filename}`);
          await loadRemoteList();
          await loadStatus();
        } catch (err) {
          toast(err.message);
        } finally {
          busy = false;
          draw();
        }
      });

      document.getElementById("bk-refresh-remote-btn").addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        draw();
        try {
          await loadRemoteList();
        } finally {
          busy = false;
          draw();
        }
      });

      document.getElementById("bk-restore-upload-btn").addEventListener("click", () => {
        const fileInput = document.getElementById("bk-restore-file");
        const file = fileInput?.files?.[0];
        if (!file) {
          toast("请先选择要恢复的 .zip 备份文件");
          return;
        }
        showRestoreConfirmModal(file.name, async () => {
          busy = true;
          draw();
          try {
            const form = new FormData();
            form.append("confirmText", "RESTORE");
            form.append("file", file);
            const res = await api("/api/admin/backups/restore", {
              method: "POST",
              body: form,
            });
            await handleRestoreSuccess(res);
          } catch (err) {
            toast(err.message);
            await loadStatus().catch(() => {});
          } finally {
            busy = false;
            draw();
          }
        });
      });

      container.querySelectorAll("[data-remote-restore]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.dataset.remoteRestore;
          const name = btn.dataset.remoteName || key;
          showRestoreConfirmModal(`远程备份 ${name}`, async () => {
            busy = true;
            draw();
            try {
              const res = await api("/api/admin/backups/remote/restore", {
                method: "POST",
                body: { key, confirmText: "RESTORE" },
              });
              await handleRestoreSuccess(res);
            } catch (err) {
              toast(err.message);
              await loadStatus().catch(() => {});
            } finally {
              busy = false;
              draw();
            }
          });
        });
      });

      container.querySelectorAll("[data-remote-delete]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const key = btn.dataset.remoteDelete;
          if (!confirm(`确认从远程存储删除备份 ${key}？`)) return;
          busy = true;
          draw();
          try {
            await api(`/api/admin/backups/remote?key=${encodeURIComponent(key)}`, {
              method: "DELETE",
            });
            toast("已删除远程备份");
            await loadRemoteList();
          } catch (err) {
            toast(err.message);
          } finally {
            busy = false;
            draw();
          }
        });
      });

      document.getElementById("bk-test-btn").addEventListener("click", async () => {
        if (busy) return;
        const payload = readStorageFormPayload();
        busy = true;
        draw();
        try {
          const res = await api("/api/admin/backups/test", {
            method: "POST",
            body: payload,
          });
          toast(`${res.protocol.toUpperCase()} 连接测试成功`);
        } catch (err) {
          toast(err.message);
        } finally {
          busy = false;
          draw();
        }
      });

      document.getElementById("bk-settings-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (busy) return;
        const payload = readStorageFormPayload();
        busy = true;
        draw();
        try {
          await api("/api/admin/backups/settings", {
            method: "PUT",
            body: payload,
          });
          toast("备份与远程存储配置已保存");
          await loadStatus();
          if (statusData?.settings?.activeProtocol !== "none") {
            await loadRemoteList();
          } else {
            remoteItems = [];
            remoteLoaded = false;
            remoteError = "";
          }
        } catch (err) {
          toast(err.message);
        } finally {
          busy = false;
          draw();
        }
      });
    }

    loadStatus()
      .then(async () => {
        if (statusData?.settings?.activeProtocol !== "none") {
          await loadRemoteList();
          draw();
        }
      })
      .catch((err) => {
        container.innerHTML = `<div class="card"><p style="margin:0;color:var(--a-danger);">加载备份状态失败：${esc(err.message)}</p></div>`;
      });
  }

  /* ========================= Bootstrap ========================= */

  api("/api/auth/me")
    .then(async (res) => {
      if (res.authenticated) {
        state.user = res.user;
        await loadAllAdminData();
        renderApp();
      } else {
        renderLogin();
      }
    })
    .catch(() => renderLogin());
})();
