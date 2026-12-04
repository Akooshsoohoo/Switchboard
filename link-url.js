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

module.exports = { webUrl, typedUrl };
