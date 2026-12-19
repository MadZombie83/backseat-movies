# Backseat Movies

**One Movie. Every Screen. Together.**

Browser-first proof of concept for families watching their own video files on multiple screens. A computer runs the local companion. Each screen can select its own copy, or all screens can stream one file from the companion. Sessions run on a private local network without an account or internet connection. The coordinator caps sessions at four players including the parent. See the [local installer build guide](docs/BUILD-INSTALLERS.md) and [standalone Android roadmap](docs/STANDALONE-ROADMAP.md).

## Start a movie in the preview

On desktop, choose **Host a movie** and select a local video. On Android, tap **Host local movie**. Both flows open a room and stream the selected movie to viewers. Join using the host address and room code or a shared room link. **Prepare this screen** authorizes sound on each device. The parent can start playback once the Devices row shows everyone ready. [Build and device test steps](docs/BUILD-COMMANDS.txt)

## Project folder and packaging

Use `/home/derrick/Backseat Movies` as the local project folder.
The platform folders are `android/`, `tizen/`, `desktop/`, `windows/`,
and `linux/`. Shared browser code is in `web/`, the room server is in
`server/`, and desktop artwork is in `Assets/`.

Completed packages are collected in `release/`. Temporary packaging
files go in `.temp/`. Previous extracted versions are kept under
`workspace/previous-versions/`.

For Freebuff, use [FREEBUFF-BUILD-HANDOFF.txt](FREEBUFF-BUILD-HANDOFF.txt).
Set `TIZEN_PROFILE=DerrickSamsungTV`, then use `npm run package:check`
and `npm run package` to build all four formats. The builder scans the
source tree, git history and staged packages for leaked credentials and
stray media before it writes to `release/`. Run `npm run scan` for the
working tree and git history, and `npm run scan:release` for built
packages. The separate modes are `npm run scan:tree` and
`npm run scan:history`.

## Samsung TV developer preview

The Tizen viewer joins an existing Backseat Movies room using the host IP address, port, and room code. Target Tizen 6.5 or newer. Build the signed TV package with `bash Build-Backseat-Movies.sh tizen`. [TV setup and test guide](docs/TIZEN.md)

## Join an Android-hosted room in a browser

On the Android host, choose **Host local movie**, tap **Invite screens**, and share the QR,
or share the full address from **Connections** and the room code.
Browser viewers on the same reachable Wi-Fi or hotspot can open that
link and tap **Prepare this screen**. The host taps **Start Movie**.
Browser installation and offline shell caching are separate from
room hosting. See the [browser and Fire test steps](docs/BUILD-COMMANDS.txt).

## Find a nearby host

In the installed app, choose **Find hosts** under **Join another host** on desktop or **Connections** on Android. Select the host and enter its room code. If nothing shows up, enter the full host IP address and port, or use the room link. Android can also start a **Wi-Fi Direct** group under **Connections** when there is no router. Join that network from the viewers’ Wi-Fi settings, then open the movie room.

## In-app help

On Windows or Linux, open **Help → Backseat Movies Help**, or press **F1**. On Android and Fire OS, tap **Help** in the top toolbar. The installed apps include the guide and can open it offline. In a browser, the **Help** link opens a separate tab so it keeps the player page open.

## Host from a network share

On Windows or Linux, choose **Network share**, enter the SMB address or
mounted folder path, and pick a movie. The desktop host streams it to
the room. [Windows and Kubuntu setup and testing](docs/SMB.md)

## Stream or download from Plex

On Windows, Linux, Android, and Fire OS, open **Plex** to stream or download an authorized movie from a personal Plex Media Server library. The app remembers your sign-in when secure storage is available. Live streams report one playback session for the room to your Plex server. Downloaded movies can be hosted offline. If a screen can’t play the original, the host can ask Plex for one shared H.264/AAC stream. [Plex setup, picture troubleshooting, and dashboard check](docs/PLEX.md)

Use **Change movie** on an installed host to switch the room’s movie. Viewers keep their room code and prepare the new movie on their screens.

## Run

Install Node.js 22 or newer and npm on the companion computer (Windows, Linux, or macOS):

```sh
npm ci
npm test
npm start
```

Open http://localhost:8787. For tablets, listen on the local network:

```sh
# Linux/macOS
npm start -- --lan
```

```powershell
# Windows PowerShell
npm start -- --lan
```

On each tablet open `http://COMPUTER_LAN_IP:8787` in its browser. Allow the companion through the computer's firewall on your private local network. Keep the computer running and connected to the same Wi-Fi/hotspot. Don't use localhost on a tablet: that points at the tablet itself. No public port forwarding is needed. Setup/dependency installation needs internet once; runtime has no external requests.

