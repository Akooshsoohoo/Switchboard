// Real main process: opens a local page in a browser tab, then moves the tab to a second window.
// Run with `npm run test:browser`.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-browser-'));
app.setPath('userData', temp);
require('../main.js');
const { viewOf, isShown } = require('../web-tabs');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (w, code) => w.webContents.executeJavaScript(code);
async function until(check, what) {
  for (let i = 0; i < 60; i++) { if (await check()) return; await wait(250); }
  throw new Error(`Timed out waiting for ${what}`);
}

app.whenReady().then(async () => {
  try {
    const page = path.join(temp, 'my page.html');
    fs.writeFileSync(page, '<title>Local sheet</title><p>hello</p><script>document.title = "script ran"</script>');
    await wait(1500);
    const [w1] = BrowserWindow.getAllWindows();
    await until(async () => (await run(w1, 'sessions.size')) === 1, 'the first terminal');

    await run(w1, `openBrowserTab(${JSON.stringify(page)})`);
    const id = await run(w1, '[...sessions.values()].find((s) => s.kind === "web").id');
    await until(async () => (await run(w1, `sessions.get(${id}).name`)) === 'Local sheet', 'the page title (scripts off)');
    await until(() => isShown(id) && viewOf(id).getBounds().height > 100, 'the page to be drawn in its pane');

    // A drag needs the mouse, so the page gets out of the way.
    await run(w1, 'document.body.classList.add("dragging-session")');
    await until(() => !isShown(id), 'the page to hide during a drag');
    await run(w1, 'document.body.classList.remove("dragging-session")');
    await until(() => isShown(id), 'the page to come back');

    // Drag to a second window: the same page, not a reload.
    const view = viewOf(id);
    w1.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control', 'shift'] });
    await until(() => BrowserWindow.getAllWindows().length === 2, 'second window');
    const w2 = BrowserWindow.getAllWindows().find((w) => w !== w1);
    await until(async () => (await run(w2, 'sessions.size')) === 1, 'the second terminal');
    await run(w1, `window.sessionMove.dragBegin(${id}, 'web')`);
    await until(async () => (await run(w2, 'externalDrag && externalDrag.id')) === id, 'window 2 to learn about the drag');
    await run(w2, 'adoptSession(externalDrag, (sid) => showInFocused(sid))');
    await until(() => run(w2, `sessions.has(${id})`), 'the tab to arrive');
    assert.equal(await run(w1, `sessions.has(${id})`), false);
    assert.equal(viewOf(id), view, 'the page was not recreated');
    await until(() => w2.contentView.children.includes(view) && isShown(id), 'the page in window 2');

    await run(w2, `killSession(${id})`);
    await until(() => viewOf(id) === null, 'the page to be closed');
    console.log('browser-test passed');
    app.exit(0);
  } catch (error) {
    console.error(error && error.stack || error);
    app.exit(1);
  }
});
