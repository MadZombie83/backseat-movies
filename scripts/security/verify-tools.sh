#!/usr/bin/env bash
# Print the installed tool versions and compare them with the lock file.
# Exit 0 only when every required tool for this platform matches the lock.
# Usage: bash scripts/security/verify-tools.sh [--list-lock]
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

if [ "${1:-}" = "--list-lock" ]; then
  printf 'lock: %s (schema %s, updated %s)\n' "$LOCK_FILE" "$LOCK_SCHEMA" "$LOCK_UPDATED"
  for v in GITLEAKS_VERSION OSV_SCANNER_VERSION TRIVY_VERSION SEMGREP_VERSION ZAP_VERSION FAST_CHECK_VERSION HYPOTHESIS_VERSION; do
    printf '  %-22s %s\n' "$v" "${!v}"
  done
  exit 0
fi

status=0
check() {
  local name="$1" ver_var="$2" expected="${!2}" bin actual
  if ! bin="$(tool_bin "$name" "$ver_var" 2>/dev/null)"; then
    if [ -x "$TOOLS_DIR/semgrep-venv/bin/semgrep" ] && [ "$name" = "semgrep" ]; then bin="$TOOLS_DIR/semgrep-venv/bin/semgrep"; else
      printf 'MISSING  %-12s expected %s\n' "$name" "$expected"; status=1; return; fi
  fi
  actual="$(tool_version "$name" "$bin" || true)"
  if printf '%s' "$actual" | grep -q "$expected"; then
    printf 'OK       %-12s %s\n' "$name" "$actual"
  else
    printf 'MISMATCH %-12s expected %s, got: %s\n' "$name" "$expected" "$actual"; status=1
  fi
}

check gitleaks GITLEAKS_VERSION
check osv-scanner OSV_SCANNER_VERSION
check trivy TRIVY_VERSION
check semgrep SEMGREP_VERSION

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  printf 'INFO     %-12s ZAP image pinned to %s\n' zap "$ZAP_IMAGE_REF"
else
  printf 'INFO     %-12s Docker not available locally; ZAP baseline runs in CI (image %s)\n' zap "$ZAP_IMAGE_REF"
fi

printf 'lock: %s\n' "$LOCK_FILE"
exit "$status"
