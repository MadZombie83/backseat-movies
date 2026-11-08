# Backseat Movies

**One Movie. Every Screen. Together.**

Browser-first proof of concept for families watching their own video files on multiple screens. No account, cloud service, upload, or internet connection is required during a session. A computer currently runs the local companion; players can stream one configured movie from it or fall back to separate local files. Two players are the first target; the coordinator caps sessions at four players including the parent.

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
4. Tap **Fullscreen** on each tablet for a movie view. Use **Exit fullscreen** to return. The parent keeps Play/Pause controls in fullscreen; other players get only Exit. **Keep screen awake when supported** requests a browser wake lock while the screen is prepared, including pauses. The status below the player reports whether it is active. On local HTTP the native API is usually unavailable. On eligible Android/Fire browsers, after preparing tap **Try keep-awake helper (experimental)**, then Fullscreen. This is an optional local NoSleep.js video workaround; it may still fail on Silk. Uncheck Keep screen awake to stop it. If it still sleeps, extend the tablet display timeout for testing. An elapsed/total movie counter is visible on the player and in fullscreen.
5. Parent controls play, pause, and seek in seconds. Each screen chooses its own volume and optional `.vtt` subtitles. Under **Fine-tune this screen**, use Later if that screen sounds ahead and Earlier if it sounds behind. Adjust in 5 ms steps (range ±500 ms), or Reset timing. Only this browser is adjusted; the setting is remembered for the same app address. Automatic sync remains active and respects the adjustment.
6. After buffering, playback stays paused while readiness recovers automatically; then the parent presses Play. A normal pause preserves preparation. After a disconnect or a genuine browser autoplay denial, reprepare the affected screen and have the parent restart. A reload requires selecting the movie again. Rejoin credentials live in that tab's session storage.

The companion can run on a third computer while one Fire tablet acts as parent. A companion browser need not join. A parent who joins on a laptop counts as one of four players and must select and prepare the movie too. A separate non-playing remote is deferred.

## Experimental single-source movie streaming (draft)

