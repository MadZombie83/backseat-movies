const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("plex", {
  request: (action, data) => ipcRenderer.invoke("backseat:plex", action, data),
  progress: (callback) =>
    ipcRenderer.on("backseat:plex-progress", (_, received, total) =>
      callback(received, total),
    ),
});
