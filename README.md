# Backseat Movies

**One Movie. Every Screen. Together.**

Browser-first proof of concept for families watching their own video files on multiple screens. No account, cloud service, upload, or internet connection is required during a session. A computer must run the local companion; each player needs its own copy of the movie. Two players are the first target; the coordinator caps sessions at four players including the parent.

## Backseat Movies — Preview v1.0.17

**[Download the versioned source ZIP](https://github.com/MadZombie83/backseat-movies/raw/refs/heads/main/Backseat-Movies-Preview-v1.0.17-source.zip)** and extract it. [Build and device test instructions](docs/BUILD-COMMANDS.txt) · [Product roadmap](docs/STANDALONE-ROADMAP.md)

The local project now uses one stable folder at `/home/derrick/Backseat Movies`, organized with `android/`, `tizen/`, `desktop/`, `windows/`, `linux/`, `web/`, `server/`, and `Assets/`. Completed packages go directly in `release/`. [Freebuff local build handoff](FREEBUFF-BUILD-HANDOFF.txt)

Desktop hosts can open an SMB share through **Network share** and keep the room running while changing movies. Windows uses mapped folders or UNC paths. Kubuntu can open the share via KIO FUSE. [Network share setup and tests](docs/SMB.md)

When a connected screen can’t play a Plex movie’s original format, the host can request one shared H.264/AAC compatibility stream. Use **Sound but no picture?** if a screen reports support but still shows a black picture. [Fire HD 10 and Plex dashboard test](docs/PLEX.md#sound-but-no-picture)

The source preview includes a **Samsung Tizen TV viewer**, targeting Tizen 6.5 or newer. On the TV, enter the host's IP address, port, and room code. The TV uses the same synchronized player as the other screens. Developer installation requires a Samsung TV certificate profile. Joining, playback, pause, seek, and exit passed in Chromium. Physical TV testing is pending. The local `all` builder includes the TV package when `TIZEN_PROFILE` is set. [Tizen build and setup](docs/TIZEN.md)

On desktop and Android, **Invite screens** shows the room QR, link, and six-digit code. **Find hosts** discovers active hosts on local Wi-Fi. Manual IP entry and browser room links remain available.

On Windows, Linux, Android, and Fire OS, **Plex** remembers your sign-in when secure storage is available. Use **Sign out** in the Plex picker to clear it. When you choose **Stream movie**, the host reports the room’s playback to Plex Dashboard → Now Playing. Use **Change movie** to keep your viewers in the same room as they prepare the replacement movie. [Plex setup and dashboard test](docs/PLEX.md)

**[Download the v1.0.17 preview installers](https://github.com/MadZombie83/backseat-movies/releases/tag/v1.0.17-preview)** for Windows, Linux, Android / Fire OS, and Samsung Tizen. The release includes the full source ZIP, SHA-256 checksums, source commit, and signing details. Windows Setup is unsigned, Android uses the preview debug certificate, and the Samsung WGT has verified author and distributor signatures. Physical device acceptance is pending for these packages.

The commands below describe the original browser prototype in this repository. Use the versioned ZIP for the current preview.

## Run

Install Node.js 22 or newer and npm on the companion computer (Windows, Linux, or macOS):

```sh
npm install
npm test
npm start
```

Open http://localhost:8787. For tablets, listen on the local network:

```sh
# Linux/macOS
HOST=0.0.0.0 npm start
```

```powershell
# Windows PowerShell
$env:HOST="0.0.0.0"
npm start
```

On each tablet open `http://COMPUTER_LAN_IP:8787` in its browser. Allow the companion through the computer's firewall on your private local network. Keep the computer running and connected to the same Wi-Fi/hotspot. Don't use localhost on a tablet: that points at the tablet itself. No public port forwarding is needed. Setup/dependency installation needs internet once; runtime has no external requests.

1. Copy the **same movie file** to every player, then select it on each screen. Start with MP4/H.264/AAC; filename extensions alone do not prove codec support.
2. On one player choose **Start parent session**. On others enter the six-digit code and choose **Join session**.
3. Tap **Prepare this screen** on every player. Then use **Play together** on the parent. Each preparation briefly plays with sound to exercise browser permission; it does not promise that all browsers retain autoplay permission.
4. Tap **Fullscreen** on each tablet for a movie view. Use **Exit fullscreen** to return. The parent keeps Rewind 10 s, Play, Pause, Stop and Forward 10 s controls in fullscreen; other players get only Exit. **Keep screen awake when supported** requests a browser wake lock while the screen is prepared, including pauses. The status below the player reports whether it is active. On local HTTP the native API is usually unavailable. On eligible Android/Fire browsers, after preparing tap **Try keep-awake helper (experimental)**, then Fullscreen. This is an optional local NoSleep.js video workaround; it may still fail on Silk. Uncheck Keep screen awake to stop it. If it still sleeps, extend the tablet display timeout for testing. An elapsed/total movie counter is visible on the player and in fullscreen.
5. Parent controls Play, Pause, Rewind 10 seconds, Forward 10 seconds, Stop (pause all and return to 00:00), and seek by entering a position in seconds. These actions apply to all screens through the companion; Stop retains each local movie selection and readiness so the parent can play again. Child controls stay locked. Each screen chooses its own volume and optional `.vtt` subtitles. Under **Fine-tune this screen**, use Later if that screen sounds ahead and Earlier if it sounds behind. Adjust in 5 ms steps (range ±500 ms), or Reset timing. Only this browser is adjusted; the setting is remembered for the same app address. Automatic sync remains active and respects the adjustment.
6. After buffering, playback stays paused while readiness recovers automatically; then the parent presses Play. A normal pause preserves preparation. After a disconnect or a genuine browser autoplay denial, reprepare the affected screen and have the parent restart. A reload requires selecting the movie again. Rejoin credentials live in that tab's session storage.

The companion can run on a third computer while one Fire tablet acts as parent. A companion browser need not join. A parent who joins on a laptop counts as one of four players and must select and prepare the movie too. A separate non-playing remote is deferred.

## What this prototype does

Local file/object-URL playback; same-origin WebSocket pairing; parent-only commands; scheduled play; clock offset/RTT estimates; drift telemetry, adaptive rate corrections and hard seeks; pause on reported buffering/disconnect; tab rejoin recovery; basic movie size/duration mismatch rejection; per-player volume/WebVTT; offline shell on secure origins; and a WebRTC signaling/data-channel connectivity probe.

**This is not yet verified on either 2022 Fire 7 tablet.** See [verification](docs/VERIFICATION.md), [Fire 7 test guide](docs/FIRE7-TEST.md), [architecture](docs/ARCHITECTURE.md), and [browser investigation](docs/BROWSER-INVESTIGATION.md). The icon is an original temporary SVG, not the previously approved logo asset.

## Offline PWA versus offline session

LAN HTTP works without internet while the companion runs, but `http://192.168…` normally cannot register a service worker. A cached interface does not replace a session coordinator. For actual offline-shell testing on tablets, use trusted HTTPS on the companion and reopen/reload once before removing connectivity. The server accepts `TLS_CERT` and `TLS_KEY` PEM file paths and serves HTTPS/WSS on the same port; the certificate must be valid for the hostname/IP and trusted by each device. Certificate provisioning is not automated. Do not bypass certificate warnings. A public HTTPS shell trying to reach an insecure local WebSocket is not this design.

## Tests

`npm test` runs pure sync math and real local WebSocket integration tests using Node's test runner. Browser checks additionally need Playwright, Chrome/Chromium, and FFmpeg:

```sh
npm install --no-save playwright
npx playwright install chromium
node tests/browser.mjs
```

`CHROME_PATH` can point to an installed Chrome instead. `PLAYWRIGHT_MODULE` is an optional absolute module path for preinstalled test environments. `SCREENSHOT_PATH` optionally saves the final browser screenshot. Browser tests generate and remove a synthetic movie in a temporary folder. They use two independent browser contexts on one computer; this cannot establish real two-device performance or network isolation behavior.

## Boundaries

Use on a trusted private LAN only. Session codes are convenience pairing, not strong authentication; anyone who knows a code can join. HTTP does not encrypt tokens. Parent privileges use a random resume token. There is an Origin check, message size/rate limit and no media upload endpoint. No persistence: restarting the companion clears all sessions. Sessions expire after two hours of inactivity. A disconnected child retains its seat for a minute; parent identity is retained until expiry, and there is no automatic parent transfer. Need a fresh parent? Start a new session.

No native app, auto-discovery, Wi-Fi Direct, USB networking, transcoding, file transfer, Plex, protected streaming, or DRM bypass is implemented. No claim of frame-perfect or audio-phase synchronization. License for this project's original code remains to be chosen by the owner; third-party dependencies keep their licenses. See [third-party notes](docs/THIRD-PARTY.md).
