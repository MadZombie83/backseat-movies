import test from "node:test";
import assert from "node:assert/strict";
import {
  summarizeClockSamples,
  summarizeFrameEstimates,
  describePrecision,
} from "../public/precision-metrics.mjs";

test("high-quality recent ping samples can satisfy clock-quality proxy only", () => {
  const x = summarizeClockSamples([
    { rtt: 3, offset: 10.0, receivedAtMs: 980 },
    { rtt: 2, offset: 10.5, receivedAtMs: 990 },
    { rtt: 2.5, offset: 10.25, receivedAtMs: 995 },
    { rtt: 500, offset: 800, receivedAtMs: 998 },
  ], 1000);
  assert.equal(x.sampleCount, 4);
  assert.equal(x.offsetMs, 10.25);
  assert.equal(x.bestRttMs, 2);
  assert.equal(x.fiveMsCandidate, true);
  assert.ok(x.uncertaintyProxyMs >= 1);
  assert.match(describePrecision(x, null), /does not measure visible screen/);
});

test("offset spread, high latency, or old samples fail candidate label", () => {
  const x = summarizeClockSamples([
    { rtt: 20, offset: 1, receivedAtMs: 1000 },
    { rtt: 17, offset: 14, receivedAtMs: 1000 },
  ], 1100);
  assert.equal(x.fiveMsCandidate, false);
  assert.ok(x.uncertaintyProxyMs > 5);
  const stale = summarizeClockSamples([{ rtt: 1, offset: 0, receivedAtMs: 1000 }], 5000);
  assert.equal(stale.fiveMsCandidate, false);
  assert.match(describePrecision(stale, null), /stale/);
  assert.equal(summarizeClockSamples([{ rtt: 1, offset: 0, receivedAtMs: 1000 }], 22000), null);
});

test("frame offset reports distributions without implying actual panel timing", () => {
  const x = summarizeFrameEstimates([-10, -5, 0, 5, 100, NaN]);
  assert.equal(x.count, 5);
  assert.equal(x.medianOffsetMs, 0);
  assert.equal(x.maxAbsoluteOffsetMs, 100);
  assert.ok(x.p95AbsoluteOffsetMs > 50);
  assert.equal(summarizeFrameEstimates([Infinity]), null);
  assert.equal(describePrecision(null, x), "No recent clock samples");
});

test("reject malformed or future samples", () => {
  assert.equal(summarizeClockSamples([{ rtt: -1, offset: 0, receivedAtMs: 100 }], 200), null);
  assert.equal(summarizeClockSamples([{ rtt: 1, offset: 0, receivedAtMs: 300 }], 200), null);
  assert.equal(summarizeClockSamples([], Infinity), null);
});
