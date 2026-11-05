import test from "node:test";
import assert from "node:assert/strict";
import {
  clockSample,
  bestClock,
  targetTime,
  correction,
  validPosition,
} from "../public/sync.mjs";
test("clock offset selects lowest RTT sample despite jitter", () => {
  assert.deepEqual(clockSample(100, 230, 160), { rtt: 60, offset: 100 });
  assert.equal(
    bestClock([
      { rtt: 300, offset: 500 },
      { rtt: 20, offset: 100 },
    ]).offset,
    100,
  );
});
test("scheduled target never advances before start and paused target is fixed", () => {
  assert.equal(targetTime({ position: 10, at: 1000, playing: true }, 500), 10);
  assert.equal(
    targetTime({ position: 10, at: 1000, playing: true }, 2500),
    11.5,
  );
  assert.equal(
    targetTime({ position: 10, at: 1000, playing: false }, 2500),
    10,
  );
});
test("drift correction has deadband, gentle adjustment, and hard seek", () => {
  assert.equal(correction(0.04).rate, 1);
  assert.equal(correction(0.3).rate, 1.03);
  assert.equal(correction(-0.3).rate, 0.97);
  assert.equal(correction(0.8).seek, true);
});
test("reject impossible input positions", () => {
  for (const n of [NaN, Infinity, -1, "2", null, 604801])
    assert.equal(validPosition(n), false);
  assert.equal(validPosition(20), true);
});
