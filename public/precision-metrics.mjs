// Passive clock-quality diagnostics. These never modify playback decisions.
// Network pings provide an estimate of remote monotonic-clock offset, not
// direct evidence of when LCD/OLED pixels illuminate or speakers emit sound.

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  const low = Math.floor(index);
  const frac = index - low;
  return sorted[low] * (1 - frac) + sorted[Math.min(low + 1, sorted.length - 1)] * frac;
}

export function summarizeClockSamples(samples, nowMs) {
  if (!Number.isFinite(nowMs)) return null;
  const valid = samples.filter((x) =>
    x && Number.isFinite(x.rtt) && x.rtt >= 0 &&
    Number.isFinite(x.offset) && Number.isFinite(x.receivedAtMs) &&
    x.receivedAtMs <= nowMs && nowMs - x.receivedAtMs <= 20000
  );
  if (!valid.length) return null;
  // Choose low-RTT samples, reducing but not eliminating asymmetric routing.
  const ranked = [...valid].sort((a, b) => a.rtt - b.rtt);
  const best = ranked[0];
  const nearest = ranked.filter((x) =>
    x.rtt <= Math.max(best.rtt * 2, best.rtt + 3)
  ).slice(0, 5);
  const bestOffsets = nearest.map((s) => s.offset);
  const medianOffset = percentile(bestOffsets, 0.5);
  const spread = Math.max(...bestOffsets) - Math.min(...bestOffsets);
  const lastReceivedAtMs = Math.max(...valid.map((x) => x.receivedAtMs));
  const ageMs = nowMs - lastReceivedAtMs;
  // RTT/2 is a *heuristic* proxy for network-clock uncertainty, not a
  // certified bound: unknown one-way asymmetry and scheduling can dominate.
  const uncertaintyProxyMs = best.rtt / 2 + spread / 2;
  return {
    sampleCount: valid.length,
    offsetMs: medianOffset,
    bestRttMs: best.rtt,
    p95RttMs: percentile(valid.map((x) => x.rtt), 0.95),
    offsetSpreadMs: spread,
    sampleAgeMs: ageMs,
    uncertaintyProxyMs,
    fiveMsCandidate: ageMs <= 3000 && uncertaintyProxyMs <= 5,
  };
}

export function summarizeFrameEstimates(samples) {
  const valid = samples.filter(Number.isFinite);
  if (!valid.length) return null;
  const abs = valid.map(Math.abs);
  return {
    count: valid.length,
    medianOffsetMs: percentile(valid, 0.5),
    p95AbsoluteOffsetMs: percentile(abs, 0.95),
    maxAbsoluteOffsetMs: Math.max(...abs),
  };
}

export function describePrecision(clock, frames) {
  if (!clock) return "No recent clock samples";
  const quality = clock.sampleAgeMs > 3000 ? "stale" :
    clock.fiveMsCandidate ? "≤5 ms proxy target" : "above 5 ms proxy target";
  const frameText = frames
    ? `; estimated frame error p95 ${frames.p95AbsoluteOffsetMs.toFixed(1)} ms`
    : "; no video frame samples yet";
  return `Clock offset ${clock.offsetMs.toFixed(2)} ms; min RTT ${clock.bestRttMs.toFixed(2)} ms; ` +
    `uncertainty proxy ${clock.uncertaintyProxyMs.toFixed(2)} ms (${quality})` +
    frameText + ". This does not measure visible screen or speaker alignment.";
}
