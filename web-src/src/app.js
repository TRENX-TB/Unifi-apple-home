/* ============================== DOORBELL HOMEKIT ============================== */
Object.assign(ICONS, {
  camera: 'M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7z',
  video: 'M4.5 6.5H13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H4.5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM15 10.6l6-3.2v9.2l-6-3.2',
  doorbell: 'M9 2.5h6a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM12 9.2a1.9 1.9 0 1 0 0-3.8a1.9 1.9 0 0 0 0 3.8zM12 18.2a2.3 2.3 0 1 0 0-4.6a2.3 2.3 0 0 0 0 4.6z',
  checkup: 'M9 4.5H6.5A1.5 1.5 0 0 0 5 6v13.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H15M9 3h6v3.4H9zM8.5 13.5l2.5 2.5 4.5-5',
  bug: 'M8 9.5a4 4 0 0 1 8 0V15a4 4 0 0 1-8 0zM9.2 6.3L7.6 4M14.8 6.3L16.4 4M8 10.5H4M8 14H4M8 16.2L5.2 19M16 10.5h4M16 14h4M16 16.2l2.8 2.8M12 9.8v9',
  doc: 'M13.5 3H7.5A1.5 1.5 0 0 0 6 4.5v15A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V7.5zM13.5 3v4.5H18M9 12.5h6M9 16.5h6',
  pen: 'M4 20l1-4.2L15.8 5l3.2 3.2L8.2 19zM13.8 7l3.2 3.2',
  pause: 'M8.5 5.5v13M15.5 5.5v13',
  expand: 'M7.5 3h9A1.5 1.5 0 0 1 18 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5v-15A1.5 1.5 0 0 1 7.5 3zM12 7.2v9.6M9.8 9.3L12 7.1l2.2 2.2M9.8 14.7L12 16.9l2.2-2.2',
  download: 'M12 4v11M7.5 10.8L12 15.3l4.5-4.5M5 19.5h14',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
});

