# Fire tablet hardware checks

Current user test hardware is **two Fire HD 10 tablets plus a Kubuntu laptop parent/player**. The original two 2022 Fire 7 target remains a separate planned hardware test.

**No Fire device tests have been performed by Codex.** Keep this document as a recording checklist, not a passed-test report. Test while stationary. The prototype needs a laptop/computer running the companion; a third tablet is not required. Use a trusted private network.

## Setup

1. Record both tablets' Fire OS and Silk versions, storage location, available space, and power/sleep settings. Charge them and keep screens awake manually; automatic wake lock is not implemented.
2. Install Node.js 22+ and npm on a Windows/Linux/macOS computer; run `npm install`, `npm test`, and start with `HOST=0.0.0.0` as explained in README. Note the computer's private Wi-Fi address. On Windows use PowerShell's environment syntax. On Chromebook, a Linux-container companion is only exploratory because LAN forwarding may differ; another computer is simplest initially.
3. Copy the **identical** rights-cleared test MP4 to both Fires. Start with modest 480p/720p H.264 + AAC, then test your actual files and microSD. Do not use DRM-protected downloads.
4. Put computer and Fires on the same home Wi-Fi first. On each Silk browser, open `http://COMPUTER_IP:8787`. If it fails, check address, computer firewall and network reachability. Internet is not needed, but the local companion must remain reachable.
5. Select the movie on each Fire. Tablet A starts parent session; tablet B joins with code. Tap Prepare on both, confirm both say prepared, and press Play on A. Observe sound, subtitles and decoder errors. UI reports estimated drift and clock RTT; this is not a physical display-skew measurement.

## Record the checks

| Check | Expected result | Actual result / version / notes |
| --- | --- | --- |
| File picker and local playback on each Fire | Both select and decode the local file; try internal storage and microSD | NOT RUN |
| Prepare + audible playback | One gesture per Fire enables group playback; blocked restart gives an actionable message | NOT RUN |
| Start, pause, seek to 60 s | Both follow A; B's parent controls disabled | NOT RUN |
| Volume + WebVTT | B's volume/subtitle choice doesn't change A's | NOT RUN |
| 30-minute viewing | Reported drift generally <250 ms; no repeated stop/start loop; record actual skew separately with burned-in timecode filmed together | NOT RUN |
| Simulate buffering on B (Connection checks) | Both pause; Prepare B then Play A restores viewing | NOT RUN |
| Real decoder/storage stall | Both pause after sustained low-readiness wait; may be hard to induce; simulation alone isn't proof | NOT RUN |
| Turn B Wi-Fi off then on | A pauses within approximately 10 s; B rejoins; Prepare B then Play A recovers | NOT RUN |
| Reload B | Same seat if token retained and within retention window; select file again and Prepare | NOT RUN |
| Background/sleep B | Record suspension, pause behavior, time to recover; no background support promised | NOT RUN |
| Wrong file on B | Obvious size/duration mismatch blocks play; matching size/duration is not proof of identity | NOT RUN |
| WebRTC probe | Open Connection checks on both; from A test with B; record round trip or failure | NOT RUN |
| WAN disconnected, Wi-Fi stays up | Existing pages and sync still work with companion running | NOT RUN |
| Companion stopped | Screens pause on connection loss; starting it again needs a new session because room state is volatile | NOT RUN |

## Offline UI test is separate

On ordinary LAN HTTP expect `secureContext: false` and no cached-shell promise. Removing WAN while keeping the local server reachable can still serve the UI, but that does not prove service-worker caching.

For a true cached-shell test, configure the companion's `TLS_CERT` and `TLS_KEY` with a certificate trusted by each tablet and valid for its address. Open HTTPS, confirm Connection checks reports secure context, wait for worker registration and reload once. Disable connectivity and reopen/reload the same origin. UI should appear; sync must remain paused/unavailable until the companion is reachable. Re-select movie files after reload. Record actual Silk behavior; do not bypass certificate warnings or call a failed installation a PWA success.

## Hotspot and isolation experiment

Repeat the home Wi-Fi tests using the intended phone hotspot with mobile data **off**. Record phone model, OS, hotspot settings and computer connection. First test whether each tablet can open the companion page. Then compare WebSocket pairing against the optional direct WebRTC probe. If client isolation blocks peer-to-peer but all devices reach the companion, relayed sync may still work. If isolation blocks the companion too, it cannot work with this topology: try a local travel router or a future coordinator on the hotspot host. Do not claim changing browser libraries will defeat network isolation. No hotspot configuration has been tested here.

## USB-C exploratory only

Use existing equipment to check whether the Fire exposes USB tethering or accepts a supported Ethernet adapter, whether the OS reports an IP address, and whether it can reach the companion. Record which device is host, adapter/cable model, charging availability, and routing. A USB-C-to-USB-C cable alone is not evidence of a network link. Do not make USB hardware a prerequisite until the two-tablet Wi-Fi gate passes.

Save diagnostics from both screens after any failure. They include browser version/capabilities and recent status messages; review before sharing. Record date, network topology, file codec/bitrate/resolution, test length, drift observations, failure/recovery time. Repeat with four devices only after the two-Fire tests pass.

## Current next check: fullscreen and sleep

On each Fire HD 10, tap Fullscreen after preparing/joining. Leave playback running longer than its normal screen timeout. Confirm it stays on, preserves synchronization/calibration, and Exit fullscreen works. Parent fullscreen Play/Pause should still control the room. Record whether Silk actually prevents sleep.

On the current LAN HTTP address, expect the explicit screen wake-lock API to be unavailable. A wake-lock status is not a promise that fullscreen prevents sleep. If it still sleeps, use a longer display timeout for this test; secure HTTPS or a future native companion remains an option if browser sleep behavior is insufficient. On supported secure origins, verify the lock releases when unchecked/hidden/disconnected and resumes after returning to a prepared session. Do not change household networking to run this check.

## Next sleep retry: local helper and timestamp

Fullscreen alone timed out in the user's subsequent test. Refresh the updated page, rejoin, select the file and prepare. On each Fire, tap **Try keep-awake helper (experimental)** if shown, confirm the status says the helper is running, then enter fullscreen. Keep the laptop calibration unchanged.

The elapsed/total counter remains visible. Record its position if sleep happens again, the helper status after waking, and whether synchronization/audio changed. A running helper status is not evidence of OS sleep prevention. Uncheck Keep screen awake to stop the workaround. If the button is absent, record browser capabilities instead of assuming the fallback was enabled.
