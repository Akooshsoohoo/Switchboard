const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitize, sanitizeWindow, remapLayout } = require('../workspace');

const term = (id, extra = {}) => ({ id, kind: 'terminal', name: `t${id}`, ...extra });

test('unreadable input gives an empty saved state, restore on', () => {
  for (const bad of [null, undefined, 'x', 5, [], {}]) assert.deepEqual(sanitize(bad), { enabled: true, windows: [] });
});

test('the on/off setting survives', () => {
  assert.equal(sanitize({ enabled: false, windows: [] }).enabled, false);
  assert.equal(sanitize({ windows: [] }).enabled, true);
});

test('keeps a good window and drops one with no usable sessions', () => {
  const good = { sessions: [term(1, { cwd: 'C:\\x' })], layout: { id: 1 }, focused: 1 };
  const state = sanitize({ windows: [good, { sessions: [{ id: 'a', kind: 'terminal' }] }, { sessions: [] }, 7] });
  assert.equal(state.windows.length, 1);
  assert.equal(state.windows[0].sessions[0].cwd, 'C:\\x');
  assert.equal(state.windows[0].focused, 1);
});

test('drops sessions of an unknown kind, duplicate ids, and files with no path', () => {
  const w = sanitizeWindow({
    sessions: [term(1), term(1), { id: 2, kind: 'shell' }, { id: 3, kind: 'file' }, { id: 4, kind: 'file', file: 'C:\\a.txt' }],
    layout: null,
  });
  assert.deepEqual(w.sessions.map((s) => s.id), [1, 4]);
});

test('layout leaves for unknown sessions are pruned and the split collapses', () => {
  const w = sanitizeWindow({
    sessions: [term(1), term(2)],
    layout: { axis: 'x', ratio: 0.5, first: { id: 1 }, second: { axis: 'y', ratio: 0.4, first: { id: 99 }, second: { id: 2 } } },
  });
  assert.deepEqual(w.layout, { axis: 'x', ratio: 0.5, first: { id: 1 }, second: { id: 2 } });
});

test('a bad split ratio or axis removes that split', () => {
  const w = sanitizeWindow({ sessions: [term(1)], layout: { axis: 'z', ratio: 0.5, first: { id: 1 }, second: { id: 1 } } });
  assert.equal(w.layout, null);
});

test('focused must be a known session; bounds must be sane', () => {
  const w = sanitizeWindow({ sessions: [term(1)], layout: { id: 1 }, focused: 9, bounds: { x: 1, y: 2, width: 10, height: 10 } });
  assert.equal(w.focused, null);
  assert.equal(w.bounds, undefined);
  const ok = sanitizeWindow({ sessions: [term(1)], layout: { id: 1 }, bounds: { x: 1.4, y: 2, width: 800, height: 600 }, maximized: true });
  assert.deepEqual(ok.bounds, { x: 1, y: 2, width: 800, height: 600 });
  assert.equal(ok.maximized, true);
});

test('text fields are capped', () => {
  const w = sanitizeWindow({ sessions: [{ id: 1, kind: 'web', url: 'h'.repeat(10000), name: 'n'.repeat(1000) }] });
  assert.equal(w.sessions[0].url.length, 4000);
  assert.equal(w.sessions[0].name.length, 200);
});

test('at most 8 windows are kept', () => {
  const win = { sessions: [term(1)] };
  assert.equal(sanitize({ windows: Array(12).fill(win) }).windows.length, 8);
});

test('remapLayout swaps ids and drops sessions that did not come back', () => {
  const tree = { axis: 'x', ratio: 0.6, first: { id: 1 }, second: { axis: 'y', ratio: 0.5, first: { id: 2 }, second: { id: 3 } } };
  assert.deepEqual(remapLayout(tree, new Map([[1, 10], [2, 20], [3, 30]])), {
    axis: 'x', ratio: 0.6, first: { id: 10 }, second: { axis: 'y', ratio: 0.5, first: { id: 20 }, second: { id: 30 } },
  });
  assert.deepEqual(remapLayout(tree, new Map([[1, 10], [3, 30]])), { axis: 'x', ratio: 0.6, first: { id: 10 }, second: { id: 30 } });
  assert.equal(remapLayout(tree, new Map()), null);
  assert.equal(remapLayout(null, new Map()), null);
});
