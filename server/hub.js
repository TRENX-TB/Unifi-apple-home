/* A camera's stream, for everybody who watches it. The doorbell's is open all the time. That's why a live view starts at once: the last full picture is always here, and nobody has to wait for the console or for the next one.
   The other cameras' are opened when they're about to be needed, and closed again a while after nobody is watching. */
import * as ff from './ffmpeg.js';
import { Source, feed } from './flow.js';
import { log } from './log.js';
import { rtsp } from './rtsp.js';

const L = log.for('video'), QUIET = 6000, WAITS = [500, 1000, 2000, 4000, 8000, 15000];
const AFTER = 15000, MOST = 8;         // how long a stream stays open after the last one has left; and how many are opened only because somebody might want them

export class Hub {
  status = 'off'; error = ''; info = null; since = null; drops = 0; tries = 0; want = false; till = 0; p = null; turn = 0; opening = null; sdp = '';
  video = new Source(); audio = new Source({ sound: true, khz: 16 });
  constructor(cam) { this.c = cam; this.always = cam.bell; this.video.mate = () => this.audio.clock; this.audio.mate = () => this.video.clock; }

  start() { this.want = true; this.turn++; clearTimeout(this.timer); this.tries = 0; this.open(); }
  stop() { this.want = false; this.till = 0; this.turn++; clearTimeout(this.timer); this.close(); this.video.fresh(); this.audio.fresh(); this.set('off'); }          // the last seconds of a 4K camera are 10 MB and more: don't hold on to them
  /** Again from the start: another doorbell, or somebody asked for it. */
  restart() { this.close(); this.info = null; this.anew = true; if (this.always || this.want) this.start(); }
  close() { const p = this.p; this.p = null; ff.stop(p); rtsp.drop(...(this.urls || [])); this.urls = null; }
  set(status, error = '') { if (this.status === status && this.error === error) return; this.status = status; this.error = error; this.c.changed(); }
  /** Open for at least that long from now on. */
  warm(ms, sure = false) {
    if (this.always || (!this.want && !sure && this.c.app.all.filter((c) => c.hub.want && !c.bell).length >= MOST)) return;
    this.till = Math.max(this.till, performance.now() + ms); if (!this.want) this.start();
  }

