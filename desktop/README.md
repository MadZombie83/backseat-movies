# Standalone Backseat Movies desktop host (experimental)

For the current Kubuntu preview build, use the [local installer guide](../docs/BUILD-INSTALLERS.md).

A first **installed-window** Windows/Linux/macOS host built with Electron. It bundles the *existing* `src/server.mjs` coordinator and `public/` movie player: opening the desktop application starts the coordinator, opens the player in its own window, and allows Fire tablets and other devices on the same LAN to join. No separate browser tab or Node terminal is required to run a packaged build.

The existing synchronization protocol, 5 ms fine adjustment, buffering behavior and WebSocket session logic are unchanged. No internet connection is required at runtime.

## Local development

Install Node.js 22+ and npm to **build**, then:

```sh
cd desktop
npm install
npm start
```

The staging script copies `../src`, `../public` and the installed `ws` module into `desktop/app/` (gitignored). Electron launches that copy, so edits to the original source require restarting `npm start`.

## Build desktop packages

From `desktop/`:

- Windows: `npm run dist:windows` on Kubuntu. Electron Builder stages the Windows app and Linux `makensis` compiles the Setup `.exe` in `desktop/dist/`.
- Linux: `npm run dist:linux` on Linux. Look for an AppImage in `desktop/dist/`. Some Linux systems need AppImage/FUSE support.
- macOS: `npm run dist` on a Mac for an unsigned DMG (unverified).

The GitHub Actions workflow attempts Windows and Linux packaging on pull requests. Before an artifact is uploaded, it now verifies that a nontrivial `.exe` or `.AppImage` exists, creates `build-manifest.json` with the source commit and CI run ID, and includes `SHA256SUMS.txt` for independent checks. These hashes identify the downloaded files; **they do not replace code signing**. Debug/test builds are unsigned; expect operating system security warnings. **Do not distribute installers publicly until signing, review, and end-to-end testing.** Electron/npm dependencies are fetched when building, not when running the packaged app.

## Connect tablets

1. Double-click the desktop app. It starts a coordinator on TCP port `8787` (or `BACKSEAT_PORT` if explicitly configured). It binds all IPv4 interfaces so tablets can join on a trusted private LAN.
2. From its **Backseat Movies > Show tablet connection address** menu, find the computer's private IPv4 URL. Connect each tablet to the same Wi-Fi/hotspot and open that URL in its browser (or in the separate experimental Android standalone client).
3. Select the *same local movie file on each device*, prepare each player, pair using the six-digit session code, and play together.
4. Allow the application through the local computer firewall for private networks if necessary. Do **not** forward port 8787 to the public internet. Existing six-digit room codes are not production authentication.

The desktop host counts toward the four-player limit **only when the app window joins as a player**. The server keeps running while the application is open. Closing the app loses the in-memory room, as before.

## Boundaries

- **Standalone desktop host, not standalone tablet hosting**. Android/Fire clients still connect to this or another coordinator; a native tablet-local server is separate future work.
- This packaging is experimental and **has not yet been verified on a Windows/Linux desktop installation**. The existing HTML player tests do not certify Electron player behavior.
- The Electron renderer is sandboxed, Node APIs are disabled, and navigation to external origins is blocked. Embedded media is loaded via the unchanged local file picker.
- The approved transparent blue/green icon is now included in this branch (Windows ICO and Linux PNG), together with a navy startup splash using the approved logo and tagline. The full-resolution original logo/icon source files are preserved in separate branding PR #4. Mac ICNS is available in the prepared asset pack but is not yet committed or built in CI. Visual appearance and unsigned package behavior still need device testing.
- No auto-update, installer signing, Plex access, file transfer, codec transcoding, or DRM support is implemented.

## Packaging method

`desktop/scripts/stage.mjs` copies the existing source into `desktop/app/`, including the installed runtime `ws` dependency. This keeps the web application as the single source of truth while allowing Electron Builder to package one self-contained app directory. Never commit `desktop/app/`, `desktop/dist/`, `desktop/node_modules/` or build caches.
