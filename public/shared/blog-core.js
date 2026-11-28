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
    const slugs = new Set((posts || []).map((p) => p.slug));
    let set = new Set();
    try {
      const raw = window.localStorage.getItem(FAV_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        set = new Set(parsed.filter((s) => slugs.has(s)));
      }
    } catch {
      set = new Set();
    }

    function persist() {
      try {
        window.localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(set)));
      } catch {
        /* ignore */
      }
    }

    return {
      has: (slug) => set.has(slug),
      size: () => set.size,
      toggle(slug) {
        if (!slugs.has(slug)) return false;
        const added = !set.has(slug);
        if (added) set.add(slug);
        else set.delete(slug);
        persist();
        return added;
      },
      reloadFromStorage() {
        try {
          const raw = window.localStorage.getItem(FAV_KEY);
          const parsed = raw ? JSON.parse(raw) : [];
          set = new Set(Array.isArray(parsed) ? parsed.filter((s) => slugs.has(s)) : []);
        } catch {
          set = new Set();
        }
      },
    };
  }

  function parseRoute(bySlug) {
    const hash = window.location.hash || "";
    const pathname = window.location.pathname || "/";

    if (hash.startsWith("#/story/")) {
      const slug = decodeURIComponent(hash.slice("#/story/".length).split("?")[0]);
      if (bySlug.has(slug)) return { name: "story", slug };
      return { name: "home", slug: null, invalid: true };
    }
    if (hash.startsWith("#/favorites")) {
      return { name: "favorites", slug: null };
    }
    if (pathname.startsWith("/story/")) {
      const slug = decodeURIComponent(pathname.slice("/story/".length).split("/")[0]);
      if (bySlug.has(slug)) return { name: "story", slug };
      return { name: "home", slug: null, invalid: true };
    }
    if (pathname === "/favorites") {
      return { name: "favorites", slug: null };
    }
    return { name: "home", slug: null };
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
    filterPosts,
    createToast,
    loadBootData,
  };
})();
