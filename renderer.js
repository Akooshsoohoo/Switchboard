// Output within this long counts as "working"; quieter than this means "waiting for you".
const WORKING_WINDOW_MS = 3000;
// Output right after a keystroke or resize is just echo/redraw, not the agent doing work.
const KEY_QUIET_MS = 300;
const RESIZE_QUIET_MS = 600;

const sessions = new Map(); // id -> session
let panes = []; // visible session ids in layout order
let layout = null; // session leaf, or { axis, ratio, first, second }
let focused = 0; // index into panes
let draggedId = null;
let externalDrag = null; // a session being dragged in from another window: { id, kind }
let dropTarget = null;
let lastTerminalId = null; // the terminal pane the user last used, where file panes send draft paths

const listEl = document.getElementById('session-list');
const mainEl = document.getElementById('main');
let appearance = 'light';
try { appearance = localStorage.getItem('appearance') === 'dark' ? 'dark' : 'light'; } catch { /* Use light when storage is unavailable. */ }

function terminalTheme(tint) {
  return window.SwitchboardAppearance.terminalTheme(appearance, tint);
}

function statusClass(s) { return window.SwitchboardStatus.statusClass(s); }
function statusText(s) { return window.SwitchboardStatus.statusText(s); }

// A file pane has no terminal; focus whichever input the session owns.
function focusSession(s) {
  if (!s) return;
  if (s.kind === 'web') s.focus();
  else if (s.kind === 'file') (s.textarea || s.host).focus();
  else s.term.focus();
}

function updateSessionIndicators(s) {
  if (!s.term) return;
  const row = listEl.querySelector(`.row[data-id="${s.id}"]`);
  if (!row) return;
  row.classList.remove('working', 'waiting', 'approval', 'exited');
  row.classList.add(statusClass(s));
  row.classList.toggle('unseen', s.unseen);
  row.setAttribute('aria-label', `${s.name}, ${statusText(s)}`);
  row.querySelector('.status').textContent = statusText(s);
  const dot = row.querySelector('.dot');
  dot.title = statusText(s);
  dot.setAttribute('aria-label', statusText(s));
}

const TINTS = [
  { name: 'Default', accent: null },
  { name: 'Blue', accent: '#6ba5ed' },
  { name: 'Green', accent: '#70bb93' },
  { name: 'Purple', accent: '#b399e5' },
  { name: 'Rose', accent: '#df93ac' },
  { name: 'Amber', accent: '#d9b36c' },
];
let sessionMenu = null;

function applyTint(element, s) {
  const tint = TINTS.find((t) => t.name === s.tint) || TINTS[0];
  if (tint.accent) {
    element.style.setProperty('--session-accent', tint.accent);
    element.style.setProperty('--session-tint', terminalTheme(tint.name).background);
  }
}

function setSessionTint(id, tint) {
  const s = sessions.get(id);
  if (!s) return;
  s.tint = tint.name;
  if (s.term) {
    s.term.options.theme = terminalTheme(tint.name);
    s.host.style.background = s.term.options.theme.background;
  }
  renderSidebar();
  const pane = mainEl.querySelector(`.pane[data-id="${id}"]`);
  if (pane) {
    pane.style.removeProperty('--session-accent');
    pane.style.removeProperty('--session-tint');
    applyTint(pane, s);
  }
}

function closeSessionMenu(restoreFocus = false) {
  if (!sessionMenu) return;
  sessionMenu.remove();
  sessionMenu = null;
  if (restoreFocus) focusSession(sessions.get(panes[focused]));
}

function showSessionMenu(e, id) {
  const s = sessions.get(id);
  if (!s) return;
  e.preventDefault();
  closeSessionMenu();
  const menu = document.createElement('div');
  sessionMenu = menu;
  menu.className = 'session-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `${s.name} options`);
  const heading = document.createElement('div');
  heading.className = 'menu-heading';
  heading.textContent = 'Color tint';
  menu.append(heading);
  function item(label, action, tint) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', tint ? 'menuitemradio' : 'menuitem');
    if (tint) {
      button.setAttribute('aria-checked', String((s.tint || 'Default') === tint.name));
      const swatch = document.createElement('span');
      swatch.className = 'tint-swatch';
      swatch.style.background = tint.accent || '#8a8d96';
      button.append(swatch);
    }
    button.append(document.createTextNode(label));
    button.addEventListener('click', () => { closeSessionMenu(); action(); });
    menu.append(button);
  }
  for (const tint of TINTS) item(tint.name, () => {
    setSessionTint(id, tint);
    focusSession(sessions.get(panes[focused]));
  }, tint);
  const divider = document.createElement('div');
  divider.className = 'menu-separator';
  menu.append(divider);
  item('Rename', () => {
    const name = listEl.querySelector(`.row[data-id="${id}"] .name`);
    if (name && sessions.has(id)) startRename(name, id);
  });
  if (!panes.includes(id)) item('Open beside', () => addPane(id));
  else item('Close pane', () => removePane(panes.indexOf(id)));
  item(s.kind === 'web' ? 'Close tab' : s.kind === 'file' ? 'Close file' : 'Kill session', () => killSession(id));
  menu.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { closeSessionMenu(true); return; }
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - rect.height - 4))}px`;
  menu.querySelector('button').focus();
}

document.addEventListener('pointerdown', (e) => {
  if (sessionMenu && !sessionMenu.contains(e.target) && !e.target.closest('#layouts')) closeSessionMenu();
}, true);
document.addEventListener('contextmenu', (e) => {
  const target = e.target.closest('.row, .pane-title');
  if (target && !e.target.closest('input')) {
    showSessionMenu(e, Number((target.closest('[data-id]')).dataset.id));
  } else closeSessionMenu();
});
// A terminal scrolls by itself while an agent prints; that must not shut an open menu.
document.addEventListener('scroll', (e) => { if (!e.target.closest?.('.term-host')) closeSessionMenu(); }, true);
window.addEventListener('blur', () => closeSessionMenu());
window.addEventListener('resize', () => closeSessionMenu());

// ---------- links ----------

// Read at click time, so a change made in another window applies here too (they share storage).
function linkTarget() {
  try { return localStorage.getItem('linkTarget') === 'window' ? 'window' : 'chrome'; } catch { return 'chrome'; }
}

// Shift+click opens the link the other way from the setting.
function openLink(event, url) {
  // xterm activates links on any button; right-click is copy/paste here.
  if (event.button !== 0) return;
  const preferred = linkTarget();
  const other = preferred === 'chrome' ? 'window' : 'chrome';
  window.links.open(url, event.shiftKey ? other : preferred);
}

// Right-click on a link in a terminal: every way of opening it, and copy.
function showLinkMenu(e, s, url) {
  closeSessionMenu();
  const menu = document.createElement('div');
  sessionMenu = menu;
  menu.className = 'session-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Link options');
  const heading = document.createElement('div');
  heading.className = 'menu-heading link-heading';
  heading.textContent = url;
  heading.title = url;
  menu.append(heading);
  function item(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.textContent = label;
    button.addEventListener('click', () => {
      closeSessionMenu();
      action();
      focusSession(sessions.get(panes[focused]));
    });
    menu.append(button);
  }
  function separator() {
    const divider = document.createElement('div');
    divider.className = 'menu-separator';
    menu.append(divider);
  }
  // A tab takes the place of the terminal that was clicked; the terminal keeps running.
  const openTab = (edge) => placeSession(createWebSession(url).id, panes.includes(s.id) ? s.id : null, edge);
  item('Open in tab', () => openTab('center'));
  item('Open in tab to the right', () => openTab('right'));
  item('Open in Switchboard window', () => window.links.open(url, 'window'));
  item('Open in Chrome', () => window.links.open(url, 'chrome'));
  separator();
  item('Copy link', () => window.clip.write(url));
  if (s.term.hasSelection()) item('Copy selected text', () => copySelection(s));
  item('Paste', () => window.clip.read().then((text) => text && s.term.paste(text)));
  menu.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { closeSessionMenu(true); return; }
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - rect.height - 4))}px`;
  menu.querySelector('button').focus();
}

// ---------- sessions ----------

