// Experimental bounded-memory chunk cache + playback-deadline request planner.
// This is transport-agnostic groundwork. It does not yet capture browser video
// buffers, persist to disk, or serve cached bytes to other devices.
// Media time intervals MUST come from a verified media index; arbitrary MP4
// byte offsets cannot be converted to timestamps by simple division.

export const DEFAULT_AHEAD_MS = 5 * 60 * 1000;
export const DEFAULT_BEHIND_MS = 60 * 1000;
export const URGENT_AHEAD_MS = 30 * 1000;

function isSafeIndex(i) {
  return Number.isSafeInteger(i) && i >= 0;
}
function validId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 128;
}
function key(movieId, index) {
  return `${movieId}:${index}`;
}
function validHash(hash) {
  return typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash);
}
function bytesOf(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  throw new TypeError("Chunk data must be Uint8Array or ArrayBuffer");
}
async function digestHex(bytes) {
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error("SHA-256 verification requires a secure context or native crypto");
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes),
  );
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
}

// A strict byte cap prevents accidental multi-minute uncompressed RAM usage.
// Uses LRU order (Map insertion order), copies data to avoid caller mutation.
export class RollingChunkCache {
  constructor({ maxBytes = 16 * 1024 * 1024 } = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new RangeError("maxBytes must be a positive safe integer");
    this.maxBytes = maxBytes;
    this.usedBytes = 0;
    this.chunks = new Map();
  }
  has(movieId, index) {
    return this.chunks.has(key(movieId, index));
  }
  get(movieId, index) {
    const id = key(movieId, index);
    const chunk = this.chunks.get(id);
    if (!chunk) return null;
    this.chunks.delete(id);
    this.chunks.set(id, chunk);
    return Uint8Array.from(chunk.bytes);
  }
  async put({ movieId, index, bytes, expectedSha256, fromPeer = false }) {
    if (!validId(movieId) || !isSafeIndex(index))
      throw new TypeError("Movie id and chunk index are required");
    const input = bytesOf(bytes);
    if (input.byteLength < 1 || input.byteLength > this.maxBytes)
      return false;
    // Peer bytes are never accepted without a trusted manifest hash.
    if (fromPeer && !validHash(expectedSha256))
      throw new Error("Peer chunks need a trusted SHA-256 hash");
    if (expectedSha256 != null) {
      if (!validHash(expectedSha256))
        throw new TypeError("Invalid SHA-256 hash");
      if ((await digestHex(input)) !== expectedSha256.toLowerCase())
        throw new Error("Chunk integrity check failed");
    }
    const id = key(movieId, index);
    const copy = Uint8Array.from(input);
    const previous = this.chunks.get(id);
    if (previous) {
      this.usedBytes -= previous.bytes.byteLength;
      this.chunks.delete(id);
    }
    // Evict oldest entries until the hard budget can accommodate the copy.
    while (this.usedBytes + copy.byteLength > this.maxBytes) {
      const oldest = this.chunks.keys().next().value;
      if (oldest === undefined) throw new Error("Cache accounting failure");
      const removed = this.chunks.get(oldest);
      this.usedBytes -= removed.bytes.byteLength;
      this.chunks.delete(oldest);
    }
    this.chunks.set(id, { bytes: copy, sha256: expectedSha256?.toLowerCase() ?? null });
    this.usedBytes += copy.byteLength;
    return true;
  }
  clear() {
    this.chunks.clear();
    this.usedBytes = 0;
  }
  retain(movieId, indices) {
    if (!validId(movieId)) throw new TypeError("Invalid movie id");
    const allowed = new Set(indices);
    for (const [id, chunk] of this.chunks) {
      const [current, index] = [id.slice(0, id.lastIndexOf(":")), Number(id.slice(id.lastIndexOf(":") + 1))];
      if (current !== movieId || !allowed.has(index)) {
        this.usedBytes -= chunk.bytes.byteLength;
        this.chunks.delete(id);
      }
    }
  }
  stats() {
    return { usedBytes: this.usedBytes, maxBytes: this.maxBytes, chunks: this.chunks.size };
  }
}

// A valid media index supplies each chunk's real media start/end timestamps.
// For streaming MP4, obtain those from the container's sample/index tables;
// this function NEVER estimates timestamps from byte offsets.
export function planRollingRequests(
  index,
  {
    playheadMs,
    aheadMs = DEFAULT_AHEAD_MS,
    behindMs = DEFAULT_BEHIND_MS,
    isCached = () => false,
    isPending = () => false,
    maxRequests = 4,
  },
) {
  for (const n of [playheadMs, aheadMs, behindMs]) {
    if (!Number.isFinite(n) || n < 0) throw new RangeError("Invalid media time");
  }
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1)
    throw new RangeError("Invalid request concurrency");
  if (!Array.isArray(index)) throw new TypeError("A media chunk index is required");
  const first = Math.max(0, playheadMs - behindMs);
  const last = playheadMs + aheadMs;
  const candidates = [];
  for (const entry of index) {
    if (!entry || !isSafeIndex(entry.index) ||
        !Number.isFinite(entry.startMs) || !Number.isFinite(entry.endMs) ||
        entry.startMs < 0 || entry.endMs <= entry.startMs ||
        !Number.isSafeInteger(entry.offset) || entry.offset < 0 ||
        !Number.isSafeInteger(entry.length) || entry.length < 1)
      throw new TypeError("Invalid indexed chunk; need verified media timestamps and byte ranges");
    if (entry.endMs <= first || entry.startMs >= last ||
        isCached(entry.index) || isPending(entry.index))
      continue;
    const urgent = entry.startMs < playheadMs + URGENT_AHEAD_MS && entry.endMs > playheadMs;
    const upcoming = entry.endMs > playheadMs;
    const tier = urgent ? 0 : upcoming ? 1 : 2;
    const distance = upcoming ? Math.max(0, entry.startMs - playheadMs)
      : Math.max(0, playheadMs - entry.endMs);
    candidates.push({ ...entry, priority: tier === 0 ? "urgent" : tier === 1 ? "ahead" : "rewind", tier, distance });
  }
  candidates.sort((a, b) => a.tier - b.tier || a.distance - b.distance || a.index - b.index);
  return candidates.slice(0, maxRequests).map(({tier, distance, ...entry}) => entry);
}
