const { pathToFileURL, fileURLToPath } = require('url');

// Links come from terminal output, which any program can write, so only web addresses are opened.
// Returns the normalised address, or null for anything else (file:, javascript:, custom protocols).
function webUrl(text) {
  try {
    const url = new URL(String(text).trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// What was typed into the link window's address box. A bare "example.com" means https.
function typedUrl(text) {
  const value = String(text).trim();
  if (/^https?:\/\//i.test(value)) return webUrl(value);
  if (/^localhost(:\d+)?(\/|$)/i.test(value)) return webUrl(`http://${value}`);
  return /^[^\s/:]+\.[^\s/:]+(:\d+)?(\/\S*)?$/.test(value) ? webUrl(`https://${value}`) : null;
}

// A page on this computer: a full path (quotes from "Copy as path" are fine) or a file: address.
// Only .html files on a drive letter. Never used for links from terminal output.
function localPage(text) {
  let file = String(text).trim().replace(/^"(.*)"$/, '$1');
  if (/^file:/i.test(file)) {
    try { file = fileURLToPath(file); } catch { return null; }
  }
  return /^[a-z]:[\\/].*\.html?$/i.test(file) ? pathToFileURL(file).href : null;
}

// What was typed into a browser tab's address box.
function addressUrl(text) {
  return localPage(text) || typedUrl(text);
}

module.exports = { webUrl, typedUrl, localPage, addressUrl };
