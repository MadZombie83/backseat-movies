import { playerTargetTime } from "./sync.mjs";

// A diagnostic estimate, not the physical photon/audio presentation time.
// Positive means the frame's media timestamp is ahead of the room target.
export function framePresentationOffsetMs({
  state,
  mediaTime,
  expectedDisplayTime,
  clockOffsetMs,
  delayMs = 0,
}) {
  if (
    !state?.playing ||
    !Number.isFinite(mediaTime) ||
    !Number.isFinite(expectedDisplayTime) ||
    !Number.isFinite(clockOffsetMs) ||
    !Number.isFinite(delayMs)
  ) return null;
  return (
    mediaTime -
    playerTargetTime(state, expectedDisplayTime + clockOffsetMs, delayMs)
  ) * 1000;
}

export function medianFrameOffset(samples) {
  const valid = samples.filter(Number.isFinite).sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2
    ? valid[mid]
    : (valid[mid - 1] + valid[mid]) / 2;
}

export function describeFrameOffset(offsetMs) {
  if (!Number.isFinite(offsetMs)) return "No frame presentation estimate yet";
  const amount = Math.round(Math.abs(offsetMs));
  if (amount < 5) return "Near room timeline (estimated)";
  return `${amount} ms ${offsetMs > 0 ? "ahead of" : "behind"} room timeline (estimated)`;
}
