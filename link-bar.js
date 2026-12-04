const address = document.getElementById('address');
const back = document.getElementById('back');
const forward = document.getElementById('forward');

for (const id of ['back', 'forward', 'reload', 'chrome']) {
  document.getElementById(id).addEventListener('click', () => window.linkBar.act(id));
}
document.getElementById('go').addEventListener('submit', (event) => {
  event.preventDefault();
  window.linkBar.act('go', address.value);
  address.blur();
});
window.linkBar.onState((state) => {
  // Do not overwrite an address that is being typed.
  if (document.activeElement !== address) address.value = state.url;
  back.disabled = !state.canGoBack;
  forward.disabled = !state.canGoForward;
});
window.linkBar.onFocusAddress(() => address.select());
