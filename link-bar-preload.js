// Only the toolbar of a link window gets this. The website below it gets nothing.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('linkBar', {
  act: (action, value) => ipcRenderer.send('link:action', action, value),
  onState: (cb) => ipcRenderer.on('link:state', (_e, state) => cb(state)),
  onFocusAddress: (cb) => ipcRenderer.on('link:focusAddress', () => cb()),
});
