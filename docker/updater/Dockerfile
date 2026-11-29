FROM docker:29-cli AS docker
FROM node:22-alpine

ARG VERSION=dev
ARG REVISION=unknown

LABEL org.opencontainers.image.title="Inkframe Updater" \
      org.opencontainers.image.description="Inkframe Docker Compose 自动更新与备份恢复服务" \
      org.opencontainers.image.source="https://github.com/rongtianjie/inkframe" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

RUN apk add --no-cache tar
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
WORKDIR /usr/local/share/inkframe-updater
COPY updater ./updater

ENV BUILD_VERSION="${VERSION}"

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e 'fetch("http://127.0.0.1:3579/health").then(r => { if (!r.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })'

CMD ["node", "updater/server.js"]
