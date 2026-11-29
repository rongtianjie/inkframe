# Blog Links and Writing Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development. Track work with the checkboxes below.

**目标**　让已有文章链接长期可用，并避免编辑、保存和发布时意外损坏或公开内容。

**架构**　Express 负责正式文章地址、旧地址和页面响应，三套主题共享浏览器路由和收藏逻辑。PostgreSQL 保存旧地址并协调文章写入。Web 编辑器恢复未提交的输入，Web 与 CLI 共用已有的 `expectedUpdatedAt` 协议。

**技术栈**　Node.js、Express、PostgreSQL、原生 JavaScript、Marked、Turndown。

**范围来源**　博客功能审查和后续选择。已发布文章地址默认固定，允许显式改名并保留旧链接。媒体引用保护和读者发现功能留在后续批次。

## 实施约束

- 向已有数据库增量迁移。已发布文章的地址、内容、发布时间和收藏应继续可用。
- 保留三套内置主题、第三方模板的 `BlogCore` 调用方式、后台主题预览、签名草稿预览和 CLI/MCP 常用命令。
- 实现按三个可独立验收的批次推进。上一批的检查和迁移通过后再合入下一批。

## 1. 文章地址、404 和分享

涉及 `src/routes/pages.js`、`src/routes/public.js`、`src/routes/admin.js`、`src/db/schema.sql`、`public/index.html`、`public/shared/blog-core.js`、三套模板及 `public/templates/AGENTS.md`。

- [x] 补页面响应与路由回归用例。`/story/audit-story` 显示文章，`/story/missing` 返回 404，从文章和收藏深链接均能回首页。旧 `/#/story/audit-story` 打开同一文章。`$$x^2$$`、`$&` 和含 `$` 的站点文案在输出中保留原值。
- [x] 让页面路由和单篇 API 共用可见性判断。不存在或未公开且未获预览授权的文章返回 404。公开详情响应输出文章标题、摘要和可用封面，首页输出站点信息。用回调替换 HTML 占位符，并把签名预览标记为不可索引且禁止共享缓存。
- [x] 给三套主题接入共享路由。公开文章链接指向 `/story/:slug`，旧 hash 链接继续解析。验证直达、重新加载、前进后退、两种预览入口和显式返回。同步更新模板开发说明。
- [x] 增量记录文章的首次发布状态和旧地址。已发布过的文章仅在 `PATCH /api/admin/posts/:id` 明确传入 `renameSlug: true` 时允许修改 slug。后台提供独立改名动作。为历史数据将当前已发布文章标记为已发布过。当前处于草稿且无历史记录的旧文章无法可靠恢复这个状态。
- [x] 在同一数据库事务中保留旧地址并更新正式地址，创建和改名都检查正式及历史地址冲突。访问已公开文章的旧地址时用 301 直接跳到当前地址，连续改名不形成跳转链。撤回后旧地址也返回 404，签名预览继续按文章授权判断。改名应保留已被引用的上传文件路径。
- [x] 用稳定文章 ID 保存新收藏。首次迁移按当前 slug 和历史 slug 匹配浏览器里的旧收藏记录。验收 `a → b → c` 时 `/story/a` 一次跳到 `/story/c`，已有收藏仍在，其他文章无法使用 `a`，未发布文章的历史地址不出现在公开响应中。

## 2. 编辑器保真、恢复和保存冲突

涉及 `public/admin/admin.js`、`src/routes/admin.js`、`src/utils/media.js`、`cli/lib/operations.js` 和 CLI 文档。

- [x] 给 Markdown 表格、任务列表、围栏代码和新建草稿各加回归用例。切换模式后未修改正文时，保存的 `contentMd` 与输入相同。修改一段普通富文本后，文档中其他表格、任务列表和代码块仍能正确保存。
- [x] 保存 Markdown 原文作为基准。富文本未变动时直接保存原文，实际改动时保留支持的 Markdown 结构。遇到无法无损转换的内容，提示并保留 Markdown 编辑入口。
- [x] 在当前浏览器按文章 ID 保存未提交的编辑内容，新建文章使用独立键。返回列表、切后台栏目或离开页面前提醒。重新打开时让作者选择恢复或丢弃，保存成功后清除该版本的恢复数据。测试两篇文章分别恢复、刷新后恢复，以及较旧恢复稿遇到更新的服务器版本。
- [x] Web 保存传入所加载文章的 `updatedAt`。CLI `push` 使用 `pull` 已导出的 `updatedAt`，首次导入或旧 Markdown 文件缺这个字段时保持原有用法。CLI 对明显过期的文件在上传图片前提示。冲突时 Web 保留输入，CLI 保留磁盘原稿并返回当前版本信息。
- [x] 在文章更新事务里用 `SELECT ... FOR UPDATE` 锁定记录，再检查版本并写入。每次成功更新保证 `updatedAt` 在现有毫秒精度下递增。失效版本返回 409，且不执行媒体归档或精选更新。调用仍可省略 `expectedUpdatedAt`，但部分更新必须基于锁内读到的行。验收两个并发请求带相同 `expectedUpdatedAt` 时恰好一个写入，另一请求收到 409。

## 3. 草稿、预览和明确发布

涉及 `public/admin/admin.js`、`src/routes/admin.js` 以及公开页面和 CLI/MCP 的回归检查。

- [x] 将后台新建默认状态切为草稿。编辑器提供「保存草稿」「预览」「发布」。预览使用已有签名接口并标明预览的是已保存版本。有未保存修改时，先明确提示保存，再打开预览。
- [x] 首次发布默认取实际发布时间。草稿上明确设置的补录日期单独记录，发布时才用它替换默认值。旧文章保存正文或元数据时原样保留完整的 `publishedAt`，撤回后再发布默认沿用原发布日期。CLI 已有的显式 `publishedAt` 和 `resetPublishedAt` 继续生效。Web 的日期输入只在值确实更改时提交。
- [x] 发布和撤回使用已有操作接口及同一版本检查。草稿设为精选时不挤掉当前公开精选，草稿公开后再切换。走通浏览器新建、保存、签名预览、发布、改稿、撤回的完整流程，并核对 CLI/MCP 显式发布仍可用。

## 合入前验证

- [x] 使用 `node --test` 跑本计划补充的回归测试。用 `git ls-files '*.js' -z | xargs -0 -n1 node --check` 逐个检查已有 JavaScript 文件，并检查新增测试文件。
- [x] 用隔离 PostgreSQL 验证空库初始化、现有库升级、重复迁移、并发保存、地址冲突及连续改名。在测试数据库可用时通过 `BLOG_TEST_DATABASE_URL` 启用数据库集成测试。核对老数据库中的文章 ID、发布日期和正文保持原值。
- [x] 用浏览器逐套核对三种主题的文章直达、返回、收藏、404、分享元数据和两种预览。走通 Web 与 CLI 交替编辑同一篇草稿。审查本批 diff。
