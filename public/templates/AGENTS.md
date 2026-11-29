# Field Notes 前台模板开发规范（AI Agent 指引）

本目录存放所有前台博客主题模板。任何新增主题都应遵循本规范，确保模板**即插即用、零构建依赖、跨后台配置兼容、安全无 XSS 风险**。

---

## 1. 目录结构与自动发现机制

每个主题模板独占一个子目录 `public/templates/<template-id>/`，必须包含以下 3 个文件：

```text
public/templates/<template-id>/
├── manifest.json   # 模板元信息（用于服务端自动发现与后台展示）
├── template.css    # 模板完整样式
└── template.js     # 模板渲染与交互逻辑
```

### 目录命名与加载规则

- **`<template-id>` 合法字符**：必须匹配 `^[a-z0-9][a-z0-9-]*$`（小写字母、数字、连字符，如 `dark-journal`、`serif-zine`）。
- **自动扫描机制**：服务端（`src/utils/templates.js`）会在每次请求时动态扫描 `public/templates/*/manifest.json`。
  - 只有同时满足以下条件的目录才会被自动注册：
    1. 目录名符合 `^[a-z0-9][a-z0-9-]*$`（以下划线开头的目录如 `_draft` 会被自动忽略）。
    2. `manifest.json`、`template.css`、`template.js` 三个文件均存在且 `manifest.json` 为合法 JSON 对象。
    3. 若 `manifest.json` 中填写了 `id`，则必须与目录名 `<template-id>` 完全一致。
- **无需改代码注册**：新模板就位后，后台「主题模板」列表、`/api/site`、预览链接（`/?preview_template=<id>`）以及 MCP/CLI（`switch_template` / `template`）会自动识别，**不需要修改服务端路由或 CLI 白名单**。

---

## 2. `manifest.json` 规范

`manifest.json` 用于向管理后台「主题模板切换」页和 API 提供模板元数据与预览色卡：

```json
{
  "id": "dark-journal",
  "name": "暗夜手札风",
  "englishName": "Nocturne Journal",
  "description": "深炭底色与琥珀点缀的夜间长文阅读体验，适合深夜随笔与技术复盘。",
  "accent": "#d97706",
  "bg": "#141413",
  "order": 40
}
```

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `id` | 是 | `string` | 必须与所在目录名完全一致，匹配 `^[a-z0-9][a-z0-9-]*$` |
| `name` | 是 | `string` | 后台模板卡片展示的中文名称 |
| `englishName` | 是 | `string` | 后台模板卡片展示的英文副标题 |
| `description` | 是 | `string` | 1~2 句简要风格与适用场景描述 |
| `accent` | 是 | `string` | 主强调色（CSS 颜色值），用于后台色卡文字与配色预览 |
| `bg` | 是 | `string` | 主背景色（CSS 颜色值），用于后台色卡背景预览 |
| `order` | 否 | `number` | 排序权重（升序，默认 `100`；内置模板为 `10`/`20`/`30`，新增建议 `>= 40`） |

---

## 3. 运行时注入与 `window.BlogCore` 契约

前台入口固定为 `public/index.html`，由服务端 `src/routes/pages.js` 注入并按以下顺序加载：

1. `<html lang="zh-CN" data-template="<template-id>">`
2. `<link rel="stylesheet" href="/templates/<template-id>/template.css">`
3. `<div id="blog-root"></div>`（模板 JS 的唯一挂载根节点）
4. `/vendor/marked.js`（Marked v15 UMD）
5. `/vendor/purify.js`（DOMPurify v3）
6. `/shared/blog-core.js`（挂载全局 `window.BlogCore`）
7. `<script>window.__BLOG_BOOT__ = ...;</script>`（服务端直出首屏数据）
8. `<script src="/templates/<template-id>/template.js" defer></script>`

### 必须复用 `window.BlogCore` 工具集

禁止在模板内重复实现 HTML 转义、Markdown 解析、收藏持久化或文章过滤。`window.BlogCore` 提供以下方法：

