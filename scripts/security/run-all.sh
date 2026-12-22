#!/usr/bin/env bash
# Run the full local security pipeline for this repository with pinned tools.
#   Gitleaks (history + working tree) -> Semgrep CE -> OSV-Scanner -> Trivy -> fuzz
# Usage:
#   bash scripts/security/run-all.sh [--skip-fuzz] [--skip-install]
# Reports are written to security-reports/ with secrets redacted.
# Exit code is non-zero if any required check fails; every tool still runs so
# one failure does not hide another. Tool failures are recorded in
# .security-tools/state/tool-status.tsv and listed in the assessment report.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

SKIP_FUZZ=0
SKIP_INSTALL=0
for a in "$@"; do
  case "$a" in
    --skip-fuzz) SKIP_FUZZ=1 ;;
    --skip-install) SKIP_INSTALL=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) fail "Unknown option: $a" ;;
  esac
done

ensure_reports_dir
mkdir -p "$STATE_DIR"
: > "$STATE_DIR/tool-status.tsv"

if [ "$SKIP_INSTALL" = "0" ]; then
  for tool in gitleaks osv-scanner trivy semgrep; do
    if ! tool_bin "$tool" "$(echo "$tool" | tr 'a-z-' 'A-Z_' | sed 's/OSV_SCANNER/OSV_SCANNER/;s/TRIVY/TRIVY/;s/SEMGREP/SEMGREP/;s/GITLEAKS/GITLEAKS/')_VERSION" >/dev/null 2>&1; then
      bash "$SECURITY_DIR/install-tools.sh" --tool "$tool" >/dev/null
    fi
  done
fi

overall=0
step() {
  local name="$1"; shift
  log "=== $name ==="
  set +e
  "$@"
  local rc=$?
  set -e
  if [ "$rc" != "0" ]; then overall=1; warn "$name failed with exit code $rc"; else log "$name passed"; fi
}

step "Gitleaks secret scan" bash "$SECURITY_DIR/run-gitleaks.sh"
step "Semgrep CE static analysis" bash "$SECURITY_DIR/run-semgrep.sh"
step "OSV-Scanner dependency scan" bash "$SECURITY_DIR/run-osv.sh"
step "Trivy filesystem/config scan" bash "$SECURITY_DIR/run-trivy.sh"
if [ "$SKIP_FUZZ" = "0" ]; then
  step "Fuzz targets" bash "$SECURITY_DIR/run-fuzz.sh"
fi

log "=== reports ==="
for f in "$REPORTS_DIR"/*; do [ -f "$f" ] && log "  ${f#$REPO_ROOT/}"; done
log "=== tool status ==="
cat "$STATE_DIR/tool-status.tsv" >&2
log "local security pipeline finished: $([ "$overall" = "0" ] && echo PASS || echo BLOCKED). This is automated scanning, not an independent security certification."
exit "$overall"
