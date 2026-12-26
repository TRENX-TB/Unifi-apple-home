/* The web page and its API. Who may use them is in guard.js. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import * as ff from './ffmpeg.js';
import { Door, HEADERS, Limit, knownHost, pagePolicy, sameSite, whoIs } from './guard.js';
import { log } from './log.js';
import { interfaces } from './net.js';
import { rtsp } from './rtsp.js';

const L = log.for('web');
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
export const WEB_PORT = Number(process.env.WEB_PORT) || 8480;
const WEB_HOST = process.env.WEB_HOST || undefined;                        // every address of this machine, unless one is given
const PAGES = 40, LIVES = 6;             // open pages, and cameras shown live on them, at the same time

export function serve(b) {
  const files = new Map();
  for (const f of fs.readdirSync(PUBLIC)) {
    const body = fs.readFileSync(path.join(PUBLIC, f)), type = TYPES[path.extname(f)]; if (!type) continue;
    files.set(`/${f}`, { body, type, gz: /html|manifest|svg/.test(type) ? zlib.gzipSync(body, { level: 9 }) : null, tag: `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 16)}"` });
  }
  files.set('/', files.get('/index.html')); const policy = pagePolicy(files.get('/').body.toString());
  const door = new Door(), asks = new Limit(900, 60000), changes = new Limit(90, 60000), shows = new Limit(60, 60000); if (!door.password) L.info('No password is set for the web page, so everybody on your network can use it. Set WEB_PASSWORD to change that');

  const send = (res, code, body, type = 'application/json', head = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', ...HEADERS, ...head }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  const read = (req) => new Promise((resolve, reject) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 1e5) { reject(new Error('Too much')); req.destroy(); } }); req.on('end', () => { try { const v = s ? JSON.parse(s) : {}; resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); } catch { reject(new Error('That wasn’t valid JSON')); } }); req.on('error', reject); });

  const GET = {
    '/healthz': (q, res) => send(res, 200, { ok: true, version: b.version }),
    '/api/start': (q, res) => send(res, 200, { setup: b.setup.state(), app: b.cfg.view().app, update: b.updates.status() }),
    '/api/update': (q, res) => send(res, 200, b.updates.status()),
    '/api/state': (q, res) => send(res, 200, b.state()),
    '/api/events': (q, res) => send(res, 200, b.history),
    '/api/log': (q, res) => send(res, 200, log.lines.slice(-600)),
    '/api/raw': (q, res) => send(res, 200, b.raw),
    '/api/pairing': (q, res) => { const c = b.find(q.searchParams.get('cam')), p = c.home.pairing(); if (p) send(res, 200, p); else send(res, 409, { error: c.bell ? 'HomeKit starts once a doorbell has been chosen.' : c.home.error || 'This camera isn’t offered to Apple Home right now.' }); },
    '/api/report': (q, res) => send(res, 200, b.report(), 'text/plain; charset=utf-8', q.searchParams.has('save') ? { 'Content-Disposition': 'attachment; filename="doorbell-homekit-report.txt"' } : {}),
    '/api/snapshot.jpg': async (q, res) => { const c = b.find(q.searchParams.get('cam')), p = await (q.searchParams.has('soon') ? c.tile() : c.picture(q.searchParams.has('fresh') ? 0 : 10000)); send(res, 200, p.body, 'image/jpeg', { 'X-Taken': String(p.at) }); },
  };
  const POST = {
    '/api/connection/test': (d) => b.setup.test(d),
    '/api/setup': (d) => b.setup.complete(d),
    '/api/reset': (d) => b.setup.reset(d),
    '/api/update/check': () => b.updates.check(),
    '/api/console': async (d) => { await b.setConsole(d.host, d.key); },
    '/api/doorbell': async (d) => { b.setDoorbell(String(d.id)); },
    '/api/camera': async (d) => { b.showCam(String(d.id), d.home); },
    '/api/settings': async (d) => { await b.settings(d); },
    '/api/test/ring': async () => { if (b.home.status !== 'ready') throw new Error('HomeKit isn’t running yet.'); return { event: b.ring(true) }; },
    '/api/checks': async (d) => { b.check(d.only); },
    '/api/reconnect': async () => { b.unifi.startEvents(); await b.connect(); b.all.forEach((c) => { if (c.info) c.hub.restart(); }); },
    '/api/homekit/restart': async () => { await Promise.all(b.all.map((c) => c.home.publish())); },
    '/api/homekit/reset': async (d) => { await b.find(d.cam).home.reset(); },
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'), p = url.pathname, who = whoIs(req), open = p === '/healthz' || (p !== '/' && p !== '/index.html' && files.has(p));             // icons give nothing away
      if (!door.password && !knownHost(req.headers.host)) return send(res, 421, `This app doesn’t know the address “${String(req.headers.host).slice(0, 80)}”. If it’s yours, add it to ALLOWED_HOSTS.\n`, 'text/plain; charset=utf-8');
      if (!open) {
        if (asks.over(who)) return send(res, 429, { error: 'Too many requests. Wait a moment.' }, undefined, { 'Retry-After': asks.wait(who) });
        const d = door.check(req.headers, who); if (d.fresh) res.setHeader('Set-Cookie', door.cookie(req.headers)); if (d.wrong) L.warn(`Wrong password for the web page from ${who}`);
        if (d.is === 'wait') return send(res, 429, 'Too many wrong passwords. Try again later.\n', 'text/plain; charset=utf-8', { 'Retry-After': door.wrong.wait(who) });
        if (d.is === 'no') return send(res, 401, 'This page has a password.\n', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="Doorbell HomeKit", charset="UTF-8"' });
        if (p.startsWith('/api/') && !sameSite(req.headers)) return send(res, 403, { error: 'This page belongs to another address.' });
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (GET[p]) return await GET[p](url, res);
        if (['/', '/index.html', '/setup'].includes(p) && b.setup.needed() !== (p === '/setup')) return send(res, 302, '', 'text/plain', { Location: b.setup.needed() ? '/setup' : '/' });          // one page, two addresses
        const f = files.get(p === '/setup' ? '/' : p); if (!f) return send(res, 404, { error: 'Not here' });
        const head = { 'Content-Type': f.type, ETag: f.tag, 'Cache-Control': 'no-cache', ...HEADERS, ...(/html/.test(f.type) ? { 'Content-Security-Policy': policy(req.headers.host) } : {}) };
        if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, head); return res.end(); }
        const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || ''); if (gz) head['Content-Encoding'] = 'gzip';
        res.writeHead(200, head); return res.end(req.method === 'HEAD' ? undefined : gz ? f.gz : f.body);
      }
      if (req.method === 'POST' && POST[p]) {
        if (changes.over(who)) return send(res, 429, { error: 'Too many changes at once. Wait a moment.' }, undefined, { 'Retry-After': changes.wait(who) });
        const out = await POST[p](await read(req)); return send(res, 200, { ok: true, ...(out || {}) });
      }
      send(res, 404, { error: 'Not here' });
    } catch (e) {
      const bug = /^(Type|Reference|Range|Syntax)Error$/.test(e.name); if (bug) L.error(`${req.method} ${req.url}: ${e.stack}`); else L.debug(`${req.method} ${req.url}: ${e.message}`);         // what's meant for people goes to the page, what's meant for programmers to the log
      if (!res.headersSent) send(res, bug ? 500 : e.answer || 400, { error: bug ? 'Something went wrong here. The log says what.' : e.message }); else res.end();
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000;

  /* ---- live updates, and the live picture ---- */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2000 });
  server.on('upgrade', (req, sock, head) => { sock.on('error', () => {}); const h = req.headers; if (req.url.split('?')[0] !== '/api/ws' || (!door.password && !knownHost(h.host)) || !sameSite(h) || wss.clients.size >= PAGES || door.check(h, whoIs(req)).is !== 'in') { sock.destroy(); return; } req.who = whoIs(req); wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws, req)); });
  const all = (m) => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };
  let last = '';
  b.on('state', () => { if (!wss.clients.size) { last = ''; return; } const s = b.state(), k = JSON.stringify({ ...s, now: 0 }); if (k === last) return; last = k; all({ t: 'state', d: s }); });
  b.on('event', (d) => all({ t: 'event', d })); b.on('raw', (d) => all({ t: 'raw', d })); log.on('line', (d) => all({ t: 'log', d }));

  /* One live picture for each camera somebody is looking at, however many are looking. A page looks at one at a time, and is told which one before its pictures come. */
  const lives = new Map(), tell = (w, d) => { if (w.readyState === 1) w.send(JSON.stringify({ t: 'live', d })); };
  const begin = async (l) => {
    const over = (error) => { if (lives.get(l.cam) === l) lives.delete(l.cam); for (const w of l.who) { w.live = null; tell(w, { on: false, cam: l.cam, error }); } l.who.clear(); };
    try {
      if (lives.size > LIVES) throw new Error('Too many cameras are shown live at once. Close another page first.');
      const { hub } = b.find(l.cam), src = await hub.ready(15000); if (!l.who.size) return;
      const from = hub.give(), p = l.p = ff.start(ff.previewArgs(from, src)); let err = '';
      ff.listen(p, (lv, text) => { if (!ff.isChatter(text)) err = text; });
      ff.onJpegs(p.stdout, (j) => { if (!l.on) { l.on = true; l.who.forEach((w) => tell(w, { on: true, cam: l.cam })); } for (const w of l.who) if (w.readyState === 1 && w.bufferedAmount < 500000) w.send(j); });       // a slow connection misses pictures instead of falling behind
      p.once('close', () => { rtsp.drop(from); over(err || 'The stream ended'); });
    } catch (e) { over(e.message); }
  };
  const leave = (w) => { const l = w.live; w.live = null; if (!l) return; l.who.delete(w); if (!l.who.size) { if (lives.get(l.cam) === l) lives.delete(l.cam); ff.stop(l.p); } };
  const watch = (w, cam) => { leave(w); let l = lives.get(cam); const first = !l; if (first) lives.set(cam, l = { cam, who: new Set(), on: false, p: null }); w.live = l; l.who.add(w); if (first) begin(l); else if (l.on) tell(w, { on: true, cam }); };
  wss.on('connection', (ws, req) => {
    ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
    ws.send(JSON.stringify({ t: 'state', d: b.state() }));
    ws.on('message', (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } if (m?.t === 'live') { if (m.on && shows.over(req.who)) tell(ws, { on: false, cam: m.cam, error: 'Too many requests. Wait a moment.' }); else if (m.on) watch(ws, String(m.cam || b.cfg.v.doorbell.id)); else if (!m.cam || ws.live?.cam === m.cam) leave(ws); } });
    ws.on('close', () => leave(ws));
  });
  setInterval(() => wss.clients.forEach((w) => { if (!w.alive) { w.terminate(); return; } w.alive = false; w.ping(); }), 25000).unref();

  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(WEB_PORT, WEB_HOST, () => { L.info(`Open the web page at ${(WEB_HOST && WEB_HOST !== '0.0.0.0' ? [WEB_HOST] : interfaces().filter((i) => !i.virtual).map((i) => i.ip)).map((ip) => `http://${ip}:${WEB_PORT}`).join(' or ') || `port ${WEB_PORT}`}`); resolve(server); }); });
}
