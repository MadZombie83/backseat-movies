import test from "node:test";
import assert from "node:assert/strict";
import {
  clockSample,
  bestClock,
  estimateClockOffset,
  targetTime,
  correction,
  validPosition,
  normalizeDelay,
  playerTargetTime,
  playerStartAt,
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
  assert.equal(correction(0.005).rate, 1);
  assert.ok(correction(0.04).rate > 1 && correction(0.04).rate < 1.01);
  assert.ok(correction(-0.04).rate < 1 && correction(-0.04).rate > 0.99);
  assert.equal(correction(0.3).rate, 1.03);
  assert.equal(correction(-0.3).rate, 0.97);
  assert.equal(correction(0.8).seek, true);
});
test("reject impossible input positions", () => {
  for (const n of [NaN, Infinity, -1, "2", null, 604801])
    assert.equal(validPosition(n), false);
  assert.equal(validPosition(20), true);
});

test("screen calibration adjusts only local targets and delays zero-position starts", () => {
  const state = { position: 10, at: 1000, playing: true };
  assert.equal(playerTargetTime(state, 2000, 100), 10.9);
  assert.equal(playerTargetTime(state, 2000, -100), 11.1);
  assert.equal(targetTime(state, 2000), 11);
  assert.equal(playerTargetTime({ ...state, playing: false }, 2000, 100), 9.9);
  assert.equal(playerTargetTime({ ...state, position: 0 }, 1000, 100), 0);
  assert.equal(playerStartAt({ ...state, position: 0 }, 100), 1100);
  assert.equal(playerStartAt(state, 100), 1000);
  assert.equal(normalizeDelay(999), 500);
  assert.equal(normalizeDelay(-999), -500);
  assert.equal(normalizeDelay(NaN), 0);
});
test("gentle automatic correction converges for a 50 ms error", () => {
  let actual = -0.05;
  for (let i = 0; i < 100; i++) {
    const desired = i * 0.25;
    const action = correction(desired - actual);
    actual = (action.seek ? desired : actual) + action.rate * 0.25;
  }
  assert.ok(Math.abs(25 - actual) <= 0.011, String(actual));
});

test("clock estimate rejects an outlier even when it has the lowest RTT", () => {
  assert.equal(
    estimateClockOffset([
      { rtt: 1, offset: 120 },
      { rtt: 2, offset: 100 },
      { rtt: 3, offset: 101 },
      { rtt: 40, offset: 400 },
    ]),
    101,
  );
});

test("automatic correction settles a 185 ms error within 15 seconds without seeking", () => {
  let position = -0.185;
  for (let i = 0; i < 60; i++) {
    const adjustment = correction(i * 0.25 - position);
    assert.equal(adjustment.seek, false);
    position += adjustment.rate * 0.25;
  }
  assert.ok(Math.abs(15 - position) < 0.016, String(position));
});
