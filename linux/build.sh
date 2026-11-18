#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
out="$(realpath -m -- "${1:-desktop/dist}")"
CSC_IDENTITY_AUTO_DISCOVERY=false npm --prefix desktop run dist:linux -- \
  --x64 --publish never "-c.directories.output=$out"
