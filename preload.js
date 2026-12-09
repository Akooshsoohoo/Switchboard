const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('preferences', {
  setAppearance: (mode) => ipcRenderer.send('preferences:appearance', mode),
});

// Moving a session between windows. Main coordinates; each window only reports and reacts.
let releaseHandler = null;
ipcRenderer.on('session:release', async (_e, token, id) => {
  let snapshot = null;
  try { snapshot = releaseHandler ? await releaseHandler(id) : null; } catch { /* Answer null so the move is refused. */ }
  ipcRenderer.send(`reply:${token}`, snapshot);
});
contextBridge.exposeInMainWorld('sessionMove', {
  dragBegin: (id, kind) => ipcRenderer.send('drag:begin', id, kind),
  dragEnd: () => ipcRenderer.send('drag:end'),
  onDragState: (cb) => ipcRenderer.on('drag:state', (_e, drag) => cb(drag)),
  take: (id) => ipcRenderer.invoke('session:take', id),
  onRelease: (cb) => { releaseHandler = cb; },
});

// Main asks what is still open before it closes a window.
let closeQueryHandler = null;
ipcRenderer.on('close:query', async (_e, token) => {
  let open = null;
  try { open = closeQueryHandler ? await closeQueryHandler() : null; } catch { /* Answer null so main counts the shells itself. */ }
  ipcRenderer.send(`reply:${token}`, open);
});
contextBridge.exposeInMainWorld('windowClose', {
  onQuery: (cb) => { closeQueryHandler = cb; },
});

// What the window remembers for next time. `claim` returns the saved contents for this window, once.
contextBridge.exposeInMainWorld('workspace', {
  claim: () => ipcRenderer.invoke('workspace:claim'),
  update: (snapshot) => ipcRenderer.send('workspace:update', snapshot),
  setEnabled: (on) => ipcRenderer.invoke('workspace:setEnabled', on),
  onEnabled: (cb) => ipcRenderer.on('workspace:enabled', (_e, on) => cb(on)),
});

contextBridge.exposeInMainWorld('pty', {
  newId: () => ipcRenderer.sendSync('session:newId'),
  create: (id, cols, rows, cwd) => ipcRenderer.send('pty:create', id, cols, rows, cwd),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  kill: (id) => ipcRenderer.send('pty:kill', id),
  onData: (cb) => ipcRenderer.on('pty:data', (_e, id, data) => cb(id, data)),
  onExit: (cb) => ipcRenderer.on('pty:exit', (_e, id) => cb(id)),
});

contextBridge.exposeInMainWorld('projects', {
  list: () => ipcRenderer.invoke('projects:list'),
  add: () => ipcRenderer.invoke('projects:add'),
  remove: (id) => ipcRenderer.invoke('projects:remove', id),
  reorder: (ids) => ipcRenderer.invoke('projects:reorder', ids),
  setColor: (id, color) => ipcRenderer.invoke('projects:color', id, color),
});

contextBridge.exposeInMainWorld('files', {
  open: () => ipcRenderer.invoke('files:open'),
  openPath: (file) => ipcRenderer.invoke('files:openPath', file),
  read: (file) => ipcRenderer.invoke('files:read', file),
  reveal: (file) => ipcRenderer.send('files:reveal', file),
  openExternal: (file) => ipcRenderer.invoke('files:openExternal', file),
  stat: (file) => ipcRenderer.invoke('files:stat', file),
  saveDraft: (file, text, origText) => ipcRenderer.invoke('files:saveDraft', file, text, origText),
  discardDraft: (file) => ipcRenderer.invoke('files:discardDraft', file),
});

contextBridge.exposeInMainWorld('shellOpen', {
  // Paths sent from Explorer's "Open with". Call once the handler is set up.
  onOpen: (cb) => { ipcRenderer.on('external:open', (_e, item) => cb(item)); ipcRenderer.send('external:ready'); },
});

contextBridge.exposeInMainWorld('links', {
  open: (url, where) => ipcRenderer.send('links:open', url, where),
});

contextBridge.exposeInMainWorld('web', {
  attach: (id) => ipcRenderer.invoke('web:attach', id),
  go: (id, text) => ipcRenderer.invoke('web:go', id, text),
  act: (id, action) => ipcRenderer.send('web:act', id, action),
  bounds: (id, rect) => ipcRenderer.send('web:bounds', id, rect),
  focus: (id) => ipcRenderer.send('web:focus', id),
  focusWindow: () => ipcRenderer.send('web:focusWindow'),
  destroy: (id) => ipcRenderer.send('web:destroy', id),
  onState: (cb) => ipcRenderer.on('web:state', (_e, id, state) => cb(id, state)),
  onCommand: (cb) => ipcRenderer.on('web:command', (_e, name, id, url) => cb(name, id, url)),
});

contextBridge.exposeInMainWorld('notify', {
  show: (id, title, body) => ipcRenderer.send('notify:show', id, title, body),
  onOpen: (cb) => ipcRenderer.on('notify:open', (_e, id) => cb(id)),
});

contextBridge.exposeInMainWorld('clip', {
  read: () => ipcRenderer.invoke('clip:read'),
  write: (text) => ipcRenderer.send('clip:write', text),
});
