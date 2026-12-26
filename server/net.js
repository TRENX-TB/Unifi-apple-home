/* The network as this container sees it. */
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';

const VIRTUAL = /^(veth|docker|br-[0-9a-f]{12}|virbr|vnet|tunl|tailscale|wg|zt|lo)/;
export function interfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => {
    const v4 = (list || []).find((a) => a.family === 'IPv4' && !a.internal);
    return v4 ? [{ name, ip: v4.address, virtual: VIRTUAL.test(name) }] : [];
  });
}
/** The address this machine uses to reach `host`: that's the network the doorbell's owner is on. */
export function routeTo(host) {
  return new Promise((resolve) => {
    const s = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4'); const end = (v) => { try { s.close(); } catch { /* closed */ } resolve(v); };
    s.on('error', () => end(null)); setTimeout(() => end(null), 3000).unref();
    s.connect(9, host, () => { try { end(s.address().address); } catch { end(null); } });
  });
}
export async function pickInterface(wanted, consoleHost) {
  const all = interfaces();
  if (wanted) { const i = all.find((x) => x.name === wanted); return i ? { ...i, auto: false } : { name: wanted, ip: '', missing: true, auto: false }; }
  const ip = consoleHost ? await routeTo(consoleHost) : null;
  const same = all.filter((x) => x.ip === ip).sort((a, b) => /^shim-|^vhost/.test(a.name) - /^shim-|^vhost/.test(b.name));     // Unraid gives br0 a twin with the same address
  const i = same[0] || all.find((x) => !x.virtual) || all[0];
  return i ? { ...i, auto: true } : null;
}
/** Behind Docker's own bridge HomeKit can't be found: its announcements don't leave the machine. */
export function onDockerBridge() {
  const all = interfaces();
  return fs.existsSync('/.dockerenv') && all.length > 0 && all.every((x) => /^eth\d+$/.test(x.name) && /^172\.(1[6-9]|2\d|3[01])\./.test(x.ip));
}

/** Ask the network who offers HomeKit, as an iPhone would, and collect the names that answer. */
export function findHomeKit(ip, ms = 1800) {
  const name = Buffer.concat(['_hap', '_tcp', 'local'].map((s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)])).concat(Buffer.from([0])));
  const q = Buffer.concat([Buffer.from([0x12, 0x34, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), name, Buffer.from([0, 12, 0, 1])]);
  return new Promise((resolve) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }), found = new Map();
    const end = (error) => { clearTimeout(t); try { s.close(); } catch { /* closed */ } resolve({ found: [...found].map(([n, from]) => ({ name: n, from })), error }); };
    const t = setTimeout(() => end(''), ms);
    s.on('error', (e) => end(e.message));
    s.on('message', (m, from) => { try { for (const n of pointers(m)) found.set(n, from.address); } catch { /* not for us */ } });
    s.bind(0, ip || undefined, () => { try { if (ip) s.setMulticastInterface(ip); s.setMulticastTTL(255); } catch { /* best effort */ } s.send(q, 5353, '224.0.0.251'); setTimeout(() => { try { s.send(q, 5353, '224.0.0.251'); } catch { /* closed */ } }, 600); });
  });
}
function pointers(m) {
  const read = (o) => { const out = []; let end = -1, hops = 0; for (;;) { const n = m[o]; if (n === undefined || hops > 20) throw new Error('bad'); if (!n) { o++; break; } if ((n & 0xc0) === 0xc0) { if (end < 0) end = o + 2; o = ((n & 0x3f) << 8) | m[o + 1]; hops++; continue; } out.push(m.toString('utf8', o + 1, o + 1 + n)); o += n + 1; } return [out, end < 0 ? o : end]; };
  let o = 12; const names = [];
  for (let i = m.readUInt16BE(4); i > 0; i--) o = read(o)[1] + 4;
  for (let i = m.readUInt16BE(6); i > 0; i--) {
    const [n, e] = read(o), type = m.readUInt16BE(e), len = m.readUInt16BE(e + 8);
    if (type === 12 && n.join('.').toLowerCase() === '_hap._tcp.local') names.push(read(e + 10)[0][0]);
    o = e + 10 + len;
  }
  return names;
}
