#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
root=$PWD
deploy=$(mktemp -d /tmp/inkframe-compose-test.XXXXXX)
deploy=$(cd "$deploy" && pwd -P)
project="inkframe-test-$(basename "$deploy" | tr '[:upper:]' '[:lower:]' | cut -d. -f2)"
registry_container="$project-registry"
compose=(docker compose --project-directory "$deploy" -f "$deploy/docker-compose.hub.yml"
  -f "$deploy/docker-compose.updater.yml" -f "$deploy/.inkframe-update/image.yml" --profile updates)
repo=
cleanup() {
  "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  docker rm -f "$registry_container" >/dev/null 2>&1 || true
  if [[ -n "$repo" ]]; then
    docker image rm "$repo:v1.0.0" "$repo:v1.0.1" "$repo:v1.0.2" >/dev/null 2>&1 || true
  fi
  docker image rm "johnnyrong/inkframe-updater:$project" >/dev/null 2>&1 || true
  rm -rf "$deploy"
}
trap cleanup EXIT
docker run -d --name "$registry_container" -p 127.0.0.1::5000 registry:3 >/dev/null
repo="$(docker port "$registry_container" 5000/tcp)/inkframe"
mkdir "$deploy/.inkframe-update"
printf 'services: {}\n' > "$deploy/.inkframe-update/image.yml"
cp docker-compose.updater.yml "$deploy/"
sed "s|johnnyrong/inkframe:\${IMAGE_TAG:-v1.0.0}|$repo:v1.0.0|" docker-compose.hub.yml |
  sed 's/"127.0.0.1:${PORT:-3000}:3000"/"127.0.0.1::3000"/' > "$deploy/docker-compose.hub.yml"
cat > "$deploy/.env" <<ENV
COMPOSE_PROJECT_NAME=$project
UPDATE_DEPLOY_DIR=$deploy
UPDATE_ADMIN_ORIGIN=http://127.0.0.1
UPDATE_INTERNAL_TOKEN=fixture-only-token-with-more-than-32-bytes
ADMIN_PASSWORD=fixture-only-password
SESSION_SECRET=fixture-only-session-with-more-than-32-bytes
POSTGRES_PASSWORD=fixture-only-database
UPDATER_TAG=$project
ENV
docker build -q -f docker/updater/Dockerfile -t "johnnyrong/inkframe-updater:$project" .
docker build -q --build-arg VERSION=v1.0.0 -t "$repo:v1.0.0" .
docker build -q --build-arg VERSION=v1.0.1 --build-arg UPGRADE_COMPATIBLE_FROM=v1.0.0 \
  --build-arg UPGRADE_COMPATIBLE_THROUGH=v1.0.0 -t "$repo:v1.0.1" .
cat > "$deploy/failed.Dockerfile" <<DOCKERFILE
FROM $repo:v1.0.1
LABEL org.opencontainers.image.version=v1.0.2 io.inkframe.upgrade.compatible-from=v1.0.1 io.inkframe.upgrade.compatible-through=v1.0.1
COPY failed-image.js /app/failed-image.js
CMD ["node", "/app/failed-image.js"]
DOCKERFILE
cp "$root/test/fixtures/updater/failed-image.js.txt" "$deploy/failed-image.js"
docker build -q -f "$deploy/failed.Dockerfile" -t "$repo:v1.0.2" "$deploy"
push_digest() {
  docker push "$1" | awk '/digest: sha256:/ {print $3}'
}
old=$(push_digest "$repo:v1.0.0")
healthy=$(push_digest "$repo:v1.0.1")
broken=$(push_digest "$repo:v1.0.2")
[[ "$old" == sha256:* && "$healthy" == sha256:* && "$broken" == sha256:* ]]
docker pull "$repo@$old" >/dev/null
"${compose[@]}" up -d --wait --wait-timeout 60
app_url="http://$("${compose[@]}" port app 3000)"
curl -fsS -c "$deploy/test-cookies" -H 'Content-Type: application/json' \
  --data '{"username":"admin","password":"fixture-only-password"}' "$app_url/api/auth/login" >/dev/null
settings() {
  curl -fsS -b "$deploy/test-cookies" -X PUT -H 'Origin: http://127.0.0.1' \
    -H 'Content-Type: application/json' --data "$1" "$app_url/api/admin/updates/settings"
}
settings '{"scheduledCheckEnabled":true}' | grep -q '"scheduledCheckEnabled":true'
"${compose[@]}" restart updater
for attempt in {1..20}; do
  status=$(curl -fsS -b "$deploy/test-cookies" "$app_url/api/admin/updates" 2>/dev/null) && break
  sleep 1
done
grep -q '"scheduledCheckEnabled":true' <<< "$status"
settings '{"scheduledCheckEnabled":false}' | grep -q '"scheduledCheckEnabled":false'
echo "Verified Admin scheduling setting persists across updater restart."
"${compose[@]}" exec -T postgres psql -U blog -d blog -v ON_ERROR_STOP=1 \
  -c "CREATE TABLE updater_fixture (marker text); INSERT INTO updater_fixture VALUES ('before');" >/dev/null
"${compose[@]}" exec -T app sh -c 'printf before > /app/uploads/fixture.txt'
"${compose[@]}" exec -T updater node - "$repo" "$healthy" "$broken" < "$root/test/fixtures/updater/exercise.js.txt"
"${compose[@]}" up -d --wait --wait-timeout 60
[[ "$("${compose[@]}" exec -T postgres psql -U blog -d blog -Atc 'select marker from updater_fixture')" == before ]]
[[ -z "$("${compose[@]}" exec -T postgres psql -U blog -d blog -Atc "select to_regclass('updater_fixture_new')")" ]]
"${compose[@]}" exec -T app sh -c 'test "$(cat /app/uploads/fixture.txt)" = before && test ! -e /app/uploads/new-file.txt'
echo "Verified Compose re-apply, PostgreSQL row and schema, and uploaded files after rollback."
