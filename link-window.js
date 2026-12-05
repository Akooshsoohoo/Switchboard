// Opening a web link: either in Chrome, or in a small Switchboard browser window.
// The window is two web pages stacked: our own toolbar (link-bar.html) and, below it, the website.
// The website gets no preload and no Node access, so it cannot reach the shells.
const { BrowserWindow, WebContentsView, ipcMain, session, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { webUrl, typedUrl } = require('./link-url');

const BAR_HEIGHT = 44;
const PARTITION = 'persist:links'; // its own cookies and logins, kept between runs
const linkWindows = new Map(); // window -> the view showing the website

function chromePath() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
  return roots.filter(Boolean)
    .map((root) => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find((file) => fs.existsSync(file)) || null;
}

// Falls back to the default browser when Chrome is not installed.
function openInChrome(url) {
  const chrome = chromePath();
  if (!chrome) {
    shell.openExternal(url);
    return;
  }
  const child = spawn(chrome, [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => shell.openExternal(url));
  child.unref();
}

let sessionReady = false;
function prepareSession() {
  if (sessionReady) return;
  sessionReady = true;
  // Electron grants permissions (camera, location, notifications...) unless told otherwise.
  const links = session.fromPartition(PARTITION);
  links.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  links.setPermissionCheckHandler(() => false);
}

function handleKeys(w, view, event, input) {
  if (input.type !== 'keyDown') return;
  const page = view.webContents;
  const key = input.key.toLowerCase();
  const ctrl = input.control && !input.alt && !input.meta;
  let action = null;
  if (ctrl && key === 'w') action = () => w.close();
  else if ((ctrl && key === 'r') || key === 'f5') action = () => page.reload();
  else if (ctrl && key === 'l') action = () => { w.webContents.focus(); w.webContents.send('link:focusAddress'); };
  else if (input.alt && key === 'arrowleft') action = () => page.navigationHistory.goBack();
  else if (input.alt && key === 'arrowright') action = () => page.navigationHistory.goForward();
  else if (ctrl && (key === '=' || key === '+')) action = () => page.setZoomLevel(Math.min(5, page.getZoomLevel() + 0.5));
  else if (ctrl && key === '-') action = () => page.setZoomLevel(Math.max(-3, page.getZoomLevel() - 0.5));
  else if (ctrl && key === '0') action = () => page.setZoomLevel(0);
  if (!action) return;
  event.preventDefault();
  action();
}

function openLinkWindow(url, from) {
  prepareSession();
  const bounds = { width: 1100, height: 800 };
  if (from && !from.isDestroyed()) {
    const { x, y } = from.getBounds();
    Object.assign(bounds, { x: x + 48, y: y + 48 });
  }
  const w = new BrowserWindow({
    ...bounds,
    minWidth: 480,
    minHeight: 320,
    icon: path.join(__dirname, 'assets', 'switchboard.ico'),
    title: url,
    webPreferences: { preload: path.join(__dirname, 'link-bar-preload.js') },
  });
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true } });
  linkWindows.set(w, view);
  w.contentView.addChildView(view);
  const page = view.webContents;

  const layout = () => {
    const { width, height } = w.getContentBounds();
    view.setBounds({ x: 0, y: BAR_HEIGHT, width, height: Math.max(0, height - BAR_HEIGHT) });
  };
  w.on('resize', layout);
  layout();

  const report = () => {
    if (w.isDestroyed() || page.isDestroyed()) return;
    w.setTitle(page.getTitle() || page.getURL() || url);
    w.webContents.send('link:state', {
      url: page.getURL() || url,
      canGoBack: page.navigationHistory.canGoBack(),
      canGoForward: page.navigationHistory.canGoForward(),
    });
  };
  for (const name of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-stop-loading']) page.on(name, report);
  w.on('page-title-updated', (event) => event.preventDefault()); // the title is the website's, not the toolbar's
  w.webContents.on('did-finish-load', report);

  // A page may only go to other web pages, and its pop-ups become link windows too.
  const guard = (event, target) => { if (!webUrl(target)) event.preventDefault(); };
  page.on('will-navigate', guard);
  page.on('will-redirect', guard);
  page.setWindowOpenHandler(({ url: target }) => {
    const next = webUrl(target);
    if (next) openLinkWindow(next, w);
    return { action: 'deny' };
  });

  page.on('before-input-event', (event, input) => handleKeys(w, view, event, input));
  w.webContents.on('before-input-event', (event, input) => handleKeys(w, view, event, input));
  w.on('closed', () => {
    linkWindows.delete(w);
    if (!page.isDestroyed()) page.close();
  });

  w.loadFile(path.join(__dirname, 'link-bar.html'));
  page.loadURL(url).catch(() => { /* Chromium shows its own error page. */ });
}

ipcMain.on('link:action', (e, action, value) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const page = linkWindows.get(w)?.webContents;
  if (!page) return;
  if (action === 'back') page.navigationHistory.goBack();
  else if (action === 'forward') page.navigationHistory.goForward();
  else if (action === 'reload') page.reload();
  else if (action === 'chrome') {
    const url = webUrl(page.getURL());
    if (url) openInChrome(url);
  } else if (action === 'go') {
    const url = typedUrl(value);
    if (url) page.loadURL(url).catch(() => { /* Chromium shows its own error page. */ });
  }
});

function openLink(text, where, from) {
  const url = webUrl(text);
  if (!url) return;
  if (where === 'window') openLinkWindow(url, from);
  else openInChrome(url);
}

function closeLinkWindows() {
  for (const w of [...linkWindows.keys()]) w.destroy();
}

module.exports = { openLink, closeLinkWindows, openInChrome, prepareSession, PARTITION };
