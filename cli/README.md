# Field Notes 本地 MCP Server & CLI 使用说明

通过本地 AI Agent（Antigravity / Claude Code / Cursor 等）或命令行管理远端部署的 `field-notes-blog` 实例，支持：
- 文章查询、创建（默认草稿）、增量修改（带并发保护）、发布/撤回、签名免登预览链接
- 本地 Markdown（含 YAML Frontmatter）与远端互导，自动上传封面与文内本地图片并替换链接
- 分类管理（含删除前迁移保护）
- 作者信息（`about`）修改与本地头像上传
- 主页文案配置（`site` / `hero` / `storiesSection` / `closing` / `footer`）、模板切换与预览、站点配置快照导出与恢复
- 媒体库查看、上传与清理

---

## 1. 在远端管理后台签发 API Token

1. 登录你的远端博客后台：`https://你的域名/admin`
2. 进入左侧 **「账号与安全」** 标签页
3. 在 **「AI Agent API Token 管理」** 区域填写名称（例如 `MacBook Antigravity`），选择权限预设：
   - `read`：仅查看内容与配置
   - `editor`：写作发布、传图、分类增改、修改作者信息
   - `admin`：全量控制（额外包含主页文案、模板切换与删除操作）
4. 生成后立即复制保存明文 Token（只显示一次）。

---

## 2. 配置本地多环境（CLI）

在当前仓库根目录执行（需 Node.js 20+，零额外依赖）：

```bash
# 添加生产环境并设为默认
node cli/index.js profile add prod --url https://your-blog.example.com --token fn_xxx

# 如需同时管理本地 Docker 调试环境
node cli/index.js profile add local --url http://localhost:3100 --token fn_yyy

# 在环境间切换
node cli/index.js profile use prod

# 验证连接与当前 Token 权限
node cli/index.js whoami
```

（可选）在仓库根目录运行 `npm link` 后，即可直接使用全局命令 `field-notes` 和 `field-notes-mcp`。

---

## 3. 接入本地 AI Agent（MCP 配置）

### 方式 A：使用已保存的 Profile（推荐，配置中无需写死明文 Token）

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

### 方式 B：通过环境变量传入

```json
{
  "mcpServers": {
    "field-notes": {
      "command": "node",
      "args": ["/绝对路径/homepage/cli/mcp.js"],
      "env": {
        "FIELD_NOTES_URL": "https://your-blog.example.com",
        "FIELD_NOTES_TOKEN": "fn_your_token_here"
      }
    }
  }
}
```

> 建议同时将 [SKILL.md](./SKILL.md) 安装到你的 Agent Skills 目录，以获得最佳的写作、草稿预览与安全操作引导。


## 4. 更新已发布文章和同步 Markdown

- `pull` 导出的 frontmatter 带 `updatedAt`。`push` 会用它检查远端版本，遇到版本冲突时先获取最新内容并合并。连续推送同一本地文件时可用 `push <file.md> --sync`，成功后会更新本地版本信息。
- 已发布文章的地址默认固定。需要改地址时，可以通过后台编辑器的「修改已发布地址」操作，或使用 MCP 的 `update_post` 并传入 `newSlug`。已公开的旧地址会跳转到当前地址。