// `restore` is a session arriving from another window: it keeps its id, name, tint and agent info,
// and its recent output is replayed into the new terminal. The shell itself is already running.
// `saved` is a terminal remembered from the last run: a fresh shell that starts in the same folder.
function createSession(project, restore, saved) {
  const id = restore ? restore.id : window.pty.newId();
  // A terminal opened from a project starts in that project's color.
  const tint = restore ? restore.tint : saved ? saved.tint : project?.color;
  const term = new Terminal({
    fontFamily: 'Cascadia Mono, Consolas, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    overviewRulerWidth: 8,
    allowProposedApi: true, // registerDecoration, used for the prompt ticks
    theme: terminalTheme(tint),
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  const search = new SearchAddon.SearchAddon();
  term.loadAddon(search);

  const host = document.createElement('div');
  host.className = 'term-host';
  // Plain addresses in the output, and links a program labels itself (their text can differ from
  // the address, so hovering shows where they really go).
  // The link under the mouse is also remembered, so a right-click can offer a menu for it.
  const hover = (_event, url) => { host.title = url; host.dataset.link = url; };
  const leave = () => { host.removeAttribute('title'); delete host.dataset.link; };
  term.loadAddon(new WebLinksAddon.WebLinksAddon(openLink, { hover, leave }));
  term.options.linkHandler = { activate: openLink, hover, leave };
  if (tint) host.style.background = term.options.theme.background;

  const s = {
    id,
    name: restore?.name || saved?.name || project?.name || `term-${id}`,
    // A terminal follows its folder until it is renamed by hand or opened from a project preset.
    named: restore ? !!restore.named : saved ? !!saved.named : !!project,
    tint,
    cwd: restore ? restore.cwd : saved?.cwd || project?.cwd, // kept up to date by the prompt, saved for next start
    term,
    fit,
    host,
    opened: false,
    lastOutputAt: 0,
    quietUntil: 0,
    working: false,
    unseen: false,
    exited: false,
    approval: false,
    approvalOutput: '',
    agent: restore?.agent ?? null,
    model: restore?.model ?? null,
    metadataOutput: restore ? restore.buffer.slice(-8000) : "",
  };
  sessions.set(id, s);
  attachFindBar(s, search);
  // Ticks on the scrollbar at each prompt you sent, so a long chat is easy to navigate.
  SwitchboardPromptTicks.attach(term, '#4c8dff');
  if (restore) {
    term.write(restore.buffer, () => checkQuestion(s));
    if (restore.exited) {
      s.exited = true;
      term.write('\r\n[process exited]\r\n');
    }
  }

  term.onData((data) => {
    if (/[\r\n\x03\x1b]/.test(data) && !/^\x1b\[[A-D]$/.test(data)) {
      s.approval = false;
      s.approvalOutput = '';
      updateSessionIndicators(s);
    }
    s.quietUntil = Date.now() + KEY_QUIET_MS;
    window.pty.write(id, data);
  });
  term.attachCustomKeyEventHandler((e) => handleKey(e, s));
  // The shell prompt reports its folder as "9;<path>"; name the tab after that folder.
  term.parser.registerOscHandler(9, (data) => {
    const m = /^9;(.+)$/.exec(data);
    if (!m) return false;
    s.cwd = m[1];
    const folder = m[1].replace(/[\\/]+$/, '');
    const name = folder.split(/[\\/]/).pop() || folder; // a drive root keeps its "C:"
    if (!s.named && name && name !== s.name) { s.name = name; render(); }
    return true;
  });

  if (!restore) window.pty.create(id, 80, 24, s.cwd);
  return s;
}

// ---------- find in terminal (Ctrl+F) ----------

const FIND_DECORATIONS = {
  matchBackground: '#c9a227', matchOverviewRuler: '#c9a227',
  activeMatchBackground: '#ef7b2f', activeMatchColorOverviewRuler: '#ef7b2f',
};

// A small bar over the top right of a terminal. Enter / Shift+Enter step through matches, Esc closes.
function attachFindBar(s, search) {
  const bar = document.createElement('div');
  bar.className = 'find-bar';
  bar.hidden = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Find';
  input.setAttribute('aria-label', 'Find in terminal');
  input.spellcheck = false;
  const count = document.createElement('span');
  count.className = 'find-count';
  function button(label, title, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', onClick);
    return b;
  }
  const options = (incremental) => ({ incremental, decorations: FIND_DECORATIONS });
  const next = () => input.value && search.findNext(input.value, options(false));
  const previous = () => input.value && search.findPrevious(input.value, options(false));
  bar.append(input, count,
    button('\u2191', 'Previous match (Shift+Enter)', previous),
    button('\u2193', 'Next match (Enter)', next),
    button('\u00d7', 'Close (Esc)', () => s.closeFind()));

  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    count.textContent = !input.value ? '' : resultCount === 0 ? 'No results'
      : resultIndex < 0 ? `${resultCount}+` : `${resultIndex + 1}/${resultCount}`;
  });
  input.addEventListener('input', () => {
    if (input.value) search.findNext(input.value, options(true));
    else { search.clearDecorations(); count.textContent = ''; }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); s.closeFind(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) previous(); else next(); }
    else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); input.select(); }
  });
  s.host.append(bar);
  s.openFind = () => {
    const selected = s.term.hasSelection() ? s.term.getSelection() : '';
    if (selected && !/[\r\n]/.test(selected) && selected.length <= 200) input.value = selected;
    bar.hidden = false;
    input.focus();
    input.select();
    if (input.value) search.findNext(input.value, options(true));
  };
  s.closeFind = () => {
    bar.hidden = true;
    search.clearDecorations();
    s.term.focus();
  };
}

function killSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  if (!s.term) s.dispose();
  else {
    window.pty.kill(id);
    s.term.dispose();
  }
  sessions.delete(id);
  const i = panes.indexOf(id);
  if (i !== -1) removePane(i);
  else render();
}

function renameSession(id, name) {
  const s = sessions.get(id);
  if (s && name.trim()) {
    s.name = name.trim();
    s.named = true; // A browser tab stops following its page's title.
  }
  render();
}

function reorderSession(id, targetId, after = false) {
  if (id === targetId || !sessions.has(id) || !sessions.has(targetId)) return;
  const ordered = [...sessions.values()].filter((s) => s.id !== id);
  const index = ordered.findIndex((s) => s.id === targetId);
  ordered.splice(index + (after ? 1 : 0), 0, sessions.get(id));
  sessions.clear();
  for (const s of ordered) sessions.set(s.id, s);
}

// Unlike `approval`, `question` follows the screen, so it clears however the dialog is closed.
function checkQuestion(s) {
  const buffer = s.term.buffer.active;
  const lines = Array.from({ length: s.term.rows },
    (_, i) => buffer.getLine(buffer.baseY + i)?.translateToString(true) ?? '');
  s.question = window.SwitchboardStatus.isQuestionScreen(lines.join(String.fromCharCode(10)));
}

