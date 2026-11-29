const fs = require("fs");
const path = require("path");
const {
  parseFrontmatter,
  serializePostToMarkdown,
  hasLocalImageRefs,
  resolveAndUploadLocalImage,
  processMarkdownLocalImages,
  extractTitleFromMarkdown,
} = require("./markdown");

function formatLinks(client, links) {
  if (!links) return undefined;
  return {
    url: client.toAbsoluteUrl(links.url),
    previewUrl: client.toAbsoluteUrl(links.previewUrl),
  };
}

async function resolveCategoryId(client, { categoryId, category } = {}) {
  if (categoryId === null) return null;
  if (categoryId !== undefined && categoryId !== "") {
    return Number(categoryId);
  }
  if (!category) return undefined;

  const target = String(category).trim().toLowerCase();
  const res = await client.listCategories();
  const matched = (res.categories || []).find(
    (c) => c.name.toLowerCase() === target || c.slug.toLowerCase() === target
  );
  if (!matched) {
    if (target === "未分类") return null;
    const available = (res.categories || []).map((c) => `${c.name}(${c.slug})`).join("、");
    throw new Error(`未找到分类 "${category}"。当前可用分类：${available || "无"}`);
  }
  return matched.id;
}

async function resolvePostId(client, { id, slug } = {}) {
  if (id !== undefined && id !== null && id !== "") {
    return Number(id);
  }
  if (slug) {
    const res = await client.getPostBySlug(String(slug).trim());
    return res.post.id;
  }
  throw new Error("请提供文章 id 或 slug");
}