**Preparation troubleshooting (draft PR #18):** A companion announcing a shared MP4 means the server opened the file, **not** that the screen can decode it. All players should automatically switch to the companion stream on joining a new room, even if a local file was previously chosen; no repeated per-device file picking is needed. Wait for the **Streaming:** label to show a real media duration before Prepare. If the duration never appears, the UI reports HTML-video `networkState`, `readyState`, and media error code; investigate codec compatibility or a missing faststart MP4 index. A user's actual 1998 movie could not be examined remotely, so no codec guarantee is implied.

For a supported H.264/AAC MP4 with the movie index at the end, a local-only remux on Linux (no re-encoding) may make start-up more reliable:
```sh
ffmpeg -i "input.mp4" -map 0 -c copy -movflags +faststart "movie-faststart.mp4"
```
The user still only stores one movie on the laptop. `faststart` does **not** convert unsupported video/audio codecs and is not a fix for network errors. The player now tolerates up to 250ms of first-range timestamp offset when estimating startup buffering. This branch still does not enforce 60 seconds of real application-managed cache.



**New in the stacked startup/telemetry branch:** each screen preloads its shared source immediately on joining. After a user authorizes playback with **Prepare**, the streaming player waits for at least **2 seconds of contiguous browser-buffered media** (5 seconds preferred when the browser provides it) (or the shorter remaining movie) before reporting ready. The parent can start when all screens are ready. A buffering/seek outside that window requires the affected player to become ready again. **Field fix:** On the Galaxy-hosted local network with Kubuntu coordinator and Fire HD 10, all three browsers stalled their paused preload near 2.7–3.0s, so a hard 5s threshold left all players permanently unprepared. The 2s floor removes that deadlock without asserting a guaranteed 5s buffer. The desired rolling-cache lookahead is now **60 seconds**, with a short 10-second rewind window in the experimental chunk cache planner; however, native browser video buffering is still browser-controlled, and the independent chunk-cache core is **not yet connected to video delivery**. This does not promise an exact minute cached, a disk cache, or peer-to-peer transfer.

All joined devices now transmit **millisecond media positions about four times per second**, with buffer-ahead, pause/buffering status, playback rate and clock RTT estimates. The room broadcasts a timestamped peer playback view roughly every 300ms; other screens project those recent samples and mark reports stale after 1.5 seconds. The movie clock displays `HH:MM:SS.mmm` and each fullscreen screen has its own Earlier/Later 5ms buttons and peer readout. **The precision is the HTML video currentTime timestamp, not guaranteed physical speaker or pixel alignment**.

**This branch adds a first working step toward selecting a movie once.** The companion computer can serve a single, explicitly chosen local movie to all joined screens. A joined browser automatically loads the shared stream, with **no file picker or per-device movie copy**; the original per-device file picker remains available as a fallback.

The movie source is currently set when starting the **Node companion**. For example:

```sh
# Linux/macOS: serve a local MP4 from the computer running the companion
BACKSEAT_SHARED_MOVIE="/home/user/Videos/family-movie.mp4" HOST=0.0.0.0 npm start
```

```powershell
# Windows PowerShell
$env:BACKSEAT_SHARED_MOVIE="C:\\Users\\Me\\Videos\\family-movie.mp4"
$env:HOST="0.0.0.0"
npm start
```

Create a room on one screen and join from another using the normal six-digit code. Each screen should display **Streaming: family-movie.mp4**, then tap **Prepare this screen**. Parent presses Play. Parent Pause and Seek continue to control the same authoritative room position. The companion streams **HTTP byte ranges** directly from disk on demand rather than uploading the file to a cloud or loading the complete file into RAM. Only joined, currently connected players receive an individual unguessable media-stream URL.

**Limits:** This is LAN streaming over the existing companion, not yet an Android source server, Wi-Fi Direct, a local-only hotspot or a BitTorrent-style peer cache. Playback buffering is the browser's normal buffer, not the planned one-minute peer-assisted rolling cache. No transcoding: clients must already support the source codec/container (start with MP4/H.264/AAC). The person running the companion supplies the file path at launch; a native desktop/Android movie picker can be added after Codex reviews this proof. A restarted companion loses the room and its stream authorization. Any session member who can access the URL can read the selected movie; do not expose the companion to public networks or the internet. LAN HTTP does not encrypt streams, so this is not a public deployment feature.

Test with:

```sh
npm test
node tests/stream-browser.mjs   # requires Chromium, Playwright and FFmpeg
node tests/browser.mjs          # existing local-file regression
```

Do not merge into the working package branches before Codex review and real Fire HD 10 / Android / Linux testing.

## Plex source (companion-side direct play)

Plex is supported as an explicit companion source. Start the Node companion with the Plex server origin; a Plex account token can come from the browser sign-in or from `PLEX_TOKEN` for unattended setups:

```sh
PLEX_URL="http://192.168.1.20:32400" HOST=0.0.0.0 npm start
```

As the parent, open **Plex library** under **Movie source** and choose **Sign in to Plex**. The companion creates a short-lived Plex PIN; the app opens Plex's official sign-in page in a browser (or the system browser on Android/Fire). Approve **Backseat Movies**, then return to the room. The companion polls Plex server-side, stores the resulting token outside the browser, and enables the picker. The token is written to `$XDG_CONFIG_HOME/backseat-movies/plex-auth.json` (or `PLEX_AUTH_FILE`) with mode `0600`; `PLEX_TOKEN` remains a fallback for unattended setups.

Once signed in, **any joined screen** can choose a Plex library and movie, not only the machine running the companion. The parent performs the one-time sign-in because it changes the companion's Plex account. The companion forwards byte ranges from the Plex file part; it does not expose the Plex token, raw part path, or Plex server credentials to the browser. Clients receive only a room/member-scoped `/plex-stream/...` URL.

This is **direct play**. The Plex file's container and codecs must be playable by the browser: MP4/H.264/AAC is the recommended starting point. MKV, unusual audio codecs and 4K bitrates can fail or stutter; there is no Plex transcoder or FFmpeg conversion in this branch. The Plex server must be reachable from the companion over the LAN (or over the network supplied by the user's normal hotspot).

