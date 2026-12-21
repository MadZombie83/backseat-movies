#!/usr/bin/env bash
# Install the Gitleaks pre-commit hook for this repository.
# Usage: bash scripts/security/install-hooks.sh
# This sets core.hooksPath to .githooks (local git config only).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

[ -d "$REPO_ROOT/.git" ] || fail "$REPO_ROOT is not a git repository checkout."
[ -f "$REPO_ROOT/.githooks/pre-commit" ] || fail ".githooks/pre-commit is missing in this repository."
chmod +x "$REPO_ROOT/.githooks/pre-commit" "$REPO_ROOT/scripts/security/"*.sh 2>/dev/null || true

# Make sure the pinned Gitleaks binary is available before enabling the hook.
if ! "$REPO_ROOT/scripts/security/verify-tools.sh" >/dev/null 2>&1; then
  log "pinned tools missing or mismatched; installing gitleaks"
  bash "$REPO_ROOT/scripts/security/install-tools.sh" --tool gitleaks
fi
git -C "$REPO_ROOT" config core.hooksPath .githooks
log "pre-commit hook installed (core.hooksPath=.githooks). It runs: gitleaks git --staged --redact"
log "Run 'bash scripts/security/run-gitleaks.sh --staged' to test it now."
