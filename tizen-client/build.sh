#!/usr/bin/env bash
set -euo pipefail
project="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname -- "$project")"
cli="${TIZEN_CLI:-tizen}"
if [[ -z "${TIZEN_CLI:-}" && -x "$HOME/tizen-studio/tools/ide/bin/tizen" ]]; then
  cli="$HOME/tizen-studio/tools/ide/bin/tizen"
fi
profile="${TIZEN_PROFILE:-}"
mode="${1:-}"
version="$(node -p 'require(process.argv[1]).version' "$root/package.json")"
if [[ "$mode" == --stage-only ]]; then
  out="${2:?Supply a new staging directory}"
  mkdir -- "$out"
else
  if ! command -v "$cli" >/dev/null || [[ -z "$profile" ]]; then
    printf '%s\n' 'Install Tizen Studio Web CLI and set TIZEN_CLI and TIZEN_PROFILE. See docs/TIZEN.md.' >&2
    exit 1
  fi
  if [[ "$mode" == --check ]]; then
    "$cli" version
    profiles="$("$cli" security-profiles list)"
    printf '%s\n' "$profiles"
    if ! awk -v expected="$profile" '
      { sub(/  +O[[:space:]]*$/, ""); sub(/[[:space:]]+$/, ""); sub(/^[[:space:]]+/, "") }
      $0 == expected { found = 1 }
      END { exit !found }
    ' <<< "$profiles"; then
      printf 'Tizen signing profile "%s" is not registered. Set TIZEN_PROFILE to a listed profile.\n' "$profile" >&2
      exit 1
    fi
    printf 'Use Samsung certificate profile %s to sign the TV package.\n' "$profile"
    exit 0
  fi
  out="${1:?Supply an installer output directory}"
  mkdir -p -- "$out"
  scratch="$(mktemp -d)"
  trap 'rm -rf -- "$scratch"' EXIT
  mkdir "$scratch/project"
fi
stage="${scratch:+$scratch/project}"
stage="${stage:-$out}"
cp "$project"/{config.xml,index.html,launcher.js,tv.css} "$stage/"
cp "$root/public/icon-192.png" "$stage/icon.png"
sed -i "s/ version=\"[0-9]*\.[0-9]*\.[0-9]*\" viewmodes=/ version=\"${version%%-*}\" viewmodes=/" "$stage/config.xml"
if [[ "$mode" == --stage-only ]]; then exit 0; fi
"$cli" build-web -- "$stage"
"$cli" package -t wgt -s "$profile" -- "$stage/.buildResult"
shopt -s nullglob
packages=("$stage"/.buildResult/*.wgt)
if [[ ${#packages[@]} != 1 || ! -s "${packages[0]}" ]]; then
  echo "Expected one signed Tizen package." >&2
  exit 1
fi
cp -- "${packages[0]}" "$out/Backseat-Movies-$version-Samsung-Tizen.wgt"
