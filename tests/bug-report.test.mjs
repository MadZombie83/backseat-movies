import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_VERSION,
  ISSUE_BODY_LIMIT,
  MAX_NOTES_LENGTH,
  buildFileName,
  buildIssueUrl,
  collectDiagnostics,
  collectEnvironment,
  createErrorLog,
  formatDiagnostics,
  formatReport,
  issueTitle,
  redact,
  redactLine,
} from "../web/bug-report.mjs";

test("redact removes emails, URLs, IP addresses, paths and tokens", () => {
  const text =
    "Failed for user@example.com at https://example.com/room?code=123456 from 192.168.1.20 and 2001:db8::1 " +
    "in C:\\Users\\Sam\\Movies\\film.mkv and /home/sam/Movies/film.mkv and ~/Music/track.mp3 " +
    "token abcdefghijklmnopqrstuvwxyz0123456789";
  const out = redact(text);
  assert.equal(out.includes("user@example.com"), false);
  assert.equal(out.includes("example.com"), false);
  assert.equal(out.includes("192.168.1.20"), false);
  assert.equal(out.includes("2001:db8::1"), false);
  assert.equal(out.includes("Sam"), false);
  assert.equal(out.includes("/home/sam"), false);
  assert.equal(out.includes("~/Music"), false);
  assert.equal(out.includes("abcdefghijklmnopqrstuvwxyz0123456789"), false);
  assert.match(out, /\[email\]/);
  assert.match(out, /\[url\]/);
  assert.match(out, /\[ip\]/);
  assert.match(out, /\[path\]/);
  assert.match(out, /\[token\]/);
});

test("redact keeps ordinary text and times intact", () => {
  const text = "Playback paused at 12:34:56 after 3 seconds";
  assert.equal(redact(text), text);
  const once = redact("mail a@b.co and /tmp/data/file.txt");
  assert.equal(redact(once), once);
});

test("redactLine collapses whitespace, redacts and caps the length", () => {
  const line = redactLine(`  a@b.co\n${"long message ".repeat(40)}  `);
  assert.equal(line.includes("a@b.co"), false);
  assert.equal(line.length, 200);
  assert.equal(redactLine("x".repeat(300)), "[token]");
});

test("error log keeps only the last five redacted messages", () => {
  const log = createErrorLog(5);
  for (let i = 1; i <= 7; i++) log.add(`error ${i} for user${i}@example.com`);
  log.add("   ");
  const list = log.list();
  assert.equal(list.length, 5);
  assert.deepEqual(
    list.map((entry) => entry.split(" ")[1]),
    ["3", "4", "5", "6", "7"],
  );
  assert.ok(list.every((entry) => !entry.includes("@example.com")));
});

test("collectEnvironment keeps only allowlisted values", () => {
  const env = collectEnvironment({
    win: {
      screen: { width: 1440, height: 900 },
      innerWidth: 1024,
      innerHeight: 768,
      matchMedia: () => ({ matches: true }),
      secret: "do not collect",
    },
    nav: {
      userAgent: "Mozilla/5.0 Test Browser",
      platform: "Linux x86_64",
      language: "en-GB",
      onLine: true,
      cookieEnabled: true,
    },
    now: new Date("2026-12-22T00:30:00.000Z"),
  });
  assert.deepEqual(Object.keys(env).sort(), [
    "collectedAt",
    "language",
    "online",
    "platform",
    "screen",
    "standalone",
    "userAgent",
    "viewport",
  ]);
  assert.equal(env.collectedAt, "2026-12-22T00:30:00.000Z");
  assert.equal(env.standalone, true);
  assert.equal(env.screen, "1440x900");
  assert.equal(env.viewport, "1024x768");
  assert.equal(env.cookieEnabled, undefined);
  assert.equal(env.secret, undefined);
});