| API | 签名 / 作用 |
| --- | --- |
| `Core.loadBootData()` | `Promise<SiteData>`；优先返回 `window.__BLOG_BOOT__`，否则请求 `/api/site` |
| `Core.esc(value)` | 对所有插入 HTML 的纯文本进行实体转义（`& < > " '`） |
| `Core.nl2br(value)` | 先 `esc()` 再将 `\n` 转为 `<br>`，用于多行纯文本字段 |
| `Core.pad2(n)` | 两位数字补零，如 `01`、`06` |
| `Core.safeUrl(url)` | 校验并过滤 URL，仅放行 `/...`、`#...`、`http:`、`https:`、`mailto:`，拦截 `javascript:` 等危险协议 |
| `Core.renderMarkdown(mdText)` | 使用 `marked`（GFM）+ `DOMPurify` 安全渲染 Markdown；自动将独立段落图片升级为 `<figure><div class="cover"><img loading="lazy" decoding="async"></div><figcaption>...</figcaption></figure>`，并为外链添加 `target="_blank" rel="noopener noreferrer"` |
| `Core.createFavoritesStore(posts)` | 基于 `localStorage`（键名 `Core.FAV_KEY`）创建收藏状态库，提供 `has(slug)`、`size()`、`toggle(slug)`、`reloadFromStorage()` |
| `Core.parseRoute(bySlug)` | 解析 `#/story/:slug`、`#/favorites` 以及服务端直出路径 `/story/:slug`、`/favorites`，返回 `{ name: "home" \| "story" \| "favorites", slug, invalid? }` |
| `Core.filterPosts(posts, categorySlug, query)` | 按分类（`"all"` 或 `categorySlug`）和关键词（匹配 `title`、`deck`、`excerpt`、`place`、`category`、`keywords`、`tags`、`contentMd`）过滤文章 |
| `Core.createToast(selector)` | 返回 `showToast(msg)`，对指定元素切换 `.is-visible` 类并在 2.2s 后自动隐藏 |

---

## 4. `loadBootData()` 数据结构契约

```js
const data = await Core.loadBootData();
// data = { activeTemplate, templates, settings, categories, posts }
```

### 4.1 `data.settings`（后台「主页信息编辑」全量配置）

- `settings.site`: `{ brandName, brandDot, brandSub, title, description, themeColor, favicon }`
- `settings.hero`: `{ kicker, titleLine1, titleLine2, asideText, issueNo, issueDate, footEn }`
- `settings.storiesSection`: `{ kicker, title, description, featuredTag }`
- `settings.about`: `{ kicker, title, name, role, stamp, avatarUrl, lead, paragraphs: string[], signature, meta, quote, facts: [{ label, value }], socialLinks: [{ label, url }] }`
- `settings.closing`: `{ quote, cite }`
- `settings.footer`: `{ description, issue, creditsTitle, creditsBody, creditsLinks, copyright, tagline }`

### 4.2 `data.categories`

数组项：`{ id, name, slug, sort_order, post_count }`。注意计数与筛选应结合当前 `posts` 计算，以确保草稿预览时数字准确。

### 4.3 `data.posts`

已按 `isFeatured DESC, publishedAt DESC, id DESC` 排序，数组项字段如下：

- **基础字段**：`id`, `slug`, `num`（如 `"01"`）, `title`, `deck`, `excerpt`, `contentMd`, `status`, `isFeatured`, `publishedAt`, `updatedAt`, `date`（格式化如 `"2026.08.28"`）, `readTime`（如 `"5 分钟"`）
- **分类与标签**：`categoryId`, `category`, `categorySlug`, `tags`（`string[]`）
- **手记/地点扩展**：`featuredTitle`（`[line1, line2]` 数组）, `place`, `placeChar`, `coords`, `notes`（`[{ label, value }]`）, `keywords`
- **封面图**：`image`, `imageAlt`, `heroCaption`

---

## 5. 功能规范：必选核心能力 vs. 按风格可选能力

### 5.1 必选核心能力（MUST）

每个模板**必须**完整实现以下功能，缺少任何一项均视为不合规范：

1. **三视图切换**：
   - **首页视图**：品牌导航、Hero 导语区、精选置顶文章（`posts.find(p => p.isFeatured) || posts[0]`）、分类筛选器（含 `all` 全部）、实时关键词搜索、文章列表/卡片、关于作者区块、页脚。
   - **文章详情视图**：返回首页按钮、收藏按钮及状态联动、文章元信息（作者/日期/分类/阅读时长/可选地点）、封面图（若存在）、`Core.renderMarkdown(post.contentMd)` 正文渲染区、切换文章时滚动回顶部、动态更新 `document.title`。
   - **我的收藏视图**：通过 `Core.createFavoritesStore(posts)` 展示已收藏文章、支持在列表/详情/收藏页任意位置切换收藏并实时更新导航栏收藏计数徽标、无收藏时的空状态提示（并引导回到首页文章区）。
