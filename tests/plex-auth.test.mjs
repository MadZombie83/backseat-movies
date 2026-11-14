import test from "node:test";
import assert from "node:assert/strict";
import { createPlexAuth } from "../desktop/plex-auth.mjs";

const clientId = "backseat-test";
const pins = "https://plex.tv/api/v2/pins";

test("Plex browser approval discovers servers and uses the selected server's own token", async () => {
  let checks = 0;
  const auth = createPlexAuth(
    clientId,
    async (input, { method, headers, redirect }) => {
      const url = new URL(input);
      assert.equal(headers["X-Plex-Client-Identifier"], clientId);
      assert.equal(redirect, "error");
      if (url.href === pins + "?strong=true") {
        assert.equal(method, "POST");
        return Response.json({ id: 42, code: "browserCode", expiresIn: 300 });
      }
      if (url.href === pins + "/42") {
        return Response.json({
          authToken: ++checks === 1 ? null : "account-token",
        });
      }
      if (url.host === "clients.plex.tv") {
        assert.equal(headers["X-Plex-Token"], "account-token");
        return Response.json([
          { provides: "client", name: "Ignore", accessToken: "unused" },
          {
            provides: "server",
            name: "Home",
            accessToken: "server-token",
            connections: [
              { uri: "https://relay.example", relay: true },
              { uri: "https://remote.example" },
              { uri: "https://local.example", local: true },
            ],
          },
        ]);
      }
      assert.equal(url.href, "https://local.example/library/sections/all");
      assert.equal(headers["X-Plex-Token"], "server-token");
      return Response.json({
        MediaContainer: {
          Directory: [{ key: 1, type: "movie", title: "Movies" }],
        },
      });
    },
    async () => {},
  );
  const servers = await auth(async (address) => {
    const url = new URL(address);
    assert.equal(url.origin, "https://app.plex.tv");
    const params = new URLSearchParams(url.hash.slice(2));
    assert.equal(params.get("clientID"), clientId);
    assert.equal(params.get("code"), "browserCode");
  }, new AbortController().signal);
  assert.equal(checks, 2);
  assert.equal(servers.length, 1);
  assert.equal(servers[0].title, "Home");
  assert.equal(servers[0].clients.length, 2);
  assert.deepEqual(await servers[0].clients[0].libraries(), [
    { id: "1", title: "Movies" },
  ]);
});

test("cancelled Plex sign-in does not continue polling", async () => {
  const abort = new AbortController();
  const auth = createPlexAuth(clientId, async (url) => {
    assert.equal(url, pins + "?strong=true");
    return Response.json({ id: 42, code: "browserCode" });
  });
  await assert.rejects(
    auth(async () => abort.abort(), abort.signal),
    { name: "AbortError" },
  );
});

test("saved Plex sign-in restores servers without opening a browser and detects expiry", async () => {
  let expired = false;
  const auth = createPlexAuth(clientId, async (input, { headers }) => {
    assert.equal(new URL(input).pathname, "/api/v2/resources");
    assert.equal(headers["X-Plex-Token"], "saved-token");
    return expired ? new Response(null, { status: 401 }) : Response.json([]);
  });
  const restore = () =>
    auth(() => assert.fail("Unexpected Plex approval"), new AbortController().signal, {
      token: "saved-token",
    });
  assert.deepEqual(await restore(), []);
  expired = true;
  await assert.rejects(restore(), { expired: true });
});
