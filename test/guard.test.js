import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import { Door, Limit, knownHost, pagePolicy, sameSite, whoIs } from '../server/guard.js';

test('addresses at home are known, public names only when listed', () => {
  for (const h of ['192.168.1.10:8480', '127.0.0.1', '[fe80::1]:8480', 'localhost:8480', 'tower', 'Tower.local:8480', 'nas.home.arpa', 'nas.lan.']) assert.equal(knownHost(h, []), true, h);
  for (const h of [undefined, '', 'evil.example:8480', 'local.evil.example', '192.168.1.10.evil.example', 'a@tower', 'tower/x', 'evil.example#.local']) assert.equal(knownHost(h, []), false, String(h));
  assert.equal(knownHost('bell.example.com', ['bell.example.com']), true);
  assert.equal(knownHost('anything.example', ['*']), true);
  assert.equal(knownHost('x.bell.example.com', ['bell.example.com']), false);
});

test('other websites are refused, this page and programs are not', () => {
  assert.equal(sameSite({ host: 'tower:8480', origin: 'http://tower:8480' }), true);
  assert.equal(sameSite({ host: 'tower:8480' }), true);
  assert.equal(sameSite({ host: 'tower:8480', origin: 'http://tower:9000' }), false);
  assert.equal(sameSite({ host: 'tower:8480', origin: 'null' }), false);
  assert.equal(sameSite({ host: 'tower:8480', 'sec-fetch-site': 'cross-site' }), false);
});

test('a limit counts for each address and ends by itself', async () => {
  const l = new Limit(2, 1000);
  assert.deepEqual([l.over('a'), l.over('a'), l.over('a'), l.over('b')], [false, false, true, false]);
  await new Promise((r) => setTimeout(r, 1100)); assert.equal(l.over('a'), false);
});

test('the password: right, wrong, by cookie, and too often wrong', () => {
  const basic = (p) => ({ authorization: `Basic ${Buffer.from(`me:${p}`).toString('base64')}` });
  assert.equal(new Door('').check({}, 'a').is, 'in');
  const d = new Door('pass:wörd');
  for (const near of ['', 'pass:wör', 'pass:wörd ', 'pass:wörd\0', 'Pass:wörd']) assert.equal(new Door('pass:wörd').check(basic(near), 'n').is, 'no', JSON.stringify(near));
  assert.equal(d.check({}, 'a').is, 'no');
  assert.deepEqual(d.check(basic('pass:wörd'), 'a'), { is: 'in', fresh: true });
  const cookie = d.cookie({}).split(';')[0];
  assert.match(d.cookie({}), /HttpOnly; SameSite=Strict/); assert.match(d.cookie({ 'x-forwarded-proto': 'https' }), /Secure/);
  assert.equal(d.check({ cookie: `x=1; ${cookie}` }, 'b').is, 'in');
  assert.equal(d.check({ cookie: 'dh_session=nonsense' }, 'b').is, 'no');
  for (let i = 0; i < 11; i++) d.check(basic('no'), 'c');
  assert.equal(d.check(basic('pass:wörd'), 'c').is, 'wait', 'the right one has to wait too, or guessing would go on');
  assert.equal(d.check({ cookie }, 'c').is, 'in', 'who is in stays in');
  assert.equal(d.check(basic('pass:wörd'), 'a').is, 'in', 'others are not locked out');
});

test('every script and every inline tap on the page is in its policy', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), csp = pagePolicy(html)('tower:8480');
  const has = (s) => csp.includes(crypto.createHash('sha256').update(s).digest('base64'));
  const scripts = html.split('<script>').slice(1).map((s) => s.split('</script>')[0]); assert.ok(scripts.length >= 2); for (const s of scripts) assert.ok(has(s));
  for (const k of ['green', 'graphite', 'teal']) assert.ok(has(`setAccent('${k}')`), k);
  assert.ok(has("setPerf('high')")); assert.ok(!has('alert(1)')); assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp));
  assert.equal(/<script\s+src|<link[^>]+href="https?:/.test(html), false, 'nothing is loaded from elsewhere');
});

test('behind a proxy: the address the proxy saw, not one that somebody made up', () => {
  const req = (seen) => ({ headers: { 'x-forwarded-for': seen }, socket: { remoteAddress: '127.0.0.1' } });
  assert.equal(whoIs(req('1.1.1.1, 192.0.2.7'), 0), '127.0.0.1'); assert.equal(whoIs(req('1.1.1.1, 192.0.2.7'), 1), '192.0.2.7'); assert.equal(whoIs(req(undefined), 1), '127.0.0.1');
});
