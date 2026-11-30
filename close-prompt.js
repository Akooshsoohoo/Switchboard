// What the "close this window?" prompt says, or null when nothing is open and it can just close.
function closePrompt({ terminals = 0, files = 0 }) {
  if (!terminals && !files) return null;
  const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const open = [terminals && count(terminals, 'terminal'), files && count(files, 'file')].filter(Boolean).join(' and ');
  const detail = [
    terminals && 'Closing ends the terminals and anything running in them.',
    files && 'File drafts are kept.',
  ].filter(Boolean).join(' ');
  return { message: `Close this window? ${open} still open.`, detail };
}

module.exports = { closePrompt };
