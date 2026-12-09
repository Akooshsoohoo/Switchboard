(function (root) {
  // What Switchboard remembers between runs: for each window, its sessions (name, colour, and where
  // each one was: a terminal's folder, a tab's address, a file's path) and the split tree they sat in.
  // The file is read back at start-up, so everything here is checked before it is trusted.
  const KINDS = new Set(['terminal', 'web', 'file']);
  const MAX_WINDOWS = 8;
  const MAX_SESSIONS = 100;
  const MAX_DEPTH = 16;

  const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

  function sanitizeSession(raw) {
    if (!raw || typeof raw !== 'object' || !Number.isInteger(raw.id) || !KINDS.has(raw.kind)) return null;
    const session = { id: raw.id, kind: raw.kind, name: text(raw.name, 200), named: raw.named === true };
    if (typeof raw.tint === 'string' && raw.tint) session.tint = raw.tint.slice(0, 40);
    if (raw.kind === 'terminal') {
      const cwd = text(raw.cwd, 1000);
      if (cwd) session.cwd = cwd;
    } else if (raw.kind === 'web') {
      session.url = text(raw.url, 4000);
    } else {
      session.file = text(raw.file, 1000);
      if (!session.file) return null;
    }
    return session;
  }

  // Keep only leaves that show a known session; a split with one side gone becomes the other side.
  function sanitizeLayout(node, ids, depth = 0) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return null;
    if (node.id !== undefined) return Number.isInteger(node.id) && ids.has(node.id) ? { id: node.id } : null;
    if ((node.axis !== 'x' && node.axis !== 'y') || typeof node.ratio !== 'number' || !(node.ratio > 0 && node.ratio < 1)) return null;
    const first = sanitizeLayout(node.first, ids, depth + 1);
    const second = sanitizeLayout(node.second, ids, depth + 1);
    if (!first || !second) return first || second;
    return { axis: node.axis, ratio: node.ratio, first, second };
  }

  function sanitizeBounds(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const { x, y, width, height } = raw;
    if (![x, y, width, height].every(Number.isFinite) || width < 200 || height < 200) return null;
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  }

  // One window's snapshot, or null when it has nothing worth bringing back.
  function sanitizeWindow(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sessions)) return null;
    const seen = new Set();
    const sessions = [];
    for (const item of raw.sessions.slice(0, MAX_SESSIONS)) {
      const session = sanitizeSession(item);
      if (!session || seen.has(session.id)) continue;
      seen.add(session.id);
      sessions.push(session);
    }
    if (!sessions.length) return null;
    const layout = sanitizeLayout(raw.layout, seen);
    const snapshot = { sessions, layout, focused: Number.isInteger(raw.focused) && seen.has(raw.focused) ? raw.focused : null };
    const bounds = sanitizeBounds(raw.bounds);
    if (bounds) snapshot.bounds = bounds;
    if (raw.maximized === true) snapshot.maximized = true;
    return snapshot;
  }

  // The whole saved file. Anything unreadable gives "on, nothing saved" rather than an error.
  function sanitize(raw) {
    const state = { enabled: true, windows: [] };
    if (!raw || typeof raw !== 'object') return state;
    state.enabled = raw.enabled !== false;
    if (Array.isArray(raw.windows)) {
      for (const item of raw.windows.slice(0, MAX_WINDOWS)) {
        const snapshot = sanitizeWindow(item);
        if (snapshot) state.windows.push(snapshot);
      }
    }
    return state;
  }

  // The saved split tree, with each session id swapped for the id its new session was given.
  // Sessions that could not be brought back (a deleted file) are dropped from the tree.
  function remapLayout(node, idMap) {
    if (!node) return null;
    if (node.id !== undefined) return idMap.has(node.id) ? { id: idMap.get(node.id) } : null;
    const first = remapLayout(node.first, idMap);
    const second = remapLayout(node.second, idMap);
    if (!first || !second) return first || second;
    return { axis: node.axis, ratio: node.ratio, first, second };
  }

  const api = { sanitize, sanitizeWindow, remapLayout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SwitchboardWorkspace = api;
})(globalThis);
