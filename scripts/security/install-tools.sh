#!/usr/bin/env bash
# Install the pinned security tools into .security-tools/ (inside this repo).
# Every download is checked against the SHA-256 in the lock file before use.
#
# Usage:
#   bash scripts/security/install-tools.sh              # gitleaks + osv-scanner + trivy + semgrep
#   bash scripts/security/install-tools.sh --tool gitleaks
#   bash scripts/security/install-tools.sh --clean      # remove .security-tools first
#
# Notes:
#   * ZAP is a container image. It is not installed here; run-zap-baseline.sh
#     pulls it by digest when Docker is available.
#   * Python tools (semgrep, hypothesis) are installed into a local venv from
#     previously downloaded wheels; the pinned wheel is checksum-verified.

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

CLEAN=0
ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --clean) CLEAN=1 ;;
    --tool) shift; ONLY="${1:-}" ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) fail "Unknown option: $1" ;;
  esac
  shift
done

if [ "$CLEAN" = "1" ]; then
  log "removing $TOOLS_DIR"
  rm -rf "$TOOLS_DIR"
fi
mkdir -p "$TOOLS_BIN" "$TOOLS_DIR/downloads" "$STATE_DIR"

want() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }

install_gitleaks() {
  local key url sha archive
  key="$(platform_key)"
  url="GITLEAKS_${key}_URL"; sha="GITLEAKS_${key}_SHA256"
  [ -n "${!url:-}" ] || fail "gitleaks: no pinned artifact for platform $key"
  archive="$TOOLS_DIR/downloads/$(basename "${!url}")"
  [ -f "$archive" ] || fetch "${!url}" "$archive"
  verify_sha256 "$archive" "${!sha}" "gitleaks ${GITLEAKS_VERSION}"
  rm -rf "$TOOLS_DIR/extract-gitleaks"; mkdir -p "$TOOLS_DIR/extract-gitleaks"
  case "$archive" in
    *.zip) unzip -q -o "$archive" -d "$TOOLS_DIR/extract-gitleaks" ;;
    *)     tar -xzf "$archive" -C "$TOOLS_DIR/extract-gitleaks" ;;
  esac
  local bin
  bin="$(find "$TOOLS_DIR/extract-gitleaks" -type f \( -name gitleaks -o -name gitleaks.exe \) | head -n1)"
  [ -n "$bin" ] || fail "gitleaks binary not found in archive"
  install -m 0755 "$bin" "$TOOLS_BIN/gitleaks"
  log "installed gitleaks $(tool_version gitleaks "$TOOLS_BIN/gitleaks")"
}

install_osv_scanner() {
  local key url sha name
  key="$(platform_key)"
  case "$key" in
    LINUX_X64) url=OSV_SCANNER_LINUX_AMD64_URL; sha=OSV_SCANNER_LINUX_AMD64_SHA256; name=osv-scanner ;;
    LINUX_ARM64) url=OSV_SCANNER_LINUX_ARM64_URL; sha=OSV_SCANNER_LINUX_ARM64_SHA256; name=osv-scanner ;;
    DARWIN_ARM64) url=OSV_SCANNER_DARWIN_ARM64_URL; sha=OSV_SCANNER_DARWIN_ARM64_SHA256; name=osv-scanner ;;
    WINDOWS_X64) url=OSV_SCANNER_WINDOWS_AMD64_URL; sha=OSV_SCANNER_WINDOWS_AMD64_SHA256; name=osv-scanner.exe ;;
    *) fail "osv-scanner: no pinned artifact for platform $key" ;;
  esac
  local out="$TOOLS_DIR/downloads/$name"
  [ -f "$out" ] || fetch "${!url}" "$out"
  verify_sha256 "$out" "${!sha}" "osv-scanner ${OSV_SCANNER_VERSION}"
  install -m 0755 "$out" "$TOOLS_BIN/$name"
  log "installed osv-scanner $(tool_version osv-scanner "$TOOLS_BIN/$name")"
}

install_trivy() {
  local key url sha archive pname
  key="$(platform_key)"
  case "$key" in
    LINUX_X64) url=TRIVY_LINUX_X64_URL; sha=TRIVY_LINUX_X64_SHA256; pname=trivy ;;
    LINUX_ARM64) url=TRIVY_LINUX_ARM64_URL; sha=TRIVY_LINUX_ARM64_SHA256; pname=trivy ;;
    DARWIN_ARM64) url=TRIVY_DARWIN_ARM64_URL; sha=TRIVY_DARWIN_ARM64_SHA256; pname=trivy ;;
    WINDOWS_X64) url=TRIVY_WINDOWS_X64_URL; sha=TRIVY_WINDOWS_X64_SHA256; pname=trivy.exe ;;
    *) fail "trivy: no pinned artifact for platform $key" ;;
  esac
  archive="$TOOLS_DIR/downloads/$(basename "${!url}")"
  [ -f "$archive" ] || fetch "${!url}" "$archive"
  verify_sha256 "$archive" "${!sha}" "trivy ${TRIVY_VERSION}"
  rm -rf "$TOOLS_DIR/extract-trivy"; mkdir -p "$TOOLS_DIR/extract-trivy"
  case "$archive" in
    *.zip) unzip -q -o "$archive" -d "$TOOLS_DIR/extract-trivy" ;;
    *)     tar -xzf "$archive" -C "$TOOLS_DIR/extract-trivy" ;;
  esac
  local bin
  bin="$(find "$TOOLS_DIR/extract-trivy" -type f \( -name trivy -o -name trivy.exe \) | head -n1)"
  [ -n "$bin" ] || fail "trivy binary not found in archive"
  install -m 0755 "$bin" "$TOOLS_BIN/$pname"
  log "installed trivy $(tool_version trivy "$TOOLS_BIN/$pname")"
}

