/* ------------------------------ what's asked on the first start ------------------------------
   Welcome, the console, the doorbell and the cameras found on it, the theme, and Ready. How a wizard works is in wizard.js.
   There's one way in, UniFi, so there's no list of services: its login comes straight away. */

/* the rows a step is built from */
const mirror = (sel) => { const v = sel.closest('.row')?.querySelector('.row-value'); if (v && sel.selectedIndex >= 0) setText(v, sel.options[sel.selectedIndex].text); };
const wizField = (label, path, value, attrs = '') => `<div class="row block"><label class="row-label" for="f-${path}">${esc(label)}</label><input class="field mono" id="f-${path}" data-bind="${path}" value="${esc(value)}" autocapitalize="off" autocorrect="off" spellcheck="false" ${attrs}></div>`;
const wizSwitch = (path, on, { icon: ic, color, label, sub }) => `<button class="row" data-flip="${path}"><span class="row-lead grow">${tile(ic, color)}<span class="row-text"><span class="row-label truncate">${esc(label)}</span><span class="row-sub truncate">${esc(sub)}</span></span></span><span class="switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}"><span class="knob"></span></span></button>`;

/* from: the server's setup.state(): { again, host, keySet, doorbell, out } */
function startSetup(from) {
  const data = { demo: false, host: from.host, key: '', doorbell: from.doorbell || '', cams: [] };
  let asked = '', version = '';
  const sameHost = (d) => from.keySet && d.host.trim().toLowerCase() === from.host.toLowerCase();                   // the server has this console's key: a blank field keeps it
  const known = (c) => [model(c.model), c.online ? '' : 'Offline'].filter(Boolean).join(' · ') || 'Camera';
  const others = (d) => d.cams.map((c, i) => [c, i]).filter(([c]) => c.id !== d.doorbell);

  const welcome = {
    id: 'welcome', title: 'Welcome', text: 'Shows your UniFi doorbell and cameras in Apple Home. It takes a minute to set up.',
    body: (d) => `<div><div class="card overflow-hidden iconed">${wizSwitch('demo', d.demo, { icon: 'star', color: '#ff9f0a', label: 'Demo Mode', sub: 'A pretend doorbell' })}</div><div class="section-foot">${d.demo ? 'You can connect your own later: turn Demo Mode off in the settings.' : 'Leave this off to connect your own.'}</div></div>
      ${from.again ? '<button class="fill-btn big-btn" data-do="cancel">Leave Everything as It Is</button>' : ''}`,
    actions: { async cancel() { await api('POST', '/api/setup', { cancel: true }); leaveTo('/'); } },
  };
  const login = {
    id: 'console', title: 'UniFi Console', text: 'Your doorbell and cameras are found there.', wait: 'Looking…',
    body: (d) => `<div><div class="card overflow-hidden">${wizField('Address', 'host', d.host, 'placeholder="192.168.1.1" inputmode="url" autocomplete="off"')}${wizField('API Key', 'key', d.key, `type="password" autocomplete="new-password" placeholder="${from.keySet ? 'Saved: leave blank to keep' : 'Paste it here'}"`)}</div>
      <div class="section-foot">For the key, open your console in a browser as an administrator, go to UniFi Protect → Integrations and tap Create API Key. On some versions it’s under Settings → Control Plane → Integrations. It stays on your server.</div></div>`,
    check: (d) => (!d.host.trim() ? { at: 'host', say: 'Enter the console’s address' } : !d.key.trim() && !sameHost(d) ? { at: 'key', say: from.keySet ? 'A new address needs its key as well' : 'Paste the API key' } : null),
    async leave(d) {
      const now = JSON.stringify([d.host.trim(), d.key.trim()]); if (asked === now) return;                                // back and on again: no need to look twice
      let r; try { r = await api('POST', '/api/connection/test', { host: d.host, key: d.key }); } catch (e) { throw Object.assign(e, { at: /API key/.test(e.message) ? 'key' : 'host', say: e.message }); }
      const was = new Map(d.cams.map((c) => [c.id, c.on]));
      d.cams = r.cameras.map((c) => ({ ...c, on: was.get(c.id) ?? !(from.out || []).includes(c.id) })); version = r.version; asked = now;
      if (!d.cams.some((c) => c.id === d.doorbell)) { const best = d.cams.filter((c) => c.score >= 2); d.doorbell = best.length === 1 ? best[0].id : ''; }
    },
  };
  const devices = {
    id: 'devices', title: 'Cameras', text: 'Choose your doorbell. The others are added as ordinary cameras.',
    body(d) {
      if (!d.cams.length) return `<div class="card"><div class="empty">${icon('camera')}<div>UniFi Protect has no cameras yet. Add your doorbell there, then look again.</div></div></div><button class="fill-btn big-btn" data-do="again" data-busy="Looking…">Look Again</button>`;
      const rest = others(d);
      return `<div><div class="section-label"><span>Doorbell</span></div><div class="card overflow-hidden iconed"><label class="row"><span class="row-lead grow">${tile('doorbell', '#30d158')}<span class="row-text"><span class="row-label truncate">${esc(d.cams.find((c) => c.id === d.doorbell)?.name || 'Choose Your Doorbell')}</span><span class="row-sub truncate">${esc(d.doorbell ? known(d.cams.find((c) => c.id === d.doorbell)) : `${d.cams.length} cameras found`)}</span></span></span><span class="row-trail"><span data-icon="updown" class="chev"></span></span>
          <select class="native-select" data-bind="doorbell" data-redraw aria-label="Doorbell">${d.doorbell ? '' : '<option value="" selected disabled>Choose…</option>'}${[...d.cams].sort((a, b) => b.score - a.score).map((c) => `<option value="${esc(c.id)}"${c.id === d.doorbell ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div></div>
        ${rest.length ? `<div><div class="section-label"><span>Show in Apple Home</span></div><div class="card overflow-hidden iconed">${rest.map(([c, i]) => wizSwitch(`cams.${i}.on`, c.on, { icon: 'camera', color: '#30b0c7', label: c.name, sub: known(c) })).join('')}</div><div class="section-foot">You can change this later under Cameras.</div></div>` : ''}`;
    },
    check: (d) => (!d.cams.length ? { say: 'Add your doorbell in UniFi Protect first' } : d.doorbell ? null : { at: 'doorbell', say: 'Choose the one at your door' }),
    actions: { async again() { asked = ''; await login.leave(data); } },
  };
  const theme = {
    id: 'theme', title: 'Theme', text: 'How this page looks on this device. Each phone, tablet and computer can have its own.',
    body: () => `<div class="card overflow-hidden iconed"><div class="row block"><span class="row-lead">${tile('moon', '#545458')}<span class="row-label">Theme</span></span><div class="seg" id="setup-theme" style="--n:3"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button><button data-v="colourful">Colourful</button></div></div>
      ${colourful() ? `<div class="row block"><span class="row-lead">${tile('palette', '#2f7cf6')}<span class="row-label">Colourful Style</span></span><div class="seg" id="setup-tone" style="--n:2"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button></div></div>` : ''}
      <div class="row block"><span class="row-lead"><span class="tile">${svg('palette')}</span><span class="row-label">Accent Colour</span></span><div class="swatches" role="radiogroup" aria-label="Accent Colour">${ACCENTS.map(([k, c]) => `<button class="swatch" style="--c:${c}" role="radio" aria-checked="${k === (html.dataset.accent || 'green')}" aria-label="${k}" data-do="accent:${k}"></button>`).join('')}</div></div></div>`,
    drawn(root) {
      initSeg(root.querySelector('#setup-theme'), currentTheme(), (v) => { setAppTheme(v); setTimeout(() => root.dispatchEvent(new Event('wizarddraw')), canAnimate() ? 300 : 0); });
      const tone = root.querySelector('#setup-tone'); if (tone) initSeg(tone, colourTone(), setTone);
    },
    actions: { accent(k) { setAccent(k); syncTheme(); } },
  };
  const ready = {
    id: 'ready', title: 'Ready', text: 'Check this over. Everything can be changed later.',
    body(d) {
      const on = others(d).filter(([c]) => c.on).map(([c]) => c.name), line = (ic, c, title, sub) => row({ ic, c, title, sub, go: false });
      return `<div><div class="card overflow-hidden iconed">${line('server', '#0a84ff', 'UniFi Console', [d.host.trim(), version && `Protect ${version}`].filter(Boolean).join(' · '))}${line('doorbell', '#30d158', 'Doorbell', d.cams.find((c) => c.id === d.doorbell).name)}${line('camera', '#30b0c7', 'Cameras', on.join(', ') || 'None')}</div>
        <div class="section-foot">Next, the page shows a setup code. Scan it in the Home app on your iPhone.</div></div>`;
    },
  };

  createWizard({
    screen: 'setup', title: 'Set Up', data,
    steps: (d) => (d.demo ? [{ ...welcome, next: 'Start the Demo' }] : [welcome, login, devices, theme, ready]),
    async finish(d) {
      await api('POST', '/api/setup', d.demo ? { demo: true } : { host: d.host, key: d.key, doorbell: d.doorbell, out: others(d).filter(([c]) => !c.on).map(([c]) => c.id) });
      leaveTo('/');
    },
  });
}
