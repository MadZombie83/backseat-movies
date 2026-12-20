# Verification record

Performed in this Codex workspace for the 2026-11-04 implementation. These are development checks on one Linux computer, **not physical-device validation**.

## Passed

- Node 24.22.1, `node --test tests/*.test.mjs`: 5 tests passed, 0 failed. Pure monotonic target/clock math, drift policy and input validation; real WebSocket pairing, parent authorization, readiness gating, invalid seek rejection, playback state, pause-on-buffer, disconnect/rejoin identity, media mismatch rejection, four-player cap, clock replies and room-scoped signaling.
- `tests/browser.mjs` using installed desktop Chrome and Playwright 1.62.1, two isolated browser contexts, synthetic local MP4 with H.264 video and AAC audio. No autoplay-policy override and no browser page errors.
- Local file input/metadata/decode, gesture preparation, scheduled playback in both contexts; observed playheads in final functional run: 3.044513 s / 3.035829 s. These sequential readings are only a smoke observation, not a synchronization performance guarantee.
- Deliberately moved child playhead back two seconds; after 1.8 s observed 4.941810 s / 4.926356 s, within the 650 ms hard-seek acceptance assertion.
- Parent pause/seek, independent volume and loaded WebVTT cues, simulated buffering pausing both, simulated network disconnect causing pause and rejoin retaining two members.
- WebRTC SDP signaling through the local WebSocket and a direct data-channel ping/pong with no public ICE servers, on the same computer.
- Offline shell reload with Playwright network offline after service-worker installation/control on localhost (a secure context).

The initial browser test found that transient seek/start waits incorrectly forced pause-all. Changed buffering detection to require a 500 ms sustained wait while readiness is below `HAVE_FUTURE_DATA`, canceled on canplay/playing. Subsequent browser checks passed. Real storage/decode stalls must still be exercised on Fire.

Runtime dependency updated to registry-reported ws 8.22.1 with an integrity lock; protocol and browser checks passed on that version. The browser suite also checks that tapping Prepare during playback does not pause that player. Source formatting is nonfunctional. Browser tests need FFmpeg and Playwright separately; default runtime has just ws.

## Unverified

Both 2022 Fire 7 tablets; Silk codec/file picker/microSD behavior; audible autoplay after rejoin; 30-minute drift and actual display/audio skew; physical buffering or decoder overload; 3–4 browser playback devices (four-member protocol cap is tested); home Wi-Fi, phone hotspots and isolation; discovery; tablet secure HTTPS trust and PWA install; background/sleep recovery; Windows 10/11, Chromebook, other Android, iOS and macOS; USB-C or Wi-Fi Direct. Browser volume setters are not uniformly supported on every platform. Real hardware failure recovery timings remain targets.

## Reproduce

See README for `npm test` and browser test commands. Use `docs/FIRE7-TEST.md` to record the next hardware gate. Do not use this development log as a claim of product readiness or universal browser compatibility.

## Follow-up: pause recovery and initial hardware feedback

User reports two **Fire HD 10** tablets playing in sync over Wi-Fi, both slightly ahead of the Kubuntu laptop used as parent/player. User also reports preparation being required again after a pause. These are user observations, not device tests performed by Codex, and tablet generation, Silk version, duration and measured skew were not supplied. Fire 7 remains an original candidate, not the hardware used in this first report.

Changes: seek during scheduled-start lead time and skip redundant small seeks at playback start; ignore stale/canceled play errors after a newer pause/seek; retain gesture authorization across buffering and automatically restore readiness on canplay. A genuine autoplay denial, new file or reconnect still requires preparation. The parent must explicitly restart playback. No fixed laptop timing offset was added; physical render/audio latency remains unmeasured.

Regression coverage: injected delayed AbortError after a newer pause, ordinary pause/resume without another Prepare, simulated buffer readiness recovery without another Prepare, and genuine NotAllowedError still requiring a gesture. Existing sync protocol checks also pass. The changed startup and readiness behavior needs another Fire HD 10/laptop test.

## Follow-up: timing correction and local calibration

User now reports the laptop slightly ahead while the two Fire HD 10s remain synchronized, with a slight echo. The direction changed between tests; no measured millisecond offset or speaker-output timing is available. Do not label these observations as frame- or sample-accurate synchronization.