window.pty.onData((id, data) => {
  const s = sessions.get(id);
  if (!s?.term) return;
  s.term.write(data, () => checkQuestion(s));
  const previousMetadata = `${s.agent}|${s.model}`;
  // Keep a bounded tail so labels split across PTY chunks can still be detected.
  s.metadataOutput = (s.metadataOutput + data).slice(-8000);
  const output = s.metadataOutput.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '');
  // The most recent mention wins, so switching agent or model updates the sidebar.
  const lastIndex = (re) => { let i = -1; for (const m of output.matchAll(re)) i = m.index; return i; };
  const agentPatterns = [
    ['Claude', /claude code/gi],
    ['Codex', /(?:openai\s+codex|codex\s+cli)/gi],
    // AGY: only a command being run (line start, optional prompt) or its banner, never a
    // mention in prose or a path such as ...\Local\agy\bin
    ['AGY', /^[ \t]*(?:PS [^\n>]*>[ \t]*|[>$%#][ \t]*)?(?:agy(?:\.exe)?(?=[ \t]*(?:$|-|\w+\s*$))|[^\w\n]{0,4}[ \t]*antigravity\b)/gim],
  ];
  let agent = null, agentAt = -1;
  for (const [name, re] of agentPatterns) {
    const at = lastIndex(re);
    if (at > agentAt) { agent = name; agentAt = at; }
  }
  let model = null, modelAt = -1;
  const modelPatterns = [
    [/\b(?:gpt-\d[\w.-]*|claude-(?:sonnet|opus|haiku)[\w.-]*|(?:sonnet|opus|haiku)\s+\d+(?:\.\d+)*|gemini-[\w.-]+)\b/gi, 0],
    [/\bmodel\s*:\s*([a-z0-9][a-z0-9._-]*)/gi, 1],
  ];
  for (const [re, group] of modelPatterns) {
    for (const m of output.matchAll(re)) {
      if (m.index >= modelAt) { modelAt = m.index; model = m[group]; }
    }
  }
  // Once Claude or Codex is identified, only a different banner or command replaces it,
  // and AGY never overrides them from stray text.
  const sticky = (s.agent === 'Claude' || s.agent === 'Codex') && agent === 'AGY' && !/^[ \t]*(?:PS [^\n>]*>[ \t]*|[>$%#][ \t]*)agy\b/im.test(output.slice(agentAt));
  if (agent && agent !== s.agent && !sticky) { s.agent = agent; s.model = null; }
  if (model) s.model = model;
  if (previousMetadata !== `${s.agent}|${s.model}`) {
    const metadata = listEl.querySelector(`.row[data-id="${id}"] .session-metadata`);
    if (metadata) {
      metadata.textContent = [s.agent, s.model].filter(Boolean).join(' · ');
      metadata.title = metadata.textContent;
      metadata.hidden = !s.agent && !s.model;
    }
  }
  if (Date.now() > s.quietUntil) s.lastOutputAt = Date.now();
  s.approvalOutput = ((s.approvalOutput || '') + data).slice(-4000);
  if (window.SwitchboardStatus.isApprovalPrompt(s.approvalOutput)) s.approval = true;
});

window.pty.onExit((id) => {
  const s = sessions.get(id);
  if (!s) return;
  s.exited = true;
  s.term.write('\r\n[process exited]\r\n');
  render();
});

// ---------- keys & clipboard ----------

function handleKey(e, s) {
  // Shift+Enter: send ESC+CR, which Claude Code reads as "new line" instead of "submit".
  // Swallow keypress/keyup too, or xterm would still send a plain Enter.
  if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey) {
    if (e.type === 'keydown') {
      s.quietUntil = Date.now() + KEY_QUIET_MS;
      window.pty.write(s.id, '\x1b\r');
    }
    e.preventDefault();
    return false;
  }
  if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey) {
    if (e.type === 'keydown') cycleSession();
    e.preventDefault();
    return false;
  }
  if (e.type !== 'keydown') return true;
  const key = e.key.toLowerCase();

  if (e.ctrlKey && !e.shiftKey && !e.altKey && key === 'f') {
    e.preventDefault();
    s.openFind();
    return false;
  }
  if (e.ctrlKey && e.shiftKey && key === 't') {
    showInFocused(createSession().id);
    return false;
  }
  if (e.ctrlKey && e.shiftKey && key === 'b') {
    openBrowserTab();
    return false;
  }
  if (e.ctrlKey && e.shiftKey && key === 'w') {
    removePane(focused);
    return false;
  }
  // Ctrl+C copies when text is selected; otherwise it goes to the shell as an interrupt.
  // Ctrl+Shift+C and Ctrl+Insert always copy, since they never mean "interrupt".
  const copyKey = e.ctrlKey && (key === 'c' || key === 'insert');
  if (copyKey && s.term.hasSelection()) {
    e.preventDefault();
    copySelection(s);
    return false;
  }
  if (e.ctrlKey && e.shiftKey && key === 'c') return false;
  if (e.ctrlKey && key === 'v') {
    e.preventDefault();
    window.clip.read().then((text) => text && s.term.paste(text));
    return false;
  }
  return true;
}

// Shift+Tab: show the next session in the focused pane, wrapping around, like switching tabs.
function cycleSession() {
  const ids = [...sessions.keys()];
  if (ids.length < 2) return;
  const current = ids.indexOf(panes[focused]);
  showInFocused(ids[(current + 1) % ids.length]);
}

function copySelection(s) {
  window.clip.write(s.term.getSelection());
  s.term.clearSelection();
}

// Right-click like Windows Terminal: copy if text is selected, otherwise paste.
// Works even when a TUI (Claude Code) has mouse reporting on and swallows left-drag selection.
document.addEventListener('contextmenu', (e) => {
  const host = e.target.closest('.term-host');
  if (!host) return;
  e.preventDefault();
  const s = [...sessions.values()].find((x) => x.host === host);
  if (!s) return;
  // Same rule as links.open: terminal output is untrusted, so only web addresses.
  if (/^https?:\/\//i.test(host.dataset.link || '')) showLinkMenu(e, s, host.dataset.link);
  else if (s.term.hasSelection()) copySelection(s);
  else window.clip.read().then((text) => text && s.term.paste(text));
});

document.addEventListener('keydown', (e) => {
  // Shortcuts still work when no terminal has focus (e.g. after closing the last pane).
  if (e.target.closest('.xterm') || e.target.classList.contains('rename')) return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey && e.shiftKey && key === 't') showInFocused(createSession().id);
  if (e.ctrlKey && e.shiftKey && key === 'b') { e.preventDefault(); openBrowserTab(); }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && key === 'f' && !e.target.closest('input, textarea')) {
    const s = sessions.get(panes[focused]);
    if (s?.term) { e.preventDefault(); s.openFind(); }
  }
  if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); cycleSession(); }
  // Ctrl+O is left alone inside terminals, where Claude Code uses it.
  if (e.ctrlKey && !e.shiftKey && !e.altKey && key === 'o') { e.preventDefault(); openFile(); }
});

// ---------- panes ----------

function visibleIds(node = layout) {
  return !node ? [] : node.id !== undefined ? (node.id === null ? [] : [node.id]) : [...visibleIds(node.first), ...visibleIds(node.second)];
}

function mapLeaf(node, id, replace) {
  if (!node) return null;
  if (node.id !== undefined) return node.id === id ? replace(node) : node;
  node.first = mapLeaf(node.first, id, replace);
  node.second = mapLeaf(node.second, id, replace);
  return !node.first ? node.second : !node.second ? node.first : node;
}

function syncPanes(focusId) {
  panes = visibleIds();
  focused = Math.max(0, panes.indexOf(focusId));
}

function showInFocused(id) {
  const existing = panes.indexOf(id);
  if (existing !== -1) {
    focused = existing;
  } else if (panes.length === 0) {
    layout = { id };
    syncPanes(id);
  } else {
    layout = mapLeaf(layout, panes[focused], () => ({ id }));
    syncPanes(id);
  }
  sessions.get(id).unseen = false;
  render();
}

function addPane(id) {
  const existing = panes.indexOf(id);
  if (existing !== -1) {
    focused = existing;
  } else {
    layout = layout ? { axis: 'y', ratio: 0.65, first: layout, second: { id } } : { id };
    syncPanes(id);
  }
  sessions.get(id).unseen = false;
  render();
}

function removePane(i) {
  if (i < 0 || i >= panes.length) return;
  const focusId = panes[focused] === panes[i] ? panes[i + 1] ?? panes[i - 1] : panes[focused];
  layout = mapLeaf(layout, panes[i], () => null);
  syncPanes(focusId);
  render();
}

function placeSession(id, targetId, edge) {
  if (!sessions.has(id) || (targetId !== null && !panes.includes(targetId))) return;
  if (targetId === id && edge === 'center') return;
  if (!layout) {
    layout = { id };
  } else if (targetId === id) {
    // Keep the unused half as a real drop target when snapping onto ourselves.
    layout = mapLeaf(layout, id, () => {
      const before = edge === 'left' || edge === 'top';
      return {
        axis: edge === 'left' || edge === 'right' ? 'x' : 'y', ratio: 0.5,
        first: { id: before ? id : null }, second: { id: before ? null : id },
      };
    });
  } else if (edge === 'center') {
    // Moving a visible pane onto another swaps the two sessions.
    const alreadyVisible = panes.includes(id);
    function swap(node) {
      if (node.id !== undefined) {
        if (node.id === targetId) node.id = id;
        else if (alreadyVisible && node.id === id) node.id = targetId;
      } else { swap(node.first); swap(node.second); }
    }
    swap(layout);
  } else {
    layout = mapLeaf(layout, id, () => null);
    layout = mapLeaf(layout, targetId, (target) => {
      const before = edge === 'left' || edge === 'top';
      return {
        axis: edge === 'left' || edge === 'right' ? 'x' : 'y', ratio: 0.5,
        first: before ? { id } : target, second: before ? target : { id },
      };
    });
  }
  sessions.get(id).unseen = false;
  syncPanes(id);
  render();
}

function fitVisible() {
  for (const id of panes) {
    const s = sessions.get(id);
    if (!s || !s.opened || !s.term) continue;
    const { cols, rows } = s.term;
    s.fit.fit();
    if (s.term.cols !== cols || s.term.rows !== rows) {
      s.quietUntil = Date.now() + RESIZE_QUIET_MS;
      window.pty.resize(id, s.term.cols, s.term.rows);
    }
  }
}

new ResizeObserver(() => fitVisible()).observe(mainEl);
// Each pane resizes on its own (divider drags, splits), so refit when any pane body changes size.
const paneObserver = new ResizeObserver(() => requestAnimationFrame(fitVisible));

