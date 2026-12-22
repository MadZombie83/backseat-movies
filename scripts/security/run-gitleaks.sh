#!/usr/bin/env bash
# Gitleaks secret scan (pinned binary, verified checksum, redacted reports).
#
# Usage:
#   bash scripts/security/run-gitleaks.sh              # git history + working tree
#   bash scripts/security/run-gitleaks.sh --history    # git history only
#   bash scripts/security/run-gitleaks.sh --tree       # working tree only
#   bash scripts/security/run-gitleaks.sh --staged     # staged changes (pre-commit hook)
#
# Exit codes: 0 clean, 1 findings, 2 tool/config failure.
# Secrets are always redacted (--redact) before they reach logs or reports.
# Paths in reports are repository-relative.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

MODE=all
case "${1:-}" in
  --history) MODE=history ;;
  --tree) MODE=tree ;;
  --staged) MODE=staged ;;
  "") MODE=all ;;
  -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
  *) fail "Unknown option: $1" ;;
esac

BIN="$(tool_bin gitleaks GITLEAKS_VERSION)"
ensure_reports_dir
CONFIG_ARGS=()
if [ -f "$REPO_ROOT/.gitleaks.toml" ]; then CONFIG_ARGS=(--config "$REPO_ROOT/.gitleaks.toml"); fi

run_scan() {
  local label="$1"; shift
  local report="$REPORTS_DIR/gitleaks-$label.json"
  log "gitleaks ($label) ..."
  set +e
  ( cd "$REPO_ROOT" && "$BIN" "$@" --redact --no-banner --report-format json --report-path "$report" --exit-code 1 ) >/dev/null 2>"$REPORTS_DIR/gitleaks-$label.log"
  local rc=$?
  set -e
  # Second redaction pass over the log and report (belt and braces).
  node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/gitleaks-$label.log" "$report" >/dev/null 2>&1 || true
  if [ "$rc" = "0" ]; then
    log "gitleaks ($label): clean"
    record_tool_status "gitleaks-$label" pass "no findings"
  elif [ "$rc" = "1" ]; then
    warn "gitleaks ($label): leaks found. See ${report#$REPO_ROOT/} (secrets redacted)."
    record_tool_status "gitleaks-$label" fail "findings in gitleaks-$label.json"
  else
    warn "gitleaks ($label): scan error (exit $rc). See ${REPORTS_DIR#$REPO_ROOT/}/gitleaks-$label.log"
    record_tool_status "gitleaks-$label" fail "tool error exit $rc"
  fi
  return "$rc"
}

rc=0
if [ "$MODE" = "staged" ]; then
  run_scan staged git --staged . "${CONFIG_ARGS[@]}" || rc=$?
else
  if [ "$MODE" = "all" ] || [ "$MODE" = "history" ]; then
    run_scan history git . --log-opts=--all "${CONFIG_ARGS[@]}" || rc=$?
  fi
  if [ "$MODE" = "all" ] || [ "$MODE" = "tree" ]; then
    run_scan tree dir . "${CONFIG_ARGS[@]}" || rc=$?
  fi
fi
exit "$rc"
