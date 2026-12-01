#!/usr/bin/env bash
# Update Car Tracker on the homelab: pull the latest code, rebuild the image,
# restart the container, and show its status.
#
#   cd /DATA/AppData/car-tracker/repo && sudo ./update.sh
#
# The previous image is kept as car-tracker:previous for a quick rollback
# (see README, "Roll back").
set -euo pipefail

cd "$(dirname "$0")"
DATA_DIR=/DATA/AppData/car-tracker/pb_data

if [ ! -d "$DATA_DIR" ]; then
  echo "Missing $DATA_DIR. Create it first (README: first start)." >&2
  exit 1
fi

# ZimaOS keeps /root read-only, so "sudo docker compose build" can't create
# /root/.docker. Use ZimaOS's writable Docker config folder instead.
if [ -z "${DOCKER_CONFIG:-}" ] && [ -d /DATA/.docker ]; then
  export DOCKER_CONFIG=/DATA/.docker
fi

# Use the host's git if there is one, otherwise run git in a container.
if command -v git >/dev/null 2>&1; then
  # safe.directory: allow running as root (sudo) on a checkout owned by your user
  GIT=(git -c safe.directory="$PWD")
else
  GIT=(docker run --rm -v /DATA/AppData/car-tracker:/DATA/AppData/car-tracker -w "$PWD" alpine/git:v2.52.0 -c safe.directory="$PWD")
fi

# Keep the image that's running now, so a bad update can be undone in seconds.
if docker image inspect car-tracker:local >/dev/null 2>&1; then
  docker image tag car-tracker:local car-tracker:previous
fi

echo "==> git pull"
"${GIT[@]}" pull --ff-only
"${GIT[@]}" --no-pager log -1 --format='    now at %h  %s (%cr)'

echo "==> docker compose up -d --build"
docker compose up -d --build

echo "==> waiting for the health check"
for _ in $(seq 1 30); do
  state=$(docker inspect -f '{{.State.Health.Status}}' car-tracker 2>/dev/null || echo unknown)
  [ "$state" = "starting" ] || break
  sleep 2
done

echo
docker compose ps
echo
docker compose logs --tail 15 car-tracker
