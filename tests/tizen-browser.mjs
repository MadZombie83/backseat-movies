import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createApp } from "../src/server.mjs";
import { parseHostAddress } from "../desktop/host-address.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const lan = Object.values(networkInterfaces())
  .flat()
  .find(
    (entry) =>
      entry.family === "IPv4" &&
      !entry.internal &&
      parseHostAddress(entry.address),
  );
assert.ok(lan, "The TV browser test needs a private IPv4 address");
const scratch = mkdtempSync(join(tmpdir(), "backseat-tv-"));
let app, site, browser;

try {
  const staged = join(scratch, "tv");
  execFileSync("bash", [
    join(root, "tizen-client/build.sh"),
    "--stage-only",
    staged,
  ]);
  const movie = join(scratch, "sample.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:s=320x180:r=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-t",
    "12",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    movie,
  ]);
  app = createApp({ sharedMoviePath: movie });
  const files = new Map([
    ["/", ["index.html", "text/html"]],
    ["/launcher.js", ["launcher.js", "text/javascript"]],
    ["/tv.css", ["tv.css", "text/css"]],
    ["/icon.png", ["icon.png", "image/png"]],
  ]);
  site = createServer((req, res) => {
    const asset = files.get(req.url);
    if (!asset) return res.writeHead(404).end();
    res
      .writeHead(200, { "Content-Type": asset[1] })
      .end(readFileSync(join(staged, asset[0])));
  });
  await Promise.all([
    new Promise((resolve, reject) =>
      app.server.listen(0, "0.0.0.0", resolve).once("error", reject),
    ),
    new Promise((resolve, reject) =>
      site.listen(0, "127.0.0.1", resolve).once("error", reject),
    ),
  ]);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const host = await browser.newPage();
  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  host.setDefaultTimeout(12000);
  tv.setDefaultTimeout(12000);
  await host.goto(`http://${lan.address}:${app.server.address().port}`);
  await host.locator("#roomDetails summary").click();
  await host.getByRole("button", { name: "Create room" }).click();
  await host.locator("#prepare").click();
  const code = await host.locator("#code").inputValue();

  await tv.goto(`http://127.0.0.1:${site.address().port}`);
  await tv
    .getByLabel("Host IP address and port")
    .fill(`${lan.address}:${app.server.address().port}`);
  await tv.keyboard.press("ArrowDown");
  assert.equal(await tv.evaluate(() => document.activeElement.id), "code");
  await tv.keyboard.type(code);
  await tv.keyboard.press("ArrowDown");
  await tv.keyboard.press("Enter");
  const player = tv.frameLocator("#player");
  await player.getByRole("button", { name: "Prepare this screen" }).click();
  assert.equal(await player.locator("#hostMovie").isVisible(), false);
  await host.getByRole("button", { name: "Start Movie" }).click();
  const viewerFrame = tv
    .frames()
    .find(
      (frame) => frame !== tv.mainFrame() && frame.url().startsWith(host.url()),
    );
  assert.ok(viewerFrame);
  await viewerFrame.waitForFunction(
    () => document.querySelector("video").currentTime > 0.25,
  );
  await host.getByRole("button", { name: "Pause Movie", exact: true }).click();
  await viewerFrame.waitForFunction(
    () => document.querySelector("video").paused,
  );
  await host.locator("#movieForward").click();
  await viewerFrame.waitForFunction(
    () => document.querySelector("video").currentTime >= 10,
  );
  await tv.keyboard.press("Escape");
  await tv.getByRole("heading", { name: "Join a movie room" }).waitFor();
  await host.waitForFunction(
    () => document.querySelector("#players").children.length === 1,
  );
  console.log(
    "TV launcher and shared player passed remote-style join, playback, and room exit in Chromium.",
  );
} finally {
  await browser?.close();
  for (const socket of app?.wss.clients ?? []) socket.terminate();
  await Promise.all(
    [site, app?.server]
      .filter(Boolean)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
  rmSync(scratch, { recursive: true, force: true });
}
