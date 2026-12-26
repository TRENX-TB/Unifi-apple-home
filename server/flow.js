/* Pictures on their way through. Apple's Home app shows each one the moment it arrives and evens nothing out by itself, so the even pace has to be made here:
   a Source puts packets together to whole pictures and says when each is due; a Follower hands them on at exactly that moment. */
import { log } from './log.js';

const BURST = 10;                      // packets that may leave at once; the rest of a big picture follows at `rate` packets a millisecond
const MARGIN = 12, CEILING = 400, WINDOW = 60000, FALL = 0.003;
const now = () => performance.now();

/** When is a picture due? At the camera's own pace, just late enough that the slowest of the last minute would have been in time too. All in ms.
    Sound takes longer to get ready than a picture does. The two are mates: they share the longer delay, so they leave together and lips match words. */
class Clock {
  lows = []; highs = []; hold = null; want = null; at = 0; mate = null;
  due(t, at) {
    const late = at - t, keep = (l, worse) => { while (l.length && worse(l.at(-1)[1])) l.pop(); l.push([at, late]); while (at - l[0][0] > WINDOW) l.shift(); return l[0][1]; };
    const low = keep(this.lows, (x) => x >= late), high = keep(this.highs, (x) => x <= late), top = low + CEILING, m = this.mate?.();
    this.want = Math.min(high + MARGIN, top); const want = m?.want != null && at - m.at < 2000 ? Math.min(top, Math.max(this.want, m.want)) : this.want;
    this.hold = this.hold === null || want > this.hold ? want : Math.min(top, Math.max(want, this.hold - FALL * (at - this.at)));     // up at once, down so slowly that nobody sees it
    this.at = at; return t + this.hold;
  }
  /** How unevenly things have been coming in. */
  get jitter() { return this.lows.length ? this.highs[0][1] - this.lows[0][1] : 0; }
}

/** Does a full picture start in this packet? */
function isKey(codec, b) {
  const has = (f, o, end) => { while (o + 2 < end) { const n = b.readUInt16BE(o); if (f(b[o + 2])) return true; o += 2 + n; } return false; };
  if (codec === 'hevc') { const full = (x) => { const t = (x >> 1) & 63; return t >= 16 && t <= 21; }, t = (b[0] >> 1) & 63; return t === 49 ? (b[2] & 0x80) > 0 && (b[2] & 63) >= 16 && (b[2] & 63) <= 21 : t === 48 ? has(full, 2, b.length) : full(b[0]); }
  const full = (x) => (x & 31) === 5, t = b[0] & 31;
  return t === 28 ? (b[1] & 0x80) > 0 && full(b[1]) : t === 24 ? has(full, 1, b.length) : full(b[0]);
}

export class Source {
  fans = new Set(); gop = []; cur = null; clock = new Clock(); codec = ''; open = false; epoch = 0; t = 0; raw = 0; ts = null; at = 0; seen = 0; gap = null; big = 0; steps = []; stats = [];
  constructor({ sound = false, khz = 90, rate = 8 } = {}) { this.sound = sound; this.khz = khz; this.rate = rate; }
  /** A new connection: nothing before it counts any more. */
  fresh(codec = '') { this.born = Date.now(); this.zero = null; this.codec = codec; this.epoch++; this.newClock(); this.gop = []; this.steps = []; this.cur = this.ts = null; this.open = this.sound; this.stats = []; this.gap = this.keyT = null; this.big = 0; }
  newClock() { this.clock = new Clock(); this.clock.mate = this.mate; }
  /** ffmpeg counts picture and sound from the same moment but starts each count anywhere. Its first report, sent as it begins, gives away where: that's how the two are kept in step. */
  report(b) { if (this.zero === null && this.ts === null && b.length >= 20 && b[1] === 200) this.zero = b.readUInt32BE(16) - ((b.readUInt32BE(8) - 2208988800) * 1000 + b.readUInt32BE(12) / 4294967.296 - this.born) * this.khz; }
  packet(b) {
    const ts = b.readUInt32BE(4), p = b.subarray(12);
    if (this.cur && this.cur.ts !== ts) this.whole();
    const c = this.cur ||= { ts, p: [], bytes: 0, key: this.sound };
    c.p.push(p); c.bytes += p.length; c.key ||= isKey(this.codec, p);
    if (this.sound || b[1] & 0x80) this.whole();
  }
  whole() {
    const f = this.cur, at = now(), first = this.ts === null, step = first ? 0 : ((f.ts - this.ts) | 0) / this.khz, jump = !first && (step < -50 || step - (at - this.at) > 1500); this.cur = null; this.ts = f.ts;
    if (jump) { log.add('debug', 'video', `A camera's clock jumped by ${Math.round(step)} ms`); this.epoch++; this.newClock(); }
    this.raw = first ? (this.zero === null ? 0 : (Math.round(f.ts - this.zero) | 0) / this.khz) : this.raw + step; this.at = at; this.seen++;
    this.t = first || jump || this.sound ? this.raw : this.beat(step);
    f.t = this.t; f.e = this.epoch; f.tx = Math.max(0, f.p.length - BURST) / this.rate;                   // a big picture has to start leaving earlier to be there in time
    f.due = this.clock.due(f.t, at + f.tx);
    if (!this.sound) {
      this.stats.push([at, f.bytes]); while (at - this.stats[0][0] > 5000) this.stats.shift();
      if (f.key) { if (this.keyT != null) this.gap = this.t - this.keyT; this.keyT = this.t; this.big = Math.max(f.p.length, this.big * 0.95); this.gop = [f]; this.open = true; } else if (!this.open) return;
      else if (this.gop.length) { if (this.gop.length < 1000) this.gop.push(f); else this.gop = []; }
    }
    for (const w of this.fans) w.push(f);
  }
  /** The camera takes its pictures evenly, but the times they arrive with wobble, and ffmpeg shifts them now and then. So: keep to the beat, and drift towards the given time too gently to be seen. */
  beat(step) {
    const s = this.steps; s.push(step); if (s.length > 48) s.shift();
    let mid = [...s].sort((a, b) => a - b)[s.length >> 1]; if (s.length > 8 && s.slice(-4).every((x) => x > mid * 1.5 || x < mid * 0.6)) { s.splice(0, s.length - 4); mid = s[1]; }          // it changed its pace, as cameras do in the dark
    const even = s.filter((x) => x > mid * 0.4 && x < mid * 1.6), one = even.reduce((a, b) => a + b, 0) / (even.length || 1); if (!(one > 0)) return this.raw;
    const t = this.t + (step < one * 2.6 ? one : step), off = this.raw - t; return Math.abs(off) > 250 ? this.raw : t + Math.max(-2, Math.min(2, off * 0.05));
  }
  view() { const s = this.stats, ms = s.length > 1 ? s.at(-1)[0] - s[0][0] : 0; return { fps: ms ? Math.round(((s.length - 1) * 10000) / ms) / 10 : null, kbps: ms ? Math.round((s.slice(1).reduce((n, x) => n + x[1], 0) * 8) / ms) : null, gap: this.gap ? Math.round(this.gap / 100) / 10 : null, jitter: Math.round(this.clock.jitter), delay: this.clock.hold === null ? null : Math.round(this.clock.hold - this.clock.lows[0][1]) }; }
}

