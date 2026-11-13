# Backseat Movies standalone Android client (experimental)

For the current Fire preview APK build, use the [local installer guide](../docs/BUILD-INSTALLERS.md).

The APK hosts or joins a Backseat Movies room. Hosting uses Android's document picker, an embedded HTTP/WebSocket server, and the existing WebView player. Android hosts one room and one selected movie per foreground session.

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

Follow the [build and device test instructions](../docs/BUILD-COMMANDS.txt). Start with a local H.264/AAC MP4 and test on a Galaxy and two Fire tablets without a laptop. Keep the host app visible during playback. To test joining a desktop host, enter its private network address and use the same pairing controls.

Android source compilation and JVM HTTP/WebSocket checks passed. The file picker, network reachability, decoding, screen sleep, and synchronized playback still need physical device testing.

## Important limits

- Pairing uses a room QR link or a private IPv4 address and a six-digit code. The host can start an offline Wi-Fi network where Android supports it. Automatic discovery, Wi-Fi Direct, background hosting, native Media3 playback, and in-room movie switching remain future work.
- `android:usesCleartextTraffic=true` is a deliberate **temporary LAN HTTP exception** to reach the current coordinator. Only private IPv4 and `.local`/`.lan` companion hosts are accepted by the connection field; this is not strong authentication or transport encryption. A future signed release should prefer trustworthy TLS / a restricted network security configuration.
- Android WebView is a distinct runtime from Amazon Silk; decoder behavior, file picker support, fullscreen and autoplay need actual tablet testing.
- The display stays awake for the whole foreground Activity, not just when a video is playing. Use the native checkbox to opt out or lock the screen manually.
- The approved blue/green launcher icon and navy startup splash have been added to this branch, including density-specific/adaptive icons. The original full-resolution transparent logo and icon are retained in the separate web branding PR #4; merge/coordinate branches before release. Actual Fire OS launch/splash appearance still needs hardware verification.
- User files stay on the device; the coordinator still requires one matching movie file per player.

## Follow-up architecture

Once the player is validated, the next **independent** milestone is Android-hosted coordination: port the authoritative room/session protocol from `src/server.mjs` into an Android local service, or embed a supported local runtime. That would remove the laptop requirement, but it is not part of this first APK. Keep the protocol test vectors and synchronization math shared with the browser/desktop versions rather than maintaining divergent behavior.
