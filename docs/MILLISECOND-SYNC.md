# Millisecond timing diagnostics and the 5 ms target

Backseat Movies has a **5 ms clock-quality engineering target**, but the actual display/speaker-output skew on heterogeneous devices remains unmeasured. A 5 ms manual offset step and a near-5 ms estimated room clock are NOT proof of physical A/V alignment.

This experimental branch expands the passive frame diagnostics in draft PR #1:

- Each client retains the precise monotonic millisecond timestamp when a ping reply arrived.
- A quality report shows selected remote clock offset estimate, best observed ping RTT, a heuristic uncertainty proxy based on low-RTT offset spread, and age of the most recent sample.
- Stale (>3-second) estimates cannot qualify for the 5 ms proxy target.
- Browser requestVideoFrameCallback provides an estimated presentation time, not proof of when the panel physically illuminated. A rolling p95 absolute frame timestamp offset is shown where supported.
- Timing details are included in downloaded diagnostics JSON. No automatic correction algorithm, audio path, or video pipeline has changed.

**Interpretation:** uncertaintyProxyMs <= 5 means local network-clock estimates might meet the 5 ms goal. Network asymmetry, OS scheduling, decoder delay, scanout and panel transitions remain unmeasured.

## Physical measurement plan

1. Use a timecode movie with visible frame number and sharp cuts, record cold Play, Pause/Seek/Play and restart at 00:00.
2. Export JSON logs from each device to compare RTT, offset, uncertainty proxy, frame estimates and buffer state.
3. Record all screens in one shot using a camera at 240 fps or higher, or synchronized photodiodes, to estimate actual visible panel skew independently of expected display times.
4. Measure actual speaker output skew independently with synchronized audio recording or test clicks.
5. Report p50/p95/worst frame onset differences and note frames missing across devices. Preserve smooth synchronized playback rather than introduce oscillation trying to chase 5 ms.
6. Keep existing automatic sync intact while exploring independent video-only correction under Issue #6.

No physical hardware timing performance is claimed by CI.
