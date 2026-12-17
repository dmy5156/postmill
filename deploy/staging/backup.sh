#!/usr/bin/env bash
# Run on the staging host after pausing dispatch and stopping all writers.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
envfile=${1:?absolute path to staging environment}
out=${2:?new absolute backup directory on encrypted storage}
[[ $envfile == /* && $out == /* ]]
project=${DRILL_PROJECT:-creatorkit-staging}
[[ $project == creatorkit-staging || $project =~ ^ckdrill[0-9]+$ ]]
dc() { docker compose --env-file "$envfile" -p "$project" -f compose.yaml -f compose.staging.yaml "$@"; }
writers=$(dc ps --status running -q app migrate)
[[ -z "$writers" ]] || { echo 'Stop staging writers first' >&2; exit 1; }
mkdir -m 700 "$out"
dc exec -T postgres pg_dump -Fc -U stage -d stage >"$out/db.dump"
dc exec -T redis redis-cli SAVE | grep -qx OK
dc exec -T redis cat /data/dump.rdb >"$out/dump.rdb"
for volume in uploads archives; do
  name=${project}_${volume}
  [[ $(docker volume inspect -f '{{index .Labels "com.docker.compose.project"}}' "$name") == "$project" ]]
  docker run --rm --network none --mount "type=volume,src=$name,dst=/snapshot,readonly" \
    redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe \
    tar -C /snapshot -cf - . >"$out/$volume.tar"
done
(cd "$out" && sha256sum db.dump dump.rdb uploads.tar archives.tar >SHA256SUMS)