/** Somebody watching: starts at once with the last full picture, runs up to the present, then keeps the camera's pace.
    send(picture, time, done, watcher, rate): time is in ms on this watcher's own clock, and only ever goes up. rate is how many packets a millisecond; pace(picture) may ask for more than usual. */
export class Follower {
  q = []; base = null; e = -1; last = 0; time = 0; timer = null; busy = false; ended = false; late = 0; sent = 0;
  constructor(src, send, { step = 4, time = 0, lag, pace } = {}) { this.src = src; this.send = send; this.step = step; this.time = time; this.lag = lag; this.pace = pace; src.fans.add(this); this.sync(); }
  due(f) { return f.due + (this.lag?.() || 0); }
  /** (Again) from the last full picture. */
  sync() { this.base = null; this.q = this.src.sound ? [] : [...this.src.gop]; this.run(); }
  push(f) {
    if (f.key && this.q.length && now() - this.due(this.q[0]) > 150) { this.q = []; this.base = null; }          // too far behind, and here's a full picture: go on from that one
    this.q.push(f); this.run();
  }
  run() {
    if (this.going) return; this.going = true;
    while (!this.timer && !this.busy && !this.ended && this.q.length) {
      const f = this.q[0], t = now(), due = this.due(f), when = Math.max(due, this.last + this.step, t), rate = this.pace && this.sent && this.base !== null ? this.pace(f) : this.src.rate, tx = rate === this.src.rate ? f.tx : Math.max(0, f.p.length - BURST) / rate, wait = when - tx - t;
      if (wait > 0.5) { this.timer = setTimeout(() => { this.timer = null; this.run(); }, wait); break; }
      this.q.shift(); this.last = when; this.sent++;
      if (f.e !== this.e) { this.e = f.e; this.base = null; }
      if (this.base === null) { if (when - due < 3) this.base = when - f.t; } else if (when - due > 25) this.late++;
      this.time = Math.max(this.time + 1, this.base === null ? when : f.t + this.base);                   // while catching up: the time it's sent; after that: the camera's own
      this.lead = this.time - when; this.busy = true;
      this.send(f, this.time, () => { this.busy = false; this.run(); }, this, rate);
    }
    this.going = false;
  }
  end() { this.ended = true; clearTimeout(this.timer); this.src.fans.delete(this); this.q = []; }
}

/** Hand a source on to ffmpeg, over the connection it opened. What's past already goes first and all at once, only so that ffmpeg can make sense of what follows:
    it carries times below one second, and the commands leave everything out that comes before NOW. So the first thing to be seen is the present.
    One picture always goes ahead like that, even if there's no past yet: ffmpeg counts the time from the first one it gets. And that one is never at 0, which ffmpeg takes for "not known yet". */
export const NOW = 5;
export function feed(src, sock, began) {
  let n = 0, k = 0, t0 = null; const opened = now();
  const f = new Follower(src, (p, time, done, me) => {
    if (t0 === null && k && (me.base !== null || now() - opened > 3000)) { t0 = time - NOW * 2000; began?.(t0); }
    const out = [], ts = Math.round((t0 === null ? ++k : time - t0) * 90) >>> 0;
    p.p.forEach((b, i) => { const h = Buffer.alloc(16); h[0] = 0x24; h.writeUInt16BE(12 + b.length, 2); h[4] = 0x80; h[5] = (i === p.p.length - 1 ? 0x80 : 0) | 96; h.writeUInt16BE(n++ & 0xffff, 6); h.writeUInt32BE(ts, 8); h[15] = 1; out.push(h, b); });
    if (sock.writableLength > 60e6) sock.destroy(); else sock.write(Buffer.concat(out));
    done();
  }, { step: 0 });
  return () => f.end();
}
export { BURST };