function startDividerDrag(e, node, split, first, second) {
  if (e.button !== 0) return;
  e.preventDefault();
  const horizontal = node.axis === 'x';
  const rect = split.getBoundingClientRect();
  const size = (horizontal ? rect.width : rect.height) - 4;
  const minimum = Math.min(horizontal ? 120 : 80, size / 2);
  document.body.classList.add(horizontal ? 'resizing-x' : 'resizing-y');

  function move(ev) {
    const position = horizontal ? ev.clientX - rect.left : ev.clientY - rect.top;
    node.ratio = Math.max(minimum, Math.min(size - minimum, position)) / size;
    first.style.flexGrow = node.ratio;
    second.style.flexGrow = 1 - node.ratio;
    fitVisible();
  }
  function up() {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    window.removeEventListener('blur', up);
    document.body.classList.remove('resizing-x', 'resizing-y');
  }
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  window.addEventListener('blur', up);
}

// ---------- drag to split ----------

const dropPreview = document.createElement('div');
dropPreview.className = 'drop-preview';

function clearDrop() {
  dropTarget = null;
  dropPreview.remove();
  listEl.querySelectorAll('.drop-before, .drop-after').forEach((row) => {
    row.classList.remove('drop-before', 'drop-after');
  });
}

// True while a session is being dragged: one of ours, or one coming in from another window.
function dragInProgress() {
  return draggedId !== null ? sessions.has(draggedId) : externalDrag !== null;
}

function endDrag() {
  draggedId = null;
  clearDrop();
  document.body.classList.remove('dragging-session');
}

function makeDraggable(element, id) {
  element.draggable = true;
  element.addEventListener('dragstart', (e) => {
    if (e.target.closest('button, input')) { e.preventDefault(); return; }
    draggedId = id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-switchboard-session', String(id));
    document.body.classList.add('dragging-session');
    // Tell the other windows, so they accept a drop of this session.
    window.sessionMove.dragBegin(id, sessions.get(id)?.kind || 'terminal');
  });
  element.addEventListener('dragend', () => {
    endDrag();
    window.sessionMove.dragEnd();
    renderSidebar();
  });
}

// A session dragged in from another window: ask main to move it here, then show it where it was dropped.
async function adoptSession(drag, place) {
  const reply = await window.sessionMove.take(drag.id);
  if (!reply || reply.error) { showFileError(reply?.error || 'Could not move that session.'); return; }
  const { snapshot } = reply;
  let s;
  if (snapshot.kind === 'web') {
    // The page itself stayed alive in the main process.
    s = createWebSession(null, { ...snapshot, id: drag.id });
  } else if (snapshot.kind === 'file') {
    // A file pane has no shell; its draft is on disk, so reopen it from there.
    const opened = await window.files.openPath(snapshot.file);
    if (opened.error) { showFileError(opened.error); return; }
    s = createFileSession(opened, { ...snapshot, id: drag.id });
  } else {
    // Build the terminal in the same step as the reply, so no output that follows is dropped.
    s = createSession(null, { ...snapshot, id: drag.id, buffer: reply.buffer });
  }
  place(s.id);
}

window.sessionMove.onDragState((drag) => {
  externalDrag = drag;
  document.body.classList.toggle('dragging-session', drag !== null);
  if (!drag) clearDrop();
});

// Another window took one of our sessions: let go of it without killing the shell, and describe it.
window.sessionMove.onRelease(async (id) => {
  const s = sessions.get(id);
  if (!s) return null;
  const snapshot = { kind: s.kind || 'terminal', name: s.name, tint: s.tint };
  if (s.kind === 'file') {
    await s.flush();
    snapshot.file = s.file;
    s.dispose();
  } else if (s.kind === 'web') {
    snapshot.named = s.named;
    s.release();
  } else {
    Object.assign(snapshot, { agent: s.agent, model: s.model, exited: s.exited, named: s.named, cwd: s.cwd });
    s.term.dispose();
  }
  sessions.delete(id);
  if (lastTerminalId === id) lastTerminalId = null;
  // The drag's source row is about to vanish, and then its dragend never fires, so end the drag here.
  endDrag();
  const i = panes.indexOf(id);
  if (i !== -1) removePane(i);
  else render();
  return snapshot;
});

// The window is about to close: save pending draft edits and say what is still open.
// A terminal whose process has exited has nothing left to lose, so it is not counted.
window.windowClose.onQuery(async () => {
  const all = [...sessions.values()];
  const files = all.filter((s) => s.kind === 'file');
  await Promise.all(files.map((s) => s.flush()));
  return { terminals: all.filter((s) => s.term && !s.exited).length, files: files.length, snapshot: workspaceSnapshot() };
});

listEl.addEventListener('dragover', (e) => {
  if (!dragInProgress()) return;
  clearDrop();
  const row = e.target.closest('.row') || listEl.lastElementChild;
  if (!row) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const id = Number(row.dataset.id);
  if (id === draggedId) return;
  const rect = row.getBoundingClientRect();
  const after = e.clientY >= rect.top + rect.height / 2;
  dropTarget = { id, after, sidebar: true };
  row.classList.add(after ? 'drop-after' : 'drop-before');
});

listEl.addEventListener('dragleave', (e) => {
  if (!listEl.contains(e.relatedTarget)) clearDrop();
});

listEl.addEventListener('drop', (e) => {
  if (draggedId === null && externalDrag === null) return;
  e.preventDefault();
  const target = dropTarget;
  if (draggedId === null) {
    // From another window: bring it in here, hidden, at the spot you dropped it.
    const drag = externalDrag;
    externalDrag = null;
    clearDrop();
    adoptSession(drag, (id) => {
      if (target?.sidebar) reorderSession(id, target.id, target.after);
      renderSidebar();
    });
    return;
  }
  if (target?.sidebar) reorderSession(draggedId, target.id, target.after);
  endDrag();
  renderSidebar();
});

mainEl.addEventListener('dragover', (e) => {
  if (!dragInProgress()) return;
  const pane = e.target.closest('.pane, .empty-pane');
  if (!pane && panes.length) { clearDrop(); return; }
  const targetId = pane && pane.dataset.id !== undefined ? Number(pane.dataset.id) : null;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const rect = (pane || mainEl).getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  const nearest = Math.min(x, 1 - x, y, 1 - y);
  const edge = !pane || nearest > 0.28 ? 'center'
    : nearest === x ? 'left' : nearest === 1 - x ? 'right' : nearest === y ? 'top' : 'bottom';
  if (targetId === draggedId && edge === 'center') { clearDrop(); return; }
  dropTarget = { id: targetId, edge };
  const mainRect = mainEl.getBoundingClientRect();
  const width = rect.width * (edge === 'left' || edge === 'right' ? 0.5 : 1);
  const height = rect.height * (edge === 'top' || edge === 'bottom' ? 0.5 : 1);
  Object.assign(dropPreview.style, {
    left: `${rect.left - mainRect.left + (edge === 'right' ? width : 0)}px`,
    top: `${rect.top - mainRect.top + (edge === 'bottom' ? height : 0)}px`,
    width: `${width}px`, height: `${height}px`,
  });
  dropPreview.textContent = edge === 'center' ? (panes.includes(draggedId) ? 'Swap panes' : 'Open here') : `Split ${edge}`;
  mainEl.append(dropPreview);
});

mainEl.addEventListener('dragleave', (e) => {
  if (!mainEl.contains(e.relatedTarget)) clearDrop();
});

mainEl.addEventListener('drop', (e) => {
  if ((draggedId === null && externalDrag === null) || !dropTarget) return;
  e.preventDefault();
  const { id, edge } = dropTarget;
  if (draggedId === null) {
    const drag = externalDrag;
    externalDrag = null;
    clearDrop();
    adoptSession(drag, (sourceId) => placeSession(sourceId, id, edge));
    return;
  }
  const sourceId = draggedId;
  endDrag();
  placeSession(sourceId, id, edge);
});

// ---------- rendering ----------

