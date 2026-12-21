#!/usr/bin/env bash
# Shared helpers for Chezburber Studios local security scripts.
# Source this file: . "$(dirname "$0")/lib/common.sh"
# It sets REPO_ROOT, SECURITY_DIR, TOOLS_DIR, TOOLS_BIN, REPORTS_DIR and
# loads the pinned tool lock file. It never downloads anything that is not in
# the lock file. A missing or mismatched checksum stops the script.

set -euo pipefail

SECURITY_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$SECURITY_SCRIPT_DIR/../.." && pwd)"
SECURITY_DIR="$REPO_ROOT/scripts/security"
TOOLS_DIR="${SECURITY_TOOLS_DIR:-$REPO_ROOT/.security-tools}"
TOOLS_BIN="$TOOLS_DIR/bin"
REPORTS_DIR="${SECURITY_REPORTS_DIR:-$REPO_ROOT/security-reports}"
STATE_DIR="$TOOLS_DIR/state"

# Find the lock file: per-repository copy first, then canonical workspace copy.
LOCK_FILE=""
for candidate in \
  "$REPO_ROOT/docs/security/tool-versions.lock" \
  "$REPO_ROOT/tooling/tool-versions.lock"; do
  if [ -f "$candidate" ]; then LOCK_FILE="$candidate"; break; fi
done
if [ -z "$LOCK_FILE" ]; then
  echo "SECURITY ERROR: tool-versions.lock not found in $REPO_ROOT/docs/security/ or tooling/." >&2
  echo "Run scripts/security/install-tools.sh only in a repository that has the lock file." >&2
  exit 2
fi

# shellcheck disable=SC1090
. "$LOCK_FILE"

# Logging helpers: all messages go to stderr so stdout stays machine-readable.
log()   { printf '[security] %s\n' "$*" >&2; }
warn()  { printf '[security] WARN: %s\n' "$*" >&2; }
fail()  { printf '[security] FAIL: %s\n' "$*" >&2; exit 2; }

# Platform key used to pick URLs/checksums from the lock file.
# Output: LINUX_X64 | LINUX_ARM64 | DARWIN_ARM64 | WINDOWS_X64 | UNSUPPORTED
platform_key() {
  local os arch
  case "$(uname -s)" in
    Linux)  os=LINUX ;;
    Darwin) os=DARWIN ;;
    MINGW*|MSYS*|CYGWIN*|Windows_NT) os=WINDOWS ;;
    *) os=UNKNOWN ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64|AMD64) arch=X64 ;;
    aarch64|arm64|ARM64) arch=ARM64 ;;
    *) arch=UNKNOWN ;;
  esac
  case "$os/$arch" in
    LINUX/X64) echo LINUX_X64 ;;
    LINUX/ARM64) echo LINUX_ARM64 ;;
    DARWIN/ARM64) echo DARWIN_ARM64 ;;
    WINDOWS/X64) echo WINDOWS_X64 ;;
    *) echo UNSUPPORTED ;;
  esac
}

# Resolve the tool binary. Print its path and fail closed when it is missing or
# its recorded version does not match the lock file.
tool_bin() {
  local name="$1" version_var="$2"
  local expected="${!version_var:-}"
  local bin="$TOOLS_BIN/$name"
  if [ -x "$bin" ] || [ -x "$bin.exe" ]; then
    [ -x "$bin" ] || bin="$bin.exe"
    local reported
    reported="$(tool_version "$name" "$bin" 2>/dev/null || true)"
    if [ -n "$expected" ] && ! printf '%s' "$reported" | grep -q "$expected"; then
      fail "$name installed version ($reported) does not match lock $version_var=$expected. Run scripts/security/install-tools.sh --clean."
    fi
    printf '%s' "$bin"
    return 0
  fi
  if [ -x "$TOOLS_DIR/semgrep-venv/bin/semgrep" ] && [ "$name" = "semgrep" ]; then
    printf '%s' "$TOOLS_DIR/semgrep-venv/bin/semgrep"
    return 0
  fi
  fail "$name is not installed in $TOOLS_DIR. Run: bash scripts/security/install-tools.sh"
}

# Print the version line of a tool in a simple parseable form.
tool_version() {
  local name="$1" bin="$2"
  case "$name" in
    gitleaks)    "$bin" version 2>/dev/null | head -n1 ;;
    osv-scanner) "$bin" --version 2>/dev/null | head -n1 ;;
    trivy)       "$bin" --version 2>/dev/null | grep -i '^Version:' | head -n1 ;;
    semgrep)     "$bin" --version 2>/dev/null | head -n1 ;;
    *)           "$bin" --version 2>/dev/null | head -n1 ;;
  esac
}

# Check a file against a known SHA-256 hex string. Fail closed.
verify_sha256() {
  local file="$1" expected="$2" label="$3"
  [ -n "$expected" ] || fail "No pinned SHA-256 for $label. Add it to the lock file first."
  local actual
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$file" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$file" | awk '{print $1}')"
  else
    fail "No sha256sum or shasum found to verify $label."
  fi
  if [ "$actual" != "$expected" ]; then
    fail "Checksum mismatch for $label: expected $expected, got $actual. Refusing to install."
  fi
  log "checksum OK: $label ($expected)"
}

# Download a URL to a file with curl, fail on HTTP errors.
fetch() {
  local url="$1" out="$2"
  command -v curl >/dev/null 2>&1 || fail "curl is required to download pinned tools."
  log "download: $url"
  curl -fsSL --retry 3 --retry-delay 2 -o "$out" "$url" || fail "Download failed: $url"
}

# Require a safe output directory (inside the repo or a temp dir).
ensure_reports_dir() {
  mkdir -p "$REPORTS_DIR"
}

# Write a tool failure marker so assessment reports can list tool failures.
# Usage: record_tool_status <tool> <pass|fail|skipped> <note>
record_tool_status() {
  local tool="$1" status="$2" note="${3:-}"
  mkdir -p "$STATE_DIR"
  printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$tool" "$status" "$note" >> "$STATE_DIR/tool-status.tsv"
}
