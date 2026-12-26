/* One camera: its stream, its still picture, its live views and its own place in Apple Home. The doorbell is one as well; it also rings, and its stream is open all the time.
   Every other one opens its stream when somebody looks at it, or is about to: before a live view, the Home app shows still pictures, and asking for one is the sign. */
import * as ff from './ffmpeg.js';
import { HomeKit } from './homekit.js';
import { Hub } from './hub.js';
import { addSecret, log } from './log.js';
import { rtsp } from './rtsp.js';
import { Streams, sizesFor } from './stream.js';

const L = log.for('app'), LU = log.for('unifi');
const SOON = 45000;                    // how long a stream is kept open for somebody who's looking at still pictures

/** A few at a time: the console has other things to do, and the doorbell's picture must never wait in line. */
const few = (most) => { let n = 0; const line = []; return async (fn) => { while (n >= most) await new Promise((r) => line.push(r)); n++; try { return await fn(); } finally { n--; line.shift()?.(); } }; };
const stills = few(3), looks = few(2);

export class Cam {
  info = null; found = null; pic = null; picErr = ''; gone = false; odd = false; closed = false;
  /** own: what's kept about it in the settings. The doorbell has a place of its own there. */
  constructor(app, own = null) { this.app = app; this.own = own; this.bell = !own; this.hub = new Hub(this); this.streams = new Streams(this); this.home = new HomeKit(this); }
  get cfg() { return this.app.cfg; }
  get id() { return this.bell ? this.cfg.v.doorbell.id : this.own.id; }
  /** What it is and what its stream holds, remembered so it can be in Apple Home before UniFi answers. */
  get rec() { return this.bell ? this.cfg.v.camera : this.own; }
  /** Who it is in Apple Home. */
  get who() { const { homekit, cams } = this.cfg.v, o = this.own; return o ? { ...homekit, name: homeName(o.name, 'Camera'), mac: o.home.mac, setupId: o.home.setupId, pin: cams.pin } : homekit; }
  get its() { return this.bell ? 'the doorbell’s' : `${this.own.name}’s`; }
  get Its() { return this.bell ? 'The doorbell’s' : this.its; }
  changed() { this.app.changed(); }

  /** What UniFi says about it now. */
  know(c) {
    const was = this.info?.online, old = this.rec, same = old?.id === c.id; this.info = c; this.gone = false;
    if (was === true && !c.online) { LU.warn(`${c.name} went offline`); if (this.bell) this.app.system('Doorbell offline', `${c.name} lost its connection to UniFi Protect`); }
    if (was === false && c.online) { LU.info(`${c.name} is back online`); if (this.bell) { this.app.system('Doorbell back online', c.name); this.hub.start(); } }
    const now = { ...(same ? old : { id: c.id }), name: c.name, model: c.model, mac: c.mac, hq: c.hq };
    if (JSON.stringify(old) !== JSON.stringify(now)) {
      const fresh = !same || old.model !== now.model || (!this.bell && !this.home.paired && old.name !== now.name);           // once it's in Apple Home, its name there is its owner's
      if (this.bell) this.cfg.v.camera = now; else Object.assign(this.own, now);
      this.cfg.save(); if (fresh) this.publishSoon();
    }
    if (!this.bell) this.learn(); else if (!this.hub.want) { this.hub.start(); this.picture().catch(() => {}); }
    this.changed();
  }
  /** A new one: see once what it sends, so that Apple Home gets it in its own shape. */
  learn() {
    if (this.learning || this.own.w || !this.info?.online) return;
    this.learning = looks(() => this.source()).then((s) => this.shapeIs(s), (e) => LU.warn(`${this.Its} stream can’t be opened: ${e.message}`)).finally(() => { this.learning = null; });
  }
  /** Is it online? What UniFi said a minute ago may be out of date. */
  async there() { if (this.info?.online) return; if (this.gone) throw new Error(`${this.own.name} is gone from the console`); this.know(await this.app.unifi.camera(this.id)); if (!this.info.online) throw new Error(`${this.own.name} is offline`); }
  /** For good: it has become the doorbell, or it's gone. Whatever is still under way must not bring it back. */
  async close(why) { this.closed = true; clearTimeout(this.pubT); this.forget(why); await this.home.unpublish(); }
  forget(why) { this.streams.endAll(why); this.hub.stop(); this.found = this.pic = this.info = null; this.picErr = ''; this.odd = false; }

