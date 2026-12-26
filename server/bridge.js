/* The middle: UniFi on one side, Apple Home on the other, and what the web page shows and asks for. One camera is the doorbell; all others on the console are ordinary cameras. */
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { Cam, homeName } from './camera.js';
import { CHECKS, runChecks, toCome } from './checks.js';
import { Config, DATA, identity } from './config.js';
import * as ff from './ffmpeg.js';
import { addSecret, log } from './log.js';
import { interfaces } from './net.js';
import { Protect, parseHost } from './protect.js';
import { Reach } from './reach.js';
import { rtsp } from './rtsp.js';
import { setup } from './setup.js';
import { Updates } from './updates.js';

const L = log.for('app'), LU = log.for('unifi');
const EVENTS = path.join(DATA, 'events.json'), KEEP = 60, AGAIN = 3000;                     // a second press within three seconds is the same visitor being impatient
export const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;

export class Bridge extends EventEmitter {
  version = version; cameras = []; others = new Map(); raw = []; rawCount = 0;
  checks = { running: false, at: null, items: CHECKS.map(toCome) }; seen = new Set(); lastRing = 0; startedAt = Date.now(); ringingUntil = 0;
  toUnifi = new Reach(); toRings = new Reach(); updates = new Updates(); setup = setup(this);

  constructor() {
    super(); this.setMaxListeners(0);
    this.cfg = new Config(); log.detail = this.cfg.v.log.detail;
    if (this.cfg.problem) L.error(this.cfg.problem);
    try { const h = JSON.parse(fs.readFileSync(EVENTS, 'utf8')); this.history = Array.isArray(h) ? h.slice(0, KEEP) : []; } catch { this.history = []; }
    this.unifi = new Protect(); this.bell = new Cam(this);
    this.unifi.on('change', () => this.changed()); this.unifi.on('frame', (m) => this.onFrame(m));
    this.unifi.on('api', (s) => { if (s === 'error') this.all.forEach((c) => { c.info = c.info && { ...c.info, online: null }; }); else if (this.all.some((c) => c.info?.online === null)) this.look().catch(() => {}); });              // it's back: see at once how the cameras are
  }
  /** The doorbell and all the others. */
  get all() { return [this.bell, ...this.others.values()]; }
  get cam() { return this.bell.info; } get hub() { return this.bell.hub; } get home() { return this.bell.home; } get picErr() { return this.bell.picErr; }
  picture(age) { return this.bell.picture(age); }
  /** The camera the web page means; the doorbell if it doesn't say. */
  find(id) { const c = !id || id === this.cfg.v.doorbell.id ? this.bell : this.others.get(id); if (!c) throw new Error('That camera isn’t here any more.'); return c; }

  async start() {
    L.info(`Doorbell HomeKit ${version} is starting`);
    const { console: { host, key }, homekit, cams } = this.cfg.v; this.unifi.configure(host, key); addSecret(homekit.pin); addSecret(cams.pin);
    await rtsp.start(); await ff.probeCaps(); this.changed();
    this.bell.publishSoon(); for (const r of cams.list) if (r.id !== this.cfg.v.doorbell.id) this.adopt(r);                 // whatever is already in Home is back at once, whatever UniFi is doing
    this.connect().catch(() => {});
    this.updates.start(() => this.cfg.v.app.updateCheck, () => this.changed());
    this.poller = setInterval(() => this.poll(), 60000);
    setInterval(() => { for (const c of this.all) { c.hub.watch(); c.streams.tick(); } }, 1000);
    setInterval(() => {
      this.changed();
      if (this.unifi.ready && this.unifi.api.status === 'error' && Date.now() - (this.triedAt || 0) > 15000) this.connect().catch(() => {});      // the console restarts, the network drops: be back soon after it is
      for (const { home } of this.all) if (home.status === 'error' && Date.now() - home.triedAt > 30000) home.publish();
    }, 5000);
  }
  async stop() {
    clearInterval(this.poller); this.unifi.stopEvents(); this.all.forEach((c) => { clearTimeout(c.pubT); c.streams.endAll('the app is stopping'); c.hub.stop(); }); this.saveHistory(true);
    await Promise.all(this.all.map((c) => c.home.unpublish())); ff.children.forEach((p) => p.kill('SIGKILL'));
  }
  /** An error out of nowhere: was it HomeKit's? Then only that camera is affected, or one that's gone already. */
  broke(e) { return this.all.some((c) => c.home.broke(e)) || /HAP server/.test(e?.message || ''); }

