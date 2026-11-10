import { join as joinPath } from "node:path";
import { app, BrowserWindow, clipboard, dialog, Menu, ipcMain, shell } from "electron";
import { networkInterfaces } from "node:os";
import { createApp } from "./src/server.mjs";

const PORT = Number(process.env.BACKSEAT_PORT || 8787);
const LOOPBACK = `http://127.0.0.1:${PORT}`;
let window;
let coordinator;
let setSharedMovie;

function localAddresses() {
  const urls = new Set();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (!entry.internal && entry.family === "IPv4")
        urls.add(`http://${entry.address}:${PORT}`);
    }
  }
  return [...urls].sort();
}
function openAddressDialog() {
  const urls = localAddresses();
  const message = urls.length
    ? urls.join("\n")
    : "No LAN IPv4 address found. Connect the computer and tablets to the same private Wi-Fi network.";
  dialog.showMessageBox(window, {
    type: "info",
    title: "Connect your tablets",
    message: "Open one of these addresses on each tablet:",
    detail: `${message}\n\nUse a trusted private Wi-Fi/hotspot. No router port forwarding.`,
    buttons: ["OK"],
  });
}
async function shareMovieWithPicker() {
  const selected = await dialog.showOpenDialog(window, {
    title: "Share Movie with Backseat Movies",
    properties: ["openFile"],
    filters: [
      { name: "Video files", extensions: ["mp4", "m4v", "mov", "webm", "mkv"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (selected.canceled || !selected.filePaths.length) return null;
  try {
    const result = setSharedMovie(selected.filePaths[0]);
    return result;
  } catch (error) {
    await dialog.showMessageBox(window, {
      type: "error", title: "Cannot share movie",
      message: error.message,
    });
    throw error;
  }
}
async function openApp() {
  const backend = createApp();
  const { server } = backend;
  setSharedMovie = backend.setSharedMovie;
  coordinator = server;
  await new Promise((resolve, reject) => {
    const onError = (error) => { server.off("listening", onListening); reject(error); };
    const onListening = () => { server.off("error", onError); resolve(); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(PORT, "0.0.0.0");
  });
  window = new BrowserWindow({
    width: 1080,
    height: 820,
    minWidth: 650,
    minHeight: 550,
    show: false,
    title: "Backseat Movies",
    icon: joinPath(app.getAppPath(), "assets", "icon.png"),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: joinPath(app.getAppPath(), "preload.cjs"),
      webSecurity: true,
      webviewTag: false,
      // A minimized window must keep decoding and syncing like a visible one.
      backgroundThrottling: false
    }
  });
  // Renderer has no Node access. The only privileged API is a user-triggered
  // native file picker, checked against this window and loopback origin.
  ipcMain.handle("backseat:share-movie", async (event) => {
    const origin = (() => { try { return new URL(event.senderFrame.url).origin; }
      catch { return null; } })();
    if (event.sender !== window.webContents || origin !== LOOPBACK)
      throw new Error("Untrusted movie sharing request");
    return shareMovieWithPicker();
  });
  ipcMain.handle("backseat:open-external", async (event, rawUrl) => {
    const origin = (() => { try { return new URL(event.senderFrame.url).origin; }
      catch { return null; } })();
    if (event.sender !== window.webContents || origin !== LOOPBACK)
      throw new Error("Untrusted external link request");
    const url = new URL(String(rawUrl));
    if (url.protocol !== "https:" ||
        !["plex.tv", "app.plex.tv", "www.plex.tv"].includes(url.hostname))
      throw new Error("External link is not a Plex sign-in URL");
    await shell.openExternal(url.href);
  });
  // The renderer always loads the packaged local player; do not expose Node.
  // This is not a general-purpose browser and cannot navigate to websites.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== LOOPBACK) event.preventDefault();
    } catch { event.preventDefault(); }
  });
  // Show the locked branding briefly while the local player finishes opening.
  await window.loadFile(joinPath(app.getAppPath(), "splash.html"));
  window.show();
  await new Promise(resolve => setTimeout(resolve, 450));
  await window.loadURL(LOOPBACK);
  const urls = localAddresses();
  if (urls.length) window.setTitle(`Backseat Movies · Tablets: ${urls[0]}`);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "Backseat Movies",
      submenu: [
        { label: "Share Movie…", click: shareMovieWithPicker },
        { label: "Show tablet connection address", click: openAddressDialog },
        { label: "Copy first tablet address", enabled: urls.length > 0,
          click: () => { if (urls.length) clipboard.writeText(localAddresses()[0] || urls[0]); } },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    { label: "View", submenu: [ { role: "togglefullscreen" }, { role: "toggleDevTools" } ] }
  ]));
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window) { if (window.isMinimized()) window.restore(); window.focus(); }
  });
  app.whenReady().then(async () => {
    if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535)
      throw new Error("BACKSEAT_PORT must be between 1024 and 65535");
    try {
      await openApp();
    } catch (error) {
      dialog.showErrorBox(
        "Backseat Movies could not start",
        `Cannot start local coordinator on port ${PORT}: ${error.message}\n\nClose another running copy or free the port and restart.`,
      );
      app.quit();
    }
  });
  app.on("activate", () => { if (window && !window.isDestroyed()) window.show(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("before-quit", () => { coordinator?.close(); });
}
