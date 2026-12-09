// Real app run three times against one profile folder: lay a workspace out and close, check it comes back,
// then close without saving and check it does not. Run with `npm run test:restore`.
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const phase = process.env.SB_PHASE;

if (!phase) {
  // Controller: no window of its own, just runs the phases in order.
  app.whenReady().then(() => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-restore-'));
    const profile = path.join(base, 'profile');
    const project = path.join(base, 'my project');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(base, 'notes.txt'), 'hello\n');
    for (const p of ['save', 'check', 'forget', 'fresh']) {
      const result = spawnSync(process.execPath, [__filename], {
        env: { ...process.env, SB_PHASE: p, SB_PROFILE: profile, SB_BASE: base }, stdio: 'inherit',
      });
      if (result.status !== 0) { console.error(`restore-test failed in phase "${p}"`); app.exit(1); return; }
    }
    console.log('restore-test passed');
    app.exit(0);
  });
} else {
  app.setPath('userData', process.env.SB_PROFILE);
  require('../main.js');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (w, code) => w.webContents.executeJavaScript(code);
  async function until(check, what) {
    for (let i = 0; i < 60; i++) { if (await check()) return; await wait(250); }
    throw new Error(`Timed out waiting for ${what}`);
  }
  const savedFile = () => JSON.parse(fs.readFileSync(path.join(process.env.SB_PROFILE, 'workspace.json'), 'utf8'));
  // Closing asks through a native dialog; answer it the way a click would (0 = Close, 1 = without saving).
  const answer = (response) => { dialog.showMessageBox = async () => ({ response }); };
  async function closeWindow(w, response) {
    answer(response);
    const closed = new Promise((resolve) => w.once('closed', resolve));
    w.close();
    await closed;
  }

  app.whenReady().then(async () => {
    try {
      await wait(1500);
      const [w] = BrowserWindow.getAllWindows();
      await until(async () => (await run(w, 'workspaceReady && sessions.size')) >= 0 && await run(w, 'workspaceReady'), 'window to start');
      const project = path.join(process.env.SB_BASE, 'my project');
      const notes = path.join(process.env.SB_BASE, 'notes.txt');

      if (phase === 'save') {
        await until(async () => (await run(w, 'sessions.size')) === 1, 'first terminal');
        const code = `(async () => {
          const second = createSession({ name: 'proj', cwd: ${JSON.stringify(project)} });
          addPane(second.id);
          const file = createFileSession(await window.files.openPath(${JSON.stringify(notes)}));
          addPane(file.id);
          openBrowserTab();
          return sessions.size;
        })()`;
        assert.equal(await run(w, code), 4);
        await wait(2800); // the window reports every 1.5 s and main writes half a second after
        const saved = savedFile();
        assert.equal(saved.windows.length, 1);
        assert.equal(saved.windows[0].sessions.length, 4);
        await closeWindow(w, 0);
        const final = savedFile();
        assert.equal(final.windows.length, 1, 'a window closed with Close stays in the file');
        assert.deepEqual(final.windows[0].sessions.map((s) => s.kind), ['terminal', 'terminal', 'file', 'web']);
        assert.equal(final.windows[0].sessions[1].cwd.toLowerCase(), project.toLowerCase());
      }

      if (phase === 'check') {
        await until(async () => (await run(w, 'sessions.size')) === 4, 'saved sessions to come back');
        const info = await run(w, `JSON.stringify({
          kinds: [...sessions.values()].map((s) => s.kind || 'terminal'),
          names: [...sessions.values()].map((s) => s.name),
          panes: panes.length,
          proj: [...sessions.values()][1].cwd,
          layout,
        })`);
        const got = JSON.parse(info);
        assert.deepEqual(got.kinds, ['terminal', 'terminal', 'file', 'web']);
        assert.equal(got.names[1], 'proj');
        assert.equal(got.names[2], 'notes.txt');
        assert.ok(got.panes >= 3, `panes came back (${got.panes})`);
        assert.equal(got.proj.toLowerCase(), project.toLowerCase());
        await closeWindow(w, 1); // close without saving the layout
        assert.deepEqual(savedFile().windows, [], 'closing without saving forgets the window');
      }

      if (phase === 'forget') {
        // The file now holds nothing, so this start is empty: one new terminal.
        await until(async () => (await run(w, 'sessions.size')) === 1, 'a single fresh terminal');
        assert.equal(await run(w, "[...sessions.values()][0].kind || 'terminal'"), 'terminal');
        // Turn restoring off, and nothing is written for the next start.
        await run(w, "window.workspace.setEnabled(false)");
        await wait(500);
        assert.equal(savedFile().enabled, false);
        assert.deepEqual(savedFile().windows, []);
        await closeWindow(w, 0);
        assert.deepEqual(savedFile().windows, []);
      }

      if (phase === 'fresh') {
        await until(async () => (await run(w, 'sessions.size')) === 1, 'a single fresh terminal');
        assert.equal(await run(w, 'restoreOn'), false, 'the off setting is remembered');
        await run(w, "window.workspace.setEnabled(true)");
        await wait(2500);
        assert.equal(savedFile().windows.length, 1, 'turning it back on saves the current window again');
        // A damaged file must not stop the app from starting.
        await closeWindow(w, 0);
        fs.writeFileSync(path.join(process.env.SB_PROFILE, 'workspace.json'), '{ not json');
      }
      app.exit(0);
    } catch (error) {
      console.error(error && error.stack || error);
      app.exit(1);
    }
  });
}
