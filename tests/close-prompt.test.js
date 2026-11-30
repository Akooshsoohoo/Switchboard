const test = require('node:test');
const assert = require('node:assert/strict');
const { closePrompt } = require('../close-prompt');

test('nothing open closes without asking', () => {
  assert.equal(closePrompt({ terminals: 0, files: 0 }), null);
});

test('names what is open and what happens to it', () => {
  assert.deepEqual(closePrompt({ terminals: 2, files: 1 }), {
    message: 'Close this window? 2 terminals and 1 file still open.',
    detail: 'Closing ends the terminals and anything running in them. File drafts are kept.',
  });
  assert.deepEqual(closePrompt({ terminals: 0, files: 2 }), {
    message: 'Close this window? 2 files still open.',
    detail: 'File drafts are kept.',
  });
});