/* ------------------------------ the connection: state, events and log come in by themselves ------------------------------ */
let NET = {
  send: (m, p, d) => api(m, p, d),
  text: async (p) => { const r = await fetch(p); if (!r.ok) throw new Error('The report could not be made'); return r.text(); },
  picture: async (cam = '', soon = false) => { const r = await fetch(`/api/snapshot.jpg?cam=${encodeURIComponent(cam)}${soon ? '&soon' : ''}&t=${Date.now()}`); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No picture'); return { blob: await r.blob(), at: Number(r.headers.get('X-Taken')) }; },
  open(on) {
    let ws, wait = 500, t; const hear = new Map(['state', 'event', 'log', 'raw', 'live'].map((k) => [k, on[k]]));
    const dial = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`); ws.binaryType = 'blob';
      ws.onopen = () => { wait = 500; on.up(); };
      ws.onmessage = (e) => { if (typeof e.data !== 'string') on.frame(e.data); else { const m = JSON.parse(e.data), fn = hear.get(m.t); if (typeof fn === 'function') fn.call(on, m.d); } };
      ws.onclose = () => { on.down(); clearTimeout(t); t = setTimeout(dial, wait); wait = Math.min(8000, wait * 1.7); };
    };
    dial();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && ws.readyState > 1) { clearTimeout(t); wait = 500; dial(); } });
    this.live = (v, cam) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'live', on: v, cam })); };
  },
  live() {},
};
let S = null, up = false, skew = 0, demoOn = false;
let leaveTo = (address) => location.replace(address);
let events = [], logs = [], raws = [];
const now = () => Date.now() + skew;
const PATHS = { console: '/api/console', doorbell: '/api/doorbell', camera: '/api/camera', checks: '/api/checks' };
const post = (p, d = {}) => NET.send('POST', p, d);

/* a toast holds one line: the first thing the message says. The whole of it is on the screen the fault belongs to */
const sorry = (e) => { const m = e.message || 'Something went wrong'; toast(m.length > 46 ? m.split(/(?<=\w)[.:;](?= |$)/)[0] : m.replace(/\.$/, ''), 'warn'); };

/* ------------------------------ words ------------------------------ */
function ago(t) {
  if (!t) return '—'; const s = Math.max(0, Math.round((now() - t) / 1000));
  return s < 10 ? 'Just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : s < 172800 ? 'Yesterday' : `${Math.floor(s / 86400)} days ago`;
}
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function when(t) { const d = new Date(t), today = new Date(); return now() - t < 3600000 ? ago(t) : d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
function span(ms) { const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? `${d} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : m ? `${m} min` : 'Under a minute'; }
const secs = (s) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);
const mbit = (k) => (k == null ? '' : k >= 1000 ? `${(k / 1000).toFixed(1)} Mbps` : `${k} kbps`);
const HOW = { copy: 'original', hw: 'converted', cpu: 'converted' };
const shapeOf = (w, h) => { const n = [[3 / 4, '3:4'], [9 / 16, '9:16'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9']].find(([x]) => Math.abs(w / h / x - 1) < 0.02); return `${n ? `${n[1]} ` : ''}${h > w ? 'tall' : h < w ? 'wide' : 'square'}`; };

/* ------------------------------ theme: Light, Dark or Colourful ------------------------------
   Colourful has its own style, Light or Dark, and colours only the page: a soft shade of your accent colour, or grey while something is wrong. */
const colourful = () => html.classList.contains('colourful'), currentTheme = () => (colourful() ? 'colourful' : html.classList.contains('dark') ? 'dark' : 'light'), colourTone = () => (load('ctone', 'dark') === 'light' ? 'light' : 'dark');
function setAppTheme(t) {
  if (t === 'colourful') setMood(mood, true);                              // the colour first, so turning Colourful on doesn't glide from a stale one
  html.classList.toggle('colourful', t === 'colourful');
  const base = t === 'colourful' ? colourTone() : t; sset(LG_KEY + 'theme', base); applyTheme(base); store('apptheme', t); syncTheme();
}
function setTone(v) { store('ctone', v); if (colourful()) { sset(LG_KEY + 'theme', v); applyTheme(v); } syncTheme(); }
function syncTheme() {
  for (const [id, v] of [['seg-theme', currentTheme()], ['setup-theme', currentTheme()], ['seg-ctone', colourTone()], ['setup-tone', colourTone()]]) if ($i(id)) setSeg($i(id), v);
  $i('row-ctone').classList.toggle('hidden', !colourful());
  if (colourful()) { const c = getComputedStyle(html).getPropertyValue('--mbg').trim(); if (c) $i('meta-theme-color').setAttribute('content', c); }          // the status bar takes the page's colour
}
/* 'cool': your accent colour. 'off': grey, for a fault or no server. Nothing: not known yet, so it stays as it is. */
let mood = load('mood', '') === 'off' ? 'off' : 'cool', moodT = 0, settled = false;
function setMood(m, force) {
  if (!m) return; const changed = !html.classList.contains(`mood-${m}`), fade = colourful() && changed && settled && canAnimate(); settled ||= !force; if (!force && !changed) return;
  if (fade) { clearTimeout(moodT); html.classList.add('mood-fade'); moodT = setTimeout(() => { html.classList.remove('mood-fade'); syncTheme(); GLens.recap(); }, 364); }          // glides once; the glass and the status bar catch up after it
  mood = m; for (const x of ['cool', 'off']) html.classList.toggle(`mood-${x}`, x === m); store('mood', m);
  if (!fade && colourful() && changed) { html.classList.add('mood-snap'); requestAnimationFrame(() => { syncTheme(); requestAnimationFrame(() => html.classList.remove('mood-snap')); }); }
}
$i('accent-picker').addEventListener('click', syncTheme);
$i('reset-label').closest('.row').addEventListener('click', () => { if (sget(LG_KEY + 'theme', null) === null) { html.classList.remove('colourful'); store('apptheme', ''); store('ctone', 'dark'); syncTheme(); } });          // the kit's reset doesn't know Colourful

/* ------------------------------ settings: shown at once, kept by the server ------------------------------ */
const pend = {};
const setting = (k) => { const p = pend[k], [g, n] = k.split('.'), v = S?.settings[g]?.[n]; if (p && (p.until < Date.now() || (p.done && v === p.v))) delete pend[k]; return pend[k] ? pend[k].v : v; };
async function change(k, v) {
  const [g, n] = k.split('.'), mine = pend[k] = { v, until: Date.now() + 8000 };
  renderSettings();
  try { await post('/api/settings', { [g]: { [n]: v } }); mine.done = true; } catch (e) { if (pend[k] === mine) delete pend[k]; sorry(e); renderSettings(); }
}

/* ------------------------------ pictures: always in the camera's own shape ------------------------------ */
/** All of a picture in its box: nothing cut off, nothing stretched. Its upper corners are the card's. */
function paintIn(cv, bmp) {
  const g = cv.getContext('2d'), r = { width: cv.offsetWidth, height: cv.offsetHeight }; if (r.width < 4) return;
  const k = Math.min(2, devicePixelRatio || 1), w = Math.round(r.width * k), h = Math.round(r.height * k);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  g.clearRect(0, 0, w, h); if (!bmp) return;
  const c = parseFloat(getComputedStyle(cv.parentNode).borderTopLeftRadius) * k || 0, s = Math.min(w / bmp.width, h / bmp.height), snap = (x, all) => (Math.abs(x - all) < 4 ? all : x), dw = snap(bmp.width * s, w), dh = snap(bmp.height * s, h);
  g.save(); g.beginPath(); g.moveTo(0, h); g.lineTo(0, c); g.arcTo(0, 0, c, 0, c); g.lineTo(w - c, 0); g.arcTo(w, 0, w, c, c); g.lineTo(w, h); g.closePath(); g.clip();
  g.imageSmoothingQuality = 'high'; g.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh); g.restore();
  GLens.liveDirty();
}
/** A picture that's live by itself for as long as it can be seen. who() says whose: { id, name, sub, ready }, or nothing yet. */
function livePicture(el, screen, none, who) {
  const cv = $i(el), at = (k) => $i(`${el}-${k}`); let id = '', took = 0, live = false, fed = false, paused = false, bmp = null, busy = false, frames = 0, err = '', loading = false, retry = 0;
  const shape = (w, h) => { if (w > 0 && h > 0) setVar(at('card'), '--ratio', String(Math.round((w / h) * 1000) / 1000)); };
  const paint = () => paintIn(cv, bmp);
  function take(b) { const old = bmp; bmp = b; if (!old || old.width !== b.width || old.height !== b.height) shape(b.width, b.height); paint(); old?.close?.(); at('none').classList.toggle('hidden', !!bmp); }
  async function refresh() {
    const w = who(), mine = id; if (loading || live || !w) return; loading = true;
    try { const p = await NET.picture(w.id), b = await createImageBitmap(p.blob); if (mine === id && !(live && frames)) { take(b); took = p.at || now(); err = ''; } } catch (e) { if (mine === id) err = e.message; }
    loading = false; words();
  }
  function words() {
    const w = who(), busy = 'Getting a picture…';
    setText(at('name'), w?.name || none[0]);
    setText(at('sub'), !w ? none[1] : live && frames ? 'Live' : took ? `${paused ? 'Paused' : 'Picture'}, ${ago(took).toLowerCase()}` : err || busy);
    setText(at('msg'), !w ? none[2] : err || busy);
    setText(at('live-t'), paused ? 'Live' : 'Pause'); setIcon(at('live-ic'), paused ? 'play' : 'pause'); at('live').classList.toggle('is-disabled', !w || !up);
  }
  function stop(tell = true) { if (!live) return; live = fed = false; if (tell) NET.live(false, id); if (frames) took = now(); words(); }
  /** Live when it can be seen and there's something to see. */
  function sync() {
    const w = who(); if (w && w.id !== id) { stop(); id = w.id; took = retry = 0; paused = false; err = ''; bmp?.close?.(); bmp = null; paint(); at('none').classList.remove('hidden'); const b = w.still?.(); if (b) take(b); if (w.w) shape(w.w, w.h); }
    const go = LG.screen === screen && !document.hidden && up && !paused && !!w?.ready && now() > retry;
    if (go && !live) { live = true; fed = false; frames = 0; NET.live(true, id); } else if (!go && live) stop();
    words();
  }
  at('live').addEventListener('click', () => { paused = !paused; retry = 0; sync(); });
  addEventListener('resize', () => requestAnimationFrame(paint));
  document.addEventListener('visibilitychange', () => { sync(); if (!document.hidden && !live && LG.screen === screen) refresh(); });
  return {
    refresh, sync, paint, shape, get live() { return live; }, get paused() { return paused; },
    async frame(blob) { if (!live || !fed || busy) return; busy = true; const mine = id; try { const b = await createImageBitmap(blob); if (live && mine === id) { take(b); err = ''; if (!frames++) words(); } } catch (e) { /* a broken picture: the next one comes right after */ } busy = false; },
    told(m) { if (!live || (m.cam && m.cam !== id)) return; if (m.on) { fed = true; return; } err = m.error || ''; stop(false); retry = now() + 4000; setTimeout(sync, 4200); },
    age: () => (took ? now() - took : Infinity),
  };
}
const Shot = livePicture('shot', 'home', ['Doorbell', 'Not connected', 'No doorbell yet'], () => S?.cam && { id: S.doorbell, name: S.cam.name, w: S.cam.w, h: S.cam.h, ready: S.hub?.status === 'live' });
let camOpen = '';
const camOf = (id) => S?.cams?.find((c) => c.id === id);
const Look = livePicture('look', 'cam', ['Camera', 'Not connected', 'No picture yet'], () => { const c = camOf(camOpen); return c && { id: c.id, name: model(c.model) || 'Live Picture', w: c.w, h: c.h, still: () => Tiles.copy(c.id), ready: c.online !== false && !c.gone }; });

/* ------------------------------ building rows ------------------------------ */
const model = (m) => String(m || '').replace(/^UVC /, '');
const tile = (ic, c) => `<span class="tile" style="--t:${c}">${icon(ic)}</span>`;
const chev = () => icon('chev', 'chev');
function row({ ic, c, title, sub = '', dot, value = '', attr = '', go = true }) {
  const inner = `<span class="row-lead grow">${tile(ic, c)}<span class="row-text"><span class="row-label truncate">${esc(title)}</span>${sub || dot !== undefined ? `<span class="row-sub flex items-center gap-1_5">${dot !== undefined ? `<span class="dot ${dot}"></span>` : ''}<span class="truncate tnum">${esc(sub)}</span></span>` : ''}</span></span>`;
  const trail = value || go ? `<span class="row-trail">${value ? `<span class="row-value small tnum">${esc(value)}</span>` : ''}${go ? chev() : ''}</span>` : '';
  return go ? `<button class="row" ${attr}>${inner}${trail}</button>` : `<div class="row static" ${attr}>${inner}${trail}</div>`;
}
const list = (el, h) => { if (el._h !== h) LG.whenIdle(() => setHTML(el, h)); };

/* ------------------------------ Doorbell (home) ------------------------------ */
const DOT = { online: '', connecting: 'busy', offline: 'red', off: 'idle' };
const LV = { ok: '', warn: 'warn', setup: 'blue', busy: 'busy' };
const NOTICE = { console: ['server', '#0a84ff', 'Connect Console'], doorbell: ['doorbell', '#30d158', 'Choose Doorbell'], pair: ['home', '#ff9f0a', 'Show Setup Code'], debug: ['checkup', '#ff453a', 'Run Checks'] };
const streamRow = (title) => { const h = S.hub; return row({ ic: 'camera', c: '#30b0c7', title, dot: { live: '', connecting: 'busy', error: 'red' }[h.status] ?? 'idle', sub: h.status === 'live' ? [`${h.w}×${h.h}`, `${Math.round(h.fps || 0)} fps`, mbit(h.kbps)].filter(Boolean).join(' · ') : h.status === 'connecting' ? 'Opening…' : h.status === 'error' ? h.error : 'Starts once there’s a doorbell', attr: 'data-check="stream"' }); };
const viewLine = (v) => (v.state !== 'playing' && v.state !== 'ended' ? 'Opening…' : [`${v.w || '?'}×${v.h || '?'}`, HOW[v.how], v.kbps && v.state === 'playing' ? mbit(v.kbps) : ''].filter(Boolean).join(' · '));
function renderHome() {
  const o = up ? S.overall : { level: 'warn', text: 'No Server', title: 'Server Not Reached', sub: 'This page lost its connection. It’s trying again by itself', go: '' };
  setText($i('status-text'), demoOn ? 'Demo' : o.text); setClass($i('status-dot'), `dot ${LV[o.level] ?? 'idle'}`);
  setMood({ warn: 'off', busy: '' }[o.level] ?? 'cool');
  const n = $i('notice'), show = o.level === 'setup' || o.level === 'warn', [ic, c, label] = NOTICE[o.go] || ['info', '#ff453a', ''];
  n.classList.toggle('hidden', !show);
  if (show) { setIcon($i('notice-ic'), ic); setVar($i('notice-tile'), '--t', o.level === 'warn' ? '#ff453a' : c); setText($i('notice-title'), o.title); setText($i('notice-sub'), o.sub); setText($i('notice-btn'), o.level === 'warn' && o.go !== 'debug' ? 'Open Settings' : label); $i('notice-btn').classList.toggle('hidden', !label); $i('notice-btn').dataset.go = o.go; }
  if (S.cam?.w) Shot.shape(S.cam.w, S.cam.h);
  const { events: ev, homekit: hk } = S, ring = events.find((e) => e.kind === 'ring' && !e.test);
  list($i('now-list'), [
    streamRow('Video'),
    row({ ic: 'bell', c: '#ff9f0a', title: 'Rings', dot: DOT[ev.reach], sub: S.ringing ? 'Ringing now' : ev.status === 'ok' ? (ring ? `Last one ${ago(ring.at).toLowerCase()}` : 'Listening, none so far') : ev.reach === 'offline' ? 'Connection lost' : ev.reach === 'connecting' ? 'Connecting…' : 'Not connected', attr: 'data-check="events"' }),
    row({ ic: 'home', c: '#ff375f', title: 'Apple Home', dot: hk.status === 'error' ? 'red' : hk.status === 'starting' ? 'busy' : hk.status !== 'ready' ? 'idle' : !hk.paired ? 'blue' : hk.listening ? '' : 'warn', sub: hk.status === 'error' ? 'Not running' : hk.status !== 'ready' ? 'Starts once there’s a doorbell' : !hk.paired ? 'Ready to be added' : hk.listening ? `${hk.listening} ${hk.listening === 1 ? 'device' : 'devices'} listening` : hk.connected ? 'Connected, not listening' : 'Nobody connected', attr: 'data-check="paired"' }),
    ...watching(S.doorbell),
  ].join(''));
  Shot.sync();
}

/* ------------------------------ Cameras: a still picture of each, taken anew for as long as they can be seen ------------------------------ */
const CAM = (c) => (c.gone ? ['red', 'Not on the console any more'] : c.online === false ? ['red', 'Offline'] : c.off ? ['idle', 'Left out of Apple Home'] : c.reach === 'offline' ? ['red', 'Console not reached'] : c.reach === 'connecting' ? ['busy', 'Connecting…'] : c.home.status === 'error' ? ['red', 'HomeKit isn’t running'] : c.home.paired ? ['', 'In Apple Home'] : ['blue', 'Not in Apple Home yet']);
const toAdd = () => (S?.cams || []).filter((c) => !c.off && !c.gone && c.online !== false && !c.home.paired && c.home.status === 'ready');
const watching = (id) => S.streams.filter((v) => v.cam === id).map((v) => row({ ic: 'video', c: '#5e5ce6', title: `Watching: ${v.who}`, dot: v.state === 'playing' ? '' : 'busy', sub: viewLine(v), attr: `data-view="${v.n}"` }));
const Tiles = (() => {
  const all = new Map(), box = $i('cam-grid'); let going = false;
  function make(id) {
    const el = document.createElement('button'); el.className = 'card cam'; el.dataset.cam = id;
    el.innerHTML = `<span class="shot-box"><canvas aria-hidden="true"></canvas><span class="shot-none">${icon('camera')}<span></span></span></span><span class="shot-bar"><span class="row-text"><span class="row-label truncate"></span><span class="row-sub flex items-center gap-1_5"><span class="dot"></span><span class="truncate"></span></span></span>${chev()}</span>`;
    const [cv, none, name, dot, sub] = ['canvas', '.shot-none', '.row-label', '.dot', '.row-sub .truncate'].map((q) => el.querySelector(q)); return { el, cv, none, name, dot, sub, bmp: null, at: 0, err: '' };
  }
  function render() {
    const ids = S.cams.map((c) => c.id), now = [...all.keys()];
    if (ids.join() !== now.join()) LG.whenIdle(() => { const want = S.cams.map((c) => c.id); for (const [id, t] of all) if (!want.includes(id)) { t.bmp?.close?.(); t.el.remove(); } const kept = new Map(all); all.clear(); for (const id of want) { const t = kept.get(id) || make(id); all.set(id, t); box.appendChild(t.el); } words(); refresh(); });
    words();
  }
  function words() { for (const c of S.cams) { const t = all.get(c.id); if (!t) continue; const [dot, text] = CAM(c), busy = S.streams.some((v) => v.cam === c.id); setText(t.name, c.name); setClass(t.dot, `dot ${dot}`); setText(t.sub, busy ? 'Being watched' : text); setText(t.none.lastChild, t.err || (c.gone || c.online === false ? 'No picture' : 'Getting a picture…')); t.none.classList.toggle('hidden', !!t.bmp); } }
  /** Three at a time, the ones furthest up first. soon: somebody has just come here and may tap one next, so the server opens their streams already. */
  async function refresh(soon = false) {
    if (going || !S || !up) return; going = true; const line = S.cams.filter((c) => !c.gone && c.online !== false && now() - (all.get(c.id)?.at || 0) > 9000);
    const one = async () => { for (let c; (c = line.shift());) { if (LG.screen !== 'cams' || document.hidden) return; const t = all.get(c.id); if (!t) continue; try { const p = await NET.picture(c.id, soon), b = await createImageBitmap(p.blob); t.bmp?.close?.(); t.bmp = b; t.at = now(); t.err = ''; paintIn(t.cv, b); } catch (e) { t.err = e.message; t.at = now(); } words(); } };
    await Promise.all([one(), one(), one()]); going = false;
  }
  const paint = () => all.forEach((t) => paintIn(t.cv, t.bmp));
  addEventListener('resize', () => requestAnimationFrame(paint));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && LG.screen === 'cams') refresh(); });
  /** What the tile shows, for the camera's own screen to start with. */
  const copy = (id) => { const b = all.get(id)?.bmp; if (!b) return null; const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); return c; };
  return { render, refresh, paint, copy };
})();
function renderCams() {
  const add = toAdd(), n = add.length, ready = !!S.doorbell, none = !S.cams.length, show = none || n > 0;
  $i('badge-cams').classList.toggle('hidden', !n); $i('cams-notice').classList.toggle('hidden', !show);
  if (show) {
    setIcon($i('cams-ic'), none ? 'camera' : 'home'); setVar($i('cams-tile'), '--t', none ? '#30b0c7' : '#ff9f0a');
    setText($i('cams-title'), !ready ? 'Doorbell First' : none ? 'No Other Cameras' : n === 1 ? '1 Camera to Add' : `${n} Cameras to Add`);
    setText($i('cams-sub'), !ready ? 'Choose your doorbell in Settings. Every other camera on your console then shows up here' : none ? 'Cameras you add to UniFi Protect show up here by themselves' : n === 1 ? `${add[0].name} isn’t in Apple Home yet` : 'Scan one code after another. This page moves on by itself');
    setText($i('cams-btn'), !ready ? 'Open Settings' : n === 1 ? 'Show Setup Code' : 'Start Adding'); $i('cams-btn').classList.toggle('hidden', ready && none);
  }
  Tiles.render(); if (LG.screen === 'cam') renderCam();
}
function openCam(id, from) { camOpen = id; const c = camOf(id); if (!c) return; renderCam(); LG.push('cam', c.name, from); }
const camPend = {};
const camOn = (c) => { const p = camPend[c.id]; if (p && (p.until < Date.now() || (p.done && p.v === !c.off))) delete camPend[c.id]; return camPend[c.id] ? camPend[c.id].v : !c.off; };
function renderCam() {
  const c = camOf(camOpen); if (!c) { if (LG.screen === 'cam') LG.back(); return; } const on = camOn(c), h = c.hub, hk = c.home;
  setText($i('cam-title'), c.name); setSwitch($i('cam-home').querySelector('.switch'), on);
  setText($i('cam-home-sub'), !on ? 'Left out' : hk.status === 'error' ? hk.error : hk.paired ? (hk.connected ? `In your home, ${hk.connected} connected` : 'In your home') : hk.status === 'ready' ? 'Ready to be added' : 'Starting…');
  $i('cam-pair').classList.toggle('hidden', !on || hk.status !== 'ready'); setText($i('cam-pair-sub'), hk.paired ? 'Already used' : 'Scan it in the Home app');
  setText($i('cam-foot'), on ? 'It’s an ordinary camera in the Home app and on your Apple TV.' : 'If it was in Apple Home, remove it there as well. Its place is kept in case you turn it on again.');
  list($i('cam-now'), [row({ ic: 'camera', c: '#30b0c7', title: 'Video', go: false, dot: c.reach !== 'online' ? DOT[c.reach] : { live: '', connecting: 'busy', error: 'red' }[h.status] ?? 'idle',
    sub: c.gone ? 'Not on the console any more' : c.online === false ? 'Offline' : c.reach !== 'online' ? CAM({ ...c, off: false })[1] : h.status === 'live' ? [`${h.w}×${h.h}`, `${Math.round(h.fps || 0)} fps`, mbit(h.kbps)].filter(Boolean).join(' · ') : h.status === 'connecting' ? 'Opening…' : h.status === 'error' ? h.error : c.w ? `${c.w}×${c.h}, opens when it’s watched` : 'Opens when it’s watched' }), ...watching(c.id)].join(''));
  if (LG.screen === 'cam') Look.sync();
}
async function showCam(id, v) { const mine = camPend[id] = { v, until: Date.now() + 8000 }; renderCam(); try { await post(PATHS.camera, { id, home: v }); mine.done = true; } catch (e) { if (camPend[id] === mine) delete camPend[id]; sorry(e); renderCam(); } }

