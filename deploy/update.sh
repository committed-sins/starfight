#!/bin/sh
# Run by starfight-update.timer on jaedenar every 2 minutes (outbound only, no inbound access needed).
# Pulls the image; `up -d` only recreates the container when a new release changed the image.
set -eu
cd /opt/starfight
docker compose pull --quiet starfight
before=$(docker inspect -f '{{.Image}}' starfight 2>/dev/null || echo none)
docker compose up -d starfight
after=$(docker inspect -f '{{.Image}}' starfight)
if [ "$before" != "$after" ]; then
  echo "starfight updated: $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' starfight)"
  docker image prune -f --filter "label=org.opencontainers.image.title=starfight" >/dev/null || true
fi