function cleanPostPayload(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const TOOL_DEFINITIONS = [
  {
    name: "get_site_overview",
    description:
      "获取远端博客运行状态、当前 Token 权限、启用模板、分类统计与最近文章列表，适合作为管理会话的起点。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_posts",
    description: "查询远端文章列表，支持按状态（draft/published）、分类 ID 或关键词筛选。",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["draft", "published"], description: "按状态筛选" },
        categoryId: { type: "integer", description: "按分类 ID 筛选" },
        q: { type: "string", description: "关键词搜索（标题/摘要/地点/Slug）" },
        limit: { type: "integer", description: "返回条数上限（默认全部，最多 200）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_post",
    description: "按文章 id 或 slug 读取远端单篇文章的完整元数据、Markdown 正文与预览/线上链接。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "文章 ID" },
        slug: { type: "string", description: "文章 Slug" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_post",
    description:
      "在远端创建一篇新文章（默认存为 draft 草稿，除非显式传 status='published'）。支持自动上传本地封面图与正文中引用的本地图片。",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "文章标题" },
        slug: { type: "string", description: "自定义 URL Slug（可选，留空自动生成）" },
        contentMd: { type: "string", description: "Markdown 正文" },
        deck: { type: "string", description: "副标题/导语" },
        excerpt: { type: "string", description: "文章摘要" },
        categoryId: { type: "integer", description: "分类 ID" },
        category: { type: "string", description: "分类名称或 Slug（未传 categoryId 时自动匹配）" },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "标签列表，如 ['#京都', '#慢旅行']",
        },
        place: { type: "string", description: "地点名称，如 '日本 · 京都'" },
        placeChar: { type: "string", description: "地点短标签/印章字，如 '京都'" },
        coords: { type: "string", description: "经纬度坐标，如 '35°00′N 135°46′E'" },
        coverImage: { type: "string", description: "封面图 URL 或本地文件路径" },
        coverAlt: { type: "string", description: "封面图 Alt 说明" },
        heroCaption: { type: "string", description: "封面图底部题注" },
        notes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              value: { type: "string" },
            },
          },
          description: "侧边手记条目列表",
        },
        keywords: { type: "string", description: "搜索关键词" },
        readTime: { type: "string", description: "阅读时长，如 '5 分钟'" },
        featuredTitle: {
          type: "array",
          items: { type: "string" },
          description: "精选标题两行分段，如 ['第一行', '第二行']",
        },
        isFeatured: { type: "boolean", description: "是否设为首页精选置顶" },
        status: { type: "string", enum: ["draft", "published"], description: "默认 draft" },
        publishedAt: { type: "string", description: "ISO 发布时间" },
        baseDir: { type: "string", description: "解析正文中相对图片路径时的本地基准目录" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_post",
    description:
      "局部更新（PATCH）远端已有文章。只修改传入的字段，不会意外改变现有发布状态；可选传 expectedUpdatedAt 防止覆盖其他端编辑。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "文章 ID（id 与 slug 二选一）" },
        slug: { type: "string", description: "当前文章 Slug（当未传 id 时用于定位文章）" },
        newSlug: { type: "string", description: "若需修改文章 Slug，传此字段" },
        title: { type: "string" },
        contentMd: { type: "string" },
        deck: { type: "string" },
        excerpt: { type: "string" },
        categoryId: { type: ["integer", "null"] },
        category: { type: "string", description: "分类名称或 Slug" },
        tags: { type: "array", items: { type: "string" } },
        place: { type: "string" },
        placeChar: { type: "string" },
        coords: { type: "string" },
        coverImage: { type: "string", description: "封面图 URL 或本地路径" },
        coverAlt: { type: "string" },
        heroCaption: { type: "string" },
        notes: {
          type: "array",
          items: {
            type: "object",
            properties: { label: { type: "string" }, value: { type: "string" } },
          },
        },
        keywords: { type: "string" },
        readTime: { type: "string" },
        featuredTitle: { type: "array", items: { type: "string" } },
        isFeatured: { type: "boolean" },
        status: { type: "string", enum: ["draft", "published"] },
        publishedAt: { type: "string" },
        expectedUpdatedAt: { type: "string", description: "乐观锁时间戳，防止并发覆盖" },
        baseDir: { type: "string", description: "解析相对图片路径的本地基准目录" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "publish_post",
    description: "将草稿文章正式发布为 published 状态，并返回线上访问 URL。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer" },
        slug: { type: "string" },
        resetPublishedAt: { type: "boolean", description: "是否将发布时间刷新为当前时刻" },
        publishedAt: { type: "string", description: "指定发布时间（ISO 字符串）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "unpublish_post",
    description: "将已发布文章撤回为 draft 草稿状态，并返回签名预览 URL。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer" },
        slug: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "delete_post",
    description: "将远端文章移入回收站（需要 posts:delete 权限，且必须显式传 confirm=true）。",
    inputSchema: {
      type: "object",
      required: ["confirm"],
      properties: {
        id: { type: "integer" },
        slug: { type: "string" },
        confirm: { type: "boolean", description: "必须为 true 才执行删除" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "push_markdown",
    description:
      "读取本地 .md 文件（支持 YAML Frontmatter），自动上传封面图与正文引用的本地图片并替换为 /uploads/... URL，创建或更新远端文章。",
    inputSchema: {
      type: "object",
      required: ["filePath"],
      properties: {
        filePath: { type: "string", description: "本地 Markdown 文件路径" },
        id: { type: "integer", description: "指定更新远端哪篇文章 ID（优先于 Frontmatter 中的 id）" },
        status: {
          type: "string",
          enum: ["draft", "published"],
          description: "覆盖 Frontmatter 中的状态；新建未指定时默认 draft",
        },
        updateBySlug: {
          type: "boolean",
          description: "若未传 id，是否根据 slug 自动匹配并更新已有文章（默认 true）",
        },
        syncFrontmatter: {
          type: "boolean",
          description: "推送成功后是否将远端 id/slug/updatedAt 与已上传图片 URL 回写到本地文件（默认 false）",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pull_markdown",
    description: "拉取远端文章并导出为带 YAML Frontmatter 的本地 .md 文件，便于本地长文精修。",
    inputSchema: {
      type: "object",
      required: ["outputPath"],
      properties: {
        id: { type: "integer" },
        slug: { type: "string" },
        outputPath: { type: "string", description: "导出的本地 .md 文件路径" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_categories",
    description: "获取全部分类及各分类下文章数量。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_category",
    description: "新建文章分类。",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", description: "分类名称" },
        slug: { type: "string", description: "URL Slug（可选）" },
        sortOrder: { type: "integer", description: "排序权重，数字越小越靠前" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_category",
    description: "修改现有分类的名称、Slug 或排序。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "integer", description: "分类 ID" },
        name: { type: "string" },
        slug: { type: "string" },
        sortOrder: { type: "integer" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "delete_category",
    description:
      "删除分类（需要 categories:delete 权限）。若分类下仍有文章默认拒绝，需指定 reassignToCategoryId 迁移或传入 force=true。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "integer", description: "待删除分类 ID" },
        reassignToCategoryId: {
          type: "integer",
          description: "删除前将该分类下所有文章迁移到此目标分类 ID",
        },
        force: {
          type: "boolean",
          description: "若为 true，直接删除分类并将旗下文章转为未分类",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_author_profile",
    description: "读取当前「关于作者」完整信息（settings.about）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "update_author_profile",
    description:
      "局部更新「关于作者」信息（settings.about），仅修改传入字段。支持传入本地头像路径 avatarPath 自动上传并设置 avatarUrl。",
    inputSchema: {
      type: "object",
      properties: {
        kicker: { type: "string" },
        title: { type: "string" },
        name: { type: "string", description: "作者名称" },
        role: { type: "string", description: "作者头衔/身份" },
        stamp: { type: "string", description: "印章单字" },
        avatarUrl: { type: "string", description: "头像 URL" },
        avatarPath: { type: "string", description: "本地头像图片路径（自动上传并更新 avatarUrl）" },
        lead: { type: "string", description: "开篇导语" },
        paragraphs: { type: "array", items: { type: "string" }, description: "作者介绍正文段落数组" },
        signature: { type: "string", description: "署名" },
        meta: { type: "string", description: "署名附属时间地点信息" },
        quote: { type: "string", description: "作者引言" },
        facts: {
          type: "array",
          items: {
            type: "object",
            properties: { label: { type: "string" }, value: { type: "string" } },
          },
          description: "作者名片事实条目（如 现居/手记/足迹）",
        },
        socialLinks: {
          type: "array",
          items: {
            type: "object",
            properties: { label: { type: "string" }, url: { type: "string" } },
          },
          description: "社交链接列表",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_site_settings",
    description: "读取博客完整主页配置、作者信息、当前启用模板与可选模板列表。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "update_homepage",
    description:
      "局部更新主页配置（site / hero / storiesSection / closing / footer），仅覆盖传入字段，不影响未传板块与作者信息。",
    inputSchema: {
      type: "object",
      properties: {
        site: {
          type: "object",
          description: "站点元信息：brandName, brandDot, brandSub, title, description, themeColor, favicon",
        },
        hero: {
          type: "object",
          description: "首屏 Hero：kicker, titleLine1, titleLine2, asideText, issueNo, issueDate, footEn",
        },
        storiesSection: {
          type: "object",
          description: "文章列表区：kicker, title, description, featuredTag",
        },
        closing: {
          type: "object",
          description: "文末编者按：quote, cite",
        },
        footer: {
          type: "object",
          description:
            "页脚：description, issue, creditsTitle, creditsBody, creditsLinks, copyright, tagline",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "switch_template",
    description: "切换前台主题模板，或仅生成模板签名预览链接。可用模板 ID 可通过 get_site_overview 或 get_site_settings 的 templates 字段获取。",
    inputSchema: {
      type: "object",
      required: ["template"],
      properties: {
        template: {
          type: "string",
          description: "目标模板 ID（匹配 public/templates/<id>，如 editorial、minimal、gallery 或新增模板）",
        },
        previewOnly: {
          type: "boolean",
          description: "若为 true，不实际切换线上模板，仅返回免登预览 URL",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "export_site_config",
    description: "导出当前站点配置与模板快照（JSON），用于修改前备份或回滚。",
    inputSchema: {
      type: "object",
      properties: {
        outputPath: { type: "string", description: "可选：保存到本地 JSON 文件路径" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "restore_site_config",
    description: "从本地配置快照文件或 JSON 对象恢复站点模板、主页文案与作者信息。",
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "本地快照 JSON 文件路径" },
        snapshot: { type: "object", description: "直接传入快照对象（含 activeTemplate / settings）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_media",
    description: "列出远端媒体图片库已上传文件与目录统计，支持按目录（如 common / _drafts / 文章 Slug）或文章 ID 筛选。",
    inputSchema: {
      type: "object",
      properties: {
        folder: { type: "string", description: "按目录筛选（如 common、_drafts 或文章 Slug）" },
        postId: { type: "integer", description: "按所属文章 ID 筛选" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "upload_media",
    description: "上传本地图片文件到远端媒体库，可指定文章 ID/Slug 存入 /uploads/<slug>/ 目录（未指定则存入 /uploads/common/）。",
    inputSchema: {
      type: "object",
      required: ["filePath"],
      properties: {
        filePath: { type: "string", description: "本地图片文件路径" },
        postId: { type: "integer", description: "关联文章 ID（优先使用该文章目录）" },
        postSlug: { type: "string", description: "关联文章 Slug（无 postId 时按 Slug 建目录）" },
        folder: { type: "string", description: "自定义目录名（如 common）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "delete_media",
    description: "从远端媒体库与磁盘删除图片（需要 media:delete 权限且 confirm=true）。",
    inputSchema: {
      type: "object",
      required: ["id", "confirm"],
      properties: {
        id: { type: "integer", description: "媒体文件 ID" },
        confirm: { type: "boolean", description: "必须为 true 才执行删除" },
      },
      additionalProperties: false,
    },
  },
];

async function executeOperation(client, name, args = {}) {
  switch (name) {
    case "get_site_overview": {
      const [health, whoami, settings, categories, posts] = await Promise.all([
        client.health().catch((e) => ({ ok: false, error: e.message })),
        client.whoami(),
        client.getSettings(),
        client.listCategories(),
        client.listPosts({ limit: 15 }),
      ]);
      return {
        baseUrl: client.baseUrl,
        health,
        auth: whoami,
        activeTemplate: settings.activeTemplate,
        templates: settings.templates || [],
        siteTitle: settings.settings?.site?.title,
        authorName: settings.settings?.about?.name,
        categories: categories.categories,
        recentPosts: (posts.posts || []).map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          status: p.status,
          category: p.category,
          isFeatured: p.isFeatured,
          updatedAt: p.updatedAt,
          url: client.toAbsoluteUrl(`/story/${encodeURIComponent(p.slug)}`),
        })),
      };
    }

    case "list_posts": {
      const res = await client.listPosts(args);
      return {
        total: (res.posts || []).length,
        posts: (res.posts || []).map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          status: p.status,
          categoryId: p.categoryId,
          category: p.category,
          tags: p.tags,
          place: p.place,
          isFeatured: p.isFeatured,
          publishedAt: p.publishedAt,
          updatedAt: p.updatedAt,
          url: client.toAbsoluteUrl(`/story/${encodeURIComponent(p.slug)}`),
        })),
      };
    }

    case "get_post": {
      const res = args.id
        ? await client.getPost(args.id)
        : args.slug
        ? await client.getPostBySlug(args.slug)
        : (() => {
            throw new Error("请提供 id 或 slug");
          })();
      return {
        post: res.post,
        links: formatLinks(client, res.links),
      };
    }

    case "create_post": {
      const baseDir = args.baseDir ? path.resolve(args.baseDir) : process.cwd();
      const cache = new Map();
      const categoryId = await resolveCategoryId(client, {
        categoryId: args.categoryId,
        category: args.category,
      });

      const uploadedImages = [];
      const hasLocalImages = hasLocalImageRefs(args.contentMd, args.coverImage);

      if (!hasLocalImages) {
        const payload = cleanPostPayload({
          title: args.title,
          slug: args.slug,
          contentMd: args.contentMd || "",
          deck: args.deck,
          excerpt: args.excerpt,
          categoryId,
          tags: args.tags,
          place: args.place,
          placeChar: args.placeChar,
          coords: args.coords,
          coverImage: args.coverImage,
          coverAlt: args.coverAlt,
          heroCaption: args.heroCaption,
          notes: args.notes,
          keywords: args.keywords,
          readTime: args.readTime,
          featuredTitle: args.featuredTitle,
          isFeatured: args.isFeatured,
          status: args.status || "draft",
          publishedAt: args.publishedAt,
        });
        const res = await client.createPost(payload);
        return {
          post: res.post,
          links: formatLinks(client, res.links),
          uploadedImages,
        };
      }

      // Create draft post first to obtain final unique post ID & slug before uploading images
      const initialPayload = cleanPostPayload({
        title: args.title,
        slug: args.slug,
        contentMd: "",
        deck: args.deck,
        excerpt: args.excerpt,
        categoryId,
        tags: args.tags,
        place: args.place,
        placeChar: args.placeChar,
        coords: args.coords,
        coverAlt: args.coverAlt,
        heroCaption: args.heroCaption,
        notes: args.notes,
        keywords: args.keywords,
        featuredTitle: args.featuredTitle,
        isFeatured: false,
        status: "draft",
        publishedAt: args.publishedAt,
      });
      const created = await client.createPost(initialPayload);
      const uploadOpts = { postId: created.post.id };

      let coverImage = args.coverImage;
      if (coverImage) {
        const coverRes = await resolveAndUploadLocalImage(
          coverImage,
          baseDir,
          client,
          cache,
          uploadOpts
        );
        coverImage = coverRes.url;
        if (coverRes.uploaded) {
          uploadedImages.push({ localPath: args.coverImage, url: coverRes.url });
        }
      }

      let contentMd = args.contentMd || "";
      if (contentMd) {
        const processed = await processMarkdownLocalImages(
          contentMd,
          baseDir,
          client,
          cache,
          uploadOpts
        );
        contentMd = processed.markdown;
        uploadedImages.push(...processed.uploadedImages);
      }

      const finalPatch = cleanPostPayload({
        coverImage,
        contentMd,
        readTime: args.readTime,
        isFeatured: args.isFeatured,
        status: args.status || "draft",
      });
      const res = await client.patchPost(created.post.id, finalPatch);
      return {
        post: res.post,
        links: formatLinks(client, res.links),
        uploadedImages,
      };
    }

    case "update_post": {
      const targetId = await resolvePostId(client, { id: args.id, slug: args.slug });
      const baseDir = args.baseDir ? path.resolve(args.baseDir) : process.cwd();
      const cache = new Map();
      const uploadOpts = { postId: targetId };
      const categoryId =
        args.categoryId !== undefined || args.category !== undefined
          ? await resolveCategoryId(client, {
              categoryId: args.categoryId,
              category: args.category,
            })
          : undefined;

      const uploadedImages = [];
      let coverImage = args.coverImage;
      if (coverImage) {
        const coverRes = await resolveAndUploadLocalImage(
          coverImage,
          baseDir,
          client,
          cache,
          uploadOpts
        );
        coverImage = coverRes.url;
        if (coverRes.uploaded) {
          uploadedImages.push({ localPath: args.coverImage, url: coverRes.url });
        }
      }

      let contentMd = args.contentMd;
      if (contentMd !== undefined) {
        const processed = await processMarkdownLocalImages(
          contentMd,
          baseDir,
          client,
          cache,
          uploadOpts
        );
        contentMd = processed.markdown;
        uploadedImages.push(...processed.uploadedImages);
      }

      const payload = cleanPostPayload({
        slug: args.newSlug,
        renameSlug: args.newSlug ? true : undefined,
        title: args.title,
        contentMd,
        deck: args.deck,
        excerpt: args.excerpt,
        categoryId,
        tags: args.tags,
        place: args.place,
        placeChar: args.placeChar,
        coords: args.coords,
        coverImage,
        coverAlt: args.coverAlt,
        heroCaption: args.heroCaption,
        notes: args.notes,
        keywords: args.keywords,
        readTime: args.readTime,
        featuredTitle: args.featuredTitle,
        isFeatured: args.isFeatured,
        status: args.status,
        publishedAt: args.publishedAt,
        expectedUpdatedAt: args.expectedUpdatedAt,
      });

      const res = await client.patchPost(targetId, payload);
      return {
        post: res.post,
        links: formatLinks(client, res.links),
        uploadedImages,
      };
    }

    case "publish_post": {
      const targetId = await resolvePostId(client, args);
      const res = await client.publishPost(targetId, {
        resetPublishedAt: Boolean(args.resetPublishedAt),
        publishedAt: args.publishedAt,
      });
      return {
        post: res.post,
        links: formatLinks(client, res.links),
      };
    }

    case "unpublish_post": {
      const targetId = await resolvePostId(client, args);
      const res = await client.unpublishPost(targetId);
      return {
        post: res.post,
        links: formatLinks(client, res.links),
      };
    }

    case "delete_post": {
      if (args.confirm !== true) {
        throw new Error("删除操作必须显式传入 confirm: true");
      }
      const targetId = await resolvePostId(client, args);
      await client.deletePost(targetId);
      return { ok: true, deletedId: targetId };
    }

    case "push_markdown": {
      const absPath = path.resolve(args.filePath);
      if (!fs.existsSync(absPath)) {
        throw new Error(`Markdown 文件不存在: ${absPath}`);
      }
      const raw = fs.readFileSync(absPath, "utf8");
      const { data: fm, body: rawBody } = parseFrontmatter(raw);
      const extracted = fm.title ? { title: String(fm.title), body: rawBody } : extractTitleFromMarkdown(rawBody);
      const title = extracted.title || path.basename(absPath, path.extname(absPath));
      const baseDir = path.dirname(absPath);
      const cache = new Map();

      let targetId = args.id || (fm.id ? Number(fm.id) : null);
      const updateBySlug = args.updateBySlug !== false;
      if (!targetId && updateBySlug && fm.slug) {
        try {
          const existing = await client.getPostBySlug(String(fm.slug));
          targetId = existing.post.id;
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }

      const expectedUpdatedAt = targetId && fm.updatedAt ? String(fm.updatedAt) : undefined;
      if (expectedUpdatedAt) {
        const { post } = await client.getPost(targetId);
        if (new Date(expectedUpdatedAt).getTime() !== new Date(post.updatedAt).getTime()) {
          const error = new Error(`远端文章已更新（${post.updatedAt}）。请获取最新版本并合并后重试。`);
          error.status = 409;
          throw error;
        }
      }

      const categoryId = await resolveCategoryId(client, {
        categoryId: fm.categoryId,
        category: fm.category,
      });

      const nextStatus = args.status || (fm.status === "published" || fm.status === "draft" ? fm.status : undefined);
      const rawCover = fm.coverImage || fm.image;
      const hasLocalImages = hasLocalImageRefs(extracted.body, rawCover);
      const uploadedImages = [];
      let createdNew = false;

      if (!targetId && hasLocalImages) {
        const draftPayload = cleanPostPayload({
          title,
          slug: fm.slug,
          contentMd: "",
          deck: fm.deck,
          excerpt: fm.excerpt,
          categoryId,
          tags: fm.tags,
          place: fm.place,
          placeChar: fm.placeChar,
          coords: fm.coords,
          coverAlt: fm.coverAlt || fm.imageAlt,
          heroCaption: fm.heroCaption,
          notes: fm.notes,
          keywords: fm.keywords,
          featuredTitle: fm.featuredTitle,
          isFeatured: false,
          status: "draft",
          publishedAt: fm.publishedAt,
        });
        const created = await client.createPost(draftPayload);
        targetId = created.post.id;
        createdNew = true;
      }

      const uploadOpts = targetId ? { postId: targetId } : {};
      let coverImage = rawCover;
      if (coverImage) {
        const coverRes = await resolveAndUploadLocalImage(
          coverImage,
          baseDir,
          client,
          cache,
          uploadOpts
        );
        coverImage = coverRes.url;
        if (coverRes.uploaded) {
          uploadedImages.push({ localPath: rawCover, url: coverRes.url });
        }
      }

      const processed = await processMarkdownLocalImages(
        extracted.body,
        baseDir,
        client,
        cache,
        uploadOpts
      );
      uploadedImages.push(...processed.uploadedImages);

      const payload = cleanPostPayload({
        title,
        slug: fm.slug,
        contentMd: processed.markdown,
        deck: fm.deck,
        excerpt: fm.excerpt,
        categoryId,
        tags: fm.tags,
        place: fm.place,
        placeChar: fm.placeChar,
        coords: fm.coords,
        coverImage,
        coverAlt: fm.coverAlt || fm.imageAlt,
        heroCaption: fm.heroCaption,
        notes: fm.notes,
        keywords: fm.keywords,
        readTime: fm.readTime,
        featuredTitle: fm.featuredTitle,
        isFeatured: fm.isFeatured,
        status: nextStatus || (targetId && !createdNew ? undefined : "draft"),
        publishedAt: fm.publishedAt,
        expectedUpdatedAt,
      });

      const res = targetId
        ? await client.patchPost(targetId, payload)
        : await client.createPost(payload);

      if (args.syncFrontmatter) {
        fs.writeFileSync(absPath, serializePostToMarkdown(res.post), "utf8");
      }

      return {
        action: targetId && !createdNew ? "updated" : "created",
        post: res.post,
        links: formatLinks(client, res.links),
        uploadedImages,
        syncedFrontmatter: Boolean(args.syncFrontmatter),
      };
    }

    case "pull_markdown": {
      const res = args.id
        ? await client.getPost(args.id)
        : args.slug
        ? await client.getPostBySlug(args.slug)
        : (() => {
            throw new Error("请提供 id 或 slug");
          })();
      const outPath = path.resolve(args.outputPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, serializePostToMarkdown(res.post), "utf8");
      return {
        ok: true,
        outputPath: outPath,
        postId: res.post.id,
        slug: res.post.slug,
        status: res.post.status,
      };
    }

    case "list_categories": {
      return client.listCategories();
    }

    case "create_category": {
      return client.createCategory({
        name: args.name,
        slug: args.slug,
        sortOrder: args.sortOrder,
      });
    }

    case "update_category": {
      return client.updateCategory(args.id, {
        name: args.name,
        slug: args.slug,
        sortOrder: args.sortOrder,
      });
    }

    case "delete_category": {
      return client.deleteCategory(args.id, {
        force: Boolean(args.force),
        reassignTo: args.reassignToCategoryId,
      });
    }

    case "get_author_profile": {
      const res = await client.getSettings();
      return {
        about: res.settings?.about || {},
        updatedAt: res.updatedAt,
      };
    }

    case "update_author_profile": {
      const aboutPatch = cleanPostPayload({
        kicker: args.kicker,
        title: args.title,
        name: args.name,
        role: args.role,
        stamp: args.stamp,
        avatarUrl: args.avatarUrl,
        lead: args.lead,
        paragraphs: args.paragraphs,
        signature: args.signature,
        meta: args.meta,
        quote: args.quote,
        facts: args.facts,
        socialLinks: args.socialLinks,
      });

      let uploadedAvatar = null;
      const localAvatarInput = args.avatarPath || (args.avatarUrl && fs.existsSync(path.resolve(args.avatarUrl)) ? args.avatarUrl : null);
      if (localAvatarInput) {
        const file = await client.uploadMediaFile(localAvatarInput, { folder: "common" });
        aboutPatch.avatarUrl = file.url;
        uploadedAvatar = file.url;
      }

      if (Object.keys(aboutPatch).length === 0) {
        throw new Error("请至少传入一个需要更新的作者信息字段");
      }

      const res = await client.patchSettings({ settings: { about: aboutPatch } });
      return {
        about: res.settings?.about || {},
        uploadedAvatar,
        updatedAt: res.updatedAt,
      };
    }

    case "get_site_settings": {
      return client.getSettings();
    }

    case "update_homepage": {
      const settingsPatch = cleanPostPayload({
        site: args.site,
        hero: args.hero,
        storiesSection: args.storiesSection,
        closing: args.closing,
        footer: args.footer,
      });
      if (Object.keys(settingsPatch).length === 0) {
        throw new Error("请至少传入一个主页板块（site / hero / storiesSection / closing / footer）");
      }
      const res = await client.patchSettings({ settings: settingsPatch });
      return {
        activeTemplate: res.activeTemplate,
        settings: res.settings,
        updatedAt: res.updatedAt,
        homeUrl: client.toAbsoluteUrl("/"),
      };
    }

    case "switch_template": {
      if (args.previewOnly) {
        const res = await client.getTemplatePreviewLink(args.template);
        return {
          previewOnly: true,
          template: res.template,
          previewUrl: client.toAbsoluteUrl(res.previewUrl),
        };
      }
      const res = await client.patchSettings({ activeTemplate: args.template });
      return {
        previousTemplate: res.previousTemplate,
        activeTemplate: res.activeTemplate,
        homeUrl: client.toAbsoluteUrl("/"),
        updatedAt: res.updatedAt,
      };
    }

    case "export_site_config": {
      const [settingsRes, catsRes] = await Promise.all([
        client.getSettings(),
        client.listCategories(),
      ]);
      const snapshot = {
        exportedAt: new Date().toISOString(),
        sourceUrl: client.baseUrl,
        activeTemplate: settingsRes.activeTemplate,
        settings: settingsRes.settings,
        categories: catsRes.categories,
      };
      if (args.outputPath) {
        const outPath = path.resolve(args.outputPath);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
        return { ok: true, outputPath: outPath, snapshot };
      }
      return snapshot;
    }

    case "restore_site_config": {
      let snapshot = args.snapshot;
      if (args.filePath) {
        const absPath = path.resolve(args.filePath);
        if (!fs.existsSync(absPath)) {
          throw new Error(`配置文件不存在: ${absPath}`);
        }
        snapshot = JSON.parse(fs.readFileSync(absPath, "utf8"));
      }
      if (!snapshot || typeof snapshot !== "object" || (!snapshot.settings && !snapshot.activeTemplate)) {
        throw new Error("无效的站点配置快照（需要包含 settings 或 activeTemplate）");
      }
      const res = await client.patchSettings({
        activeTemplate: snapshot.activeTemplate,
        settings: snapshot.settings,
      });
      return {
        ok: true,
        activeTemplate: res.activeTemplate,
        updatedAt: res.updatedAt,
      };
    }

    case "list_media": {
      const res = await client.listMedia({
        folder: args.folder,
        postId: args.postId,
      });
      return {
        total: (res.media || []).length,
        folders: res.folders || [],
        media: (res.media || []).map((m) => ({
          ...m,
          absoluteUrl: client.toAbsoluteUrl(m.url),
        })),
      };
    }

    case "upload_media": {
      const file = await client.uploadMediaFile(args.filePath, {
        postId: args.postId,
        postSlug: args.postSlug,
        folder: args.folder,
      });
      return {
        file: {
          ...file,
          absoluteUrl: client.toAbsoluteUrl(file.url),
        },
      };
    }

    case "delete_media": {
      if (args.confirm !== true) {
        throw new Error("删除媒体文件必须显式传入 confirm: true");
      }
      await client.deleteMedia(args.id);
      return { ok: true, deletedId: Number(args.id) };
    }

    default:
      throw new Error(`未知工具: ${name}`);
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  executeOperation,
};