/* ------------------------------ Debug ------------------------------ */
const KIND = { ring: ['bell', '#ff9f0a'], view: ['video', '#5e5ce6'], system: ['info', '#8e8e93'], other: ['bell', '#8e8e93'] };
const CK = { ok: ['', 'Working', '#30d158', 'check'], warn: ['warn', 'Worth a Look', '#ff9f0a', 'info'], fail: ['red', 'Not Working', '#ff453a', 'close'], skip: ['idle', 'Skipped', '#8e8e93', 'minus'], wait: ['idle', 'Not Checked Yet', '#8e8e93', 'timer'], run: ['busy', 'Checking…', '#0a84ff', 'timer'] };
const TILES = { console: '#0a84ff', doorbell: '#30d158', events: '#ff9f0a', picture: '#30b0c7', stream: '#30b0c7', cameras: '#30b0c7', convert: '#5e5ce6', network: '#0a84ff', announce: '#8e8e93', paired: '#ff375f' };
let ckOpen = '', vwOpen = 0;
function renderDebug() {
  const { items, running, at } = S.checks, v = S.streams.length ? S.streams : S.lastStream ? [S.lastStream] : [], hk = S.homekit;
  setText($i('ring-t'), S.ringing ? 'Ringing…' : 'Test Ring');
  const from = S.cams.filter((c) => ['live', 'connecting', 'error'].includes(c.hub.status)).map((c) => row({ ic: 'camera', c: '#30b0c7', title: `From ${c.name}`, dot: { live: '', connecting: 'busy', error: 'red' }[c.hub.status], sub: c.hub.status === 'live' ? [`${c.hub.w}×${c.hub.h}`, `${Math.round(c.hub.fps || 0)} fps`, mbit(c.hub.kbps)].filter(Boolean).join(' · ') : c.hub.status === 'error' ? c.hub.error : 'Opening…', attr: `data-cam="${esc(c.id)}"` }));
  list($i('video-list'), [streamRow('From the Doorbell'), ...from, ...v.map((x) => row({ ic: 'video', c: '#5e5ce6', title: `To ${x.who}`, dot: x.state === 'ended' ? (x.error ? 'red' : 'idle') : x.state === 'playing' ? '' : 'busy', sub: x.error || [x.cam === S.doorbell ? '' : x.name, viewLine(x)].filter(Boolean).join(' · '), value: x.state === 'ended' ? when(x.since) : '', attr: `data-view="${x.n}"` }))].join(''));
  setText($i('video-foot'), v.length ? '' : 'Open the doorbell or a camera in the Home app. What’s sent to your Apple TV or iPhone shows up here.'); $i('video-foot').classList.toggle('hidden', !!v.length);
  setText($i('checks-run'), running ? 'Checking…' : 'Run All');
  const bad = items.filter((x) => x.status === 'fail').length, meh = items.filter((x) => x.status === 'warn').length;
  list($i('checks-list'), items.map((x) => row({ ic: x.icon, c: TILES[x.id], title: x.title, dot: CK[x.status][0], sub: x.detail || CK[x.status][1], attr: `data-check="${x.id}"` })).join(''));
  setText($i('checks-foot'), at && !running && items.every((x) => x.status !== 'wait') ? `${bad ? `${bad} not working` : meh ? `Working, ${meh} worth a look` : 'Everything works'}. Checked ${ago(at).toLowerCase()}.` : 'Follows the whole way from the doorbell button to your Apple TV.');
  setText($i('mode-note'), setting('video.mode') === 'convert' ? `Made anew by ${S.caps.hw.ok ? 'Quick Sync' : 'the processor'}, smaller` : S.hub.w ? (S.hub.codec === 'hevc' ? 'Converted, because it’s H.265' : `${S.hub.w}×${S.hub.h}, untouched`) : 'The doorbell’s picture, untouched');
  const z = hk.sizes || []; setText($i('size-note'), z.length ? `${z[0].join('×')} and smaller, ${shapeOf(...z[0])}` : 'Starts once there’s a doorbell');
  const el = $i('if-sel'); if (document.activeElement !== el) setHTML(el, `<option value="">Automatic</option>${S.ifaces.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${esc(i.ip)})</option>`).join('')}${setting('homekit.iface') && !S.ifaces.some((i) => i.name === setting('homekit.iface')) ? `<option value="${esc(setting('homekit.iface'))}">${esc(setting('homekit.iface'))} (gone)</option>` : ''}`);
  setTextId('if-val', setting('homekit.iface') || 'Automatic'); setTextId('if-sub', hk.ip ? `${hk.ip} on ${hk.iface}` : 'How Apple Home finds it');
  list($i('recent-list'), events.slice(0, 8).map((e) => { const [ic, c] = KIND[e.kind] || KIND.system; return row({ ic, c, title: e.title, dot: e.ok === undefined ? undefined : e.ok ? '' : 'red', sub: [when(e.at), e.detail, e.secs != null ? `${secs(e.secs)} long` : ''].filter(Boolean).join(' · '), go: false }); }).join('') || row({ ic: 'activity', c: '#8e8e93', title: 'Nothing Yet', sub: 'Rings and live views show up here', go: false }));
  const w = logs.filter((x) => x.level === 'warn' || x.level === 'error').length; setTextId('log-sub', w ? `${w} ${w === 1 ? 'warning' : 'warnings'}` : 'No warnings');
  if (LG.screen === 'check') renderCheck(); if (LG.screen === 'view') renderView(); if (LG.screen === 'log') renderLog();
}
function openCheck(id, from) {
  ckOpen = id; if (!S.checks.at && !S.checks.running) post(PATHS.checks).catch(sorry);
  renderCheck(); LG.push('check', S.checks.items.find((x) => x.id === id)?.title || 'Check', from);
}
function renderCheck() {
  const x = S.checks.items.find((i) => i.id === ckOpen), st = CK[x?.status || 'run'];
  setText($i('ck-title'), x?.title || 'Checking…'); setIcon($i('ck-ic'), st[3]); setVar($i('ck-tile'), '--t', st[2]); setText($i('ck-status'), st[1]); setText($i('ck-detail'), x?.detail || '');
  $i('ck-detail').classList.toggle('hidden', !x?.detail);
  $i('ck-fix-box').classList.toggle('hidden', !x?.fix); setText($i('ck-fix'), x?.fix || ''); $i('ck-hint-box').classList.toggle('hidden', !x?.hint); setText($i('ck-hint'), x?.hint || ''); setText($i('ck-what'), x?.what || '');
  $i('ck-run').classList.toggle('is-disabled', S.checks.running);
}
function openView(n, from) { vwOpen = n; renderView(); LG.push('view', 'Live View', from); }
function renderView() {
  const v = S.streams.find((x) => x.n === vwOpen) || (S.lastStream?.n === vwOpen ? S.lastStream : null); if (!v) return; const l = v.lost;
  const rows = [['Camera', v.name || '—'], ['To', v.who], ['State', { preparing: 'Starting', starting: 'Starting', playing: 'Playing', ended: v.why ? v.why[0].toUpperCase() + v.why.slice(1) : 'Ended' }[v.state] || v.state], ['Started', when(v.since)], ['First Picture', v.firstMs ? `After ${(v.firstMs / 1000).toFixed(1)} s` : '—'],
    ['Sent', v.w ? `${v.w}×${v.h}, ${shapeOf(v.w, v.h)}` : '—'], ['Picture', { copy: 'Original', hw: 'By Quick Sync', cpu: 'By the processor' }[v.how] || '—'], ['Pictures per Second', v.fps || '—'], ['Data', mbit(v.kbps) || '—'],
    ['Off the Beat', v.off == null ? '—' : `${v.off} ms`], ['Lost on the Way', l ? `${l.now} %${l.all ? `, ${l.all} packets in all` : ''}` : 'Not reported'], ['Round Trip', l?.rtt != null ? `${l.rtt} ms` : '—'], ['Sound', v.sound ? 'On' : 'Off'],
    ['Apple Home Asked For', v.asked ? `${v.asked.w}×${v.asked.h}` : '—'], ['Connection', v.slow ? 'Slow, away from home' : v.eased ? 'Loses data, so a lighter picture' : v.narrow ? 'At home, but not at full speed' : 'At home'], ['Pictures Sent', String(v.frames)]];
  list($i('vw-list'), rows.map(([k, x]) => `<div class="row static"><span class="row-label">${k}</span><span class="row-value small tnum">${esc(x)}</span></div>`).join(''));
}
let logV = 'log', warnOnly = false;
function renderLog() {
  if (logV === 'log') setHTML($i('log-box'), logs.filter((x) => !warnOnly || x.level === 'warn' || x.level === 'error').slice(-300).reverse().map((x) => `<div class="l"><span class="t tnum">${clock(x.at)}</span><span class="${x.level.toUpperCase()}">${esc(x.msg)}</span></div>`).join('') || '<div class="l"><span class="t">Nothing here</span></div>');
  else setHTML($i('raw-box'), raws.map((r) => `<div class="l"><span class="t tnum">${clock(r.at)}</span><pre>${esc(`${r.type} ${r.item.type || ''}${S.doorbell && r.item.device && r.item.device !== S.doorbell ? ' (another camera)' : ''}\n${JSON.stringify(r.item)}`)}</pre></div>`).join('') || '<div class="l"><span class="t">Nothing has come in yet</span></div>');
}

/* ------------------------------ Settings ------------------------------ */
const editing = (el) => document.activeElement === el;
function renderSettings() {
  if (!S) return; const { console: con, cam, homekit: hk } = S;
  if (!editing($i('con-host')) && $i('con-host')._s !== con.host) { $i('con-host').value = $i('con-host')._s = con.host; }
  setClass($i('con-dot'), `dot ${DOT[con.reach]}`);
  $i('con-sub').classList.toggle('truncate', con.status !== 'error');
  setTextId('con-sub', con.status === 'ok' ? `Protect ${con.version || ''}, ${con.ms} ms` : con.status === 'error' ? con.error : con.reach === 'off' ? 'Not connected' : 'Connecting…');
  setTextId('key-sub', con.hasKey ? 'Saved. Paste a new one to replace it' : 'From UniFi Protect'); setAttr($i('con-key'), 'placeholder', con.hasKey ? '••••••••••••' : 'Paste it here');
  const opts = [...S.cameras].sort((a, b) => b.score - a.score);
  if (!editing($i('db-sel'))) setHTML($i('db-sel'), (S.doorbell && opts.some((c) => c.id === S.doorbell) ? '' : '<option value="" disabled selected>Choose…</option>') + opts.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.model ? ` (${esc(model(c.model))})` : ''}</option>`).join(''));
  if (S.doorbell && !editing($i('db-sel'))) $i('db-sel').value = S.doorbell; $i('db-sel').disabled = !opts.length;
  setTextId('db-name', cam?.name || (opts.length ? 'Choose Your Doorbell' : 'Doorbell')); setTextId('db-sub', cam ? model(cam.model) || 'Chosen' : opts.length ? `${opts.length} cameras found` : 'Connect the console first');
  setTextId('hk-sub', hk.status === 'error' ? 'Not running' : hk.paired ? 'In your home' : hk.status === 'ready' ? 'Show the setup code' : 'Starts once there’s a doorbell');
  const nm = setting('homekit.name'); if (!editing($i('hk-name')) && $i('hk-name')._s !== nm) $i('hk-name').value = $i('hk-name')._s = nm;
  $$('select[data-set]').forEach((el) => { const v = setting(el.dataset.set); if (v === undefined) return; if (!editing(el) && el.value !== v) el.value = v; const t = el.closest('.row').querySelector('.row-value'); if (t && el.id !== 'if-sel') setText(t, el.options[el.selectedIndex]?.text || ''); });
  $$('[data-switch]').forEach((b) => setSwitch(b.querySelector('.switch'), !!setting(b.dataset.switch)));
  $$('[data-seg]').forEach((el) => { if (!el.matches('.held')) setSeg(el, setting(el.dataset.seg)); });
  setTextId('about-ver', S.version); setTextId('about-up', span(now() - S.startedAt));
}

