const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isApprovalPrompt, isQuestionScreen, statusClass, statusText } = require('../session-status');
const { terminalTheme } = require('../appearance');

test('recognizes CLI permission prompts, including framed ANSI output', () => {
  for (const prompt of [
    'Do you want to proceed?\n❯ 1. Yes\n  2. No',
    'Would you like to run the following command?\n npm run build',
    '\x1b[31m│ Allow this command?\x1b[0m\r\n│ Yes / No',
    'Approval required', 'Waiting for your approval',
  ]) assert.equal(isApprovalPrompt(prompt), true, prompt);
});
test('ordinary output, user questions and inactivity do not imply approval', () => {
  for (const text of ['', 'Working...', 'What would you like to do next?',
    'Approval detection is implemented.', 'The user asked: Do you want to proceed?',
    'Build completed\nPS C:\\project>', 'Do you want to change the color?']) {
    assert.equal(isApprovalPrompt(text), false, text);
  }
});
// Bottom of real screens from Claude Code 2.1.337.
const question = 'Which color do you prefer?\n\n❯ 1. Red\n  2. Blue\n  3. Type something.\n────\n  4. Chat about this\n\nEnter to select · Tab/Arrow keys to navigate · Esc to cancel';
const review = 'Review your answers\n\n ● Which color do you prefer?\n   → Red\n\n❯ 1. Submit answers\n  2. Cancel\n\n';
const plan = '   Would you like to proceed?\n\n   ❯ 1. Yes, and use auto mode\n     2. Yes, manually approve edits\n     3. Tell Claude what to change\n        shift+tab to approve with this feedback\n\n   ctrl+g to edit in Notepad · plan.md';
test('recognizes Claude question and plan approval screens', () => {
  for (const screen of [question, review, plan]) {
    assert.equal(isQuestionScreen(screen), true, screen);
    assert.equal(isQuestionScreen(screen + '\n────\n❯ \n────\n  ⏸ plan mode on'), false, screen);
  }
  assert.equal(statusClass({ working: true, question: true }), 'approval');
});
test('historical permission prompts outside the recent tail are ignored', () => {
  assert.equal(isApprovalPrompt('Do you want to proceed?\n' + 'working\n'.repeat(500)), false);
});
test('approval outranks output activity and process exit outranks approval', () => {
  assert.equal(statusClass({ working: true, approval: true }), 'approval');
  assert.equal(statusClass({ exited: true, approval: true }), 'exited');
  assert.equal(statusText({ approval: true }), 'Approval needed');
  assert.equal(statusText({}), 'Waiting for you');
});
test('appearance changes keep tint identity and readable terminal foregrounds', () => {
  for (const tint of ['Default', 'Blue', 'Green', 'Purple', 'Rose', 'Amber']) {
    const light = terminalTheme('light', tint), dark = terminalTheme('dark', tint);
    assert.notEqual(light.background, dark.background);
    assert.notEqual(light.foreground, dark.foreground);
    assert.notEqual(light.foreground, light.background);
  }
  const changed = terminalTheme('light'); changed.background = '#000';
  assert.equal(terminalTheme('light').background, '#ffffff');
});

test('checkNotification waits for a state to hold before reporting it', () => {
  const { checkNotification } = require('../session-status');
  // Feed a timeline of [time, session] checks and collect what gets reported.
  const run = (steps) => {
    let state = {};
    const sent = [];
    for (const [now, s] of steps) {
      const result = checkNotification(s, state, now);
      state = result.state;
      if (result.kind) sent.push([now, result.kind]);
    }
    return sent;
  };
  const busy = (at) => ({ working: true, lastOutputAt: at });
  const quiet = (at) => ({ working: false, lastOutputAt: at });

  assert.deepEqual(run([[0, busy(0)], [8000, busy(8000)], [11000, quiet(8000)], [13000, quiet(8000)], [20000, quiet(8000)]]),
    [[13000, 'finished']]); // once, 5 seconds after the last output
  assert.deepEqual(run([[0, busy(0)], [8000, busy(8000)], [11500, quiet(8000)], [12000, busy(12000)], [15500, quiet(12000)]]),
    []); // a brief pause says nothing
  assert.deepEqual(run([[0, busy(0)], [2000, busy(2000)], [9000, quiet(2000)]]), []); // just a quick command
  assert.deepEqual(run([[0, { approval: true }], [4000, { approval: true }], [5000, { approval: true }], [9000, { approval: true }]]),
    [[5000, 'approval']]);
  assert.deepEqual(run([[0, { approval: true }], [2000, busy(2000)], [3000, { approval: true }], [7000, { approval: true }]]),
    []); // an approval that clears starts the wait again
  assert.deepEqual(run([[0, busy(0)], [8000, busy(8000)], [20000, { exited: true, lastOutputAt: 8000 }]]), []);
});
