(function () {
  "use strict";

  const FAV_KEY = "fieldnotes.favorites.v1";

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function nl2br(value) {
    return esc(value).replace(/\n/g, "<br>");
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function safeUrl(url) {
    const str = String(url || "").trim();
    if (!str) return "";
    if (str.startsWith("/") || str.startsWith("#")) return str;
    try {
      const u = new URL(str, window.location.origin);
      if (["http:", "https:", "mailto:"].includes(u.protocol)) return str;
    } catch {
      return "";
    }
    return "";
  }

  function renderMarkdown(mdText) {
    const raw = String(mdText || "");
    if (!window.marked) {
      return `<p>${nl2br(raw)}</p>`;
    }

    const html = window.marked.parse(raw, {
      breaks: false,
      gfm: true,
    });

    const clean = window.DOMPurify
      ? window.DOMPurify.sanitize(html, {
          USE_PROFILES: { html: true },
          ADD_ATTR: ["target", "rel", "loading", "decoding"],
        })
      : html;

    // Upgrade standalone paragraph images into <figure> blocks for clean styling
    const wrapper = document.createElement("div");
    wrapper.innerHTML = clean;

    wrapper.querySelectorAll("p").forEach((p) => {
      if (
        p.children.length === 1 &&
        p.children[0].tagName === "IMG" &&
        p.textContent.trim() === ""
      ) {
        const img = p.children[0];
        const caption = img.getAttribute("title") || img.getAttribute("alt") || "";
        img.setAttribute("loading", "lazy");
        img.setAttribute("decoding", "async");
        const figure = document.createElement("figure");
        const cover = document.createElement("div");
        cover.className = "cover";
        cover.appendChild(img.cloneNode(true));
        figure.appendChild(cover);
        if (caption) {
          const figcap = document.createElement("figcaption");
          figcap.textContent = caption;
          figure.appendChild(figcap);
        }
        p.replaceWith(figure);
      }
    });

    wrapper.querySelectorAll("a[href^='http']").forEach((a) => {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    });

    return wrapper.innerHTML;
  }

  function createFavoritesStore(posts) {
    const keyBySlug = new Map();
    for (const post of posts || []) {
      const key = post.id ?? post.slug;
      for (const slug of [post.slug, ...(post.slugAliases || [])]) {
        keyBySlug.set(slug, key);
      }
    }
    const visibleKeys = new Set(keyBySlug.values());
    let set = new Set();

    function persist() {
      try {
        window.localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(set)));
      } catch {
        /* Storage may be disabled. */
      }
    }

    function reloadFromStorage() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(FAV_KEY) || "[]");
        const previous = Array.isArray(parsed) ? parsed : [];
        set = new Set(previous.map((item) => keyBySlug.get(item) ?? item));
        if (Array.from(set).some((value, index) => value !== previous[index]) || set.size !== previous.length) {
          persist();
        }
      } catch {
        set = new Set();
      }
    }

    reloadFromStorage();
    return {
      has: (slug) => set.has(keyBySlug.get(slug)),
      size: () => Array.from(set).filter((key) => visibleKeys.has(key)).length,
      toggle(slug) {
        const key = keyBySlug.get(slug);
        if (key === undefined) return false;
        const added = !set.has(key);
        if (added) set.add(key);
        else set.delete(key);
        persist();
        return added;
      },
      reloadFromStorage,
    };
  }

  function previewParams(search) {
    const params = new URLSearchParams(search || "");
    for (const key of Array.from(params.keys())) {
      if (!["preview_template", "preview_token", "preview"].includes(key)) params.delete(key);
    }
    return params;
  }

  function blogHref(pathname) {
    return postFilterHref(readPostFilters(), { pathname, search: previewParams(window.location.search) });
  }

  function readPostFilters(location = window.location) {
    const params = new URLSearchParams(location.search || "");
    return { category: params.get("category") || "all", query: params.get("q") || "" };
  }

  function postFilterHref({ category, query }, location = window.location) {
    const params = new URLSearchParams(location.search || "");
    if (category !== "all") params.set("category", category);
    else params.delete("category");
    if (query.trim()) params.set("q", query);
    else params.delete("q");
    const suffix = params.toString();
    return location.pathname + (suffix ? `?${suffix}` : "") + (location.hash || "");
  }

  function bindPostFilters({ state, categories, buttons, input, clear, reset, render }) {
    const sync = () => {
      const filters = readPostFilters();
      state.category = categories.some((category) => category.slug === filters.category) ? filters.category : "all";
      state.query = filters.query;
      input.value = state.query;
      if (clear) clear.hidden = !state.query;
      for (const button of buttons) {
        const active = (button.dataset.category || button.dataset.cat) === state.category;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      }
      render();
    };

    const commit = () => {
      window.history.replaceState(null, "", postFilterHref(state));
      sync();
    };
    for (const button of buttons) {
      button.addEventListener("click", () => {
        state.category = button.dataset.category || button.dataset.cat;
        commit();
      });
    }
    input.addEventListener("input", () => {
      state.query = input.value;
      window.history.replaceState(null, "", postFilterHref(state));
      if (clear) clear.hidden = !state.query;
      render();
    });
    clear?.addEventListener("click", () => {
      state.query = "";
      commit();
      input.focus();
    });
    reset?.addEventListener("click", () => {
      state.category = "all";
      state.query = "";
      commit();
    });
    return sync;
  }

  function relatedPosts(posts, current, limit = 2) {
    const normalizeTag = (tag) => tag.trim().replace(/^#/, "").toLowerCase();
    const tags = new Set((current.tags || []).map(normalizeTag));
    const sharedTags = (post) => new Set((post.tags || []).map(normalizeTag).filter((tag) => tags.has(tag))).size;
    const sameCategory = (post) => Boolean(current.categorySlug && current.categorySlug === post.categorySlug);
    return posts
      .filter((post) => post.slug !== current.slug && post.status !== "draft")
      .map((post) => ({ post, tags: sharedTags(post), category: Number(sameCategory(post)) }))
      .sort((a, b) => b.tags - a.tags || b.category - a.category)
      .slice(0, limit)
      .map(({ post }) => post);
  }

  function parseRoute(bySlug, location = window.location) {
    const { hash = "", pathname = "/" } = location;
    if (hash === "#/") return { name: "home", slug: null };
    const routePath = hash.startsWith("#/") ? hash.slice(1) : pathname;
    if (routePath.split("?")[0].replace(/\/$/, "") === "/favorites") {
      return { name: "favorites", slug: null };
    }
    if (routePath.startsWith("/story/")) {
      try {
        const requested = decodeURIComponent(routePath.slice("/story/".length).split(/[/?]/)[0]);
        if (bySlug.has(requested)) return { name: "story", slug: requested };
        for (const [slug, post] of bySlug) {
          if (post.slugAliases?.includes(requested)) return { name: "story", slug };
        }
      } catch {
        // Malformed fragments may come from older shared links.
      }
      return { name: "home", slug: null, invalid: true };
    }
    return { name: "home", slug: null };
  }

  function handleBlogLink(event, bySlug, render) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin || previewParams(url.search).toString() !== previewParams(window.location.search).toString() || url.hash) return;
    if (url.pathname !== "/" && url.pathname !== "/favorites" && !/^\/story\/[^/]+$/.test(url.pathname)) return;
    if (parseRoute(bySlug, url).invalid) return;
    event.preventDefault();
    window.history.pushState(null, "", blogHref(url.pathname));
    render();
  }

  function filterPosts(posts, categorySlug, query) {
    const q = String(query || "").trim().replace(/\s+/g, " ").toLowerCase();
    return (posts || []).filter((post) => {
      const catOk = categorySlug === "all" || post.categorySlug === categorySlug || post.category === categorySlug;
      if (!catOk) return false;
      if (!q) return true;
      const haystack = [
        post.title,
        post.deck,
        post.excerpt,
        post.place,
        post.category,
        post.keywords,
        ...(post.tags || []),
        post.contentMd,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  function createToast(toastSelector = "#toast") {
    let timer = null;
    return function showToast(msg) {
      const el = document.querySelector(toastSelector);
      if (!el) return;
      el.textContent = msg;
      el.classList.add("is-visible");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => el.classList.remove("is-visible"), 2200);
    };
  }

  async function loadBootData() {
    if (window.__BLOG_BOOT__) return window.__BLOG_BOOT__;
    const res = await fetch("/api/site");
    if (!res.ok) throw new Error("无法加载博客数据");
    return res.json();
  }

  window.BlogCore = {
    FAV_KEY,
    esc,
    nl2br,
    pad2,
    safeUrl,
    renderMarkdown,
    createFavoritesStore,
    parseRoute,
    blogHref,
    handleBlogLink,
    filterPosts,
    bindPostFilters,
    postFilterHref,
    relatedPosts,
    createToast,
    loadBootData,
  };
})();
