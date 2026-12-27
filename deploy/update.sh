#!/bin/sh
# Check for a release and keep the last healthy image available for rollback.
set -eu
cd "$(dirname "$0")"

failed_file="${STATE_DIRECTORY:-/var/lib/highground-update}/rejected-image"
candidate_ref=highground-deploy:candidate
rollback_ref=highground-deploy:rollback

start_image()
{
  STARFIGHT_IMAGE="$1" docker compose up -d --pull never --wait --wait-timeout 90 highground
}

health()
{
  docker container inspect -f '{{.State.Health.Status}}' highground 2>/dev/null
}

rollback()
{
  if docker image inspect "$rollback_ref" >/dev/null 2>&1 && start_image "$rollback_ref"; then
    echo "Highground restored the previous healthy image."
  else
    echo "Highground could not restore the previous image." >&2
  fi
  exit 1
}

target=$(docker compose config --images)
docker compose pull --quiet highground
candidate=$(docker image inspect -f '{{.Id}}' "$target")
running=$(docker container inspect -f '{{.Image}}' highground 2>/dev/null || true)
status=$(health || true)

if [ "$candidate" = "$running" ] && [ "$status" = healthy ]; then
  exit 0
fi

if [ -f "$failed_file" ] && [ "$(cat "$failed_file")" = "$candidate" ]; then
  if [ "$status" != healthy ]; then
    rollback
  fi
  exit 0
fi

if [ "$status" = healthy ]; then
  docker image tag "$running" "$rollback_ref"
fi

docker image tag "$candidate" "$candidate_ref"
if start_image "$candidate_ref"; then
  rm -f "$failed_file"
  echo "Highground updated to $target ($candidate)."
  docker image prune -f --filter "label=org.opencontainers.image.title=starfight" >/dev/null || true
  exit 0
fi

printf '%s\n' "$candidate" > "$failed_file"
echo "Highground rejected $target ($candidate) after startup or health check failed." >&2
rollback