Added Earlier/Later controls in 5 ms steps, ±500 ms range, reset, and persistence per browser/origin. Automatic drift checks run every 250 ms with a 10 ms deadband and gentler rate corrections for small errors; clock and telemetry traffic remains at 1 Hz. The calibrated target survives pauses/seeks, and parent commands remain on the room timeline.

Verification: 7 protocol/math tests pass, including calibrated target signs/bounds, delayed zero-position starts and convergence of a simulated 50 ms clock/playhead error. Two-browser tests exercise a deliberate 250 ms local delay, another player's unchanged target, parent pause/resume/seek, reset, 5 ms buttons, and reload persistence, plus the existing playback/recovery checks. Timing controls describe requested adjustments; no 5 ms physical audio precision or echo elimination has been demonstrated. Fire HD 10/laptop retest required.

## Follow-up: fullscreen and sleep handling

User reports the Fire HD 10s stay synchronized for several minutes, calibration survives pauses/restarts, and slight automatic corrections are audible. The tablets then time out and turn their screens off. Fullscreen preventing sleep was a user hypothesis, not a completed test. Longer playback, physical sleep prevention, exact duration, OS/browser versions and output latency remain unverified by Codex.

Added local fullscreen with an explicit Exit and parent Play/Pause controls, plus optional screen wake lock with visible status and opt-out. Ordinary LAN HTTP lacks the secure context needed by the explicit wake-lock API; the UI tells users to test fullscreen and use the tablet display timeout fallback if necessary. Fullscreen alone is not claimed to fix Fire sleep.

Validation: 10 Node protocol/math/wake-lifecycle tests pass. Wake-lock grant/release, visibility reacquisition, opt-out during a pending grant, denied request and OS revocation are tested with fake sentinels, not real tablet power management. Browser checks exercise actual desktop fullscreen entry/exit and parent fullscreen commands, plus a simulated unsupported wake-lock API and the existing sync/calibration/recovery/offline checks. Browser power behavior is not inferred from headless tests.

## Follow-up: counter and experimental HTTP sleep fallback

User reports the tablets timed out again during fullscreen viewing. The film scene alone did not establish an exact playback position or test duration. Added an elapsed/total movie counter in normal and fullscreen modes so future reports can include the displayed position.

Added an explicit, optional NoSleep.js 0.12.0 video fallback for eligible Android/Fire browsers without native wake lock. The new button requires a local tap after preparation. The helper uses embedded local media and releases on opt-out or session/page lifecycle changes. No changes were made to clock synchronization or calibration.

Validation: 12 Node tests pass, including unknown/hour/seek movie-time formatting and fallback release/interruption. Browser checks actually play the unmodified NoSleep helper video alongside a generated movie, verify opt-out/re-enable and fullscreen counter visibility, and run the existing calibration, pause/seek, recovery, signaling and offline tests. For that test the browser uses an Android user agent and removes its native wake-lock property; this is feature simulation on desktop Chrome, not a Fire device test or a physical sleep test. Actual Fire sleep prevention and decoder/battery impact remain unverified.

## Follow-up: dependency advisory updates (2026-12-20)

Reviewed the 27 open Dependabot alerts on the default branch and updated the safe, non-breaking packages. `ws` is pinned to 8.23.4 in the root and desktop manifests, desktop staging now reads that pin from `desktop/package.json`, and the desktop lockfile resolves `cross-spawn` 7.1.2 and `tar` 7.5.24. This closed 6 alerts: the critical and two high `cross-spawn` alerts, both high `ws` alerts, and the high `tar` alert fixed in 7.5.24.

21 alerts remain open (18 `tar`, 2 `minimatch`, 1 `glob`). All are development-only transitive dependencies of the electron-builder toolchain, and no patched version exists inside the current dependency ranges. `tar` 8, `minimatch` 11 and `glob` 14 are major upgrades that break current consumers (`node-gyp` 12 streams into `tar.extract`, and `@electron/asar` 3.4.1 and `rimraf` 2.6.3 use callback-based `glob` 7), while electron-builder 26.18.0 still declares the older ranges. Review again when electron-builder updates these dependencies.

Verification: `npm test` passes 37/37; `npm run scan:tree` reports no blocking findings; `npm ci` in `desktop/`, `npm run stage` and a Linux `electron-builder --linux dir` package build succeeded; the staged app reports `ws` 8.23.4. `main`, tags and releases were not changed.
