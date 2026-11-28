---
name: field-notes-blog
description: Manage a remote Field Notes personal blog instance via its MCP server or CLI — author, edit, and publish Markdown posts (with automatic local image upload), organize categories, update author profile, customize homepage copy, and switch site templates safely.
---

# Field Notes 远端博客管理指南

当用户要求编写、修改、发布博客文章，或调整远端站点主页文案、作者信息、分类和主题模板时，遵循以下工作流：

## 1. 会话初始化与只读探查
- 在开始批量编辑或写新文章前，先调用 `get_site_overview` 确认：
  - 当前 Token 的授权范围（`auth.scopes`）
  - 现存分类列表（优先复用现有分类，不随意新建重复分类）
  - 当前启用的主题模板与站点基调

## 2. 文档编写、导入与发布规范
- **默认先存草稿**：调用 `create_post` 或 `push_markdown` 时默认保持 `status: "draft"`，并把返回的 `links.previewUrl`（带免登签名 `?preview_token=...`）发给用户预览；仅当用户明确要求立即发布时才直接发布或调用 `publish_post`。
- **增量修改防覆盖**：修改已有文章时先调用 `get_post` 读取最新正文和 `updatedAt`，再用 `update_post`（传入 `expectedUpdatedAt`）只提交需要变更的字段，避免覆盖用户刚在网页后台所做的改动。
- **本地 Markdown 与插图**：当用户提供本地 `.md` 文件和本地图片时，优先使用 `push_markdown`，它会自动解析 Frontmatter 并将封面与文内本地图片上传到文章专属目录 `/uploads/<post-slug>/...` 并替换链接；若单独调用 `upload_media` 为某篇文章传图，请尽量传入 `postId` 或 `postSlug`（未指定文章的通用图片会存入 `/uploads/common/`）。
- **完整手记字段**：对于游记或手记风格站点（尤其是 `editorial` 模板），写新文章时主动补齐 `deck`（导语）、`excerpt`（摘要）、`place`、`placeChar`、`tags` 与可选的 `notes` 侧栏条目，使前台卡片展示完整美观。

## 3. 主页、作者信息与模板调整
- **先快照再大改**：在大范围改写主页文案、作者介绍或恢复配置前，先调用 `export_site_config` 保存一份配置快照（或记录修改前字段）。
- **语义化局部更新**：
  - 修改作者头像、简介、头衔、事实标签（`facts`）或社交链接时使用 `update_author_profile`（支持传本地 `avatarPath` 自动上传）。
  - 修改品牌名、Hero 主标题、卷号、编者按或页脚版权时使用 `update_homepage`（仅传需改动的板块）。
  - 切换模板前可先用 `switch_template(..., previewOnly: true)` 生成预览链接让用户确认。

## 4. 高危操作护栏
- 删除分类前先确认旗下文章数量；若存在文章，优先询问用户是否迁移至其他分类（`reassignToCategoryId`），而非直接 `force: true` 清空分类归属。
- 调用 `delete_post` 或 `delete_media` 前务必向用户二次确认目标标题/文件名与 ID。
