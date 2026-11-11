# Build Backseat Movies preview on Kubuntu

Use [BUILD-COMMANDS.txt](BUILD-COMMANDS.txt) for the current versioned Windows, Linux and Android builds. The menu also has an All option.

Open a terminal in the `backseat-movies-dev` checkout. Both builds run locally and download their tools and dependencies on the first run. They produce a Linux x86-64 AppImage and an Android debug APK. The AppImage hosts the room and movie. The APK displays the player in Android WebView and requires that host. The preview APK can install alongside the earlier Backseat Movies app.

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

Launch the AppImage with a movie stored on the laptop. Port 8788 avoids the original prototype's port 8787.

```bash
chmod +x desktop/dist/Backseat-Movies-0.1.2-preview.2-Linux-x86_64.AppImage
BACKSEAT_PORT=8788 BACKSEAT_SHARED_MOVIE="/absolute/path/to/movie.mp4" \
  ./desktop/dist/Backseat-Movies-0.1.2-preview.2-Linux-x86_64.AppImage
```

Open **Backseat Movies → Show tablet connection address** in the desktop app. On both Fire tablets, enter that private LAN address in Backseat Movies Preview. Start the room on one tablet, join from the other, then prepare both screens and press Play. Start with H.264/AAC MP4. If a build fails, share the last error lines with the name of the command that failed.

The coordinator and streaming reference passed local tests in Chrome. The packaged AppImage, APK, and Fire OS playback still need verification. Both builds use this checkout. The packaging source was adapted from the [Android draft at 6ed4e0b](https://github.com/MadZombie83/backseat-movies/tree/6ed4e0b6ed3d1f34ba0c95d3d2bf8ddaff7b8af3/android-client) and the [desktop draft at 1c4783e](https://github.com/MadZombie83/backseat-movies/tree/1c4783ed1b637e29c05739ff47d7d0d71284f703/desktop). See the [standalone Android roadmap](STANDALONE-ROADMAP.md) for phone hosting and native playback.
