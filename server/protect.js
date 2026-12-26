/* UniFi Protect's official local API (Integrations → API key). Everything stays on the LAN.
     GET  /v1/meta/info, /v1/cameras, /v1/cameras/{id}, /v1/cameras/{id}/snapshot
     GET/POST /v1/cameras/{id}/rtsps-stream      the camera's stream links
     WS   /v1/subscribe/events                   rings, as they happen */
import { EventEmitter } from 'node:events';
import https from 'node:https';
import tls from 'node:tls';
import WebSocket from 'ws';
import { addSecret, log } from './log.js';

const L = log.for('unifi');
const PREFIX = '/proxy/protect/integration/v1';
const PING = 20000, STABLE = 30000;

export class ProtectError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

/** "https://192.168.1.1/" → { host, port } */
export function parseHost(s) {
  const t = String(s || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::(\d{1,5}))?$/i.exec(t);
  if (!m || (m[2] && (+m[2] < 1 || +m[2] > 65535))) return null;
  return { host: m[1].replace(/^\[|\]$/g, ''), port: m[2] ? +m[2] : 443, text: t };
}

const netReason = (e) => ({
  ECONNREFUSED: 'it refused the connection. Is that the console’s address?', EHOSTUNREACH: 'there is no route to it. Check the address.', ENETUNREACH: 'there is no route to it. Check the address.',
  ENOTFOUND: 'that name could not be found. Try its IP address.', EAI_AGAIN: 'that name could not be looked up. Try its IP address.', ETIMEDOUT: 'it did not answer in time. Check the address.',
  ECONNRESET: 'it closed the connection.', EPROTO: 'it does not speak HTTPS on that port.',
}[e.code] || e.message);

