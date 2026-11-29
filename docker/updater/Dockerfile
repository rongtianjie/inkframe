FROM docker:29-cli AS docker
FROM node:22-alpine

RUN apk add --no-cache tar
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
WORKDIR /usr/local/share/inkframe-updater
COPY updater ./updater
CMD ["node", "updater/server.js"]
