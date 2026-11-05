export const VERSION = 1;
export function clockSample(t0, server, t1) {
  return { rtt: t1 - t0, offset: server - (t0 + t1) / 2 };
}
export function bestClock(samples) {
  return samples.reduce((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
}
export function targetTime(state, now) {
  return Math.max(
    0,
    state.position + (state.playing ? Math.max(0, now - state.at) / 1000 : 0),
  );
}
export function correction(drift) {
  if (Math.abs(drift) > 0.65) return { seek: true, rate: 1 };
  return {
    seek: false,
    rate: Math.abs(drift) < 0.08 ? 1 : drift > 0 ? 1.03 : 0.97,
  };
}
export function validPosition(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 604800;
}
