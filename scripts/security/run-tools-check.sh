#!/usr/bin/env bash
# Quick pre-flight check used by CI jobs that only need the lock file and Docker
# (for example the ZAP baseline job). Fails closed when the lock is missing or
# Docker is not usable, before a test server is started.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
log "lock file OK: $LOCK_FILE (schema $LOCK_SCHEMA, updated $LOCK_UPDATED)"
if [ "${REQUIRE_DOCKER:-0}" = "1" ]; then
  command -v docker >/dev/null 2>&1 || fail "Docker is required for this job."
  docker info >/dev/null 2>&1 || fail "Docker daemon is not reachable."
  log "docker OK; ZAP image pinned to $ZAP_IMAGE_REF"
fi
if [ "${REQUIRE_DOCKER:-0}" != "1" ]; then
  log "docker present: $(command -v docker >/dev/null 2>&1 && echo yes || echo no)"
fi
