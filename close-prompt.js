// What the "close this window?" prompt says, or null when nothing is open and it can just close.
// With `restore` on, the layout is saved as you close, so the prompt also offers to close without saving it.
// The last button is always Cancel.
function closePrompt({ terminals = 0, files = 0 }, restore = false) {
  if (!terminals && !files) return null;
  const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const open = [terminals && count(terminals, 'terminal'), files && count(files, 'file')].filter(Boolean).join(' and ');
  const detail = [
    terminals && (restore
      ? 'Your layout and open tabs are saved and come back next time, but anything running in the terminals ends.'
      : 'Closing ends the terminals and anything running in them.'),
    files && 'File drafts are kept.',
  ].filter(Boolean).join(' ');
  return {
    message: `Close this window? ${open} still open.`,
    detail,
    buttons: restore ? ['Close', 'Close without saving layout', 'Cancel'] : ['Close', 'Cancel'],
  };
}

module.exports = { closePrompt };
