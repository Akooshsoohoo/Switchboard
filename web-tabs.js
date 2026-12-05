// Browser tabs. Like the shells, each page lives here in the main process and a window only displays
// it, so re-arranging panes never reloads it and it can move to another window.
// The window sends where its pane is, and the page is drawn on top of that rectangle.
const { BrowserWindow, WebContentsView, ipcMain } = require('electron');
const { webUrl, addressUrl, localPage } = require('./link-url');
const { PARTITION, prepareSession, openInChrome } = require('./link-window');

const tabs = new Map(); // session id -> { owner, view, local, url, error, shown, newWindow }

function send(tab, channel, ...args) {
  if (tab.owner && !tab.owner.isDestroyed()) tab.owner.webContents.send(channel, ...args);
}

function stateOf(tab) {
  const page = tab.view?.webContents;
  if (!page || page.isDestroyed()) return { url: '', title: '', canGoBack: false, canGoForward: false, local: false, error: '' };
  return {
    url: page.getURL() || tab.url,
    title: page.getTitle(),
    canGoBack: page.navigationHistory.canGoBack(),
    canGoForward: page.navigationHistory.canGoForward(),
    local: tab.local,
    error: tab.error,
  };
}

function dropView(tab) {
  const { view } = tab;
  if (!view) return;
  tab.view = null;
  if (tab.owner && !tab.owner.isDestroyed()) tab.owner.contentView.removeChildView(view);
  if (!view.webContents.isDestroyed()) view.webContents.close();
}

// A local page gets a view with scripts off: Electron lets a file: page read your other files,
// so a downloaded .html must not be able to run code here. Websites get a normal view.
function viewFor(id, tab, local) {
  if (tab.view && tab.local === local) return tab.view;
  const bounds = tab.view?.getBounds();
  dropView(tab);
  prepareSession();
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, javascript: !local } });
  view.setBackgroundColor('#ffffff');
  view.setVisible(tab.shown);
  if (bounds) view.setBounds(bounds);
  tab.view = view;
  tab.local = local;
  tab.owner.contentView.addChildView(view);
  const page = view.webContents;

  const report = () => {
    if (tab.view === view && !page.isDestroyed()) send(tab, 'web:state', id, stateOf(tab));
  };
  for (const name of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-stop-loading']) page.on(name, report);
  page.on('did-start-navigation', (details) => { if (details.isMainFrame) tab.error = ''; });
  page.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 is a load that another one replaced.
    tab.error = `Could not load this page (${description || code}).`;
    report();
  });

  // Websites may only go to websites. A local page may also go to another local page.
  const guard = (event, target) => {
    if (webUrl(target)) {
      if (!tab.local) return;
      event.preventDefault();
      load(id, tab, webUrl(target));
    } else if (!tab.local || !localPage(target)) event.preventDefault();
  };
  page.on('will-navigate', guard);
  page.on('will-redirect', guard);
  page.setWindowOpenHandler(({ url }) => {
    const next = webUrl(url);
    if (next) send(tab, 'web:command', 'new-tab', id, next);
    return { action: 'deny' };
  });
  page.on('focus', () => send(tab, 'web:command', 'focused', id));
  page.on('before-input-event', (event, input) => handleKeys(id, tab, event, input));
  return view;
}

function load(id, tab, url) {
  const view = viewFor(id, tab, url.startsWith('file:'));
  tab.url = url;
  tab.error = '';
  view.webContents.loadURL(url).catch(() => { /* did-fail-load reports it. */ });
}

