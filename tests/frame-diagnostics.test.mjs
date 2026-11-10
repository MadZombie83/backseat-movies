import test from "node:test";
import assert from "node:assert/strict";
import {
  framePresentationOffsetMs,
  medianFrameOffset,
  describeFrameOffset,
} from "../public/frame-diagnostics.mjs";

const state = { position: 10, at: 1000, playing: true };

test("frame estimate compares the media timestamp at expected display time", () => {
  assert.ok(Math.abs(framePresentationOffsetMs({
    state, mediaTime: 11.15, expectedDisplayTime: 2000,
    clockOffsetMs: 0, delayMs: 0,
  }) - 150) < 1e-8);
  assert.ok(Math.abs(framePresentationOffsetMs({
    state, mediaTime: 10.9, expectedDisplayTime: 2000,
    clockOffsetMs: 0, delayMs: 100,
  })) < 1e-8);
  assert.ok(Math.abs(framePresentationOffsetMs({
    state, mediaTime: 10.7, expectedDisplayTime: 2000,
    clockOffsetMs: 100, delayMs: 0,
  }) + 400) < 1e-8);
});
test("frame diagnostics reject paused, missing, or invalid measurements", () => {
  assert.equal(framePresentationOffsetMs({
    state: { ...state, playing: false }, mediaTime: 11,
    expectedDisplayTime: 2000, clockOffsetMs: 0,
  }), null);
  assert.equal(framePresentationOffsetMs({
    state, mediaTime: NaN, expectedDisplayTime: 2000, clockOffsetMs: 0,
  }), null);
  assert.equal(framePresentationOffsetMs({
    state, mediaTime: 11, expectedDisplayTime: Infinity, clockOffsetMs: 0,
  }), null);
});
test("median rejects outliers and descriptions retain the offset direction", () => {
  assert.equal(medianFrameOffset([15, 14, 900, 16]), 15.5);
  assert.equal(medianFrameOffset([]), null);
  assert.match(describeFrameOffset(190), /190 ms ahead/);
  assert.match(describeFrameOffset(-190), /190 ms behind/);
  assert.match(describeFrameOffset(null), /No frame/);
});