  /* ---------- UniFi ---------- */
  async connect() {
    if (!this.unifi.ready) { this.changed(); return; }
    this.triedAt = Date.now();
    await this.unifi.meta().catch((e) => { if (e.kind !== 'missing') throw e; });          // older versions don't have this one
    await this.look(); if (this.unifi.events.status === 'off') this.unifi.startEvents();
  }
  async poll() {
    if (!this.unifi.ready) return;
    try { if (this.unifi.api.status !== 'ok' || !this.cam) await this.connect(); else await this.look(); } catch (e) { LU.debug(`Regular check: ${e.message}`); }
  }
  /** Which cameras are there, and how are they? */
  async look() {
    const { round } = this.unifi, found = await this.unifi.cameras(); if (round !== this.unifi.round) return;                 // the console was changed meanwhile: this is the old one's answer
    this.cameras = found; this.sort();
  }
  sort() {
    const id = this.cfg.v.doorbell.id, mine = this.cameras.find((c) => c.id === id);
    if (mine) { this.bell.know(mine); this.meet(); }
    else if (id) { this.bell.info = null; this.hub.stop(); LU.warn('The doorbell that was chosen isn’t on this console'); this.meet(false); }               // one of the new ones may be the doorbell, so none of them is taken for an ordinary camera yet
    else {
      const best = this.cameras.filter((c) => c.score >= 2).sort((a, b) => b.score - a.score);
      if (best.length === 1) { LU.info(`Found one doorbell: ${best[0].name}`); this.setDoorbell(best[0].id); }
    }
    this.changed();
  }
  /** Every camera that isn't the doorbell becomes an ordinary one in Apple Home. One that's gone keeps its place there for as long as it's in somebody's home. */
  meet(fresh = true) {
    const bell = this.cfg.v.doorbell.id, { cams } = this.cfg.v;
    for (const c of this.cameras) {
      if (c.id === bell) continue; let r = cams.list.find((x) => x.id === c.id);
      if (!r && !fresh) continue;
      if (!r) { const { mac, setupId } = identity(); r = { id: c.id, name: c.name, model: c.model, mac: c.mac, hq: c.hq, off: false, home: { mac, setupId, port: 0, added: false } }; cams.list.push(r); this.cfg.save(); LU.info(`Found another camera: ${c.name}${c.model ? ` (${c.model})` : ''}`); }
      (this.others.get(c.id) || this.adopt(r)).know(c);
    }
    for (const [id, c] of this.others) {
      if (this.cameras.some((x) => x.id === id)) continue;
      if (!c.gone) { c.gone = true; c.info = null; c.hub.stop(); LU.warn(`${c.own.name} isn’t on the console any more`); }
      if (!c.own.off && !c.own.home.added) { this.others.delete(id); cams.list = cams.list.filter((x) => x !== c.own); this.cfg.save(); c.close('the camera is gone').catch(() => {}); }
    }
  }
  adopt(r) { const c = new Cam(this, r); this.others.set(r.id, c); c.publishSoon(); return c; }
  /** Is that an address and a key? The saved key only ever goes to the console it belongs to. */
  login(host, key) {
    const h = parseHost(host); if (!h) throw new Error('That isn’t an address. Use something like 192.168.1.1');
    const old = this.cfg.v.console, k = String(key || '').trim() || (h.text.toLowerCase() === old.host.toLowerCase() ? old.key : '');
    if (!k) throw new Error(old.key ? 'For a new address, paste the API key as well.' : 'Paste an API key as well.');
    if (/[^\x21-\x7e]/.test(k)) throw new Error('That key has characters in it that can’t be right. Copy it again.');
    return { host: h.text, key: k };
  }
  useConsole(login) {
    this.cfg.v.console = login; this.cfg.save(); this.toUnifi.restart(); this.toRings.restart();
    this.all.forEach((c) => c.forget('the console was changed')); this.unifi.configure(login.host, login.key); this.cameras = []; this.changed();
  }
  async setConsole(host, key) { this.useConsole(this.login(host, key)); await this.connect(); }
  /** What the setup page asked for, all of it checked already. What's in Apple Home stays there as long as it's the same doorbell and the same cameras. */
  take(login, cameras, doorbell, out) {
    const { console: old } = this.cfg.v; if (login.host !== old.host || login.key !== old.key) this.useConsole(login);
    this.cameras = cameras; if (doorbell !== this.cfg.v.doorbell.id) this.setDoorbell(doorbell); this.sort();
    for (const c of this.others.values()) if (!!c.own.off !== out.includes(c.id)) this.showCam(c.id, !out.includes(c.id));
    this.connect().catch(() => {});
  }
  /** Forget everything: the key, the pairings, what happened, the log. */
  async erase() {
    this.unifi.configure('', ''); this.cameras = []; this.raw = []; clearTimeout(this.histT);
    const others = [...this.others.values()]; this.others.clear(); this.bell.forget('everything was erased'); clearTimeout(this.bell.pubT);
    await Promise.all([...others.map((c) => c.close('everything was erased')), this.bell.home.unpublish()]);
    clearTimeout(this.histT); this.history = []; this.checks = { running: false, at: null, items: CHECKS.map(toCome) }; this.toUnifi.restart(); this.toRings.restart();
    this.cfg.erase(); log.clear(); log.detail = false; addSecret(this.cfg.v.homekit.pin); addSecret(this.cfg.v.cams.pin);
    L.warn('Everything was erased'); this.changed();
  }
  setDoorbell(id) {
    const c = this.cameras.find((x) => x.id === id); if (!c) throw new Error('That camera isn’t on the console any more.');
    const was = this.others.get(id), h = this.cfg.v.homekit, given = this.cfg.v.camera ? homeName(this.cfg.v.camera.name) : 'Doorbell'; if (was) { this.others.delete(id); was.close('it’s the doorbell now').catch(() => {}); }
    this.cfg.v.doorbell.id = id; if (h.name === given && !this.home.paired) h.name = homeName(c.name);                        // unless its owner has named it, or it's in Home under that name
    this.cfg.save(); this.bell.forget('another doorbell was chosen');
    this.system('Doorbell chosen', c.name); this.bell.know(c); this.meet();
  }
  /** Leave a camera out of Apple Home, or take it back in. Its pairing is kept either way. */
  showCam(id, on) {
    const c = this.others.get(id); if (!c || typeof on !== 'boolean') throw new Error('That camera isn’t here any more.');
    c.own.off = !on; this.cfg.save(); L.info(`${c.own.name} is ${on ? 'back in' : 'left out of'} Apple Home`); if (on) c.publishSoon(); else { clearTimeout(c.pubT); c.home.unpublish(); }
    this.changed();
  }

