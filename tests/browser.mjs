import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createApp } from "../server/server.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const dir = mkdtempSync(join(tmpdir(), "backseat-test-"));
const movie = join(dir, "movie.mp4");
const shared = process.argv.includes("--shared");
execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc=size=640x360:rate=24",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440",
  "-t",
  "30",
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  movie,
]);
writeFileSync(
  join(dir, "subtitles.vtt"),
  "WEBVTT\n\n00:00.000 --> 00:20.000\nTogether on every screen\n",
);
const app = createApp({ sharedMoviePath: shared ? movie : undefined });
await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
});
const errors = [];
const contexts = [];
const pages = [];
try {
  for (let i = 0; i < 2; i++) {
    const ctx = await browser.newContext({
      viewport: { width: 1024, height: 600 },
    });
    // One client exercises the unsupported-wake-lock fallback without changing
    // the browser security model or granting a real system permission.
    if (i === 1)
      await ctx.addInitScript(() =>
        Object.defineProperty(navigator, "wakeLock", { value: undefined }),
      );
    contexts.push(ctx);
    const page = await ctx.newPage();
    pages.push(page);
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${app.server.address().port}`);
    if (!shared) {
      await page.locator("#file").setInputFiles(movie);
      await page.waitForFunction(
        () => document.querySelector("video").duration > 0,
      );
    }
  }
  if (!shared)
    for (const page of pages)
      assert.match(
        await page.locator("#movieTime").textContent(),
        /00:00:00\.000 \/ 00:00:30\.000/,
      );
  // Exercise the real vendored video fallback with the native API absent.
  // This is API feature simulation, not proof of physical power management.
  const fallbackContext = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Linux; Android 9; KFMAWI) AppleWebKit/537.36 Chrome/100.0.0.0 Safari/537.36",
  });
  try {
    await fallbackContext.addInitScript(() => {
      delete Object.getPrototypeOf(navigator).wakeLock;
      delete navigator.wakeLock;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        if (this.title === "No Sleep") window.__helperVideo = this;
        return play.apply(this, args);
      };
    });
    const c = await fallbackContext.newPage();
    c.setDefaultTimeout(12000);
    c.on("pageerror", (e) => errors.push(e.message));
    await c.goto(`http://127.0.0.1:${app.server.address().port}`);
    await c.locator("#playbackOptions summary").click();
    assert.equal(await c.locator("#wakeFallback").isVisible(), true);
    await c.locator("#wakeFallback").click();
    assert.match(
      await c.locator("#wakeStatus").textContent(),
      /prepare this screen first/,
    );
    await c.locator("#file").setInputFiles(movie);
    await c.waitForFunction(() => document.querySelector("video").duration > 0);
    await c.locator("#roomDetails summary").click();
    await c.locator("#create").click();
    await c.waitForFunction(
      () => document.querySelector("#players").children.length === 1,
    );
    if (shared)
      await c.waitForFunction(
        () =>
          document.querySelector("video").currentSrc.includes("/stream/") &&
          document.querySelector("video").duration > 0,
      );
    await c.locator("#prepare").click();
    await c.locator("#wakeFallback").click();
    await c.waitForFunction(() =>
      document
        .querySelector("#wakeStatus")
        .textContent.includes("helper is running"),
    );
    await c.locator("#play").click();
    await c.waitForFunction(
      () =>
        document.querySelector("#video").currentTime > 1 &&
        window.__helperVideo?.currentTime > 0 &&
        !window.__helperVideo.paused,
    );
    await c.locator("#fullscreen").click();
    await c.waitForFunction(() => document.fullscreenElement?.id === "screen");
    assert.equal(await c.locator("#movieTime").isVisible(), true);
    await c.locator("#exitFullscreen").click();
    await c.locator("#keepAwake").uncheck();
    await c.waitForFunction(() => window.__helperVideo.paused);
    await c.locator("#keepAwake").check();
    await c.waitForFunction(() => !window.__helperVideo.paused);
    console.log(
      "Real NoSleep video fallback starts alongside movie, stops/restarts on opt-out, and fullscreen clock is visible",
    );
  } finally {
    await fallbackContext.close();
  }
  console.log("Files loaded");
  const [a, b] = pages;
  await b.locator("#playbackOptions summary").click();
  assert.match(await b.locator("#wakeStatus").textContent(), /unavailable/);
  await b.locator("#fullscreen").click();
  await b.waitForFunction(() => document.fullscreenElement?.id === "screen");
  assert.equal(await b.locator("#movieToggle").isVisible(), false);
  await b.locator("#exitFullscreen").click();
  await b.waitForFunction(() => document.fullscreenElement === null);
  await b.locator("#keepAwake").uncheck();
  assert.equal(
    await b.locator("#wakeStatus").textContent(),
    "Screen wake lock is off.",
  );
  await b.locator("#keepAwake").check();
  console.log(
    "Real browser fullscreen enter/exit and unsupported wake-lock fallback passed",
  );

  await a.locator("#roomDetails summary").click();
  await a.locator("#create").click();
  await a.waitForFunction(
    () => document.querySelector("#code").value.length === 6,
  );
  await b.locator("#code").fill(await a.locator("#code").inputValue());
  await b.locator("#join").click();
  await b.waitForFunction(
    () => document.querySelector("#players").children.length === 2,
  );
  console.log("Paired");
  if (shared) {
    for (const page of pages) {
      await page.waitForFunction(
        () =>
          document.querySelector("video").currentSrc.includes("/stream/") &&
          document.querySelector("video").duration > 0,
      );
      assert.equal(await page.locator("#file").inputValue(), "");
      assert.match(
        await page.locator("#media").textContent(),
        /Streaming: movie.mp4/,
      );
    }
  }
  await b.setViewportSize({ width: 390, height: 740 });
  assert.equal(await a.locator("#play").isDisabled(), true);
  const setupFits = await b.locator(".setup").evaluate((setup) => {
    const { bottom } = setup.getBoundingClientRect();
    return (
      bottom <= innerHeight &&
      document.documentElement.scrollWidth <= innerWidth
    );
  });
  assert.equal(
    setupFits,
    true,
    "Mobile setup and its actions fit above playback",
  );
  for (const p of pages) await p.locator("#prepare").click();
  await a.waitForFunction(
    () => document.querySelector("#readiness").textContent === "2 of 2 ready",
  );
  assert.equal(await b.locator("#play").isVisible(), false);
  assert.equal(await b.locator("#setupPanel").getAttribute("open"), null);
  assert.equal(await b.locator("#seek").isVisible(), false);
  console.log("Prepared and viewer setup collapsed");
  await a.waitForFunction(() =>
    [...document.querySelectorAll("#players li")].every((x) =>
      x.textContent.includes(" · ready"),
    ),
  );
  await a.locator("#play").click();
  console.log("Play requested");
  for (const p of pages)
    await p.waitForFunction(
      () =>
        !document.querySelector("video").paused &&
        document.querySelector("video").currentTime > 1,
    );
  await new Promise((r) => setTimeout(r, 2000));
  const times = await Promise.all(
    pages.map((p) =>
      p
        .locator("video")
        .evaluate((v) => ({ time: v.currentTime, paused: v.paused })),
    ),
  );
  assert.ok(
    times.every((x) => !x.paused),
    JSON.stringify(times),
  );
  assert.ok(
    Math.abs(times[0].time - times[1].time) < 0.5,
    JSON.stringify(times),
  );
  console.log(
    shared
      ? "Two-browser shared playback passed:"
      : "Two-browser local playback passed:",
    times,
  );
  await a.locator("#fullscreen").click();
  await a.waitForFunction(() => document.fullscreenElement?.id === "screen");
  await a.locator("#movieToggle").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  await a.locator("#movieToggle").click();
  for (const page of pages)
    await page.waitForFunction(() => !document.querySelector("video").paused);
  await a.locator("#movieOverlay").waitFor({ state: "hidden" });
  await a.locator("#screen").click({ position: { x: 30, y: 30 } });
  await a.locator("#movieOverlay").waitFor({ state: "visible" });
  await a.locator("#movieToggle").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  const pausedAt = await a.locator("video").evaluate((v) => v.currentTime);
  await a.locator("#movieForward").click();
  await b.waitForFunction(
    (target) =>
      Math.abs(document.querySelector("video").currentTime - target) < 0.05,
    pausedAt + 10,
  );
  await a.locator("#movieRewind").click();
  await b.waitForFunction(
    (target) =>
      Math.abs(document.querySelector("video").currentTime - target) < 0.05,
    pausedAt,
  );
  await a.locator("#movieToggle").click();
  await a.waitForFunction(() => !document.querySelector("video").paused);
  await a.locator("#exitFullscreen").click();
  await a.waitForFunction(() => document.fullscreenElement === null);
  console.log("Parent fullscreen controls coordinate both screens");
  await a.locator("#playbackOptions summary").click();
  await a.locator("#viewerPause").check();
  await b.locator("#screen").click({ position: { x: 30, y: 30 } });
  await b.locator("#movieToggle").waitFor({ state: "visible" });
  assert.equal(await b.locator("#movieToggle").textContent(), "Pause");
  assert.equal(await b.locator("#movieForward").isVisible(), false);
  await b.locator("#movieToggle").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  assert.equal(await b.locator("#movieToggle").isVisible(), false);
  await a.locator("#viewerPause").uncheck();
  await a.locator("#play").click();
  await b.waitForFunction(() => !document.querySelector("video").paused);
  assert.equal(await b.locator("#movieToggle").isVisible(), false);
  console.log("Parent can grant and revoke viewer pause");

  assert.equal(await b.locator("#prepare").isDisabled(), true);
  assert.equal(await b.locator("video").evaluate((v) => v.paused), false);
  await a.getByText("Fine-tune this screen", { exact: true }).click();
  await a.locator("#timing").fill("250");
  await a.locator("#timing").dispatchEvent("input");
  assert.equal(await a.locator("#timingValue").textContent(), "250 ms later");
  assert.equal(
    await b.locator("#timingValue").textContent(),
    "No timing adjustment",
  );
  // A streamed seek can take longer than a local seek. Measure playheads
  // after both are playing and the calibrated target has settled.
  let calibrated;
  const calibrationDeadline = Date.now() + 6000;
  do {
    calibrated = await Promise.all(
      pages.map((p) =>
        p.locator("video").evaluate((v) => ({
          time: v.currentTime,
          playing: !v.paused && !v.seeking && v.readyState >= 3,
        })),
      ),
    );
    if (
      calibrated.every((v) => v.playing) &&
      Math.abs(calibrated[1].time - calibrated[0].time - 0.25) < 0.15
    )
      break;
    await new Promise((r) => setTimeout(r, 200));
  } while (Date.now() < calibrationDeadline);
  assert.ok(
    calibrated.every((v) => v.playing) &&
      Math.abs(calibrated[1].time - calibrated[0].time - 0.25) < 0.15,
    JSON.stringify(calibrated),
  );
  await a.locator("#pause").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  const pausedCalibration = await Promise.all(
    pages.map((p) => p.locator("video").evaluate((v) => v.currentTime)),
  );
  assert.ok(
    Math.abs(pausedCalibration[1] - pausedCalibration[0] - 0.25) < 0.05,
    JSON.stringify(pausedCalibration),
  );
  await a.locator("#position").fill("8");
  await a.locator("#seek").click();
  await a.waitForFunction(
    () => Math.abs(document.querySelector("video").currentTime - 7.75) < 0.03,
  );
  await b.waitForFunction(
    () => Math.abs(document.querySelector("video").currentTime - 8) < 0.03,
  );
  await a.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => !document.querySelector("video").paused);
  await a.locator("#timingReset").click();
  assert.equal(
    await a.locator("#timingValue").textContent(),
    "No timing adjustment",
  );
  await a.locator("#later").click();
  assert.equal(await a.locator("#timingValue").textContent(), "5 ms later");
  await a.locator("#earlier").click();
  assert.equal(
    await a.locator("#timingValue").textContent(),
    "No timing adjustment",
  );
  console.log(
    "Per-screen calibration, parent pause/resume, reset and 5 ms nudges passed",
  );
  await b.locator("video").evaluate((v) => {
    v.currentTime = Math.max(0, v.currentTime - 2);
  });
  await new Promise((r) => setTimeout(r, 1800));
  const recovered = await Promise.all(
    pages.map((p) => p.locator("video").evaluate((v) => v.currentTime)),
  );
  assert.ok(
    Math.abs(recovered[0] - recovered[1]) < 0.65,
    JSON.stringify(recovered),
  );
  console.log("Induced drift corrected:", recovered);
  await a.locator("#pause").click();
  for (const p of pages)
    await p.waitForFunction(() => document.querySelector("video").paused);
  await a.locator("#position").fill("10");
  await a.locator("#seek").click();
  for (const p of pages)
    await p.waitForFunction(
      () => Math.abs(document.querySelector("video").currentTime - 10) < 0.2,
    );
  for (const page of pages)
    await page.waitForFunction(() =>
      document
        .querySelector("#movieTime")
        .textContent.startsWith("00:00:10.000 /"),
    );
  // A pause that supersedes an outstanding play must preserve preparation.
  await b.locator("video").evaluate((video) => {
    const play = video.play.bind(video);
    video.play = async () => {
      video.dataset.pendingPlay = "yes";
      await new Promise((r) => setTimeout(r, 500));
      video.play = play;
      video.dataset.pendingPlay = "finished";
      throw new DOMException("Interrupted by a newer pause", "AbortError");
    };
  });
  await a.locator("#play").click();
  await b.waitForFunction(
    () => document.querySelector("video").dataset.pendingPlay === "yes",
  );
  await a.locator("#pause").click();
  await b.waitForFunction(
    () => document.querySelector("video").dataset.pendingPlay === "finished",
  );
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(
    (await a.locator("#players").innerText())
      .split("\n")
      .filter(Boolean)
      .every((line) => line.includes(" · ready")),
  );
  await a.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => !document.querySelector("video").paused);
  await a.locator("#pause").click();
  for (const page of pages)
    await page.waitForFunction(() => document.querySelector("video").paused);
  console.log(
    "Interrupted play and ordinary pause/resume preserve preparation",
  );
  // Genuine autoplay permission denial still needs a local gesture.
  await b.locator("video").evaluate((video) => {
    const play = video.play.bind(video);
    video.play = () => {
      video.play = play;
      return Promise.reject(
        new DOMException("User gesture required", "NotAllowedError"),
      );
    };
  });
  await a.locator("#play").click();
  await b.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Tap Prepare"),
  );
  await a.waitForFunction(() =>
    document
      .querySelector("#players")
      .textContent.includes("not ready"),
  );
  await b.locator("#prepare").click();
  await a.waitForFunction(() =>
    [...document.querySelectorAll("#players li")].every((li) =>
      li.textContent.includes(" · ready"),
    ),
  );
  console.log("Genuine autoplay denial still requires preparation");
  await b.locator("#volume").fill("0.3");
  await b.locator("#volume").dispatchEvent("input");
  assert.equal(await b.locator("video").evaluate((v) => v.volume), 0.3);
  assert.equal(await a.locator("video").evaluate((v) => v.volume), 1);
  await b.locator("#subs").setInputFiles(join(dir, "subtitles.vtt"));
  await b.waitForFunction(
    () => document.querySelector("video").textTracks[0]?.cues?.length === 1,
  );
  await a.locator("#play").click();
  await b.waitForFunction(() => !document.querySelector("video").paused);
  await b.getByText("Connection checks", { exact: true }).click();
  await b.locator("#buffer").click();
  for (const p of pages)
    await p.waitForFunction(() => document.querySelector("video").paused);
  await a.waitForFunction(() =>
    [...document.querySelectorAll("#players li")].every((li) =>
      li.textContent.includes(" · ready"),
    ),
  );
  await a.locator("#play").click();
  for (const page of pages)
    await page.waitForFunction(() => !document.querySelector("video").paused);
  await a.locator("#pause").click();
  console.log(
    "Pause, seek, per-screen volume/subtitles, buffer-all and readiness recovery passed",
  );
  await a.getByText("Connection checks", { exact: true }).click();
  await a.locator("#rtc").click();
  await a.waitForFunction(() =>
    document
      .querySelector("#rtcStatus")
      .textContent.includes("round trip passed"),
  );
  console.log("WebRTC signaling + direct data channel round trip passed");
  await contexts[1].setOffline(true);
  await a.waitForFunction(
    () =>
      document.querySelector("#players").textContent.includes("disconnected"),
    {},
    { timeout: 15000 },
  );
  await contexts[1].setOffline(false);
  await b.waitForFunction(
    () => document.querySelector("#status").textContent.includes("joined"),
    {},
    { timeout: 15000 },
  );
  assert.equal(await b.locator("#players li").count(), 2);
  console.log("Disconnect pause and rejoin passed");
  await a.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await a.locator("#later").click();
  await a.reload();
  assert.equal(await a.locator("#timingValue").textContent(), "5 ms later");
  await a.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await contexts[0].setOffline(true);
  await a.reload();
  assert.equal(await a.locator("h1").textContent(), "Backseat Movies");
  console.log("Offline shell reload passed (localhost secure context)");
  await contexts[0].setOffline(false);
  if (process.env.SCREENSHOT_PATH)
    await a.screenshot({ path: process.env.SCREENSHOT_PATH, fullPage: true });
  assert.deepEqual(errors, []);
  console.log("Browser errors:", errors);
} catch (e) {
  console.log(
    "Failure UI:",
    await Promise.all(pages.map((p) => p.locator("body").innerText())),
  );
  throw e;
} finally {
  await browser.close();
  for (const ws of app.wss.clients) ws.terminate();
  await new Promise((r) => app.server.close(r));
  rmSync(dir, { recursive: true, force: true });
}