function startRename(nameEl, id) {
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = sessions.get(id).name;
  // A draggable ancestor swallows text selection and caret clicks inside the input.
  const dragParent = nameEl.closest('[draggable="true"]');
  if (dragParent) dragParent.draggable = false;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (dragParent) dragParent.draggable = true;
    if (save) renameSession(id, input.value);
    else render();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

function renderSidebar() {
  // Keep the native drag source attached while terminal output updates metadata.
  if (draggedId !== null) return;
  listEl.replaceChildren();
  for (const s of sessions.values()) {
    const row = document.createElement('div');
    row.className = `row ${s.term ? statusClass(s) : 'exited file'}`;
    // What a row without a shell is called, and what closing it says.
    const about = s.kind === 'web' ? { status: 'Web', label: 'Browser tab', close: 'Close tab' }
      : s.kind !== 'file' ? null
      : s.viewer ? { status: 'View', label: 'File viewer', close: 'Close file' }
      : { status: 'Draft', label: 'File draft', close: 'Close file (your draft is kept)' };
    row.dataset.id = s.id;
    applyTint(row, s);
    if (panes.includes(s.id)) row.classList.add('shown');
    if (s.unseen) row.classList.add('unseen');
    row.title = 'Drag to reorder or onto a pane edge to split · Click: show here · Ctrl+click: open beside · Double-click name: rename';
    makeDraggable(row, s.id);

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.title = statusText(s);
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', statusText(s));
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = s.name;
    const status = document.createElement('span');
    status.className = 'status';
    status.textContent = about ? about.status : statusText(s);
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = about ? about.close : 'Kill session';
    x.setAttribute('aria-label', `${about ? 'Close' : 'Kill'} ${s.name}`);

    const details = document.createElement('div');
    details.className = 'session-details';
    details.append(name);
    {
      const metadata = document.createElement('span');
      metadata.className = 'session-metadata';
      metadata.hidden = !s.agent && !s.model;
      metadata.textContent = [s.agent, s.model].filter(Boolean).join(' · ') || 'PowerShell';
      if (about) {
        metadata.hidden = false;
        metadata.textContent = about.label;
      }
      metadata.title = metadata.textContent;
      details.append(metadata);
    }
    row.append(details, status, dot, x);
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `${s.name}, ${about ? about.label.toLowerCase() : statusText(s)}`);
    row.addEventListener('keydown', (e) => {
      if (e.target !== row || !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      e.ctrlKey ? addPane(s.id) : showInFocused(s.id);
    });
    row.addEventListener('click', (e) => (e.ctrlKey ? addPane(s.id) : showInFocused(s.id)));
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(name, s.id);
    });
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      killSession(s.id);
    });
    listEl.append(row);
  }
  document.getElementById('session-count').textContent = `${sessions.size} ${sessions.size === 1 ? 'session' : 'sessions'}`;
}

function renderPanes() {
  clearDrop();
  mainEl.replaceChildren();
  if (panes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = sessions.size
      ? 'Click or drag a session from the sidebar to show it.'
      : 'Press + New (Ctrl+Shift+T) to start a session.';
    mainEl.append(empty);
    return;
  }

  function renderNode(node) {
    if (node.id === undefined) {
      const split = document.createElement('div');
      split.className = `split split-${node.axis}`;
      const first = renderNode(node.first);
      const second = renderNode(node.second);
      first.style.flexGrow = node.ratio;
      second.style.flexGrow = 1 - node.ratio;
      const divider = document.createElement('div');
      divider.className = `divider divider-${node.axis}`;
      divider.addEventListener('mousedown', (e) => startDividerDrag(e, node, split, first, second));
      split.append(first, divider, second);
      return split;
    }
    if (node.id === null) {
      const empty = document.createElement('div');
      empty.className = 'empty-pane';
      return empty;
    }
    const id = node.id;
    const i = panes.indexOf(id);
    const s = sessions.get(id);

    const pane = document.createElement('div');
    pane.className = 'pane';
    pane.dataset.id = id;
    applyTint(pane, s);
    if (i === focused) pane.classList.add('focused');

    const title = document.createElement('div');
    title.className = 'pane-title';
    title.title = 'Drag onto another pane edge to split, or its center to swap';
    makeDraggable(title, id);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = s.name;
    // Whole title bar is the double-click target (the name alone is a small, draggable target).
    title.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, input')) return;
      const current = title.querySelector('.name');
      if (current) startRename(current, id);
    });
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Close pane (session keeps running) · Ctrl+Shift+W';
    x.setAttribute('aria-label', `Close ${s.name} pane`);
    x.addEventListener('click', () => removePane(panes.indexOf(id)));
    title.append(name, x);

    const body = document.createElement('div');
    body.className = 'pane-body';
    body.append(s.host);

    pane.append(title, body);
    pane.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input')) return;
      if (focused !== panes.indexOf(id)) {
        focused = panes.indexOf(id);
        mainEl.querySelectorAll('.pane').forEach((p, j) => p.classList.toggle('focused', j === focused));
      }
      if (s.term) lastTerminalId = id;
      else checkStale(s);
      // A click on a browser tab's toolbar must keep the keyboard there, not hand it to the page.
      if (s.kind === 'web') return;
      focusSession(s);
    }, true);
    return pane;
  }
  mainEl.append(renderNode(layout));
  document.body.classList.toggle('multi-pane', panes.length > 1);
  paneObserver.disconnect();
  mainEl.querySelectorAll('.pane-body').forEach((el) => paneObserver.observe(el));

  // xterm needs to be in the DOM to measure its font, so open on first show.
  for (const id of panes) {
    const s = sessions.get(id);
    if (!s.opened) {
      s.term.open(s.host);
      s.opened = true;
      s.term.textarea.addEventListener('focus', () => {
        lastTerminalId = id;
        const j = panes.indexOf(id);
        if (j !== -1 && j !== focused) {
          focused = j;
          mainEl.querySelectorAll('.pane').forEach((p, k) => p.classList.toggle('focused', k === focused));
        }
      });
    }
  }

  requestAnimationFrame(() => {
    fitVisible();
    for (const id of panes) {
      const s = sessions.get(id);
      if (s.term) s.term.refresh(0, s.term.rows - 1);
    }
    focusSession(sessions.get(panes[focused]));
  });
}

function render() {
  renderSidebar();
  renderPanes();
}

// ---------- file panes (pseudoedit) ----------
// A file pane shows a text file you can edit. The original is never written: edits autosave to a
// draft copy (and a diff) in the app's data folder, and "Send path" types where they are into a terminal.

const DRAFT_SAVE_MS = 500;

function showFileError(message) {
  projectError.textContent = message;
  projectError.hidden = false;
}

async function openFile() {
  const opened = await window.files.open();
  if (!opened) return;
  if (opened.error) { showFileError(opened.error); return; }
  projectError.hidden = true;
  showInFocused(createFileSession(opened).id);
}

// The terminal to send a draft path to: the one you used last if it is on screen, else the first on screen.
function targetTerminal() {
  const visible = panes.map((id) => sessions.get(id)).filter((x) => x && x.term && !x.exited);
  return visible.find((x) => x.id === lastTerminalId) || visible[0] || null;
}

async function checkStale(s) {
  if (!s || s.kind !== 'file' || s.viewer || s.checking) return;
  s.checking = true;
  try {
    const mtime = await window.files.stat(s.file);
    s.banner.hidden = !(mtime !== null && mtime > s.baseline);
  } finally { s.checking = false; }
}

// Read-only viewer for files that are not editable text: pictures, PDFs, audio and video show their
// content; anything else shows an info card with buttons to open it elsewhere.
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function createViewerSession(opened, restore) {
  const id = restore ? restore.id : window.pty.newId();
  const file = opened.path;
  const base = file.split(/[\\/]/).pop() || file;
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const host = element('div', 'file-host');
  host.tabIndex = -1;
  const toolbar = element('div', 'file-toolbar');
  const badge = element('span', 'file-badge', `Read-only view · ${formatSize(opened.size)}`);
  badge.title = file;
  const revealButton = element('button', '', 'Show in folder');
  revealButton.type = 'button';
  const openButton = element('button', '', 'Open with default app');
  openButton.type = 'button';
  toolbar.append(badge, revealButton, openButton);
  const body = element('div', 'viewer-body');
  let content;
  if (opened.view === 'image') {
    content = element('img', 'viewer-image');
    content.alt = base;
    content.src = opened.url;
  } else if (opened.view === 'pdf') {
    content = element('iframe', 'viewer-frame');
    content.title = base;
    content.src = opened.url;
  } else if (opened.view === 'video' || opened.view === 'audio') {
    content = element(opened.view, 'viewer-media');
    content.controls = true;
    content.src = opened.url;
  } else {
    content = element('div', 'viewer-info');
    content.append(element('strong', '', base), element('p', '', opened.reason || 'This file cannot be shown here.'),
      element('p', 'viewer-hint', 'Use the buttons above to open it in another app.'));
  }
  body.append(content);
  const notice = element('div', 'file-banner');
  notice.hidden = true;
  host.append(toolbar, notice, body);
  revealButton.addEventListener('click', () => window.files.reveal(file));
  openButton.addEventListener('click', async () => {
    const error = await window.files.openExternal(file);
    notice.textContent = error || '';
    notice.hidden = !error;
  });
  if (content.addEventListener && opened.view !== 'info') {
    content.addEventListener('error', () => {
      notice.textContent = 'This file could not be displayed here. Try "Open with default app".';
      notice.hidden = false;
    });
  }
  const s = {
    id, kind: 'file', viewer: true, name: restore?.name || base, tint: restore?.tint, host, file,
    opened: true, exited: false, working: false, unseen: false, approval: false, lastOutputAt: 0,
    dispose() { if (content.pause) content.pause(); },
    async flush() {},
  };
  sessions.set(id, s);
  return s;
}