// Keys pressed while the page has focus never reach the window, so pass on the ones that matter.
function handleKeys(id, tab, event, input) {
  if (input.type !== 'keyDown' || input.meta) return;
  const page = tab.view.webContents;
  const key = input.key.toLowerCase();
  const ctrl = input.control && !input.alt;
  // Focus goes to the window first, so the pane it selects next can take the keyboard.
  const command = (name) => () => { tab.owner.webContents.focus(); send(tab, 'web:command', name, id); };
  let action = null;
  if (ctrl && input.shift) {
    if (key === 't') action = command('new-terminal');
    else if (key === 'b') action = command('new-browser');
    else if (key === 'w') action = command('close-pane');
    else if (key === 'n') action = () => tab.newWindow();
  } else if (ctrl && key === 'w') action = command('close-tab');
  else if (ctrl && key === 'l') action = command('focus-address');
  else if ((ctrl && key === 'r') || key === 'f5') action = () => page.reload();
  else if (input.alt && key === 'arrowleft') action = () => page.navigationHistory.goBack();
  else if (input.alt && key === 'arrowright') action = () => page.navigationHistory.goForward();
  else if (ctrl && (key === '=' || key === '+')) action = () => page.setZoomLevel(Math.min(5, page.getZoomLevel() + 0.5));
  else if (ctrl && key === '-') action = () => page.setZoomLevel(Math.max(-3, page.getZoomLevel() - 0.5));
  else if (ctrl && key === '0') action = () => page.setZoomLevel(0);
  if (!action) return;
  event.preventDefault();
  action();
}

// The tab, only if the window asking is the one showing it.
function owned(e, id) {
  const tab = tabs.get(id);
  return tab && tab.owner === BrowserWindow.fromWebContents(e.sender) ? tab : null;
}

function registerWebTabs({ newWindow }) {
  // Opening a tab, or picking one up after it moved here from another window.
  ipcMain.handle('web:attach', (e, id) => {
    const owner = BrowserWindow.fromWebContents(e.sender);
    if (!tabs.has(id)) tabs.set(id, { owner, view: null, local: false, url: '', error: '', shown: false, newWindow });
    const tab = owned(e, id);
    return tab ? stateOf(tab) : null;
  });
  ipcMain.handle('web:go', (e, id, text) => {
    const tab = owned(e, id);
    if (!tab) return { error: 'That tab is gone.' };
    const url = addressUrl(text);
    if (!url) return { error: 'Type a web address, or the full path of an .html file.' };
    load(id, tab, url);
    return { url };
  });
  ipcMain.on('web:act', (e, id, action) => {
    const tab = owned(e, id);
    const page = tab?.view?.webContents;
    if (!page) return;
    if (action === 'back') page.navigationHistory.goBack();
    else if (action === 'forward') page.navigationHistory.goForward();
    else if (action === 'reload') page.reload();
    else if (action === 'chrome') {
      // Only the address this tab is already showing: a website, or a local .html page.
      const url = webUrl(page.getURL()) || localPage(page.getURL());
      if (url) openInChrome(url);
    }
  });
  ipcMain.on('web:bounds', (e, id, rect) => {
    const tab = owned(e, id);
    if (!tab?.view) return;
    if (rect) {
      const zoom = e.sender.getZoomFactor();
      tab.view.setBounds({
        x: Math.round(rect.x * zoom), y: Math.round(rect.y * zoom),
        width: Math.round(rect.width * zoom), height: Math.round(rect.height * zoom),
      });
    }
    tab.shown = Boolean(rect);
    tab.view.setVisible(tab.shown);
  });
  ipcMain.on('web:focus', (e, id) => owned(e, id)?.view?.webContents.focus());
  ipcMain.on('web:focusWindow', (e) => e.sender.focus());
  ipcMain.on('web:destroy', (e, id) => {
    const tab = owned(e, id);
    if (!tab) return;
    dropView(tab);
    tabs.delete(id);
  });
}

function moveWebTab(id, to) {
  const tab = tabs.get(id);
  if (!tab) return;
  if (tab.view) {
    tab.shown = false;
    tab.view.setVisible(false); // The new window says where to draw it.
    if (!tab.owner.isDestroyed()) tab.owner.contentView.removeChildView(tab.view);
    to.contentView.addChildView(tab.view);
  }
  tab.owner = to;
}

function closeWebTabs(owner) {
  for (const [id, tab] of [...tabs]) {
    if (tab.owner !== owner) continue;
    dropView(tab);
    tabs.delete(id);
  }
}

// For the tests.
const viewOf = (id) => tabs.get(id)?.view || null;
const isShown = (id) => Boolean(tabs.get(id)?.shown);

module.exports = { registerWebTabs, moveWebTab, closeWebTabs, viewOf, isShown };
