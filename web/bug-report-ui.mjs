// DOM wiring for the in-app bug report dialog. All report text is written with
// textContent or textarea value; nothing is rendered as HTML.

import {
  APP_VERSION,
  REPOSITORY,
  buildFileName,
  buildIssueUrl,
  collectDiagnostics,
  collectEnvironment,
  createErrorLog,
  formatDiagnostics,
  formatReport,
} from "./bug-report.mjs";

async function copyText(win, doc, text) {
  try {
    if (win.navigator?.clipboard?.writeText) {
      await win.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const area = doc.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.className = "sr-only";
    const host = doc.getElementById("bugDialog") || doc.body;
    host.appendChild(area);
    area.focus();
    area.select();
    const ok = doc.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function setupBugReport({
  win = globalThis.window,
  doc = globalThis.document,
  version = APP_VERSION,
  getContext = () => ({}),
} = {}) {
  const button = doc?.getElementById("reportBug");
  const dialog = doc?.getElementById("bugDialog");
  if (!button || !dialog) return null;
  const preview = doc.getElementById("bugPreview");
  const notes = doc.getElementById("bugNotes");
  const status = doc.getElementById("bugStatus");
  const copyButton = doc.getElementById("bugCopy");
  const downloadButton = doc.getElementById("bugDownload");
  const issueButton = doc.getElementById("bugIssue");
  const closeButton = doc.getElementById("bugClose");
  if (
    !preview ||
    !notes ||
    !status ||
    !copyButton ||
    !downloadButton ||
    !issueButton ||
    !closeButton
  )
    return null;

  const errors = createErrorLog(5);
  win.addEventListener("error", (event) => {
    errors.add(
      event?.message || event?.error?.message || "Script error",
    );
  });
  win.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    errors.add(
      reason?.message ||
        (typeof reason === "string" ? reason : "Unhandled rejection"),
    );
  });

  function build() {
    const now = new Date();
    const environment = collectEnvironment({
      win,
      nav: win.navigator,
      now,
    });
    const diagnostics = collectDiagnostics({
      version,
      context: getContext() || {},
      errors: errors.list(),
      env: environment,
      now,
    });
    return {
      diagnostics,
      report: formatReport(diagnostics, notes.value),
    };
  }

  function open() {
    status.textContent = "";
    preview.value = formatDiagnostics(build().diagnostics);
    if (!dialog.open) dialog.showModal();
    // showModal() focuses the read-only preview first, which selects the end
    // of the text and scrolls past the app and environment header. Start at
    // the top, then move focus to the notes field.
    preview.setSelectionRange(0, 0);
    preview.scrollTop = 0;
    notes.focus();
  }

  button.addEventListener("click", open);
  closeButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => button.focus());

  copyButton.addEventListener("click", async () => {
    const ok = await copyText(win, doc, build().report);
    status.textContent = ok
      ? "Copied the report to the clipboard."
      : "Could not copy automatically. Use Download report instead.";
  });

  downloadButton.addEventListener("click", () => {
    const { report } = build();
    const blob = new (win.Blob || Blob)([report], {
      type: "text/plain;charset=utf-8",
    });
    const url = (win.URL || URL).createObjectURL(blob);
    const link = doc.createElement("a");
    link.href = url;
    link.download = buildFileName({ version, now: new Date() });
    doc.body.appendChild(link);
    link.click();
    link.remove();
    win.setTimeout(() => (win.URL || URL).revokeObjectURL(url), 1000);
    status.textContent = `Downloaded ${link.download}.`;
  });

  issueButton.addEventListener("click", () => {
    const { report } = build();
    const url = buildIssueUrl({
      report,
      notes: notes.value,
      version,
      repository: REPOSITORY,
    });
    win.open(url, "_blank", "noopener,noreferrer");
    status.textContent =
      "Opened a GitHub issue draft in a new tab. Check it before you submit.";
  });

  return { open, build };
}