/* ------------------------------ Add to Apple Home: the doorbell, one camera, or one camera after another ------------------------------ */
let code = '', pairCam = '', tour = null;
function openPair(id, from, all) { pairCam = id; tour = all ? { of: toAdd().length, done: 0, skip: new Set() } : null; LG.push('pair', id ? camOf(id).name : 'Apple Home', from); renderPair(); }
async function renderPair() {
  if (LG.screen !== 'pair') return; const c = pairCam ? camOf(pairCam) : null; if (pairCam && !c) { LG.back(); return; } const hk = c ? c.home : S.homekit, name = c ? c.name : S.homekit.name, mine = pairCam, done = hk.paired && !tour;
  setText($i('pair-title'), c ? c.name : 'Apple Home'); setTextId('header-title', c ? c.name : 'Apple Home');
  $i('pair-steps').classList.toggle('hidden', done); $i('pair-qr').classList.toggle('hidden', done); $i('pair-skip').classList.toggle('hidden', !tour || hk.paired || !after());
  setText($i('pair-sub'), hk.status !== 'ready' ? (hk.error || (c ? 'This camera isn’t offered to Apple Home right now' : 'HomeKit starts once a doorbell has been chosen')) : done ? `“${name}” is in your home. Share it from the Home app; the code only works again after Forget All Homes.` : tour && tour.of > 1 ? `Camera ${tour.done + tour.skip.size + 1} of ${tour.of}. The code is the same for all of them` : `Setup code for “${name}”`);
  setText($i('pair-tip'), `Reading this on the iPhone itself? Copy the code, then choose More Options in Home and pick ${c ? `“${name}”` : 'the doorbell'}.`);
  setText($i('pair-reset-foot'), c ? 'As if this camera was new. Remove it in the Home app as well, then add it again.' : 'Makes a new setup code. Remove the doorbell in the Home app as well, then add it again.');
  try { const p = await NET.send('GET', `/api/pairing?cam=${encodeURIComponent(mine)}`); if (mine !== pairCam) return; code = p.code; setText($i('pair-code'), p.code); setHTML($i('pair-qr'), `<svg viewBox="0 0 ${p.qr.n} ${p.qr.n}" shape-rendering="crispEdges" role="img" aria-label="Setup code"><path d="${p.qr.d}" fill="#000"/></svg>`); $i('pair-copy').classList.remove('hidden'); } catch (e) { if (mine !== pairCam) return; code = ''; setText($i('pair-code'), ''); setHTML($i('pair-qr'), ''); $i('pair-qr').classList.add('hidden'); $i('pair-copy').classList.add('hidden'); }
}
/** The next camera to add, if there is one. */
const after = () => toAdd().find((c) => c.id !== pairCam && !tour.skip.has(c.id));
function nextPair() { const n = after(); if (!n) { tour = null; LG.back(); return; } pairCam = n.id; if (canAnimate()) $i('pair-card').animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' }); renderPair(); }
/** Something was added or removed, by whoever holds the phone. */
let pairedWas = null;
function pairedNow() {
  const now = new Map([['', S.homekit.paired], ...S.cams.map((c) => [c.id, c.home.paired])]), was = pairedWas; pairedWas = now; if (!was) return;
  for (const [id, yes] of now) { if (!was.has(id) || was.get(id) === yes) continue; const c = camOf(id); if (yes) toast(`${c ? c.name : 'Doorbell'} is in Apple Home`, 'ok'); if (id !== pairCam) continue; if (yes && tour) { tour.done++; setTimeout(nextPair, 900); } renderPair(); }
}

/* ------------------------------ doing things ------------------------------ */
const DO = {
  async ring() { const e = (await post('/api/test/ring')).event; toast(e ? (e.ok ? e.detail : `Rang, but: ${e.detail}`) : 'Rang', e?.ok ? 'ok' : 'warn'); },
  async checks() { await post(PATHS.checks); },
  async pair(from) { openPair('', from); },
  async report() { const t = await NET.text('/api/report'); toast(await copyText(t) ? 'Report copied' : 'Couldn’t copy. Save it as a file instead', 'ok'); },
  async save() { const a = document.createElement('a'), t = await NET.text('/api/report'), u = URL.createObjectURL(new Blob([t], { type: 'text/plain' })); a.href = u; a.download = 'doorbell-homekit-report.txt'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); },
  async reconnect() { toast('Reconnecting…', 'info'); await post('/api/reconnect'); toast('Connected to UniFi', 'ok'); },
  async restart() { toast('Restarting HomeKit…', 'info'); await post('/api/homekit/restart'); toast('HomeKit is back', 'ok'); },
};
const act = (k, from) => { DO[k](from).catch(sorry); };
const goTo = (id) => { LG.switchTab('settings'); setTimeout(() => { const el = $i(id); el.scrollIntoView({ block: 'center', behavior: canAnimate() ? 'smooth' : 'auto' }); flashEl(el.querySelector('.card')); }, 240); };
function runChecks() { LG.switchTab('debug'); if (S && !S.checks.running) DO.checks().catch(sorry); }
function follow(go, from) { if (go === 'console') goTo('set-console'); else if (go === 'doorbell') goTo('set-doorbell'); else if (go === 'pair') DO.pair(from); else if (go === 'debug') runChecks(); else LG.switchTab('debug'); }

