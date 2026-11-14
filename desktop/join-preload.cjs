const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("backseatJoin", {
  findHosts: () => ipcRenderer.invoke("backseat:find-hosts"),
  connect: (address) => ipcRenderer.invoke("backseat:join-host", address),
});
