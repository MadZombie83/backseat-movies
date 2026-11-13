#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ -f SOURCE-COMMIT.txt ]]; then
  read -r commit < SOURCE-COMMIT.txt
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid source archive commit." >&2; exit 1; }
else
  commit="$(git rev-parse --verify HEAD)"
  if [[ -n "$(git status --porcelain)" ]]; then
    echo "Commit source changes first so the build can record the exact source revision." >&2
    exit 1
  fi
fi
printf '%s\n' "$commit"
