# Architecture and decisions

Status: prototype, 2026-11-04. Mission: One Movie. Every Screen. Together.

## ADR 001 — Browser first, local coordinator

Use plain ES modules and HTML video to test the actual browser platform with minimal moving parts. A small Node companion serves the UI and authoritative session state through `ws`, an established WebSocket library. Media bytes never traverse the coordinator. The protocol does not depend on a browser, OS, player library, or transport framing beyond JSON messages. This is a new Backseat protocol, not Syncplay wire compatibility.

WebSocket is the first sync transport: one reachable companion avoids a full mesh and gives every client the same clock authority. WebRTC is investigated through a real data-channel probe using WebSocket signaling and no public ICE servers. Direct connectivity is optional. Failure of peer-to-peer connectivity need not break a session if every player can still reach the companion. Isolated clients that cannot reach the companion have no browser-only workaround in this prototype.

This introduces a computer requirement for early testing. It is an experimental hosting decision, not the promised final family setup. A later Android companion could host the same protocol and native discovery. A native client/player is warranted only if measured Silk codec, autoplay, sleep, or sync behavior fails the acceptance criteria.

## ADR 002 — Local files, conservative recovery

Every device explicitly selects a personal file via `<input type=file>` and creates a temporary object URL. Use size and duration as a cheap mismatch check. This is **not content identity**; different videos can share size/duration. Full-file or sampled cryptographic fingerprints need a separate low-memory measurement on Fire before adoption. No path/filename is sent; size, duration, screen name and sync telemetry reach the companion/room.

Parent commands are authoritative. Joining, disconnecting, a readiness failure, media error/end, or buffering pauses everyone. Resume always requires explicit parent Play. Readiness recovers after a buffer clears without revoking the previous playback gesture; normal pause preserves preparation, and a superseded play promise cannot revoke it. Rejoining retains identity via an opaque token but resets readiness; page reload loses file access. No automatic retries of movie playback without feedback.

## ADR 003 — Clock and drift

Use monotonic `performance.now()` on server and clients. Each client pings every second. Estimate offset = server timestamp − (send+receive)/2, retaining the lowest-RTT sample of the most recent 20; this reduces queueing noise but assumes approximately symmetric latency. An initial sample is requested at connect. Server play epoch is 800 ms in the future. A monotonic target position advances from that epoch. Client ignores stale sequence numbers. Scheduled callbacks are canceled on new state/disconnect.

Every 250 ms, compare the calibrated local target with `video.currentTime`: within 10 ms use normal speed; for errors through 250 ms use 0.2–1% adaptive rate adjustment; through 650 ms use 3%, above that seek. Clock pings and telemetry remain once per second. Thresholds are initial hypotheses, not demonstrated speaker synchronization accuracy. Report drift in milliseconds, not measured inter-display frame skew. Timer throttling, rendering latency, output pipelines and Bluetooth audio remain unmeasured. No frame lock promised. `requestVideoFrameCallback` availability is reported but not used for corrections yet.

## ADR 004 — Progressive enhancement and deployment

Baseline: file picker, HTML video, WebSocket, manual address + code. Secure origins add a service-worker cached shell. WebRTC probe is optional and catches capability errors. UI does not depend on install support, File System Access API, WebCodecs or SharedArrayBuffer. Offline file persistence and QR pairing remain deferred. Fullscreen and optional screen wake lock now enhance the baseline without requiring them for playback.

All current assets are served locally. No mandatory accounts, analytics, CDN or internet services. Optional TLS terminates in the companion. Baseline private-LAN HTTP is intentionally labeled non-PWA/offline-shell-limited; HTTPS support is not a certificate distribution solution.

## Failure model and known gaps

Server WebSocket heartbeat every 2 s terminates a peer missing the next pong; clients also time out clock replies after 9 s. OS suspension can delay either timer. Unexpected close pauses the room. Client reconnect every 2 s is deliberately simple, without backoff yet. Child seat retention: 60 s; server restart loses state. Full process death cannot broadcast a pause; clients detect socket loss/timeout.

Capacity 4 includes parent. No host transfer, expulsion, separate controller role, QR, codec conversion, background guarantee, multi-room UI, or production authentication. Coarse matching can be fooled. A trusted LAN is assumed. Origin verification is not authentication; nonbrowser clients can omit Origin. Session abuse and global unauthenticated connection floods require stronger controls before broader hosting.

## Next decision gate

Run two real Fire 7 devices, same file and local network, 30 minutes with pause/seek/buffer/rejoin. Aim for reported drift generally under 250 ms and recovery within 5 seconds after parent restart, then measure actual screen skew using a burned-in timecode video. If the web player succeeds, refine pairing and packaging. If only discovery/hosting fails, build a companion. If playback itself fails, evaluate an Android player adapter without changing protocol. Four-device and mixed-platform tests follow the two-Fire gate. USB-C networking is a separate feasibility experiment, not a planned prerequisite.

