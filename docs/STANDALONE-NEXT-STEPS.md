# Standalone implementation decision record — handoff for next development pass

Status: preliminary architecture, not implemented in full. The Android shell and desktop host are separate draft PRs. Keep the existing browser-first sync engine stable while testing them.

## Today: two different kinds of standalone

1. **Desktop self-hosting app**: Electron bundles the existing `src/server.mjs` coordinator and `public/` player. One executable launches both. LAN clients still require the desktop machine to stay awake and reachable. See desktop PR.
2. **Android/Fire installed client**: a native Android Activity embeds the existing player via WebView, with a system file picker and native screen-awake flag. It connects to an existing trusted LAN coordinator. **It does not host the room yet.** See Android PR.

The first major post-APK milestone is **Android tablet-hosted local coordination** (no laptop).

## Proposed Android-host architecture

One tablet acts as host. The same app on every tablet allows "Host a session" or "Join a session." The host binds a small local HTTP/WebSocket listener on a private Wi-Fi interface, serves the unchanged web player bundle from its APK assets, and controls the existing version-1 room protocol. Joining tablets use the host's private IPv4 address and six-digit code. Manual URL + code is the reliable fallback; use Android Network Service Discovery / QR later.

Prefer a maintained, small Android/JVM HTTP+WebSocket implementation with explicit bounds (four participants, 16 KiB messages, 30 messages/second, two-hour expiry) over embedding an unsupported Node binary. Keep the existing web player or replace it with Media3 **only if Fire WebView hardware tests require it**. A native playback engine should still speak the same versioned protocol.

### Protocol equivalence, not a rewrite

Port the authoritative state machine from `src/server.mjs` only once, with test fixtures that assert both implementations emit equivalent room snapshots and transitions:

- Create/join/rejoin, parent/guest authority, four-player capacity.
- Monotonic clock exchanges (`performance.now` on desktop / `SystemClock.elapsedRealtimeNanos()` on Android, normalized to milliseconds).
- State sequence numbers, scheduled start epoch and playback target.
- Readiness and media mismatch gating; pause-all on buffering/disconnect.
- 5 ms **per-player** calibration stays local; server commands use the canonical room timeline.
- Disconnect seat retention, expiry and explicit parent restart.

Add a platform-neutral JSON test-vector set for the above; share the vectors rather than maintaining two independent assumptions about protocol meaning.

### Connection constraints and reliability

- Start with shared trusted home Wi-Fi or local travel router, then hotspot tests, then optional Wi-Fi Direct and wired USB-C experiments.
- A phone hotspot can isolate clients; never assume LAN reachability. Show actionable connection status instead of hanging.
- Avoid routing local sync traffic through the public internet by default. Do not require accounts or cloud services.
- If Android hosts a server in the background, use an appropriate user-visible foreground service and stop action; check Fire OS background/sleep limits and modern Android requirements. During first prototype, it is acceptable to keep the host app in the foreground with screen awake.
- Serving a locally stored movie to other tablets is a separate, more bandwidth- and licensing-sensitive feature. Initially, each player selects its own copy, as today.
- Private IPv4 host pairing and six-digit codes are prototype conveniences, **not secure authentication**. Before wider release, add stronger session tokens and TLS/network security choices or a secure local pairing handshake.

## Hardware test order

1. Install a built Android debug APK on the two test Fire tablets, point it to a laptop companion, and confirm file selection, fullscreen, audio, standby prevention, and 5 ms manual adjustment.
2. Test the desktop executable on Windows and Linux; compare its player and server behavior to the current development scripts.
3. Implement a tablet-host coordinator with the same protocol fixtures, then repeat the first test with **no laptop** and no WAN internet.
4. Verify 30+ minutes of real audio/visual synchronization, using external timecode or recording rather than only `currentTime` or frame-callback estimates.
5. Add a third and fourth mixed-platform device, then automatic discovery, transfer, Plex and further integrations separately.

## Success criteria for the first laptop-free release

- Start a local session on a Fire tablet; second Fire joins without configuring IP addresses once pairing UX is implemented.
- Same local MP4 plays on both with automatic play/pause/seek sync and no forced accounts/internet.
- The UI accurately reports readiness, disconnection, and inability to reach peers.
- A full movie can complete with no unplanned screen timeout and no need for manual resynchronization in a typical trip.
- Disconnections stop the session safely and rejoining does not overwrite parent authority.
- Manual 5 ms offsets still work for device/speaker output latency and persist locally.

This document is a proposed engineering route, **not a claim that tablet hosting, automatic discovery, offline file transfer, or DRM streaming already works**.
