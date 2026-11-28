# 个人博客系统（Field Notes · 多模板博客）

基于 Node.js (Express) + PostgreSQL 的轻量级个人博客系统，支持多套前台主题模板一键切换、管理员后台登录、文章 Markdown / 富文本双模式编辑、主页全量文案配置、动态分类与本地图片上传。

## 功能特性

- **多套可选前台模板**：
  - `editorial`（杂志手记风）：保留初始「Field Notes · 在路上」暖纸衬线与杂志双栏风格
  - `minimal`（极简文字排版风）：高可读性单栏流与等宽元信息排版
  - `gallery`（视觉画廊卡片风）：大画幅影像展示与网格卡片陈列
  - 支持在后台一键切换全局模板并实时预览
- **管理员后台（`/admin`）**：
  - 独立登录入口，基于 HttpOnly 签名 Cookie 鉴权，支持后台修改管理员用户名与密码
  - 文章增删改查、草稿/发布状态切换、精选置顶、动态分类与标签
  - **Markdown 双栏编辑器** 与 **富文本所见即所得编辑器** 自由切换
  - 主页信息全量配置（品牌名、Hero 标语、关于作者档案与头像、编者按、页脚版权）
  - 本地图片上传与媒体库管理（持久化至 Docker Volume）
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
```
