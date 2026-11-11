# Backseat Movies standalone Android client (experimental)

For the current Fire preview APK build, use the [local installer guide](../docs/BUILD-INSTALLERS.md).

This is an initial **sideloadable Android/Fire OS player shell** for the existing web application. The WebView runs inside a dedicated Android Activity, not in Amazon Silk or Chrome. It does **not** yet embed the Node coordinator or host a session on a Fire tablet.

## What it does

- Android launcher app for Fire OS 8 / Android 11 and later (min SDK 26).
- Enter a **private LAN companion address** once; it is remembered between launches.
- Same web-based player, synchronization protocol, 5 ms timing controls, and local file picker; no sync algorithm fork.
- Android's system document picker for movie files and WebVTT.
- Native fullscreen custom-view handling.
- Native `FLAG_KEEP_SCREEN_ON` while the Activity is displayed (defaults on; toggle it in the app). This is separate from web wake-lock support. It can consume additional battery.
- No JavaScript-to-native bridge and no request for broad storage permissions.

## Build / test

Open the `android-client` folder in Android Studio and let it sync the Gradle project (Android SDK 35, JDK 17, Gradle 8.14.6, Android Gradle Plugin 8.11.1). The Gradle wrapper JAR isn't checked in; a locally installed Gradle can generate it with `gradle wrapper --gradle-version 8.14.6`, or use Android Studio's local Gradle. Build the **debug** variant (Build > Build APK(s)). Alternatively, the separate GitHub Actions workflow uploads a debug APK for this branch after a successful CI build.

1. Start the existing companion on a computer: `HOST=0.0.0.0 npm start` on Linux, or `$env:HOST="0.0.0.0"; npm start` in PowerShell.
2. Install the debug APK onto one or two Fire tablets. Enable sideloading only as needed, and use a trusted build from your own repository.
3. Connect tablets and computer to a trusted Wi-Fi or hotspot where clients can reach the computer.
4. Launch **Backseat Movies**, type the computer's private IP (for example `http://192.168.1.50:8787`), and tap **Connect**. File selection, pairing, Prepare, and playback use the existing web UI.
5. Check physical fullscreen, tablet display sleeping, selecting a movie from microSD, and your existing 5 ms calibration. Compare results with Silk.

**This draft has not been compiled or run on a physical Fire device yet.** The CI workflow is the first build verification gate, not proof that file picking/fullscreen/auto-play work on Fire hardware.

## Important limits

- **Not yet offline standalone hosting:** the computer/server must remain on the local network. No Wi-Fi Direct discovery, USB-C peer transport, native Media3 player or file transfer is implemented.
- `android:usesCleartextTraffic=true` is a deliberate **temporary LAN HTTP exception** to reach the current coordinator. Only private IPv4 and `.local`/`.lan` companion hosts are accepted by the connection field; this is not strong authentication or transport encryption. A future signed release should prefer trustworthy TLS / a restricted network security configuration.
- Android WebView is a distinct runtime from Amazon Silk; decoder behavior, file picker support, fullscreen and autoplay need actual tablet testing.
- The display stays awake for the whole foreground Activity, not just when a video is playing. Use the native checkbox to opt out or lock the screen manually.
- The approved blue/green launcher icon and navy startup splash have been added to this branch, including density-specific/adaptive icons. The original full-resolution transparent logo and icon are retained in the separate web branding PR #4; merge/coordinate branches before release. Actual Fire OS launch/splash appearance still needs hardware verification.
- User files stay on the device; the coordinator still requires one matching movie file per player.

## Follow-up architecture

Once the player is validated, the next **independent** milestone is Android-hosted coordination: port the authoritative room/session protocol from `src/server.mjs` into an Android local service, or embed a supported local runtime. That would remove the laptop requirement, but it is not part of this first APK. Keep the protocol test vectors and synchronization math shared with the browser/desktop versions rather than maintaining divergent behavior.
