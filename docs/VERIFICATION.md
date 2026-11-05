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
