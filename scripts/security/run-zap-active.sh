#!/usr/bin/env bash
# OWASP ZAP active scan — ONLY against the isolated test environment.
# Never run this against production or against a server holding real data.
# The target must be loopback or a host marked as the isolated test
# environment (ZAP_ISOLATED_TEST_ENV=1) and must not match the forbidden
# production host list. Synthetic data only.
#
# Usage:
#   ZAP_ISOLATED_TEST_ENV=1 bash scripts/security/run-zap-active.sh <isolated-test-url>
# The extra flag --i-understand-active-scan is required so this cannot run by accident.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

TARGET="${1:-}"; shift || true
[ -n "$TARGET" ] || fail "usage: run-zap-active.sh <isolated-test-url> --i-understand-active-scan"
CONFIRM=0
for a in "$@"; do [ "$a" = "--i-understand-active-scan" ] && CONFIRM=1; done
[ "$CONFIRM" = "1" ] || fail "Active scan refused: add --i-understand-active-scan after confirming the target is the isolated test environment with synthetic data only."

node "$SECURITY_DIR/zap-guard.mjs" "$TARGET" --active || fail "ZAP target refused by safety guard."
command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || fail "Docker is required for ZAP."

ensure_reports_dir
log "ZAP ACTIVE scan (isolated test environment only): $TARGET"
set +e
docker run --rm -v "$REPORTS_DIR:/zap/wrk:rw" -w /zap/wrk "$ZAP_IMAGE_REF" \
  zap-full-scan.py -t "$TARGET" -J zap-active.json -w zap-active.md -r zap-active.html \
  -x zap-active.xml "$@" 2>&1 | tee "$REPORTS_DIR/zap-active.log" >&2
zap_rc=${PIPESTATUS[0]}
set -e
node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/zap-active.log" "$REPORTS_DIR/zap-active.json" "$REPORTS_DIR/zap-active.md" >/dev/null 2>&1 || true
case "$zap_rc" in
  0) log "ZAP active scan: PASS"; record_tool_status zap-active pass "PASS"; exit 0 ;;
  1|2) warn "ZAP active scan: findings (exit $zap_rc). See $REPORTS_DIR/zap-active.md"; record_tool_status zap-active fail "findings (exit $zap_rc)"; exit 1 ;;
  *) warn "ZAP active scan: tool error (exit $zap_rc)"; record_tool_status zap-active fail "tool error exit $zap_rc"; exit 2 ;;
esac
