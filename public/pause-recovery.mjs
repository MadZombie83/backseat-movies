import { normalizeDelay } from "./sync.mjs";

// A normal room pause should not trigger an unconditional decoder seek.
// In particular, Fire OS can discard/restart decoded video/audio around
// minor seeks, even when the video was already reasonably aligned.
// Explicit seek commands still align promptly to the new requested position.
export function shouldSeekWhenPaused({
  reason,
  actualSeconds,
  targetSeconds,
}) {
  if (!Number.isFinite(actualSeconds) ||
      !Number.isFinite(targetSeconds) ||
      actualSeconds < 0 || targetSeconds < 0) return false;
  const difference = Math.abs(actualSeconds - targetSeconds);
  return reason === "seek" ? difference > 0.03 : difference > 0.6;
}

// Each device reports its real media timeline, but a negative local delay
// intentionally puts media AHEAD of the uncalibrated room target.
// Compare against room minus the device's declared delay instead.
export function calibratedDeviationMs({
  roomPositionMs,
  playbackPositionMs,
  timingDelayMs = 0,
}) {
  if (!Number.isFinite(roomPositionMs) ||
      !Number.isFinite(playbackPositionMs)) return null;
  const calibrationMs = normalizeDelay(timingDelayMs);
  return Math.round(playbackPositionMs - (roomPositionMs - calibrationMs));
}
