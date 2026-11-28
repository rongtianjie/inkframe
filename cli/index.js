#!/usr/bin/env node
"use strict";

const {
  getConfigPath,
  loadConfigFile,
  setProfile,
  useProfile,
  removeProfile,
  resolveConnection,
} = require("./lib/config");
const { FieldNotesClient } = require("./lib/client");
const { executeOperation } = require("./lib/operations");

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`Field Notes CLI — 远端个人博客管理命令行工具

用法:
  field-notes <command> [options]

全局参数:
  --profile <name>     指定使用的配置环境（覆盖默认激活环境）
  --url <url>          临时指定服务端 URL
  --token <token>      临时指定 API Token

多环境配置:
  profile list                                  查看已配置的环境列表
  profile add <name> --url <URL> --token <TOK>  新增或更新环境并设为默认
  profile use <name>                            切换默认激活环境
  profile remove <name>                         删除环境配置

常用管理命令:
  whoami                                        校验连接与当前 Token 权限
  overview                                      查看站点状态、模板、分类与近期文章
  posts [--status draft|published] [--q 关键词]  列出文章
  post (--id <ID> | --slug <SLUG>)              读取文章详情
  push <file.md> [--status draft|published] [--sync]
                                                推送本地 Markdown（自动上传本地图片）
  pull (--id <ID> | --slug <SLUG>) --out <file.md>
                                                拉取远端文章到本地 Markdown
  publish (--id <ID> | --slug <SLUG>)           发布草稿
  unpublish (--id <ID> | --slug <SLUG>)         撤回为草稿
  categories                                    列出所有分类
  about                                         查看当前作者信息
  settings                                      查看当前主页与模板配置
  template <id> [--preview]                     切换模板或生成预览链接（模板 ID 可通过 settings 查看）
  backup --out <snapshot.json>                  导出站点配置快照
  restore <snapshot.json>                       从快照恢复站点配置
  media [--folder <dir>] [--post-id <ID>]       列出远端媒体图片与目录
  upload <image-file> [--post-id <ID> | --post-slug <SLUG> | --folder <dir>]
                                                上传本地图片（按文章目录或 common 目录存放）
`);
}

function printJson(data) {
  console.log(JSON.stringify(data, null, 2));
}

