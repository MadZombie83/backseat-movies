#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
commit="${BACKSEAT_SOURCE_COMMIT:-$(bash ../scripts/source-commit.sh)}"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
if [[ -n "${JAVA_HOME:-}" ]]; then
  javac="$JAVA_HOME/bin/javac"
else
  javac="$(command -v javac || true)"
fi
if [[ -z "$javac" || ! -x "$javac" || "$("$javac" -version 2>&1)" != 'javac 17.'* ]]; then
  echo "Set JAVA_HOME to a JDK 17 installation. See docs/BUILD-INSTALLERS.md." >&2
  exit 1
fi
export JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$javac")")")"
signer="$ANDROID_HOME/build-tools/35.0.0/apksigner"
if [[ ! -f "$ANDROID_HOME/platforms/android-35/android.jar" || ! -x "$signer" ]]; then
  echo "Install Android SDK Platform 35 and Build Tools 35.0.0 in $ANDROID_HOME." >&2
  exit 1
fi

version=8.14.6
archive="gradle-$version-bin.zip"
sha=7988ed071b2a07900e2ec715fca15c6ab72bce6db433af301fa7fa7e9407bd24
cache="${XDG_CACHE_HOME:-$HOME/.cache}/backseat-movies"
mkdir -p "$cache"
if [[ ! -f "$cache/$archive" ]]; then
  scratch="$(mktemp -d "$cache/.gradle-XXXXXX")"
  trap 'rm -rf -- "$scratch"' EXIT
  curl --fail --show-error --silent --location --max-time 600 \
    "https://services.gradle.org/distributions/$archive" -o "$scratch/$archive"
  printf '%s  %s\n' "$sha" "$scratch/$archive" | sha256sum --check
  mv -- "$scratch/$archive" "$cache/$archive"
fi
printf '%s  %s\n' "$sha" "$cache/$archive" | sha256sum --check
if [[ ! -x "$cache/gradle-$version/bin/gradle" ]]; then
  unzip -q -o "$cache/$archive" -d "$cache"
fi

"$cache/gradle-$version/bin/gradle" --no-daemon :app:assembleDebug
cd app/build/outputs/apk/debug
"$signer" verify app-debug.apk
sha256sum app-debug.apk > SHA256SUMS.txt
printf '%s\n' "$commit" > SOURCE-COMMIT.txt
printf 'APK: %s/app-debug.apk\n' "$PWD"
