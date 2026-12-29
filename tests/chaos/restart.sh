#!/usr/bin/env bash
set -euo pipefail
# Run only against an isolated, disposable Compose stack.
: "${QUEUEFORGE_CHAOS_PROJECT:?Set QUEUEFORGE_CHAOS_PROJECT to a disposable Compose project name}"
export COMPOSE_PROJECT_NAME="$QUEUEFORGE_CHAOS_PROJECT"
docker compose up -d --scale scheduler=2 --scale worker=2
node tests/chaos/restart.mjs
