// Renderer stays sandboxed. A narrow IPC capability prompts a native
// open-file dialog; the webpage cannot choose arbitrary filesystem paths.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("backseatDesktop", Object.freeze({
  shareMovie: () => ipcRenderer.invoke("backseat:share-movie"),
  openExternal: (url) => ipcRenderer.invoke("backseat:open-external", String(url)),
}));