function createFileSession(opened, restore) {
  if (opened.view) return createViewerSession(opened, restore);
  const id = restore ? restore.id : window.pty.newId();
  const file = opened.path;
  const base = file.split(/[\\/]/).pop() || file;
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const host = element('div', 'file-host');
  const toolbar = element('div', 'file-toolbar');
  const badge = element('span', 'file-badge');
  badge.title = file;
  const diffButton = element('button', '', 'Diff');
  diffButton.type = 'button';
  diffButton.title = 'Show what differs from the original';
  diffButton.setAttribute('aria-pressed', 'false');
  const sendButton = element('button', '', 'Send path');
  sendButton.type = 'button';
  sendButton.title = 'Type the draft path into your terminal (does not press Enter)';
  const resetButton = element('button', '', 'Reset');
  resetButton.type = 'button';
  resetButton.title = 'Throw away your edits and show the original again';
  toolbar.append(badge, diffButton, sendButton, resetButton);
  if (/\.html?$/i.test(file)) {
    const pageButton = element('button', '', 'View page');
    pageButton.type = 'button';
    pageButton.title = 'Open the saved file (not your draft) in a browser tab';
    pageButton.addEventListener('click', () => openBrowserTab(file));
    toolbar.append(pageButton);
  }

  const banner = element('div', 'file-banner');
  banner.hidden = true;
  const bannerText = element('span', '', 'The original changed on disk after you opened it. Your draft still shows your edits.');
  const reloadButton = element('button', '', 'Reload original');
  reloadButton.type = 'button';
  banner.append(bannerText, reloadButton);

  const editor = element('div', 'file-editor');
  const gutter = element('pre', 'file-gutter');
  gutter.setAttribute('aria-hidden', 'true');
  const textarea = element('textarea', 'file-text');
  textarea.spellcheck = false;
  textarea.wrap = 'off';
  textarea.setAttribute('aria-label', `${base} (draft)`);
  editor.append(gutter, textarea);
  const diffView = element('pre', 'file-diff');
  diffView.hidden = true;
  host.append(toolbar, banner, editor, diffView);

  let timer = null;
  let edited = opened.draft !== undefined;
  let resetArmed = null;
  const s = {
    id, kind: 'file', name: restore?.name || base, tint: restore?.tint, host, textarea, banner, file,
    origText: opened.text,
    // The original counts as changed if it is newer than whatever we last looked at.
    baseline: opened.draft !== undefined ? opened.draftMtimeMs : opened.mtimeMs,
    opened: true, exited: false, working: false, unseen: false, approval: false, lastOutputAt: 0,
    dispose() { clearTimeout(timer); clearTimeout(resetArmed); },
    // Write any edit still waiting on the autosave timer, so a move to another window loses nothing.
    async flush() { if (timer) await saveNow(); },
  };
  textarea.value = opened.draft !== undefined ? opened.draft : opened.text;
  sessions.set(id, s);

  function updateGutter() {
    const count = textarea.value.split('\n').length;
    gutter.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
  }
  function updateBadge(text) {
    badge.textContent = text || `${edited ? 'Edited draft' : 'Draft'} · original stays untouched`;
  }
  function renderDiff() {
    const diff = window.SwitchboardDraft.unifiedDiff(s.origText, textarea.value, base);
    diffView.replaceChildren();
    if (!diff) { diffView.textContent = 'No changes from the original.'; return; }
    for (const line of diff.split('\n')) {
      const cls = line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '';
      diffView.append(element('div', cls, line || ' '));
    }
  }
  async function saveNow() {
    clearTimeout(timer);
    timer = null;
    const result = await window.files.saveDraft(file, textarea.value, s.origText);
    if (result.error) { updateBadge(`Could not save draft: ${result.error}`); return null; }
    s.draftPath = result.draftPath;
    s.diffPath = result.diffPath;
    updateBadge();
    return result;
  }

  textarea.addEventListener('input', () => {
    edited = true;
    updateGutter();
    updateBadge();
    if (!diffView.hidden) renderDiff();
    clearTimeout(timer);
    timer = setTimeout(saveNow, DRAFT_SAVE_MS);
  });
  textarea.addEventListener('scroll', () => { gutter.scrollTop = textarea.scrollTop; });
  textarea.addEventListener('keydown', (e) => {
    // Tab types a tab instead of leaving the editor.
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      textarea.setRangeText('\t', textarea.selectionStart, textarea.selectionEnd, 'end');
      textarea.dispatchEvent(new Event('input'));
    }
  });

  diffButton.addEventListener('click', () => {
    const showing = diffView.hidden;
    if (showing) renderDiff();
    diffView.hidden = !showing;
    editor.hidden = showing;
    diffButton.setAttribute('aria-pressed', String(showing));
    diffButton.textContent = showing ? 'Edit' : 'Diff';
  });
  sendButton.addEventListener('click', async () => {
    const terminal = targetTerminal();
    if (!terminal) { updateBadge('Show a terminal pane first, then send.'); return; }
    const result = await saveNow();
    if (!result) return;
    terminal.term.paste(`Draft of ${file} is at ${result.draftPath} (diff against the original: ${result.diffPath}) `);
    updateBadge(`Sent the draft path to ${terminal.name}.`);
    focusSession(terminal);
  });
  resetButton.addEventListener('click', async () => {
    if (!resetArmed) {
      resetButton.textContent = 'Confirm reset';
      resetArmed = setTimeout(() => { resetArmed = null; resetButton.textContent = 'Reset'; }, 3000);
      return;
    }
    clearTimeout(resetArmed);
    resetArmed = null;
    resetButton.textContent = 'Reset';
    clearTimeout(timer);
    timer = null;
    const result = await window.files.discardDraft(file);
    if (result.error) { updateBadge(`Could not reset: ${result.error}`); return; }
    textarea.value = s.origText;
    edited = false;
    s.draftPath = s.diffPath = null;
    updateGutter();
    updateBadge();
    if (!diffView.hidden) renderDiff();
  });
  reloadButton.addEventListener('click', async () => {
    const latest = await window.files.read(file);
    if (latest.error) { updateBadge(latest.error); return; }
    s.origText = latest.text;
    s.baseline = latest.mtimeMs;
    banner.hidden = true;
    if (edited) await saveNow();
    if (!diffView.hidden) renderDiff();
  });

  updateGutter();
  updateBadge();
  checkStale(s);
  return s;
}

document.getElementById('open-file').addEventListener('click', openFile);
window.addEventListener('focus', () => {
  for (const id of panes) checkStale(sessions.get(id));
});

// ---------- status ----------

// On unless switched off in settings. Read each time, so another window's change applies here too.
function notificationsOn() {
  try { return localStorage.getItem('notifications') !== 'off'; } catch { return true; }
}

// Tell the user a session needs them, when they are not already looking at it.
function notifyAbout(s, kind) {
  if (!notificationsOn()) return;
  if (document.hasFocus() && panes.includes(s.id)) return;
  window.notify.show(s.id, s.name, kind === 'approval' ? 'Approval needed' : 'Finished, waiting for you');
}
// A notification was clicked: show that session and put the cursor in it.
window.notify.onOpen((id) => {
  const s = sessions.get(id);
  if (!s) return;
  showInFocused(id);
  focusSession(s);
});

setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    const working = !s.exited && now - s.lastOutputAt < WORKING_WINDOW_MS;
    // Finished while you weren't looking: highlight it until you show it.
    if (s.working && !working && !panes.includes(s.id)) s.unseen = true;
    s.working = working;

    const { kind, state } = window.SwitchboardStatus.checkNotification(s, s.notifyState || {}, now);
    s.notifyState = state;
    if (kind) notifyAbout(s, kind);

    updateSessionIndicators(s);
  }
}, 500);

document.getElementById('new-session').addEventListener('click', () => showInFocused(createSession().id));

