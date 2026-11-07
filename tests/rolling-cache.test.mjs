import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  RollingChunkCache,
  planRollingRequests,
  DEFAULT_AHEAD_MS,
} from "../public/rolling-cache.mjs";

const enc = (s) => new TextEncoder().encode(s);
const hash = (data) => createHash("sha256").update(data).digest("hex");

test("bounded rolling memory evicts LRU and copies input/output", async () => {
  const cache = new RollingChunkCache({ maxBytes: 8 });
  const a = enc("AAAA");
  assert.equal(await cache.put({ movieId: "movie", index: 0, bytes: a }), true);
  a.fill(0);
  assert.equal(new TextDecoder().decode(cache.get("movie", 0)), "AAAA");
  await cache.put({ movieId: "movie", index: 1, bytes: enc("BBBB") });
  cache.get("movie", 0); // touch index 0
  await cache.put({ movieId: "movie", index: 2, bytes: enc("CCCC") });
  assert.equal(cache.has("movie", 0), true);
  assert.equal(cache.has("movie", 1), false);
  assert.equal(cache.has("movie", 2), true);
  const returned = cache.get("movie", 0);
  returned.fill(0);
  assert.equal(new TextDecoder().decode(cache.get("movie", 0)), "AAAA");
  assert.deepEqual(cache.stats(), { usedBytes: 8, maxBytes: 8, chunks: 2 });
  assert.equal(await cache.put({ movieId: "movie", index: 9, bytes: enc("TOO-LARGE") }), false);
  assert.equal(cache.stats().usedBytes, 8);
  cache.clear();
  assert.equal(cache.stats().usedBytes, 0);
});

test("peer chunk is rejected unless hash matches trusted manifest", async () => {
  const cache = new RollingChunkCache({ maxBytes: 256 });
  const data = enc("segment-1");
  await assert.rejects(
    cache.put({ movieId: "m", index: 0, bytes: data, fromPeer: true }),
    /trusted SHA-256/,
  );
  await assert.rejects(
    cache.put({ movieId: "m", index: 0, bytes: data, fromPeer: true, expectedSha256: hash(enc("corrupt")) }),
    /integrity/,
  );
  assert.equal(cache.stats().chunks, 0);
  assert.equal(
    await cache.put({ movieId: "m", index: 0, bytes: data, fromPeer: true, expectedSha256: hash(data) }),
    true,
  );
  assert.deepEqual(cache.get("m", 0), data);
  assert.equal(cache.stats().chunks, 1);
});

test("cache retain removes data outside rolling window and other movie", async () => {
  const cache = new RollingChunkCache({ maxBytes: 100 });
  for (const i of [1, 2, 3, 4])
    await cache.put({ movieId: "m", index: i, bytes: enc("data") });
  await cache.put({ movieId: "old", index: 1, bytes: enc("data") });
  cache.retain("m", [2, 3]);
  assert.equal(cache.stats().usedBytes, 8);
  assert.equal(cache.has("m", 2), true);
  assert.equal(cache.has("m", 1), false);
  assert.equal(cache.has("old", 1), false);
});

test("deadline scheduler prioritizes immediate chunks, then upcoming, then rewind", () => {
  const index = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    startMs: i * 10000,
    endMs: i * 10000 + 10000,
    offset: i * 200,
    length: 200,
  }));
  assert.equal(DEFAULT_AHEAD_MS, 300000);
  const plan = planRollingRequests(index, {
    playheadMs: 50000,
    aheadMs: 60000,
    behindMs: 20000,
    isCached: (i) => i === 5,
    isPending: (i) => i === 6,
    maxRequests: 6,
  });
  assert.deepEqual(plan.map((x) => x.index), [7, 8, 9, 10, 4, 3]);
  assert.deepEqual(plan.map((x) => x.priority), [
    "urgent", "urgent", "ahead", "ahead", "rewind", "rewind",
  ]);
  assert.equal(planRollingRequests(index, { playheadMs: 50000, aheadMs: 0, behindMs: 0 }).length, 0);
});

test("reject malformed segment indexes and resource budgets", async () => {
  assert.throws(() => new RollingChunkCache({ maxBytes: 0 }), /maxBytes/);
  const cache = new RollingChunkCache({ maxBytes: 10 });
  await assert.rejects(cache.put({ movieId: "", index: 0, bytes: enc("a") }), /Movie/);
  await assert.rejects(cache.put({ movieId: "m", index: -1, bytes: enc("a") }), /Movie/);
  assert.throws(() => planRollingRequests([], { playheadMs: -1 }), /media time/);
  assert.throws(() => planRollingRequests([], { playheadMs: 10, maxRequests: 0 }), /concurrency/);
  assert.throws(() => planRollingRequests([{ index: 1, startMs: 0, endMs: 5, offset: -1, length: 2 }], { playheadMs: 1 }), /Invalid indexed/);
});
