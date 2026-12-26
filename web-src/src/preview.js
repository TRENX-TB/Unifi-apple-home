/* ------------------------------ only in the preview file: a pretend server ------------------------------
   ?demo=first shows the first start; the other scenes are in demo.js. */
window.PREVIEW = true;
{
  const scene = new URLSearchParams(location.search).get('demo'), app = { demo: true, updateCheck: true }, later = (v) => new Promise((r) => setTimeout(() => r(v), 500));
  const update = { current: '__VERSION__', latest: '__VERSION__', notes: '', newer: false, checkedAt: 1, error: null };
  const cams = [['a', 'Front Door', 'UVC Doorbell Lite', 6], ['b', 'Garden', 'UVC G5 Bullet', 0], ['c', 'Driveway', 'UVC G6 Bullet', 0], ['d', 'Garage', 'UVC G5 Turret Ultra', 0]].map(([id, name, model, score]) => ({ id, name, model, score, online: true }));
  leaveTo = (to) => { location.search = to === '/setup' ? '?demo=first' : '?demo=pair'; };
  api = async (method, path, d = {}) => {
    (window.SRV_SENT ||= []).push([method, path, d]);
    if (path === '/api/start') return { setup: scene === 'first' ? { needed: true, again: false, host: '', keySet: false, doorbell: '', out: [] } : { needed: false }, app, update };
    if (path === '/api/connection/test') { await later(); if (!/^[\w.:/-]+$/.test(d.host.trim())) throw new Error('That isn’t an address. Use something like 192.168.1.1'); return { version: '7.4.114', cameras: cams }; }
    if (path === '/api/settings') Object.assign(app, d.app);
    return later(path === '/api/update/check' ? update : { ok: true });
  };
}
