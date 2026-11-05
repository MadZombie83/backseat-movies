import test from "node:test";
import assert from "node:assert/strict";
import { createWakeManager } from "../public/display.mjs";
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
