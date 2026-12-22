#!/usr/bin/env bash
# Trivy filesystem/config scan (pinned binary, verified checksum).
# Container images: pass --image <ref> to also scan an image's packages and
# misconfigurations with the same pinned Trivy version.
#
# Usage:
#   bash scripts/security/run-trivy.sh                 # config/misconfig scan
#   bash scripts/security/run-trivy.sh --image NAME    # also scan a container image
# Reports: security-reports/trivy-fs.json, security-reports/trivy-image.json
# Exit codes: 0 no HIGH/CRITICAL findings, 1 such findings, 2 tool failure.
#
# Dependency vulnerabilities in lockfiles are covered by OSV-Scanner; Trivy
# here covers filesystem configuration and container images, so the tools do
# not duplicate each other.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

IMAGE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --image) shift; IMAGE="${1:-}"; [ -n "$IMAGE" ] || fail "--image needs a value" ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) fail "Unknown option: $1" ;;
  esac
  shift
done

BIN="$(tool_bin trivy TRIVY_VERSION)"
ensure_reports_dir
CACHE_DIR="${TRIVY_CACHE_DIR:-$TOOLS_DIR/cache/trivy}"; mkdir -p "$CACHE_DIR"
IGNORE_ARGS=()
[ -f "$REPO_ROOT/.trivyignore" ] && IGNORE_ARGS=(--ignorefile "$REPO_ROOT/.trivyignore" --ignore-policy "$REPO_ROOT/.trivyignore.yaml")

log "trivy $TRIVY_VERSION (filesystem configuration scan)"
set +e
"$BIN" fs --scanners misconfig --config-data "" \
  --cache-dir "$CACHE_DIR" \
  --skip-dirs "$REPO_ROOT/.git" --skip-dirs "$REPO_ROOT/node_modules" \
  --skip-dirs "$REPO_ROOT/.security-tools" --skip-dirs "$REPO_ROOT/security-reports" \
  --format json --output "$REPORTS_DIR/trivy-fs.json" --exit-code 0 \
  "${IGNORE_ARGS[@]}" "$REPO_ROOT" > "$REPORTS_DIR/trivy-fs.log" 2>&1
rc=$?
set -e
node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/trivy-fs.log" "$REPORTS_DIR/trivy-fs.json" >/dev/null 2>&1 || true
if [ "$rc" != "0" ] || [ ! -f "$REPORTS_DIR/trivy-fs.json" ]; then
  warn "trivy fs scan failed (exit $rc). See $REPORTS_DIR/trivy-fs.log"
  record_tool_status trivy fail "filesystem scan error exit $rc"
  exit 2
fi

status=0
count_findings() {
  node -e '
    const fs = require("node:fs");
    const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    let high = 0, other = 0;
    for (const res of r.Results || []) for (const m of res.Misconfigurations || []) {
      const sev = String(m.Severity || "").toUpperCase();
      if (sev === "HIGH" || sev === "CRITICAL") high++; else other++;
    }
    for (const res of r.Results || []) for (const v of res.Vulnerabilities || []) {
      const sev = String(v.Severity || "").toUpperCase();
      if (sev === "HIGH" || sev === "CRITICAL") high++; else other++;
    }
    console.log(JSON.stringify({ high, other }));
    process.exit(high > 0 ? 1 : 0);
  ' "$1"
}
if out="$(count_findings "$REPORTS_DIR/trivy-fs.json")"; then
  log "trivy fs: no HIGH/CRITICAL findings ($out)"
else
  warn "trivy fs: HIGH/CRITICAL findings present ($out). See $REPORTS_DIR/trivy-fs.json"
  status=1
fi

if [ -n "$IMAGE" ]; then
  log "trivy image scan: $IMAGE"
  set +e
  "$BIN" image --scanners vuln,misconfig --cache-dir "$CACHE_DIR" \
    --format json --output "$REPORTS_DIR/trivy-image.json" --exit-code 0 \
    "${IGNORE_ARGS[@]}" "$IMAGE" > "$REPORTS_DIR/trivy-image.log" 2>&1
  irc=$?
  set -e
  if [ "$irc" != "0" ] || [ ! -f "$REPORTS_DIR/trivy-image.json" ]; then
    warn "trivy image scan failed (exit $irc). See $REPORTS_DIR/trivy-image.log"
    record_tool_status trivy fail "image scan error exit $irc"
    exit 2
  fi
  if out="$(count_findings "$REPORTS_DIR/trivy-image.json")"; then
    log "trivy image: no HIGH/CRITICAL findings ($out)"
  else
    warn "trivy image: HIGH/CRITICAL findings present ($out)"
    status=1
  fi
fi

if [ "$status" = "1" ]; then
  record_tool_status trivy fail "HIGH/CRITICAL findings in Trivy report"
else
  record_tool_status trivy pass "no HIGH/CRITICAL findings"
fi
exit "$status"
