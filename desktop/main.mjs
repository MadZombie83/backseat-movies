import { advertiseHost, findHosts } from "./discovery.mjs";
import { createPlexAuth, plexClientId } from "./plex-auth.mjs";
import { plexDownloads } from "./plex.mjs";
import { rm, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { openSharedMovie, openSharedMovieFile } from "./src/shared-media.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { normalizeDelay } from "./public/sync.mjs";
import { join as joinPath } from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, safeStorage } from "electron";
import { networkInterfaces } from "node:os";
import { createApp } from "./src/server.mjs";
import { parseHostInvite } from "./host-address.mjs";
import { networkFolder } from "./network-share.mjs";

const PORT = Number(process.env.BACKSEAT_PORT || 8787);
const LOOPBACK = `http://127.0.0.1:${PORT}`;
let window;
let coordinator;
let localRooms;
let stopAdvertising;
let endLocalRoom;
let replaceLocalMovie;
let joinWindow;
let playerOrigin = LOOPBACK;
let joining = false;
let pendingMovie;
let choosingMovie = false;
let plexWindow;
let plexToken;
let helpWindow;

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
async function startCoordinator() {
  if (coordinator) return;
  if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535)
    throw new Error("BACKSEAT_PORT must be between 1024 and 65535");
  const { server, rooms, endRoom, replaceMovie } = createApp({
    sharedMoviePath: process.env.BACKSEAT_SHARED_MOVIE,
    takeLaunchMovie(token) {
      if (pendingMovie?.token !== token) return null;
      const { movie, expiresAt } = pendingMovie;
      pendingMovie = undefined;
      return Date.now() < expiresAt ? movie : null;
    },
  });
  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once("error", onError);
      server.listen(PORT, "0.0.0.0", () => {
        server.off("error", onError);
        resolve();
      });
    });
  } catch (error) {
    server.emit("close");
    throw error;
  }
  coordinator = server;
  localRooms = rooms;
  endLocalRoom = endRoom;
  replaceLocalMovie = replaceMovie;
  stopAdvertising = advertiseHost(() => [...rooms.values()].some((room) => room.members.get(room.host)?.peer) ? PORT : null);
}
async function showLocalPlayer() {
  await startCoordinator();
  playerOrigin = LOOPBACK;
  await window.loadURL(LOOPBACK);
  window.setTitle("Backseat Movies");
}
function openJoinDialog() {
  if (joinWindow && !joinWindow.isDestroyed()) {
    joinWindow.focus();
    return;
  }
  joinWindow = new BrowserWindow({
    parent: window,
    modal: true,
    width: 500,
    height: 460,
    resizable: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: joinPath(app.getAppPath(), "join-preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  joinWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  joinWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  joinWindow.webContents.on("will-redirect", (event) => event.preventDefault());
  joinWindow.on("closed", () => { joinWindow = undefined; });
  void joinWindow.loadFile(joinPath(app.getAppPath(), "join.html"));
}

ipcMain.handle("backseat:find-hosts", async (event) => {
  if (!joinWindow || event.sender !== joinWindow.webContents || event.senderFrame !== joinWindow.webContents.mainFrame)
    return [];
  return (await findHosts()).filter((address) => !localAddresses().includes(address));
});
ipcMain.handle("backseat:join-host", async (event, address) => {
  const prompt = joinWindow;
  if (!prompt || event.sender !== prompt.webContents || event.senderFrame !== prompt.webContents.mainFrame)
    return "Open Join another host from the Backseat Movies menu.";
  const invite = parseHostInvite(address);
  if (!invite) return "Enter the host’s private IPv4 address and port, or paste its room link.";
  const { origin, url } = invite;
  if (joining) return "A connection is already in progress.";
  joining = true;
  const previous = playerOrigin;
  playerOrigin = origin;
  let timer;
  try {
    await Promise.race([
      window.loadURL(url),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Connection timed out")), 8000); }),
    ]);
    window.setTitle(`Backseat Movies · Connected to ${origin}`);
    if (!prompt.isDestroyed()) prompt.close();
    return "";
  } catch {
    if (window && !window.isDestroyed()) {
      window.webContents.stop();
      playerOrigin = previous;
      if (previous !== LOOPBACK || coordinator) void window.loadURL(previous).catch(() => {});
      else void window.loadFile(joinPath(app.getAppPath(), "splash.html")).catch(() => {});
    }
    return "Could not reach that host. Check the address and connect both devices to the same network.";
  } finally {
    clearTimeout(timer);
    joining = false;
  }
});
function isLocalPlayer(event) {
  return event.sender === window?.webContents
    && event.senderFrame === window.webContents.mainFrame
    && new URL(event.senderFrame.url).origin === LOOPBACK
    && playerOrigin === LOOPBACK;
}
ipcMain.handle("backseat:addresses", (event) =>
  isLocalPlayer(event) ? localAddresses() : []);
ipcMain.handle("backseat:open-join", (event) => {
  if (isLocalPlayer(event)) openJoinDialog();
});
async function hostMovie(movie, room) {
  if (room) {
    replaceLocalMovie(room, movie);
    return;
  }
  const token = randomBytes(24).toString("hex");
  pendingMovie = { token, movie, expiresAt: Date.now() + 30000 };
  try {
    await window.loadURL(`${LOOPBACK}/?host=local#launch=${token}`);
  } catch (error) {
    if (pendingMovie?.token === token) pendingMovie = undefined;
    throw error;
  }
}
function plexCredentialPath() {
  return joinPath(app.getPath("userData"), "plex-session");
}

function secureStorageAvailable() {
  return safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");
}

function readPlexToken() {
  if (plexToken) return plexToken;
  try {
    if (secureStorageAvailable())
      plexToken = safeStorage.decryptString(readFileSync(plexCredentialPath()));
  } catch {
    // A locked keyring or a credential from a different profile cannot be used.
  }
  return plexToken;
}

function savePlexToken(token) {
  plexToken = token;
  try {
    if (!secureStorageAvailable()) return false;
    writeFileSync(plexCredentialPath(), safeStorage.encryptString(token), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

ipcMain.handle("backseat:open-plex", (event, room) => {
  if (!isLocalPlayer(event)) return;
  if (plexWindow && !plexWindow.isDestroyed()) return plexWindow.focus();
  const panel = new BrowserWindow({
    parent: window,
    modal: true,
    width: 620,
    height: 700,
    autoHideMenuBar: true,
    webPreferences: {
      preload: joinPath(app.getAppPath(), "plex-preload.cjs"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  plexWindow = panel;
  panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  panel.webContents.on("will-navigate", (navigation) => navigation.preventDefault());
  let client;
  let transfer;
  let signIn;
  let plexServers = [];
  const folder = joinPath(app.getPath("userData"), "plex-downloads");
  const handler = async (request, action, data = {}) => {
    if (request.sender !== panel.webContents || request.senderFrame !== panel.webContents.mainFrame)
      throw new Error("Open Plex from the Backseat Movies player.");
    if (action === "cancel") return transfer?.abort();
    if (transfer) throw new Error("Wait for the current download.");
    if (action === "signed-in") return !!readPlexToken();
    if (action === "sign-out") {
      if (signIn) throw new Error("Wait for Plex sign-in to finish.");
      await rm(plexCredentialPath(), { force: true });
      plexToken = client = undefined;
      plexServers = [];
      return;
    }
    if (action === "saved") return plexDownloads(folder);
    if (action === "cancel-sign-in") return signIn?.abort();
    if (action === "sign-in" || action === "restore") {
      const savedToken = action === "restore" ? readPlexToken() : undefined;
      if (action === "restore" && !savedToken) return { servers: [] };
      if (signIn) throw new Error("Plex sign-in is already in progress.");
      client = undefined;
      plexServers = [];
      const controller = new AbortController();
      signIn = controller;
      try {
        const clientId = plexClientId(joinPath(app.getPath("userData"), "plex-client-id"), readFileSync, writeFileSync);
        let remembered = true;
        plexServers = await createPlexAuth(clientId)((url) => shell.openExternal(url), controller.signal, {
          token: savedToken,
          onToken: (token) => { remembered = savePlexToken(token); },
        });
        return { remembered, servers: plexServers.map(({ title }, index) => ({ id: String(index), title })) };
      } catch (error) {
        if (controller.signal.aborted) throw new Error("Plex sign-in cancelled.");
        if (error.expired) {
          await rm(plexCredentialPath(), { force: true });
          plexToken = undefined;
          throw error;
        }
        if (error instanceof TypeError || error.name === "TimeoutError" || error.code)
          throw new Error("Could not complete Plex sign-in. Check internet access and try again.");
        throw error;
      } finally {
        signIn = undefined;
      }
    }
    if (action === "select-server") {
      client = undefined;
      const server = plexServers[data.server];
      if (!server?.clients) throw new Error("Choose a Plex server.");
      let failure;
      for (const connection of server.clients) {
        try {
          const libraries = await connection.libraries();
          client = connection;
          return libraries;
        } catch (error) {
          failure = error;
        }
      }
      throw failure;
    }
    if (action === "host" || action === "remove") {
      const movie = (await plexDownloads(folder)).find((entry) => entry.id === data.movie);
      if (!movie) throw new Error("Choose a downloaded movie.");
      const path = joinPath(folder, movie.id);
      if (action === "remove") {
        if (pendingMovie?.movie.path === path ||
            [...localRooms.values()].some((room) => room.movie?.path === path &&
              [...room.members.values()].some((member) => member.peer)))
          throw new Error("This movie is in use by a room.");
        try {
          await rm(path);
        } catch {
          throw new Error("Could not remove this download.");
        }
      } else {
        try {
          await hostMovie({ ...openSharedMovie(path), name: movie.title }, room);
          if (!panel.isDestroyed()) panel.close();
        } catch {
          throw new Error(room ? "Could not change the room movie. Check that the room and viewers are current." : "Could not host this downloaded movie.");
        }
      }
      return;
    }
    if (!client) throw new Error("Connect to Plex first.");
    if (action === "movies") return client.movies(data.library, data.offset);
    if (action === "stream") {
      const controller = new AbortController();
      transfer = controller;
      try {
        const movie = await client.streamMovie(data.movie, controller.signal);
        controller.signal.throwIfAborted();
        await hostMovie(movie, room);
        if (!panel.isDestroyed()) panel.close();
      } finally {
        transfer = undefined;
      }
      return;
    }
    if (action === "download") {
      const controller = new AbortController();
      transfer = controller;
      try {
        await client.download(data.movie, folder, controller.signal, (received, total) => {
          if (!panel.isDestroyed()) panel.webContents.send("backseat:plex-progress", received, total);
        });
      } catch (error) {
        if (controller.signal.aborted) throw new Error("Download cancelled.");
        if (error.code || error instanceof TypeError) throw new Error("Could not finish the download. Check storage and the Plex connection.");
        throw error;
      } finally {
        transfer = undefined;
      }
      return;
    }
    throw new Error("Unknown Plex action.");
  };
  ipcMain.handle("backseat:plex", handler);
  panel.on("closed", () => {
    signIn?.abort();
    transfer?.abort();
    ipcMain.removeHandler("backseat:plex");
    plexWindow = undefined;
  });
  void panel.loadFile(joinPath(app.getAppPath(), "plex.html"));
});
ipcMain.handle("backseat:host-movie", async (event, room, share) => {
  if (!isLocalPlayer(event) || choosingMovie) return "";
  choosingMovie = true;
  try {
    let defaultPath;
    if (share !== undefined) {
      try {
        defaultPath = await networkFolder(share);
        if (!(await stat(defaultPath)).isDirectory()) return "Enter the folder that contains your movies.";
      } catch (error) {
        return error.code ? "Could not open the share folder. Check the address and your access." : error.message;
      }
      if (window.isDestroyed() || !isLocalPlayer(event)) return "";
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: defaultPath ? "Choose a movie from the network share" : "Choose a movie to host",
      defaultPath,
      properties: ["openFile"],
      filters: [{ name: "Video files", extensions: ["mp4", "m4v", "webm", "mov", "mkv"] }],
    });
    if (canceled || window.isDestroyed() || !isLocalPlayer(event)) return "";
    const movie = await openSharedMovieFile(filePaths[0]);
    if (window.isDestroyed() || !isLocalPlayer(event)) return "";
    if (!movie) return "Choose a video file to host.";
    await hostMovie(movie, room);
    return "";
  } catch {
    return room ? "Could not change the room movie. Check that the file, room, and viewers are current." : "Could not open this movie. Check that the file or network share is reachable and readable.";
  } finally {
    choosingMovie = false;
  }
});
ipcMain.handle("backseat:timing", (event, value) => {
  if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame
      || new URL(event.senderFrame.url).origin !== playerOrigin) return null;
  const path = joinPath(app.getPath("userData"), "timing.json");
  if (value === undefined) {
    try {
      const saved = JSON.parse(readFileSync(path, "utf8"));
      return Number.isFinite(saved) ? normalizeDelay(saved) : null;
    } catch { return null; }
  }
  if (!Number.isFinite(value)) return null;
  writeFileSync(path, JSON.stringify(normalizeDelay(value)));
  return null;
});
function openHelp(topic = "") {
  if (helpWindow && !helpWindow.isDestroyed()) {
    if (topic) void helpWindow.loadFile(joinPath(app.getAppPath(), "public", "help.html"), { hash: topic });
    helpWindow.focus();
    return;
  }
  const guide = new BrowserWindow({
    parent: window,
    title: "Backseat Movies Help",
    width: 780,
    height: 720,
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  helpWindow = guide;
  guide.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  guide.webContents.on("will-navigate", (event) => event.preventDefault());
  guide.on("closed", () => { helpWindow = undefined; });
  void guide.loadFile(joinPath(app.getAppPath(), "public", "help.html"), { hash: topic });
}
async function openApp() {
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
      webSecurity: true,
      webviewTag: false,
      preload: joinPath(app.getAppPath(), "player-preload.cjs")
    }
  });
  // The main-frame and origin checks protect the local hosting IPC.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const restrictNavigation = (event) => {
    try {
      if (new URL(event.url).origin !== playerOrigin) event.preventDefault();
    } catch { event.preventDefault(); }
  };
  window.webContents.on("will-frame-navigate", restrictNavigation);
  window.webContents.on("will-redirect", restrictNavigation);
  const session = window.webContents.session;
  session.setPermissionRequestHandler((contents, permission, callback) =>
    callback(contents === window?.webContents && permission === "fullscreen"));
  session.setPermissionCheckHandler((contents, permission, origin) =>
    contents === window?.webContents && permission === "fullscreen" && origin === playerOrigin);
  await window.loadFile(joinPath(app.getAppPath(), "splash.html"));
  window.show();
  const urls = localAddresses();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "Backseat Movies",
      submenu: [
        { label: "Join another host…", accelerator: "CmdOrCtrl+J", click: openJoinDialog },
        { label: "Return to this computer", click: () => void showLocalPlayer().catch((error) =>
          dialog.showErrorBox("Could not open local host", error.message)) },
        { type: "separator" },
        { label: "Show tablet connection address", click: openAddressDialog },
        { label: "Copy first tablet address", enabled: urls.length > 0,
          click: () => { if (urls.length) clipboard.writeText(localAddresses()[0] || urls[0]); } },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    { label: "View", submenu: [ { role: "togglefullscreen" }, { role: "toggleDevTools" } ] },
    { label: "About", submenu: [
      { label: "Legal & Trademarks", click: () => openHelp("legal") }
    ] },
    { label: "Help", submenu: [
      { label: "Backseat Movies Help", accelerator: "F1", click: () => openHelp() }
    ] }
  ]));
  try {
    await showLocalPlayer();
  } catch (error) {
    await dialog.showMessageBox(window, {
      type: "warning",
      message: "This computer could not start its local room host.",
      detail: `${error.message}\nYou can still join another host from the Backseat Movies menu.`,
    });
    openJoinDialog();
  }
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window) { if (window.isMinimized()) window.restore(); window.focus(); }
  });
  app.whenReady().then(async () => {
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
  app.on("before-quit", () => { stopAdvertising?.();
    if (localRooms) for (const room of localRooms.values()) endLocalRoom(room);
    coordinator?.close(); });
}
