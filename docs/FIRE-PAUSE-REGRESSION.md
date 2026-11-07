# Fire HD 10 pause/resume regression — field observations

Reported field setup: Kubuntu Linux laptop acted as parent / local movie source, Galaxy S26 supplied local-only Wi-Fi, Fire HD 10 (11th generation) joined as client, all used built-in speakers. Fire was manually adjusted to **-215 ms**, phone and laptop to **0 ms**. All sounded aligned until a parent pause; afterward the tablet sounded wrong and needed further correction.

Review of screen recording `Screencast_20261106_223439.webm` (9m42s, 60fps, no captured audio):

- Recording starts when movie is already at about 00:15:58, so does not show why peer counters were absent during the first 15 minutes.
- At 1m15s recording / movie ~17:09, parent and Fire report paused; Fire shows **+215ms vs uncalibrated room**. This is the *intended position offset* for Fire's -215ms calibration, not automatically a true 215ms fault.
- During later playback Fire reported variable offsets; at 7m55s / movie ~23:30 a second pause is visible. Parent and Fire show paused while Galaxy's sample still reports playing (possible in-flight/stale telemetry; later all show paused).
- Shortly after that resume, Fire reports around +205ms relative to uncalibrated room, then -77ms and finally near 0ms. The apparent 280ms swing suggests the calibrated position is not consistently maintained through that transition, but visible video timestamps cannot establish actual speaker emission timing.
- At recording start Linux reports roughly **564 seconds of browser-managed video buffered**, despite the one-minute target. The 60-second planner is not yet wired to the HTML video decoder and does not cap browser media buffering.

## Patch policy

1. No more unconditional `video.currentTime = target` on every non-seek room pause. Only seek on an ordinary pause if estimated position error is larger than 600ms; explicitly requested Seek still has a tight 30ms tolerance.
2. Persist the explicitly reported per-player calibration in server-validated room telemetry and show **deviation from calibrated target** (room minus delay) alongside calibration instead of labelling intentional advance as drift.
3. Preserve existing 250ms telemetry, five-second shared-source startup readiness, manual 5ms controls, and existing correction loop. No speculative audio-vs-video separation yet.
4. Test -215ms and pause/resume in node and Playwright, then verify audibly on a real Fire HD 10 and the Galaxy Wi-Fi group.

## Acceptance on actual devices

- Hold -215ms on Fire while comparing room positions; Fire must show near **0ms vs calibrated target** when aligned, not +215ms.
- Start, pause 30s, resume from shared source three times. Audibly compare phone, laptop and Fire; note if echo requires a new offset each time.
- Check that Fire calibration value does not reset after pause, reconnect, fullscreen or reload.
- Export diagnostics per device around a pause to distinguish network clock drift, browser media timing, seeking, buffering and speaker latency.
- Separately implement an *enforced* 60-second bounded encoded-media cache; current browser buffer is not a bounded application cache.

Node/Chromium tests are regressions only; physical audio timing remains unverified.