  /* ---------- rings ---------- */
  onFrame(m) {
    const it = m?.item; if (!it) return;
    this.raw.unshift({ n: ++this.rawCount, at: Date.now(), type: m.type, item: it }); if (this.raw.length > 60) this.raw.pop();
    log.add('debug', 'unifi', `event ${JSON.stringify(m).slice(0, 600)}`);
    this.emit('raw', this.raw[0]);
    if (it.type !== 'ring' || m.type !== 'add' || (it.id && this.seen.has(it.id))) return;
    if (it.id) { this.seen.add(it.id); if (this.seen.size > 200) this.seen.delete(this.seen.values().next().value); }
    if (it.device === this.cfg.v.doorbell.id) { this.ring(); return; }
    const c = this.cameras.find((x) => x.id === it.device); LU.warn(`${c ? c.name : 'Another camera'} rang, but it isn’t the doorbell chosen here`); this.note({ kind: 'other', title: `${c ? c.name : 'Another camera'} rang`, detail: 'Not the doorbell chosen in Settings' });
  }
  /** Somebody pressed the button (or Test Ring did). */
  ring(test = false) {
    const now = Date.now();
    if (!test && now - this.lastRing < AGAIN) { L.info('Pressed again right away; Apple Home was told a moment ago'); return null; }
    if (!test) this.lastRing = now;
    this.ringingUntil = now + 4000; setTimeout(() => this.changed(), 4100);
    const n = this.home.ring(), h = n === null ? { ok: false, detail: 'HomeKit isn’t running' } : !this.home.paired ? { ok: false, detail: 'Not added to Apple Home yet' } : { ok: n > 0, detail: n ? `Told ${n} Apple ${n === 1 ? 'device' : 'devices'}` : 'No Apple device was listening' };
    const ev = this.note({ kind: 'ring', test, title: test ? 'Test ring' : 'Doorbell rang', ...h });
    L.info(`${test ? 'Test ring' : 'The doorbell rang'}: ${ev.detail}`);
    this.picture(0).catch(() => {});                                 // Apple Home asks for one in a moment, for the notification: have it ready
    return ev;
  }
  viewStarted(c, s) { s.ev = this.note({ kind: 'view', ok: true, title: this.viewName(c, s), detail: `${s.w}×${s.h}, there after ${(s.firstMs / 1000).toFixed(1)} s` }); this.changed(); }
  viewName(c, s) { return `${c.bell ? 'Live view' : c.own.name} on ${s.who}`; }
  viewEnded(c, s, why) { if (s.ev) { if (s.error) Object.assign(s.ev, { ok: false, detail: s.error }); s.ev.secs = Math.round((Date.now() - s.askedAt) / 1000); this.touch(s.ev); } else this.note({ kind: 'view', ok: false, title: this.viewName(c, s), detail: s.error || `No picture: ${why}` }); this.changed(); }

