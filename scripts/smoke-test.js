// Real Electron renderer/xterm integration with isolated storage and stubbed shells.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-smoke-'));
app.setPath('userData', profile);
let win;
const created = [];
ipcMain.handle('projects:list', () => []);
let nextSessionId = 1;
ipcMain.on('session:newId', (e) => { e.returnValue = nextSessionId++; });
ipcMain.on('pty:create', (_e, id) => created.push(id));
ipcMain.on('pty:resize', () => {});
ipcMain.on('preferences:appearance', () => {});
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function run(code) { return win.webContents.executeJavaScript(code); }
app.whenReady().then(async () => {
  try {
    win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', (_e, level, message) => { if (level === 3) errors.push(message); });
    await win.loadFile(path.join(__dirname, '..', 'index.html'));
    await wait(300);
    assert.equal(await run('sessions.size'), 1);
    await run(`
      draggedId = 1;
      const rect = document.querySelector('.pane').getBoundingClientRect();
      document.querySelector('.pane').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true,
        clientX: rect.left + 5, clientY: rect.top + rect.height / 2, dataTransfer: new DataTransfer() }));
    `);
    assert.equal(await run('dropTarget.edge'), 'left');
    await run("mainEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }))");
    assert.equal(await run("document.querySelectorAll('.empty-pane').length"), 1);
    assert.equal(await run('panes.length'), 1);
    const snapped = await run("({pane:document.querySelector('.pane').getBoundingClientRect().width, blank:document.querySelector('.empty-pane').getBoundingClientRect().width})");
    assert.ok(Math.abs(snapped.pane - snapped.blank) < 2);
    await run("placeSession(1, null, 'center'); removePane(0); showInFocused(1)");

    assert.equal(await run("document.documentElement.dataset.appearance"), 'light');
    assert.equal(await run("document.querySelectorAll('.row .session-icon').length"), 0);
    await run("document.getElementById('settings-toggle').click()");
    assert.equal(await run("document.getElementById('settings').hidden"), false);
    await run("document.querySelector('button[data-appearance=dark]').click()");
    assert.equal(await run('sessions.get(1).term.options.theme.background'), '#202123');
    await run("setSessionTint(1, TINTS[1]); setAppearance('light')");
    assert.equal(await run('sessions.get(1).term.options.theme.background'), '#e6f1ff');
    // A terminal opened from a colored project takes that color.
    assert.equal(await run("(() => { const s = createSession({ name: 'Tinted', color: 'Rose' }); const out = [s.tint, s.term.options.theme.background]; killSession(s.id); return out.join(); })()"), 'Rose,#feeaf0');
    // The project row shows that same shade, in both appearances.
    await run("renderProjects([{ id: 'p', name: 'Tinted', cwd: '.', color: 'Rose' }])");
    const rowColor = "getComputedStyle(document.querySelector('.project-row')).backgroundColor";
    assert.equal(await run(rowColor), 'rgb(254, 234, 240)');
    await run("setAppearance('dark')");
    assert.equal(await run(rowColor), 'rgb(56, 37, 43)');
    await run("setAppearance('light'); renderProjects([])");
    await run("setSessionTint(1, TINTS[0]); document.getElementById('new-session').click()");
    assert.equal(await run('sessions.size'), 2);
    await run('addPane(1)');
    assert.equal(await run('layout.axis'), 'y');
    win.webContents.send('pty:data', 1, 'Do you want to proceed?\r\n  1. Yes\r\n  2. No');
    await wait(650);
    assert.equal(await run('statusClass(sessions.get(1))'), 'approval');
    assert.equal(await run("document.querySelector('.row[data-id=\"1\"] .status').textContent"), 'Approval needed');
    await run("sessions.get(1).term.input('\\r')");
    assert.equal(await run('sessions.get(1).approval'), false);
    await run("setAppearance('dark')");
    nextSessionId = 1; // a reload restarts the page, and the stubbed id counter with it
    await win.reload();
    await wait(500);
    assert.equal(await run('appearance'), 'dark');
    assert.equal(await run('sessions.get(1).term.options.theme.background'), '#202123');
    const overflow = await run("({page:document.documentElement.scrollWidth > innerWidth, pane:document.querySelector('.pane').getBoundingClientRect().width, rows:document.querySelector('.xterm').clientHeight})");
    assert.equal(overflow.page, false);
    assert.ok(overflow.pane > 500 && overflow.rows > 100);
    await run("renameSession(1, 'Switchboard'); showInFocused(createSession({name:'Portfolio'}).id); addPane(1); createSession({name:'EverythingApp'}); setAppearance('light')");
    win.webContents.send('pty:data', 1, '\x1b[1mOpenAI Codex\x1b[0m\r\nmodel: gpt-5\r\n\r\n› Refine the interface. Keep it minimal.\r\n\r\nUpdating the workspace styles...\r\n\r\n  M  style.css\r\n  M  index.html\r\n');
    win.webContents.send('pty:data', 2, 'Claude Code\r\n\r\nThe build passed. Ready for your next message.\r\n\r\n› ');
    win.webContents.send('pty:data', 3, 'Do you want to proceed?\r\n  1. Yes\r\n  2. No');
    await wait(1700);
    await run('renderSidebar()');
    const newButton = await run("(() => { const el=document.getElementById('new-session'), r=el.getBoundingClientRect(); return {visible:r.height>20&&r.bottom<innerHeight,label:el.textContent.includes('Terminal')}; })()");
    assert.deepEqual(newButton, {visible:true,label:true});
    assert.equal(await run("document.querySelector('.row[data-id=\"3\"]').classList.contains('approval')"), true);
    await wait(250);
    fs.writeFileSync(path.join(profile, 'workspace.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    await run("document.getElementById('settings-toggle').click()");
    await wait(250);
    fs.writeFileSync(path.join(profile, 'light.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    await run("setAppearance('dark')");
    await wait(150);
    fs.writeFileSync(path.join(profile, 'dark.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    // Find in terminal: Ctrl+F opens the bar, typing counts matches, Enter steps, Esc closes.
    await run("setAppearance('light'); setSettingsOpen(false); showInFocused(1)");
    win.webContents.send('pty:data', 1, 'alpha beta alpha\r\nalpha gamma\r\n');
    await wait(200);
    await run("sessions.get(1).openFind()");
    await run("(() => { const i = sessions.get(1).host.querySelector('.find-bar input'); i.value = 'alpha'; i.dispatchEvent(new Event('input')); })()");
    await wait(250);
    assert.equal(await run("sessions.get(1).host.querySelector('.find-bar').hidden"), false);
    assert.match(await run("sessions.get(1).host.querySelector('.find-count').textContent"), /^\d+\/3$/);
    fs.writeFileSync(path.join(profile, 'find.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    await run("sessions.get(1).host.querySelector('.find-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    assert.equal(await run("sessions.get(1).host.querySelector('.find-bar').hidden"), true);

    // Layouts: a preset fills slots with visible sessions first; a saved layout round-trips.
    await run("applyLayout(SwitchboardLayouts.presets.find((p) => p.name === 'Grid 2×2').shape)");
    assert.equal(await run('panes.length'), Math.min(4, await run('sessions.size')));
    await wait(300);
    fs.writeFileSync(path.join(profile, 'grid.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    await run("showLayoutsMenu()");
    await wait(300);
    fs.writeFileSync(path.join(profile, 'layouts.png'), (await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})).toPNG());
    const menuBox = await run("(() => { const r = document.querySelector('.session-menu').getBoundingClientRect(); return { items: document.querySelectorAll('.session-menu button').length, inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; })()");
    assert.deepEqual(menuBox, { items: 7, inside: true });
    await run("closeSessionMenu(); storeLayouts(SwitchboardLayouts.withSaved([], 'Mine', SwitchboardLayouts.shapeOf(layout)))");
    await run("applyLayout(SwitchboardLayouts.presets[0].shape)");
    assert.equal(await run('panes.length'), 1);
    await run("applyLayout(savedLayouts()[0].shape)");
    assert.equal(await run('layout.axis'), 'y');

    // Right-click on a link: hovering it records the address, and the menu offers each way to open it.
    await run("applyLayout(SwitchboardLayouts.presets[0].shape); showInFocused(1); sessions.get(1).term.clearSelection()");
    await run("sessions.get(1).host.dataset.link = 'https://example.com/page'");
    await run("sessions.get(1).host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }))");
    assert.deepEqual(await run("[...document.querySelectorAll('.session-menu button')].map((b) => b.textContent)"),
      ['Open in tab', 'Open in tab to the right', 'Open in Switchboard window', 'Open in Chrome', 'Copy link', 'Paste']);
    await run("closeSessionMenu(); delete sessions.get(1).host.dataset.link");

    // Notifications default on and switch off from settings.
    assert.equal(await run('notificationsOn()'), true);
    await run("document.querySelector('.notify-options [data-notify=off]').click()");
    assert.equal(await run('notificationsOn()'), false);
    await run("document.querySelector('.notify-options [data-notify=on]').click()");
    assert.equal(await run('notificationsOn()'), true);
    // Clicking a notification (main sends notify:open) shows that session and focuses its terminal.
    await run("showInFocused(2)");
    win.webContents.send('notify:open', 3);
    await wait(200);
    assert.equal(await run('panes[focused]'), 3);
    assert.equal(await run('sessions.get(3).host.contains(document.activeElement)'), true);
    assert.deepEqual(errors, []);
    console.log('Screenshots: ' + profile);
    console.log('PASS: real renderer, xterm, new terminals, stacked panes, theme persistence, tint switching, approval detection and response.');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
