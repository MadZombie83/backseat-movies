import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createPlexAuth,
  plexAuthFileFromEnv,
} from "../src/plex-auth.mjs";

test("Plex PIN sign-in stays server-side and persists a private token", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "backseat-plex-auth-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const authFile = join(dir, "plex-auth.json");
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push({
      href,
      method: init.method || "GET",
      headers: new Headers(init.headers),
      body: init.body?.toString() || "",
    });
    if (href === "https://plex.tv/api/v2/pins" && init.method === "POST")
      return new Response(JSON.stringify({ id: 42, code: "ABCD" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (href === "https://plex.tv/api/v2/pins/42") {
      polls++;
      return new Response(JSON.stringify({
        id: 42,
        code: "ABCD",
        authToken: polls > 1 ? "plex-secret-token" : null,
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error("Unexpected Plex request: " + href);
  };

  const auth = createPlexAuth({
    baseUrl: "http://192.168.1.20:32400",
    authFile,
    fetchImpl,
    now: () => 1000,
  });
  const started = await auth.start();
  assert.equal(started.pending, true);
  assert.match(started.authUrl, /^https:\/\/app\.plex\.tv\/auth#\?/);
  assert.match(started.authUrl, /clientID=/);
  assert.match(started.authUrl, /code=ABCD/);
  assert.equal(calls[0].headers.get("X-Plex-Product"), "Backseat Movies");
  assert.ok(calls[0].headers.get("X-Plex-Client-Identifier").length >= 8);
  assert.equal(calls[0].body, "strong=true");
  assert.equal(JSON.stringify(started).includes("plex-secret-token"), false);

  const waiting = await auth.poll();
  assert.equal(waiting.configured, false);
  assert.equal(waiting.pending, true);

  const completed = await auth.poll();
  assert.equal(completed.configured, true);
  assert.equal(completed.pending, false);
  assert.equal(JSON.stringify(completed).includes("plex-secret-token"), false);
  assert.equal(auth.status().configured, true);

  const saved = JSON.parse(readFileSync(authFile, "utf8"));
  assert.equal(saved.token, "plex-secret-token");
  assert.equal(saved.clientIdentifier, calls[0].headers.get("X-Plex-Client-Identifier"));
  assert.equal(statSync(authFile).mode & 0o077, 0);

  const reloaded = createPlexAuth({
    baseUrl: "http://192.168.1.20:32400",
    authFile,
    fetchImpl: async () => {
      throw new Error("A stored token must not trigger Plex sign-in");
    },
  });
  assert.equal(reloaded.status().configured, true);
});

test("Plex sign-in needs a configured Plex URL", async () => {
  const auth = createPlexAuth({ baseUrl: "", authFile: "/tmp/unused-plex-auth.json" });
  await assert.rejects(auth.start(), /PLEX_URL/);
});

test("Plex auth file defaults outside the repository", () => {
  assert.match(
    plexAuthFileFromEnv({ XDG_CONFIG_HOME: "/home/test/.config" }),
    /\/home\/test\/\.config\/backseat-movies\/plex-auth\.json$/,
  );
});
