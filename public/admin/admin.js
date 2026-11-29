(function () {
  "use strict";

  const root = document.getElementById("admin-root");
  const toastEl = document.getElementById("admin-toast");

  const turndown = window.EditorMarkdown && window.TurndownService && window.marked
    ? window.EditorMarkdown.createConverter(window.TurndownService)
    : null;

  /* ======================= Utilities & Helpers ======================= */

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
    toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2600);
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

  function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("zh-CN", { hour12: false });
  }

  function formatByteSize(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  /* ======================= Theme Presets ======================= */

  const THEME_STORAGE_KEY = "fn_admin_theme";
  const ADMIN_THEMES = [
    { id: "warm-paper", name: "暖纸赭石", bg: "#f5f4f0", accent: "#9c5a2b", dark: false },
    { id: "pine-mist", name: "松烟黛绿", bg: "#f3f4f0", accent: "#2d5a4c", dark: false },
    { id: "celadon-slate", name: "青瓷石板", bg: "#f1f3f5", accent: "#2f5d6e", dark: false },
    { id: "mono-paper", name: "极简素白", bg: "#f7f7f7", accent: "#27272a", dark: false },
    { id: "warm-dusk", name: "暖炭夜读", bg: "#171513", accent: "#d4844a", dark: true },
  ];

  function getSavedAdminTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (ADMIN_THEMES.some((t) => t.id === saved)) return saved;
    } catch {
      // Ignore storage access failures.
    }
    return "warm-paper";
  }

  function applyAdminTheme(themeId, announce = false) {
    const theme = ADMIN_THEMES.find((t) => t.id === themeId) || ADMIN_THEMES[0];
    document.documentElement.dataset.theme = theme.id;
    document.documentElement.style.colorScheme = theme.dark ? "dark" : "light";
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch {
      // Ignore storage access failures.
    }
    document.querySelectorAll("[data-admin-theme]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.adminTheme === theme.id));
    });
    if (announce) toast(`已切换界面色调：${theme.name}`);
  }

  function renderThemePickerHtml() {
    const current = getSavedAdminTheme();
    return `
      <div class="theme-picker" role="group" aria-label="后台界面色调预设">
        <span class="theme-picker-label">色调</span>
        <div class="theme-swatches">
          ${ADMIN_THEMES.map((t) => `
            <button
              class="theme-swatch-btn"
              type="button"
              data-admin-theme="${t.id}"
              aria-label="${esc(t.name)}"
              title="${esc(t.name)}"
              aria-pressed="${t.id === current ? "true" : "false"}"
              style="--swatch-bg:${t.bg};--swatch-accent:${t.accent};"
            ></button>
          `).join("")}
        </div>
      </div>
    `;
  }

  function bindThemePickers(container) {
    container.querySelectorAll("[data-admin-theme]").forEach((btn) => {
      btn.addEventListener("click", () => applyAdminTheme(btn.dataset.adminTheme, true));
    });
  }

  /* ======================= Inline SVG Icons ======================= */

  const ICON_PATHS = {
    posts: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/>',
    categories: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/>',
    media: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    homepage: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    templates: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    account: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    backups: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
    updates: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    menu: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
    close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/>',
  };

  function iconSvg(name, cls = "") {
    const body = ICON_PATHS[name] || "";
    return `<svg class="icon${cls ? ` ${cls}` : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  /* ======================= Native <dialog> Modals ======================= */

  function enableLightDismissFallback(dialog) {
    if ("closedBy" in HTMLDialogElement.prototype) return;
    const isOutside = (event) => {
      const r = dialog.getBoundingClientRect();
      return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e)) dialog.close("");
    });
  }

  function openModal({ title, size = "md", closedby = "any", bodyHtml, footerHtml = "", showCloseBtn = true, onMount }) {
    const modalRoot = document.getElementById("modal-root");
    const dialog = document.createElement("dialog");
    dialog.className = `modal-dialog modal-${size}`;
    dialog.setAttribute("closedby", closedby);
    dialog.setAttribute("aria-labelledby", "active-modal-title");
    dialog.innerHTML = `
      <div class="modal-header">
        <h1 class="modal-title" id="active-modal-title">${esc(title)}</h1>
        ${showCloseBtn ? `<button class="btn btn-ghost btn-sm btn-icon" type="button" data-modal-close aria-label="关闭">${iconSvg("close")}</button>` : ""}
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ""}
    `;

    modalRoot.replaceChildren(dialog);
    if (closedby === "any") enableLightDismissFallback(dialog);

    const close = (returnValue = "") => {
      if (dialog.open) dialog.close(returnValue);
    };

    dialog.querySelectorAll("[data-modal-close]").forEach((btn) => {
      btn.addEventListener("click", () => close(""));
    });

    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
      dialog.remove();
    });

    dialog.showModal();
    if (onMount) onMount({ dialog, close });
    return { dialog, close };
  }

  function confirmDialog({
    title,
    message,
    detail = "",
    confirmText = "确认",
    cancelText = "取消",
    danger = false,
  }) {
    return new Promise((resolve) => {
      const modalRoot = document.getElementById("modal-root");
      const dialog = document.createElement("dialog");
      dialog.className = "modal-dialog modal-sm";
      dialog.setAttribute("closedby", "closerequest");
      dialog.setAttribute("aria-labelledby", "confirm-modal-title");
      dialog.innerHTML = `
        <form method="dialog">
          <div class="modal-header">
            <h1 class="modal-title" id="confirm-modal-title"${danger ? ' style="color:var(--a-danger);"' : ""}>${esc(title)}</h1>
            <button class="btn btn-ghost btn-sm btn-icon" type="submit" value="" aria-label="关闭">${iconSvg("close")}</button>
          </div>
          <div class="modal-body">
            <p style="margin:0;font-size:14px;line-height:1.65;">${esc(message)}</p>
            ${detail ? `<p style="margin:10px 0 0;font-size:13px;color:var(--a-muted);line-height:1.6;">${esc(detail)}</p>` : ""}
          </div>
          <div class="modal-footer">
            <button class="btn" type="submit" value="cancel"${danger ? " autofocus" : ""}>${esc(cancelText)}</button>
            <button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="submit" value="confirm"${danger ? "" : " autofocus"}>${esc(confirmText)}</button>
          </div>
        </form>
      `;

      modalRoot.replaceChildren(dialog);
      dialog.addEventListener("close", () => {
        const confirmed = dialog.returnValue === "confirm";
        dialog.returnValue = "";
        dialog.remove();
        resolve(confirmed);
      });
      dialog.showModal();
    });
  }

  function alertDialog({ title, message, lines = [] }) {
    return new Promise((resolve) => {
      const bodyHtml = `
        <p style="margin:0;font-size:14px;line-height:1.65;">${esc(message)}</p>
        ${lines.length ? `<ul style="margin:12px 0 0;padding-left:18px;font-size:13px;color:var(--a-muted);line-height:1.7;">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
      `;
      const { dialog, close } = openModal({
        title,
        size: "sm",
        closedby: "any",
        bodyHtml,
        footerHtml: `<button class="btn btn-primary" type="button" id="alert-ok-btn" autofocus>知道了</button>`,
      });
      dialog.querySelector("#alert-ok-btn").addEventListener("click", () => close("ok"));
      dialog.addEventListener("close", () => resolve());
    });
  }

  function promptDialog({ title, message, defaultValue = "", placeholder = "", confirmText = "确认" }) {
    return new Promise((resolve) => {
      const modalRoot = document.getElementById("modal-root");
      const dialog = document.createElement("dialog");
      dialog.className = "modal-dialog modal-sm";
      dialog.setAttribute("closedby", "closerequest");
      dialog.setAttribute("aria-labelledby", "prompt-modal-title");
      dialog.innerHTML = `
        <form method="dialog" id="prompt-dialog-form">
          <div class="modal-header">
            <h1 class="modal-title" id="prompt-modal-title">${esc(title)}</h1>
            <button class="btn btn-ghost btn-sm btn-icon" type="submit" value="" aria-label="关闭">${iconSvg("close")}</button>
          </div>
          <div class="modal-body">
            ${message ? `<p style="margin:0 0 12px;font-size:13.5px;color:var(--a-muted);">${esc(message)}</p>` : ""}
            <div class="field" style="margin:0;">
              <input class="input" id="prompt-dialog-input" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" autofocus>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" type="submit" value="cancel">取消</button>
            <button class="btn btn-primary" type="submit" value="confirm">${esc(confirmText)}</button>
          </div>
        </form>
      `;
      modalRoot.replaceChildren(dialog);
      const input = dialog.querySelector("#prompt-dialog-input");
      dialog.addEventListener("close", () => {
        const val = dialog.returnValue === "confirm" ? input.value : null;
        dialog.returnValue = "";
        dialog.remove();
        resolve(val);
      });
      dialog.showModal();
      input.select();
    });
  }

  /* ======================= Accessible Sub-tabs ======================= */

  function bindSubtabs(container, groupKey) {
    const tablist = container.querySelector('[role="tablist"]');
    if (!tablist) return;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const panels = Array.from(container.querySelectorAll('[role="tabpanel"]'));

    function activate(tabId, focusTab = false) {
      state.subTabs[groupKey] = tabId;
      tabs.forEach((tab) => {
        const selected = tab.dataset.subtab === tabId;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected && focusTab) tab.focus();
      });
      panels.forEach((panel) => {
        const active = panel.dataset.subpanel === tabId;
        panel.hidden = !active;
      });
    }

    const initial = tabs.some((t) => t.dataset.subtab === state.subTabs[groupKey])
      ? state.subTabs[groupKey]
      : tabs[0]?.dataset.subtab;
    if (initial) activate(initial, false);

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activate(tab.dataset.subtab, false));
      tab.addEventListener("keydown", (e) => {
        let nextIndex = null;
        if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") nextIndex = 0;
        else if (e.key === "End") nextIndex = tabs.length - 1;
        if (nextIndex !== null) {
          e.preventDefault();
          activate(tabs[nextIndex].dataset.subtab, true);
        }
      });
    });
  }

  /* ======================= App State ======================= */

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
    editorInspectorOpen: true,
    editorSession: null,
    subTabs: {
      homepage: "brand",
      backups: "overview",
      account: "tokens",
    },
  };

  async function confirmLeaveEditor() {
    if (!state.editorSession) return true;
    if (state.editorSession.saving) return false;
    if (!state.editorSession.isDirty()) return true;
    const savedRecovery = state.editorSession.flushRecovery();
    return confirmDialog({
      title: "离开当前编辑",
      message: "当前文章有未保存的修改，确定要离开吗？",
      detail: savedRecovery
        ? "已在此浏览器暂存恢复稿，下次打开同一文章时可选择恢复。"
        : "浏览器未能写入本地恢复稿，离开后未保存的修改将会丢失。",
      confirmText: "仍要离开",
      cancelText: "继续编辑",
      danger: true,
    });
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
          <div class="login-brand">
            <div class="login-brand-mark">${iconSvg("posts")}</div>
            <div>
              <h1>博客管理后台</h1>
            </div>
          </div>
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
          <div class="login-footer">
            <a href="/" style="font-size:13px;color:var(--a-muted);">← 返回博客首页</a>
            ${renderThemePickerHtml()}
          </div>
        </form>
      </div>
    `;

    bindThemePickers(root);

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

  const NAV_GROUPS = [
    {
      label: "内容",
      items: [
        { id: "posts", label: "文章管理", icon: "posts" },
        { id: "categories", label: "分类管理", icon: "categories" },
        { id: "media", label: "媒体图片库", icon: "media" },
      ],
    },
    {
      label: "外观",
      items: [
        { id: "homepage", label: "主页信息编辑", icon: "homepage" },
        { id: "templates", label: "主题模板", icon: "templates" },
      ],
    },
    {
      label: "系统",
      items: [
        { id: "account", label: "账号与安全", icon: "account" },
        { id: "backups", label: "备份与恢复", icon: "backups" },
        { id: "updates", label: "系统更新", icon: "updates" },
      ],
    },
  ];

  function getTabBadge(tabId) {
    if (tabId === "posts" && state.posts.length) return String(state.posts.length);
    if (tabId === "media" && state.media.length) return String(state.media.length);
    return "";
  }

  function getActiveTabTitle() {
    if (state.tab === "editor") return state.editingPost?.id ? "编辑文章" : "新建文章";
    for (const group of NAV_GROUPS) {
      const found = group.items.find((t) => t.id === state.tab);
      if (found) return found.label;
    }
    return "博客控制台";
  }

  function renderNavMarkup(isDrawer = false) {
    const groupsHtml = NAV_GROUPS.map((group) => `
      <div class="nav-group">
        <div class="nav-group-label">${esc(group.label)}</div>
        ${group.items.map((t) => {
          const active = state.tab === t.id || (state.tab === "editor" && t.id === "posts");
          const badge = getTabBadge(t.id);
          return `
            <button class="nav-btn${active ? " is-active" : ""}" data-tab="${t.id}" type="button">
              ${iconSvg(t.icon)}
              <span>${esc(t.label)}</span>
              ${badge ? `<span class="nav-badge">${esc(badge)}</span>` : ""}
            </button>
          `;
        }).join("")}
      </div>
    `).join("");

    return `
      <div class="sidebar-nav">${groupsHtml}</div>
      <div class="sidebar-foot">
        ${renderThemePickerHtml()}
        <div class="sidebar-foot-actions">
          <a class="btn btn-sm" href="/" target="_blank" rel="noopener noreferrer">${iconSvg("external")} 前台博客</a>
          <button class="btn btn-sm btn-danger" ${isDrawer ? 'data-logout-trigger' : 'id="logout-btn"'} type="button" title="退出登录">${iconSvg("logout")} 退出</button>
        </div>
      </div>
    `;
  }

  function setupMobileDrawer(drawer, openBtn, closeBtn) {
    const scroller = drawer.querySelector(".mobile-drawer-scroller");
    const sheet = drawer.querySelector(".mobile-drawer-sheet");
    if (!scroller || !sheet) return null;

    if (!CSS.supports("animation-timeline: scroll()")) {
      scroller.addEventListener("scroll", () => {
        const w = sheet.offsetWidth || 1;
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w));
        drawer.style.setProperty("--drawer-backdrop", String(ratio));
      }, { passive: true });
    }

    const visibleThreshold = 1 / Math.max(window.innerWidth, 1);
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      if (entry.intersectionRatio < visibleThreshold && drawer.open) {
        drawer.close();
        openBtn.setAttribute("aria-expanded", "false");
      } else if (entry.intersectionRatio === 1) {
        openBtn.setAttribute("aria-expanded", "true");
      }
    }, { root: drawer, threshold: [visibleThreshold, 1] });
    observer.observe(sheet);

    async function openDrawer() {
      drawer.showModal();
      if (!CSS.supports("scroll-initial-target", "nearest")) {
        scroller.scrollTo({ left: scroller.offsetWidth, behavior: "instant" });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      scroller.scrollTo({ left: 0, behavior: "auto" });
    }

    function closeDrawer() {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: "auto" });
    }

    openBtn.addEventListener("click", openDrawer);
    closeBtn.addEventListener("click", closeDrawer);
    drawer.addEventListener("click", (e) => {
      if (!sheet.contains(e.target)) closeDrawer();
    });
    drawer.addEventListener("cancel", (e) => {
      if (e.cancelable) {
        e.preventDefault();
        closeDrawer();
      }
    });

    return { closeDrawer };
  }

  function renderApp() {
    const isWide = state.tab === "editor";
    root.innerHTML = `
      <header class="mobile-topbar">
        <div class="mobile-topbar-left">
          <button class="btn btn-icon btn-sm" id="drawer-open-btn" type="button" aria-label="打开菜单" aria-expanded="false" aria-controls="mobile-drawer">${iconSvg("menu")}</button>
          <span class="mobile-topbar-title">${esc(getActiveTabTitle())}</span>
        </div>
        <a class="btn btn-sm" href="/" target="_blank" rel="noopener noreferrer">${iconSvg("external")} 前台</a>
      </header>
      <div class="app-shell">
        <aside class="sidebar">
          <div class="sidebar-brand">
            <strong><span class="sidebar-brand-dot"></span>博客控制台</strong>
            <span>管理员：${esc(state.user?.username || "admin")}</span>
          </div>
          ${renderNavMarkup(false)}
        </aside>
        <main class="main-area${isWide ? " is-wide" : ""}" id="admin-main"></main>
      </div>
      <dialog class="mobile-drawer" id="mobile-drawer" aria-label="后台导航">
        <div class="mobile-drawer-scroller">
          <nav class="mobile-drawer-sheet">
            <div class="mobile-drawer-head">
              <div>
                <strong style="font-size:15px;">博客控制台</strong>
                <div style="font-size:12px;color:var(--a-muted);">${esc(state.user?.username || "admin")}</div>
              </div>
              <button class="btn btn-ghost btn-sm btn-icon" id="drawer-close-btn" type="button" aria-label="关闭菜单" autofocus>${iconSvg("close")}</button>
            </div>
            ${renderNavMarkup(true)}
          </nav>
        </div>
      </dialog>
      <div id="modal-root"></div>
    `;

    bindThemePickers(root);

    const drawerEl = document.getElementById("mobile-drawer");
    const drawerCtrl = setupMobileDrawer(
      drawerEl,
      document.getElementById("drawer-open-btn"),
      document.getElementById("drawer-close-btn")
    );

    root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (drawerEl.open) drawerCtrl?.closeDrawer();
        if (!(await confirmLeaveEditor())) return;
        state.editorSession?.stopRecoveryTimer();
        state.editorSession = null;
        state.tab = btn.dataset.tab;
        if (state.tab !== "editor") state.editingPost = null;
        renderApp();
      });
    });

    async function handleLogout() {
      if (drawerEl.open) drawerCtrl?.closeDrawer();
      if (!(await confirmLeaveEditor())) return;
      await api("/api/auth/logout", { method: "POST" });
      state.user = null;
      state.editorSession?.stopRecoveryTimer();
      state.editorSession = null;
      state.editingPost = null;
      state.tab = "posts";
      renderLogin();
      toast("已退出登录");
    }

    document.getElementById("logout-btn")?.addEventListener("click", handleLogout);
    root.querySelectorAll("[data-logout-trigger]").forEach((btn) => {
      btn.addEventListener("click", handleLogout);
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

  function renderPostsTab(main) {
    const inTrash = state.trashView;
    const posts = inTrash ? state.trashedPosts : state.posts;
    const filters = state.postFilters;
    const pubCount = state.posts.filter((p) => p.status === "published").length;
    const draftCount = state.posts.filter((p) => p.status === "draft").length;

    main.innerHTML = `
      <div class="page-header">
        <div class="page-header-title">
          <h1>${inTrash ? "文章回收站" : "文章管理"}</h1>
          <p class="page-subtitle">${inTrash ? `回收站内共 ${posts.length} 篇文章` : `共 ${posts.length} 篇文章 · ${pubCount} 已发布 · ${draftCount} 草稿`}</p>
        </div>
        <div class="post-list-actions">
          <button class="btn" id="post-trash-toggle" type="button">${inTrash ? "← 返回文章列表" : "回收站"}</button>
          ${inTrash ? "" : '<button class="btn btn-primary" id="new-post-btn" type="button">+ 新建文章</button>'}
        </div>
      </div>

      <div class="card">
        <div class="posts-toolbar">
          <div class="segmented-pills" role="group" aria-label="按发布状态筛选">
            <button class="seg-pill${filters.status === "" ? " is-active" : ""}" data-status-pill="" type="button">全部 (${posts.length})</button>
            <button class="seg-pill${filters.status === "published" ? " is-active" : ""}" data-status-pill="published" type="button">已发布 (${posts.filter((p) => p.status === "published").length})</button>
            <button class="seg-pill${filters.status === "draft" ? " is-active" : ""}" data-status-pill="draft" type="button">草稿 (${posts.filter((p) => p.status === "draft").length})</button>
          </div>
          <div class="posts-toolbar-controls">
            <input class="input" id="posts-query" type="search" value="${esc(filters.query)}" placeholder="搜索标题、地址或标签…" aria-label="搜索文章">
            <select class="select" id="posts-category" aria-label="筛选分类">
              <option value="">全部分类</option>
              <option value="uncategorized"${filters.category === "uncategorized" ? " selected" : ""}>未分类</option>
              ${state.categories.map((category) => `<option value="${category.id}"${filters.category === String(category.id) ? " selected" : ""}>${esc(category.name)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="table-wrap">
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
      const empty = posts.length ? "没有符合筛选条件的文章。" : inTrash ? "回收站为空。" : "暂无文章，点击右上角「新建文章」开始写作。";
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
          <td style="font-size:13px;color:var(--a-muted);">${esc(inTrash ? formatDateTime(post.trashedAt) : post.date)}</td>
          <td><div class="row-actions">${inTrash
            ? `<button class="btn btn-sm" data-post-action="restore" data-id="${post.id}" type="button">恢复</button>`
            : `<button class="btn btn-sm" data-post-action="edit" data-id="${post.id}" type="button">编辑</button>
               <button class="btn btn-sm" data-post-action="status" data-id="${post.id}" type="button">${post.status === "published" ? "转草稿" : "发布"}</button>
               <button class="btn btn-sm btn-danger" data-post-action="trash" data-id="${post.id}" type="button">移入回收站</button>`
          }</div></td>
        </tr>`).join("") : `<tr><td colspan="5" class="empty-state">${empty}</td></tr>`;
    }

    main.querySelectorAll("[data-status-pill]").forEach((pill) => {
      pill.addEventListener("click", () => {
        filters.status = pill.dataset.statusPill;
        main.querySelectorAll("[data-status-pill]").forEach((p) => {
          p.classList.toggle("is-active", p === pill);
        });
        renderRows();
      });
    });

    main.querySelector("#posts-query").addEventListener("input", (event) => {
      filters.query = event.target.value;
      renderRows();
    });

    main.querySelector("#posts-category").addEventListener("change", (event) => {
      filters.category = event.target.value;
      renderRows();
    });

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

      if (action === "status") {
        const ok = await confirmDialog({
          title: publish ? "公开发布文章" : "撤回为草稿",
          message: publish ? `确定公开发布《${post.title}》吗？` : `确定将《${post.title}》撤回为草稿吗？`,
          detail: publish ? "发布后文章将立即展示在前台博客列表中。" : "撤回后前台访问该文章链接将不再公开可见。",
          confirmText: publish ? "确认发布" : "转为草稿",
          danger: !publish,
        });
        if (!ok) return;
      } else if (action === "trash") {
        const ok = await confirmDialog({
          title: "移入回收站",
          message: `确定将《${post.title}》移入回收站吗？`,
          detail: "已发布文章移入回收站后会暂时下线，可随时从回收站恢复。",
          confirmText: "移入回收站",
          danger: true,
        });
        if (!ok) return;
      } else if (action === "restore" && !publish) {
        const ok = await confirmDialog({
          title: "恢复已发布文章",
          message: `确定恢复《${post.title}》吗？`,
          detail: "该文章移入前为已发布状态，恢复后将重新公开。",
          confirmText: "确认恢复",
        });
        if (!ok) return;
      }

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
        <div class="page-header-title">
          <h1>${isNew ? "新建文章" : "编辑文章"}</h1>
          <p class="page-subtitle">
            <span class="badge ${isPublished ? "badge-pub" : "badge-draft"}">${isPublished ? "已发布" : "草稿"}</span>
            ${p.slug ? ` · /${esc(p.slug)}` : ""}
          </p>
        </div>
        <div class="post-list-actions" id="editor-header-actions">
          <button class="btn" id="back-posts-btn" type="button">← 返回列表</button>
          <button class="btn" id="toggle-inspector-btn" type="button" aria-pressed="${state.editorInspectorOpen ? "true" : "false"}">${iconSvg("panel")} ${state.editorInspectorOpen ? "收起设置" : "文章设置"}</button>
          ${p.previewUrl ? `<a class="btn" id="preview-post-btn" href="${esc(p.previewUrl)}" target="_blank" rel="noopener noreferrer">预览 ↗</a>` : ""}
          <button class="btn${isPublished ? " btn-primary" : ""}" id="save-post-btn" type="button">${isPublished ? "保存修改" : "保存草稿"}</button>
          ${isPublished ? "" : '<button class="btn btn-primary" id="publish-post-btn" type="button">发布文章</button>'}
        </div>
      </div>

      <div class="editor-workspace${state.editorInspectorOpen ? "" : " is-inspector-collapsed"}" id="editor-workspace">
        <div class="editor-main">
          <div class="card editor-title-card">
            <input class="editor-title-input" id="post-title" value="${esc(p.title)}" placeholder="输入文章标题（例如：在京都，把时间交给小巷。）" aria-label="文章标题">
            <input class="editor-deck-input" id="post-deck" value="${esc(p.deck)}" placeholder="副标题 / 一句话导语（可选）" aria-label="副标题或导语">
          </div>

          <div class="card editor-canvas-card">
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
        </div>

        <aside class="editor-inspector" aria-label="文章设置">
          <details class="inspector-group" open>
            <summary>发布与分类</summary>
            <div class="inspector-group-body">
              <div class="field">
                <label for="post-slug">URL Slug（留空自动生成）</label>
                <input class="input" id="post-slug" value="${esc(p.slug)}" placeholder="kyoto-notes"${p.firstPublishedAt ? " readonly" : ""}>
                ${p.firstPublishedAt ? '<button class="btn btn-sm" id="rename-post-btn" type="button" style="align-self:flex-start;">修改已发布地址</button>' : ""}
              </div>
              <div class="field">
                <label for="post-cat">文章分类</label>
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
                <label for="post-date">发布日期</label>
                <input class="input" id="post-date" type="date" value="${esc(initialDate)}">
              </div>
              <label class="checkbox-row" for="post-featured">
                <input type="checkbox" id="post-featured"${p.isFeatured ? " checked" : ""}>
                <span>设为首页精选置顶文章</span>
              </label>
            </div>
          </details>

          <details class="inspector-group" open>
            <summary>摘要与标签</summary>
            <div class="inspector-group-body">
              <div class="field">
                <label for="post-tags">标签（逗号分隔）</label>
                <input class="input" id="post-tags" value="${esc((p.tags || []).join(", "))}" placeholder="#旅行, #随笔">
              </div>
              <div class="field">
                <label for="post-excerpt">摘要（展示在首页卡片）</label>
                <textarea class="textarea" id="post-excerpt" rows="3" placeholder="简述文章主要内容...">${esc(p.excerpt)}</textarea>
              </div>
            </div>
          </details>

          <details class="inspector-group"${p.image || p.imageAlt || p.heroCaption ? " open" : ""}>
            <summary>封面图片</summary>
            <div class="inspector-group-body">
              <div class="field">
                <label for="post-cover">封面图 URL</label>
                <div style="display:flex;gap:8px;">
                  <input class="input" id="post-cover" value="${esc(p.image)}" placeholder="/uploads/... 或 https://...">
                  <button class="btn btn-sm" id="pick-cover-btn" type="button">选图</button>
                </div>
                <div class="cover-thumb-preview" id="cover-thumb-wrap"${p.image ? "" : " hidden"}>
                  <img id="cover-thumb-img" src="${esc(p.image)}" alt="">
                </div>
              </div>
              <div class="field">
                <label for="post-cover-alt">封面图 Alt 描述</label>
                <input class="input" id="post-cover-alt" value="${esc(p.imageAlt)}">
              </div>
              <div class="field">
                <label for="post-hero-caption">封面图注</label>
                <input class="input" id="post-hero-caption" value="${esc(p.heroCaption)}">
              </div>
            </div>
          </details>

          <details class="inspector-group"${p.place || p.coords || notes.length ? " open" : ""}>
            <summary>地点与杂志手记便签</summary>
            <div class="inspector-group-body">
              <div class="field">
                <label for="post-place">地点（如：日本 · 京都）</label>
                <input class="input" id="post-place" value="${esc(p.place)}">
              </div>
              <div class="field">
                <label for="post-coords">经纬度坐标</label>
                <input class="input" id="post-coords" value="${esc(p.coords)}" placeholder="35°00′N 135°46′E">
              </div>
              <div class="field">
                <label>侧边栏便签</label>
                <div id="notes-rows">
                  ${notes
                    .map(
                      (n, idx) => `
                    <div class="kv-row" data-note-row="${idx}">
                      <input class="input note-label" value="${esc(n.label)}" placeholder="项目（如：交通）">
                      <input class="input note-val" value="${esc(n.value)}" placeholder="说明">
                      <button class="btn btn-danger btn-sm remove-note-btn" type="button">删</button>
                    </div>`
                    )
                    .join("")}
                </div>
                <button class="btn btn-sm" id="add-note-btn" type="button" style="align-self:flex-start;margin-top:4px;">+ 添加便签</button>
              </div>
            </div>
          </details>
        </aside>
      </div>
    `;

    const workspace = document.getElementById("editor-workspace");
    const toggleInspectorBtn = document.getElementById("toggle-inspector-btn");
    toggleInspectorBtn.addEventListener("click", () => {
      state.editorInspectorOpen = !state.editorInspectorOpen;
      workspace.classList.toggle("is-inspector-collapsed", !state.editorInspectorOpen);
      toggleInspectorBtn.setAttribute("aria-pressed", String(state.editorInspectorOpen));
      toggleInspectorBtn.innerHTML = `${iconSvg("panel")} ${state.editorInspectorOpen ? "收起设置" : "文章设置"}`;
    });

    const coverInput = document.getElementById("post-cover");
    const coverThumbWrap = document.getElementById("cover-thumb-wrap");
    const coverThumbImg = document.getElementById("cover-thumb-img");
    function updateCoverPreview() {
      const val = coverInput.value.trim();
      coverThumbWrap.hidden = !val;
      if (val) coverThumbImg.src = val;
      else coverThumbImg.removeAttribute("src");
    }
    coverInput.addEventListener("input", updateCoverPreview);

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
    richNote.className = "notice-banner is-warn";
    richNote.style.margin = "14px 20px 0";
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
        <input class="input note-label" placeholder="项目（如：交通）">
        <input class="input note-val" placeholder="说明">
        <button class="btn btn-danger btn-sm remove-note-btn" type="button">删</button>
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
        updateCoverPreview();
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

    (async function checkRecovery() {
      try {
        const recovered = JSON.parse(localStorage.getItem(recoveryKey) || "null");
        if (!recovered?.form) return;
        const isStale = Boolean(p.id && recovered.expectedUpdatedAt !== p.updatedAt);
        const shouldRestore = await confirmDialog({
          title: isStale ? "发现旧版本本地恢复稿" : "发现未提交的本地编辑",
          message: isStale
            ? "本地恢复稿基于较旧的服务端版本。是否先加载恢复稿以复制内容？"
            : "检测到此文章在当前浏览器有未保存的编辑内容，是否恢复？",
          detail: isStale
            ? "加载后可复制恢复稿正文，再重新打开最新版本手动合并。"
            : "点击「放弃恢复稿」将清除本地暂存，保留服务端当前内容。",
          confirmText: isStale ? "查看恢复稿" : "恢复内容",
          cancelText: "放弃恢复稿",
        });
        if (!main.isConnected) return;
        if (shouldRestore) {
          const { form } = recovered;
          expectedUpdatedAt = recovered.expectedUpdatedAt;
          recoveredFromStaleVersion = isStale;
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
          updateCoverPreview();
          writeMarkdown(form.contentMd || "");
          syncPreview();
          if (isStale) {
            const copy = document.createElement("button");
            copy.className = "btn";
            copy.type = "button";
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
            document.getElementById("editor-header-actions")?.appendChild(copy);
          }
        } else {
          clearRecovery();
        }
      } catch {
        // Damaged recovery entry does not block editing.
      }
    })();

    main.addEventListener("input", rememberEdits);
    main.addEventListener("change", rememberEdits);

    function returnToPosts() {
      editor.stopRecoveryTimer();
      state.editorSession = null;
      state.tab = "posts";
      state.editingPost = null;
      renderApp();
    }

    document.getElementById("back-posts-btn").addEventListener("click", async () => {
      if (await confirmLeaveEditor()) returnToPosts();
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
        // The successful update is already reflected in local list.
      }
      editor.stopRecoveryTimer();
      state.editingPost = { ...post, previewUrl: links.previewUrl };
      state.editorMode = "markdown";
      renderApp();
    }

    document.getElementById("rename-post-btn")?.addEventListener("click", async () => {
      if (editor.isDirty()) return toast("请先保存修改，再更新文章地址");
      const requested = await promptDialog({
        title: "修改已发布文章地址",
        message: "请输入新的 Slug 地址。旧地址将自动保留重定向跳转到新地址。",
        defaultValue: p.slug,
        placeholder: "new-post-slug",
        confirmText: "更新地址",
      });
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

    document.getElementById("publish-post-btn")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "公开发布文章",
        message: "确定要公开发布这篇文章吗？",
        detail: "发布后将展示在前台博客首页及对应分类下。",
        confirmText: "确认发布",
      });
      if (!ok) return;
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
        <div class="page-header-title">
          <h1>主页与站点信息编辑</h1>
          <p class="page-subtitle">各分段修改均会保留，点击右上角即可一次性保存全部设置。</p>
        </div>
        <button class="btn btn-primary" id="save-home-btn" type="button">保存全部设置</button>
      </div>

      <div class="subtabs-bar" role="tablist" aria-label="主页设置分类">
        <button class="subtab-btn" role="tab" id="tab-hp-brand" data-subtab="brand" type="button" aria-selected="true">品牌与主视觉</button>
        <button class="subtab-btn" role="tab" id="tab-hp-author" data-subtab="author" type="button" aria-selected="false">作者档案</button>
        <button class="subtab-btn" role="tab" id="tab-hp-footer" data-subtab="footer" type="button" aria-selected="false">区块与页脚</button>
      </div>

      <div role="tabpanel" aria-labelledby="tab-hp-brand" data-subpanel="brand">
        <div class="tabpanel-inner">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">站点品牌与 SEO</h2>
                <p class="card-desc">用于导航栏品牌展示、浏览器标签页标题与搜索引擎描述。</p>
              </div>
            </div>
            <div class="grid-3">
              <div class="field"><label for="s-brandName">品牌主名称</label><input class="input" id="s-brandName" value="${esc(site.brandName)}"></div>
              <div class="field"><label for="s-brandDot">品牌点缀符</label><input class="input" id="s-brandDot" value="${esc(site.brandDot)}"></div>
              <div class="field"><label for="s-brandSub">品牌副名称</label><input class="input" id="s-brandSub" value="${esc(site.brandSub)}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="s-title">网页 Title</label><input class="input" id="s-title" value="${esc(site.title)}"></div>
              <div class="field"><label for="s-favicon">Favicon 路径</label><input class="input" id="s-favicon" value="${esc(site.favicon)}"></div>
            </div>
            <div class="field"><label for="s-desc">站点描述（Meta Description）</label><textarea class="textarea" id="s-desc" rows="2">${esc(site.description)}</textarea></div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Hero 顶部主视觉</h2>
                <p class="card-desc">控制前台首页顶部的标语、期刊期号与副文案。</p>
              </div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="h-kicker">英文 Kicker</label><input class="input" id="h-kicker" value="${esc(hero.kicker)}"></div>
              <div class="field"><label for="h-footEn">英文脚注</label><input class="input" id="h-footEn" value="${esc(hero.footEn)}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="h-line1">主标语第一行</label><input class="input" id="h-line1" value="${esc(hero.titleLine1)}"></div>
              <div class="field"><label for="h-line2">主标语第二行（强调色）</label><input class="input" id="h-line2" value="${esc(hero.titleLine2)}"></div>
            </div>
            <div class="grid-3">
              <div class="field"><label for="h-aside">右侧副文案</label><textarea class="textarea" id="h-aside" rows="2">${esc(hero.asideText)}</textarea></div>
              <div class="field"><label for="h-issueNo">期号标签</label><input class="input" id="h-issueNo" value="${esc(hero.issueNo)}"></div>
              <div class="field"><label for="h-issueDate">期号日期</label><input class="input" id="h-issueDate" value="${esc(hero.issueDate)}"></div>
            </div>
          </div>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="tab-hp-author" data-subpanel="author" hidden>
        <div class="tabpanel-inner">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">关于作者档案</h2>
                <p class="card-desc">展示在首页作者栏，可配置文字印章或上传头像、个人简介与社交链接。</p>
              </div>
            </div>
            <div class="grid-3">
              <div class="field"><label for="a-name">作者名</label><input class="input" id="a-name" value="${esc(about.name)}"></div>
              <div class="field"><label for="a-role">头衔 / 角色</label><input class="input" id="a-role" value="${esc(about.role)}"></div>
              <div class="field"><label for="a-stamp">印章单字（无头像时显示）</label><input class="input" id="a-stamp" value="${esc(about.stamp)}"></div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="a-avatar">作者头像 URL（可选）</label>
                <div style="display:flex;gap:8px;">
                  <input class="input" id="a-avatar" value="${esc(about.avatarUrl || "")}" placeholder="留空则展示文字印章">
                  <button class="btn" id="pick-avatar-btn" type="button">选图/上传</button>
                </div>
              </div>
              <div class="field"><label for="a-meta">落款时间信息</label><input class="input" id="a-meta" value="${esc(about.meta)}"></div>
            </div>
            <div class="field"><label for="a-lead">导语</label><input class="input" id="a-lead" value="${esc(about.lead)}"></div>
            <div class="field"><label for="a-paras">个人简介（每段以空行分隔）</label><textarea class="textarea" id="a-paras" rows="4">${esc((about.paragraphs || []).join("\n\n"))}</textarea></div>
            <div class="grid-2">
              <div class="field"><label for="a-sig">签名</label><input class="input" id="a-sig" value="${esc(about.signature)}"></div>
              <div class="field"><label for="a-quote">个人名言</label><textarea class="textarea" id="a-quote" rows="2">${esc(about.quote)}</textarea></div>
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
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="tab-hp-footer" data-subpanel="footer" hidden>
        <div class="tabpanel-inner">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">文章列表区块</h2>
                <p class="card-desc">首页文章陈列区的标题、说明和精选标签。</p>
              </div>
            </div>
            <div class="grid-3">
              <div class="field"><label for="sec-kicker">Kicker</label><input class="input" id="sec-kicker" value="${esc(sec.kicker)}"></div>
              <div class="field"><label for="sec-title">区块标题</label><input class="input" id="sec-title" value="${esc(sec.title)}"></div>
              <div class="field"><label for="sec-featTag">精选标签文案</label><input class="input" id="sec-featTag" value="${esc(sec.featuredTag)}"></div>
            </div>
            <div class="field"><label for="sec-desc">区块说明文字</label><textarea class="textarea" id="sec-desc" rows="2">${esc(sec.description)}</textarea></div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">编者按与页脚版权</h2>
                <p class="card-desc">页面末尾编者寄语、影像声明与版权标注。</p>
              </div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="c-quote">编者按引语</label><textarea class="textarea" id="c-quote" rows="2">${esc(closing.quote)}</textarea></div>
              <div class="field"><label for="c-cite">编者按署名</label><input class="input" id="c-cite" value="${esc(closing.cite)}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="f-desc">页脚简介</label><textarea class="textarea" id="f-desc" rows="2">${esc(footer.description)}</textarea></div>
              <div class="field"><label for="f-issue">页脚期号</label><input class="input" id="f-issue" value="${esc(footer.issue)}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="f-creditsBody">版权与影像说明</label><textarea class="textarea" id="f-creditsBody" rows="2">${esc(footer.creditsBody)}</textarea></div>
              <div class="field"><label for="f-creditsLinks">影像来源备注</label><textarea class="textarea" id="f-creditsLinks" rows="2">${esc(footer.creditsLinks)}</textarea></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="f-copy">底部版权行</label><input class="input" id="f-copy" value="${esc(footer.copyright)}"></div>
              <div class="field"><label for="f-tagline">底部英文标语</label><input class="input" id="f-tagline" value="${esc(footer.tagline)}"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindSubtabs(main, "homepage");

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
        <div class="page-header-title">
          <h1>主题模板切换</h1>
          <p class="page-subtitle">选择前台博客的阅读版式，可实时预览效果后再启用。</p>
        </div>
      </div>
      <div class="tpl-grid">
        ${templates
          .map((t) => {
            const active = t.id === activeTemplate;
            return `
            <div class="tpl-card${active ? " is-active" : ""}">
              <div class="tpl-swatch" style="background:${esc(t.bg)};color:${esc(t.accent)};">
                <span style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;">${esc(t.englishName)}</span>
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
        const url = `/?preview_template=${encodeURIComponent(tplId)}`;
        openModal({
          title: `模板实时预览：${tpl?.name || tplId}`,
          size: "lg",
          closedby: "any",
          bodyHtml: `<iframe class="preview-iframe" src="${esc(url)}"></iframe>`,
          footerHtml: `
            <a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${iconSvg("external")} 新窗口打开</a>
            <button class="btn btn-primary" type="button" data-modal-close>关闭</button>
          `,
        });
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
        <div class="page-header-title">
          <h1>分类管理</h1>
          <p class="page-subtitle">共 ${state.categories.length} 个文章分类，数字越小排序越靠前。</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">新增分类</h2>
          </div>
        </div>
        <form id="add-cat-form" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;">
          <div class="field" style="margin:0;flex:1;min-width:180px;">
            <label for="new-cat-name">分类名称</label>
            <input class="input" id="new-cat-name" required placeholder="例如：技术随笔">
          </div>
          <div class="field" style="margin:0;width:180px;">
            <label for="new-cat-slug">Slug（可选）</label>
            <input class="input" id="new-cat-slug" placeholder="tech-notes">
          </div>
          <div class="field" style="margin:0;width:100px;">
            <label for="new-cat-sort">排序</label>
            <input class="input" id="new-cat-sort" type="number" value="0">
          </div>
          <button class="btn btn-primary" type="submit">添加分类</button>
        </form>
      </div>

      <div class="card table-wrap">
        <table>
          <thead>
            <tr><th>名称</th><th>Slug</th><th>排序</th><th>文章数</th><th style="width:160px;">操作</th></tr>
          </thead>
          <tbody>
            ${
              state.categories.length
                ? state.categories
                    .map(
                      (c) => `
                  <tr>
                    <td><input class="input cat-name-in" data-id="${c.id}" value="${esc(c.name)}" aria-label="分类名称"></td>
                    <td><input class="input cat-slug-in" data-id="${c.id}" value="${esc(c.slug)}" aria-label="分类 Slug"></td>
                    <td><input class="input cat-sort-in" data-id="${c.id}" type="number" value="${c.sort_order}" style="width:82px;" aria-label="分类排序"></td>
                    <td><span class="badge badge-draft">${c.post_count} 篇</span></td>
                    <td>
                      <div class="row-actions">
                        <button class="btn btn-sm" data-save-cat="${c.id}" type="button">保存</button>
                        <button class="btn btn-sm btn-danger" data-del-cat="${c.id}" data-cat-name="${esc(c.name)}" type="button">删除</button>
                      </div>
                    </td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="empty-state">暂无分类，请在上方添加。</td></tr>`
            }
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
        const name = btn.dataset.catName;
        const ok = await confirmDialog({
          title: "删除分类",
          message: `确认删除分类「${name}」吗？`,
          detail: "删除后，该分类下的文章不会丢失，将自动变为「未分类」。",
          confirmText: "确认删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/categories/${id}?force=true`, { method: "DELETE" });
          await loadAllAdminData();
          renderApp();
          toast("分类已删除");
        } catch (err) {
          toast(err.message);
        }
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
    if (ctx.postId) return `/uploads/${ctx.postSlug || `post-${ctx.postId}`}/`;
    if (ctx.forDraft) return `/uploads/${ctx.postSlug || "_drafts"}/`;
    if (ctx.postSlug) return `/uploads/${ctx.postSlug}/`;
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

  function openMediaLightbox(mediaItem) {
    openModal({
      title: mediaItem.original_name || "图片预览",
      size: "lg",
      closedby: "any",
      bodyHtml: `
        <figure class="lightbox-figure">
          <div class="lightbox-img-wrap">
            <img src="${esc(mediaItem.url)}" alt="${esc(mediaItem.original_name)}">
          </div>
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;font-size:13px;color:var(--a-muted);">
            <span>目录：<code>/uploads/${esc(mediaItem.folder || "common")}/</code> · 大小：${esc(formatByteSize(mediaItem.size_bytes))}</span>
            <code>${esc(mediaItem.url)}</code>
          </div>
        </figure>
      `,
      footerHtml: `
        <button class="btn" type="button" id="lightbox-copy-btn">复制图片路径</button>
        <button class="btn btn-primary" type="button" data-modal-close autofocus>关闭</button>
      `,
      onMount({ dialog }) {
        dialog.querySelector("#lightbox-copy-btn").addEventListener("click", async () => {
          await navigator.clipboard?.writeText(mediaItem.url);
          toast("已复制图片路径：" + mediaItem.url);
        });
      },
    });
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
    if (state.mediaFolderFilter !== "__all__" && !folderMap.has(state.mediaFolderFilter)) {
      state.mediaFolderFilter = "__all__";
    }

    const filteredMedia =
      state.mediaFolderFilter === "__all__"
        ? state.media
        : state.media.filter((m) => (m.folder || "common") === state.mediaFolderFilter);

    main.innerHTML = `
      <div class="page-header">
        <div class="page-header-title">
          <h1>媒体图片库</h1>
          <p class="page-subtitle">共 ${state.media.length} 张图片 · 点击缩略图可查看大图。</p>
        </div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <select class="select" id="media-upload-target" style="width:auto;min-width:210px;" title="选择上传保存的目标目录" aria-label="选择上传目录">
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
            ${esc(describeMediaFolder(f.folder, f.post_title))} (${f.count})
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
                <button class="media-thumb-btn" type="button" data-preview-media="${m.id}" aria-label="查看大图：${esc(m.original_name)}">
                  <img src="${esc(m.url)}" alt="${esc(m.original_name)}" loading="lazy">
                </button>
                <div class="media-meta">
                  <div class="media-folder-tag" title="${esc(describeMediaFolder(m.folder || "common", m.post_title))}">${esc(m.folder || "common")}${m.post_title ? ` · ${esc(m.post_title)}` : ""}</div>
                  <div class="media-name" title="${esc(m.original_name)}">${esc(m.original_name)}</div>
                  <div style="color:var(--a-muted);margin-bottom:8px;">${formatByteSize(m.size_bytes)}</div>
                  <div class="media-btns">
                    <button class="btn btn-sm" data-copy-url="${esc(m.url)}" type="button">复制链接</button>
                    <button class="btn btn-sm btn-danger" data-del-media="${m.id}" type="button">删除</button>
                  </div>
                </div>
              </div>`
                )
                .join("")
            : `<div class="card empty-state" style="grid-column:1/-1;">${state.media.length ? "当前目录下暂无图片。" : "尚未上传任何图片，点击右上角「上传图片」添加。"}</div>`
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

    main.querySelectorAll("[data-preview-media]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = state.media.find((m) => m.id === Number(btn.dataset.previewMedia));
        if (item) openMediaLightbox(item);
      });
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
        const item = state.media.find((m) => m.id === id);
        const ok = await confirmDialog({
          title: "删除图片文件",
          message: `确定要删除图片「${item?.original_name || id}」吗？`,
          detail: "如果图片正被文章或站点设置引用，系统会阻止删除并提示引用位置。",
          confirmText: "确认删除",
          danger: true,
        });
        if (!ok) return;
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
            await alertDialog({
              title: "图片正在被引用，无法删除",
              message: error.message,
              lines: usedBy,
            });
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

    const { dialog, close } = openModal({
      title: "选择或上传图片",
      size: "lg",
      closedby: "any",
      bodyHtml: `<div id="picker-body-inner"></div>`,
    });

    const container = dialog.querySelector("#picker-body-inner");

    function draw() {
      const items = getScopedList();
      container.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
          <div class="media-target-hint">新上传将存至：${esc(targetPathHint)}${uploadContext.forDraft ? "（保存文章后自动归档）" : ""}</div>
          <label class="btn btn-primary btn-sm" style="cursor:pointer;">
            + 上传新图片
            <input type="file" id="picker-upload" accept="image/*" hidden>
          </label>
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
                    <div class="media-folder-tag">${esc(m.folder || "common")}</div>
                    <div class="media-name">${esc(m.original_name)}</div>
                    <span style="color:var(--a-accent);font-weight:600;">点击选用</span>
                  </div>
                </div>`
                  )
                  .join("")
              : `<p style="color:var(--a-muted);grid-column:1/-1;">当前视图暂无图片，可切换筛选或点击右上角「上传新图片」。</p>`
          }
        </div>
      `;

      container.querySelectorAll("[data-picker-scope]").forEach((btn) => {
        btn.onclick = () => {
          pickerScope = btn.dataset.pickerScope;
          draw();
        };
      });

      container.querySelector("#picker-upload").onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const uploaded = await uploadImageFile(file, uploadContext);
          close("picked");
          onPick(uploaded.url, uploaded.original_name);
          toast(`已上传至 /uploads/${uploaded.folder}/ 并选用`);
        } catch (err) {
          toast(err.message);
        }
      };

      container.querySelectorAll("[data-pick-url]").forEach((el) => {
        el.onclick = () => {
          const url = el.dataset.pickUrl;
          const alt = el.dataset.pickAlt;
          close("picked");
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

  function showTokenCreatedModal(rawToken, record) {
    const origin = window.location.origin;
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

    openModal({
      title: `API Token 已签发：${record.name}`,
      size: "md",
      closedby: "closerequest",
      bodyHtml: `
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
      `,
      footerHtml: `<button class="btn btn-primary" type="button" data-modal-close>我已保存，关闭</button>`,
      onMount({ dialog }) {
        dialog.querySelector("#copy-raw-token").onclick = async () => {
          await navigator.clipboard?.writeText(rawToken);
          toast("已复制 API Token");
        };
        dialog.querySelector("#copy-cli-cmd").onclick = async () => {
          await navigator.clipboard?.writeText(cliCmd);
          toast("已复制 CLI 配置命令");
        };
      },
    });
  }

  function renderAccountTab(main) {
    const presets = state.tokenPresets || {};
    const allScopes = state.allScopes || Object.keys(SCOPE_LABELS);
    const defaultScopes = presets.editor || ["posts:read", "posts:write", "categories:read", "categories:write", "media:read", "media:write", "profile:read", "profile:write", "site:read"];

    main.innerHTML = `
      <div class="page-header">
        <div class="page-header-title">
          <h1>账号与安全</h1>
          <p class="page-subtitle">管理 AI Agent API Token 授权及管理员登录凭证。</p>
        </div>
      </div>

      <div class="subtabs-bar" role="tablist" aria-label="账号与安全选项">
        <button class="subtab-btn" role="tab" id="tab-acc-tokens" data-subtab="tokens" type="button" aria-selected="true">API Token 管理 (${state.tokens.length})</button>
        <button class="subtab-btn" role="tab" id="tab-acc-pw" data-subtab="password" type="button" aria-selected="false">管理员密码</button>
      </div>

      <div role="tabpanel" aria-labelledby="tab-acc-tokens" data-subpanel="tokens">
        <div class="tabpanel-inner">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">签发 AI Agent API Token</h2>
                <p class="card-desc">为本地 MCP Server 或 CLI 签发可独立控制权限与吊销的访问令牌，无需在本地保存管理员密码。</p>
              </div>
            </div>

            <form id="create-token-form" class="token-form">
              <div class="grid-2">
                <div class="field" style="margin:0;">
                  <label for="tok-name">Token 名称 *</label>
                  <input class="input" id="tok-name" required placeholder="例如：MacBook Antigravity">
                </div>
                <div class="field" style="margin:0;">
                  <label for="tok-exp">有效期</label>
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
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">已签发的 Token 列表</h2>
              </div>
            </div>
            <div class="table-wrap">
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
                                    : `<button class="btn btn-sm btn-danger" data-revoke-token="${t.id}" data-token-name="${esc(t.name)}" type="button">吊销</button>`
                                }
                              </td>
                            </tr>`;
                          })
                          .join("")
                      : `<tr><td colspan="7" class="empty-state">尚未签发任何 API Token。</td></tr>`
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="tab-acc-pw" data-subpanel="password" hidden>
        <div class="tabpanel-inner">
          <div class="card" style="max-width:500px;">
            <div class="card-header">
              <div>
                <h2 class="card-title">修改管理员账号与密码</h2>
                <p class="card-desc">更新后当前会话保持有效，其他已登录会话建议重新验证。</p>
              </div>
            </div>
            <form id="pw-form">
              <div class="field">
                <label for="acc-user">新用户名</label>
                <input class="input" id="acc-user" value="${esc(state.user?.username || "")}" required>
              </div>
              <div class="field">
                <label for="acc-cur">当前密码 *</label>
                <input class="input" id="acc-cur" type="password" required autocomplete="current-password">
              </div>
              <div class="field">
                <label for="acc-new">新密码 *（至少 6 位）</label>
                <input class="input" id="acc-new" type="password" minlength="6" required autocomplete="new-password">
              </div>
              <button class="btn btn-primary" type="submit">更新账号密码</button>
            </form>
          </div>
        </div>
      </div>
    `;

    bindSubtabs(main, "account");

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
        const name = btn.dataset.tokenName;
        const ok = await confirmDialog({
          title: "吊销 API Token",
          message: `确认吊销 Token「${name}」吗？`,
          detail: "吊销后使用该 Token 的本地 CLI 或 MCP Agent 将立即无法连接。",
          confirmText: "确认吊销",
          danger: true,
        });
        if (!ok) return;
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

  function showRestoreConfirmModal(sourceLabel, onConfirm) {
    openModal({
      title: "确认执行全量备份恢复",
      size: "sm",
      closedby: "closerequest",
      bodyHtml: `
        <p style="margin:0 0 12px;font-size:13.5px;line-height:1.65;">
          即将从 <strong>${esc(sourceLabel)}</strong> 恢复数据。此操作会<strong>全量覆盖</strong>当前数据库中的文章、分类、设置、媒体记录以及 <code>uploads/</code> 目录中的所有附件（当前的 S3/WebDAV 远程配置将保留）。
        </p>
        <p style="margin:0 0 14px;font-size:13px;color:var(--a-muted);">
          若备份来自旧版数据库结构，系统会在同一恢复事务中自动完成结构迁移并同步附件。
        </p>
        <div class="field" style="margin:0;">
          <label for="restore-confirm-input">请输入确认词 <code>RESTORE</code> 以继续</label>
          <input class="input" id="restore-confirm-input" autocomplete="off" placeholder="RESTORE" autofocus>
        </div>
      `,
      footerHtml: `
        <button class="btn" type="button" data-modal-close>取消</button>
        <button class="btn btn-danger" id="restore-go-btn" type="button" disabled>确认恢复</button>
      `,
      onMount({ dialog, close }) {
        const input = dialog.querySelector("#restore-confirm-input");
        const goBtn = dialog.querySelector("#restore-go-btn");
        input.addEventListener("input", () => {
          goBtn.disabled = input.value.trim() !== "RESTORE";
        });
        goBtn.addEventListener("click", () => {
          if (input.value.trim() !== "RESTORE") return;
          close("confirm");
          onConfirm();
        });
      },
    });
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
        <div class="page-header-title">
          <h1>备份与恢复</h1>
          <p class="page-subtitle">导出完整数据快照、配置 S3 / WebDAV 定时备份及跨版本迁移恢复。</p>
        </div>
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
        await alertDialog({
          title: "恢复完成，请重新登录",
          message: migratedMsg,
          lines: ["由于恢复包中的管理员账号或密码与当前不同，当前会话已失效，请重新登录。"],
        });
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
        <div class="subtabs-bar" role="tablist" aria-label="备份与恢复模块">
          <button class="subtab-btn" role="tab" id="tab-bk-overview" data-subtab="overview" type="button" aria-selected="true">备份与恢复</button>
          <button class="subtab-btn" role="tab" id="tab-bk-storage" data-subtab="storage" type="button" aria-selected="false">远程存储设置</button>
          <button class="subtab-btn" role="tab" id="tab-bk-history" data-subtab="history" type="button" aria-selected="false">运行与迁移记录</button>
        </div>

        <div role="tabpanel" aria-labelledby="tab-bk-overview" data-subpanel="overview">
          <div class="tabpanel-inner">
            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">完整备份与版本状态</h2>
                  <p class="card-desc">
                    程序版本：<strong>${esc(schema.appVersion)}</strong> ·
                    数据库 Schema：<strong>v${esc(schema.schemaVersion)} / 最新 v${esc(schema.latestSchemaVersion)}</strong>
                  </p>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;">
                  <button class="btn btn-primary" id="bk-export-btn" type="button"${busy ? " disabled" : ""}>创建并下载备份 (.zip)</button>
                  <button class="btn" id="bk-upload-remote-btn" type="button"${busy || !hasRemote ? " disabled" : ""}>立即备份并上传至 ${hasRemote ? esc(settings.activeProtocol.toUpperCase()) : "远程"}</button>
                </div>
              </div>
              ${settings.secretDecryptError ? '<div class="notice-banner is-danger" style="margin-bottom:12px;">远程密钥解密失败（可能已更换 SESSION_SECRET），请前往「远程存储设置」重新填写并保存。</div>' : ""}
              <p style="margin:0;color:var(--a-muted);font-size:13px;">
                备份包包含全部文章、别名、分类、媒体记录、站点设置、账号与 API Token 以及 <code>uploads/</code> 附件文件，不包含当前实例的 S3/WebDAV 密钥。
              </p>
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">恢复备份</h2>
                  <p class="card-desc">支持直接上传本地 <code>.zip</code> 备份包，或从已配置的远程存储一键恢复（支持旧版数据库自动迁移）。</p>
                </div>
              </div>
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
                    ? `<p style="margin:0;color:var(--a-muted);font-size:13px;">请先在「远程存储设置」中配置并启用 S3 或 WebDAV。</p>`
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
                                    <div class="row-actions">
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
          </div>
        </div>

        <div role="tabpanel" aria-labelledby="tab-bk-storage" data-subpanel="storage" hidden>
          <div class="tabpanel-inner">
            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">远程存储协议与定时备份设置</h2>
                  <p class="card-desc">配置 S3 兼容对象存储或 WebDAV 服务，并按周期自动上传备份包。</p>
                </div>
              </div>
              <form id="bk-settings-form">
                <div class="grid-3">
                  <div class="field">
                    <label for="bk-protocol">启用的远程协议</label>
                    <select class="select" id="bk-protocol">
                      <option value="none"${settings.activeProtocol === "none" ? " selected" : ""}>不启用</option>
                      <option value="s3"${settings.activeProtocol === "s3" ? " selected" : ""}>S3 兼容存储 (AWS / R2 / MinIO / OSS)</option>
                      <option value="webdav"${settings.activeProtocol === "webdav" ? " selected" : ""}>WebDAV (Nextcloud / Alist / 坚果云)</option>
                    </select>
                  </div>
                  <div class="field">
                    <label for="bk-sched-hours">定时备份间隔（小时）</label>
                    <input class="input" id="bk-sched-hours" type="number" min="1" max="8760" value="${esc(settings.scheduleIntervalHours)}">
                  </div>
                  <div class="field">
                    <label for="bk-retention">远程保留份数（0 = 不自动清理）</label>
                    <input class="input" id="bk-retention" type="number" min="0" max="365" value="${esc(settings.retentionCount)}">
                  </div>
                </div>

                <div id="bk-s3-panel" style="display:${settings.activeProtocol === "s3" ? "" : "none"};margin-top:8px;padding-top:14px;border-top:1px solid var(--a-line);">
                  <div class="grid-2">
                    <div class="field">
                      <label for="bk-s3-endpoint">Endpoint URL *</label>
                      <input class="input" id="bk-s3-endpoint" value="${esc(settings.s3.endpoint)}" placeholder="https://s3.us-east-1.amazonaws.com">
                    </div>
                    <div class="field">
                      <label for="bk-s3-region">Region</label>
                      <input class="input" id="bk-s3-region" value="${esc(settings.s3.region)}" placeholder="us-east-1 或 auto">
                    </div>
                    <div class="field">
                      <label for="bk-s3-bucket">Bucket *</label>
                      <input class="input" id="bk-s3-bucket" value="${esc(settings.s3.bucket)}" placeholder="my-blog-backups">
                    </div>
                    <div class="field">
                      <label for="bk-s3-prefix">对象路径前缀 (Prefix)</label>
                      <input class="input" id="bk-s3-prefix" value="${esc(settings.s3.prefix)}" placeholder="inkframe-backups/">
                    </div>
                    <div class="field">
                      <label for="bk-s3-ak">Access Key ID *</label>
                      <input class="input" id="bk-s3-ak" value="${esc(settings.s3.accessKeyId)}" autocomplete="off">
                    </div>
                    <div class="field">
                      <label for="bk-s3-secret">Secret Access Key ${settings.s3.hasSecretKey ? "（已加密保存，留空则保留原密钥）" : "*"}</label>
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
                      <label for="bk-dav-url">WebDAV 服务地址 (URL) *</label>
                      <input class="input" id="bk-dav-url" value="${esc(settings.webdav.url)}" placeholder="https://dav.example.com/dav">
                    </div>
                    <div class="field">
                      <label for="bk-dav-path">远程存储目录</label>
                      <input class="input" id="bk-dav-path" value="${esc(settings.webdav.remotePath)}" placeholder="/inkframe-backups">
                    </div>
                    <div class="field">
                      <label for="bk-dav-user">用户名 *</label>
                      <input class="input" id="bk-dav-user" value="${esc(settings.webdav.username)}" autocomplete="off">
                    </div>
                    <div class="field">
                      <label for="bk-dav-pass">密码 / 应用专用密码 ${settings.webdav.hasPassword ? "（已加密保存，留空则保留原密码）" : "*"}</label>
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
          </div>
        </div>

        <div role="tabpanel" aria-labelledby="tab-bk-history" data-subpanel="history" hidden>
          <div class="tabpanel-inner">
            <div class="card">
              <div class="card-header">
                <div><h2 class="card-title">最近备份与恢复记录</h2></div>
              </div>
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
                                  <span class="badge ${r.status === "succeeded" ? "badge-pub" : "badge-danger"}">${r.status === "succeeded" ? "成功" : "失败"}</span>
                                  ${r.error ? `<div style="font-size:11.5px;color:var(--a-danger);margin-top:2px;">${esc(r.error)}</div>` : ""}
                                </td>
                                <td style="font-size:12px;">${esc(formatDateTime(r.created_at))}</td>
                              </tr>`
                            )
                            .join("")
                        : `<tr><td colspan="5" class="empty-state">暂无记录</td></tr>`
                    }
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <div class="card-header">
                <div><h2 class="card-title">数据库结构迁移历史</h2></div>
              </div>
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
                        : `<tr><td colspan="5" class="empty-state">暂无迁移记录</td></tr>`
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      `;

      bindSubtabs(container, "backups");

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
          const ok = await confirmDialog({
            title: "删除远程备份",
            message: `确认从远程存储删除备份 ${key} 吗？`,
            confirmText: "确认删除",
            danger: true,
          });
          if (!ok) return;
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

  /* ===================== 9. System Updates Tab ===================== */

  function renderUpdatesTab(main) {
    const url = "/api/admin/updates";
    const phases = {
      queued: "等待处理",
      preparing: "准备镜像",
      awaiting_confirmation: "等待迁移风险确认",
      self_updating: "更新更新器",
      maintenance: "进入维护",
      backup: "备份中",
      switching: "切换镜像",
      verifying: "验证新版",
      succeeded: "升级成功",
      failed: "升级已取消",
      rolling_back: "正在回滚",
      rolled_back: "已回滚",
      recovery_required: "恢复失败，需要管理员处理",
    };
    const stepLabels = {
      pending: "等待中",
      in_progress: "进行中",
      done: "已完成",
      skipped: "已跳过",
      failed: "失败",
    };
    const stepIcons = {
      pending: "○",
      in_progress: "●",
      done: "✓",
      skipped: "–",
      failed: "✕",
    };
    const logLevels = {
      info: "INFO",
      warn: "WARN",
      error: "ERR",
    };
    const finalPhases = new Set(["succeeded", "failed", "rolled_back", "recovery_required"]);
    let requestId;

    main.innerHTML = `
      <div class="page-header">
        <div class="page-header-title">
          <h1>系统更新</h1>
          <p class="page-subtitle">检查应用与更新器新版本、配置自动检测并执行安全自更新与回滚。</p>
        </div>
      </div>
      <div id="updates-body">
        <div class="card">
          <p id="updates-status" role="status" style="margin:0;color:var(--a-muted);">正在读取更新状态…</p>
        </div>
      </div>
    `;

    const bodyEl = main.querySelector("#updates-body");
    let tracking = false;
    let busy = false;
    let current;
    let initialRetries = 0;

    function formatStepDuration(startedAt, finishedAt) {
      if (!startedAt) return "";
      const startMs = Date.parse(startedAt);
      const endMs = finishedAt ? Date.parse(finishedAt) : Date.now();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return "";
      const seconds = (endMs - startMs) / 1000;
      return seconds < 60 ? `${seconds.toFixed(1)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
    }

    function formatLogTime(ts) {
      if (!ts) return "";
      const date = new Date(ts);
      return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour12: false });
    }

    function describeImageState(data, release) {
      if (!release) return "无待部署镜像";
      if (!release.deployable) {
        if (release.appDeployable === false) return "主应用镜像不支持当前平台";
        if (release.updaterDeployable === false) return "更新器镜像未就绪或不支持当前平台";
        return "当前平台不可部署";
      }
      if (release.appUpdateNeeded === false) return "主应用已是最新 · 更新器待对齐";
      return `${data.prefetched ? "双镜像已预拉取" : "待拉取"} · 支持当前平台`;
    }

    function renderJobDetails(job, active) {
      if (!job) return "";
      const steps = Array.isArray(job.steps) ? job.steps : [];
      const logs = Array.isArray(job.logs) ? job.logs : [];
      const progress = Number.isFinite(job.progress) ? job.progress : 0;
      const isIndeterminate = active && progress === 0;
      const progressClass = job.phase === "succeeded"
        ? " is-done"
        : (job.phase === "failed" || job.phase === "rolled_back" || job.phase === "recovery_required")
        ? " is-error"
        : "";
      const progressAttrs = isIndeterminate ? 'max="100"' : `max="100" value="${progress}"`;

      return `
        <div class="update-progress-wrap">
          <div class="update-progress-head">
            <span id="update-progress-label">当前阶段：${esc(phases[job.phase] || job.phase)}</span>
            <span>${esc(String(progress))}%</span>
          </div>
          <progress class="update-progress${progressClass}" ${progressAttrs} aria-labelledby="update-progress-label"></progress>
          ${steps.length ? `
            <ol class="update-steps" role="list">
              ${steps.map((step) => {
                const statusClass = step.status === "in_progress"
                  ? " is-active"
                  : step.status === "done"
                  ? " is-done"
                  : step.status === "failed"
                  ? " is-failed"
                  : "";
                const duration = formatStepDuration(step.startedAt, step.finishedAt);
                return `
                  <li class="update-step${statusClass}">
                    <div class="update-step-main">
                      <span class="update-step-icon" aria-hidden="true">${esc(stepIcons[step.status] || "○")}</span>
                      <div>
                        <div class="update-step-title">${esc(step.label)}</div>
                        ${step.detail ? `<div class="update-step-detail">${esc(step.detail)}</div>` : ""}
                      </div>
                    </div>
                    <div class="update-step-meta">
                      ${duration ? `<span>${esc(duration)}</span>` : ""}
                      <span>${esc(stepLabels[step.status] || step.status)}</span>
                    </div>
                  </li>
                `;
              }).join("")}
            </ol>
          ` : ""}
          ${logs.length ? `
            <div class="update-logs-panel">
              <div class="update-logs-header">
                <span>执行日志（最近 ${esc(String(logs.length))} 条）</span>
                <span>${job.updatedAt ? `更新于 ${esc(formatLogTime(job.updatedAt))}` : ""}</span>
              </div>
              <ul class="update-logs" id="update-logs-list" role="list">
                ${logs.map((entry) => {
                  const levelClass = entry.level === "warn" ? " is-warn" : entry.level === "error" ? " is-error" : "";
                  return `
                    <li class="update-log-item">
                      <span class="update-log-ts">${esc(formatLogTime(entry.ts))}</span>
                      <span class="update-log-level${levelClass}">${esc(logLevels[entry.level] || "INFO")}</span>
                      <span class="update-log-msg">${esc(entry.message)}</span>
                    </li>
                  `;
                }).join("")}
              </ul>
            </div>
          ` : ""}
        </div>
      `;
    }

    function show(data) {
      current = data;
      initialRetries = 0;
      if (!data.enabled) {
        bodyEl.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">自动更新状态</h2>
                <p class="card-desc">当前运行环境未启用 Docker Compose 更新器组件。</p>
              </div>
              <span class="badge badge-draft">未启用</span>
            </div>
            <p id="updates-status" role="status" style="margin:0;color:var(--a-muted);">更新组件未启用。若使用 Docker Compose 部署，请参照部署文档启用 updater 服务。</p>
          </div>
        `;
        return;
      }

      const prevLogEl = bodyEl.querySelector("#update-logs-list");
      const stickToBottom = prevLogEl
        ? (prevLogEl.scrollHeight - prevLogEl.scrollTop - prevLogEl.clientHeight) < 24
        : true;

      const job = data.job;
      const active = data.busy || Boolean(job && !finalPhases.has(job.phase) && job.phase !== "awaiting_confirmation");
      const blocked = active || job?.phase === "recovery_required";
      const release = data.release;
      const needsConfirm = job?.phase === "awaiting_confirmation" && job.digest === release?.digest && job.baseline === release.baseline;
      const canDeploy = release?.deployable && !needsConfirm;
      const alignmentOnly = release?.appUpdateNeeded === false;
      const updaterMismatch = Boolean(data.currentVersion && data.updaterVersion && data.currentVersion !== data.updaterVersion);

      const phaseBadgeClass = job?.phase === "succeeded"
        ? "badge-pub"
        : job?.phase === "recovery_required" || job?.phase === "failed"
        ? "badge-danger"
        : job
        ? "badge-feat"
        : "badge-draft";

      bodyEl.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">版本与运行状态</h2>
              <p class="card-desc" id="updates-status" role="status">
                ${data.checkedAt ? `最近检查：${esc(formatDateTime(data.checkedAt))}` : "尚未记录检查时间"}
              </p>
            </div>
            ${job ? `<span class="badge ${phaseBadgeClass}">${esc(phases[job.phase] || job.phase)}</span>` : ""}
          </div>

          <div class="stat-grid">
            <div class="stat-tile">
              <span class="stat-tile-label">主应用版本</span>
              <span class="stat-tile-value">${esc(data.currentVersion || "未知")}</span>
            </div>
            <div class="stat-tile">
              <span class="stat-tile-label">更新器版本</span>
              <span class="stat-tile-value">${esc(data.updaterVersion || (data.updaterDigest ? "已运行（未标记版本）" : "未知"))}</span>
              ${updaterMismatch ? `<span class="stat-tile-sub" style="color:var(--a-warn-ink);">与主应用版本不一致，建议对齐</span>` : ""}
            </div>
            <div class="stat-tile">
              <span class="stat-tile-label">可用新版本</span>
              <span class="stat-tile-value">${release ? esc(release.version) : "已是最新"}</span>
            </div>
            <div class="stat-tile">
              <span class="stat-tile-label">镜像状态</span>
              <span class="stat-tile-value" style="font-size:14px;">${esc(describeImageState(data, release))}</span>
            </div>
          </div>

          ${data.checkError ? `<div class="notice-banner is-danger" style="margin-bottom:12px;">检查更新出错：${esc(data.checkError)}</div>` : ""}
          ${job ? `<div class="notice-banner${job.error || job.recoveryError ? " is-danger" : ""}" style="margin-bottom:14px;">升级任务 <strong>${esc(job.version)}</strong>：${esc(phases[job.phase] || job.phase)}${job.error ? ` — ${esc(job.error)}` : ""}${job.recoveryError ? ` — ${esc(job.recoveryError)}` : ""}</div>` : ""}
          ${renderJobDetails(job, active)}

          <div id="updates-controls" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding-top:12px;border-top:1px solid var(--a-line);">
            <label style="display:inline-flex;align-items:center;gap:8px;font-size:13.5px;cursor:pointer;">
              <input type="checkbox" id="scheduled-check" ${data.scheduledCheckEnabled ? "checked" : ""}${blocked ? " disabled" : ""}>
              定期检查更新（每 ${esc(data.intervalMinutes)} 分钟）
            </label>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button class="btn" type="button" id="manual-check"${blocked ? " disabled" : ""}>立即检查更新</button>
              ${needsConfirm ? `<button class="btn btn-primary" type="button" id="confirm-update">确认迁移风险并升级</button>` : ""}
              ${canDeploy ? `<button class="btn btn-primary" type="button" id="deploy-update"${blocked ? " disabled" : ""}>${alignmentOnly ? `对齐更新器到 ${esc(release.version)}` : `升级到 ${esc(release.version)}`}</button>` : ""}
            </div>
          </div>
        </div>
      `;

      const nextLogEl = bodyEl.querySelector("#update-logs-list");
      if (nextLogEl && stickToBottom) {
        nextLogEl.scrollTop = nextLogEl.scrollHeight;
      }

      const controls = bodyEl.querySelector("#updates-controls");
      controls.querySelector("#scheduled-check").onchange = (event) => act(async () => {
        await api(url + "/settings", { method: "PUT", body: { scheduledCheckEnabled: event.target.checked } });
        await refresh();
      });

      controls.querySelector("#manual-check").onclick = () => act(async () => show(await api(url + "/check", { method: "POST" })));

      const deploy = controls.querySelector("#deploy-update");
      if (deploy) {
        deploy.onclick = async () => {
          const ok = await confirmDialog({
            title: alignmentOnly ? `对齐更新器到 ${release.version}` : `升级到 ${release.version}`,
            message: alignmentOnly
              ? `确定将 updater 更新器升级并对齐到 ${release.version} 吗？`
              : `确定开始升级到版本 ${release.version} 吗？`,
            detail: alignmentOnly
              ? "系统将通过临时接力容器替换 updater，主应用与网站访问全程不中断。"
              : "系统将先无停机自更新 updater（接力替换），再备份数据库与上传文件并升级主应用；切换期间网站会短暂不可用。",
            confirmText: alignmentOnly ? "开始对齐" : "开始升级",
          });
          if (!ok) return;
          act(async () => {
            requestId ||= globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            await api(url + "/deploy", {
              method: "POST",
              body: {
                version: release.version,
                digest: release.digest,
                updaterDigest: release.updaterDigest,
                baseline: release.baseline,
                updaterBaseline: release.updaterBaseline,
                requestId,
              },
            });
            requestId = null;
            tracking = true;
            await refresh();
          });
        };
      }

      const confirmUpgrade = controls.querySelector("#confirm-update");
      if (confirmUpgrade) {
        confirmUpgrade.onclick = async () => {
          const risk = job.compatibility === "incompatible"
            ? "此版本的数据库变更与旧版不兼容。"
            : "此版本的数据库回滚兼容性未知。";
          const ok = await confirmDialog({
            title: "确认数据库迁移风险",
            message: risk,
            detail: "如果升级失败，系统将从升级前创建的备份同时恢复数据库和上传文件。确认继续升级？",
            confirmText: "已知晓风险，继续升级",
            danger: true,
          });
          if (!ok) return;
          act(async () => {
            await api(url + "/deploy", {
              method: "POST",
              body: {
                version: job.version,
                digest: job.digest,
                updaterDigest: job.updaterDigest,
                baseline: job.baseline,
                updaterBaseline: job.updaterBaseline,
                requestId: job.requestId,
                acknowledgeRisk: true,
              },
            });
            tracking = true;
            await refresh();
          });
        };
      }

      tracking = active;
      if (tracking) setTimeout(() => { if (main.isConnected && !busy) refresh(); }, 2500);
    }

    async function refresh() {
      try {
        show(await api(url));
      } catch (error) {
        const transientBoot = !current && error.status === 503 && initialRetries < 12;
        if (transientBoot) initialRetries += 1;
        const statusEl = bodyEl.querySelector("#updates-status");
        if (statusEl) {
          statusEl.textContent = tracking
            ? "更新期间暂时无法连接，正在重试…"
            : transientBoot
            ? "更新组件可能正在重启，正在自动重连…"
            : error.message;
        }
        if (tracking || transientBoot) {
          setTimeout(() => { if (main.isConnected) refresh(); }, 2500);
        }
      }
    }

    async function act(action) {
      if (busy) return;
      busy = true;
      bodyEl.querySelectorAll("button, input").forEach((control) => { control.disabled = true; });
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
