const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../layouts');

const grid = L.presets.find((p) => p.name === 'Grid 2×2').shape;

test('presets have the expected number of slots and are valid shapes', () => {
  assert.deepEqual(L.presets.map((p) => L.slotCount(p.shape)), [1, 2, 2, 3, 3, 4]);
  for (const p of L.presets) assert.ok(L.validShape(p.shape), p.name);
});

test('fill puts ids into slots in order and leaves extra slots empty', () => {
  assert.deepEqual(L.fill(grid, [7, 8, 9]), {
    axis: 'y', ratio: 0.5,
    first: { axis: 'x', ratio: 0.5, first: { id: 7 }, second: { id: 8 } },
    second: { axis: 'x', ratio: 0.5, first: { id: 9 }, second: { id: null } },
  });
});

test('fill ignores ids beyond the slots and does not change the shape it was given', () => {
  const before = JSON.stringify(grid);
  const filled = L.fill(L.presets[1].shape, [1, 2, 3, 4]);
  assert.deepEqual(filled, { axis: 'x', ratio: 0.5, first: { id: 1 }, second: { id: 2 } });
  assert.equal(JSON.stringify(grid), before);
});

test('shapeOf keeps splits and ratios but drops sessions, empty panes included', () => {
  const tree = { axis: 'x', ratio: 0.3, first: { id: 4 }, second: { axis: 'y', ratio: 0.7, first: { id: null }, second: { id: 9 } } };
  assert.deepEqual(L.shapeOf(tree), {
    axis: 'x', ratio: 0.3, first: { id: null }, second: { axis: 'y', ratio: 0.7, first: { id: null }, second: { id: null } },
  });
  assert.equal(L.shapeOf(null), null);
});

test('parseSaved drops anything that is not a valid layout', () => {
  const good = { name: 'Mine', shape: L.presets[1].shape };
  const text = JSON.stringify([good, { name: '', shape: good.shape }, { name: 'bad', shape: { id: 3 } },
    { name: 'ratio', shape: { axis: 'x', ratio: 4, first: { id: null }, second: { id: null } } }, null, 5]);
  assert.deepEqual(L.parseSaved(text), [good]);
  assert.deepEqual(L.parseSaved('not json'), []);
  assert.deepEqual(L.parseSaved('{"a":1}'), []);
  assert.deepEqual(L.parseSaved(null), []);
});

test('withSaved adds a new name, replaces the same name and ignores a blank one', () => {
  const a = L.withSaved([], ' One ', L.presets[1].shape);
  assert.deepEqual(a.map((l) => l.name), ['One']);
  const b = L.withSaved(a, 'Two', L.presets[2].shape);
  const c = L.withSaved(b, 'One', L.presets[5].shape);
  assert.deepEqual(c.map((l) => l.name), ['One', 'Two']);
  assert.equal(L.slotCount(c[0].shape), 4);
  assert.equal(L.withSaved(c, '   ', grid), c);
});
