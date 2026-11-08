#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="${1:-bonk}"
DEST="${2:-/root/newbonk}"

echo "→ Syncing to ${REMOTE}:${DEST}"
rsync -avz --delete \
  --exclude 'node_modules' \
  --exclude '.git' \
  --exclude 'bedrock-server-*' \
  "${ROOT}/" "${REMOTE}:${DEST}/"

echo "→ Building and starting Docker on ${REMOTE}"
ssh "${REMOTE}" "cd ${DEST} && docker compose up -d --build"

echo "→ Logs: ssh ${REMOTE} 'cd ${DEST} && docker compose logs -f --tail=50'"
