const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  if (location.hostname === "127.0.0.1") {
    contextBridge.exposeInMainWorld("backseatDesktop", {
      hostMovie: (room, share) => ipcRenderer.invoke("backseat:host-movie", room, share),
      joinHost: () => ipcRenderer.invoke("backseat:open-join"),
      plex: (room) => ipcRenderer.invoke("backseat:open-plex", room),
      addresses: () => ipcRenderer.invoke("backseat:addresses"),
    });
  }
  contextBridge.exposeInMainWorld("backseatTiming", {
    get: () => ipcRenderer.invoke("backseat:timing"),
    set: (value) => ipcRenderer.invoke("backseat:timing", value),
  });
}