  /* ---------- the stream ---------- */
  /** Its best stream: the link and what's in it. Looked up once, then remembered. */
  source({ fresh } = {}) {
    if (fresh) this.found = null;
    if (!this.found) { const p = this.found = this.findSource(fresh); p.catch(() => { if (this.found === p) this.found = null; }); }
    return this.found;
  }
  async findSource(fresh) {
    const id = this.id; if (!id) throw new Error('No doorbell has been chosen yet.');
    const { unifi } = this.app, link = await unifi.stream(id, this.info?.name || this.rec?.name || 'the camera'), bad = [], r = this.rec;
    const links = ff.links(link, unifi.host).map((url) => { const u = new URL(url); addSecret(u.pathname.slice(1)); return { url, via: `${u.protocol.slice(0, -1).toUpperCase()} on port ${u.port}` }; });
    if (!links.length) throw new Error('UniFi Protect gave a stream link that can’t be used.');
    const last = !fresh && r?.id === id && r.codec && links.find((x) => x.via === r.via); if (last) return { ...last, codec: r.codec, w: r.w, h: r.h, fps: r.fps, audio: r.audio };          // as it was last time; the open stream corrects it if need be
    for (const x of links) { const p = await ff.probeStream(x.url); if (p.ok) return { ...p, ...x }; bad.push(`${x.via}: ${p.why}`); }
    throw new Error(bad.join('; '));
  }
  /** What the stream holds, as the open one has it. Apple Home is told the shape, so a new one means telling it again. */
  shapeIs(info) {
    const r = this.rec, { w, h, codec, fps, audio, via } = info, now = { w, h, codec, fps, audio, via }; if (!r) return; this.found = Promise.resolve({ ...info });
    if (Object.keys(now).some((k) => r[k] !== now[k])) { Object.assign(r, now); this.cfg.save(); this.changed(); }
    const s = this.shape(); if (String(this.home.sizes) === String(sizesFor(s.w, s.h))) return;
    L.info(`${this.Its} picture is ${w}×${h}, ${shapeName(w, h)}. Apple Home gets it in that shape`); this.publishSoon();
  }
  /** What to tell Apple Home: the stream's shape; if that can't be opened, the still picture's; if there's none either, what cameras of this kind have. */
  shape() {
    const r = this.rec; if (this.bell && this.cfg.v.video.sizes === 'wide') return { w: 4, h: 3 };
    if (r?.w) return { w: r.w, h: r.h };
    return (this.pic && ff.jpegSize(this.pic.body)) || (!this.bell ? { w: 16, h: 9 } : /lite|entry/i.test(`${r?.model} ${r?.name}`) ? { w: 3, h: 4 } : { w: 4, h: 3 });
  }
  /** Not before the shape is known, unless that takes too long. */
  publishSoon() { clearTimeout(this.pubT); if (this.closed) return null; if (this.rec?.w) return this.home.publish(); this.pubT = setTimeout(() => this.home.publish(), 20000); return null; }

  /* ---------- the still picture ---------- */
  /** For Apple Home's tiles. Whoever looks at those may tap one next, so the stream had better be open by then. */
  tile(w) { if (this.info?.online) this.hub.warm(SOON); return this.picture(2500, w); }
  /** At most `age` ms old. A small one comes quicker; the doorbell's is always as good as it gets. */
  async picture(age = 2500, w = Infinity) {
    const hq = !!this.rec?.hq && (this.bell || this.odd || w > 640), p = this.pic; if (p && Date.now() - p.at < age && (p.hq || !hq)) return p;
    if (this.taking && (this.taking.hq || !hq)) return this.taking.job;
    const t = this.taking = { hq }; t.job = this.takePicture(hq).finally(() => { if (this.taking === t) this.taking = null; this.changed(); }); return t.job;
  }
  async takePicture(hq) {
    const id = this.id, ask = () => this.app.unifi.snapshot(id, hq), r = this.rec, off = !this.bell && (this.gone || this.info?.online === false);
    try {
      if (off) throw new Error(`${this.own.name} is ${this.gone ? 'gone from the console' : 'offline'}`);
      const s = await (this.bell ? ask() : stills(ask)), z = !hq && r?.hq && r.w && ff.jpegSize(s.body);
      if (z && Math.abs((z.w * r.h) / (z.h * r.w) - 1) > 0.03) { this.odd = true; return await this.takePicture(true); }                // the small one has another shape than the camera: only the large one will do
      this.pic = { body: s.body, at: Date.now(), ms: s.ms, hq }; this.picErr = ''; return this.pic;
    } catch (e) {
      this.picErr = e.message; if (off) throw e;
      if (this.hub.status === 'live') { const t0 = Date.now(), url = this.hub.give(); try { const body = await ff.still(url); LU.warn(`No still picture from UniFi (${e.message}); took one out of ${this.its} stream`); this.pic = { body, at: t0, ms: Date.now() - t0, hq: true }; return this.pic; } catch { /* the last one, then */ } finally { rtsp.drop(url); } }
      if (this.pic && Date.now() - this.pic.at < 600000) { LU.warn(`No new picture (${e.message}); using ${this.its} last one`); return this.pic; }
      throw e;
    }
  }

  /** 'online', 'connecting' or 'offline'. UniFi knows by itself when a camera is off; when UniFi can't be reached, nobody knows. */
  get reach() { const c = this.app.reachUnifi(); return this.gone || this.info?.online === false ? 'offline' : c !== 'online' ? c : this.info?.online ? 'online' : 'connecting'; }

  /** For the web page: one of your other cameras. */
  view() {
    const { id, name, model, w, h, off } = this.own;
    return { id, name, model, w, h, off: !!off, gone: this.gone, reach: this.reach, online: this.info ? this.info.online : null, hub: this.hub.view(), home: this.home.view(), picture: { at: this.pic?.at || null, error: this.picErr } };
  }
}
export const shapeName = (w, h) => { const r = w / h, n = [[3 / 4, '3:4'], [9 / 16, '9:16'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9']].find(([x]) => Math.abs(r / x - 1) < 0.02); return `${n ? n[1] : `${r.toFixed(2)}:1`} ${h > w ? 'tall' : h < w ? 'wide' : 'square'}`; };
/** A camera's name as Apple Home accepts it. */
export function homeName(s, or = 'Doorbell') { return String(s || '').replace(/[^\p{L}\p{N} ’'-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').slice(0, 40).trim() || or; }
