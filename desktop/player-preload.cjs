const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("backseatTiming", {
    get: () => ipcRenderer.invoke("backseat:timing"),
    set: (value) => ipcRenderer.invoke("backseat:timing", value),
  });
}
