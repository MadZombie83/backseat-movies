#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

check=false
if [[ "${!#}" == --check && $# -gt 0 ]]; then
  check=true
  set -- "${@:1:$#-1}"
fi
choice=${1:-}
if [[ $# -gt 1 ]]; then
  echo "Usage: bash Build-Backseat-Movies.sh [windows|linux|android|tizen|all] [--check]" >&2
  exit 2
fi
if $check && [[ -z "$choice" ]]; then
  choice=all
fi
if [[ -z "$choice" ]]; then
  printf '%s\n' 'Backseat Movies local builder' '1. Windows Setup (.exe)' \
    '2. Linux (.AppImage)' '3. Android / Fire (.apk)' '4. All configured targets' '5. Samsung TV / Tizen (.wgt)'
  read -r -p 'Package to build (number, or Enter to cancel): ' choice || exit 0
  [[ -n "$choice" ]] || exit 0
fi
case "$choice" in
  1|windows) targets=(windows) ;;
  2|linux) targets=(linux) ;;
  3|android) targets=(android) ;;
  5|tizen) targets=(tizen) ;;
  4|all)
    targets=(windows linux android)
    if [[ -n "${TIZEN_PROFILE:-}" ]]; then targets+=(tizen); fi
    ;;
  *) echo "Choose windows, linux, android, tizen, or all." >&2; exit 2 ;;
esac

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; then
  echo "Node.js 22 or newer is required." >&2
  exit 1
fi
if [[ "$choice" != android && "$choice" != 3 ]] && [[ "$choice" != tizen && "$choice" != 5 ]] && ! command -v npm >/dev/null; then
  echo "npm is required for desktop builds." >&2
  exit 1
fi
version="$(node -p 'require("./desktop/package.json").version')"
android_version="$(sed -n "s/^[[:space:]]*versionName '\([^']*\)'.*/\1/p" android/app/build.gradle)"
if [[ "$version" != "$android_version" || "$version" != "$(node -p 'require("./package.json").version')" ]]; then
  echo "The root, desktop and Android versions must match." >&2
  exit 1
fi
toolchain="${BACKSEAT_TOOLCHAIN:-$PWD/.tools/android-toolchain}"
if [[ ! -d "$toolchain" && -z "${BACKSEAT_TOOLCHAIN:-}" ]]; then
  toolchain="$HOME/Documents/Codex/2026-11-04/referenced-chatgpt-conversation-this-is-an/work/android-toolchain"
fi
export JAVA_HOME="${JAVA_HOME:-$toolchain/jdk17}"
export ANDROID_HOME="${ANDROID_HOME:-$toolchain/sdk}"

for target in "${targets[@]}"; do
  case "$target" in
    windows)
      bash windows/build.sh --check ;;
    linux)
      echo "Linux: OK (npm)" ;;
    tizen) bash tizen/build.sh --check ;;
    android)
      if [[ ! -x "$JAVA_HOME/bin/javac" || "$("$JAVA_HOME/bin/javac" -version 2>&1)" != 'javac 17.'* ||
            ! -f "$ANDROID_HOME/platforms/android-35/android.jar" ||
            ! -x "$ANDROID_HOME/build-tools/35.0.0/apksigner" ]]; then
        echo "JDK 17, Android SDK Platform 35 and Build-Tools 35.0.0 are required." >&2
        exit 1
      fi
      echo "Android: OK (JDK and SDK files found)" ;;
  esac
done
if $check; then
  exit 0
fi

printf '\nScanning source tree for leaked credentials\n'
node scripts/scan-release.mjs --tree
if [[ ! -f SOURCE-COMMIT.txt ]] && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  printf '\nScanning git history for leaked credentials\n'
  node scripts/scan-release.mjs --history
fi

commit="$(bash scripts/source-commit.sh)"
release_dir="$PWD/release"
mkdir -p -- "$release_dir"
out="$release_dir"
mkdir -p .temp
scratch="$(mktemp -d "$PWD/.temp/packaging-XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
assets=()
shopt -s nullglob

if [[ "$choice" != android && "$choice" != 3 && "$choice" != tizen && "$choice" != 5 ]]; then
  npm --prefix desktop ci
fi
for target in "${targets[@]}"; do
  printf '\nBuilding %s for v%s\n' "$target" "$version"
  case "$target" in
    windows)
      npm --prefix desktop run dist:windows -- "$scratch/windows"
      candidates=("$scratch"/windows/*-Setup.exe)
      name="Backseat-Movies-$version-Windows-x64-Setup.exe" ;;
    linux)
      bash linux/build.sh "$scratch/linux"
      candidates=("$scratch"/linux/*.AppImage)
      name="Backseat-Movies-$version-Linux-x86_64.AppImage" ;;
    tizen)
      bash tizen/build.sh "$scratch/tizen"
      candidates=("$scratch"/tizen/*.wgt)
      name="Backseat-Movies-$version-Samsung-Tizen.wgt" ;;
    android)
      bash android/build-apk.sh
      candidates=(android/app/build/outputs/apk/debug/app-debug.apk)
      name="Backseat-Movies-$version-Android.apk" ;;
  esac
  if (( ${#candidates[@]} != 1 )) || [[ ! -s "${candidates[0]}" ]]; then
    echo "Expected one completed $target installer." >&2
    exit 1
  fi
  cp -p -- "${candidates[0]}" "$scratch/$name"
  assets+=("$name")
done
(
  cd "$scratch"
  sha256sum -- "${assets[@]}" > SHA256SUMS.txt
  sha256sum -c SHA256SUMS.txt
  printf '%s\n' "$commit" > SOURCE-COMMIT.txt
)
printf '\nScanning built artifacts for leaked credentials\n'
node scripts/scan-release.mjs --release "$scratch"
mkdir -p "$out"
for asset in "${assets[@]}" SHA256SUMS.txt SOURCE-COMMIT.txt; do
  mv -f -- "$scratch/$asset" "$out/$asset"
done
printf '\nCompleted v%s\n%s\n' "$version" "$out"
