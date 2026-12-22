#!/usr/bin/env bash
# Semgrep Community Edition static analysis with free community rules only.
# No Semgrep account, login, AppSec Platform or paid rules are used.
#
# Usage: bash scripts/security/run-semgrep.sh [extra semgrep args...]
# Reports: security-reports/semgrep.sarif
# Exit codes: 0 no ERROR-level findings, 1 findings, 2 tool failure.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

BIN="$(tool_bin semgrep SEMGREP_VERSION)"
ensure_reports_dir
REPORT="$REPORTS_DIR/semgrep.sarif"

# Free community rulesets from the lock file. Never add p/secrets or other
# paid/Pro rulesets.
RULES=(--config "$SEMGREP_RULESET_1" --config "$SEMGREP_RULESET_2")

EXCLUDES=(--exclude node_modules --exclude .git --exclude .security-tools --exclude security-reports --exclude docs/security --exclude dist --exclude build --exclude release --exclude .gradle)
if [ -f "$REPO_ROOT/.semgrepignore" ]; then
  log "using repository .semgrepignore"
fi

log "semgrep $SEMGREP_VERSION ($SEMGREP_RULESET_1, $SEMGREP_RULESET_2)"
set +e
( cd "$REPO_ROOT" && "$BIN" scan "${RULES[@]}" "${EXCLUDES[@]}" \
  --metrics=off --disable-version-check --max-target-bytes 2000000 \
  --sarif --output "$REPORT" \
  . "$@" ) > "$REPORTS_DIR/semgrep.log" 2>&1
rc=$?
set -e
node "$SECURITY_DIR/redact.mjs" "$REPORTS_DIR/semgrep.log" "$REPORT" >/dev/null 2>&1 || true

# Semgrep exit codes: 0 = success; 1 = fatal error or blocking findings with
# --error; some versions use 2 for internal errors. We do not pass --error, so
# evaluate severity ourselves from the SARIF report (ERROR = blocking).
if [ -f "$REPORT" ]; then
  node -e '
    const fs = require("node:fs");
    const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const results = (r.runs || []).flatMap((x) => x.results || []);
    const count = { error: 0, warning: 0, note: 0 };
    for (const item of results) {
      const sev = String(item.level || item.properties?.severity || "warning").toLowerCase();
      if (count[sev] !== undefined) count[sev]++; else count.warning++;
    }
    console.log(JSON.stringify({ total: results.length, ...count }));
    process.exit(count.error > 0 ? 1 : 0);
  ' "$REPORT" > "$REPORTS_DIR/semgrep-summary.json"
  cat "$REPORTS_DIR/semgrep-summary.json" >&2
  summary_rc=$?
  if [ "$summary_rc" = "1" ]; then
    warn "semgrep: ERROR-level findings present. See $REPORT"
    record_tool_status semgrep fail "ERROR-level findings in semgrep.sarif"
    exit 1
  fi
  if [ "$rc" != "0" ] && [ "$(node -e 'const s=require(process.argv[1]);process.stdout.write(String(s.total))' "$REPORTS_DIR/semgrep-summary.json")" = "0" ]; then
    warn "semgrep failed (exit $rc). See $REPORTS_DIR/semgrep.log"
    record_tool_status semgrep fail "tool error exit $rc"
    exit 2
  fi
  # Some semgrep versions exit 1 when any finding exists (including warnings).
  log "semgrep: no ERROR-level findings (exit $rc)"
  record_tool_status semgrep pass "no ERROR-level findings"
  exit 0
fi

warn "semgrep produced no report (exit $rc). See $REPORTS_DIR/semgrep.log"
record_tool_status semgrep fail "no report produced, exit $rc"
exit 2
