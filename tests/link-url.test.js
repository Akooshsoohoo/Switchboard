const test = require('node:test');
const assert = require('node:assert');
const { webUrl, typedUrl } = require('../link-url');

test('only web addresses are opened from terminal output', () => {
  assert.strictEqual(webUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.strictEqual(webUrl('http://localhost:3000'), 'http://localhost:3000/');
  for (const bad of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:', '--flag', 'example.com', '']) {
    assert.strictEqual(webUrl(bad), null, bad);
  }
});

test('the address box accepts bare hosts', () => {
  assert.strictEqual(typedUrl('example.com/page'), 'https://example.com/page');
  assert.strictEqual(typedUrl('localhost:5173'), 'http://localhost:5173/');
  assert.strictEqual(typedUrl('https://example.com'), 'https://example.com/');
  assert.strictEqual(typedUrl('two words'), null);
  assert.strictEqual(typedUrl('javascript:alert(1)'), null);
});
