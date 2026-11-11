#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

choice=${1:-}
if [[ $# -gt 1 ]]; then
  echo "Usage: bash Build-Backseat-Movies.sh [windows|linux|android|all]" >&2
  exit 2
fi
if [[ -z "$choice" ]]; then
  printf '%s\n' 'Backseat Movies local builder' '1. Windows Setup (.exe)' \
    '2. Linux (.AppImage)' '3. Android / Fire (.apk)' '4. All'
  read -r -p 'Package to build (number, or Enter to cancel): ' choice || exit 0
  [[ -n "$choice" ]] || exit 0
fi
case "$choice" in
  1|windows) targets=(windows) ;;
  2|linux) targets=(linux) ;;
  3|android) targets=(android) ;;
  4|all) targets=(windows linux android) ;;
  *) echo "Choose windows, linux, android, or all." >&2; exit 2 ;;
esac

version="$(node -p 'require("./desktop/package.json").version')"
android_version="$(sed -n "s/^[[:space:]]*versionName '\([^']*\)'.*/\1/p" android-client/app/build.gradle)"
if [[ "$version" != "$android_version" || "$version" != "$(node -p 'require("./package.json").version')" ]]; then
  echo "The root, desktop and Android versions must match." >&2
  exit 1
fi
toolchain="$(cd ../.. && pwd)/work/android-toolchain"
export JAVA_HOME="${JAVA_HOME:-$toolchain/jdk17}"
export ANDROID_HOME="${ANDROID_HOME:-$toolchain/sdk}"

for target in "${targets[@]}"; do
  case "$target" in
    windows)
      if ! command -v wine >/dev/null; then
        echo "Install Wine on Kubuntu before building Windows: sudo apt install wine" >&2
        exit 1
      fi ;;
    android)
      if [[ ! -x "$JAVA_HOME/bin/javac" || ! -f "$ANDROID_HOME/platforms/android-35/android.jar" ||
            ! -x "$ANDROID_HOME/build-tools/35.0.0/apksigner" ]]; then
        echo "JDK 17, Android SDK Platform 35 and Build-Tools 35.0.0 are required." >&2
        exit 1
      fi ;;
  esac
done

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Commit source changes first so the build can record the exact source revision." >&2
  exit 1
fi
commit="$(git rev-parse HEAD)"
release_dir="$PWD/releases/v$version"
mkdir -p -- "$release_dir"
out="$(mktemp -d "$release_dir/build-XXXXXX")"
scratch="$(mktemp -d "$release_dir/.packaging-XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
assets=()
shopt -s nullglob

if [[ "$choice" != android && "$choice" != 3 ]]; then
  npm --prefix desktop ci
fi
for target in "${targets[@]}"; do
  printf '\nBuilding %s for v%s\n' "$target" "$version"
  case "$target" in
    windows)
      CSC_IDENTITY_AUTO_DISCOVERY=false npm --prefix desktop run dist:windows -- \
        --x64 --publish never "-c.directories.output=$scratch/windows"
      candidates=("$scratch"/windows/*-Setup.exe)
      name="Backseat-Movies-$version-Windows-x64-Setup.exe" ;;
    linux)
      CSC_IDENTITY_AUTO_DISCOVERY=false npm --prefix desktop run dist:linux -- \
        --x64 --publish never "-c.directories.output=$scratch/linux"
      candidates=("$scratch"/linux/*.AppImage)
      name="Backseat-Movies-$version-Linux-x86_64.AppImage" ;;
    android)
      bash android-client/build-apk.sh
      candidates=(android-client/app/build/outputs/apk/debug/app-debug.apk)
      name="Backseat-Movies-$version-Android.apk" ;;
  esac
  if (( ${#candidates[@]} != 1 )) || [[ ! -s "${candidates[0]}" ]]; then
    echo "Expected one completed $target installer." >&2
    exit 1
  fi
  cp -p -- "${candidates[0]}" "$out/$name"
  assets+=("$name")
done
(
  cd "$out"
  sha256sum -- "${assets[@]}" > SHA256SUMS.txt
  sha256sum -c SHA256SUMS.txt
  printf '%s\n' "$commit" > SOURCE-COMMIT.txt
)
printf '\nCompleted v%s\n%s\n' "$version" "$out"
