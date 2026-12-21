#!/usr/bin/env bash
# OWASP ZAP baseline scan using the pinned container image (by digest).
# Runs ONLY against a server on this machine (loopback) or the isolated test
# environment marked with ZAP_ISOLATED_TEST_ENV=1. Production is refused by
# zap-guard.mjs before Docker is called. Use synthetic data only.
#
# Usage:
#   bash scripts/security/run-zap-baseline.sh http://127.0.0.1:3000 [zap args]
# Requires: Docker with access to pull the pinned image (first run) and a
# local test server already running with synthetic/demo data.
# Reports: security-reports/zap-baseline.json/.md/.html
# Exit codes: 0 pass/warn, 1 findings worth failing the check, 2 tool error
# (ZAP exit 2 = at least one WARN, standard ZAP baseline behavior; this script
# maps ZAP exit codes to: 0 ok, 1 FAIL-level, 2 other errors. WARN findings are
# kept in the report and are promoted to blocking by the release gate review.)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

TARGET="${1:-}"
[ -n "$TARGET" ] || fail "usage: run-zap-baseline.sh <loopback-test-url>"
shift || true
[ "$(uname -s)" = "Linux" ] || fail "The ZAP container mount path expects Linux/macOS with Docker Desktop file sharing."

node "$SECURITY_DIR/zap-guard.mjs" "$TARGET" || fail "ZAP target refused by safety guard."
command -v docker >/dev/null 2>&1 || fail "Docker is required for ZAP. Install Docker Desktop or run ZAP only in CI."
docker info >/dev/null 2>&1 || fail "Docker daemon is not reachable."

ensure_reports_dir
log "ZAP baseline: $TARGET with $ZAP_IMAGE_REF"
set +e
docker run --rm -v "$REPORTS_DIR:/zap/wrk:rw" -w /zap/wrk "$ZAP_IMAGE_REF" \
  zap-baseline.py -t "$TARGET" -J zap-baseline.json -w zap-baseline.md -r zap-baseline.html \
  -x zap-baseline.xml "$@" 2>&1 | tee "$REPORTS_DIR/zap-baseline.log" >&2
zap_rc=${PIPESTATUS[0]}
set -e
node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/zap-baseline.log" "$REPORTS_DIR/zap-baseline.json" "$REPORTS_DIR/zap-baseline.md" >/dev/null 2>&1 || true
case "$zap_rc" in
  0) log "ZAP baseline: PASS"; record_tool_status zap-baseline pass "PASS"; exit 0 ;;
  1) warn "ZAP baseline: FAIL-level findings. See $REPORTS_DIR/zap-baseline.md"; record_tool_status zap-baseline fail "FAIL-level findings"; exit 1 ;;
  2) warn "ZAP baseline: WARN-level findings. See $REPORTS_DIR/zap-baseline.md"; record_tool_status zap-baseline fail "WARN-level findings"; exit 1 ;;
  *) warn "ZAP baseline: tool error (exit $zap_rc)"; record_tool_status zap-baseline fail "tool error exit $zap_rc"; exit 2 ;;
esac
