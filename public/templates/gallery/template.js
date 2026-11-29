(function () {
  "use strict";

  const Core = window.BlogCore;
  const { esc, nl2br, safeUrl, renderMarkdown } = Core;

  Core.loadBootData()
    .then((data) => {
      const posts = data.posts || [];
      const categories = data.categories || [];
      const settings = data.settings || {};
      const site = settings.site || {};
      const hero = settings.hero || {};
      const about = settings.about || {};
      const footer = settings.footer || {};
      const bySlug = new Map(posts.map((p) => [p.slug, p]));
      const favorites = Core.createFavoritesStore(posts);
      const showToast = Core.createToast("#toast");
      const HOME_TITLE = site.title || "Gallery Blog";
      const featured = posts.find((p) => p.isFeatured) || posts[0];

      const state = { category: "all", query: "", route: { name: "home", slug: null } };

      const avatarHTML = about.avatarUrl
        ? `<img class="g-avatar" src="${esc(safeUrl(about.avatarUrl))}" alt="${esc(about.name)}">`
        : `<span class="g-stamp">${esc(about.stamp || (about.name || "野").slice(0, 1))}</span>`;

      document.getElementById("blog-root").innerHTML = `
        <header class="g-header">
          <div class="g-container g-header-inner">
            <a class="g-brand" href="${esc(Core.blogHref("/"))}">
              <span>${esc(site.brandName || "Field Notes")}${esc(site.brandDot ?? ".")}</span>
              ${site.brandSub ? `<span class="g-brand-pill">${esc(site.brandSub)}</span>` : ""}
            </a>
            <nav class="g-nav">
              <a href="${esc(Core.blogHref("/"))}">画廊</a>
              <a href="${esc(Core.blogHref("/"))}" data-scroll="g-about">关于</a>
              <a href="${esc(Core.blogHref("/favorites"))}">收藏<span class="g-fav-count" id="fav-count">0</span></a>
            </nav>
          </div>
        </header>

        <main class="g-container">
          <section id="g-home">
            <div class="g-hero">
              <div class="g-hero-card">
                <div class="g-hero-media">
                  ${
                    featured && featured.image
                      ? `<img src="${esc(safeUrl(featured.image))}" alt="${esc(featured.title)}">`
                      : `<div class="g-card-placeholder">${esc(site.brandSub || "Gallery")}</div>`
                  }
                </div>
                <div class="g-hero-copy">
                  <div>
                    <p class="g-kicker">${esc(hero.kicker || "Visual Journal")}</p>
                    <h1 class="g-hero-title">${esc(hero.titleLine1 || "")}${esc(hero.titleLine2 || "")}</h1>
                    <p class="g-hero-sub">${nl2br(hero.asideText || "")}</p>
                  </div>
                  ${
                    featured
                      ? `<div class="g-hero-featured">
                          <span class="g-hero-featured-label">精选展览 · ${esc(featured.place || featured.category)}</span>
                          <h2>${esc(featured.title)}</h2>
                          <p>${esc(featured.deck || featured.excerpt)}</p>
                          <a class="g-btn" href="${esc(Core.blogHref(`/story/${encodeURIComponent(featured.slug)}`))}">进入阅读 →</a>
                        </div>`
                      : ""
                  }
                </div>
              </div>
            </div>

            <div class="g-toolbar">
              <div class="g-filters" id="g-filters">
                <button class="g-filter is-active" type="button" data-cat="all">全部 (${posts.length})</button>
                ${categories
                  .map((c) => {
                    const cnt = posts.filter((p) => p.categorySlug === c.slug || p.category === c.name).length;
                    return `<button class="g-filter" type="button" data-cat="${esc(c.slug)}">${esc(c.name)} (${cnt})</button>`;
                  })
                  .join("")}
              </div>
              <input class="g-search" id="g-search" type="search" placeholder="搜索标题、正文或标签">
            </div>

            <div class="g-grid" id="g-grid"></div>
            <div class="g-empty" id="g-empty" hidden>暂无匹配的图文内容</div>

            <section class="g-about" id="g-about">
              <div>
                <p class="g-kicker">${esc(about.kicker || "Photographer & Writer")}</p>
                <h2>${esc(about.title || "关于作者")}</h2>
                ${about.lead ? `<p style="color:var(--g-ink);font-weight:500;">${nl2br(about.lead)}</p>` : ""}
                ${(about.paragraphs || []).filter(Boolean).map((p) => `<p>${nl2br(p)}</p>`).join("")}
                ${
                  Array.isArray(about.socialLinks) && about.socialLinks.length
                    ? `<div class="g-social">${about.socialLinks
                        .filter((s) => s && s.label && safeUrl(s.url))
                        .map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`)
                        .join("")}</div>`
                    : ""
                }
              </div>
              <div class="g-author-panel">
                <div class="g-author-head">
                  ${avatarHTML}
                  <div>
                    <strong>${esc(about.name || "")}</strong>
                    <div style="font-size:13px;color:var(--g-muted);">${esc(about.role || "")}</div>
                  </div>
                </div>
                <dl class="g-facts">
                  ${(about.facts || [])
                    .filter((f) => f && f.label && f.value)
                    .map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`)
                    .join("")}
                </dl>
              </div>
            </section>
          </section>

          <section id="g-article" hidden></section>

          <section id="g-favorites" style="padding:36px 0;" hidden>
            <div style="margin-bottom:24px;">
              <a href="${esc(Core.blogHref("/"))}" style="color:var(--g-muted);font-size:14px;">← 返回画廊</a>
              <h1 style="margin:10px 0 6px;font-family:var(--g-serif);">我的收藏</h1>
            </div>
            <div class="g-grid" id="g-fav-grid"></div>
            <div class="g-empty" id="g-fav-empty" hidden>还没有收藏任何作品</div>
          </section>

          <footer class="g-footer">
            <span>${esc(footer.copyright || "")}</span>
            <span>${esc(footer.tagline || "")}</span>
          </footer>
        </main>
        <div class="g-toast" id="toast"></div>
      `;

      function cardHTML(post) {
        const saved = favorites.has(post.slug);
        return `
          <article class="g-card">
            <a href="${esc(Core.blogHref(`/story/${encodeURIComponent(post.slug)}`))}">
              <div class="g-card-media">
                ${
                  post.image
                    ? `<img src="${esc(safeUrl(post.image))}" alt="${esc(post.imageAlt || post.title)}" loading="lazy">`
                    : `<div class="g-card-placeholder">${esc(post.placeChar || post.category)}</div>`
                }
              </div>
            </a>
            <div class="g-card-body">
              <div class="g-card-top">
                <span class="g-cat-pill">${esc(post.category)}</span>
                <span>${esc(post.place || post.date)}</span>
              </div>
              <a href="${esc(Core.blogHref(`/story/${encodeURIComponent(post.slug)}`))}">
                <h3 class="g-card-title">${esc(post.title)}</h3>
                <p class="g-card-excerpt">${esc(post.excerpt || post.deck)}</p>
              </a>
              <div class="g-card-foot">
                <span>${esc(post.date)} · ${esc(post.readTime)}</span>
                <button class="g-save-btn${saved ? " is-saved" : ""}" type="button" data-save="${esc(post.slug)}">${saved ? "已收藏" : "收藏"}</button>
              </div>
            </div>
          </article>`;
      }

      function renderGrid() {
        const list = Core.filterPosts(posts, state.category, state.query);
        const grid = document.getElementById("g-grid");
        const empty = document.getElementById("g-empty");
        grid.innerHTML = list.map(cardHTML).join("");
        grid.hidden = list.length === 0;
        empty.hidden = list.length !== 0;
      }

      function renderFavs() {
        const list = posts.filter((p) => favorites.has(p.slug));
        const grid = document.getElementById("g-fav-grid");
        const empty = document.getElementById("g-fav-empty");
        grid.innerHTML = list.map(cardHTML).join("");
        grid.hidden = list.length === 0;
        empty.hidden = list.length !== 0;
      }

      function renderArticle(post) {
        const saved = favorites.has(post.slug);
        document.getElementById("g-article").innerHTML = `
          <article class="g-article">
            <div class="g-article-top">
              <a href="${esc(Core.blogHref("/"))}" style="color:var(--g-muted);font-size:14px;">← 返回画廊</a>
              <button class="g-save-btn${saved ? " is-saved" : ""}" type="button" data-save="${esc(post.slug)}">${saved ? "已收藏" : "收藏本篇"}</button>
            </div>
            <span class="g-cat-pill">${esc(post.category)}</span>
            <h1>${esc(post.title)}</h1>
            ${post.deck ? `<p style="font-size:17px;color:var(--g-muted);margin:0 0 14px;">${esc(post.deck)}</p>` : ""}
            <div class="g-article-meta">
              <span>${esc(about.name || "作者")}</span>
              <span>${esc(post.date)}</span>
              ${post.place ? `<span>${esc(post.place)}</span>` : ""}
              <span>${esc(post.readTime)}阅读</span>
            </div>
            ${
              post.image
                ? `<figure class="g-article-cover">
                    <img src="${esc(safeUrl(post.image))}" alt="${esc(post.imageAlt || post.title)}">
                    ${post.heroCaption ? `<figcaption>${esc(post.heroCaption)}</figcaption>` : ""}
                  </figure>`
                : ""
            }
            <div class="g-prose">${renderMarkdown(post.contentMd)}</div>
          </article>
        `;
      }

      function updateFavCount() {
        document.getElementById("fav-count").textContent = String(favorites.size());
      }

      function renderRoute() {
        let route = Core.parseRoute(bySlug);
        if (route.invalid) {
          window.history.replaceState(null, "", Core.blogHref("/"));
          route = { name: "home", slug: null };
        }
        state.route = route;
        document.getElementById("g-home").hidden = route.name !== "home";
        document.getElementById("g-article").hidden = route.name !== "story";
        document.getElementById("g-favorites").hidden = route.name !== "favorites";

        if (route.name === "story") {
          const post = bySlug.get(route.slug);
          document.title = `${post.title} — ${HOME_TITLE}`;
          renderArticle(post);
          window.scrollTo(0, 0);
        } else if (route.name === "favorites") {
          document.title = `我的收藏 — ${HOME_TITLE}`;
          renderFavs();
          window.scrollTo(0, 0);
        } else {
          document.title = HOME_TITLE;
          syncFilters();
        }
      }

      const syncFilters = Core.bindPostFilters({
        state, categories,
        buttons: document.querySelectorAll(".g-filter"),
        input: document.getElementById("g-search"),
        render: renderGrid,
      });
      updateFavCount();
      renderRoute();

      document.addEventListener("click", (e) => {
        const saveBtn = e.target.closest("[data-save]");
        if (saveBtn) {
          const slug = saveBtn.dataset.save;
          const added = favorites.toggle(slug);
          updateFavCount();
          renderGrid();
          if (state.route.name === "favorites") renderFavs();
          if (state.route.name === "story") renderArticle(bySlug.get(state.route.slug));
          showToast(added ? "已收进我的收藏" : "已取消收藏");
          return;
        }
        const scrollLink = e.target.closest("[data-scroll]");
        if (scrollLink) {
          e.preventDefault();
          const targetId = scrollLink.dataset.scroll;
          if (state.route.name !== "home") {
            window.history.pushState(null, "", Core.blogHref("/"));
            renderRoute();
            setTimeout(() => document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth" }), 60);
          } else {
            document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth" });
          }
        }
      });

      window.addEventListener("click", (event) => Core.handleBlogLink(event, bySlug, renderRoute));
      window.addEventListener("popstate", renderRoute);
      window.addEventListener("hashchange", renderRoute);
    })
    .catch((err) => {
      document.getElementById("blog-root").innerHTML = `<p style="padding:48px;text-align:center;">加载失败：${esc(err.message)}</p>`;
    });
})();