1. Copy the **same movie file** to every player, then select it on each screen. Start with MP4/H.264/AAC; filename extensions alone do not prove codec support.
2. On one player choose **Create room**. On others enter the six-digit code and choose **Join room**.
3. Tap **Prepare this screen** on every player. Then use **Start Movie** on the parent. Each preparation briefly plays with sound to exercise browser permission; it does not promise that all browsers retain autoplay permission.
4. Tap **Fullscreen** on each tablet for a movie view. Use **Exit fullscreen** to return. The parent has Play/Pause and 10-second rewind and forward controls. The overlay shows the playhead in HH:MM:SS.mmm and hides after three seconds of playback. Touch the picture, move the pointer, or focus the player to show it again. Enable **Let viewers pause** under **Playback options** to give viewers a Pause button while the movie plays. The setting starts off in each room. The parent controls resuming and seeking. **Keep screen awake when supported** requests a browser wake lock while the screen is prepared, including pauses. The status below the player reports whether it is active. On local HTTP the native API is usually unavailable. On eligible Android/Fire browsers, after preparing tap **Try keep-awake helper (experimental)**, then Fullscreen. This is an optional local NoSleep.js video workaround; it may still fail on Silk. Uncheck Keep screen awake to stop it. If it still sleeps, extend the tablet display timeout for testing. An elapsed/total movie counter is visible on the player and in fullscreen.
5. Parent controls play, pause, and seek in seconds. Each screen chooses its own volume and optional `.vtt` subtitles. Under **Fine-tune this screen**, use Later if that screen sounds ahead and Earlier if it sounds behind. Adjust in 5 ms steps (range ±500 ms), or Reset timing. Only this browser is adjusted; the setting is remembered for the same app address. Automatic sync remains active and respects the adjustment.
6. After buffering, playback stays paused while readiness recovers automatically; then the parent presses Play. A normal pause preserves preparation. After a disconnect or a genuine browser autoplay denial, reprepare the affected screen and have the parent restart. The parent can remove a disconnected viewer before resuming. A reload with a local file requires selecting the movie again. Rejoin credentials live in that tab's session storage.

The companion can run on a third computer while one Fire tablet acts as parent. A companion browser need not join. A parent who joins on a laptop counts as one of four players and must select and prepare the movie too. A separate non-playing remote is deferred.

## Stream a single file from the laptop

Stop the previous companion, or choose a different port. On Kubuntu, start this development branch with an MP4 stored on the laptop:

```sh
BACKSEAT_SHARED_MOVIE="/absolute/path/to/movie.mp4" HOST=0.0.0.0 PORT=8788 npm start
```

Open `http://LAPTOP_LAN_IP:8788` on both Fire HD 10s. Start a session on one tablet, join on the other, and wait for both to show the streamed movie and its duration. Tap **Prepare this screen** on each, then **Start Movie** on the parent. The file picker is disabled while the room uses the shared source. The source is selected at startup. To change it, restart the companion and create a fresh room. Use H.264/AAC MP4 for the first test. Each paired screen gets its own stream URL for the duration of its connection.

## What this prototype does

Local file/object-URL playback; same-origin WebSocket pairing; parent-led playback with optional viewer pause; scheduled play; clock offset/RTT estimates; drift telemetry, adaptive rate corrections and hard seeks; pause on reported buffering/disconnect; tab rejoin recovery; basic movie size/duration mismatch rejection; per-player volume/WebVTT; offline shell on secure origins; and a WebRTC signaling/data-channel connectivity probe.

**This is not yet verified on either 2022 Fire 7 tablet.** See [verification](docs/VERIFICATION.md), [Fire 7 test guide](docs/FIRE7-TEST.md), [architecture](docs/ARCHITECTURE.md), and [browser investigation](docs/BROWSER-INVESTIGATION.md). The icon is an original temporary SVG, not the previously approved logo asset.

## Offline PWA versus offline session

LAN HTTP works without internet while the companion runs, but `http://192.168…` normally cannot register a service worker. A cached interface does not replace a session coordinator. For actual offline-shell testing on tablets, use trusted HTTPS on the companion and reopen/reload once before removing connectivity. The server accepts `TLS_CERT` and `TLS_KEY` PEM file paths and serves HTTPS/WSS on the same port; the certificate must be valid for the hostname/IP and trusted by each device. Certificate provisioning is not automated. Do not bypass certificate warnings. A public HTTPS shell trying to reach an insecure local WebSocket is not this design.

## Tests

`npm test` runs sync, display, room coordinator, and local HTTP/WebSocket tests. Browser checks use the locked Playwright dev dependency, Chrome/Chromium, and FFmpeg:

```sh
npx playwright install chromium
npm run test:browser
npm run test:stream
```

`CHROME_PATH` can point to an installed Chrome instead. `PLAYWRIGHT_MODULE` is an optional absolute module path for preinstalled test environments. `SCREENSHOT_PATH` optionally saves the final browser screenshot. Browser tests generate and remove a synthetic movie in a temporary folder. They use two independent browser contexts on one computer; this cannot establish real two-device performance or network isolation behavior.

## Boundaries

Use on a trusted private LAN only. Session codes are convenience pairing, not strong authentication; anyone who knows a code can join. HTTP does not encrypt tokens. Parent privileges use a random resume token. There is an Origin check, message size/rate limit and no media upload endpoint. No persistence: restarting the companion clears all sessions. Sessions expire after two hours of inactivity. A disconnected child retains its seat for a minute; parent identity is retained until expiry, and there is no automatic parent transfer. Need a fresh parent? Start a new session.

The installable previews use the shared web player in Electron or Android WebView. Automatic discovery, Wi-Fi Direct, USB networking, transcoding, file transfer, and protected streaming are outside this preview. No claim of frame-perfect or audio-phase synchronization. The project's original code uses a proprietary source-available license. You may view the source code, but you may not reuse or redistribute it without written permission. See [LICENSE](LICENSE). Third-party dependencies keep their licenses. See [third-party notes](docs/THIRD-PARTY.md).