// Saved folders open fresh terminals with the shell's working directory already set.
const projectList = document.getElementById('project-list');
const projectError = document.getElementById('project-error');
const projectsSection = document.getElementById('projects');
const toggleProjects = document.getElementById('toggle-projects');
function setProjectsCollapsed(collapsed) {
  projectsSection.classList.toggle('collapsed', collapsed);
  toggleProjects.setAttribute('aria-expanded', String(!collapsed));
  toggleProjects.title = collapsed ? 'Expand projects' : 'Minimize projects';
  toggleProjects.setAttribute('aria-label', toggleProjects.title);
  try { localStorage.setItem('projectsCollapsed', String(collapsed)); } catch { /* Storage may be unavailable. */ }
}
let projectsCollapsed = false;
try { projectsCollapsed = localStorage.getItem('projectsCollapsed') === 'true'; } catch { /* Start expanded when storage is unavailable. */ }
setProjectsCollapsed(projectsCollapsed);
toggleProjects.addEventListener('click', () => setProjectsCollapsed(!projectsSection.classList.contains('collapsed')));
function renderProjects(projects) {
  projectList.replaceChildren();
  if (!projects.length) {
    const hint = document.createElement('div');
    hint.className = 'project-hint';
    hint.textContent = 'Save folders with +';
    projectList.append(hint);
  }
  currentProjects = projects;
  for (const project of projects) {
    const row = document.createElement('div');
    row.className = 'project-row';
    row.dataset.projectId = project.id;
    const tint = TINTS.find((t) => t.name === project.color);
    if (tint?.accent) {
      row.style.setProperty('--project-accent', tint.accent);
      // Both shades are set so CSS can follow an appearance change without re-rendering.
      for (const mode of ['light', 'dark']) {
        row.style.setProperty(`--project-${mode}`, window.SwitchboardAppearance.terminalTheme(mode, tint.name).background);
      }
    }
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      draggedProject = project.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-switchboard-project', project.id);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => { draggedProject = null; clearProjectDrop(); row.classList.remove('dragging'); });
    const launch = document.createElement('button');
    launch.className = 'project-launch';
    launch.textContent = project.name;
    launch.title = `${project.cwd}\nClick: new terminal · Ctrl+click: open beside`;
    launch.addEventListener('click', (e) => {
      const session = createSession(project);
      if (e.ctrlKey) addPane(session.id);
      else showInFocused(session.id);
    });
    const remove = document.createElement('button');
    remove.className = 'project-remove';
    remove.textContent = '×';
    remove.title = `Remove ${project.name} preset`;
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', () => updateProjects(() => window.projects.remove(project.id)));
    row.append(launch, remove);
    projectList.append(row);
  }
}
let currentProjects = [];
let draggedProject = null;
let projectDrop = null;
function clearProjectDrop() {
  projectDrop = null;
  projectList.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
}
projectList.addEventListener('dragover', (e) => {
  if (draggedProject === null) return;
  const row = e.target.closest('.project-row') || projectList.querySelector('.project-row:last-child');
  if (!row) return;
  e.preventDefault();
  clearProjectDrop();
  if (row.dataset.projectId === draggedProject) return;
  const rect = row.getBoundingClientRect();
  const after = e.clientY >= rect.top + rect.height / 2;
  projectDrop = { id: row.dataset.projectId, after };
  row.classList.add(after ? 'drop-after' : 'drop-before');
});
projectList.addEventListener('dragleave', (e) => {
  if (!projectList.contains(e.relatedTarget)) clearProjectDrop();
});
projectList.addEventListener('drop', (e) => {
  if (draggedProject === null) return;
  e.preventDefault();
  const drop = projectDrop;
  const dragged = draggedProject;
  draggedProject = null;
  clearProjectDrop();
  if (!drop) return;
  const ids = currentProjects.map((p) => p.id).filter((id) => id !== dragged);
  ids.splice(ids.indexOf(drop.id) + (drop.after ? 1 : 0), 0, dragged);
  updateProjects(() => window.projects.reorder(ids));
});

function showProjectMenu(e, project) {
  e.preventDefault();
  closeSessionMenu();
  const menu = document.createElement('div');
  sessionMenu = menu;
  menu.className = 'session-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `${project.name} options`);
  const heading = document.createElement('div');
  heading.className = 'menu-heading';
  heading.textContent = 'Project color';
  menu.append(heading);
  for (const tint of TINTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', String((project.color || 'Default') === tint.name));
    const swatch = document.createElement('span');
    swatch.className = 'tint-swatch';
    swatch.style.background = tint.accent || '#8a8d96';
    button.append(swatch, document.createTextNode(tint.name));
    button.addEventListener('click', () => {
      closeSessionMenu();
      updateProjects(() => window.projects.setColor(project.id, tint.name));
    });
    menu.append(button);
  }
  menu.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { closeSessionMenu(); return; }
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
  });
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - rect.height - 4))}px`;
  menu.querySelector('button').focus();
}
projectList.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.project-row');
  const project = row && currentProjects.find((p) => p.id === row.dataset.projectId);
  if (!project) return;
  e.stopPropagation();
  showProjectMenu(e, project);
});

async function updateProjects(action) {
  projectError.hidden = true;
  try { renderProjects(await action()); }
  catch (error) {
    projectError.textContent = `Could not update projects: ${error.message}`;
    projectError.hidden = false;
  }
}
const addProject = document.getElementById('add-project');
addProject.addEventListener('click', async () => {
  addProject.disabled = true;
  try { await updateProjects(() => window.projects.add()); }
  finally { addProject.disabled = false; }
});
updateProjects(() => window.projects.list());

// Leave the toggle available in a narrow rail when the sidebar is minimized.
const sidebarEl = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('toggle-sidebar');
function setSidebarCollapsed(collapsed) {
  closeSessionMenu();
  sidebarEl.classList.toggle('collapsed', collapsed);
  sidebarToggle.textContent = collapsed ? '\u203a' : '\u2039';
  sidebarToggle.title = collapsed ? 'Expand sidebar' : 'Minimize sidebar';
  sidebarToggle.setAttribute('aria-label', sidebarToggle.title);
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
}
try { setSidebarCollapsed(localStorage.getItem('sidebar-collapsed') === 'true'); }
catch { setSidebarCollapsed(false); }
sidebarToggle.addEventListener('click', () => {
  const collapsed = !sidebarEl.classList.contains('collapsed');
  setSidebarCollapsed(collapsed);
  try { localStorage.setItem('sidebar-collapsed', String(collapsed)); }
  catch { /* The toggle still works if preference storage is unavailable. */ }
});

// Appearance changes update mounted and hidden terminals without recreating shells.
const settingsEl = document.getElementById('settings');
const settingsToggle = document.getElementById('settings-toggle');
function setAppearance(mode) {
  appearance = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.appearance = appearance;
  document.querySelectorAll('.appearance-options button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.appearance === appearance));
  });
  for (const s of sessions.values()) {
    if (!s.term) continue;
    s.term.options.theme = terminalTheme(s.tint);
    s.host.style.background = s.term.options.theme.background;
  }
  document.querySelectorAll('.row[data-id], .pane[data-id]').forEach((element) => {
    element.style.removeProperty('--session-tint');
    element.style.removeProperty('--session-accent');
    const s = sessions.get(Number(element.dataset.id));
    if (s) applyTint(element, s);
  });
  window.preferences?.setAppearance(appearance);
  try { localStorage.setItem('appearance', appearance); } catch { /* Appearance still works without storage. */ }
}
function setSettingsOpen(open, restoreFocus = true) {
  settingsEl.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
  if (open) {
    closeSessionMenu();
    settingsEl.querySelector('[aria-pressed="true"]').focus();
  } else if (restoreFocus) settingsToggle.focus();
}
settingsToggle.addEventListener('click', () => setSettingsOpen(settingsEl.hidden));
document.getElementById('settings-close').addEventListener('click', () => setSettingsOpen(false));
document.querySelectorAll('.appearance-options button').forEach((button) => {
  button.addEventListener('click', () => setAppearance(button.dataset.appearance));
});
function showLinkTarget() {
  const target = linkTarget();
  document.querySelectorAll('.link-options button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.links === target));
  });
}
document.querySelectorAll('.link-options button').forEach((button) => {
  button.addEventListener('click', () => {
    try { localStorage.setItem('linkTarget', button.dataset.links); } catch { /* Storage may be unavailable. */ }
    showLinkTarget();
  });
});
showLinkTarget();
window.addEventListener('storage', (e) => { if (e.key === 'linkTarget') showLinkTarget(); });
function showNotifications() {
  const on = notificationsOn();
  document.querySelectorAll('.notify-options button').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.notify === 'on') === on));
  });
}
document.querySelectorAll('.notify-options button').forEach((button) => {
  button.addEventListener('click', () => {
    try { localStorage.setItem('notifications', button.dataset.notify); } catch { /* Storage may be unavailable. */ }
    showNotifications();
  });
});
showNotifications();
window.addEventListener('storage', (e) => { if (e.key === 'notifications') showNotifications(); });
document.addEventListener('pointerdown', (event) => {
  if (!settingsEl.hidden && !settingsEl.contains(event.target) && !settingsToggle.contains(event.target)) setSettingsOpen(false, false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !settingsEl.hidden) { event.preventDefault(); setSettingsOpen(false); }
});
setAppearance(appearance);
// Another window changed the theme (they share storage), so follow it.
window.addEventListener('storage', (e) => {
  if (e.key === 'appearance' && e.newValue && e.newValue !== appearance) setAppearance(e.newValue);
});

// ---------- layouts ----------

function savedLayouts() {
  try { return window.SwitchboardLayouts.parseSaved(localStorage.getItem('layouts')); } catch { return []; }
}
function storeLayouts(list) {
  try { localStorage.setItem('layouts', JSON.stringify(list)); } catch { /* Layouts only last this run without storage. */ }
}

// Visible sessions keep their place in the order; hidden ones follow in sidebar order.
function applyLayout(shape) {
  if (!sessions.size) return;
  const order = [...panes, ...[...sessions.keys()].filter((id) => !panes.includes(id))];
  const focusId = panes[focused];
  layout = window.SwitchboardLayouts.fill(shape, order);
  syncPanes(focusId);
  for (const id of panes) sessions.get(id).unseen = false;
  render();
}

const layoutsButton = document.getElementById('layouts');
const layoutsMenuOpen = () => sessionMenu?.getAttribute('aria-label') === 'Layouts';
function showLayoutsMenu() {
  closeSessionMenu();
  const menu = document.createElement('div');
  sessionMenu = menu;
  menu.className = 'session-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Layouts');
  function heading(text) {
    const h = document.createElement('div');
    h.className = 'menu-heading';
    h.textContent = text;
    menu.append(h);
  }
  function item(label, action, keepOpen = false) {
    const row = document.createElement('div');
    row.className = 'menu-row';
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    b.addEventListener('click', () => {
      if (keepOpen) { action(); return; }
      closeSessionMenu();
      action();
      focusSession(sessions.get(panes[focused]));
    });
    row.append(b);
    menu.append(row);
    return row;
  }
  heading('Arrange sessions');
  for (const preset of window.SwitchboardLayouts.presets) item(preset.name, () => applyLayout(preset.shape));
  const saved = savedLayouts();
  if (saved.length) {
    const divider = document.createElement('div');
    divider.className = 'menu-separator';
    menu.append(divider);
    heading('Saved layouts');
    for (const entry of saved) {
      const row = item(entry.name, () => applyLayout(entry.shape));
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'menu-x';
      x.textContent = '\u00d7';
      x.title = `Delete ${entry.name}`;
      x.setAttribute('aria-label', `Delete layout ${entry.name}`);
      x.addEventListener('click', () => {
        storeLayouts(savedLayouts().filter((l) => l.name !== entry.name));
        showLayoutsMenu();
      });
      row.append(x);
    }
  }
  const divider = document.createElement('div');
  divider.className = 'menu-separator';
  menu.append(divider);
  if (panes.length) {
    const save = item('Save current layout\u2026', () => {
      const input = document.createElement('input');
      input.className = 'menu-input';
      input.placeholder = 'Layout name';
      input.maxLength = 40;
      input.setAttribute('aria-label', 'Layout name');
      input.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); closeSessionMenu(true); }
        else if (ev.key === 'Enter' && input.value.trim()) {
          storeLayouts(window.SwitchboardLayouts.withSaved(savedLayouts(), input.value, window.SwitchboardLayouts.shapeOf(layout)));
          closeSessionMenu(true);
        }
      });
      save.replaceChildren(input);
      input.focus();
    }, true);
  } else {
    heading('Open a session to save a layout');
  }
  menu.addEventListener('keydown', (event) => {
    if (event.target.tagName === 'INPUT') return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { closeSessionMenu(true); layoutsButton.focus(); return; }
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  document.body.append(menu);
  const anchor = layoutsButton.getBoundingClientRect();
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(anchor.left, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(anchor.top - rect.height - 4, window.innerHeight - rect.height - 4))}px`;
  menu.querySelector('button').focus();
}
// A second click on the button closes the menu again.
layoutsButton.addEventListener('click', () => { if (layoutsMenuOpen()) closeSessionMenu(); else showLayoutsMenu(); });

