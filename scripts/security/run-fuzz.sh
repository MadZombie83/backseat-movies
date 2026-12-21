#!/usr/bin/env bash
# Run this repository's fuzz / property-based targets.
#   * JavaScript/TypeScript repositories: package.json "fuzz" script (fast-check).
#   * Carribrary (Python tooling): Hypothesis target in
#     home-library-native/tests/fuzz/ using the local Python venv.
# Fuzz targets use synthetic inputs only and never touch real household data.
# Usage: bash scripts/security/run-fuzz.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

ensure_reports_dir
status=0

if [ -f "$REPO_ROOT/package.json" ] && node -e 'const p=require(process.argv[1]);process.exit(p.scripts&&p.scripts.fuzz?0:1)' "$REPO_ROOT/package.json" 2>/dev/null \
   || { [ -f "$REPO_ROOT/family-command-center/package.json" ] && node -e 'const p=require(process.argv[1]);process.exit(p.scripts&&p.scripts.fuzz?0:1)' "$REPO_ROOT/family-command-center/package.json" 2>/dev/null; }; then
  if [ -f "$REPO_ROOT/package.json" ] && node -e 'const p=require(process.argv[1]);process.exit(p.scripts&&p.scripts.fuzz?0:1)' "$REPO_ROOT/package.json"; then
    APPDIR="$REPO_ROOT"
  else
    APPDIR="$REPO_ROOT/family-command-center"
  fi
  [ -d "$APPDIR/node_modules" ] || fail "node_modules missing in $APPDIR. Run npm ci first."
  log "fuzz targets (fast-check $FAST_CHECK_VERSION): npm run fuzz in $APPDIR"
  set +e
  (cd "$APPDIR" && npm run --silent fuzz) > "$REPORTS_DIR/fuzz.log" 2>&1
  rc=$?
  set -e
  cat "$REPORTS_DIR/fuzz.log" >&2 || true
  if [ "$rc" = "0" ]; then log "fuzz: PASS"; record_tool_status fuzz pass "property-based targets passed"; else warn "fuzz: FAIL (exit $rc)"; record_tool_status fuzz fail "property-based targets failed"; status=1; fi
elif [ -d "$REPO_ROOT/home-library-native/tests/fuzz" ]; then
  PY="$TOOLS_DIR/python-fuzz-venv/bin/python"
  [ -x "$PY" ] || fail "Hypothesis venv missing. Run: bash scripts/security/install-tools.sh --tool hypothesis"
  log "fuzz targets (Hypothesis $HYPOTHESIS_VERSION): home-library-native/tests/fuzz"
  set +e
  "$PY" -m unittest discover -s "$REPO_ROOT/home-library-native/tests/fuzz" -p '*_fuzz.py' -v > "$REPORTS_DIR/fuzz.log" 2>&1
  rc=$?
  set -e
  cat "$REPORTS_DIR/fuzz.log" >&2 || true
  if [ "$rc" = "0" ]; then log "fuzz: PASS"; record_tool_status fuzz pass "Hypothesis targets passed"; else warn "fuzz: FAIL (exit $rc)"; record_tool_status fuzz fail "Hypothesis targets failed"; status=1; fi
else
  warn "fuzz: no fuzz targets configured for this repository"
  record_tool_status fuzz skipped "no targets configured"
fi
exit "$status"
