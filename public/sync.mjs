export const VERSION = 1;
export function clockSample(t0, server, t1) {
  return { rtt: t1 - t0, offset: server - (t0 + t1) / 2 };
}
export function bestClock(samples) {
  return samples.reduce((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
}
// Use the median offset of the fastest replies to limit the effect of
// one asymmetric network delay. During startup one sample is enough.
export function estimateClockOffset(samples) {
  const offsets = [...samples]
    .sort((a, b) => a.rtt - b.rtt)
    .slice(0, samples.length >= 3 ? 3 : 1)
    .map((sample) => sample.offset)
    .sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length / 2)] ?? 0;
}
export function targetTime(state, now) {
  return Math.max(
    0,
    state.position + (state.playing ? Math.max(0, now - state.at) / 1000 : 0),
  );
}
// Positive calibration means this screen should play later than the room.
export function normalizeDelay(ms) {
  return Number.isFinite(ms)
    ? Math.max(-500, Math.min(500, Math.round(ms / 5) * 5))
    : 0;
}
export function playerTargetTime(state, now, delayMs = 0) {
  return Math.max(0, targetTime(state, now) - normalizeDelay(delayMs) / 1000);
}
export function playerStartAt(state, delayMs = 0) {
  return (
    state.at + Math.max(0, normalizeDelay(delayMs) - state.position * 1000)
  );
}
export function correction(drift) {
  const magnitude = Math.abs(drift);
  if (magnitude > 0.65) return { seek: true, rate: 1 };
  if (magnitude <= 0.01) return { seek: false, rate: 1 };
  const adjustment = Math.min(0.03, (magnitude - 0.01) * 0.24);
  return { seek: false, rate: 1 + Math.sign(drift) * adjustment };
}
export function validPosition(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 604800;
}