/* Consoles make their own certificate, so there's nobody to vouch for it. With UNIFI_CERT_SHA256 only that one certificate is accepted, and the API key isn't sent to anything else. */
const PIN = String(process.env.UNIFI_CERT_SHA256 || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
export class ConsoleAgent extends https.Agent {
  constructor(opt, pin = PIN) { super({ ...opt, rejectUnauthorized: false }); this.pin = pin; }
  createConnection(opt, done) {
    if (!this.pin) return super.createConnection(opt, done);
    const s = tls.connect({ ...opt, rejectUnauthorized: false, servername: opt.servername || undefined }); s.once('error', done);
    s.once('secureConnect', () => { s.off('error', done); if (s.getPeerCertificate().fingerprint256?.replace(/:/g, '') === this.pin) { done(null, s); return; } s.on('error', () => {}); s.destroy(); done(Object.assign(new Error('its certificate isn’t the one in UNIFI_CERT_SHA256. If the console was updated or replaced, enter the new fingerprint.'), { code: 'PIN' })); });
    return undefined;
  }
}

export class Protect extends EventEmitter {
  host = ''; port = 443; key = ''; round = 0;                         // round: which console this is, so a late answer from the one before can be told apart
  api = { status: 'off', error: '', ms: null, version: '' };          // off · connecting · ok · error
  events = { status: 'off', error: '', since: null, lastAt: null };
  agent = new ConsoleAgent({ keepAlive: true, maxSockets: 6 });              // for the console only
  live = new ConsoleAgent({ keepAlive: false, ALPNProtocols: ['http/1.1'] });

  configure(host, key) {
    const h = parseHost(host); this.round++;
    this.stopEvents();
    this.host = h ? h.host : ''; this.port = h ? h.port : 443; this.key = key || '';
    addSecret(this.key);
    this.api = { status: this.ready ? 'connecting' : 'off', error: '', ms: null, version: '' };
  }
  get ready() { return !!(this.host && this.key); }
  get base() { return `${this.host.includes(':') ? `[${this.host}]` : this.host}:${this.port}`; }

  raw(method, path, { body, timeout = 8000 } = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = https.request({ host: this.host, port: this.port, method, path: PREFIX + path, agent: this.agent,
        headers: { 'X-API-KEY': this.key, Accept: '*/*', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) } }, (res) => {
        const parts = []; let size = 0;
        res.on('data', (c) => { size += c.length; if (size > 30e6) req.destroy(new Error('the answer was too large')); else parts.push(c); });
        res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), retry: res.headers['retry-after'], body: Buffer.concat(parts) }));
        res.on('error', reject);
      });
      const t = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeout);
      req.on('close', () => clearTimeout(t));
      req.on('error', reject);
      req.end(data);
    });
  }
  async call(method, path, opt = {}) {
    if (!this.ready) throw new ProtectError('setup', 'Enter the console’s address and an API key first.');
    const t0 = performance.now(); let r;
    for (let go = 0; ; go++) {
      try { r = await this.raw(method, path, opt); } catch (e) {
        if (go === 0 && e.code === 'ECONNRESET' && method === 'GET') continue;          // a kept-open connection the console had already dropped
        throw this.failed(new ProtectError('unreachable', `The console at ${this.host} can’t be reached: ${netReason(e)}`));
      }
      if (r.status !== 429 || go >= 2) break;
      await new Promise((ok) => setTimeout(ok, Math.min(5000, (Number(r.retry) || 1) * 1000)));
    }
    const ms = Math.round(performance.now() - t0);
    L.debug(`${method} ${path} → ${r.status}, ${ms} ms, ${r.body.length} bytes`);
    if (r.status === 401) throw this.failed(new ProtectError('auth', 'The console refused the API key. Make a new one and paste it in.'));
    if (r.status === 403) throw this.failed(new ProtectError('forbidden', 'The API key isn’t allowed to use Protect. Make a new one while signed in as an administrator.'));
    const json = /json/.test(r.type);
    if (r.status >= 300 && r.status < 400 || (r.status < 300 && !json && !opt.binary) || (r.status === 404 && !json)) {
      throw this.failed(new ProtectError('notprotect', 'Something answered at that address, but not UniFi Protect’s API. Check the address, and that Protect is installed and up to date.'));
    }
    if (r.status >= 300) {
      let why = ''; try { const j = JSON.parse(r.body); why = j.error || j.message || j.name || ''; } catch { /* no reason given */ }
      const e = new ProtectError(r.status === 404 ? 'missing' : 'http', `UniFi Protect answered ${r.status}${why ? `: ${String(why).slice(0, 160)}` : ''}`); e.status = r.status; throw e;
    }
    this.setApi({ status: 'ok', error: '', ms });
    if (opt.binary) return { body: r.body, type: r.type, ms };
    try { return JSON.parse(r.body); } catch { throw new ProtectError('http', 'UniFi Protect sent an answer that could not be read.'); }
  }
  failed(e) { this.setApi({ status: 'error', error: e.message, kind: e.kind }); return e; }
  setApi(p) {
    const was = this.api.status; this.api = { ...this.api, ...p };
    if (this.api.status !== was) { (this.api.status === 'ok' ? L.info : L.warn)(this.api.status === 'ok' ? `Connected to the console at ${this.host}` : this.api.error); this.emit('api', this.api.status); }
    this.emit('change');
  }

  async meta() { const m = await this.call('GET', '/meta/info'); this.api.version = String(m.applicationVersion || ''); return m; }
  async cameras() { const l = await this.call('GET', '/cameras'); if (!Array.isArray(l)) throw new ProtectError('http', 'UniFi Protect sent a camera list that could not be read.'); return l.map(describe); }
  async camera(id) { return describe(await this.call('GET', `/cameras/${encodeURIComponent(id)}`)); }
  async snapshot(id, hq) {
    const get = (q) => this.call('GET', `/cameras/${encodeURIComponent(id)}/snapshot${q ? '?highQuality=true' : ''}`, { binary: true, timeout: 12000 });
    let r; try { r = await get(hq); } catch (e) { if (!hq || e.kind !== 'http') throw e; r = await get(false); }
    if (r.body.length < 100 || r.body[0] !== 0xff || r.body[1] !== 0xd8) throw new ProtectError('http', 'UniFi Protect sent something that isn’t a picture.');
    return r;
  }
  /** The link to a camera's best stream. One that isn't on yet is turned on. The next best is only taken when the console says that there's no better one, not when it's just having a bad moment. */
  async stream(id, name) {
    const p = `/cameras/${encodeURIComponent(id)}/rtsps-stream`;
    let have = {}; try { have = await this.call('GET', p); } catch (e) { if (e.kind !== 'missing') throw e; }
    for (const q of ['high', 'medium', 'low']) {
      if (!have?.[q]) { L.info(`Turning on the ${q} stream of ${name} in Protect`); try { have = { ...have, ...await this.call('POST', p, { body: { qualities: [q] } }) }; } catch (e) { if (q === 'low' || ![400, 404, 422].includes(e.status)) throw e; L.warn(`${name} has no ${q} stream: ${e.message}`); } }
      if (have?.[q]) return String(have[q]);
    }
    throw new ProtectError('http', `UniFi Protect gave no link for ${name}’s stream.`);
  }

  /* ---------- the live connection for rings ---------- */
  startEvents() { this.stopEvents(); if (this.ready) { this.wait = 1000; this.dial(); } }
  stopEvents() {
    clearTimeout(this.redial); clearInterval(this.pinger); clearTimeout(this.dialer);
    const ws = this.ws; this.ws = null; if (ws) { ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); }
    this.setEvents({ status: 'off', since: null, error: '' });
  }
  setEvents(p) { this.events = { ...this.events, ...p }; this.emit('change'); }
  dial() {
    const ws = this.ws = new WebSocket(`wss://${this.base}${PREFIX}/subscribe/events`, { headers: { 'X-API-KEY': this.key }, agent: this.live, handshakeTimeout: 10000, perMessageDeflate: false });
    this.setEvents({ status: 'connecting' });
    let openAt = 0, alive = true, why = '';
    ws.on('open', () => {
      openAt = Date.now(); L.info('Live connection for rings is open');
      this.setEvents({ status: 'ok', since: openAt, error: '' });
      this.emit('live');
      this.pinger = setInterval(() => {                                   // a connection that died without a word is noticed here
        if (!alive) { why = 'the console went quiet'; ws.terminate(); return; }
        alive = false; ws.ping();
      }, PING);
    });
    ws.on('pong', () => { alive = true; });
    ws.on('message', (data) => {
      alive = true; let m; try { m = JSON.parse(data); } catch { return; }
      this.events.lastAt = Date.now();
      this.emit('frame', m);
    });
    ws.on('unexpected-response', (q, res) => { why = res.statusCode === 401 ? 'the console refused the API key' : `the console answered ${res.statusCode}`; q.destroy(); ws.emit('close'); });
    ws.on('error', (e) => { why = why || netReason(e); });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null; clearInterval(this.pinger); ws.removeAllListeners(); ws.on('error', () => {});
      if (openAt && Date.now() - openAt > STABLE) this.wait = 1000;
      const msg = why || 'the console closed it';
      if (openAt || this.events.error !== msg) L.warn(`Live connection for rings lost: ${msg}. Trying again in ${Math.round(this.wait / 1000)} s`);
      this.setEvents({ status: 'error', error: msg, since: null });
      this.redial = setTimeout(() => this.dial(), this.wait);
      this.wait = Math.min(30000, this.wait * 2);
    });
  }
}

/* The API doesn't say which camera is a doorbell, so this goes by its model, its name and what only doorbells have. */
function describe(c) {
  const f = c.featureFlags || {}, model = String(c.type || c.modelName || '');
  const lcd = !!(c.lcdMessage && typeof c.lcdMessage === 'object' && Object.keys(c.lcdMessage).length);
  const score = (/door ?bell|\bentry\b|intercom/i.test(model) ? 4 : 0) + (/door ?bell|intercom/i.test(c.name || '') ? 2 : 0) + (lcd ? 2 : 0) + (c.hasPackageCamera ? 2 : 0) + (/front door|porch/i.test(c.name || '') ? 1 : 0);
  return {
    id: String(c.id), name: String(c.name || model || 'Camera'), model, mac: String(c.mac || ''), online: c.state === 'CONNECTED', state: String(c.state || ''),
    mic: f.hasMic !== false && c.isMicEnabled !== false, hq: !!f.supportFullHdSnapshot, score,
  };
}
