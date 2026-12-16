import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.mjs";

test("approved Backseat Movies branding assets are local, PNG and served correctly", async (t) => {
  const app = createApp();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    for (const client of app.wss.clients) client.terminate();
    app.server.close();
  });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  for (const path of [
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/icons/brand-logo.png",
    "/icons/splash-1280x720.png",
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type"), /image\/png/, path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], path);
  }
  const manifestResponse = await fetch(base + "/manifest.webmanifest");
  assert.equal(manifestResponse.status, 200);
  const manifest = await manifestResponse.json();
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ["192x192", "512x512"]);
  assert.match(manifest.icons[1].src, /icon-512\.png/);

  const index = await (await fetch(base + "/")).text();
  assert.match(index, /icons\/icon-192\.png/);
});