  async open() {
    if (this.p || !this.want || this.opening === this.turn) return; const turn = this.opening = this.turn; if (this.status !== 'error') this.set('connecting');
    try {
      const fresh = this.anew || this.tries > 1; this.anew = false; const src = await this.c.source({ fresh }); if (turn !== this.turn) return;          // stopped or started again meanwhile, perhaps for another doorbell
      const i = this.info = { ...src }; this.c.shapeIs(i); this.now = { audio: '' };
      const picture = rtsp.take({ sdp: (t) => { this.sdp = t; i.codec = /\bH265\//i.test(t) ? 'hevc' : 'h264'; this.video.fresh(i.codec); }, report: (b) => this.video.report(b), packet: (b) => { this.video.packet(b); if (this.status !== 'live' && this.video.gop.length) this.up(); } });
      const sound = src.audio && ff.caps.eld ? rtsp.take({ sdp: () => this.audio.fresh(), report: (b) => this.audio.report(b), packet: (b) => this.audio.packet(b) }) : '';
      const p = this.p = ff.start(ff.hubArgs({ url: src.url, picture, sound })); let why = '', mic = false; this.urls = [picture, sound]; this.video.at = performance.now();
      ff.listen(p, (lv, text) => { if (lv === 'info') { if (this.p === p) this.tells(text); return; } if (/matches no streams/.test(text)) mic = true; if (/error|fatal/.test(lv) && !ff.isChatter(text)) why = text; L.debug(`${this.c.its} stream: ${text}`); });
      p.once('close', (code) => {
        if (this.p !== p) return; this.p = null; rtsp.drop(picture, sound); if (mic) { this.anew = true; why = 'its microphone was turned off'; }
        this.lost(this.quiet ? `${this.c.its} stream went quiet` : why || (code ? `ffmpeg ended (${code})` : 'the console ended it')); this.quiet = false;
      });
    } catch (e) { if (turn === this.turn) this.lost(e.message); } finally { if (this.opening === turn) this.opening = null; }
  }
  /** What ffmpeg finds in the stream counts, not what was in it last time: somebody may have changed the camera's settings meanwhile. */
  tells(text) {
    const n = this.now, i = this.info, m = n && /^\s*Stream #0:\d+.*?: (Video|Audio): (\w+)/.exec(text), z = /, (\d{2,5})x(\d{2,5})\b/.exec(text);
    if (m?.[1] === 'Audio') n.audio = m[2]; else if (m && z) Object.assign(n, { codec: m[2], w: +z[1], h: +z[2], fps: Math.round(Number(/, ([\d.]+) fps/.exec(text)?.[1])) || i.fps });
    if (!n?.w || !/^(Stream mapping|Output #)/.test(text)) return; this.now = null; if (!Object.keys(n).some((k) => n[k] !== i[k])) return;
    const sound = n.audio && !i.audio; L.info(`${this.c.Its} stream has changed: now ${n.w}×${n.h}, ${n.fps} fps, ${n.codec === 'hevc' ? 'H.265' : 'H.264'}, ${n.audio ? 'with' : 'no'} sound`);
    Object.assign(i, n); this.c.shapeIs(i); if (sound) { this.close(); this.start(); }                          // it was opened without
  }
  up() { this.tries = 0; this.since = Date.now(); this.set('live'); const i = this.info; L.info(`${this.c.Its} stream is open: ${i.w}×${i.h}, ${i.fps} fps, ${i.codec === 'hevc' ? 'H.265' : 'H.264'}${i.audio ? ', with sound' : ', no sound'}`); }
  lost(why) {
    if (!this.want) return;
    if (this.status === 'live') this.drops++;
    if (this.tries === 0 || this.error !== why) L.warn(`${this.c.Its} stream isn’t open: ${why}`);
    this.since = null; this.set('error', why); clearTimeout(this.timer);
    this.timer = setTimeout(() => this.open(), WAITS[Math.min(this.tries++, WAITS.length - 1)]);
  }
  /** Once a second. */
  watch() {
    const t = performance.now(); if (this.p && t - this.video.at > QUIET + (this.status === 'live' ? 0 : 6000)) { this.quiet = true; ff.stop(this.p); }
    if (this.always || !this.want) return;
    if (this.video.fans.size) this.till = Math.max(this.till, t + AFTER); else if (t > this.till) { L.info(`${this.c.Its} stream is closed: nobody is watching`); this.stop(); }
  }
  /** Resolves once pictures are coming in. */
  async ready(ms = 20000) {
    if (!this.always) { await this.c.there(); this.warm(ms + 2000, true); }
    for (const end = Date.now() + ms; this.status !== 'live'; await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end || !this.want) throw new Error(this.error || `${this.c.its} stream isn’t open`); return this.info;
  }
  /** An address where ffmpeg can read the stream, from the last full picture on. */
  give(began) { return rtsp.give({ sdp: () => this.sdp, play: (sock) => feed(this.video, sock, began) }); }
  view() { return { status: this.status, error: this.error, since: this.since, drops: this.drops, ...(this.info ? { w: this.info.w, h: this.info.h, codec: this.info.codec, audio: !!this.info.audio, via: this.info.via } : {}), ...(this.status === 'live' ? this.video.view() : {}) }; }
}

/** The hub's picture, made smaller or into H.264 for one watcher. Uses Quick Sync, and the processor when that fails. */
export class Converter {
  dead = false;
  constructor(hub, opt, failed) { this.hub = hub; this.opt = opt; this.failed = failed; this.source = new Source({ rate: opt.slow ? 2 : 8 }); this.start(ff.caps.hw.ok ? 'hw' : 'cpu'); }
  start(how) {
    this.how = how; const from = this.hub.give((time) => { this.began = time; }), to = rtsp.take({ sdp: () => this.source.fresh('h264'), report: (b) => this.source.report(b), packet: (b) => this.source.packet(b) }); let why = '';
    const args = ff.convertArgs({ from, to, how, ...this.opt }), p = this.p = ff.start(args); L.debug(`convert: ffmpeg ${args.join(' ')}`);
    ff.listen(p, (lv, text) => { if (/error|fatal/.test(lv) && !ff.isChatter(text)) why = text; L.debug(`convert: ${text}`); });
    p.once('close', (code) => {
      rtsp.drop(from, to); if (this.dead || this.p !== p) return;
      if (how === 'hw' && !this.source.seen) { L.warn(`Quick Sync could not convert this picture (${why || code}). Using the processor instead`); this.start('cpu'); } else this.failed(why || `ffmpeg ended (${code})`);
    });
  }
  /** How much later a picture is for having been converted. Its sound waits as long. */
  get lag() { const h = this.source.clock.hold; return h === null || !this.began ? 0 : Math.min(1000, Math.max(0, h - this.began)); }
  stop() { this.dead = true; ff.stop(this.p); }
}
