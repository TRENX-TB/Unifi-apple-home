/* What a visitor or an attacker would try. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { KEY, PRINT, app, fakeConsole, tidy } from './helpers.js';

const PASS = 'correct horse', SET = { setup: { done: true, again: false } }; test.after(tidy);

test('without a password', { timeout: 60000 }, async (t) => {
  const a = await app({}, { config: SET }), one = await fakeConsole(), two = await fakeConsole(); t.after(async () => { await a.stop(); one.close(); two.close(); });
  await t.test('the page and its headers', async () => {
    const r = await a.ask('/'); assert.equal(r.status, 200);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers['referrer-policy'], 'no-referrer'); assert.equal(r.headers['access-control-allow-origin'], undefined);
  });
  await t.test('a foreign name that points here learns nothing (DNS rebinding)', async () => { for (const p of ['/', '/setup', '/api/start', '/api/state', '/api/pairing', '/healthz']) assert.equal((await a.ask(p, { headers: { Host: `evil.example:${a.port}` } })).status, 421, p); });
  await t.test('other websites can neither read nor change anything', async () => {
    assert.equal((await a.ask('/api/pairing', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    for (const p of ['/api/settings', '/api/setup', '/api/reset', '/api/connection/test', '/api/console']) assert.equal((await a.ask(p, { method: 'POST', headers: { Origin: 'http://evil.example' }, body: { what: 'everything', confirm: 'ERASE' } })).status, 403, p);
    assert.equal(await a.socket({ origin: 'http://evil.example' }), false); assert.equal(await a.socket(), true);
  });
  await t.test('files outside the page can’t be fetched', async () => { for (const p of ['/../package.json', '/%2e%2e/server/index.js', '/config/config.json', '//etc/passwd']) assert.equal((await a.ask(p)).status, 404, p); });
  await t.test('nonsense gets a plain answer, no program text', async () => {
    for (const body of ['null', '[]', '5', '{ half', { console: { key: 'x' } }, { app: { demo: 'yes' } }, { __proto__: null, constructor: {} }]) { const r = await a.post('/api/settings', body); assert.ok([200, 400].includes(r.status), `${JSON.stringify(body)}: ${r.status}`); assert.doesNotMatch(r.text, /at .*\.js|node:/); }
    assert.doesNotMatch(a.log(), /TypeError/);
  });
  await t.test('the saved API key never goes to another address, nor to the page', async () => {
    const save = (host, key) => a.post('/api/console', { host, key });
    assert.equal((await save(one.at, KEY)).status, 200); assert.ok(one.keys.includes(KEY));
    for (const p of ['/api/console', '/api/connection/test']) { const r = await a.post(p, { host: two.at, key: '' }); assert.equal(r.status, 400); assert.match(r.text, /new address/); } assert.deepEqual(two.keys, []);
    assert.equal((await save(one.at, '')).status, 200, 'the same address needs no key');
    assert.doesNotMatch((await Promise.all(['/api/start', '/api/state', '/api/report', '/api/log'].map((p) => a.ask(p)))).map((r) => r.text).join() + a.log(), new RegExp(KEY));
    for (const f of fs.readdirSync(a.data, { recursive: true })) assert.equal(fs.statSync(path.join(a.data, f)).mode & 0o077, 0, `${f} is private`);
  });
  await t.test('too many changes at once are slowed down', async () => { let last; for (let i = 0; i < 95; i++) last = await a.post('/api/settings'); assert.equal(last.status, 429); assert.ok(+last.headers['retry-after'] > 0); });
});

test('with a password', { timeout: 60000 }, async (t) => {
  const a = await app({ WEB_PASSWORD: PASS, TRUST_PROXY: '1' }, { config: SET }); t.after(() => a.stop());
  const as = (p, from) => ({ Authorization: `Basic ${Buffer.from(`me:${p}`).toString('base64')}`, ...(from && { 'X-Forwarded-For': from }) });
  assert.equal((await a.ask('/healthz')).status, 200);
  for (const p of ['/', '/index.html', '/setup', '/api/start', '/api/state', '/api/pairing', '/api/report', '/nothing']) { const r = await a.ask(p); assert.equal(r.status, 401, p); assert.match(r.headers['www-authenticate'], /^Basic/); }
  assert.equal((await a.post('/api/reset', { what: 'everything', confirm: 'ERASE' })).status, 401);
  const r = await a.ask('/', { headers: as(PASS) }); assert.equal(r.status, 200); const Cookie = r.headers['set-cookie'][0].split(';')[0];
  assert.equal((await a.ask('/api/state', { headers: { Cookie } })).status, 200);
  assert.deepEqual([await a.socket({ headers: {} }), await a.socket({ headers: { Cookie } })], [false, true]);
  let last; for (let i = 0; i < 12; i++) last = await a.ask('/', { headers: as(`guess ${i}`, `9.9.9.${i}, 192.0.2.7`) }); assert.equal(last.status, 429, 'an invented address in front doesn’t help');
  assert.equal((await a.ask('/', { headers: as(PASS, '192.0.2.8') })).status, 200, 'the visitor next door is not locked out');
  assert.doesNotMatch(a.log(), new RegExp(PASS));
});

test('only the pinned certificate gets the API key', { timeout: 60000 }, async (t) => {
  const c = await fakeConsole(); t.after(() => c.close());
  for (const [print, good] of [[PRINT, true], ['AA'.repeat(32), false]]) {
    const a = await app({ UNIFI_CERT_SHA256: print }), r = await a.post('/api/connection/test', { host: c.at, key: KEY }); await a.stop();
    if (good) { assert.equal(r.status, 200, r.text); assert.ok(c.keys.length); c.keys.length = 0; } else { assert.equal(r.status, 400); assert.match(r.text, /certificate/); assert.deepEqual(c.keys, []); }
  }
});