A phone's **local-only** Android hotspot deliberately has no upstream Internet. Android's public local-only hotspot API cannot create an Internet-sharing hotspot, and the Android app still does not host the room coordinator. A system Internet hotspot can be enabled by the user, but the supported Plex-to-room path remains the companion process above; the phone can still serve a picked local movie file as before.

Playback survives minimizing or shrinking the player window. The desktop shell disables Chromium background throttling, the web client does not treat a hidden tab as a dead room, and a temporary screen socket loss keeps the room clock and local video running while the screen reconnects. A parent **Stop** or Pause command still changes the room state explicitly. A missing local movie source still pauses the room because its stream is genuinely unavailable.

## What this prototype does

Local file/object-URL playback; same-origin WebSocket pairing; parent-only commands; scheduled play; clock offset/RTT estimates; drift telemetry, adaptive rate corrections and hard seeks; pause on reported buffering or source loss while tolerating transient screen disconnects; tab rejoin recovery; basic movie size/duration mismatch rejection; per-player volume/WebVTT; offline shell on secure origins; a WebRTC signaling/data-channel connectivity probe; and a companion-side Plex direct-play source picker with server-side Plex PIN sign-in.

**This is not yet verified on either 2022 Fire 7 tablet.** See [verification](docs/VERIFICATION.md), [Fire 7 test guide](docs/FIRE7-TEST.md), [architecture](docs/ARCHITECTURE.md), and [browser investigation](docs/BROWSER-INVESTIGATION.md). The existing Backseat Movies brand icon is used for the installed shell and splash assets.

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

No native app, auto-discovery, Wi-Fi Direct, USB networking, transcoding, file transfer, protected streaming, or DRM bypass is implemented. Plex direct-play metadata and streaming are available only when explicitly configured on the companion; the Plex account token persists separately from room sessions. No claim of frame-perfect or audio-phase synchronization. License for this project's original code remains to be chosen by the owner; third-party dependencies keep their licenses. See [third-party notes](docs/THIRD-PARTY.md).

## Share Movie and Controller Only (draft PR; unmerged)

The network host, movie source, room controller, and movie playback screen are independent jobs.

- **Desktop (Kubuntu/Windows):** the parent or any desktop host opens **Share Movie** in the player or in the Backseat Movies menu. A *native Electron dialog* selects a local movie. The companion then serves its byte ranges over the private network and tells all joined players to load it. No `BACKSEAT_SHARED_MOVIE` command is needed for the native picker.
- **Android/Fire OS:** **Share Movie** opens Android's system `ACTION_OPEN_DOCUMENT` video picker. The foreground app starts a local HTTP byte-range service on a dynamically assigned port, using a random 256-bit URL token. It accesses only the user-approved SAF content URI. The app announces the URL to the room coordinator; a parent approves offers from another device. Existing playback screens automatically reload the approved source. The movie remains only on the source device.
- **Controller Only:** toggle it before creating/joining a session or during a paused room. This device does not decode the movie and does not need any buffer or Prepare. The room parent can still issue Play/Pause/Seek; only active playback screens participate in readiness checks. The first milestone permits a parent controller plus up to four playback screens.
- **Example:** Galaxy hosts the Wi-Fi *and* the movie, Kubuntu runs the session coordinator in Controller Only, and Fire HD 10 plays the remote stream. It also works with Fire supplying the movie and Galaxy supplying Wi-Fi, assuming the hotspot permits client-to-client HTTP traffic.

**Limits that must be tested on real devices:**

1. Android and Fire can *serve movie bytes*, but do **not** yet host the synchronization coordinator. The desktop companion is still required to create the room in this preview. Android-only room hosting is the next separate milestone.
2. Movie hosting remains **foreground only**. Background restrictions, hotspot client isolation, SAF document-provider seek support, and Fire OS WebView codec compatibility can prevent delivery; there is no guarantee all hardware combinations work.
3. The parent approves movies from non-parent sources; Android announces only a tokenized HTTP URL at a private IPv4 address, not its file path or the user's file contents.
4. Native video buffering and physical speaker/display accuracy are not guaranteed at 60s or 5ms; actual browser/OS behavior is measured using telemetry.

