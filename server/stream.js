/* Live view: from "somebody opens a camera in Home" or "Apple TV shows who's at the door" to a moving picture on that screen.
   The camera's own picture goes out untouched, in its own shape and full size. It's only converted when it has to be: for a slow connection, an Apple Watch, or a camera that sends H.265. */
import dgram from 'node:dgram';
import { CameraController, H264Level, H264Profile, SRTPCryptoSuites, AudioStreamingCodecType, AudioStreamingSamplerate, StreamRequestTypes } from '@homebridge/hap-nodejs';
import * as ff from './ffmpeg.js';
import { Follower } from './flow.js';
import { Converter } from './hub.js';
import { log } from './log.js';
import { Leg } from './srtp.js';

const L = log.for('video'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* What Apple Home may choose from. It reads no more than the first fifteen sizes and lays the picture out by the one it takes, so they all have one shape: the camera's.
   The picture itself is always the camera's own; a list like this one is what gets a tall one shown tall (as Logitech's and Google's tall doorbells are). */
const SIZES = [
  [3 / 4, [[960, 1280], [768, 1024], [480, 640], [360, 480], [240, 320]]],
  [9 / 16, [[1080, 1920], [720, 1280], [360, 640], [270, 480], [180, 320]]],
  [1, [[1080, 1080], [720, 720], [480, 480], [320, 320]]],
  [4 / 3, [[1600, 1200], [1280, 960], [1024, 768], [640, 480], [480, 360]]],
  [16 / 9, [[1920, 1080], [1280, 720], [640, 360], [480, 270], [320, 180]]],
];
export const sizesFor = (w, h) => { const off = (r) => Math.abs(Math.log(r / (w / h))); return [...SIZES.reduce((a, b) => (off(b[0]) < off(a[0]) ? b : a))[1], [320, 240]].map((s) => [...s, 30]).concat([[320, 240, 15]]); };      // the last one is what an Apple Watch asks for

export const streamingOptions = (shape) => ({
  supportedCryptoSuites: [SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
  video: { codec: { profiles: [H264Profile.BASELINE, H264Profile.MAIN, H264Profile.HIGH], levels: [H264Level.LEVEL3_1, H264Level.LEVEL3_2, H264Level.LEVEL4_0] }, resolutions: sizesFor(shape.w, shape.h) },
  audio: { codecs: [{ type: AudioStreamingCodecType.AAC_ELD, samplerate: AudioStreamingSamplerate.KHZ_16 }] },
});

const open = (v6) => new Promise((resolve, reject) => {
  const s = dgram.createSocket({ type: v6 ? 'udp6' : 'udp4', lookup: (host, o, cb) => cb(null, host, v6 ? 6 : 4) });                      // it's always an address already
  s.once('error', reject); s.bind(0, () => { s.off('error', reject); s.on('error', (e) => L.debug(`sending: ${e.message}`)); try { s.setSendBufferSize(1 << 20); } catch { /* the system's own size will do */ } resolve(s); });
});

let count = 0;                         // live views are numbered for the whole app, whichever camera they show
/* Devices that lost something more than once just when a large picture came fast: there's a slow stretch on the way to them, such as a 100 Mbps socket. */
const FAST = 32, DAY = 86400000, ways = new Map(), narrow = (who) => { const w = ways.get(who); return !!w && w.n > 1 && Date.now() - w.at < DAY; };

export class Streams {
  live = new Map(); last = null;
  constructor(cam) { this.c = cam; }

  /* ---- HomeKit's delegate ---- */
  handleSnapshotRequest(req, cb) {
    this.c.tile(req.width).then((p) => ff.shrink(p.body, req.width, req.height)).then((j) => cb(undefined, j), (e) => { L.warn(`Apple Home asked for ${this.c.its} picture and got none: ${e.message}`); cb(e); });
  }
  async prepareStream(req, cb) {
    const v6 = req.addressVersion === 'ipv6';
    try {
      const [vs, as] = await Promise.all([open(v6), open(v6)]);
      const leg = (x, sock, khz) => new Leg({ sock, addr: req.targetAddress, port: x.port, key: x.srtp_key, salt: x.srtp_salt, ssrc: CameraController.generateSynchronisationSource(), khz });
      const s = { id: req.sessionID, n: ++count, who: req.targetAddress.replace(/^::ffff:/, ''), v: leg(req.video, vs, 90), a: leg(req.audio, as, 16), at: Date.now(), heard: Date.now(), state: 'preparing', off: [], all: new Set() };
      this.live.set(s.id, s);
      vs.on('message', (m) => { s.heard = Date.now(); if (s.v.got(m)) this.again(s); }); as.on('message', (m) => { s.heard = Date.now(); s.a.got(m); });
      const back = (l, x) => ({ port: l.sock.address().port, ssrc: l.ssrc | 0, srtp_key: x.srtp_key, srtp_salt: x.srtp_salt });
      cb(undefined, { video: back(s.v, req.video), audio: back(s.a, req.audio) });
    } catch (e) { L.error(`Live view could not be prepared: ${e.message}`); cb(e); }
  }
  handleStreamRequest(req, cb) {
    const s = this.live.get(req.sessionID);
    if (req.type === StreamRequestTypes.STOP) { if (s) this.end(s, 'closed'); cb(); return; }
    if (!s) { cb(new Error('No such live view')); return; }
    cb();
    if (req.type === StreamRequestTypes.RECONFIGURE) { this.retune(s, req.video); return; }
    const { video: v, audio: a } = s.req = req; s.v.pt = v.pt; s.a.pt = a.pt; s.askedAt = Date.now(); s.state = 'starting'; s.quiet = Math.max(30, (v.rtcp_interval || 0.5) * 5) * 1000; s.slow = a.packet_time >= 60;
    L.info(`Live view ${s.n}${this.c.bell ? '' : ` of ${this.c.own.name}`} for ${s.who}: Apple Home asks for ${v.width}×${v.height}, ${v.max_bit_rate} kbps${s.slow ? ', over a slow connection' : ''}`);
    this.c.changed(); this.begin(s);
  }

  /* ---- the picture ---- */
  async begin(s) {
    try {
      const there = Promise.race([s.v.heard, s.a.heard, sleep(s.slow ? 1000 : 200)]);           // what's sent before the other side listens is lost, and that would be the full picture everything else builds on
      const src = await this.c.hub.ready(); if (s.state === 'ended') return;
      const v = s.req.video, tiny = Math.min(v.width, v.height) <= 240;
      if (src.codec === 'h264' && !s.slow && !tiny && !(narrow(s.who) && this.heavy()) && this.c.cfg.v.video.mode !== 'convert') { Object.assign(s, { how: 'copy', w: src.w, h: src.h, fps: src.fps }); await there; this.play(s, this.c.hub.video); } else { this.convert(s); await there; this.play(s, s.conv.source); }
    } catch (e) { this.fail(s, e.message); }
  }
  /** Make this one a picture of its own: exactly the size and data Apple Home asks for when it's far away, and as good as its rules allow at home. */
  convert(s, light) {
    const src = this.c.hub.info, v = s.req.video, home = !s.slow && Math.min(v.width, v.height) > 240, asked = this.c.cfg.v.video.mode === 'convert' || light;
    const o = home && !asked ? ff.fit(src, ...(Math.max(src.w / src.h, src.h / src.w) > 1.5 ? [1080, 1920] : [1200, 1600])) : ff.fit(src, v.width, v.height), fps = home ? src.fps : Math.min(src.fps, v.fps);
    const kbps = !home ? Math.max(150, v.max_bit_rate) : light ? 2000 : Math.min(8000, Math.max(2000, Math.round((o.w * o.h * fps * 0.12) / 1000)));
    const c = s.conv = new Converter(this.c.hub, { ...o, fps, kbps, level: ff.levelFor(o.w, o.h, fps), slow: !home, every: light ? 1 : 2, room: home && narrow(s.who) ? Math.min(kbps * 2, Math.round((8 * 1200 * 8) / fps)) : 0 }, (why) => { if (s.conv === c) this.fail(s, why); });
    s.all.add(c); const now = () => { for (const x of s.all) if (x !== c) { x.stop(); s.all.delete(x); } Object.assign(s, { how: c.how, w: o.w, h: o.h, fps }); this.c.changed(); };
    if (!s.pic) { now(); return; }
    const once = { push: () => { c.source.fans.delete(once); if (s.conv !== c || s.state === 'ended') return; now(); this.play(s, c.source); } }; c.source.fans.add(once);          // the old one goes on until the new one has a full picture
  }
  /** Packets a millisecond. 8 is what gets through anywhere. A 4K camera's full pictures take longer than one picture lasts at that rate, and then everything stops for a moment: those go faster, if the way there can take it. */
  pace(s, src) {
    const beat = 1000 / (s.fps || 24), r = src.rate; if (s.slow || this.c.bell) return undefined;
    return (f) => { if (f.p.length / r < beat * 1.15 || narrow(s.who)) return r; s.fastAt = Date.now(); return Math.min(FAST, f.p.length / (beat * 0.7)); };
  }
  /** Are this camera's full pictures too large to get through a slow stretch in time? */
  heavy() { return !this.c.bell && this.c.hub.video.big / 8 > 1500 / (this.c.hub.info?.fps || 24); }
  /** Something got lost. Was it because a large picture came fast? Once could be chance. The second time it gets them slower, or in 1080p if they'd be late then. */
  slower(s) {
    const t = Date.now(), w = ways.get(s.who) || { n: 0, at: t }; if (narrow(s.who) || !(t - s.fastAt < 2500)) return false;
    ways.set(s.who, { n: t - w.at > DAY ? 1 : w.n + 1, at: t }); s.fastAt = 0; s.bad = s.agains = 0;
    if (narrow(s.who)) L.info(`${s.who} can’t take large pictures at full speed. From now on it gets them a little slower, and in 1080p where they’d be late`); return true;
  }
  play(s, src) {
    if (s.state === 'ended') return;
    const time = s.pic?.time, pace = this.pace(s, src); s.pic?.end();
    s.pic = new Follower(src, (f, t, done, me, rate) => s.v.send(f, t, () => {
      if (s.state !== 'playing') this.started(s); else { s.off.push(Math.abs(performance.now() - me.last)); if (s.off.length > 240) s.off.shift(); }
      done();
    }, rate), { time, pace, step: Math.max(4, (s.w * s.h) / 500000) });
    if (s.snd || !this.c.hub.info.audio || !ff.caps.eld) return;
    s.snd = new Follower(this.c.hub.audio, (f, t, done) => s.a.send(f, t, done, 10), { step: 1, lag: () => s.conv?.lag || 0 });
  }
  started(s) {
    s.state = 'playing'; s.firstMs = Date.now() - s.askedAt; this.report(s); s.beat = setInterval(() => this.report(s), Math.max(0.5, s.req.video.rtcp_interval || 0.5) * 1000);
    L.info(`Live view ${s.n} has its first picture after ${(s.firstMs / 1000).toFixed(1)} s: ${s.w}×${s.h}, ${this.name(s)}`); this.c.app.viewStarted(this.c, s);
  }
  how(s) { return s.how === 'copy' ? 'copy' : s.conv?.how || s.how; }
  name(s) { return { copy: `${this.c.its} own picture`, hw: 'converted by Quick Sync', cpu: 'converted by the processor' }[this.how(s)]; }
  /** Tell the other side which moment "now" is, for picture and sound alike. */
  report(s) {
    const t = performance.now(); s.v.report(t + s.pic.lead); if (s.snd?.sent) s.a.report(t + s.snd.lead);
  }
  /** It lost something and asks for a full picture. There's no telling the camera to make one, but the last one and all that came after it are still here. */
  again(s) {
    const t = Date.now(); if (s.state !== 'playing' || t - (s.againAt || 0) < 1500) return; s.againAt = t; if (!this.slower(s)) s.agains = (s.agains || 0) + 1;
    L.debug(`Live view ${s.n}: ${s.who} asks for a full picture`); s.pic.sync();
  }
  /** Apple Home wants another size or less data in the middle of a view. */
  retune(s, v) {
    const r = s.req.video, same = r.width === v.width && r.height === v.height && Math.abs(r.max_bit_rate - v.max_bit_rate) < r.max_bit_rate * 0.1; Object.assign(r, { width: v.width, height: v.height, fps: v.fps || r.fps, max_bit_rate: v.max_bit_rate });
    L.info(`Live view ${s.n}: Apple Home now asks for ${v.width}×${v.height}, ${v.max_bit_rate} kbps`);
    if (s.conv && !same) this.convert(s);
  }

  /* ---- keeping an eye on them ---- */
  fail(s, why) { if (s.state === 'ended') return; s.error = why; L.error(`Live view ${s.n} broke off: ${why}`); this.end(s, `broke off: ${why}`); this.c.home.stopView(s.id); }
  end(s, why) {
    if (s.state === 'ended') return;
    s.state = 'ended'; this.live.delete(s.id); clearInterval(s.beat); s.pic?.end(); s.snd?.end(); s.all.forEach((x) => x.stop()); s.v.close(); s.a.close();
    if (!s.askedAt) return;
    this.last = { ...this.show(s), endedAt: Date.now(), why, error: s.error || '' };
    L.info(`Live view ${s.n} ended: ${why}, after ${Math.round((Date.now() - s.askedAt) / 1000)} s, ${s.pic?.sent || 0} pictures`);
    this.c.app.viewEnded(this.c, s, why);
  }
  endAll(why) { [...this.live.values()].forEach((s) => this.end(s, why)); }
  /** Once a second. */
  tick() {
    const now = Date.now();
    for (const s of [...this.live.values()]) {
      if (!s.askedAt) { if (now - s.at > 30000) this.end(s, 'never started'); continue; }
      if (s.state === 'starting' && now - s.askedAt > 25000) { this.fail(s, `no picture came from ${this.c.bell ? 'the doorbell' : this.c.own.name} in 25 seconds`); continue; }
      if (now - s.heard > s.quiet) { L.warn(`Live view ${s.n}: nothing heard from ${s.who} for ${Math.round((now - s.heard) / 1000)} s`); this.end(s, 'the other side went away'); this.c.home.stopView(s.id); continue; }
      s.kbps = s.sizeAt ? Math.round(((s.v.bytes - s.size) * 8) / (now - s.sizeAt)) : null; s.size = s.v.bytes; s.sizeAt = now;
      const b = s.v.back; if (b && b.n !== s.seenN) { s.seenN = b.n; if (s.v.peak >= 2) this.slower(s); s.v.peak = 0; s.bad = b.now >= 5 ? (s.bad || 0) + 1 : Math.max(0, (s.bad || 0) - 1); }
      if (s.how === 'copy' && !s.conv && narrow(s.who) && this.heavy()) this.convert(s);
      else if (s.how === 'copy' && !s.eased && ((s.bad || 0) >= 4 || (s.agains || 0) >= 3)) { s.eased = true; L.warn(`Live view ${s.n}: the connection to ${s.who} loses too much for the full picture. Sending a lighter one`); this.convert(s, true); }
    }
    if (this.live.size) this.c.changed();
  }
  show(s) {
    const off = [...s.off].sort((a, b) => a - b), b = s.v.back;
    return { n: s.n, who: s.who, cam: this.c.id, name: this.c.info?.name || this.c.rec?.name || '', state: s.state, since: s.askedAt || s.at, w: s.w, h: s.h, fps: s.fps, how: this.how(s), codec: this.c.hub.info?.codec, slow: !!s.slow, eased: !!s.eased, narrow: narrow(s.who), kbps: s.kbps, frames: s.pic?.sent || 0, firstMs: s.firstMs || null, sound: !!s.snd?.sent, late: s.pic?.late || 0, off: off.length > 20 ? Math.round(off[Math.floor(off.length * 0.95)]) : null,
      lost: b ? { now: Math.round(b.now * 10) / 10, all: b.lost, jitter: b.jitter, rtt: b.rtt } : null, asks: s.v.asks, other: s.v.other || '', asked: s.req ? { w: s.req.video.width, h: s.req.video.height, fps: s.req.video.fps, kbps: s.req.video.max_bit_rate } : null };
  }
  view() { return [...this.live.values()].filter((s) => s.askedAt).map((s) => this.show(s)); }
}
