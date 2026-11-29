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
  - **完整备份与远程容灾（后台「备份与恢复」）**：支持一键生成包含全部数据库数据与 `uploads/` 附件的 `.zip` 备份并网页下载；支持配置 **S3 兼容存储**（AWS S3 / Cloudflare R2 / MinIO / 阿里云 OSS 等）或 **WebDAV**（Nextcloud / Alist / 坚果云等）上传备份、测试连接、浏览/下载/一键恢复远程备份，并支持开启定时自动备份与远程保留份数清理
  - **版本化数据库结构迁移**：数据库内记录 `schema_version` 与 `app_version`，服务启动或恢复旧版 `.zip` 备份时自动识别并跨单版本/多版本迁移旧库结构；若检测到数据库版本高于程序版本则拒绝启动以保护数据安全
- **本地 AI Agent 远程管理（MCP Server + CLI）**：
  - 仓库内置零额外依赖的 stdio MCP Server（`cli/mcp.js`）与命令行工具（`cli/index.js`），支持多环境配置（`~/.config/field-notes/config.json`）
  - 支持远程编写/局部修改/发布文章、本地 `.md`（YAML Frontmatter）与正文/封面图片自动上传重写、分类安全删除与迁移、作者信息与头像更新、主页文案调整、模板切换与预览、站点配置快照导出与恢复
- **开箱即用**：首次启动自动初始化数据表、管理员账号、默认分类，并将原有 6 篇旅行手记导入为 Markdown 种子数据；前台保留基于 `localStorage` 的「我的收藏」功能。

## Docker 部署

