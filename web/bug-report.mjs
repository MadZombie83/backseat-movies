// Pure helpers for the in-app bug report. This module has no DOM access so the
// Node tests can import it directly. Only allowlisted, non-personal values are
// collected. Auto-collected free text passes through redact() before use.

export const APP_NAME = "Backseat Movies";
export const APP_VERSION = "1.0.17-preview";
export const APP_SLUG = "backseat-movies";
export const REPOSITORY = "MadZombie83/backseat-movies";
export const ISSUE_BODY_LIMIT = 6000;
export const MAX_NOTES_LENGTH = 2000;
export const MAX_ERROR_LENGTH = 200;
export const MAX_ERRORS = 5;

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IPV4_MAPPED_PATTERN = /(?:[0-9a-fA-F]{1,4}:){1,4}(?:\d{1,3}\.){3}\d{1,3}/g;
const IPV6_PATTERN =
  /(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4})*)?|:(?::[0-9a-fA-F]{1,4}){1,7})/g;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const WINDOWS_PATH_PATTERN =
  /(?:\b[A-Za-z]:[\\/]|\\\\[^\s\\]+\\?)[^\s"'<>|]*/g;
const HOME_PATH_PATTERN = /(^|[\s"'(=,:])~\/[^\s"'<>)]+/g;
const POSIX_PATH_PATTERN = /(^|[\s"'(=,:])\/(?:[^\s"'<>/]+\/)+[^\s"'<>)]*/g;
const TOKEN_PATTERN = /\b[A-Za-z0-9_-]{24,}\b/g;

const trimTo = (value, maxLength) =>
  value.length > maxLength ? value.slice(0, maxLength) : value;

// Replace emails, URLs, IP addresses, absolute paths and long token-like
// strings so auto-collected messages never carry private data.
export function redact(value) {
  let text = String(value ?? "");
  text = text.replace(URL_PATTERN, "[url]");
  text = text.replace(EMAIL_PATTERN, "[email]");
  text = text.replace(IPV4_MAPPED_PATTERN, "[ip]");
  text = text.replace(IPV6_PATTERN, "[ip]");
  text = text.replace(IPV4_PATTERN, "[ip]");
  text = text.replace(WINDOWS_PATH_PATTERN, "[path]");
  text = text.replace(HOME_PATH_PATTERN, "$1[path]");
  text = text.replace(POSIX_PATH_PATTERN, "$1[path]");
  text = text.replace(TOKEN_PATTERN, "[token]");
  return text;
}

export function redactLine(value, maxLength = MAX_ERROR_LENGTH) {
  const line = redact(String(value ?? "").replace(/\s+/g, " ").trim());
  return trimTo(line, maxLength);
}

// Keep the last few redacted error messages. Message only, never stacks.
export function createErrorLog(limit = MAX_ERRORS) {
  const max = Math.max(1, Number(limit) || MAX_ERRORS);
  const entries = [];
  return {
    add(value) {
      const line = redactLine(value, MAX_ERROR_LENGTH);
      if (!line) return;
      entries.push(line);
      while (entries.length > max) entries.shift();
    },
    list() {
      return entries.slice();
    },
  };
}

function detectStandalone(win, nav) {
  try {
    if (nav?.standalone === true) return true;
    return !!win?.matchMedia?.("(display-mode: standalone)")?.matches;
  } catch {
    return false;
  }
}

// Collect only allowlisted browser values. Unknown extra properties are ignored.
export function collectEnvironment({
  win = globalThis,
  nav = win?.navigator,
  now = new Date(),
} = {}) {
  const n = nav || {};
  const s = win?.screen || {};
  const screenWidth = Number(s.width) || 0;
  const screenHeight = Number(s.height) || 0;
  const viewWidth = Number(win?.innerWidth) || 0;
  const viewHeight = Number(win?.innerHeight) || 0;
  return {
    collectedAt: now.toISOString(),
    userAgent: redactLine(n.userAgent || "unknown"),
    platform: redactLine(n.platform || "unknown", 80),
    language: redactLine(n.language || "unknown", 40),
    online: typeof n.onLine === "boolean" ? n.onLine : null,
    standalone: detectStandalone(win, n),
    screen:
      screenWidth && screenHeight
        ? `${screenWidth}x${screenHeight}`
        : "unknown",
    viewport:
      viewWidth && viewHeight ? `${viewWidth}x${viewHeight}` : "unknown",
  };
}

const safeLabel = (value, fallback, maxLength = 40) =>
  redactLine(value || fallback, maxLength) || fallback;

// Build the structured report from allowlisted values only. Extra context keys
// and error fields are dropped.
export function collectDiagnostics({
  version = APP_VERSION,
  context = {},
  errors = [],
  env = {},
  now = new Date(),
} = {}) {
  const environment = {
    userAgent: redactLine(env.userAgent || "unknown"),
    platform: redactLine(env.platform || "unknown", 80),
    language: redactLine(env.language || "unknown", 40),
    online: typeof env.online === "boolean" ? env.online : null,
    standalone: env.standalone === true,
    screen: safeLabel(env.screen, "unknown", 24),
    viewport: safeLabel(env.viewport, "unknown", 24),
  };
  const presentation =
    context.desktop === true
      ? "desktop"
      : environment.standalone
        ? "pwa"
        : "browser";
  return {
    app: { name: APP_NAME, version: String(version) },
    collectedAt: now.toISOString(),
    environment,
    context: {
      presentation,
      view: safeLabel(context.view, "unknown", 40),
      playback: safeLabel(context.playback, "idle", 40),
      tvViewer: context.tvViewer === true,
    },
    recentErrors: (Array.isArray(errors) ? errors : [])
      .slice(-MAX_ERRORS)
      .map((error) => redactLine(error, MAX_ERROR_LENGTH))
      .filter(Boolean),
  };
}

const yesNo = (value) =>
  value === true ? "yes" : value === false ? "no" : "unknown";

export function formatDiagnostics(diagnostics) {
  const app = diagnostics?.app || {};
  const env = diagnostics?.environment || {};
  const context = diagnostics?.context || {};
  const errors = diagnostics?.recentErrors || [];
  const lines = [
    `${app.name || APP_NAME} ${app.version || APP_VERSION} bug report`,
    "",
    "== Environment ==",
    `Collected (UTC): ${diagnostics?.collectedAt || "unknown"}`,
    `Platform: ${context.presentation || "unknown"}`,
    `Browser: ${env.userAgent || "unknown"}`,
    `OS platform: ${env.platform || "unknown"}`,
    `Language: ${env.language || "unknown"}`,
    `Online: ${yesNo(env.online)}`,
    `Standalone: ${yesNo(env.standalone)}`,
    `Screen: ${env.screen || "unknown"}`,
    `Viewport: ${env.viewport || "unknown"}`,
    "",
    "== App state ==",
    `View: ${context.view || "unknown"}`,
    `Playback: ${context.playback || "idle"}`,
    `TV viewer: ${yesNo(context.tvViewer)}`,
    "",
    "== Recent errors ==",
  ];
  if (errors.length) lines.push(...errors.map((error) => `- ${error}`));
  else lines.push("(none)");
  return lines.join("\n");
}

export function formatReport(diagnostics, notes = "") {
  const cleanNotes = trimTo(
    String(notes ?? "").trim(),
    MAX_NOTES_LENGTH,
  );
  return `${formatDiagnostics(diagnostics)}\n\n== What happened (user notes) ==\n${cleanNotes || "(not provided)"}\n`;
}

export function issueTitle(notes = "", version = APP_VERSION) {
  const firstLine =
    String(notes ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || "";
  const short = firstLine.replace(/\s+/g, " ");
  if (!short) return `[Bug] Report from ${APP_NAME} ${version}`;
  return `[Bug] ${trimTo(short, 71)}${short.length > 71 ? "…" : ""}`;
}

export function buildIssueUrl({
  report = "",
  notes = "",
  version = APP_VERSION,
  repository = REPOSITORY,
  maxBodyLength = ISSUE_BODY_LIMIT,
} = {}) {
  const marker = "\n\n[Report truncated. Use Copy report for the full text.]";
  const limit = Math.max(marker.length, Number(maxBodyLength) || ISSUE_BODY_LIMIT);
  let body = String(report ?? "");
  if (body.length > limit) {
    body = body.slice(0, Math.max(0, limit - marker.length)).replace(/\s+$/, "") + marker;
  }
  const params = new URLSearchParams({
    title: issueTitle(notes, version),
    body,
  });
  return `https://github.com/${repository}/issues/new?${params.toString()}`;
}

export function buildFileName({
  version = APP_VERSION,
  slug = APP_SLUG,
  now = new Date(),
} = {}) {
  const stamp = now
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const safeVersion = String(version).replace(/[^A-Za-z0-9._-]+/g, "-");
  return `bug-report-${slug}-${safeVersion}-${stamp}.txt`;
}
