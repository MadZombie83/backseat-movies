// Shared client-side measurements. All times use seconds for media and
// milliseconds for monotonic network timing. These are decoder/playback
// estimates, NOT measurements of physical light or speaker output.
// Browsers (notably Electron/Chromium and Fire OS) often stop preloading
// around 2.7–3.0 seconds when video is paused. Requiring 5s can deadlock
// every screen before the first synchronized Play.
export const STREAM_START_BUFFER_SECONDS = 2;
export const STREAM_PREFERRED_BUFFER_SECONDS = 5;
export const STREAM_CACHE_TARGET_SECONDS = 60;
export const TELEMETRY_INTERVAL_MS = 250;
export const TELEMETRY_STALE_MS = 1500;

export function bufferedSecondsAhead(ranges, positionSeconds) {
  if (!Number.isFinite(positionSeconds) || positionSeconds < 0 || !ranges) return 0;
  for (let i = 0; i < ranges.length; i++) {
    try {
      const start = ranges.start(i), end = ranges.end(i);
      // Encoded MP4 timelines can begin a fraction of a second after zero.
      // Avoid a permanent "0s buffered" when the browser can decode from
      // the first reported range (readyState is checked separately). Never
      // jump across a large gap or credit nonexistent media before the range.
      if (start <= positionSeconds + 0.25 && end >= positionSeconds - 0.05)
        return Math.max(0, end - Math.max(start, positionSeconds));
    } catch { return 0; }
  }
  return 0;
}

export function requiredStartupSeconds(positionSeconds, durationSeconds) {
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds) ||
      positionSeconds < 0 || durationSeconds <= 0) return null;
  return Math.max(0, Math.min(STREAM_START_BUFFER_SECONDS,
    durationSeconds - positionSeconds));
}

// This checks what the browser says is buffered. Browsers control their own
// video buffering; this does not impose a 60-second cache size or byte cap.
export function hasStartupBuffer(ranges, positionSeconds, durationSeconds, readyState) {
  const required = requiredStartupSeconds(positionSeconds, durationSeconds);
  return required !== null && readyState >= 3 &&
    bufferedSecondsAhead(ranges, positionSeconds) + 0.15 >= required;
}

export function makePlaybackTelemetry({
  positionSeconds, durationSeconds, rate, paused, seeking, readyState,
  buffered, timingDelayMs = 0, clockRttMs = null,
}) {
  if (!Number.isFinite(positionSeconds) || positionSeconds < 0 ||
      !Number.isFinite(durationSeconds) || durationSeconds <= 0)
    return null;
  return {
    positionMs: Math.round(positionSeconds * 1000),
    bufferedAheadMs: Math.round(bufferedSecondsAhead(buffered, positionSeconds) * 1000),
    rate: Number.isFinite(rate) && rate >= 0 && rate <= 2 ? rate : 1,
    paused: !!paused,
    buffering: !!seeking || readyState < 3,
    timingDelayMs: Number.isFinite(timingDelayMs) ? Math.round(timingDelayMs) : 0,
    clockRttMs: Number.isFinite(clockRttMs) && clockRttMs >= 0 ? clockRttMs : null,
  };
}

// Project the last room-received position to the viewer's estimated server
// monotonic time; never extend a stale sample indefinitely.
export function projectPeerTelemetry(sample, serverNowMs, durationSeconds = Infinity) {
  if (!sample || !Number.isFinite(serverNowMs) ||
      !Number.isFinite(sample.serverAtMs) ||
      !Number.isFinite(sample.positionMs) ||
      !Number.isFinite(sample.rate) ||
      sample.positionMs < 0 || sample.rate < 0 || sample.rate > 2)
    return null;
  const ageMs = Math.max(0, serverNowMs - sample.serverAtMs);
  if (ageMs > TELEMETRY_STALE_MS) return null;
  const progressing = !sample.paused && !sample.buffering;
  const extrapolatedMs = sample.positionMs +
    (progressing ? ageMs * sample.rate : 0);
  const maximumMs = Number.isFinite(durationSeconds)
    ? durationSeconds * 1000 : Infinity;
  return {
    positionMs: Math.max(0, Math.min(extrapolatedMs, maximumMs)),
    ageMs,
    bufferedAheadMs: sample.bufferedAheadMs ?? 0,
    paused: sample.paused,
    buffering: sample.buffering,
    clockRttMs: sample.clockRttMs ?? null,
  };
}
