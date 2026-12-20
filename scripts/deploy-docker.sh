#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="bonk"
DEST="/root/newbonk"
WITH_ENV=0
WITH_DATA=0
WEB_ONLY=0
REMOTE_BUILD=0
IMAGE_NAME="newbonk-bot:latest"

usage() {
  cat <<'EOF'
Usage: deploy-docker.sh [options] [remote] [dest]

Build the Docker image locally, stream it to the VPS, and restart the container.
By default preserves remote data/ (skins, SQLite, mob counters) and .env (live credentials).

Options:
  --web           Build web-next locally and hot-update the running container (no restart)
  --remote-build  Sync source and build Docker on the VPS instead of locally
  --with-env      Also push local .env (overwrites remote credentials)
  --with-data     Also sync data/ (remote becomes a mirror of local data/)
  -h, --help      Show this help

Examples:
  npm run deploy:bonk
  npm run deploy:bonk:web
  npm run deploy:bonk -- --with-env
  npm run deploy:bonk -- --remote-build
  bash scripts/deploy-docker.sh --with-env --with-data bonk /root/newbonk
EOF
}

POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --web) WEB_ONLY=1; shift ;;
    --remote-build) REMOTE_BUILD=1; shift ;;
    --with-env) WITH_ENV=1; shift ;;
    --with-data) WITH_DATA=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; POSITIONAL+=("$@"); break ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *) POSITIONAL+=("$1"); shift ;;
  esac
done

if [[ ${#POSITIONAL[@]} -ge 1 ]]; then REMOTE="${POSITIONAL[0]}"; fi
if [[ ${#POSITIONAL[@]} -ge 2 ]]; then DEST="${POSITIONAL[1]}"; fi
if [[ ${#POSITIONAL[@]} -gt 2 ]]; then
  echo "Too many arguments." >&2
  usage >&2
  exit 1
fi

if [[ "$WEB_ONLY" -eq 1 ]]; then
  echo "→ Building web-next locally"
  npm --prefix "${ROOT}/web-next" run build
  echo "→ Syncing web-next/dist to ${REMOTE}:${DEST}/web-next/dist"
  ssh "${REMOTE}" "mkdir -p ${DEST}/web-next/dist"
  rsync -avz --delete "${ROOT}/web-next/dist/" "${REMOTE}:${DEST}/web-next/dist/"
  echo "→ Updating running container newbonk-bot"
  ssh "${REMOTE}" "set -e
    if [ \"\$(docker inspect -f '{{.State.Running}}' newbonk-bot 2>/dev/null || echo false)\" != 'true' ]; then
      echo 'Container newbonk-bot is not running. Run npm run deploy:bonk for a full build.' >&2
      exit 1
    fi
    docker exec newbonk-bot sh -c 'mkdir -p /app/web-next/dist && rm -rf /app/web-next/dist/*'
    docker cp '${DEST}/web-next/dist/.' newbonk-bot:/app/web-next/dist/"
  echo "→ Web UI updated live in newbonk-bot (no restart needed)"
  exit 0
fi

if [[ "$REMOTE_BUILD" -eq 0 ]]; then
  REMOTE_ARCH="$(ssh "${REMOTE}" 'uname -m')"
  case "${REMOTE_ARCH}" in
    x86_64|amd64) PLATFORM="linux/amd64" ;;
    aarch64|arm64) PLATFORM="linux/arm64" ;;
    *)
      echo "Unsupported remote architecture: ${REMOTE_ARCH}" >&2
      exit 1
      ;;
  esac

  echo "→ Building ${IMAGE_NAME} locally for ${PLATFORM}"
  docker build --platform "${PLATFORM}" -t "${IMAGE_NAME}" "${ROOT}"

  echo "→ Syncing docker-compose.yml to ${REMOTE}:${DEST}"
  ssh "${REMOTE}" "mkdir -p ${DEST}"
  rsync -avz "${ROOT}/docker-compose.yml" "${REMOTE}:${DEST}/docker-compose.yml"

  if [[ "$WITH_ENV" -eq 1 ]]; then
    echo "⚠  --with-env: remote .env will be overwritten by local"
    rsync -avz "${ROOT}/.env" "${REMOTE}:${DEST}/.env"
  fi
  if [[ "$WITH_DATA" -eq 1 ]]; then
    echo "⚠  --with-data: remote data/ will mirror local (extra skins/DB rows on VPS will be deleted)"
    rsync -avz --delete "${ROOT}/data/" "${REMOTE}:${DEST}/data/"
  fi

  echo "→ Streaming ${IMAGE_NAME} to ${REMOTE} (gzip)"
  docker save "${IMAGE_NAME}" | gzip -1 | ssh "${REMOTE}" 'gunzip | docker load'

  echo "→ Starting container on ${REMOTE} (no remote build)"
  ssh "${REMOTE}" "cd ${DEST} && docker compose up -d --no-build && docker image prune -f >/dev/null 2>&1 || true"

  echo "→ Logs: ssh ${REMOTE} 'cd ${DEST} && docker compose logs -f --tail=50'"
  exit 0
fi

RSYNC_EXCLUDES=(
  --exclude 'node_modules'
  --exclude '.git'
  --exclude 'bedrock-server-*'
  --exclude 'web-next/dist'
)

PRESERVE=()
if [[ "$WITH_DATA" -eq 0 ]]; then
  RSYNC_EXCLUDES+=(--exclude 'data/')
  PRESERVE+=('data/')
else
  echo "⚠  --with-data: remote data/ will mirror local (extra skins/DB rows on VPS will be deleted)"
fi

if [[ "$WITH_ENV" -eq 0 ]]; then
  RSYNC_EXCLUDES+=(--exclude '.env')
  PRESERVE+=('.env')
else
  echo "⚠  --with-env: remote .env will be overwritten by local"
fi

if [[ ${#PRESERVE[@]} -gt 0 ]]; then
  echo "→ Syncing code to ${REMOTE}:${DEST} (preserving ${PRESERVE[*]})"
else
  echo "→ Syncing code + data/ + .env to ${REMOTE}:${DEST}"
fi

# --delete removes obsolete *included* paths on the VPS; excluded paths stay.
rsync -avz --delete \
  "${RSYNC_EXCLUDES[@]}" \
  "${ROOT}/" "${REMOTE}:${DEST}/"

echo "→ Building and starting Docker on ${REMOTE}"
ssh "${REMOTE}" "cd ${DEST} && docker compose up -d --build"

echo "→ Logs: ssh ${REMOTE} 'cd ${DEST} && docker compose logs -f --tail=50'"
