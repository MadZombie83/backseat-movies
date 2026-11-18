#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../desktop"

nsis="${MAKENSIS:-$(command -v makensis || true)}"
if [[ -z "$nsis" ]]; then
  # Reuse the native compiler already set up for Carribrary on this laptop.
  carribrary_nsis="$HOME/Carribrary/Carribrary-main-2.0.61/.build-tools/nsis"
  if [[ -x "$carribrary_nsis/usr/bin/makensis" ]]; then
    nsis="$carribrary_nsis/usr/bin/makensis"
    export NSISDIR="$carribrary_nsis/usr/share/nsis"
  fi
fi
if [[ -z "$nsis" ]] || ! nsis_version="$("$nsis" -VERSION)"; then
  echo "A working Linux makensis is required. Install it with sudo apt install nsis." >&2
  exit 1
fi
if [[ "${1:-}" == --check ]]; then
  printf 'Windows: OK (%s, NSIS %s)\n' "$nsis" "$nsis_version"
  exit 0
fi

version="$(node -p 'require("./package.json").version')"
out="$(realpath -m -- "${1:-dist}")"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p -- "$out"
npm run stage
CSC_IDENTITY_AUTO_DISCOVERY=false ./node_modules/.bin/electron-builder --win dir --x64 --publish never \
  "-c.directories.output=$scratch" -c.win.signExecutable=false
payload="$scratch/win-unpacked"
test -s "$payload/Backseat Movies.exe"

# Native makensis embeds the uninstaller. No Windows program runs here.
installer="$out/Backseat-Movies-$version-Windows-x64-Setup.exe"
"$nsis" -WX -V2 "-DAPP_VERSION=$version" "-DPRODUCT_VERSION=${version%%-*}.0" \
  "-DPAYLOAD=$payload" "-DOUTPUT=$installer" "-DAPP_ICON=$PWD/../Assets/icon.ico" \
  ../windows/BackseatMovies.nsi
test -s "$installer"
printf 'Windows installer: %s\n' "$installer"
