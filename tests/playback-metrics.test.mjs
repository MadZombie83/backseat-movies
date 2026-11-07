import test from "node:test";
import assert from "node:assert/strict";
import {
  bufferedSecondsAhead, hasStartupBuffer, requiredStartupSeconds,
  makePlaybackTelemetry, projectPeerTelemetry,
  STREAM_CACHE_TARGET_SECONDS, STREAM_START_BUFFER_SECONDS,
} from "../public/playback-metrics.mjs";

const ranges = (spans) => ({
  length: spans.length,
  start: (i) => spans[i][0],
  end: (i) => spans[i][1],
});

test("playable buffered span gates streamed start, including near movie end", () => {
  assert.equal(STREAM_CACHE_TARGET_SECONDS, 60);
  assert.equal(STREAM_START_BUFFER_SECONDS, 2);
  assert.equal(bufferedSecondsAhead(ranges([[0, 4], [5, 10]]), 0), 4);
  assert.equal(bufferedSecondsAhead(ranges([[0, 4], [5, 10]]), 4.5), 0);
  assert.equal(bufferedSecondsAhead(ranges([[0.02, 8.01]]), 0), 7.99);
  assert.equal(bufferedSecondsAhead(ranges([[0.18, 8.01]]), 0), 7.83);
  assert.equal(bufferedSecondsAhead(ranges([[0.5, 8.01]]), 0), 0);
  assert.equal(bufferedSecondsAhead(ranges([[0, 4.2], [5, 10]]), 4.5), 0);
  assert.equal(hasStartupBuffer(ranges([[0, 1.5]]), 0, 45, 4), false);
  // Field report: laptop, Galaxy and Fire parked near 2.7–3s paused preload;
  // all must become ready rather than wait forever for five seconds.
  assert.equal(hasStartupBuffer(ranges([[0, 2.7]]), 0, 45, 4), true);
  assert.equal(hasStartupBuffer(ranges([[0, 6]]), 0, 45, 4), true);
  assert.equal(hasStartupBuffer(ranges([[0, 6]]), 0, 45, 2), false);
  assert.equal(hasStartupBuffer(ranges([[0, 25], [30, 35]]), 30, 40, 4), true);
  assert.equal(hasStartupBuffer(ranges([[0, 25]]), 30, 40, 4), false);
  assert.equal(requiredStartupSeconds(43, 45), 2);
  assert.equal(requiredStartupSeconds(44, 45), 1);
  assert.equal(hasStartupBuffer(ranges([[40, 45]]), 43, 45, 4), true);
  assert.equal(requiredStartupSeconds(NaN, 45), null);
  assert.equal(requiredStartupSeconds(0, 0), null);
});

test("reports actual media position to millisecond with browser-controlled buffer health", () => {
  const report = makePlaybackTelemetry({
    positionSeconds: 12.34567,
    durationSeconds: 80, rate: 0.99, paused: false,
    seeking: false, readyState: 4,
    buffered: ranges([[0, 18.5]]),
    timingDelayMs: 25,
    clockRttMs: 3.2,
  });
  assert.equal(report.positionMs, 12346);
  assert.equal(report.bufferedAheadMs, 6154);
  assert.equal(report.rate, 0.99);
  assert.equal(report.buffering, false);
  assert.equal(report.timingDelayMs, 25);
  assert.equal(makePlaybackTelemetry({
    positionSeconds: NaN, durationSeconds: 30,
  }), null);
});

test("other devices' positions advance only while playing and only while fresh", () => {
  const sample = {
    positionMs: 20000, rate: 1.02, paused: false, buffering: false,
    serverAtMs: 1000, bufferedAheadMs: 60000, clockRttMs: 3,
  };
  assert.deepEqual(projectPeerTelemetry(sample, 1250, 40), {
    positionMs: 20255, ageMs: 250, bufferedAheadMs: 60000,
    paused: false, buffering: false, clockRttMs: 3,
  });
  assert.equal(projectPeerTelemetry(sample, 3000, 40), null);
  assert.equal(projectPeerTelemetry({ ...sample, paused: true }, 1250, 40).positionMs, 20000);
  assert.equal(projectPeerTelemetry({ ...sample, buffering: true }, 1250, 40).positionMs, 20000);
  assert.equal(projectPeerTelemetry({ ...sample, rate: 99 }, 1250), null);
  assert.equal(projectPeerTelemetry(null, 1250), null);
  assert.equal(projectPeerTelemetry({ ...sample, positionMs: 50000 }, 1250, 40).positionMs, 40000);
});
