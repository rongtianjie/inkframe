FROM node:22-alpine

# 构建元数据（CI 与本地发布时通过 --build-arg 注入）
ARG VERSION=dev
ARG REVISION=unknown
ARG UPGRADE_COMPATIBLE_FROM
ARG UPGRADE_COMPATIBLE_THROUGH
ARG UPGRADE_COMPATIBILITY

LABEL org.opencontainers.image.title="Field Notes Blog" \
      org.opencontainers.image.description="个人博客系统（Express + PostgreSQL）：多模板切换、Markdown/富文本编辑、MCP/CLI 远程管理" \
      org.opencontainers.image.source="https://github.com/rongtianjie/inkframe" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      io.inkframe.upgrade.compatible-from="${UPGRADE_COMPATIBLE_FROM}" \
      io.inkframe.upgrade.compatible-through="${UPGRADE_COMPATIBLE_THROUGH}" \
      io.inkframe.upgrade.compatibility="${UPGRADE_COMPATIBILITY}"

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY --chown=node:node src ./src
COPY --chown=node:node public ./public

# 上传目录需对 node 用户可写；命名卷首次挂载时会继承该目录属主
RUN mkdir -p /app/uploads && chown node:node /app/uploads

ENV NODE_ENV=production \
    PORT=3100 \
    BUILD_VERSION="${VERSION}"

USER node

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3100}/api/health" >/dev/null 2>&1 || exit 1

CMD ["node", "src/server.js"]
