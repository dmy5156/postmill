#!/usr/bin/env bash
# Synthetic data only. No published ports, staging credentials or application image.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
work=$(mktemp -d)
export DRILL_PROJECT="ckdrill$(date +%s)$$"
redis=redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
node --input-type=module >"$work/offline.env" <<'JS'
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
for (const [,name] of readFileSync('staging.env.example','utf8').matchAll(/^([A-Z_]+)=$/gm))
  console.log(name+'='+(name==='STAGE_SOURCE_DIR'?'/tmp':randomBytes(32).toString('hex')));
JS
dc() { docker compose --env-file "$work/offline.env" -p "$DRILL_PROJECT" -f compose.yaml "$@"; }
cleanup() {
  dc down -v
  for volume in uploads archives; do
    docker volume rm "${DRILL_PROJECT}_$volume" >/dev/null || true
  done
}
trap cleanup EXIT
dc up -d --wait postgres redis
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U stage -d stage -c 'CREATE TABLE marker(id int PRIMARY KEY); INSERT INTO marker VALUES (12);'
dc exec -T redis redis-cli SET rehearsal intact | grep -qx OK
for volume in uploads archives; do
  name=${DRILL_PROJECT}_$volume
  docker volume create --label "com.docker.compose.project=$DRILL_PROJECT" "$name" >/dev/null
  docker run --rm --network none -v "$name:/snapshot" "$redis" sh -ec 'echo intact >/snapshot/marker'
done
bash backup.sh "$work/offline.env" "$work/snapshot"
cd "$work/snapshot"
sha256sum -c SHA256SUMS
cd - >/dev/null
dc exec -T postgres createdb -U stage restored
dc exec -T postgres pg_restore --exit-on-error -U stage -d restored <"$work/snapshot/db.dump"
dc exec -T postgres psql -U stage -d restored -Atc 'select id from marker' | grep -qx 12
docker run --rm -i --network none "$redis" sh -ec \
  'cat >dump.rdb; redis-server --daemonize yes; sleep 1; test "$(redis-cli GET rehearsal)" = intact' <"$work/snapshot/dump.rdb"
for volume in uploads archives; do
  docker run --rm -i --network none "$redis" sh -ec \
    'tar xf -; test "$(cat marker)" = intact' <"$work/snapshot/$volume.tar"
done
echo 'PostgreSQL, Redis, uploads and archives restored'
