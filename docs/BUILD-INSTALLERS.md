# Build Backseat Movies preview on Kubuntu

Use [BUILD-COMMANDS.txt](BUILD-COMMANDS.txt) for the current versioned Windows, Linux and Android builds. The menu also has an All option.

Open a terminal in the `backseat-movies-dev` checkout. Both builds run locally and download their tools and dependencies on the first run. They produce a Linux x86-64 AppImage and an Android debug APK. Both apps can host and share a local movie, or join a room hosted on another device. The APK displays the shared player in Android WebView. The preview APK can install alongside the earlier Backseat Movies app.

## Linux AppImage

Use Node.js 22 or newer. From the checkout root:

```bash
npm --prefix desktop ci
CSC_IDENTITY_AUTO_DISCOVERY=false npm --prefix desktop run dist:linux -- --x64 --publish never
BACKSEAT_SOURCE_COMMIT="$(git rev-parse HEAD)" node desktop/scripts/verify-artifacts.mjs Linux desktop/dist
```

Send the versioned AppImage, `desktop/dist/SHA256SUMS.txt`, and `desktop/dist/build-manifest.json`.

## Android / Fire APK

Install JDK 17 and the download utilities:

```bash
sudo apt update
sudo apt install openjdk-17-jdk curl unzip
```

Install [Android Studio](https://developer.android.com/studio). In **SDK Manager**, select **Android SDK Platform 35** under **SDK Platforms**. Under **SDK Tools**, enable **Show Package Details** and select **Android SDK Build-Tools 35.0.0**. Apply and accept the licenses shown by the SDK Manager. Note the **Android SDK Location** at the top. [SDK Manager instructions](https://developer.android.com/studio/intro/update#sdk-manager)

From the same checkout root, run:

```bash
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME="$HOME/Android/Sdk"
bash android-client/build-apk.sh
```

Adjust `ANDROID_HOME` if SDK Manager shows a different path. The script downloads Gradle 8.14.6, checks its published SHA-256, builds the debug APK, verifies the signature and writes its checksum. [Gradle release checksums](https://gradle.org/release-checksums/)

Send these files from `android-client/app/build/outputs/apk/debug/`:

- `app-debug.apk`
- `SHA256SUMS.txt`
- `SOURCE-COMMIT.txt`

## What these builds can test

Launch the AppImage. Port 8788 avoids the original prototype's port 8787.

```bash
chmod +x desktop/dist/Backseat-Movies-1.0.15-preview-Linux-x86_64.AppImage
BACKSEAT_PORT=8788 \
  ./desktop/dist/Backseat-Movies-1.0.15-preview-Linux-x86_64.AppImage
```

Click **Host a movie** on the desktop and select an H.264/AAC MP4. The Room row shows the join address and code. On each Fire, enter the address under **Join another host**, then enter the code. Tap **Prepare this screen** on each device. Once the Devices row shows everyone ready, click **Start Movie** on the desktop.

The coordinator and streaming reference passed local tests in Chrome. The packaged AppImage, APK, and Fire OS playback still need verification. Both builds use this checkout. The packaging source was adapted from the [Android draft at 6ed4e0b](https://github.com/MadZombie83/backseat-movies/tree/6ed4e0b6ed3d1f34ba0c95d3d2bf8ddaff7b8af3/android-client) and the [desktop draft at 1c4783e](https://github.com/MadZombie83/backseat-movies/tree/1c4783ed1b637e29c05739ff47d7d0d71284f703/desktop). See the [standalone Android roadmap](STANDALONE-ROADMAP.md) for phone hosting and native playback.