test("collectDiagnostics drops unknown context keys and sets platform context", () => {
  const now = new Date("2026-12-22T00:31:00.000Z");
  const env = collectEnvironment({
    win: { screen: { width: 800, height: 600 }, innerWidth: 800, innerHeight: 600 },
    nav: { onLine: false },
    now,
  });
  const desktop = collectDiagnostics({
    context: {
      desktop: true,
      view: "room (host)",
      playback: "playing",
      roomCode: "123456",
      roomName: "Living room",
    },
    errors: ["long message ".repeat(40), "user@example.com"],
    env: { ...env, secret: "hidden" },
    now,
  });
  assert.equal(desktop.context.presentation, "desktop");
  assert.equal(desktop.context.view, "room (host)");
  assert.equal(desktop.context.playback, "playing");
  assert.equal(desktop.context.roomCode, undefined);
  assert.equal(desktop.context.roomName, undefined);
  assert.equal(desktop.environment.secret, undefined);
  assert.equal(desktop.recentErrors.length, 2);
  assert.equal(desktop.recentErrors[0].length, 200);
  assert.equal(desktop.recentErrors[1], "[email]");

  const pwa = collectDiagnostics({
    context: { desktop: false },
    env: { ...env, standalone: true },
    now,
  });
  assert.equal(pwa.context.presentation, "pwa");
  const browser = collectDiagnostics({ context: {}, env: env, now });
  assert.equal(browser.context.presentation, "browser");
});

test("formatReport shows diagnostics in the preview and appends user notes", () => {
  const now = new Date("2026-12-22T00:32:00.000Z");
  const env = collectEnvironment({
    win: { screen: { width: 1280, height: 720 }, innerWidth: 1000, innerHeight: 700 },
    nav: { userAgent: "Test UA", platform: "Linux", language: "en", onLine: true },
    now,
  });
  const diagnostics = collectDiagnostics({
    context: { view: "lobby", playback: "idle" },
    errors: ["Network error for a@b.co"],
    env,
    now,
  });
  const preview = formatDiagnostics(diagnostics);
  assert.match(preview, /Backseat Movies 1\.0\.17-preview bug report/);
  assert.match(preview, /View: lobby/);
  assert.match(preview, /- Network error for \[email\]/);
  assert.equal(preview.includes("user notes"), false);

  const report = formatReport(diagnostics, "  Steps: open room, press play  ");
  assert.match(report, /== What happened \(user notes\) ==\nSteps: open room, press play\n$/);
  assert.match(formatReport(diagnostics, "   "), /\(not provided\)/);
  const longNotes = "n".repeat(MAX_NOTES_LENGTH + 50);
  const capped = formatReport(diagnostics, longNotes);
  assert.equal(capped.includes("n".repeat(MAX_NOTES_LENGTH + 1)), false);
});

test("issueTitle uses the first notes line and caps it", () => {
  assert.equal(
    issueTitle("", APP_VERSION),
    `[Bug] Report from Backseat Movies ${APP_VERSION}`,
  );
  assert.equal(issueTitle("\n  Playback stops  \nmore detail"), "[Bug] Playback stops");
  const long = issueTitle("a".repeat(100));
  assert.equal(long.length, "[Bug] ".length + 72);
  assert.ok(long.endsWith("…"));
});

test("buildIssueUrl uses GitHub issue prefill and keeps the body under 6000 chars", () => {
  const report = `Report\n${"line\n".repeat(1500)}`;
  const url = buildIssueUrl({
    report,
    notes: "Playback stops",
    version: APP_VERSION,
  });
  assert.ok(url.startsWith("https://github.com/MadZombie83/backseat-movies/issues/new?"));
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("title"), "[Bug] Playback stops");
  const body = parsed.searchParams.get("body");
  assert.ok(body.length <= ISSUE_BODY_LIMIT);
  assert.match(body, /\[Report truncated\. Use Copy report for the full text\.\]$/);

  const short = buildIssueUrl({ report: "short report", notes: "" });
  assert.equal(new URL(short).searchParams.get("body"), "short report");
});

test("buildFileName uses the app slug, version and UTC timestamp", () => {
  const name = buildFileName({
    version: "1.0.17-preview",
    now: new Date("2026-12-22T04:05:06.000Z"),
  });
  assert.equal(name, "bug-report-backseat-movies-1.0.17-preview-20261222-040506.txt");
});
