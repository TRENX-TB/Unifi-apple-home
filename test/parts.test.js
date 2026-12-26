import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-')); process.env.UNIFI_API_KEY = '';
const { Config, identity, merge } = await import('../server/config.js');
const { addSecret, clean } = await import('../server/log.js');
const { parseHost } = await import('../server/protect.js');
const { links } = await import('../server/ffmpeg.js');
const { sizesFor } = await import('../server/stream.js');
const { keysFrom, openRtcp, sealRtcp, sealRtp } = await import('../server/srtp.js');
const FILE = path.join(process.env.DATA_DIR, 'config.json'), hex = (s) => Buffer.from(s, 'hex');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('settings: kept, private, and only known values get in', () => {
  const a = new Config(); a.patch({ homekit: { name: 'Front Door' } });
  assert.equal(fs.statSync(FILE).mode & 0o777, 0o600);
  const b = new Config(); assert.equal(b.v.homekit.name, 'Front Door'); assert.equal(b.v.homekit.pin, a.v.homekit.pin);
  assert.throws(() => b.patch({ console: { key: 'x' } })); assert.throws(() => b.patch({ __proto__: { x: 1 }, constructor: { name: 'x' } })); assert.throws(() => b.patch({ video: { mode: 'nonsense' } }));
  assert.doesNotMatch(JSON.stringify(b.view()), new RegExp(b.v.homekit.pin));
});

test('settings: a damaged file is set aside, one that cannot be read stops the app', () => {
  const pin = new Config().v.homekit.pin, good = fs.readFileSync(FILE);
  fs.writeFileSync(FILE, '{ half'); const c = new Config(); assert.match(c.problem, /set aside/); assert.notEqual(c.v.homekit.pin, pin);
  fs.rmSync(FILE); fs.mkdirSync(FILE); assert.throws(() => new Config(), /EISDIR/); fs.rmdirSync(FILE);
  fs.writeFileSync(FILE, good); assert.equal(new Config().v.homekit.pin, pin);
});

test('settings: a file can’t change the program’s own objects', () => {
  const v = merge({ a: { x: 1 } }, JSON.parse('{"__proto__":{"bad":1},"constructor":{"prototype":{"bad":1}},"a":{"__proto__":{"bad":1},"x":2}}'));
  assert.equal({}.bad, undefined); assert.equal(v.a.x, 2); assert.equal(v.a.bad, undefined);
});

test('an identity Apple accepts', () => { for (let i = 0; i < 200; i++) { const d = identity(); assert.match(d.pin, /^\d{3}-\d{2}-\d{3}$/); assert.match(d.mac, /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/); assert.equal(parseInt(d.mac, 16) & 1, 0); } });

test('console addresses', () => {
  assert.deepEqual(parseHost('https://192.168.1.1/protect'), { host: '192.168.1.1', port: 443, text: '192.168.1.1' });
  assert.equal(parseHost('unifi.local:8443').port, 8443); assert.equal(parseHost('[fd00::1]:443').host, 'fd00::1');
  for (const bad of ['', 'a b', 'x:99999', 'x@y', 'x?y']) assert.equal(parseHost(bad), null, bad);
});

test('stream links always lead to the console, whatever it answers', () => {
  for (const l of links('rtsps://evil.example:7441/abc?enableSrtp', '192.168.1.1')) assert.match(l, /^rtsps?:\/\/192\.168\.1\.1:/);
  assert.deepEqual(links('file:///etc/passwd', '192.168.1.1'), []);
});

test('secrets never get into the log', () => {
  addSecret('my-api-key-1'); const t = clean('key my-api-key-1 at rtsps://192.168.1.1:7441/AbCdEf?enableSrtp');
  assert.doesNotMatch(t, /my-api-key-1|AbCdEf/);
});

test('sizes for Apple Home: one shape, no more than fifteen', () => { for (const [w, h] of [[960, 1280], [1600, 1200], [3840, 2160], [2688, 1512]]) { const s = sizesFor(w, h); assert.ok(s.length <= 15 && s.length > 3, `${w}x${h}: ${s.length}`); } });

test('SRTP: the reference values of RFC 3711 and libsrtp', () => {
  const k = keysFrom(hex('e1f97a0d3e018be0d64fa32c06de4139'), hex('0ec675ad498afeebb6960b3aabe6'));
  assert.equal(k.rtp.key.toString('hex'), 'c61e7a93744f39ee10734afe3ff7a087');
  assert.equal(Buffer.concat(sealRtp(k, hex('800f1234decafbadcafebabe'), Buffer.alloc(16, 0xab), 0)).toString('hex'), '800f1234decafbadcafebabe4e55dc4ce79978d88ca4d215949d2402b78d6acc99ea179b8dbb');
  const plain = hex('80c80006cafebabe000102030405060708090a0b0c0d0e0f10111213'), sealed = sealRtcp(k, plain, 5);
  assert.deepEqual(openRtcp(k, sealed), plain); sealed[12] ^= 1; assert.equal(openRtcp(k, sealed), null);
});