## Per-screen calibration

A signed local delay is bounded to ±500 ms in 5 ms steps and stored in localStorage for this browser/origin. Positive means later: local target = max(0, room target − delay/1000). The adjustment applies during playback, pauses and seeks; near movie start the scheduled start is delayed when needed to avoid trying to play a negative timestamp. Parent commands use the canonical room target, not the calibrated parent playhead, so a parent nudge cannot shift everyone else's timeline.

A manual adjustment seeks only the local player immediately. Automatic correction continues against its calibrated target, rather than undoing the adjustment. Changing browser address or audio output can require calibration again. Whole media timing moves together; this is not separate audio-track delay or sample-accurate audio distribution. The app does not listen to or measure speaker output. [MDN's currentTime reference](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime) explains that decimal precision is not a guarantee of presentation timing accuracy. Video-frame callbacks also cannot establish acoustic alignment.

## Fullscreen and screen wake lock

`public/display.mjs` owns local display behavior, independently of the sync protocol. Fullscreen requires a local tap; the app does not try to force remote devices into fullscreen. Standard and prefixed element fullscreen methods are feature-detected. An Exit button stays available; parent Play/Pause buttons delegate to the existing authorized commands. There are no native media controls that would independently seek or pause a child.

When supported on a secure origin, a screen wake lock is requested while a player is connected, has granted playback permission, and has a loaded movie that has not ended. It stays requested through ordinary pauses and buffering. It releases on disconnect, file change, end, user opt-out, or hiding/leaving the page. Visibility return retries acquisition for an active session; system revocation/denial is reported without a request loop. A late grant after opt-out is released. No wake-lock state crosses the network.

Ordinary LAN HTTP generally cannot access the explicit API. The UI reports this and offers fullscreen/extended device timeout as a test fallback; neither fullscreen nor native video playback is claimed to prevent sleep on Silk without hardware evidence. No screen-timeout or OS settings are changed. The native path uses no extra player; the optional local HTTP workaround added later is documented below. See [MDN Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) and [Fullscreen](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen).

## Optional local HTTP keep-awake helper and movie clock

Fullscreen did not prevent sleep in the user's next Fire HD 10 test. The UI now includes an elapsed/total `HH:MM:SS` movie clock, updated by media events and shown in fullscreen. This is the local playback position, not elapsed wall-clock viewing time.

On Android/Fire browsers without the native wake-lock property, a separate opt-in button can start vendored NoSleep.js 0.12.0 from a local tap, after preparing the player. It runs a tiny embedded video alongside the movie; all bytes are local. `fallbackWakeRequest` adapts it to the same release lifecycle as native wake lock and reports interruption. Keep-awake opt-out, hiding the page, end, disconnect and file change release the helper. Return/reconnect may require another tap. Starting the helper is not proof that OS sleep is prevented; the UI calls it experimental.

The fallback is not used after native API refusal and does not enable the library's legacy iOS page-reload workaround. Eligibility requires Android/Silk user-agent detection, no `wakeLock` property, and the local vendor script. Other platforms retain native support or the explicit unavailable status. No remote CDN, silent permissions change or OS timeout edit is introduced. Additional decoder load and any effect on Fire playback/sleep must be measured.

## Experimental frame-presentation diagnostics (draft)

The optional browser `HTMLVideoElement.requestVideoFrameCallback` API exposes the frame's media timestamp and a predicted `expectedDisplayTime` on the page's monotonic clock. The player compares that media timestamp against the room's calibrated target at the predicted display instant (using the existing estimated clock offset). The last 12 valid samples are summarized using their median, and a reading expires after 1.5 seconds without a fresh frame. Missing API support is reported explicitly.

A positive result means the selected video frame's media timestamp is ahead of the calibrated room target; negative means behind. This is an **estimated video-frame alignment diagnostic** only, not proof of a frame's physical appearance on the display, a measurement of the audio reaching a speaker, or a direct measurement of the offset between two screens. Differences in timecode conventions and frame cadence create additional uncertainty. Browser scheduling, compositor delays and Bluetooth latency are not measured. Neither a 190 ms ear-measured offset nor physical Fire timing can be inferred from this diagnostic alone.

The diagnostic intentionally **does not change** existing correction policy, calibration, pause/rejoin behavior or the wire protocol. Compare each device's reported estimate and then confirm any real-world discrepancy with a filmed timecode test or external audio recording before changing automatic correction. Do not interpret the median as a new automatic calibration value.
