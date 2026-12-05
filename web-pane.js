// The window's side of a browser tab: the toolbar, and telling main where to draw the page.
// Loaded after renderer.js and uses its session and pane functions.

const webStates = new Map(); // session id -> function that applies a state from main

function createWebSession(url, restore) {
  const id = restore ? restore.id : window.pty.newId();
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, label, action) => {
    const node = element('button', '', text);
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.addEventListener('click', action);
    return node;
  };

  const host = element('div', 'file-host');
  const toolbar = element('div', 'file-toolbar web-toolbar');
  const back = button('←', 'Back (Alt+Left)', () => window.web.act(id, 'back'));
  const forward = button('→', 'Forward (Alt+Right)', () => window.web.act(id, 'forward'));
  const reload = button('↻', 'Reload (Ctrl+R)', () => window.web.act(id, 'reload'));
  const form = element('form', 'web-address');
  const address = element('input');
  address.spellcheck = false;
  address.placeholder = 'Web address or path to an .html file';
  address.setAttribute('aria-label', 'Address');
  form.append(address);
  const chrome = button('Open in Chrome', 'Open this page in Chrome', () => window.web.act(id, 'chrome'));
  back.disabled = forward.disabled = reload.disabled = chrome.disabled = true;
  toolbar.append(back, forward, reload, form, chrome);
  const notice = element('div', 'file-banner');
  notice.hidden = true;
  const body = element('div', 'web-body');
  host.append(toolbar, notice, body);

  const s = {
    id, kind: 'web', name: restore?.name || 'New tab', named: restore?.named || false, tint: restore?.tint,
    host, body, url: '', boundsKey: '',
    opened: true, exited: false, working: false, unseen: false, approval: false, lastOutputAt: 0,
    focus() {
      if (!s.url) { window.web.focusWindow(); address.focus(); return; }
      syncWebViews(); // The page must be showing before it can take the keyboard.
      window.web.focus(id);
    },
    focusAddress() { address.focus(); address.select(); },
    dispose() { webStates.delete(id); window.web.destroy(id); },
    release() { webStates.delete(id); },
    async flush() {},
  };

  function showNotice(text) {
    notice.textContent = text || '';
    notice.hidden = !text;
  }

  function apply(state) {
    s.url = state.url;
    if (document.activeElement !== address) address.value = shownAddress(state.url);
    back.disabled = !state.canGoBack;
    forward.disabled = !state.canGoForward;
    reload.disabled = chrome.disabled = !state.url;
    showNotice(state.error || (state.local ? 'Local page: scripts are off here. Use "Open in Chrome" if it needs them.' : ''));
    if (!s.named && state.url) renameInPlace(s, state.title || shownAddress(state.url).split(/[\\/]/).pop() || state.url);
  }

  async function go(text) {
    const result = await window.web.go(id, text);
    if (result.error) { showNotice(result.error); return; }
    s.url = result.url;
    address.value = shownAddress(result.url);
    address.blur();
    if (panes[focused] === id) s.focus();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); go(address.value); });
  // Keep Ctrl+O and Shift+Tab in the address box from reaching the app's shortcuts.
  address.addEventListener('keydown', (e) => { if (!(e.ctrlKey && e.shiftKey)) e.stopPropagation(); });
  address.addEventListener('focus', () => address.select());

  sessions.set(id, s);
  webStates.set(id, apply);
  window.web.attach(id).then((state) => {
    if (state?.url) apply(state);
    else if (url) go(url);
  });
  return s;
}

// A local page is easier to read (and copy) as a Windows path than as a file: address.
function shownAddress(url) {
  if (!url.startsWith('file:///')) return url;
  try { return decodeURIComponent(new URL(url).pathname.slice(1)).replace(/\//g, '\\'); } catch { return url; }
}

// Re-rendering would pull the keyboard away from the page, so change only the names on screen.
function renameInPlace(s, name) {
  s.name = name;
  for (const node of document.querySelectorAll(`.row[data-id="${s.id}"] .name, .pane[data-id="${s.id}"] .pane-title .name`)) {
    node.textContent = name;
  }
}

function openBrowserTab(url) {
  showInFocused(createWebSession(url).id);
}

// The page is drawn over the window, so it is hidden whenever something of ours must be on top of
// it (menus, settings) or must receive the mouse (dragging a session or a divider).
function syncWebViews() {
  const busy = document.body.matches('.dragging-session, .resizing-x, .resizing-y');
  const overlays = [sessionMenu, settingsEl.hidden ? null : settingsEl].filter(Boolean).map((el) => el.getBoundingClientRect());
  for (const s of sessions.values()) {
    if (s.kind !== 'web') continue;
    let rect = null;
    if (!busy && s.url && panes.includes(s.id) && s.body.isConnected) {
      const r = s.body.getBoundingClientRect();
      const covered = overlays.some((o) => o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top);
      if (!covered && r.width && r.height) rect = { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height},${window.devicePixelRatio},${s.url}` : 'hidden';
    if (key === s.boundsKey) continue;
    s.boundsKey = key;
    window.web.bounds(s.id, rect);
  }
}
(function watchWebViews() {
  syncWebViews();
  requestAnimationFrame(watchWebViews);
})();

window.web.onState((id, state) => webStates.get(id)?.(state));

window.web.onCommand((name, id, url) => {
  const s = sessions.get(id);
  if (!s) return;
  const i = panes.indexOf(id);
  if (i !== -1 && i !== focused) {
    focused = i;
    mainEl.querySelectorAll('.pane').forEach((p, j) => p.classList.toggle('focused', j === focused));
  }
  if (name === 'new-terminal') showInFocused(createSession().id);
  else if (name === 'new-browser') openBrowserTab();
  else if (name === 'new-tab') openBrowserTab(url);
  else if (name === 'close-pane') removePane(i);
  else if (name === 'close-tab') killSession(id);
  else if (name === 'focus-address') s.focusAddress();
});

document.getElementById('new-browser').addEventListener('click', () => openBrowserTab());
