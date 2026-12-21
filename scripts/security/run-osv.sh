#!/usr/bin/env bash
# OSV-Scanner dependency vulnerability scan from lockfiles.
#
# Usage: bash scripts/security/run-osv.sh [extra osv-scanner args...]
# Reports: security-reports/osv-scanner.json
# Exit codes: 0 clean/no vulns, 1 vulnerabilities found, 2 tool failure.
# The OSV API is queried over the network; no account or key is needed.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

BIN="$(tool_bin osv-scanner OSV_SCANNER_VERSION)"
ensure_reports_dir
REPORT="$REPORTS_DIR/osv-scanner.json"

log "osv-scanner $OSV_SCANNER_VERSION"
set +e
"$BIN" scan source -r "$REPO_ROOT" \
  --format json --output-file "$REPORT" \
  --x-exclude node_modules --x-exclude .git --x-exclude .security-tools \
  --x-exclude security-reports --x-exclude dist --x-exclude build --x-exclude release \
  --verbosity error "$@" > "$REPORTS_DIR/osv-scanner.log" 2>&1
rc=$?
set -e
node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/osv-scanner.log" >/dev/null 2>&1 || true
cat "$REPORTS_DIR/osv-scanner.log" >&2 || true

# OSV-Scanner v2 exit codes: 0 = no vulns, 1 = vulnerabilities found,
# 127/128 = error. Older versions used 0 with findings, so count findings too.
if [ ! -f "$REPORT" ]; then
  warn "osv-scanner produced no report (exit $rc)"
  record_tool_status osv-scanner fail "no report produced, exit $rc"
  exit 2
fi
violations="$(node -e '
  const fs = require("node:fs");
  const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const results = Array.isArray(r.results) ? r.results : [];
  let n = 0;
  for (const res of results) for (const pkg of res.packages || []) n += (pkg.vulnerabilities || []).length;
  process.stdout.write(String(n));
' "$REPORT")"
log "osv-scanner: $violations vulnerability entr(y/ies)"
if [ "$rc" != "0" ] && [ "$rc" != "1" ]; then
  warn "osv-scanner failed (exit $rc)"
  record_tool_status osv-scanner fail "tool error exit $rc"
  exit 2
fi
if [ "$violations" != "0" ] || [ "$rc" = "1" ]; then
  record_tool_status osv-scanner fail "$violations vulnerability entr(y/ies) in osv-scanner.json"
  exit 1
fi
record_tool_status osv-scanner pass "no known vulnerabilities in lockfiles"
exit 0
