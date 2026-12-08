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

test('notificationKind reports approval once and finished only after real work', () => {
  const { notificationKind } = require('../session-status');
  const idle = { approval: false, working: false, since: 0 };
  assert.equal(notificationKind({ approval: true }, idle, 1000), 'approval');
  assert.equal(notificationKind({ approval: true }, { ...idle, approval: true }, 1000), null);
  const worked = { approval: false, working: true, since: 1000 };
  assert.equal(notificationKind({ working: false }, worked, 7000), 'finished');
  assert.equal(notificationKind({ working: false }, worked, 3000), null); // just a quick command
  assert.equal(notificationKind({ working: true }, worked, 9000), null);
  assert.equal(notificationKind({ working: false, exited: true }, worked, 9000), null);
  // Stopping because it now needs approval is the approval notice, not "finished".
  assert.equal(notificationKind({ working: false, approval: true }, worked, 9000), 'approval');
});