2. **路由与预览兼容**：
   - 公开文章和收藏使用 `Core.blogHref("/story/<slug>")` 和 `Core.blogHref("/favorites")` 生成地址，URL 插值时继续转义。此函数会保留预览和文章筛选所需的查询参数。
   - 使用 `Core.parseRoute(bySlug)` 响应初始加载和旧 hash 链接。如果模板通过 `history.pushState` 切换视图，随后主动渲染，并在 `popstate` 时恢复视图。
   - 可将普通同站点击交给 `Core.handleBlogLink(event, bySlug, renderRoute)`，在地址更新时保留当前筛选和列表状态。新标签页、直接访问及刷新仍会走页面路由。
   - 返回首页应使用 `Core.blogHref("/")`。直接访问不存在的文章由服务端返回 404，旧的无效 hash 链接可在模板内返回首页。
   - 后台主题 iframe 和签名预览应正常渲染，预览链接可在没有管理员 Cookie 的浏览器打开。
3. **安全与零报错兜底**：
   - **防 XSS**：所有插值文本必须经过 `Core.esc()` 或 `Core.nl2br()`，所有图片 `src` 与链接 `href` 必须经过 `Core.safeUrl()`；禁止直接拼接未转义的 `post` / `settings` 字段。
   - **空值与异常兜底**：
     - `posts` 为空数组时不报错，首页与精选区优雅降级。
     - `post.image` 为空或图片加载失败（`onerror`）时展示文字占位或安全隐藏，不出现破图图标。
     - `about.avatarUrl` 为空时回退渲染 `about.stamp`（或 `about.name` 首字）。
     - `about.facts`、`about.socialLinks`、`about.paragraphs`、`post.notes`、`post.tags`、`post.deck`、`post.place` 为空时隐藏对应容器或留白自然。
     - 搜索无匹配时展示明确的空状态提示。
     - `Core.loadBootData().catch(...)` 必须捕获错误并在 `#blog-root` 展示友好的加载失败提示。

### 5.2 按风格可选能力（SHOULD / MAY）

以下能力可根据模板的设计定位自由决定是否渲染或采用替代呈现形式：

- `settings.closing`（文末编者按引用）
- `settings.storiesSection` 的副标题/英文标签及 `settings.footer.creditsTitle/creditsBody/creditsLinks`
- `post.notes`（文章便签栏 / 信息卡）与 `post.coords`（经纬度）
- `post.featuredTitle`（双行断句展示）
- 顶部阅读进度条、文末「继续阅读」推荐卡片
- 卡片滚动入场动画（若使用动画，**必须**尊重 `@media (prefers-reduced-motion: reduce)` 与 `window.matchMedia("(prefers-reduced-motion: reduce)")`）

---

## 6. 技术栈、样式隔离与 Markdown 排版要求

1. **零构建 & 零外部 CDN**：
   - 使用原生 ES6+（整个 `template.js` 使用 `(function () { "use strict"; ... })();` 包裹，禁止污染 `window` 全局作用域）与原生 CSS。
   - **严禁引入任何外部 CDN 资源**（禁止 Google Fonts `@import`、unpkg/jsdelivr 脚本或外部图标库 CDN），以确保内网及离线 Docker 部署稳定。字体应使用系统字体栈，图标应使用内联 SVG。
2. **样式隔离与基础复位**：
   - 建议所有 CSS 类名采用模板专属短前缀（如 `.n-`、`.k-`），或基于 `html[data-template="<id>"]` 组织变量。
   - CSS 顶部必须包含：`*, *::before, *::after { box-sizing: border-box; }` 与 `[hidden] { display: none !important; }`。