document.addEventListener('click', (e) => {
  const hit = (s) => e.target.closest(s); let b;
  if ((b = hit('[data-push]'))) { LG.push(b.dataset.push, $i(`screen-${b.dataset.push}`).dataset.title, b); }
  else if (!S) { if (hit('.row') && !html.classList.contains('in-setup')) toast('Not connected to the server yet', 'warn'); }
  else if ((b = hit('[data-check]'))) openCheck(b.dataset.check, b);
  else if ((b = hit('[data-view]'))) openView(+b.dataset.view, b);
  else if ((b = hit('[data-cam]'))) openCam(b.dataset.cam, b);
  else if ((b = hit('[data-do]'))) act(b.dataset.do, b);
  else if ((b = hit('[data-switch]'))) { change(b.dataset.switch, !setting(b.dataset.switch)); }
});
$i('notice-btn').addEventListener('click', (e) => { follow(e.currentTarget.dataset.go, $i('notice')); });
$i('nav-status-pill').addEventListener('click', (e) => { follow(S && up ? S.overall.go : '', e.currentTarget); });
$i('hdr-checks').addEventListener('click', () => { runChecks(); });
$i('checks-run').addEventListener('click', () => { if (S && !S.checks.running) act('checks'); });
$i('go-pair').addEventListener('click', (e) => { if (S) act('pair', e.currentTarget); });
$i('go-log').addEventListener('click', (e) => { if (!S) return; LG.push('log', 'Log', e.currentTarget); renderLog(); });
$i('ck-run').addEventListener('click', () => { post(PATHS.checks, { only: ckOpen }).catch(sorry); });
$i('pair-copy').addEventListener('click', async () => { toast(await copyText(code) ? 'Code copied' : 'Couldn’t copy', 'ok'); });
$i('pair-reset').addEventListener('click', (e) => confirmTap(e.currentTarget, 'Tap Again to Forget All', async () => { try { await post('/api/homekit/reset', pairCam ? { cam: pairCam } : {}); toast(pairCam ? 'Ready to be added again' : 'New setup code', 'ok'); renderPair(); } catch (err) { sorry(err); } }));
$i('pair-skip').addEventListener('click', () => { if (!tour) return; tour.skip.add(pairCam); nextPair(); });
$i('cams-btn').addEventListener('click', () => { if (!S) return; const a = toAdd(); if (!S.doorbell) goTo(S.console.hasKey ? 'set-doorbell' : 'set-console'); else if (a.length) openPair(a[0].id, $i('cams-notice'), a.length > 1); });
$i('cam-home').addEventListener('click', () => { const c = camOf(camOpen); if (!c) return; showCam(c.id, !camOn(c)); });
$i('cam-pair').addEventListener('click', (e) => { if (camOf(camOpen)) openPair(camOpen, e.currentTarget); });
$i('console-form').addEventListener('submit', async (e) => {
  e.preventDefault(); const h = $i('con-host').value.trim(), k = $i('con-key').value.trim(); $i('con-key').blur(); $i('con-host').blur();
  setText($i('con-go'), 'Wait…'); try { await post(PATHS.console, { host: h, key: k }); $i('con-key').value = ''; toast('Connected', 'ok'); } catch (err) { sorry(err); } setText($i('con-go'), 'Connect');
});
$i('name-form').addEventListener('submit', (e) => { e.preventDefault(); const v = $i('hk-name').value.trim(); $i('hk-name').blur(); change('homekit.name', v).then(() => { if (setting('homekit.name') === v) toast('Saved', 'ok'); }); });
$i('db-sel').addEventListener('change', async (e) => { const id = e.target.value; e.target.blur(); try { await post(PATHS.doorbell, { id }); toast('Doorbell chosen', 'ok'); } catch (err) { sorry(err); } });
$$('select[data-set]').forEach((s) => s.addEventListener('change', () => { const v = s.value; s.blur(); change(s.dataset.set, v); }));
$$('[data-seg]').forEach((el) => initSeg(el, el.querySelector('button').dataset.v, (v) => change(el.dataset.seg, v)));
initSeg($i('log-seg'), 'log', (v) => { logV = v; $i('log-part').classList.toggle('hidden', v !== 'log'); $i('raw-part').classList.toggle('hidden', v !== 'raw'); if (S) renderLog(); });
initSeg($i('seg-theme'), 'dark', setAppTheme); initSeg($i('seg-ctone'), 'dark', setTone);
$i('log-warn').addEventListener('click', (e) => { warnOnly = !warnOnly; e.currentTarget.classList.toggle('is-active', warnOnly); if (S) renderLog(); });
$i('log-copy').addEventListener('click', async () => { toast(await copyText(logs.map((x) => `${clock(x.at)} ${x.level.toUpperCase()} [${x.src}] ${x.msg}`).join('\n')) ? 'Log copied' : 'Couldn’t copy', 'ok'); });

