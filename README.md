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

## Docker 部署

镜像已发布至 [Docker Hub](https://hub.docker.com/r/johnnyrong/inkframe)：`johnnyrong/inkframe`，支持 `linux/amd64` 与 `linux/arm64` 多架构，提供 `latest`、`v1.0.0`、`sha-<commit>` 标签。

### 方式一：从 Docker Hub 部署（推荐，无需源码与构建环境）

1. 下载 Compose 文件与环境变量模板：

```bash
curl -O https://raw.githubusercontent.com/rongtianjie/inkframe/main/docker-compose.hub.yml
curl -o .env.example https://raw.githubusercontent.com/rongtianjie/inkframe/main/.env.example
cp .env.example .env
```

2. 编辑 `.env`，**以下三项为必填**（留空时 Compose 会拒绝启动）：
   - `POSTGRES_PASSWORD`：数据库密码
   - `ADMIN_PASSWORD`：管理员初始密码
   - `SESSION_SECRET`：Session 签名密钥，可用 `openssl rand -hex 32` 生成

3. 启动容器：

```bash
docker compose -f docker-compose.hub.yml up -d
```

4. 访问地址：
- 前台博客：`http://localhost:3000/`
- 管理后台：`http://localhost:3000/admin`

**版本升级**：修改 `.env` 中的 `IMAGE_TAG`（默认 `v1.0.0`，也可设为 `latest` 或其他版本）后重新执行 `docker compose -f docker-compose.hub.yml up -d`；若沿用同一标签（如 `latest`）升级，请先执行 `docker compose -f docker-compose.hub.yml pull`。数据库与上传图片卷在升级过程中保持不变。

**对外访问与 HTTPS**：默认仅绑定宿主机 `127.0.0.1:3000`，请通过宿主机 nginx 反向代理对外提供服务；启用 HTTPS 后建议在 `.env` 中设置 `COOKIE_SECURE=true`。

### 方式二：从源码构建（开发或自定义修改）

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

3. 访问地址同上。

> 两种方式共用同一 Compose 项目与数据卷（`pgdata`、`uploads`），可在源码构建与 Docker Hub 镜像部署之间切换而不会丢失数据。

**从旧版（root 运行）镜像升级**：`v1.0.0` 起容器以非 root 用户（`node`，uid 1000）运行。若沿用旧上传卷并出现图片上传权限错误（`EACCES`），执行一次属主修正即可（Docker Hub 部署时同样适用，只需追加 `-f docker-compose.hub.yml`）：

```bash
docker compose exec -u root app chown -R node:node /app/uploads
```

## 常用运维命令

以下命令以源码构建方式为例；从 Docker Hub 部署时请统一追加 `-f docker-compose.hub.yml`（例如 `docker compose -f docker-compose.hub.yml ps`）。

```bash
# 查看运行状态与日志
docker compose ps
docker compose logs -f app

# 停止服务（保留数据库与上传图片卷）
docker compose down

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

## 维护者：发布新版本镜像

`.github/workflows/docker-publish.yml` 会在推送 `v*` 标签时自动构建 `linux/amd64` / `linux/arm64` 多架构镜像并推送至 Docker Hub。首次使用前，请先在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中添加：

- `DOCKERHUB_USERNAME`：Docker Hub 用户名
- `DOCKERHUB_TOKEN`：Docker Hub Access Token（需 Read & Write 权限）

发布流程：更新 `package.json` 中的版本号 → 提交并推送 → `git tag v1.1.0 && git push origin v1.1.0`，工作流会自动推送 `v1.1.0`、`sha-<commit>` 与 `latest` 三个标签。

## Docker Hub 部署的系统更新

启用独立更新容器后，Admin → 系统更新可手动查版、开启定期检查和确认升级。手动检查只查版。定期检查默认关闭，打开后默认每 6 小时检查并预拉取高于当前版本的最新正式镜像。只有管理员确认升级才会备份并切换容器。

### 首次启用

先按现有升级流程部署含此功能的 Inkframe 版本，并在部署目录放置对应版本的两个 Compose 文件。配置 `.env`，已有部署的 `COMPOSE_PROJECT_NAME` 要与原项目名一致（用 `docker compose ls` 核对），以继续使用原数据卷。示例中的路径和域名需换成实际值。

```dotenv
COMPOSE_PROJECT_NAME=inkframe
UPDATE_DEPLOY_DIR=/opt/inkframe
UPDATE_ADMIN_ORIGIN=https://blog.example.com
UPDATE_INTERNAL_TOKEN=<用 openssl rand -hex 32 生成>
UPDATE_CHECK_INTERVAL_MINUTES=360
```

`UPDATE_ADMIN_ORIGIN` 填浏览器地址栏使用的协议、域名和端口（默认端口可省略），末尾不加斜杠。可选用 `UPDATER_TAG` 固定更新器自身的发布标签。更新容器持有 Docker socket 管理权限。

在 `UPDATE_DEPLOY_DIR` 执行以下命令（部署目录需允许更新器写入 `.inkframe-update`）：

```sh
mkdir -p .inkframe-update
test -f .inkframe-update/image.yml || printf 'services: {}\n' > .inkframe-update/image.yml
docker compose -f docker-compose.hub.yml -f docker-compose.updater.yml \
  -f .inkframe-update/image.yml --profile updates up -d --wait
```

日常 Compose 管理沿用同一工作目录、项目名及上述三个文件。第三个文件保存实际部署的镜像摘要。只停止定期查版时，在 Admin 关闭该设置即可。要停用整个更新器，先确认没有正在进行的升级或恢复，再停止 `updater`。如需卸下应用的更新配置，保留基础文件和镜像覆盖文件重新运行 Compose。

### 备份和恢复

Admin 确认升级后，应用先进入维护。更新器将数据库归档和上传文件归档存入项目的 `update_backups` 命名卷，再切换应用镜像。若新版可能修改了数据且验证失败，更新器恢复同一份备份和上一镜像。此功能要求只有本项目应用写入数据库及上传卷。升级前确认备份卷空间充足，并将需要长期保留的备份复制到宿主机之外。

如果日志报告需要恢复，保持维护，修复磁盘、数据库或 Docker 故障后使用任务 ID 重试：

```sh
docker compose -f docker-compose.hub.yml -f docker-compose.updater.yml \
  -f .inkframe-update/image.yml --profile updates exec updater \
  node updater/server.js recover <job-id>
```

用同一文件栈执行 `logs updater` 查看任务 ID。可以用 `exec updater ls -l /backups` 列出备份，或用 `cp updater:/backups/<job-id> ./backup-<job-id>` 将一个备份复制出容器。备份包含应用数据，限制访问。待确认升级及恢复均已结束后，可清理不再需要的历史快照。清理时保留最近一次可用备份和任何待恢复任务引用的备份。

开发环境可运行 `bash test/fixtures/updater/compose-test.sh` 演练升级和恢复。脚本启动独立 Compose 项目和临时本地镜像仓库，结束后清理测试资源。

发布方可以在工作流中为已验证的来源版本声明 `UPGRADE_COMPATIBLE_FROM` 和 `UPGRADE_COMPATIBLE_THROUGH`（包含两端），或用 `UPGRADE_COMPATIBILITY=incompatible` 明确标记已知不兼容版本。变量会写入镜像标签，发布前应为该版本重新核对；缺失或不适用时由 Admin 进行额外风险确认。