// ---------- remembering the workspace ----------
// Main keeps what this window reports and writes it to disk; at start-up the window asks for it back.

let restoreOn = true;
let workspaceReady = false; // reporting starts only once the saved contents have been taken
let lastReported = '';

// This window as plain data: its sessions in sidebar order, and the split tree they are shown in.
// Terminals whose process has ended are left out, as there is nothing to bring back.
function workspaceSnapshot() {
  const list = [];
  for (const s of sessions.values()) {
    const item = { id: s.id, name: s.name, tint: s.tint };
    if (s.kind === 'web') Object.assign(item, { kind: 'web', url: s.url, named: s.named });
    else if (s.kind === 'file') Object.assign(item, { kind: 'file', file: s.file });
    else if (!s.exited) Object.assign(item, { kind: 'terminal', cwd: s.cwd, named: s.named });
    else continue;
    list.push(item);
  }
  return { sessions: list, layout, focused: panes[focused] ?? null };
}

function reportWorkspace() {
  if (!workspaceReady || !restoreOn || !window.workspace) return;
  const snapshot = workspaceSnapshot();
  const text = JSON.stringify(snapshot);
  if (text === lastReported) return;
  lastReported = text;
  window.workspace.update(snapshot);
}
setInterval(reportWorkspace, 1500);

// Bring back the sessions and layout this window had. Returns false if nothing could be restored.
async function restoreWorkspace(saved) {
  const idMap = new Map(); // id in the saved file -> id of the session made now
  for (const item of saved.sessions) {
    let made = null;
    try {
      if (item.kind === 'terminal') {
        made = createSession(null, null, item);
      } else if (item.kind === 'web') {
        made = createWebSession(item.url, { id: window.pty.newId(), name: item.name, named: item.named, tint: item.tint });
      } else {
        const opened = await window.files.openPath(item.file);
        // A file that has moved or been deleted since is simply left out.
        if (opened && !opened.error) made = createFileSession(opened, { id: window.pty.newId(), name: item.name, tint: item.tint });
      }
    } catch { /* One session that will not come back must not stop the rest. */ }
    if (made) idMap.set(item.id, made.id);
  }
  if (!idMap.size) return false;
  layout = window.SwitchboardWorkspace.remapLayout(saved.layout, idMap);
  if (layout) {
    syncPanes(idMap.get(saved.focused));
    render();
  } else {
    showInFocused(idMap.values().next().value);
  }
  return true;
}

function showRestore() {
  document.querySelectorAll('.restore-options button').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.restore === 'on') === restoreOn));
  });
}
document.querySelectorAll('.restore-options button').forEach((button) => {
  button.addEventListener('click', () => window.workspace?.setEnabled(button.dataset.restore === 'on'));
});
// Turned on or off here or in another window. Turning it on starts main from nothing, so report again.
window.workspace?.onEnabled((on) => {
  restoreOn = on;
  lastReported = '';
  showRestore();
  reportWorkspace();
});

// Explorer's "Open with": a file opens in the draft-protected viewer, a folder opens a new terminal there.
// It is set up after the saved sessions are back, so a file opened at launch lands on top of them.
async function handleExternalOpen(item) {
  if (item.kind === 'folder') {
    await updateProjects(() => window.projects.list());
    showInFocused(createSession(item.project).id);
  } else if (item.opened.error) {
    showFileError(item.opened.error);
  } else {
    projectError.hidden = true;
    showInFocused(createFileSession(item.opened).id);
  }
}

(async function start() {
  let restored = false;
  try {
    const claim = window.workspace ? await window.workspace.claim() : { enabled: false, snapshot: null };
    restoreOn = claim.enabled;
    if (claim.snapshot) restored = await restoreWorkspace(claim.snapshot);
  } catch { /* Start empty if the saved layout cannot be read. */ }
  if (!restored) showInFocused(createSession().id);
  showRestore();
  workspaceReady = true;
  reportWorkspace();
  window.shellOpen.onOpen(handleExternalOpen);
})();
