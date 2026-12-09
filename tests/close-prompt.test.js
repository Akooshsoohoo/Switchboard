const test = require('node:test');
const assert = require('node:assert/strict');
const { closePrompt } = require('../close-prompt');

test('nothing open closes without asking', () => {
  assert.equal(closePrompt({ terminals: 0, files: 0 }), null);
  assert.equal(closePrompt({ terminals: 0, files: 0 }, true), null);
});

test('names what is open and what happens to it', () => {
  assert.deepEqual(closePrompt({ terminals: 2, files: 1 }), {
    message: 'Close this window? 2 terminals and 1 file still open.',
    detail: 'Closing ends the terminals and anything running in them. File drafts are kept.',
    buttons: ['Close', 'Cancel'],
  });
  assert.deepEqual(closePrompt({ terminals: 0, files: 2 }), {
    message: 'Close this window? 2 files still open.',
    detail: 'File drafts are kept.',
    buttons: ['Close', 'Cancel'],
  });
});

test('with the layout saved, says so and offers to close without saving it', () => {
  const prompt = closePrompt({ terminals: 1, files: 0 }, true);
  assert.match(prompt.detail, /saved and come back next time/);
  assert.deepEqual(prompt.buttons, ['Close', 'Close without saving layout', 'Cancel']);
});