install_semgrep() {
  local key url sha
  key="$(platform_key)"
  url="SEMGREP_${key}_URL"; sha="SEMGREP_${key}_SHA256"
  [ -n "${!url:-}" ] || fail "semgrep: no pinned wheel for platform $key"
  command -v python3 >/dev/null 2>&1 || fail "python3 is required for semgrep"
  local wheel cache
  wheel="$TOOLS_DIR/downloads/$(basename "${!url}")"
  cache="$TOOLS_DIR/downloads/semgrep-wheels"
  mkdir -p "$cache"
  [ -f "$wheel" ] || fetch "${!url}" "$wheel"
  verify_sha256 "$wheel" "${!sha}" "semgrep ${SEMGREP_VERSION} wheel"
  # Download all dependency wheels into the cache, then install offline so the
  # verified wheel is the one that gets installed.
  if [ ! -x "$TOOLS_DIR/semgrep-venv/bin/semgrep" ]; then
    python3 -m venv "$TOOLS_DIR/semgrep-venv"
    "$TOOLS_DIR/semgrep-venv/bin/python" -m pip install --quiet --upgrade pip >/dev/null
  fi
  cp -f "$wheel" "$cache/"
  if ! "$TOOLS_DIR/semgrep-venv/bin/semgrep" --version 2>/dev/null | grep -q "$SEMGREP_VERSION"; then
    log "resolving semgrep dependency wheels (network required once)"
    "$TOOLS_DIR/semgrep-venv/bin/python" -m pip download --quiet --only-binary=:all: --dest "$cache" "semgrep==${SEMGREP_VERSION}" \
      || fail "Could not download semgrep dependencies"
    verify_sha256 "$cache/$(basename "$wheel")" "${!sha}" "semgrep ${SEMGREP_VERSION} wheel (cache)"
    "$TOOLS_DIR/semgrep-venv/bin/python" -m pip install --quiet --no-index --find-links "$cache" "semgrep==${SEMGREP_VERSION}" \
      || fail "Could not install semgrep from verified wheel cache"
  fi
  log "installed semgrep $(tool_version semgrep "$TOOLS_DIR/semgrep-venv/bin/semgrep")"
}

install_python_fuzzer() {
  # Hypothesis is used only by the Carribrary Python fuzz target.
  local venv="$TOOLS_DIR/python-fuzz-venv"
  local key url sha
  key="$(platform_key)"
  url="HYPOTHESIS_${key}_URL"; sha="HYPOTHESIS_${key}_SHA256"
  [ -n "${!url:-}" ] || { warn "hypothesis: no pinned wheel for platform $key; skipping"; return 0; }
  command -v python3 >/dev/null 2>&1 || { warn "python3 not found; skipping hypothesis"; return 0; }
  local wheel cache
  wheel="$TOOLS_DIR/downloads/$(basename "${!url}")"
  cache="$TOOLS_DIR/downloads/hypothesis-wheels"
  mkdir -p "$cache"
  [ -f "$wheel" ] || fetch "${!url}" "$wheel"
  verify_sha256 "$wheel" "${!sha}" "hypothesis ${HYPOTHESIS_VERSION} wheel"
  if [ ! -x "$venv/bin/python" ]; then
    python3 -m venv "$venv"
  fi
  if ! "$venv/bin/python" -c "import hypothesis; raise SystemExit(0 if hypothesis.__version__=='${HYPOTHESIS_VERSION}' else 1)" 2>/dev/null; then
    cp -f "$wheel" "$cache/"
    log "resolving hypothesis dependency wheels"
    "$venv/bin/python" -m pip download --quiet --only-binary=:all: --dest "$cache" "hypothesis==${HYPOTHESIS_VERSION}" \
      || fail "Could not download hypothesis dependencies"
    verify_sha256 "$cache/$(basename "$wheel")" "${!sha}" "hypothesis ${HYPOTHESIS_VERSION} wheel (cache)"
    "$venv/bin/python" -m pip install --quiet --no-index --find-links "$cache" "hypothesis==${HYPOTHESIS_VERSION}" \
      || fail "Could not install hypothesis from verified wheel cache"
  fi
  log "installed hypothesis $("$venv/bin/python" -c 'import hypothesis; print(hypothesis.__version__)')"
}

[ -n "$ONLY" ] || log "lock file: $LOCK_FILE (schema $LOCK_SCHEMA, updated $LOCK_UPDATED)"

if want gitleaks;    then install_gitleaks; fi
if want osv-scanner; then install_osv_scanner; fi
if want trivy;       then install_trivy; fi
if want semgrep;     then install_semgrep; fi
if want hypothesis;  then install_python_fuzzer; fi
if want zap;         then log "ZAP is a pinned container image ($ZAP_IMAGE_REF); no local install is needed. The ZAP script uses Docker."; fi
if [ -n "$ONLY" ] && [ "$ONLY" != "zap" ] && [ "$ONLY" != "hypothesis" ]; then :; fi
log "done"
