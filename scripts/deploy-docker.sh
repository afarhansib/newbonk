#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="bonk"
DEST="/root/newbonk"
WITH_ENV=0
WITH_DATA=0

usage() {
  cat <<'EOF'
Usage: deploy-docker.sh [options] [remote] [dest]

Sync app code to the VPS and rebuild Docker. By default preserves remote
data/ (skins, SQLite, mob counters) and .env (live credentials).

Options:
  --with-env    Also push local .env (overwrites remote credentials)
  --with-data   Also sync data/ (remote becomes a mirror of local data/)
  -h, --help    Show this help

Examples:
  npm run deploy:bonk
  npm run deploy:bonk -- --with-env
  npm run deploy:bonk -- --with-data
  bash scripts/deploy-docker.sh --with-env --with-data bonk /root/newbonk
EOF
}

POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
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

RSYNC_EXCLUDES=(
  --exclude 'node_modules'
  --exclude '.git'
  --exclude 'bedrock-server-*'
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
