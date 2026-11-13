const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("backseatJoin", {
  connect: (address) => ipcRenderer.invoke("backseat:join-host", address),
});
