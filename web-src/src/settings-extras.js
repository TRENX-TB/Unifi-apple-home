/* ------------------------------ settings: updates, demo mode, reset ------------------------------
   settingsExtras({ update, settings }) once the server's first answer is there, and again when either changes:
     update     the answer of GET /api/update                settings   { demo, updateCheck }
   These always talk to the app's own server, in Demo Mode too. */
let extras = null;
function settingsExtras(state) {
  const first = !extras; extras = { ...extras, ...state };
  const { update: u, settings: st } = extras;
  setTextId('up-sub', u.newer ? `Version ${u.latest} is available` : u.latest ? 'Up to date' : 'Check for a new version');
  setTextId('up-now', u.current); setTextId('up-latest', u.latest || '—');
  setTextId('up-foot', u.error ? `${u.error}.` : u.newer ? 'The app never updates itself: you do that on your server.' : u.latest ? 'You have the newest version.' : 'Tap Check Now to look.');
  $i('up-new').classList.toggle('hidden', !u.newer || !u.notes);
  setHTML($i('up-notes'), esc(u.notes || '').replace(/\n/g, '<br>'));                          // text from outside: always escaped
  setSwitchId('sw-update', !!st.updateCheck); setSwitchId('sw-demo', !!st.demo);
  if (!first) return;

  const on = (id, event, fn) => $i(id).addEventListener(event, (e) => { haptic(); Promise.resolve(fn(e.currentTarget)).catch(fail); });
  const save = async (patch) => { await api('POST', '/api/settings', { app: patch }); settingsExtras({ settings: { ...extras.settings, ...patch } }); };
  on('up-check', 'click', async (el) => {
    el.disabled = true;
    try { settingsExtras({ update: await api('POST', '/api/update/check') }); const { error, newer, latest } = extras.update; toast(error || (newer ? `Version ${latest} is available` : 'Up to date'), error ? 'warn' : 'ok'); } finally { el.disabled = false; }
  });
  on('up-auto', 'click', () => save({ updateCheck: !extras.settings.updateCheck }));
  on('dm-row', 'click', async () => { await save({ demo: !extras.settings.demo }); setTimeout(() => leaveTo('/'), canAnimate() ? 300 : 0); });
  on('rs-setup', 'click', (el) => confirmTap(el, 'Tap Again to Start Setup', () => api('POST', '/api/reset', { what: 'setup' }).then(() => leaveTo('/setup'), fail)));
  $i('rs-word').addEventListener('input', (e) => { $i('rs-erase').disabled = e.target.value.trim().toUpperCase() !== 'ERASE'; });
  on('rs-erase', 'click', async (el) => { el.disabled = true; await api('POST', '/api/reset', { what: 'everything', confirm: 'ERASE' }); leaveTo('/setup'); });
}
