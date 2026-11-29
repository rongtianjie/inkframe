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
      const HOME_TITLE = site.title || "Personal Blog";

      const state = { category: "all", query: "", route: { name: "home", slug: null } };

      const root = document.getElementById("blog-root");
      const featured = posts.find((p) => p.isFeatured) || posts[0];

      const avatarHTML = about.avatarUrl
        ? `<img class="m-avatar" src="${esc(safeUrl(about.avatarUrl))}" alt="${esc(about.name)}">`
        : `<span class="m-avatar-stamp">${esc(about.stamp || (about.name || "写").slice(0, 1))}</span>`;

      root.innerHTML = `
        <div class="m-progress" id="m-progress" hidden><span></span></div>
        <header class="m-header">
          <div class="m-container m-header-inner">
            <a class="m-brand" href="${esc(Core.blogHref("/"))}">
              <span>${esc(site.brandName || "Blog")}${esc(site.brandDot ?? ".")}</span>
              ${site.brandSub ? `<span class="m-brand-sub">${esc(site.brandSub)}</span>` : ""}
            </a>
            <nav class="m-nav">
              <a href="${esc(Core.blogHref("/"))}" data-nav="home">文章</a>
              <a href="${esc(Core.blogHref("/"))}" data-scroll="m-about">关于</a>
              <a href="${esc(Core.blogHref("/favorites"))}" data-nav="favorites">收藏<span class="m-fav-badge" id="fav-count">0</span></a>
            </nav>
          </div>
        </header>

        <main class="m-container">
          <section id="m-home">
            <div class="m-hero">
              <p class="m-kicker">${esc(hero.kicker || "Journal")}</p>
              <h1>${esc(hero.titleLine1 || "")}${esc(hero.titleLine2 || "")}</h1>
              <p class="m-hero-desc">${nl2br(hero.asideText || "")}</p>
              ${
                featured
                  ? `<a class="m-featured" href="${esc(Core.blogHref(`/story/${encodeURIComponent(featured.slug)}`))}">
                      <div>
                        <span class="m-featured-badge">置顶推荐 · ${esc(featured.date)}</span>
                        <h2>${esc(featured.title)}</h2>
                        <p>${esc(featured.deck || featured.excerpt)}</p>
                      </div>
                      ${featured.image ? `<img class="m-featured-thumb" src="${esc(safeUrl(featured.image))}" alt="${esc(featured.title)}">` : ""}
                    </a>`
                  : ""
              }
            </div>

            <div class="m-toolbar">
              <div class="m-filters" id="m-filters">
                <button class="m-filter is-active" type="button" data-cat="all">全部 (${posts.length})</button>
                ${categories
                  .map((c) => {
                    const cnt = posts.filter((p) => p.categorySlug === c.slug || p.category === c.name).length;
                    return `<button class="m-filter" type="button" data-cat="${esc(c.slug)}">${esc(c.name)} (${cnt})</button>`;
                  })
                  .join("")}
              </div>
              <input class="m-search" id="m-search" type="search" placeholder="搜索标题、正文或标签">
            </div>

            <ul class="m-list" id="m-list"></ul>
            <div class="m-empty" id="m-empty" hidden>没有找到匹配的文章</div>

            <section class="m-about" id="m-about">
              <div class="m-about-top">
                ${avatarHTML}
                <div>
                  <h2>${esc(about.name || "")}</h2>
                  <p class="m-about-role">${esc(about.role || "")}</p>
                </div>
              </div>
              <div class="m-about-body">
                ${about.lead ? `<p><strong>${nl2br(about.lead)}</strong></p>` : ""}
                ${(about.paragraphs || []).filter(Boolean).map((p) => `<p>${nl2br(p)}</p>`).join("")}
              </div>
              <div class="m-facts">
                ${(about.facts || [])
                  .filter((f) => f && f.label && f.value)
                  .map((f) => `<span><strong>${esc(f.label)}</strong>${esc(f.value)}</span>`)
                  .join("")}
              </div>
              ${
                Array.isArray(about.socialLinks) && about.socialLinks.length
                  ? `<div class="m-social">${about.socialLinks
                      .filter((s) => s && s.label && safeUrl(s.url))
                      .map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`)
                      .join("")}</div>`
                  : ""
              }
            </section>
          </section>

          <section id="m-article" class="m-article" hidden></section>

          <section id="m-favorites" class="m-article" hidden>
            <div class="m-article-top">
              <a class="m-back" href="${esc(Core.blogHref("/"))}">← 返回文章列表</a>
            </div>
            <h1 class="m-article-title">我的收藏</h1>
            <p class="m-hero-desc" style="margin-bottom:24px;">收藏记录保存在当前浏览器的本地存储中。</p>
            <ul class="m-list" id="m-fav-list"></ul>
            <div class="m-empty" id="m-fav-empty" hidden>暂无收藏文章</div>
          </section>

          <footer class="m-footer">
            <span>${esc(footer.copyright || "")}</span>
            <span>${esc(footer.tagline || "")}</span>
          </footer>
        </main>
        <div class="m-toast" id="toast"></div>
      `;

      function itemHTML(post) {
        const saved = favorites.has(post.slug);
        return `
          <li class="m-item">
            <div class="m-item-main">
              <div class="m-item-meta">
                <span>${esc(post.date)}</span>
                <span class="m-item-cat">${esc(post.category)}</span>
                ${post.place ? `<span>${esc(post.place)}</span>` : ""}
                <span>${esc(post.readTime)}阅读</span>
              </div>
              <a href="${esc(Core.blogHref(`/story/${encodeURIComponent(post.slug)}`))}">
                <h3 class="m-item-title">${esc(post.title)}</h3>
                <p class="m-item-excerpt">${esc(post.excerpt || post.deck)}</p>
              </a>
            </div>
            <button class="m-save-btn${saved ? " is-saved" : ""}" type="button" data-save="${esc(post.slug)}">${saved ? "已收藏" : "收藏"}</button>
          </li>`;
      }

      function renderList() {
        const list = Core.filterPosts(posts, state.category, state.query);
        const ul = document.getElementById("m-list");
        const empty = document.getElementById("m-empty");
        ul.innerHTML = list.map(itemHTML).join("");
        ul.hidden = list.length === 0;
        empty.hidden = list.length !== 0;
      }

      function renderFavs() {
        const list = posts.filter((p) => favorites.has(p.slug));
        const ul = document.getElementById("m-fav-list");
        const empty = document.getElementById("m-fav-empty");
        ul.innerHTML = list.map(itemHTML).join("");
        ul.hidden = list.length === 0;
        empty.hidden = list.length !== 0;
      }

      function renderArticle(post) {
        const saved = favorites.has(post.slug);
        const el = document.getElementById("m-article");
        el.innerHTML = `
          <div class="m-article-top">
            <a class="m-back" href="${esc(Core.blogHref("/"))}">← 返回文章列表</a>
            <button class="m-save-btn${saved ? " is-saved" : ""}" type="button" data-save="${esc(post.slug)}">${saved ? "已收藏" : "收藏本篇"}</button>
          </div>
          <h1 class="m-article-title">${esc(post.title)}</h1>
          ${post.deck ? `<p class="m-article-deck">${esc(post.deck)}</p>` : ""}
          <div class="m-article-meta">
            <span>${esc(about.name || "作者")}</span>
            <span>${esc(post.date)}</span>
            <span>${esc(post.category)}</span>
            ${post.place ? `<span>${esc(post.place)}</span>` : ""}
            <span>${esc(post.readTime)}阅读</span>
          </div>
          ${
            post.image
              ? `<figure class="m-hero-img">
                  <img src="${esc(safeUrl(post.image))}" alt="${esc(post.imageAlt || post.title)}">
                  ${post.heroCaption ? `<figcaption>${esc(post.heroCaption)}</figcaption>` : ""}
                </figure>`
              : ""
          }
          ${
            post.notes && post.notes.length
              ? `<div class="m-notes-box">
                  <h4>便签笔记</h4>
                  <dl>${post.notes.map((n) => `<div><dt>${esc(n.label)}</dt><dd>${esc(n.value)}</dd></div>`).join("")}</dl>
                </div>`
              : ""
          }
          <div class="m-prose">${renderMarkdown(post.contentMd)}</div>
        `;
      }

      function updateFavCount() {
        document.getElementById("fav-count").textContent = String(favorites.size());
      }

      function updateProgress() {
        const bar = document.getElementById("m-progress");
        if (state.route.name !== "story") {
          bar.hidden = true;
          return;
        }
        bar.hidden = false;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
        bar.firstElementChild.style.width = `${pct.toFixed(2)}%`;
      }

      function renderRoute() {
        let route = Core.parseRoute(bySlug);
        if (route.invalid) {
          window.history.replaceState(null, "", Core.blogHref("/"));
          route = { name: "home", slug: null };
        }
        state.route = route;

        const homeEl = document.getElementById("m-home");
        const artEl = document.getElementById("m-article");
        const favEl = document.getElementById("m-favorites");

        homeEl.hidden = route.name !== "home";
        artEl.hidden = route.name !== "story";
        favEl.hidden = route.name !== "favorites";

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
        updateProgress();
      }

      const syncFilters = Core.bindPostFilters({
        state, categories,
        buttons: document.querySelectorAll(".m-filter"),
        input: document.getElementById("m-search"),
        render: renderList,
      });
      updateFavCount();
      renderRoute();

      document.addEventListener("click", (e) => {
        const saveBtn = e.target.closest("[data-save]");
        if (saveBtn) {
          const slug = saveBtn.dataset.save;
          const added = favorites.toggle(slug);
          updateFavCount();
          renderList();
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
      window.addEventListener("scroll", updateProgress, { passive: true });
    })
    .catch((err) => {
      document.getElementById("blog-root").innerHTML = `<p style="padding:48px;text-align:center;">加载失败：${esc(err.message)}</p>`;
    });
})();
