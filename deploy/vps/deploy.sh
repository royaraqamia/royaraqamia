#!/usr/bin/env bash
# Pull the published image, prove it boots beside the live container, then swap.
#
# Run from /opt/royaraqamia with: bash deploy.sh
#
# The live container must never be the first process to run a new image (#2415,
# #2426). The candidate answers `/manifest.json` on its own first, and only then
# is the digest pinned and the stack recreated. `compose.yaml` names the digest
# that served, so a rollback is the previous digest rather than a moving tag
# (ADR-0272).
set -euo pipefail

cd "$(dirname "$0")"

readonly image='ghcr.io/royaraqamia/royaraqamia'
readonly live='royaraqamia'
readonly candidate='royaraqamia-candidate'
readonly rollback='compose.yaml.previous'
readonly manifest_probe="fetch('http://127.0.0.1:3000/manifest.json').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# The healthcheck's own read, from inside the container: the app port is never
# published on the host.
probe() {
  docker exec "$1" node -e "$manifest_probe"
}

# What a tag or an image ID resolves to, so the same bytes can be named later.
digest_of() {
  docker image inspect --format '{{index .RepoDigests 0}}' "$1" 2>/dev/null || true
}

# Wait for a container to answer, and give up as soon as it has stopped: a boot
# that exits is a fact now, not something to wait 150 s for.
wait_for() {
  for _ in $(seq 1 "$2"); do
    if probe "$1" >/dev/null 2>&1; then return 0; fi
    if [ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || echo false)" != true ]; then
      return 1
    fi
    sleep 5
  done
  return 1
}

# The digest the box is serving now, if it is serving one. A rollback to it is
# the artifact that was last healthy, not whatever the tag points at by then.
serving_digest=''
serving="$(docker inspect --format '{{.Image}}' "$live" 2>/dev/null || true)"
if [ -n "$serving" ]; then serving_digest="$(digest_of "$serving")"; fi

docker pull "${image}:latest"
next="$(digest_of "${image}:latest")"
if [ -z "$next" ]; then
  echo "could not resolve a digest for ${image}:latest" >&2
  exit 1
fi

# A candidate left behind by a killed deploy would clash with the name, and a
# container nobody tracks is worse than one removed here.
docker rm -f "$candidate" >/dev/null 2>&1 || true
trap 'docker rm -f "$candidate" >/dev/null 2>&1 || true' EXIT

# The same environment as the live container, minus the network and the name:
# what the candidate proves is that the artifact starts under this deployment.
docker run --detach --name "$candidate" \
  --env-file .env \
  --memory 2g \
  "$next" >/dev/null

if ! wait_for "$candidate" 24; then
  docker logs --tail 50 "$candidate" >&2 || true
  echo "the candidate never answered /manifest.json; ${live} keeps serving" >&2
  exit 1
fi
docker rm -f "$candidate" >/dev/null
trap - EXIT

# Pin the digest the candidate proved, and keep the one the box was serving so
# a failed swap — or a person — can put it back with one `cp`.
if [ -n "$serving_digest" ]; then
  sed "s|^    image: ${image}.*|    image: ${serving_digest}|" compose.yaml > "$rollback"
else
  rm -f "$rollback"
fi
sed -i "s|^    image: ${image}.*|    image: ${next}|" compose.yaml
if ! grep -qF "    image: ${next}" compose.yaml; then
  echo "could not pin ${next} in compose.yaml" >&2
  exit 1
fi

docker compose up -d --remove-orphans

for _ in $(seq 1 30); do
  if docker compose exec -T app node -e "$manifest_probe"; then
    echo "origin healthy on ${next}"
    exit 0
  fi
  sleep 5
done

# The candidate answered, so this is the swap's failure rather than the
# artifact's: go back to the digest that was healthy instead of staying down.
if [ -f "$rollback" ]; then
  echo "the swap did not come up; restoring the previous digest" >&2
  cp -p "$rollback" compose.yaml
  docker compose up -d --remove-orphans || true
fi
echo "origin did not become healthy within 150 s" >&2
exit 1
