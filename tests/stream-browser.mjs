import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createApp } from "../src/server.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const dir = mkdtempSync(join(tmpdir(), "backseat-stream-browser-"));
const filename = join(dir, "family-movie.mp4");
execFileSync("ffmpeg", [
  "-loglevel", "error", "-y",
  "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24",
  "-f", "lavfi", "-i", "sine=frequency=440",
  "-t", "45", "-c:v", "libx264", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-movflags", "+faststart", filename,
]);
const app = createApp({ sharedMoviePath: filename });
await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
});
const pages = [];
const contexts = [];
const errors = [];
try {
  for (let i = 0; i < 2; i++) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    pages.push(page);
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${app.server.address().port}`);
    assert.equal(await page.locator("#file").inputValue(), "");
  }
  const [parent, child] = pages;
  // A previously chosen local file must never prevent the newly announced
  // companion-shared movie from becoming the source on this screen.
  await parent.locator("#file").setInputFiles(filename);
  await parent.locator("#create").click();
  await parent.waitForFunction(() => document.querySelector("#code").value.length === 6);
  // User experience: a room is scannable offline and setup collapses
  // without keeping an oversized form pinned over a small device screen.
  await parent.waitForFunction(() =>
    !!document.querySelector("#joinQr svg") &&
    document.querySelector("#inviteLink").value.includes("?join="));
  assert.equal(await parent.locator("#connectionDetails").evaluate((d) => d.open), false);
  // Never assume the runner has a specific private IP. A desktop may
  // have multiple interfaces; the user can select a reachable one.
  const choices = await parent.locator("#inviteAddressChoices option").evaluateAll(
    (options) => options.map((opt) => opt.value));
  assert.ok(choices.length >= 1, "At least one private LAN URL is offered");
  await parent.locator("#inviteAddress").fill(choices[0]);
  const invitation = new URL(await parent.locator("#inviteLink").inputValue());
  assert.match(invitation.hostname, /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/);
  assert.equal(invitation.searchParams.get("join"),
    await parent.locator("#code").inputValue());
  // The parent may correct an address if interface detection misses the LAN.
  await parent.locator("#inviteAddress").fill("http://192.168.1.99:8787");
  await parent.locator("#inviteAddress").dispatchEvent("change");
  assert.equal(new URL(await parent.locator("#inviteLink").inputValue()).hostname,
    "192.168.1.99");
  await parent.locator("#inviteAddress").fill(choices[0]);
  await parent.locator("#inviteAddress").dispatchEvent("change");
  const inviteValue = await parent.locator("#inviteLink").inputValue();
  const decoded = await parent.evaluate(async () => {
    if (!("BarcodeDetector" in window)) return { supported: false, value: null };
    const formats = await BarcodeDetector.getSupportedFormats();
    if (!formats.includes("qr_code")) return { supported: false, value: null };
    try {
      const svg = document.querySelector("#joinQr svg");
      if (!svg) return { supported: true, value: null };
      const blob = new Blob([new XMLSerializer().serializeToString(svg)],
        { type: "image/svg+xml" });
      const image = await createImageBitmap(blob);
      const results = await new BarcodeDetector({ formats: ["qr_code"] }).detect(image);
      return { supported: true, value: results[0]?.rawValue || null };
    } catch (error) {
      return { supported: true, value: null, error: String(error) };
    }
  });
  if (decoded.supported) assert.equal(decoded.value, inviteValue, decoded.error || "QR decode");
  else console.log("BarcodeDetector unavailable; QR decode is covered by the Android unit test");
  await parent.locator("#connectionDetails summary").click();
  assert.equal(await parent.locator("#connectionDetails").evaluate((d) => d.open), true);
  await parent.locator("#connectionDetails summary").click();
  assert.equal(await parent.locator("#connectionDetails").evaluate((d) => d.open), false);
  await parent.waitForFunction(() => {
    const v = document.querySelector("video");
    return v.readyState >= 1 && v.currentSrc.includes("/stream/") &&
      v.duration >= 44 && document.querySelector("#media").textContent.includes("seconds");
  });
  assert.match(await parent.locator("#media").textContent(), /Streaming: family-movie.mp4/);
  assert.equal(await parent.locator("#file").inputValue(), "");
  assert.match(await parent.locator("#sharedStatus").textContent(),
    /Shared movie decoded:/);
  assert.match(await parent.locator("#movieTime").textContent(),
    /00:00:00\.\d{3} \/ 00:00:45\.\d{3}/);
  await parent.waitForFunction(() => {
    const message = document.querySelector("#bufferPlan").textContent;
    return /Preparing:.*2s minimum|Ready with/.test(message);
  });
  assert.match(await parent.locator("#bufferPlan").textContent(),
    /Preparing:.*2s minimum|Ready with/);
  await child.locator("#file").setInputFiles(filename);
  // Scan-invite equivalent: QR/URL embeds the host address and room code.
  const roomCode = await parent.locator("#code").inputValue();
  await child.goto(`http://127.0.0.1:${app.server.address().port}/?join=${roomCode}`);
  try {
    await child.waitForFunction(() =>
      document.querySelector("#connectionDetails").open === false &&
      document.querySelector("#code").value.length === 6, { timeout: 15000 });
  } catch (err) {
    console.error("QR AUTOJOIN DEBUG", await child.evaluate(() => ({
      url: location.href, code: document.querySelector("#code")?.value,
      banner: document.querySelector("#status")?.textContent,
      pill: document.querySelector("#connectionPill")?.textContent,
      session: sessionStorage.getItem("pair"),
    })), errors);
    throw err;
  }
  assert.equal(new URL(child.url()).search, "");
  await child.setViewportSize({ width: 390, height: 750 });
  assert.equal(await child.evaluate(() =>
    document.documentElement.scrollWidth <=
      document.documentElement.clientWidth + 1), true);
  await child.waitForFunction(() => {
    const v = document.querySelector("video");
    return v.readyState >= 1 && v.currentSrc.includes("/stream/") &&
      v.duration >= 44 && document.querySelector("#media").textContent.includes("seconds");
  });
  assert.match(await child.locator("#media").textContent(), /Streaming: family-movie.mp4/);
  assert.match(await child.locator("#sharedStatus").textContent(),
    /Shared movie decoded:/);
  for (const page of pages) {
    assert.equal(await page.locator("#file").inputValue(), "");
    await page.locator("#prepare").click();
  }
  await parent.waitForFunction(() =>
    [...document.querySelectorAll("#players li")].every((li) =>
      li.textContent.includes("prepared"),
    ),
  );
  await parent.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return !video.paused && video.currentTime > 2;
    });
  for (const page of pages) {
    await page.waitForFunction(() =>
      [...document.querySelectorAll("#peerPlayback li")].length === 2 &&
      [...document.querySelectorAll("#peerPlayback li")].every(
        (li) => /\d\d:\d\d:\d\d\.\d{3}/.test(li.textContent) &&
          !li.textContent.includes("not reporting")
      ),
    );
  }
  const first = await Promise.all(
    pages.map((page) =>
      page.locator("video").evaluate((video) => video.currentTime),
    ),
  );
  assert.ok(Math.abs(first[0] - first[1]) < 0.5, JSON.stringify(first));
  await parent.locator("#pause").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  await parent.locator("#position").fill("25");
  await parent.locator("#seek").click();
  for (const page of pages)
    await page.waitForFunction(() =>
      Math.abs(document.querySelector("video").currentTime - 25) < 0.25,
    );
  await parent.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return !video.paused && video.currentTime > 25;
    });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const resumed = await Promise.all(
    pages.map((page) =>
      page.locator("video").evaluate((video) => video.currentTime),
    ),
  );
  assert.ok(Math.abs(resumed[0] - resumed[1]) < 0.5, JSON.stringify(resumed));
  assert.match(await child.locator("#bufferedAhead").textContent(), /Browser buffer: .*60s desired window/);

  // Field-test regression: Fire HD 10 calibrated to -215 ms must be
  // labelled relative to its own target, not erroneously "215ms ahead".
  await child.locator("#timing").evaluate((input) => {
    input.value = "-215";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await parent.waitForFunction(() =>
    [...document.querySelectorAll("#peerPlayback li")].some((li) =>
      li.textContent.includes("cal -215ms") &&
      li.textContent.includes("vs calibrated target")),
  );
  await parent.locator("#pause").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  await parent.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => !document.querySelector("video").paused);
  await parent.waitForFunction(() =>
    [...document.querySelectorAll("#peerPlayback li")].some((li) =>
      li.textContent.includes("cal -215ms")),
  );
  // The room's parent is allowed to stop decoding entirely while retaining
  // Play/Pause controls. Only the child must remain prepared and playable.
  await parent.locator("#pause").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  await parent.locator("#controllerOnly").check();
  await parent.waitForFunction(() =>
    [...document.querySelectorAll("#players li")].some((li) =>
      li.textContent.includes("parent") && li.textContent.includes("controller only")
    ),
  );
  assert.equal(await parent.locator("video").evaluate((v) => v.hasAttribute("src")), false);
  await parent.locator("#play").click();
  await child.waitForFunction(() => {
    const v = document.querySelector("video");
    return !v.paused && v.currentTime > 26;
  });
  assert.equal(await parent.locator("video").evaluate((v) => v.paused), true);
  assert.deepEqual(errors, []);
  console.log("Shared movie source streams to both players; play, pause, seek, sync and controller-only pass", {
    first, resumed,
  });
} finally {
  await browser.close();
  for (const client of app.wss.clients) client.terminate();
  await new Promise((resolve) => app.server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
