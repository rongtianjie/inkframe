(function () {
  "use strict";

  const Core = window.BlogCore;
  const { esc, nl2br, pad2, safeUrl, renderMarkdown } = Core;

  const ICON_PIN = `<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10Z" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="11" r="2.1" stroke="currentColor" stroke-width="1.3"/></svg>`;
  const ICON_ARROW_UP_RIGHT = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_ARROW_LEFT = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_BOOKMARK = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path class="bookmark-path" d="M6.5 4.5h11a1 1 0 0 1 1 1v15l-6.5-4.4L5.5 20.5v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function jumpTo(y) {
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, y);
    root.style.scrollBehavior = prev;
  }

  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  }

  function buildShell(data) {
    const { settings, categories, posts } = data;
    const site = settings.site || {};
    const hero = settings.hero || {};
    const sec = settings.storiesSection || {};
    const about = settings.about || {};
    const closing = settings.closing || {};
    const footer = settings.footer || {};

    const avatarHTML = about.avatarUrl
      ? `<img class="author-avatar-img" src="${esc(safeUrl(about.avatarUrl))}" alt="${esc(about.name)}">`
      : `<span class="author-stamp" aria-hidden="true">${esc(about.stamp || (about.name || "野").slice(0, 1))}</span>`;

    const paragraphsHTML = (about.paragraphs || [])
      .filter(Boolean)
      .map((p) => `<p>${nl2br(p)}</p>`)
      .join("");

    const factsHTML = (about.facts || [])
      .filter((f) => f && f.label && f.value)
      .map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`)
      .join("");

    const socialHTML =
      Array.isArray(about.socialLinks) && about.socialLinks.length
        ? `<div class="author-social">${about.socialLinks
            .filter((s) => s && s.label && safeUrl(s.url))
            .map(
              (s) =>
                `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`
            )
            .join("")}</div>`
        : "";

    const filterBtnsHTML = [
      `<button class="filter-btn is-active" type="button" aria-pressed="true" data-category="all">全部<span class="filter-count">${pad2(posts.length)}</span></button>`,
      ...categories.map((cat) => {
        const count = posts.filter((p) => p.categorySlug === cat.slug || p.category === cat.name).length;
        return `<button class="filter-btn" type="button" aria-pressed="false" data-category="${esc(cat.slug)}">${esc(cat.name)}<span class="filter-count">${pad2(count)}</span></button>`;
      }),
    ].join("");

    const root = document.getElementById("blog-root");
    root.innerHTML = `
      <div class="paper-grain" aria-hidden="true"></div>

      <header class="site-header">
        <div class="container header-inner">
          <a class="brand" href="#/" data-route-home aria-label="回到首页">
            <span class="brand-name">${esc(site.brandName || "Field Notes")}<span class="brand-dot">${esc(site.brandDot ?? ".")}</span></span>
            ${site.brandSub ? `<span class="brand-divider" aria-hidden="true"></span><span class="brand-cn">${esc(site.brandSub)}</span>` : ""}
          </a>
          <nav class="main-nav" aria-label="主导航">
            <a class="nav-link" href="#/" data-scroll-target="stories" data-nav-home>
              <span class="nav-full">全部文章</span><span class="nav-short">文章</span>
            </a>
            <a class="nav-link" href="#/" data-scroll-target="about" data-nav-home>
              <span class="nav-full">关于作者</span><span class="nav-short">作者</span>
            </a>
            <a class="nav-link nav-favorites" href="#/favorites" data-route-favorites>
              <svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6.5 4.5h11a1 1 0 0 1 1 1v15l-6.5-4.4L5.5 20.5v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
              </svg>
              <span class="nav-full">我的收藏</span><span class="nav-short">收藏</span>
              <span class="fav-count" id="fav-count" aria-hidden="true">0</span>
            </a>
          </nav>
        </div>
      </header>

      <div class="reading-progress" id="reading-progress" hidden aria-hidden="true"><span></span></div>

      <main id="main" tabindex="-1">
        <section id="home-view" class="view" aria-labelledby="home-title">
          <div class="container hero">
            <div class="hero-top">
              <p class="kicker"><span class="kicker-rule" aria-hidden="true"></span>${esc(hero.kicker || "")}</p>
              <div class="hero-aside">
                <p>${nl2br(hero.asideText || "")}</p>
                <div class="issue">
                  <span class="issue-no">${esc(hero.issueNo || "")}</span>
                  <span class="issue-date">${esc(hero.issueDate || "")}</span>
                </div>
              </div>
            </div>
            <h1 class="hero-title" id="home-title"><span class="hero-seg">${esc(hero.titleLine1 || "")}</span><span class="hero-seg accent">${esc(hero.titleLine2 || "")}</span></h1>
          </div>

          <div class="container">
            <section id="featured" class="featured" aria-label="本期精选"></section>
            <div class="feature-foot" aria-hidden="true">
              <span id="featured-count"></span>
              <span class="feature-foot-en">${esc(hero.footEn || "")}</span>
            </div>
          </div>

          <section id="stories" class="container stories" aria-labelledby="stories-title">
            <div class="stories-head">
              <div>
                <p class="kicker"><span class="kicker-rule" aria-hidden="true"></span>${esc(sec.kicker || "")}</p>
                <h2 id="stories-title">${esc(sec.title || "最新文章")}</h2>
              </div>
              <p class="stories-desc">${nl2br(sec.description || "")}</p>
            </div>

            <div class="toolbar">
              <div class="filters" role="group" aria-label="按类别筛选文章">
                ${filterBtnsHTML}
              </div>
              <div class="search-field">
                <svg class="icon search-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="10.5" cy="10.5" r="6" stroke="currentColor" stroke-width="1.4"/>
                  <path d="m15.5 15.5 4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
                </svg>
                <input id="search-input" type="search" placeholder="搜索标题、目的地或关键词" autocomplete="off" aria-label="搜索文章">
                <button class="search-clear" type="button" id="search-clear" hidden aria-label="清除搜索">
                  <svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
                </button>
              </div>
            </div>

            <p class="result-line" id="result-line" aria-live="polite"></p>
            <div class="story-grid" id="story-grid"></div>
            <div class="empty-state" id="empty-state" hidden>
              <span class="empty-mark" aria-hidden="true">〆</span>
              <h3>这一页还没有故事</h3>
              <p>换个关键词试试，或者把所有文章都看一遍。</p>
              <button class="text-btn" type="button" id="empty-reset">清除筛选，重新出发 <span aria-hidden="true">→</span></button>
            </div>
          </section>

          <section id="about" class="about" aria-labelledby="about-title">
            <div class="container about-grid">
              <div class="about-copy">
                <p class="kicker"><span class="kicker-rule" aria-hidden="true"></span>${esc(about.kicker || "")}</p>
                <h2 id="about-title">${esc(about.title || "关于作者")}</h2>
                ${about.lead ? `<p class="about-lead">${nl2br(about.lead)}</p>` : ""}
                ${paragraphsHTML}
                ${about.signature ? `<p class="about-signature">${esc(about.signature)}</p>` : ""}
                ${about.meta ? `<p class="about-meta">${esc(about.meta)}</p>` : ""}
                ${socialHTML}
              </div>
              <aside class="author-card" aria-label="作者小档案">
                <div class="author-card-top">
                  ${avatarHTML}
                  <div>
                    <p class="author-name">${esc(about.name || "")}</p>
                    <p class="author-role">${esc(about.role || "")}</p>
                  </div>
                </div>
                <dl class="author-facts">${factsHTML}</dl>
                ${about.quote ? `<p class="author-quote">${nl2br(about.quote)}</p>` : ""}
              </aside>
            </div>
          </section>

          ${
            closing.quote
              ? `<section class="container closing" aria-label="编者按">
                  <blockquote>
                    <span class="closing-mark" aria-hidden="true">“</span>
                    ${nl2br(closing.quote)}
                  </blockquote>
                  ${closing.cite ? `<cite>${esc(closing.cite)}</cite>` : ""}
                </section>`
              : ""
          }
        </section>

        <section id="article-view" class="view article-view" hidden aria-labelledby="article-title"></section>

        <section id="favorites-view" class="view favorites-view" hidden aria-labelledby="favorites-title">
          <div class="container subpage">
            <p class="kicker"><span class="kicker-rule" aria-hidden="true"></span>Your Reading List</p>
            <div class="page-head">
              <h1 id="favorites-title">我的收藏</h1>
              <p>收藏保存在这台设备的浏览器里。换一台设备，就带不走这些标记了。</p>
            </div>
            <div class="favorites-grid" id="favorites-list"></div>
            <div class="empty-state empty-favorites" id="favorites-empty" hidden>
              <span class="empty-mark" aria-hidden="true">◇</span>
              <h3>还没有收下任何一篇</h3>
              <p>遇到喜欢的文章，点一下书签，它就会留在这里。</p>
              <button class="text-btn" type="button" data-go-stories>去挑几篇文章 <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </section>
      </main>

      <footer class="site-footer">
        <div class="container">
          <div class="footer-grid">
            <div class="footer-brand">
              <a class="brand" href="#/" data-route-home aria-label="回到首页">
                <span class="brand-name">${esc(site.brandName || "Field Notes")}<span class="brand-dot">${esc(site.brandDot ?? ".")}</span></span>
              </a>
              <p>${nl2br(footer.description || "")}</p>
              ${footer.issue ? `<p class="footer-issue">${esc(footer.issue)}</p>` : ""}
            </div>
            <div class="footer-col">
              <h4>目录</h4>
              <a href="#/" data-scroll-target="stories" data-nav-home>全部文章</a>
              <a href="#/" data-scroll-target="about" data-nav-home>关于作者</a>
              <a href="#/favorites" data-route-favorites>我的收藏</a>
            </div>
            <div class="footer-col footer-colophon">
              <h4>${esc(footer.creditsTitle || "版权与说明")}</h4>
              <p>${nl2br(footer.creditsBody || "")}</p>
              ${footer.creditsLinks ? `<p class="credits">${esc(footer.creditsLinks)}</p>` : ""}
            </div>
          </div>
          <div class="footer-bottom">
            <span>${esc(footer.copyright || "")}</span>
            <span>${esc(footer.tagline || "")}</span>
          </div>
        </div>
      </footer>

      <div class="toast" id="toast" role="status" aria-live="polite"></div>
    `;
  }

  Core.loadBootData()
    .then((data) => {
      const posts = data.posts || [];
      const bySlug = new Map(posts.map((p) => [p.slug, p]));
      const favorites = Core.createFavoritesStore(posts);
      const showToast = Core.createToast("#toast");
      const HOME_TITLE = data.settings?.site?.title || "Field Notes";

      buildShell(data);

      function coverFallbackHTML(story) {
        return `<span class="cover-fallback" aria-hidden="true">${esc(story.placeChar || story.title.slice(0, 2))}</span>`;
      }

      function bindCoverFallbacks(root = document) {
        $$(".cover img", root).forEach((img) => {
          const fail = () => {
            const cover = img.closest(".cover");
            if (cover) cover.classList.add("cover--missing");
            img.remove();
          };
          if (img.complete && img.naturalWidth === 0) fail();
          else img.addEventListener("error", fail, { once: true });
        });
      }

      function storyCardHTML(story) {
        const saved = favorites.has(story.slug);
        return `
          <article class="story-card reveal" data-slug="${esc(story.slug)}">
            <a class="card-link" href="#/story/${encodeURIComponent(story.slug)}" aria-label="阅读《${esc(story.title)}》">
              <div class="card-media cover">
                ${coverFallbackHTML(story)}
                ${story.image ? `<img src="${esc(safeUrl(story.image))}" alt="${esc(story.imageAlt || story.title)}" loading="lazy" decoding="async">` : ""}
              </div>
              <div class="card-body">
                <div class="card-kicker">
                  <span class="card-num">${esc(story.num)}</span>
                  <span class="card-cat">${esc(story.category)}</span>
                  ${story.place ? `<span class="card-place">${esc(story.place)}</span>` : ""}
                </div>
                <h3 class="card-title">${esc(story.title)}</h3>
                <p class="card-excerpt">${esc(story.excerpt)}</p>
                <div class="card-meta">
                  <span>${esc(story.date)}</span><span class="meta-sep">·</span><span>${esc(story.readTime)}阅读</span>
                </div>
              </div>
            </a>
            <button class="save-btn${saved ? " is-saved" : ""}" type="button" data-save="${esc(story.slug)}" aria-pressed="${saved}" aria-label="${saved ? "取消收藏" : "收藏"}《${esc(story.title)}》" title="${saved ? "取消收藏" : "收藏"}《${esc(story.title)}》">
              ${ICON_BOOKMARK}
            </button>
          </article>`;
      }

      function applyGridLayout(cards) {
        const count = cards.length;
        if (!count) return;
        const pattern = [
          ["span-7", "ratio-wide"],
          ["span-5", "ratio-tall", "offset-down"],
          ["span-5", "ratio-tall"],
          ["span-7", "ratio-wide", "offset-down"],
          ["span-6", "ratio-square"],
          ["span-6", "ratio-square"],
        ];
        cards.forEach((card, index) => {
          card.classList.remove("span-5", "span-6", "span-7", "span-8", "offset-down", "ratio-wide", "ratio-tall", "ratio-square");
          if (count === 1) {
            card.classList.add("span-8", "ratio-wide");
            return;
          }
          if (index === count - 1 && count % 2 === 1 && count > 2) {
            card.classList.add("span-7", "ratio-wide");
            return;
          }
          card.classList.add(...pattern[index % pattern.length]);
        });
      }

      function observeReveals(root) {
        const cards = $$(".story-card.reveal", root);
        if (!cards.length) return;
        if (reducedMotion() || !("IntersectionObserver" in window)) {
          cards.forEach((card) => card.classList.add("is-visible"));
          return;
        }
        const observer = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                entry.target.classList.add("is-visible");
                observer.unobserve(entry.target);
              }
            });
          },
          { rootMargin: "0px 0px -36px 0px", threshold: 0.04 }
        );
        cards.forEach((card, index) => {
          card.style.setProperty("--reveal-delay", `${Math.min(index, 4) * 65}ms`);
          observer.observe(card);
        });
        window.setTimeout(() => {
          cards.forEach((card) => card.classList.add("is-visible"));
          observer.disconnect();
        }, 1500);
      }

      function renderFeatured() {
        const host = $("#featured");
        const foot = $("#featured-count");
        if (!host) return;
        const story = posts.find((p) => p.isFeatured) || posts[0];
        if (!story) {
          host.innerHTML = "";
          if (foot) foot.textContent = "00 / 00";
          return;
        }
        const ft = story.featuredTitle || [story.title, ""];
        const tagLabel = data.settings?.storiesSection?.featuredTag || "本期精选 · Editor's Pick";
        host.innerHTML = `
          <article class="feature-card">
            <a class="feature-link" href="#/story/${encodeURIComponent(story.slug)}" aria-label="阅读本期精选《${esc(story.title)}》">
              <div class="feature-media cover">
                ${coverFallbackHTML(story)}
                ${story.image ? `<img src="${esc(safeUrl(story.image))}" alt="${esc(story.imageAlt || story.title)}" fetchpriority="high" decoding="async">` : ""}
                <span class="tag-pill">${esc(tagLabel)}</span>
                ${story.coords ? `<span class="coords">${esc(story.coords)}</span>` : ""}
                <div class="feature-copy">
                  <div class="feature-text">
                    ${story.place ? `<span class="feature-place">${ICON_PIN}${esc(story.place)}</span>` : ""}
                    <h2 class="feature-title">${esc(ft[0])}${ft[1] ? `<br>${esc(ft[1])}` : ""}</h2>
                    <p class="feature-excerpt">${esc(story.deck || story.excerpt)}</p>
                    <div class="feature-meta">${esc(story.date)} · ${esc(story.readTime)}阅读</div>
                  </div>
                  <span class="feature-cta">翻开这篇文章 <span class="cta-circle">${ICON_ARROW_UP_RIGHT}</span></span>
                </div>
              </div>
            </a>
          </article>`;
        if (foot) {
          const footPlace = story.place ? story.place.split(" · ").reverse().join(" · ") : story.category;
          foot.textContent = `${story.num} / ${pad2(posts.length)} —— ${footPlace}`;
        }
        bindCoverFallbacks(host);
      }

      const state = {
        route: { name: "home", slug: null },
        category: "all",
        query: "",
        homeScroll: null,
        intent: null,
        navStack: [],
      };
      let searchTimer = null;

      function updateFavoriteUI() {
        const count = favorites.size();
        const countEl = $("#fav-count");
        if (countEl) {
          countEl.textContent = String(count);
          countEl.classList.toggle("has-items", count > 0);
        }
        $$("[data-save]").forEach((btn) => {
          const story = bySlug.get(btn.dataset.save);
          if (!story) return;
          const saved = favorites.has(story.slug);
          btn.classList.toggle("is-saved", saved);
          btn.setAttribute("aria-pressed", String(saved));
        });
        $$("[data-save-article]").forEach((btn) => {
          const story = bySlug.get(btn.dataset.saveArticle);
          if (!story) return;
          const saved = favorites.has(story.slug);
          btn.classList.toggle("is-saved", saved);
          btn.setAttribute("aria-pressed", String(saved));
          btn.innerHTML = `${ICON_BOOKMARK}<span>${saved ? "已收进收藏" : "收藏本篇"}</span>`;
        });
      }

      function renderStoryGrid() {
        const grid = $("#story-grid");
        const empty = $("#empty-state");
        const line = $("#result-line");
        if (!grid) return;
        const list = Core.filterPosts(posts, state.category, state.query);
        grid.innerHTML = list.map(storyCardHTML).join("");
        applyGridLayout($$(".story-card", grid));
        bindCoverFallbacks(grid);
        observeReveals(grid);
        if (empty) empty.hidden = list.length !== 0;
        grid.hidden = list.length === 0;

        if (line) {
          const q = state.query.trim();
          if (list.length === 0) line.textContent = "没有找到文章 · 换个关键词试试";
          else if (state.category === "all" && !q) line.textContent = `共 ${pad2(list.length)} 篇文章 · 按时间倒序`;
          else {
            const parts = [`找到 ${pad2(list.length)} 篇文章`];
            if (state.category !== "all") {
              const catObj = data.categories.find((c) => c.slug === state.category);
              parts.push(catObj ? catObj.name : state.category);
            }
            if (q) parts.push(`关键词「${q}」`);
            line.textContent = parts.join(" · ");
          }
        }
        updateFavoriteUI();
      }

      function renderFavoritesPage() {
        const listEl = $("#favorites-list");
        const empty = $("#favorites-empty");
        if (!listEl) return;
        const list = posts.filter((p) => favorites.has(p.slug));
        listEl.innerHTML = list.map(storyCardHTML).join("");
        bindCoverFallbacks(listEl);
        observeReveals(listEl);
        listEl.hidden = list.length === 0;
        if (empty) empty.hidden = list.length !== 0;
      }

      function renderArticle(story) {
        const view = $("#article-view");
        if (!view) return;
        const saved = favorites.has(story.slug);
        const related = posts.filter((p) => p.slug !== story.slug).slice(0, 2);
        const tags = (story.tags || []).join("　");
        const authorName = data.settings?.about?.name || "作者";
        const ft = story.featuredTitle || [story.title, ""];
        const hasRail = (story.notes && story.notes.length > 0) || tags;

        view.innerHTML = `
          <div class="container">
            <div class="article-toolbar">
              <a class="back-link" href="#/" data-back>${ICON_ARROW_LEFT}<span>返回目录</span></a>
              <button class="save-label-btn${saved ? " is-saved" : ""}" type="button" data-save-article="${esc(story.slug)}" aria-pressed="${saved}">${ICON_BOOKMARK}<span>${saved ? "已收进收藏" : "收藏本篇"}</span></button>
            </div>

            <header class="article-head">
              <p class="article-kicker"><span class="kicker-rule" aria-hidden="true"></span>${esc(story.category)}${story.place ? `<span class="dot" aria-hidden="true"></span>${esc(story.place)}` : ""}</p>
              <h1 class="article-title" id="article-title">${ft.filter(Boolean).map((line) => `<span class="title-seg">${esc(line)}</span>`).join("")}</h1>
              ${story.deck ? `<p class="article-deck">${esc(story.deck)}</p>` : ""}
              <div class="article-meta">
                <span>${esc(authorName)}</span>
                <span>${esc(story.date)}</span>
                <span>${esc(story.readTime)}阅读</span>
                ${story.place ? `<span>${esc(story.place)}</span>` : ""}
              </div>
            </header>

            ${
              story.image
                ? `<figure class="article-hero">
                    <div class="cover">
                      ${coverFallbackHTML(story)}
                      <img src="${esc(safeUrl(story.image))}" alt="${esc(story.imageAlt || story.title)}" fetchpriority="high" decoding="async">
                    </div>
                    ${story.heroCaption ? `<figcaption>${esc(story.heroCaption)}</figcaption>` : ""}
                  </figure>`
                : ""
            }

            <div class="article-layout"${hasRail ? "" : ' style="grid-template-columns:minmax(0,690px);justify-content:center;"'}>
              ${
                hasRail
                  ? `<aside class="article-rail" aria-label="文章便签">
                      <div class="rail-card">
                        <p class="rail-title">Field Notes / 便签</p>
                        ${
                          story.notes && story.notes.length
                            ? `<dl class="rail-facts">${story.notes.map((n) => `<div><dt>${esc(n.label)}</dt><dd>${esc(n.value)}</dd></div>`).join("")}</dl>`
                            : ""
                        }
                        ${tags ? `<p class="rail-tags">${esc(tags)}</p>` : ""}
                      </div>
                    </aside>`
                  : ""
              }
              <div class="article-body">
                ${renderMarkdown(story.contentMd)}
              </div>
            </div>

            <div class="article-end">
              <p class="article-signature">— ${esc(authorName)}</p>
              <button class="save-label-btn${saved ? " is-saved" : ""}" type="button" data-save-article="${esc(story.slug)}" aria-pressed="${saved}">${ICON_BOOKMARK}<span>${saved ? "已收进收藏" : "收藏本篇"}</span></button>
            </div>

            ${
              related.length
                ? `<section class="related" aria-labelledby="related-title">
                    <div class="related-head">
                      <h2 id="related-title">继续阅读</h2>
                      <a href="#/" data-nav-home data-scroll-target="stories">全部文章 →</a>
                    </div>
                    <div class="related-grid">
                      ${related
                        .map(
                          (item) => `
                        <article class="mini-card">
                          <a href="#/story/${encodeURIComponent(item.slug)}" aria-label="阅读《${esc(item.title)}》">
                            <div class="cover">
                              ${coverFallbackHTML(item)}
                              ${item.image ? `<img src="${esc(safeUrl(item.image))}" alt="${esc(item.imageAlt || item.title)}" loading="lazy" decoding="async">` : ""}
                            </div>
                            <p class="mini-meta">${esc(item.place || item.category)} · ${esc(item.readTime)}阅读</p>
                            <h3 class="mini-title">${esc(item.title)}</h3>
                          </a>
                        </article>`
                        )
                        .join("")}
                    </div>
                  </section>`
                : ""
            }
          </div>`;
        bindCoverFallbacks(view);
      }

      function showView(name) {
        ["home", "article", "favorites"].forEach((v) => {
          const el = document.getElementById(`${v}-view`);
          if (el) el.hidden = v !== name;
        });
      }

      function updateReadingProgress() {
        const bar = $("#reading-progress");
        if (!bar) return;
        if (state.route.name !== "story") {
          bar.hidden = true;
          return;
        }
        bar.hidden = false;
        const span = bar.firstElementChild;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
        if (span) span.style.width = `${(progress * 100).toFixed(2)}%`;
      }

      function renderRoute() {
        const previous = state.route;
        let route = Core.parseRoute(bySlug);
        if (route.invalid) {
          window.history.replaceState(null, "", "#/");
          route = { name: "home", slug: null };
        }
        if (previous.name === "home" && route.name !== "home") {
          state.homeScroll = window.scrollY;
        }
        state.route = route;
        document.title =
          route.name === "story" && bySlug.get(route.slug)
            ? `${bySlug.get(route.slug).title} — ${HOME_TITLE}`
            : route.name === "favorites"
            ? `我的收藏 — ${HOME_TITLE}`
            : HOME_TITLE;

        const favLink = $(".main-nav [data-route-favorites]");
        if (favLink) favLink.classList.toggle("is-active", route.name === "favorites");

        if (route.name === "story") {
          const story = bySlug.get(route.slug);
          renderArticle(story);
          showView("article");
          updateFavoriteUI();
          jumpTo(0);
          updateReadingProgress();
          return;
        }

        if (route.name === "favorites") {
          renderFavoritesPage();
          showView("favorites");
          updateFavoriteUI();
          jumpTo(0);
          updateReadingProgress();
          return;
        }

        showView("home");
        updateReadingProgress();
        const intent = state.intent;
        state.intent = null;

        window.requestAnimationFrame(() => {
          if (intent && intent.type === "scroll") scrollToSection(intent.target);
          else if (intent && intent.type === "home-top") jumpTo(0);
          else if (previous.name !== "home" && state.homeScroll !== null) jumpTo(state.homeScroll);
        });
      }

      renderFeatured();
      renderStoryGrid();
      renderFavoritesPage();
      updateFavoriteUI();

      // Filters
      $$(".filter-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (state.category === btn.dataset.category) return;
          state.category = btn.dataset.category;
          $$(".filter-btn").forEach((b) => {
            const active = b.dataset.category === state.category;
            b.classList.toggle("is-active", active);
            b.setAttribute("aria-pressed", String(active));
          });
          renderStoryGrid();
        });
      });

      // Search
      const searchInput = $("#search-input");
      const searchClear = $("#search-clear");
      const emptyReset = $("#empty-reset");
      if (searchInput) {
        searchInput.addEventListener("input", () => {
          state.query = searchInput.value;
          if (searchClear) searchClear.hidden = !searchInput.value;
          window.clearTimeout(searchTimer);
          searchTimer = window.setTimeout(renderStoryGrid, 120);
        });
      }
      if (searchClear) {
        searchClear.addEventListener("click", () => {
          searchInput.value = "";
          state.query = "";
          searchClear.hidden = true;
          renderStoryGrid();
        });
      }
      if (emptyReset) {
        emptyReset.addEventListener("click", () => {
          state.category = "all";
          state.query = "";
          if (searchInput) searchInput.value = "";
          if (searchClear) searchClear.hidden = true;
          $$(".filter-btn").forEach((b) => {
            const active = b.dataset.category === "all";
            b.classList.toggle("is-active", active);
            b.setAttribute("aria-pressed", String(active));
          });
          renderStoryGrid();
        });
      }

      document.addEventListener("click", (event) => {
        const saveBtn = event.target.closest("[data-save], [data-save-article]");
        if (saveBtn) {
          event.preventDefault();
          const slug = saveBtn.dataset.save || saveBtn.dataset.saveArticle;
          if (slug) {
            const added = favorites.toggle(slug);
            updateFavoriteUI();
            showToast(added ? "已收进我的收藏" : "已从收藏里移除");
            if (state.route.name === "favorites") renderFavoritesPage();
          }
          return;
        }
        const back = event.target.closest("[data-back]");
        if (back) {
          event.preventDefault();
          state.intent = { type: "restore" };
          window.location.hash = "#/";
          return;
        }
        const scrollLink = event.target.closest("[data-scroll-target]");
        if (scrollLink) {
          event.preventDefault();
          const target = scrollLink.dataset.scrollTarget;
          if (state.route.name === "home") scrollToSection(target);
          else {
            state.intent = { type: "scroll", target };
            window.location.hash = "#/";
          }
          return;
        }
        const homeLink = event.target.closest("[data-route-home]");
        if (homeLink) {
          if (state.route.name === "home") {
            event.preventDefault();
            jumpTo(0);
          } else {
            state.intent = { type: "home-top" };
          }
          return;
        }
        const goStories = event.target.closest("[data-go-stories]");
        if (goStories) {
          event.preventDefault();
          if (state.route.name === "home") scrollToSection("stories");
          else {
            state.intent = { type: "scroll", target: "stories" };
            window.location.hash = "#/";
          }
        }
      });

      window.addEventListener("hashchange", renderRoute);
      window.addEventListener("scroll", updateReadingProgress, { passive: true });
      window.addEventListener("resize", updateReadingProgress);
      window.addEventListener("storage", (e) => {
        if (e.key === Core.FAV_KEY) {
          favorites.reloadFromStorage();
          updateFavoriteUI();
          if (state.route.name === "favorites") renderFavoritesPage();
        }
      });

      renderRoute();
    })
    .catch((err) => {
      document.getElementById("blog-root").innerHTML = `<p style="padding:48px;text-align:center;">加载失败：${esc(err.message)}</p>`;
    });
})();
