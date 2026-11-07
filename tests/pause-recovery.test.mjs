import test from "node:test";
import assert from "node:assert/strict";
import { shouldSeekWhenPaused, calibratedDeviationMs } from "../public/pause-recovery.mjs";

test("ordinary Pause does not reset a previously calibrated device's decoder", () => {
  // -215 ms calibration means this video is expected 215 ms ahead of room.
  // Preserve that position when the measured error is small.
  assert.equal(shouldSeekWhenPaused({
    reason: "pause", actualSeconds: 100.203, targetSeconds: 100.215,
  }), false);
  assert.equal(shouldSeekWhenPaused({
    reason: "pause", actualSeconds: 100.150, targetSeconds: 100.215,
  }), false);
  // Even a ~200ms skew should not cause repeated disruptive pause-time seeks.
  assert.equal(shouldSeekWhenPaused({
    reason: "pause", actualSeconds: 100.015, targetSeconds: 100.215,
  }), false);
  assert.equal(shouldSeekWhenPaused({
    reason: "pause", actualSeconds: 99.2, targetSeconds: 100.215,
  }), true);
});
test("explicit parent seek still positions decoder at the requested timestamp", () => {
  assert.equal(shouldSeekWhenPaused({
    reason: "seek", actualSeconds: 10, targetSeconds: 42,
  }), true);
  assert.equal(shouldSeekWhenPaused({
    reason: "seek", actualSeconds: 42.005, targetSeconds: 42,
  }), false);
  assert.equal(shouldSeekWhenPaused({
    reason: "pause", actualSeconds: Infinity, targetSeconds: 10,
  }), false);
});
test("room-relative drift subtracts intentional calibration rather than calling it error", () => {
  assert.equal(calibratedDeviationMs({
    roomPositionMs: 1000000, playbackPositionMs: 1000215, timingDelayMs: -215,
  }), 0);
  assert.equal(calibratedDeviationMs({
    roomPositionMs: 1000000, playbackPositionMs: 999970, timingDelayMs: 0,
  }), -30);
  assert.equal(calibratedDeviationMs({
    roomPositionMs: 1000000, playbackPositionMs: 1000005, timingDelayMs: -215,
  }), -210);
  assert.equal(calibratedDeviationMs({
    roomPositionMs: 1000000, playbackPositionMs: 1000000, timingDelayMs: 215,
  }), 215);
  assert.equal(calibratedDeviationMs({
    roomPositionMs: 1000, playbackPositionMs: NaN, timingDelayMs: 0,
  }), null);
});