3. **Markdown 正文元素完整样式清单**：
   `Core.renderMarkdown()` 会输出标准 GFM HTML，模板 CSS **必须**为正文容器（如 `.x-prose`）覆盖以下全部元素样式：
   - 标题：`h2`、`h3`
   - 段落与链接：`p`、`a`（含 `:hover` / 清晰下划线）
   - 引用与分隔线：`blockquote`、`hr`
   - 列表：`ul`、`ol`、`li`
   - 代码：`code`（行内代码）、`pre`、`pre code`（代码块横向滚动 `overflow-x: auto`，避免移动端撑爆视口）
   - 图片块：`figure`、`figure .cover`、`figure img`、`figcaption`（由 `BlogCore` 自动包装生成）
   - 表格：`table`、`th`、`td`（`border-collapse: collapse`，合理的单元格内边距与窄屏处理）
4. **响应式与无障碍**：
   - 必须同时适配桌面端与移动端（至少覆盖 `<= 640px` 断点，禁止出现横向页面溢出）。
   - 交互元素使用语义化 `<button type="button">` / `<a href="...">`，保留 `:focus-visible` 焦点轮廓，装饰性 SVG 标注 `aria-hidden="true"`。

---

## 7. 最小可运行骨架示例

开发新模板时可参考以下骨架快速起步，细节实现可对照现有三个模板：
- 杂志双栏与全字段示例：[editorial/template.js](./editorial/template.js)
- 极简单栏阅读流示例：[minimal/template.js](./minimal/template.js)
- 视觉画廊卡片风示例：[gallery/template.js](./gallery/template.js)

### `manifest.json` 骨架

```json
{
  "id": "my-theme",
  "name": "模板中文名",
  "englishName": "My Theme",
  "description": "一句话风格定位与适用内容说明。",
  "accent": "#2563eb",
  "bg": "#f8fafc",
  "order": 40
}
```

### `template.js` 骨架

```javascript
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
      // 1. 构建外层 Shell（header, #x-home, #x-article, #x-favorites, footer, #toast）
      // 2. 实现 renderList(), renderFavs(), renderArticle(post), updateFavCount(), renderRoute()
      // 3. 绑定分类按钮、搜索输入、收藏代理点击、[data-scroll]、hashchange 与 storage 事件
      // 4. 初始调用 renderList(); updateFavCount(); renderRoute();
    })
    .catch((err) => {
      document.getElementById("blog-root").innerHTML =
        `<p style="padding:48px;text-align:center;">加载失败：${esc(err.message)}</p>`;
    });
})();
```

### `template.css` 骨架要点

```css
:root {
  --t-bg: #f8fafc;
  --t-surface: #ffffff;
  --t-ink: #0f172a;
  --t-muted: #64748b;
  --t-line: #e2e8f0;
  --t-accent: #2563eb;
  --t-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif;
  --t-serif: "Songti SC", "Noto Serif SC", Georgia, serif;
  --t-mono: "SF Mono", ui-monospace, Menlo, monospace;
}

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--t-bg); color: var(--t-ink); font-family: var(--t-sans); }
img { max-width: 100%; display: block; }

/* 正文区域必须覆盖 h2, h3, p, a, blockquote, ul, ol, li, figure, figcaption, code, pre, hr, table, th, td */
```

---

## 8. 开发完成后的自检与验收流程

AI Agent 在提交新模板前，必须逐项完成以下检查：

1. **文件齐全性检查**：确认 `public/templates/<id>/` 下包含合法的 `manifest.json`（`id` 与目录名一致）、`template.css`、`template.js`。
2. **语法检查**：
   ```bash
   node --check public/templates/<id>/template.js
   npm run check
   ```
3. **自动发现验证**：启动服务后检查 `/api/site` 返回的 `templates` 数组已包含新 `<id>`（无需改任何服务端白名单）。
4. **预览与功能走查**（通过 `/?preview_template=<id>` 或管理后台「主题模板 -> 实时预览」）：
   - **三端/三视图**：桌面端（如 `1280x800`）与移动端（如 `390x844`）下首页、文章详情、我的收藏布局正常，无横向滚动条、无文字遮挡。
   - **交互闭环**：分类筛选计数与结果准确；关键词搜索及清空正常；收藏/取消收藏后导航角标、详情页按钮、收藏页列表及刷新后 `localStorage` 状态完全同步。
   - **Markdown 排版**：用含二级/三级标题、引用、代码块、行内代码、表格、有序/无序列表、独立段落图片的文章检查排版。
   - **极端与缺省数据**：无封面图、图片 URL 404、无 `avatarUrl`、无 `notes`/`tags`、搜索无结果时界面美观且控制台零报错。
