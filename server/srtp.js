/* The way to the iPhone or Apple TV: encrypted packets (SRTP, RFC 3711), a report on them twice a second, and what the other side reports back. */
import crypto from 'node:crypto';
import { BURST } from './flow.js';

const TAG = 10;
/** The keys for one stream, made from the one HomeKit agreed on. */
export function keysFrom(key, salt) {
  const make = (label, n) => { const iv = Buffer.alloc(16); salt.copy(iv); iv[7] ^= label; return crypto.createCipheriv('aes-128-ctr', key, iv).update(Buffer.alloc(n)); };
  return { rtp: { key: make(0, 16), auth: make(1, 20), salt: make(2, 14) }, rtcp: { key: make(3, 16), auth: make(4, 20), salt: make(5, 14) } };
}
function crypt(k, ssrc, index, body) {
  const iv = Buffer.alloc(16); k.salt.copy(iv);
  iv.writeUInt32BE((iv.readUInt32BE(4) ^ ssrc) >>> 0, 4); iv.writeUInt16BE(iv.readUInt16BE(8) ^ Math.floor(index / 0x100000000), 8); iv.writeUInt32BE((iv.readUInt32BE(10) ^ index) >>> 0, 10);
  return crypto.createCipheriv('aes-128-ctr', k.key, iv).update(body);
}
const sign = (k, ...parts) => { const h = crypto.createHmac('sha1', k.auth); parts.forEach((p) => h.update(p)); return h.digest().subarray(0, TAG); };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };

export function sealRtp(k, head, body, roc) { const seq = head.readUInt16BE(2), out = crypt(k.rtp, head.readUInt32BE(8), roc * 65536 + seq, body); return [head, out, sign(k.rtp, head, out, u32(roc))]; }
export function sealRtcp(k, b, index) { const out = Buffer.concat([b.subarray(0, 8), crypt(k.rtcp, b.readUInt32BE(4), index, b.subarray(8)), u32(index | 0x80000000)]); return Buffer.concat([out, sign(k.rtcp, out)]); }
/** A report from the other side, or null if it isn't one or isn't theirs. */
export function openRtcp(k, b) {
  if (b.length < 8 + 4 + TAG) return null;
  const end = b.length - TAG; if (!crypto.timingSafeEqual(sign(k.rtcp, b.subarray(0, end)), b.subarray(end))) return null;
  const word = b.readUInt32BE(end - 4), body = b.subarray(8, end - 4); return word & 0x80000000 ? Buffer.concat([b.subarray(0, 8), crypt(k.rtcp, b.readUInt32BE(4), word & 0x7fffffff, body)]) : b.subarray(0, end - 4);
}

/** One stream, picture or sound, to one device. */
export class Leg {
  seq = crypto.randomInt(0x4000); roc = 0; start = crypto.randomInt(0x7fffffff); packets = 0; bytes = 0; reports = 0; back = null; peak = 0; asks = 0; heardAt = 0;
  constructor({ sock, addr, port, key, salt, ssrc, khz }) { Object.assign(this, { sock, addr, port, ssrc: ssrc >>> 0, khz, k: keysFrom(key, salt) }); this.heard = new Promise((r) => { this.hello = r; }); }
  ts(time) { return (this.start + Math.round(time * this.khz)) >>> 0; }
  /** A whole picture (or a bit of sound), its packets spread out so that no switch or access point on the way chokes on them. One at a time: another one waits its turn. */
  send(f, time, done, rate) {
    if (this.busy) { this.next = () => this.send(f, time, done, rate); return; }
    const ts = this.ts(time), n = f.p.length; let i = 0, t0 = performance.now(); this.busy = true;
    const go = () => {
      if (this.shut) return; let may = BURST + (performance.now() - t0) * rate; const most = i + BURST + 3 * rate; if (may > most) { t0 += (may - most) / rate; may = most; }          // this server was busy for a moment: go on where it was, without a rush
      for (; i < n && i < Math.floor(may); i++) this.packet(f.p[i], i === n - 1, ts);
      if (i < n) { setTimeout(go, 1); return; }
      this.busy = false; const next = this.next; this.next = null; next?.(); done();
    };
    go();
  }
  packet(body, last, ts) {
    const h = Buffer.allocUnsafe(12); h[0] = 0x80; h[1] = (last ? 0x80 : 0) | this.pt; h.writeUInt16BE(this.seq, 2); h.writeUInt32BE(ts, 4); h.writeUInt32BE(this.ssrc, 8);
    this.sock.send(sealRtp(this.k, h, body, this.roc), this.port, this.addr);
    if (++this.seq > 0xffff) { this.seq = 0; this.roc++; }
    this.packets++; this.bytes += body.length;
  }
  /** Which moment of the stream is "now": the other side lines picture and sound up with it. */
  report(time) {
    const b = Buffer.alloc(28), t = Date.now(), s = Math.floor(t / 1000); b[0] = 0x80; b[1] = 200; b[3] = 6; b.writeUInt32BE(this.ssrc, 4);
    b.writeUInt32BE((s + 2208988800) >>> 0, 8); b.writeUInt32BE(Math.floor(((t % 1000) / 1000) * 0x100000000), 12); b.writeUInt32BE(this.ts(time), 16); b.writeUInt32BE(this.packets >>> 0, 20); b.writeUInt32BE(this.bytes >>> 0, 24);
    this.sock.send(sealRtcp(this.k, b, ++this.reports), this.port, this.addr);
  }
  /** Something came from the device. Returns true when it asks for a full picture. */
  got(m) {
    this.heardAt = Date.now(); this.hello(); if (m.length < 12 || m[1] < 192 || m[1] > 223) return false;
    const b = openRtcp(this.k, m); if (!b) return false; let want = false;
    for (let o = 0; o + 8 <= b.length;) {
      const type = b[o + 1], fmt = b[o] & 31, end = o + 4 + b.readUInt16BE(o + 2) * 4; if (end > b.length) break;
      if (type === 201 || type === 200) for (let i = 0, p = o + (type === 201 ? 8 : 28); i < fmt && p + 24 <= end; i++, p += 24) if (b.readUInt32BE(p) === this.ssrc) this.learn(b, p);
      if (type === 192 || (type === 206 && (fmt === 1 || fmt === 4))) { want = true; this.asks++; } else if (![200, 201, 202, 203].includes(type)) this.other = `${type}/${fmt}`;
      o = end;
    }
    return want;
  }
  learn(b, p) {
    const t = Date.now(), ntp = (((Math.floor(t / 1000) + 2208988800) & 0xffff) * 65536 + Math.floor(((t % 1000) / 1000) * 65536)) >>> 0, lsr = b.readUInt32BE(p + 16), dlsr = b.readUInt32BE(p + 20), rtt = lsr ? ((ntp - lsr - dlsr) >>> 0) / 65.536 : null;
    this.back = { n: (this.back?.n || 0) + 1, at: t, now: b[p + 4] / 2.56, lost: Math.max(0, b.readIntBE(p + 5, 3)), jitter: Math.round(b.readUInt32BE(p + 12) / this.khz), rtt: rtt !== null && rtt < 10000 ? Math.round(rtt) : null }; this.peak = Math.max(this.peak, this.back.now);
  }
  close() { this.shut = true; try { this.sock.close(); } catch { /* already closed */ } }
}