/* ------------------------------ start ------------------------------ */
function render() { if (!S) return; if (LG.screen !== 'cam') Look.sync(); if (LG.screen !== 'home') Shot.sync(); renderHome(); renderCams(); renderDebug(); renderSettings(); }
LG.on('show', (s) => { if (!S) return; render(); const P = s === 'home' ? Shot : s === 'cam' ? Look : null; if (P) { requestAnimationFrame(P.paint); if (!P.live && P.age() > 20000) P.refresh(); } if (s === 'cams') { requestAnimationFrame(Tiles.paint); Tiles.refresh(true); } });
setInterval(() => { if (document.hidden || !S) return; render(); const P = LG.screen === 'home' ? Shot : LG.screen === 'cam' ? Look : null; if (P && up && !P.live && !P.paused && P.age() > 30000) P.refresh(); if (LG.screen === 'cams') Tiles.refresh(); }, 10000);
LG.start();
syncTheme();
const PAGE = {
  async up() { up = true; try { [events, logs, raws] = await Promise.all(['/api/events', '/api/log', '/api/raw'].map((p) => NET.send('GET', p))); } catch (e) { /* the next connection brings them */ } render(); },
  down() { up = false; Shot.sync(); Look.sync(); if (S) renderHome(); else { setText($i('status-text'), 'No Server'); setClass($i('status-dot'), 'dot warn'); } },
  state(d) {
    if (!demoOn && !window.DEMO) { if (d.setup || d.settings.app.demo) { leaveTo(d.setup ? '/setup' : '/'); return; } if (d.update.checkedAt !== extras.update.checkedAt) api('GET', '/api/update').then((update) => settingsExtras({ update }), () => {}); settingsExtras({ settings: d.settings.app }); }          // changed on another device
    skew = d.now - Date.now(); const had = S?.cam?.id; S = d; render();
    if (S.cam && S.cam.id !== had && LG.screen === 'home') Shot.refresh();
    pairedNow();
  },
  event(d) { const i = events.findIndex((x) => x.id === d.id); if (i < 0) events.unshift(d); else events[i] = d; events.length = Math.min(events.length, 60); if (i < 0 && d.kind === 'ring' && !d.test) toast('Somebody’s at the door', 'ok'); render(); },
  log(d) { logs.push(d); if (logs.length > 800) logs.splice(0, 200); if (LG.screen === 'log' && logV === 'log') renderLog(); },
  raw(d) { raws.unshift(d); raws.length = Math.min(raws.length, 60); if (LG.screen === 'log' && logV === 'raw') renderLog(); },
  live(m) { Shot.told(m); Look.told(m); }, frame(b) { Shot.frame(b); Look.frame(b); },
};
queueMicrotask(async () => {                                 // once the rest of the script has been read
  let first; while (!first) { try { first = await api('GET', '/api/start'); } catch (e) { PAGE.down(); await new Promise((r) => setTimeout(r, 2000)); } }
  if (first.setup.needed) { setMood('cool', true); startSetup(first.setup); return; }
  settingsExtras({ update: first.update, settings: first.app });
  if (first.app.demo) { demoOn = !window.PREVIEW; NET = window.DEMO = makeDemo(); }
  NET.open(PAGE);
});
