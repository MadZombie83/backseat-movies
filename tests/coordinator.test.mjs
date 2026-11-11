import test from "node:test";
import assert from "node:assert/strict";
import { createCoordinator } from "../src/coordinator.mjs";

function screen(coordinator, hello) {
  const messages = [];
  const connection = coordinator.connect({
    send: (message) => messages.push(message),
    close: () => {},
  });
  const send = (message) =>
    connection.receive(JSON.stringify({ v: 1, ...message }));
  const latest = (type) =>
    messages.findLast((message) => message.type === type);
  send({ type: "hello", ...hello });
  return { ...connection, send, latest, messages };
}

test("replaced parent cannot send commands or pause the replacement on close", () => {
  const coordinator = createCoordinator({ now: () => 500 });
  const parent = screen(coordinator, { create: true });
  const { code, token, id } = parent.latest("welcome");
  const child = screen(coordinator, { code });
  const replacement = screen(coordinator, { code, token });
  assert.equal(replacement.latest("welcome").id, id);
  for (const player of [replacement, child]) {
    player.send({
      type: "ready",
      ready: true,
      media: { size: 512, duration: 30 },
    });
  }
  replacement.send({ type: "command", action: "play", position: 5 });
  const before = child.latest("state").state;
  assert.equal(before.playing, true);
  assert.equal(before.at, 1300);
  parent.send({ type: "command", action: "pause", position: 0 });
  parent.disconnect();
  assert.deepEqual(child.latest("state").state, before);
  child.disconnect();
  assert.equal(replacement.latest("state").state.playing, false);
  assert.equal(replacement.latest("state").state.position, 5);
});

test("invalid metadata cannot prepare a screen and malformed messages leave rooms isolated", () => {
  const coordinator = createCoordinator({ now: () => 500 });
  const first = screen(coordinator, { create: true });
  const second = screen(coordinator, { create: true });
  const before = second.messages.length;
  first.send({ type: "ready", ready: true, media: { size: -1, duration: 0 } });
  assert.equal(first.latest("state").players[0].ready, false);
  first.receive("null");
  assert.match(first.latest("error").message, /Invalid message/);
  first.send({ type: "command", action: "seek", position: -1 });
  assert.match(first.latest("error").message, /Invalid playback command/);
  first.send({
    type: "signal",
    to: second.latest("welcome").id,
    data: { type: "offer" },
  });
  assert.equal(second.messages.length, before);
});
