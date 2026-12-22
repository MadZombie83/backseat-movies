// Fuzz target: Backseat Movies room protocol parser (fast-check).
// Synthetic inputs only. Fails when parseClientMessage throws anything other
// than MessageError or accepts a malformed message shape.
import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { parseClientMessage, MessageError } from "../../server/protocol.mjs";
import { VERSION } from "../../web/sync.mjs";

const RUNS = Number(process.env.FUZZ_RUNS || 300);

test("fuzz: arbitrary text is rejected with MessageError or parsed as an object", () => {
  fc.assert(
    fc.property(fc.string(), (raw) => {
      try {
        const msg = parseClientMessage(raw);
        assert.equal(typeof msg, "object");
        assert.notEqual(msg, null);
        assert.equal(msg.v, VERSION);
      } catch (error) {
        assert.ok(error instanceof MessageError);
      }
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: arbitrary JSON values never throw unexpected errors", () => {
  fc.assert(
    fc.property(fc.jsonValue(), (value) => {
      let raw;
      try {
        raw = JSON.stringify(value);
      } catch {
        return;
      }
      if (typeof raw !== "string") return;
      try {
        parseClientMessage(raw);
      } catch (error) {
        assert.ok(error instanceof MessageError);
      }
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: valid hello messages are always accepted", () => {
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.stringMatching(/^\d{6}$/),
      fc.string({ maxLength: 40 }),
      fc.string({ maxLength: 64 }),
      (create, code, name, token) => {
        const message = { v: VERSION, type: "hello", create, code, name, token };
        const parsed = parseClientMessage(JSON.stringify(message));
        assert.equal(parsed.type, "hello");
        assert.equal(parsed.code, code);
      },
    ),
    { numRuns: RUNS },
  );
});

test("fuzz: telemetry with a finite drift value is accepted", () => {
  fc.assert(
    fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (drift) => {
      const parsed = parseClientMessage(JSON.stringify({ v: VERSION, type: "telemetry", drift }));
      assert.equal(parsed.type, "telemetry");
      assert.equal(parsed.drift, drift);
    }),
    { numRuns: RUNS },
  );
});