  /* ---------- what happened lately ---------- */
  note(e) { const ev = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), ...e }; this.history.unshift(ev); if (this.history.length > KEEP) this.history.length = KEEP; this.touch(ev); return ev; }
  touch(ev) { this.emit('event', ev); this.saveHistory(); }
  system(title, detail) { return this.note({ kind: 'system', title, detail }); }
  saveHistory(now) { clearTimeout(this.histT); const f = () => { try { fs.writeFileSync(`${EVENTS}.tmp`, JSON.stringify(this.history), { mode: 0o600 }); fs.renameSync(`${EVENTS}.tmp`, EVENTS); } catch (e) { L.warn(`The history could not be saved: ${e.message}`); } }; if (now) f(); else this.histT = setTimeout(f, 1500); }

  /* ---------- the web page ---------- */
  async settings(p) {
    if (p?.homekit?.name !== undefined && homeName(p.homekit.name) !== String(p.homekit.name).trim()) throw new Error('Apple Home names can hold letters, numbers, spaces, - and ’, and start and end with a letter or number.');
    const ch = this.cfg.patch(p); if (!ch.length) return;
    L.info(`Changed: ${ch.join(', ')}`);
    log.detail = this.cfg.v.log.detail;
    if (ch.some((k) => k.startsWith('homekit.') || k === 'video.sizes')) this.home.publish();
    if (ch.some((k) => /^homekit\.(iface|advertiser)$/.test(k))) this.others.forEach((c) => c.home.publish());
    if (ch.includes('app.demo') && !this.cfg.v.app.demo && !this.unifi.ready) { this.cfg.v.setup.done = false; this.cfg.save(); }                 // it was only ever the demo: now set it up
    this.changed();
  }
  check(only) {
    if (this.checks.running) return; this.checks.running = true; this.changed();
    const { round } = this.unifi; runChecks(this, (items) => { if (round !== this.unifi.round) return; this.checks.items = items; this.changed(); }, only).catch((e) => L.error(`Checks: ${e.stack}`)).finally(() => { this.checks.running = false; this.checks.at = Date.now(); this.changed(); });
  }
  /** Trying again doesn't help against a refused key, or an address where something else lives. */
  reachUnifi() { const a = this.unifi.api; return this.toUnifi.of(a.status === 'ok', a.status === 'error' && a.kind !== 'unreachable'); }
  reachRings() { const u = this.reachUnifi(), e = this.unifi.events; if (u !== 'online') { this.toRings.restart(); return u; } return this.toRings.of(e.status === 'ok'); }
  overall() {
    const u = this.unifi, h = this.home, c = this.cfg.v, r = (level, text, title, sub, go) => ({ level, text, title, sub, go });
    if (!u.ready) return r('setup', 'Set Up', 'Connect Your Console', 'Enter your UniFi console’s address and an API key to start', 'console');
    if (this.reachUnifi() === 'offline') return /auth|forbidden/.test(u.api.kind) ? r('warn', 'Key Refused', 'API Key Refused', u.api.error, 'console') : r('warn', 'No Console', 'Console Not Reached', u.api.error, 'console');
    if (this.reachUnifi() === 'connecting') return r('busy', 'Connecting…', 'Connecting…', `Looking for UniFi Protect at ${u.host}`, '');
    if (!c.doorbell.id) return r('setup', 'Choose Doorbell', 'Choose Your Doorbell', this.cameras.length ? `UniFi Protect has ${this.cameras.length} cameras. Pick the one that’s your doorbell` : 'UniFi Protect has no cameras yet', 'doorbell');
    if (!this.cam) return r('warn', 'No Doorbell', 'Doorbell Not Found', 'The doorbell you chose isn’t on this console any more', 'doorbell');
    if (this.cam.online === false) return r('warn', 'Offline', 'Doorbell Offline', `${this.cam.name} has lost its connection to UniFi Protect`, 'debug');
    if (this.reachRings() !== 'online') return this.reachRings() === 'offline' ? r('warn', 'No Rings', 'Rings Aren’t Coming In', `The live connection to the console is down${u.events.error ? `: ${u.events.error}` : ''}`, 'debug') : r('busy', 'Connecting…', 'Connecting…', 'Opening the live connection for rings', '');
    if (this.hub.status === 'error' && this.hub.tries > 1) return r('warn', 'No Video', 'No Video from the Doorbell', 'UniFi Protect isn’t handing out its stream right now. The app keeps trying', 'debug');
    if (h.status === 'error') return r('warn', 'HomeKit Error', 'HomeKit Isn’t Running', h.error, 'debug');
    if (h.status !== 'ready') return r('busy', 'Starting…', 'Starting HomeKit…', 'This takes a few seconds', '');
    if (!h.paired) return r('setup', 'Add to Home', 'Ready for Apple Home', 'Scan the code with your iPhone to add the doorbell', 'pair');
    return r('ok', 'Ready', 'Doorbell Ready', h.listening() ? `${this.cam.name} is in Apple Home` : 'In Apple Home, but no phone or home hub is connected right now', '');
  }
  state() {
    const u = this.unifi;
    return {
      version, startedAt: this.startedAt, now: Date.now(), overall: this.overall(),
      console: { host: this.cfg.v.console.host, hasKey: !!this.cfg.v.console.key, status: u.api.status, reach: u.ready ? this.reachUnifi() : 'off', error: u.api.error, version: u.api.version, ms: u.api.ms },
      setup: this.setup.needed(), update: { newer: this.updates.status().newer, checkedAt: this.updates.last.checkedAt },
      events: { ...u.events, reach: u.ready ? this.reachRings() : 'off' }, cameras: this.cameras, doorbell: this.cfg.v.doorbell.id, cam: this.cam && { ...this.cam, w: this.cfg.v.camera?.w, h: this.cfg.v.camera?.h },
      hub: this.hub.view(), homekit: this.home.view(), streams: this.all.flatMap((c) => c.streams.view()).sort((a, b) => a.n - b.n), lastStream: this.all.map((c) => c.streams.last).filter(Boolean).sort((a, b) => b.endedAt - a.endedAt)[0] || null,
      cams: [...this.others.values()].filter((c) => !(c.gone && c.own.off)).map((c) => c.view()).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
      ringing: this.ringingUntil > Date.now(), picture: { at: this.bell.pic?.at || null, ms: this.bell.pic?.ms || null, error: this.picErr }, rawCount: this.rawCount,
      settings: this.cfg.view(), caps: ff.caps, ifaces: interfaces(), checks: this.checks,
    };
  }
  changed() { if (this.stateT) return; this.stateT = setTimeout(() => { this.stateT = null; this.emit('state'); }, 150); }

  /** Everything worth sending to somebody who's helping, without anything secret. */
  report() {
    const s = this.state(), t = (x) => (x ? new Date(x).toISOString() : '—');
    const safe = JSON.stringify({ ...s, cam: s.cam && { ...s.cam, mac: undefined }, cameras: s.cameras.map((c) => ({ name: c.name, model: c.model, online: c.online, score: c.score })), checks: undefined }, null, 2);
    return [`Doorbell HomeKit ${version} · ${t(Date.now())} · Node ${process.version} · ffmpeg ${ff.caps.version}`, `Running since ${t(this.startedAt)}`, '',
      '== Checks ==', ...(s.checks.items.length ? s.checks.items.map((c) => `${{ ok: 'OK  ', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' }[c.status] || '…   '} ${c.title}: ${c.detail}`) : ['not run yet']), '',
      '== State ==', safe, '', '== What happened ==', ...this.history.slice(0, 30).map((e) => `${t(e.at)} ${e.ok === false ? 'FAILED ' : ''}${e.title}${e.detail ? ` · ${e.detail}` : ''}${e.secs != null ? ` · ${e.secs} s` : ''}`), '',
      '== Last UniFi messages ==', ...this.raw.slice(0, 15).map((r) => `${t(r.at)} ${r.type} ${JSON.stringify(r.item)}`), '', '== Log ==', ...log.lines.slice(-400).map((l) => `${t(l.at)} ${l.level.toUpperCase()} [${l.src}] ${l.msg}`)].join('\n').replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '••:••');               // people post this in public
  }
}