| 镜像 | 用途 | 部署示例 |
| --- | --- | --- |
| [`johnnyrong/inkframe`](https://hub.docker.com/r/johnnyrong/inkframe) | 博客和管理后台 | `johnnyrong/inkframe:v1.1.0` |
| [`johnnyrong/inkframe-updater`](https://hub.docker.com/r/johnnyrong/inkframe-updater) | 后台查版、备份、升级和恢复 | `johnnyrong/inkframe-updater:v1.1.0` |

两个镜像均支持 `linux/amd64` 和 `linux/arm64`，也可使用 `latest` 标签。下面固定使用 `v1.1.0`，便于复现部署。PostgreSQL 由同一 Compose 项目启动，数据和上传文件分别保存在 `pgdata` 和 `uploads` 命名卷中。

### 方式一：从 Docker Hub 部署（推荐，无需源码与构建环境）

准备已运行 Docker Engine 并安装 Compose 插件的宿主机。启用更新器时，Docker Engine 需提供 Compose 文件中挂载的 `/var/run/docker.sock`。

#### 下载部署文件

在宿主机选一个持久的部署目录。以下示例使用 `/opt/inkframe`，请先为部署账号准备目录写权限。下载地址固定到发布 `v1.1.0` 时的源码提交。

```bash
mkdir -p /opt/inkframe
cd /opt/inkframe
release_source='https://raw.githubusercontent.com/rongtianjie/inkframe/308707b06f046a0ceb7580fef6a398fc02a62752'
curl -fsSLO "$release_source/docker-compose.hub.yml"
curl -fsSLO "$release_source/docker-compose.updater.yml"
curl -fsSLO "$release_source/.env.example"
test -f .env || (umask 077 && cp .env.example .env)
```

#### 配置应用和更新器

编辑 `.env`，填入 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD` 和 `SESSION_SECRET`。数据库密码会拼入连接 URL，可用 `openssl rand -hex 32` 生成。会话密钥也可用该命令另行生成。`ADMIN_USERNAME` 默认是 `admin`，初始管理员账号仅在首次初始化时创建。

在同一个 `.env` 中设置以下变量。已有部署请先用 `docker compose ls` 核对项目名并沿用它，同时保留原数据库名、用户名和密码。

```dotenv
COMPOSE_PROJECT_NAME=inkframe
PORT=3100
IMAGE_TAG=v1.1.0
UPDATER_TAG=v1.1.0
UPDATE_DEPLOY_DIR=/opt/inkframe
UPDATE_ADMIN_ORIGIN=http://localhost:3100
UPDATE_INTERNAL_TOKEN=
UPDATE_CHECK_INTERVAL_MINUTES=360
```

- `UPDATE_DEPLOY_DIR` 填写部署目录的宿主机绝对路径。更新器需要在该目录的 `.inkframe-update/` 下写入镜像配置。
- `UPDATE_ADMIN_ORIGIN` 填写浏览器访问后台时使用的协议、主机和端口，省略路径和末尾斜杠。例如 `https://blog.example.com`。修改宿主机 `PORT` 时同步调整本地地址。
- `UPDATE_INTERNAL_TOKEN` 填写 `openssl rand -hex 32` 的输出。更新器通过内部网络接收应用请求，并通过挂载的 Docker socket 管理当前部署。

#### 拉取镜像并启动

在部署目录执行以下命令。后续使用 `inkframe_compose` 的命令也在该目录执行，打开新终端时重新定义函数。

```bash
mkdir -p .inkframe-update
test -f .inkframe-update/image.yml || printf 'services: {}\n' > .inkframe-update/image.yml

inkframe_compose() {
  docker compose -f docker-compose.hub.yml -f docker-compose.updater.yml \
    -f .inkframe-update/image.yml --profile updates "$@"
}

inkframe_compose config --quiet
inkframe_compose pull
inkframe_compose up -d --wait
inkframe_compose ps
curl -fsS http://localhost:3100/api/health
```

打开 `http://localhost:3100/` 访问博客。登录 `http://localhost:3100/admin` 后，进入「系统更新」确认更新器可用。查看日志可运行 `inkframe_compose logs -f app updater`。

本示例通过 `PORT=3100` 将宿主机监听地址设为 `127.0.0.1:3100`，下载的发布版 Compose 文件仍使用其对应的容器内端口。对外提供服务时，将宿主机上的 HTTPS 反向代理指向该地址，转发 `Host` 和 `X-Forwarded-Proto` 请求头，并在 `.env` 中设置 `COOKIE_SECURE=true` 及实际 HTTPS 来源 `UPDATE_ADMIN_ORIGIN`。

#### 仅部署博客与手动升级

只部署博客时，配置应用所需变量、`PORT=3100` 和 `IMAGE_TAG`，使用 `docker compose -f docker-compose.hub.yml pull` 和 `docker compose -f docker-compose.hub.yml up -d --wait`。

已有 `v1.0.0` 部署时，在原目录下载部署文件，保留原 `.env` 和 Compose 项目名。升级前暂停应用写入并备份 PostgreSQL 和上传目录。以下命令适用于尚未启用更新器的 Docker Hub 部署，先用原有镜像配置执行备份。

```bash
backup_dir="backups/$(date +%Y%m%d-%H%M%S)"
(umask 077 && mkdir -p "$backup_dir")
docker compose -f docker-compose.hub.yml stop app
docker compose -f docker-compose.hub.yml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup_dir/postgres.dump"
docker compose -f docker-compose.hub.yml run --rm --no-deps -T --entrypoint tar \
  app -C /app/uploads -czf - . > "$backup_dir/uploads.tar.gz"
```

确认备份命令成功后，将 `IMAGE_TAG` 改为 `v1.1.0`，再执行上面的启动步骤。应用启动时会迁移旧数据库。升级后检查已有文章、后台设置和上传图片。停止服务时保留命名卷，避免使用 `down -v`。

启用更新器后，通过后台「系统更新」可同步升级主应用与更新器自身：系统会先拉起一次性接力容器以无停机方式替换 `updater`，再由新版 `updater` 接管完成数据库/上传卷备份及主应用升级，并在界面中实时展示步骤进度与脱敏执行日志。若更新器版本落后于当前主应用，也可在后台一键对齐更新器。

> 从早期单向更新版（`v1.1.0`）首次过渡到支持自更新的版本时，需先手动执行一次 `inkframe_compose pull updater && inkframe_compose up -d --no-deps updater`（或指定新版 `UPDATER_TAG`）；此后即可完全在后台页面内完成更新器与主应用的联动升级。

切换到使用容器内 `3100` 的 Compose 配置时，启用更新器的部署需同时使用支持读取应用 `PORT` 的新版更新器。已有 `.env` 中的 `PORT` 会继续控制宿主机端口。若改用 `3100`，同时更新反向代理目标和使用本地端口的 `UPDATE_ADMIN_ORIGIN`。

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

以下命令用于源码部署。Docker Hub 仅部署博客时，在 `docker compose` 后追加 `-f docker-compose.hub.yml`。启用更新器时，用上文的 `inkframe_compose` 执行 `ps`、`logs` 和 `down`，以加载同一组 Compose 文件。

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

发布流程：更新 `package.json` 中的版本号，提交并推送，再创建并推送新版本 Git 标签。工作流会为 `johnnyrong/inkframe` 发布版本标签、`sha-<commit>` 与 `latest`，为 `johnnyrong/inkframe-updater` 发布同一版本标签与 `latest`。

## Docker Hub 部署的系统更新

启用独立更新容器后，Admin → 系统更新可手动查版、开启定期检查和确认升级。手动检查只查版。定期检查默认关闭，打开后默认每 6 小时检查并预拉取高于当前版本的最新正式镜像。只有管理员确认升级才会备份并切换容器。

后台升级后，`.inkframe-update/image.yml` 保存实际部署的镜像摘要。请保留此文件，并继续使用同一工作目录、项目名和三个 Compose 文件。只停止定期查版时，在后台关闭该设置即可。要停用整个更新器，等升级或恢复任务结束后执行 `inkframe_compose stop updater`。如需卸下应用的更新配置，保留基础文件和镜像覆盖文件重新运行 Compose。

### 备份和恢复

Admin 确认升级后，应用先进入维护。更新器将数据库归档和上传文件归档存入项目的 `update_backups` 命名卷，再切换应用镜像。若新版可能修改了数据且验证失败，更新器恢复同一份备份和上一镜像。此功能要求只有本项目应用写入数据库及上传卷。升级前确认备份卷空间充足，并将需要长期保留的备份复制到宿主机之外。

如果日志报告需要恢复，保持维护，修复磁盘、数据库或 Docker 故障后使用任务 ID 重试：

```sh
inkframe_compose exec updater node updater/server.js recover YOUR_JOB_ID
```

执行 `inkframe_compose logs updater` 查看任务 ID，并替换命令中的 `YOUR_JOB_ID`。可以用 `inkframe_compose exec updater ls -l /backups` 列出备份，或用 `inkframe_compose cp updater:/backups/YOUR_JOB_ID ./backup-YOUR_JOB_ID` 将一个备份复制出容器。备份包含应用数据，限制访问。待确认升级及恢复均已结束后，可清理不再需要的历史快照。清理时保留最近一次可用备份和任何待恢复任务引用的备份。

开发环境可运行 `bash test/fixtures/updater/compose-test.sh` 演练升级和恢复。脚本启动独立 Compose 项目和临时本地镜像仓库，结束后清理测试资源。

## 后台完整备份、远程上传与版本化迁移

登录管理后台 `/admin` → **「备份与恢复」** 可直接管理站点全量备份与跨版本恢复（相关路由仅限管理员网页会话同源访问，禁止 API Token 调用）：

1. **导出与本地恢复**：点击「创建并下载备份 (.zip)」会生成包含 `manifest.json`、完整数据库逻辑导出 `database.json` 及 `uploads/` 附件的便携式 `.zip` 包；上传本地 `.zip` 包并输入确认词 `RESTORE` 即可全量恢复。若站点通过 Nginx 反向代理暴露，需将 `client_max_body_size` 调整至不小于 `MAX_BACKUP_MB`（默认 `512` MB）。
2. **S3 / WebDAV 远程存储**：
   - 在后台配置 S3 兼容存储（Endpoint、Region、Bucket、Access Key、Secret Key、前缀与 Path-Style 开关）或 WebDAV（服务地址、用户名、密码与远程目录），支持先「测试连接」再保存。
   - 远程密钥会使用由 `BACKUP_ENCRYPTION_KEY`（未配置时默认基于 `SESSION_SECRET`）派生的 AES-256-GCM 密钥加密落库，不向公开接口暴露，也不会被打包进导出的备份文件中。
   - 支持一键上传至远程、查看远程备份列表、从远程下载或一键恢复、以及按小时间隔定时自动上传并清理超出保留份数的旧备份。
3. **数据库结构迁移**：详见 [数据库结构版本管理与迁移说明](./docs/database-migrations.md)。

发布方可以在工作流中为已验证的来源版本声明 `UPGRADE_COMPATIBLE_FROM` 和 `UPGRADE_COMPATIBLE_THROUGH`（包含两端），或用 `UPGRADE_COMPATIBILITY=incompatible` 明确标记已知不兼容版本。变量会写入镜像标签，发布前应为该版本重新核对；缺失或不适用时由 Admin 进行额外风险确认。
