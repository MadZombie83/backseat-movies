const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  if (location.hostname === "127.0.0.1") {
    contextBridge.exposeInMainWorld("backseatDesktop", {
      hostMovie: () => ipcRenderer.invoke("backseat:host-movie"),
      joinHost: () => ipcRenderer.invoke("backseat:open-join"),
      plex: () => ipcRenderer.invoke("backseat:open-plex"),
      addresses: () => ipcRenderer.invoke("backseat:addresses"),
    });
  }
  contextBridge.exposeInMainWorld("backseatTiming", {
    get: () => ipcRenderer.invoke("backseat:timing"),
    set: (value) => ipcRenderer.invoke("backseat:timing", value),
  });
}
