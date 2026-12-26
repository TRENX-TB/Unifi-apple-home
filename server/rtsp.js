/* Where ffmpeg and this app meet: a small RTSP server that only this machine can reach. ffmpeg brings packets here (RECORD) or fetches them (PLAY).
   It runs over TCP, so nothing gets lost on the way, however big a picture is. */
import crypto from 'node:crypto';
import net from 'node:net';

const rooms = new Map(); let port = 0;
const room = (r) => { const id = crypto.randomBytes(12).toString('hex'); rooms.set(id, { ...r, socks: new Set() }); return `rtsp://127.0.0.1:${port}/${id}`; };

export const rtsp = {
  start: () => new Promise((resolve, reject) => { const s = net.createServer(serve); s.once('error', reject); s.listen(0, '127.0.0.1', () => { port = s.address().port; s.unref(); resolve(); }); }),
  /** An address ffmpeg can send a stream to: { sdp(text), packet(rtp), report(rtcp) } */
  take: (r) => room(r),
  /** An address ffmpeg can read a stream from: { sdp() → text, play(socket) → stop } */
  give: (r) => room(r),
  /** That address is no longer of use: nothing comes in or goes out through it from here on. */
  drop: (...urls) => urls.forEach((u) => { const id = u?.split('/').at(-1), r = rooms.get(id); rooms.delete(id); r?.socks.forEach((s) => s.destroy()); }),
};

function serve(sock) {
  let buf = Buffer.alloc(0), r = null, stop = null;
  sock.setNoDelay(true); sock.on('error', () => {}); sock.on('close', () => { stop?.(); stop = null; r?.socks.delete(sock); r = null; });
  const answer = (head, body) => {
    const [verb, url = ''] = head.split(' ', 2), h = (k) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'im').exec(head)?.[1].trim() || '';
    const say = (code, more = [], text = '') => sock.write([`RTSP/1.0 ${code}`, `CSeq: ${h('CSeq')}`, 'Session: 1', ...more, ...(text ? ['Content-Type: application/sdp', `Content-Length: ${Buffer.byteLength(text)}`] : []), '', text].join('\r\n'));
    r = rooms.get(url.split('/')[3]); if (!r) { say('404 Not Found'); return; } r.socks.add(sock);
    if (verb === 'ANNOUNCE') r.sdp(body);
    if (verb === 'DESCRIBE') say('200 OK', [`Content-Base: ${url}/`], r.sdp());
    else say('200 OK', verb === 'OPTIONS' ? ['Public: ANNOUNCE, DESCRIBE, SETUP, RECORD, PLAY, TEARDOWN'] : verb === 'SETUP' ? [`Transport: ${h('Transport')}`] : []);
    if (verb === 'PLAY') stop = r.play(sock); else if (verb === 'TEARDOWN') sock.end();
  };
  sock.on('data', (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (buf.length >= 4 && !sock.destroyed) {
      if (buf[0] === 0x24) {                                     // "$", a channel, a length, then a packet. Odd channels carry reports
        const n = 4 + buf.readUInt16BE(2); if (buf.length < n) return;
        if (buf[1] & 1) r?.report?.(buf.subarray(4, n)); else if (n > 16) r?.packet?.(buf.subarray(4, n));
        buf = buf.subarray(n); continue;
      }
      const e = buf.indexOf('\r\n\r\n'); if (e < 0) { if (buf.length > 65536) sock.destroy(); return; }
      const head = buf.toString('latin1', 0, e), n = e + 4 + (Number(/^content-length:\s*(\d+)/im.exec(head)?.[1]) || 0); if (buf.length < n) return;
      const body = buf.toString('utf8', e + 4, n); buf = buf.subarray(n); answer(head, body);
    }
  });
}