async function run() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === "help" || flags.help) {
    printHelp();
    return;
  }

  if (cmd === "profile") {
    const sub = positional[1] || "list";
    if (sub === "list") {
      const cfg = loadConfigFile();
      const masked = {};
      for (const [k, v] of Object.entries(cfg.profiles)) {
        masked[k] = {
          url: v.url,
          tokenPrefix: v.token ? `${v.token.slice(0, 12)}...` : "",
          active: k === cfg.activeProfile,
          updatedAt: v.updatedAt,
        };
      }
      printJson({ configPath: getConfigPath(), activeProfile: cfg.activeProfile, profiles: masked });
      return;
    }
    if (sub === "add") {
      const name = positional[2];
      const res = setProfile(name, { url: flags.url, token: flags.token });
      printJson({ ok: true, ...res });
      return;
    }
    if (sub === "use") {
      const cfg = useProfile(positional[2]);
      printJson({ ok: true, activeProfile: cfg.activeProfile });
      return;
    }
    if (sub === "remove" || sub === "rm") {
      const cfg = removeProfile(positional[2]);
      printJson({ ok: true, activeProfile: cfg.activeProfile });
      return;
    }
    throw new Error(`未知 profile 子命令: ${sub}`);
  }

  const conn = resolveConnection({
    profile: typeof flags.profile === "string" ? flags.profile : null,
    url: typeof flags.url === "string" ? flags.url : null,
    token: typeof flags.token === "string" ? flags.token : null,
  });
  const client = new FieldNotesClient(conn);

  switch (cmd) {
    case "whoami":
      printJson({ profile: conn.profileName, url: conn.url, ...(await client.whoami()) });
      return;
    case "overview":
      printJson(await executeOperation(client, "get_site_overview"));
      return;
    case "posts":
      printJson(
        await executeOperation(client, "list_posts", {
          status: typeof flags.status === "string" ? flags.status : undefined,
          categoryId: flags.categoryId ? Number(flags.categoryId) : undefined,
          q: typeof flags.q === "string" ? flags.q : undefined,
          limit: flags.limit ? Number(flags.limit) : undefined,
        })
      );
      return;
    case "post":
      printJson(
        await executeOperation(client, "get_post", {
          id: flags.id ? Number(flags.id) : undefined,
          slug: typeof flags.slug === "string" ? flags.slug : positional[1],
        })
      );
      return;
    case "push": {
      const filePath = positional[1] || flags.file;
      if (!filePath) throw new Error("请提供本地 Markdown 文件路径");
      printJson(
        await executeOperation(client, "push_markdown", {
          filePath,
          id: flags.id ? Number(flags.id) : undefined,
          status: typeof flags.status === "string" ? flags.status : undefined,
          syncFrontmatter: Boolean(flags.sync),
        })
      );
      return;
    }
    case "pull":
      printJson(
        await executeOperation(client, "pull_markdown", {
          id: flags.id ? Number(flags.id) : undefined,
          slug: typeof flags.slug === "string" ? flags.slug : undefined,
          outputPath: typeof flags.out === "string" ? flags.out : positional[1],
        })
      );
      return;
    case "publish":
      printJson(
        await executeOperation(client, "publish_post", {
          id: flags.id ? Number(flags.id) : undefined,
          slug: typeof flags.slug === "string" ? flags.slug : positional[1],
          resetPublishedAt: Boolean(flags.resetTime),
        })
      );
      return;
    case "unpublish":
      printJson(
        await executeOperation(client, "unpublish_post", {
          id: flags.id ? Number(flags.id) : undefined,
          slug: typeof flags.slug === "string" ? flags.slug : positional[1],
        })
      );
      return;
    case "categories":
      printJson(await executeOperation(client, "list_categories"));
      return;
    case "about":
      printJson(await executeOperation(client, "get_author_profile"));
      return;
    case "settings":
      printJson(await executeOperation(client, "get_site_settings"));
      return;
    case "template": {
      const tpl = positional[1] || flags.template;
      if (!tpl) throw new Error("请指定模板 ID（可通过 settings 或 overview 命令查看可用模板）");
      printJson(
        await executeOperation(client, "switch_template", {
          template: tpl,
          previewOnly: Boolean(flags.preview),
        })
      );
      return;
    }
    case "backup":
      printJson(
        await executeOperation(client, "export_site_config", {
          outputPath: typeof flags.out === "string" ? flags.out : positional[1],
        })
      );
      return;
    case "restore":
      printJson(
        await executeOperation(client, "restore_site_config", {
          filePath: positional[1] || flags.file,
        })
      );
      return;
    case "media":
      printJson(
        await executeOperation(client, "list_media", {
          folder: typeof flags.folder === "string" ? flags.folder : undefined,
          postId: flags["post-id"] || flags.postId ? Number(flags["post-id"] || flags.postId) : undefined,
        })
      );
      return;
    case "upload":
      printJson(
        await executeOperation(client, "upload_media", {
          filePath: positional[1] || flags.file,
          postId: flags["post-id"] || flags.postId ? Number(flags["post-id"] || flags.postId) : undefined,
          postSlug:
            typeof (flags["post-slug"] || flags.postSlug) === "string"
              ? flags["post-slug"] || flags.postSlug
              : undefined,
          folder: typeof flags.folder === "string" ? flags.folder : undefined,
        })
      );
      return;
    default:
      throw new Error(`未知命令: ${cmd}（运行 field-notes help 查看帮助）`);
  }
}

run().catch((err) => {
  console.error(`错误: ${err.message}`);
  process.exit(1);
});
