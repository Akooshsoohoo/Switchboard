# Switchboard

A minimal terminal workspace for running several agent CLIs (claude, codex, agy) side by side.

The Index interface uses system typography, a compact session sidebar, and a terminal-style app icon. **New terminal** sits below Projects. Open the **gear** at the bottom of the sidebar to choose a light or dark appearance; the choice is remembered, including for terminal colors and session tints.

Session dots show **green** while working, **yellow** while waiting for you, and **red** when a supported CLI approval prompt needs permission to continue, or when Claude is asking you a question or to approve a plan. Approval detection recognizes explicit permission questions in terminal output; unknown prompt formats fall back to the activity-based working/waiting indicator. Answer approval prompts in the terminal. Exited sessions show gray.

- **Sidebar**: every session, by name, marked **working** (green), **waiting for you** (yellow), or **approval needed** (red).
  A session that finished while it was hidden shows in bold until you open it.
- **Panes**: drag sessions from the sidebar onto a pane's left, right, top, or bottom edge to split the screen. Mix horizontal and vertical splits, and drag the dividers to resize.
- **File panes**: open a text file (`.txt`, `.py`, anything under 2 MB) in a pane and edit it. Your edits never reach the real file. They autosave to a draft copy and a diff in Switchboard's data folder (`drafts`), so Claude Code or Codex can read them. **Send path** types the draft and diff locations into your terminal without pressing Enter. **Diff** shows what differs, **Reset** throws the edits away, and a banner appears if the original changes on disk.

## Browser tabs

`+ Browser tab` (Ctrl+Shift+B) opens a web page as a session, so it splits, resizes and moves between windows like a terminal. The address box takes a web address, `localhost:5173`, or the full path of an `.html` file. An `.html` file opened with `+ Open file` also has a **View page** button, which shows the saved file rather than your draft.

Local files run with scripts off, because a local page could otherwise read your other files. Browser tabs keep their own logins, separate from Chrome, and do not have your Chrome extensions or bookmarks. They are not restored after a restart. The page is briefly hidden while you drag a session or a divider, or while a menu covers it.

Each session is a PowerShell that starts in the folder above this one.

## Run

```
npm install
npm start
```

### Pin to the taskbar

```
npm run shortcut
```

This adds **Switchboard** to the Start menu. Search for it, right-click it, and choose **Pin to taskbar**.

## Links

Click a web address in a terminal to open it. Under the **gear**, choose **Chrome** (the default browser if Chrome is not installed) or a **Switchboard window**, a small browser with back, forward, reload, an address box and **Open in Chrome**. Shift+click opens a link the other way. Right-click a link for a menu: open it in a tab (in place of that terminal, or to its right), in a Switchboard window or in Chrome, or copy it. The Switchboard window keeps its own logins, separate from Chrome, and refuses camera, microphone, location and notification requests.

## Find, layouts and notifications

- **Find**: Ctrl+F in a terminal opens a search bar at its top right. Matches are highlighted and counted; Enter and Shift+Enter step through them, Esc closes. Selected text is used as the search. This takes Ctrl+F from the shell (forward one character).
- **Layouts**: the **Layouts** button in the sidebar arranges your sessions into Single, Side by side, Stacked, Main + side, Three columns or Grid 2×2. Sessions already on screen keep their order and hidden ones fill the rest; spare slots stay empty drop targets. **Save current layout** stores the splits and their sizes under a name, and saved layouts are listed in the same menu (× deletes one). A layout stores the arrangement, not which sessions fill it.
- **Restore on next start**: closing the app saves your windows (position and size), panes, and open tabs to `workspace.json` in the app's data folder, and the next start brings them back. Terminals start again in the same folders, but anything that was running in them ends. When a window has terminals open, the close prompt offers **Close without saving layout** to forget it. **Settings → On next start → Start fresh** turns the whole thing off. Close every window to quit with everything remembered.
- **Notifications**: a Windows notice when a session needs approval, or finishes at least 5 seconds of work, while you are not looking at it. It is sent only once that state has held for 5 seconds, so short pauses mid-task stay quiet. Clicking it brings the window forward and shows that session. Switch them on or off under the **gear**; they are on by default.

## Controls

| Action | How |
| --- | --- |
| New session | `+ New terminal` or Ctrl+Shift+T |
| Browser tab | `+ Browser tab` or Ctrl+Shift+B. Inside a page: Ctrl+L address, Ctrl+R reload, Ctrl+W close tab, Alt+Left / Right back and forward |
| Open a file as a draft | `+ Open file` or Ctrl+O (when no terminal has focus) |
| Zoom in / out / reset | Ctrl+Plus (or Ctrl+=) / Ctrl+Minus / Ctrl+0 |
| Minimize / expand sidebar | Click the arrow at the top of the sidebar; your choice is remembered across restarts |
| Show a session in the focused pane | Click it in the sidebar |
| Open a session as a new pane below the others | Ctrl+click it in the sidebar |
| Split left/right or above/below | Drag a sidebar session or pane title onto another pane's edge |
| Move or swap sessions | Drop on a pane's center to open a hidden session there or swap two visible sessions |
| Open another window | Ctrl+Shift+N |
| Move a session to another window | Drag its sidebar row or pane title into the other window: onto a pane (edge to split, center to open there) or into its sidebar. The shell keeps running. |
| Rename | Double-click the name (sidebar or pane title) |
| Close pane (session keeps running) | `×` on the pane title or Ctrl+Shift+W |
| Kill session | `×` on its sidebar row |
| Close a window | The window's close button or Alt+F4. If terminals or files are still open in it, you are asked to confirm first. |
| Find in a terminal | Ctrl+F (Enter / Shift+Enter next / previous, Esc closes) |
| Copy / paste | Ctrl+C with text selected / Ctrl+V |
| New line in a Claude prompt (no submit) | Shift+Enter |

## How "working" is detected

Agents redraw a spinner while they work, so a session that printed output in the last 1.5 s counts
as working. Output that comes straight after your own keystrokes or a resize is ignored, because
that is just echo and redraw.
