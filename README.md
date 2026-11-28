# 个人博客系统（Field Notes · 多模板博客）

基于 Node.js (Express) + PostgreSQL 的轻量级个人博客系统，支持多套前台主题模板一键切换、管理员后台登录、文章 Markdown / 富文本双模式编辑、主页全量文案配置、动态分类与本地图片上传。

## 功能特性

- **多套可选前台模板（支持自动发现扩展）**：
  - `editorial`（杂志手记风）：保留初始「Field Notes · 在路上」暖纸衬线与杂志双栏风格
  - `minimal`（极简文字排版风）：高可读性单栏流与等宽元信息排版
  - `gallery`（视觉画廊卡片风）：大画幅影像展示与网格卡片陈列
  - 基于 `public/templates/*/manifest.json` 动态扫描注册，支持在后台一键切换、实时预览及免修改代码扩展新模板
- **管理员后台（`/admin`）**：
  - 独立登录入口，基于 HttpOnly 签名 Cookie 鉴权，支持后台修改管理员用户名与密码
  - **API Token 管理**：支持签发与吊销可按角色预设（`read` / `editor` / `admin`）或细粒度勾选权限的 Personal Access Token
  - 文章增删改查、草稿/发布状态切换、精选置顶、动态分类与标签、免登签名草稿预览链接
  - **Markdown 双栏编辑器** 与 **富文本所见即所得编辑器** 自由切换
  - 主页信息全量配置（品牌名、Hero 标语、关于作者档案与头像、编者按、页脚版权）
  - 本地图片上传与媒体库管理（持久化至 Docker Volume）
- **本地 AI Agent 远程管理（MCP Server + CLI）**：
  - 仓库内置零额外依赖的 stdio MCP Server（`cli/mcp.js`）与命令行工具（`cli/index.js`），支持多环境配置（`~/.config/field-notes/config.json`）
  - 支持远程编写/局部修改/发布文章、本地 `.md`（YAML Frontmatter）与正文/封面图片自动上传重写、分类安全删除与迁移、作者信息与头像更新、主页文案调整、模板切换与预览、站点配置快照导出与恢复
- **开箱即用**：首次启动自动初始化数据表、管理员账号、默认分类，并将原有 6 篇旅行手记导入为 Markdown 种子数据；前台保留基于 `localStorage` 的「我的收藏」功能。

## Docker Compose 快速部署

1. 复制环境变量配置并按需修改密码与密钥：

```bash
cp .env.example .env
```

重点修改 `.env` 中的：
- `POSTGRES_PASSWORD`
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`
- `SESSION_SECRET`

2. 启动容器：

```bash
docker compose up -d --build
```

3. 访问地址：
- 前台博客：`http://localhost:3000/`
- 管理后台：`http://localhost:3000/admin`

## 常用运维命令

```bash
# 查看运行状态与日志
docker compose ps
docker compose logs -f app

# 停止服务（保留数据库与上传图片卷）
docker compose down

# 备份 PostgreSQL 数据
docker compose exec postgres pg_dump -U blog blog > backup.sql

# 本地语法检查（服务端 + CLI/MCP）
npm run check
```

## 通过本地 AI Agent 管理远端博客（MCP / CLI）

需本地安装 Node.js 20+（无需额外安装第三方依赖，且不增加线上 Docker 镜像体积）：

1. **签发 API Token**：登录远端后台 `/admin` → **「账号与安全」** → 在「AI Agent API Token 管理」中生成 Token（新建文章默认存为草稿，可按 `read` / `editor` / `admin` 预设或细粒度权限控制）。
2. **配置本地连接环境**：

```bash
# 添加远端环境配置并设为默认
node cli/index.js profile add prod --url https://your-blog.example.com --token fn_your_token_here

# 验证连通性与当前 Token 权限
node cli/index.js whoami
```

3. **接入本地 AI 客户端（Antigravity / Claude Code / Cursor 等）**：

```json
{
  "mcpServers": {
    "field-notes": {
      "command": "node",
      "args": ["/绝对路径/homepage/cli/mcp.js", "--profile", "prod"]
    }
  }
}
```

- 完整 MCP 工具列表、CLI 子命令（`push`、`pull`、`backup`、`restore` 等）与环境变量用法见 [cli/README.md](./cli/README.md)。
- 配套 Agent 操作规范与最佳实践见 [cli/SKILL.md](./cli/SKILL.md)。

## 新增与自定义前台模板

前台主题模板统一存放在 `public/templates/<template-id>/`（`<template-id>` 仅含小写字母、数字和连字符，下划线开头目录会被忽略），每个模板包含以下 3 个文件：

```text
public/templates/<template-id>/
├── manifest.json   # 模板元数据（id、name、englishName、description、accent、bg、order）
├── template.css    # 模板样式
└── template.js     # 模板渲染与交互逻辑（复用 window.BlogCore）
```

- **自动发现注册**：服务端会在每次请求时动态扫描 `public/templates/*/manifest.json`，文件齐全且校验通过后会自动出现在管理后台「主题模板」、`/api/site` 及 CLI/MCP 中，**无需改动服务端白名单或重启服务**。
- **开发规范与 AI Agent 指引**：详细的 `BlogCore` API 契约、数据结构、必选/可选能力基线、Markdown 正文样式清单、最小代码骨架与自检清单请查阅 [public/templates/AGENTS.md](./public/templates/AGENTS.md)。
- **本地检查与预览**：开发完成后可通过 `node --check public/templates/<id>/template.js && npm run check` 检查语法，并访问 `/?preview_template=<id>`（管理员登录态）或在后台「主题模板 -> 实时预览」中验证效果。
