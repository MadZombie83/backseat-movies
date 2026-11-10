import test from "node:test";
import assert from "node:assert/strict";
import {
  createWakeManager,
  formatMovieTime,
  fallbackWakeRequest,
  seekTargetSeconds,
} from "../public/display.mjs";
class Sentinel extends EventTarget {
  released = false;
  async release() {
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
test("wake lock releases when hidden or finished and reacquires when visible", async () => {
  const locks = [],
    messages = [];
  const manager = createWakeManager({
    request: async () => {
      const s = new Sentinel();
      locks.push(s);
      return s;
    },
    report: (s) => messages.push(s),
  });
  await manager.update({ wanted: true, visible: true });
  assert.equal(messages.at(-1), "active");
  await manager.update({ wanted: true, visible: true });
  assert.equal(locks.length, 1);
  await manager.update({ wanted: true, visible: false });
  assert.equal(locks[0].released, true);
  await manager.update({ wanted: true, visible: true });
  assert.equal(locks.length, 2);
  await manager.update({ wanted: false, visible: true });
  assert.equal(locks[1].released, true);
  assert.equal(messages.at(-1), "idle");
});
test("turning off during a pending request releases the late grant", async () => {
  let grant;
  const messages = [];
  const manager = createWakeManager({
    request: () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
    report: (s) => messages.push(s),
  });
  const pending = manager.update({ wanted: true, visible: true });
  await manager.update({ wanted: false, visible: true });
  const sentinel = new Sentinel();
  grant(sentinel);
  await pending;
  assert.equal(sentinel.released, true);
  assert.equal(messages.includes("active"), false);
});
test("denial and system revocation are reported without a request loop", async () => {
  let attempts = 0;
  const messages = [];
  const denied = createWakeManager({
    request: async () => {
      attempts++;
      throw new Error("Low battery");
    },
    report: (s) => messages.push(s),
  });
  await denied.update({ wanted: true, visible: true });
  assert.equal(attempts, 1);
  assert.equal(messages.at(-1), "denied");
  const sentinel = new Sentinel();
  const manager = createWakeManager({
    request: async () => {
      attempts++;
      return sentinel;
    },
    report: (s) => messages.push(s),
  });
  await manager.update({ wanted: true, visible: true });
  await sentinel.release();
  assert.equal(messages.at(-1), "released");
  assert.equal(attempts, 2);
});

test("player seek controls clamp rewinds and forwards to the movie", () => {
  assert.equal(seekTargetSeconds(30, 10, 120), 40);
  assert.equal(seekTargetSeconds(5, -10, 120), 0);
  assert.equal(seekTargetSeconds(118, 10, 120), 120);
  assert.equal(seekTargetSeconds(20, 10, NaN), 30);
  assert.equal(seekTargetSeconds(NaN, 10, 120), 0);
});

test("movie clock formats seek positions, hours and unknown duration", () => {
  assert.equal(formatMovieTime(0), "00:00:00.000");
  assert.equal(formatMovieTime(65.9), "00:01:05.900");
  assert.equal(formatMovieTime(3723), "01:02:03.000");
  assert.equal(formatMovieTime(12.34567), "00:00:12.345");
  for (const value of [NaN, Infinity, -1])
    assert.equal(formatMovieTime(value), "--:--:--.---");
});
test("video fallback releases its driver and reports an interrupted helper", async () => {
  const video = new EventTarget();
  video.paused = false;
  let disables = 0;
  const driver = {
    noSleepVideo: video,
    isEnabled: false,
    enable: async () => {
      driver.isEnabled = true;
      video.paused = false;
    },
    disable: () => {
      disables++;
      driver.isEnabled = false;
      video.paused = true;
      video.dispatchEvent(new Event("pause"));
    },
  };
  const request = fallbackWakeRequest(driver);
  const first = await request();
  await first.release();
  assert.equal(disables, 1);
  assert.equal(first.released, true);
  const second = await request();
  video.paused = true;
  video.dispatchEvent(new Event("pause"));
  assert.equal(second.released, true);
});
