(function (root) {
  // A layout "shape" is the split tree with the sessions taken out: every leaf is { id: null },
  // a slot. Applying a shape fills the slots in order with session ids.
  const slot = () => ({ id: null });
  const split = (axis, ratio, first, second) => ({ axis, ratio, first, second });

  const presets = [
    { name: 'Single', shape: slot() },
    { name: 'Side by side', shape: split('x', 0.5, slot(), slot()) },
    { name: 'Stacked', shape: split('y', 0.5, slot(), slot()) },
    { name: 'Main + side', shape: split('x', 0.6, slot(), split('y', 0.5, slot(), slot())) },
    { name: 'Three columns', shape: split('x', 0.5, slot(), split('x', 0.5, slot(), slot())) },
    { name: 'Grid 2×2', shape: split('y', 0.5, split('x', 0.5, slot(), slot()), split('x', 0.5, slot(), slot())) },
  ];

  function slotCount(node) {
    return !node ? 0 : node.id !== undefined ? 1 : slotCount(node.first) + slotCount(node.second);
  }

  // The current split tree as a shape: same splits and ratios, no sessions.
  function shapeOf(node) {
    if (!node) return null;
    if (node.id !== undefined) return slot();
    return split(node.axis, node.ratio, shapeOf(node.first), shapeOf(node.second));
  }

  // Put ids into the slots, first to last. Slots with no id left stay empty.
  function fill(shape, ids) {
    let next = 0;
    function walk(node) {
      if (node.id !== undefined) return { id: next < ids.length ? ids[next++] : null };
      return split(node.axis, node.ratio, walk(node.first), walk(node.second));
    }
    return walk(shape);
  }

  // Saved layouts come from storage, so check the shape before trusting it.
  function validShape(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 8) return false;
    if (node.id !== undefined) return node.id === null;
    return (node.axis === 'x' || node.axis === 'y') && typeof node.ratio === 'number'
      && node.ratio > 0 && node.ratio < 1 && validShape(node.first, depth + 1) && validShape(node.second, depth + 1);
  }

  function parseSaved(text) {
    try {
      const list = JSON.parse(text);
      return Array.isArray(list)
        ? list.filter((l) => l && typeof l.name === 'string' && l.name && validShape(l.shape))
        : [];
    } catch { return []; }
  }

  // Same name replaces; a new name goes on the end.
  function withSaved(list, name, shape) {
    const trimmed = name.trim().slice(0, 40);
    if (!trimmed) return list;
    const entry = { name: trimmed, shape };
    const i = list.findIndex((l) => l.name === trimmed);
    return i === -1 ? [...list, entry] : list.map((l, j) => (j === i ? entry : l));
  }

  const api = { presets, slotCount, shapeOf, fill, validShape, parseSaved, withSaved };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SwitchboardLayouts = api;
})(globalThis);
