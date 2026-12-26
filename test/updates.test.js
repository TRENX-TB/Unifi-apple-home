import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { PATIENCE, Reach } from '../server/reach.js';
import { REPO, Updates, newer } from '../server/updates.js';

async function check(answer, now = '2.0.0') {
  const seen = [], s = http.createServer((q, r) => { seen.push(q.url); answer(q, r); }); await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  const u = new Updates({ base: `http://127.0.0.1:${s.address().port}`, now }), out = await u.check(); await u.check(); s.closeAllConnections(); s.close(); return { ...out, seen };
}
const say = (version, log = '') => (q, r) => r.end(q.url === '/package.json' ? JSON.stringify({ version }) : log);

test('a newer version, with what’s new as plain text', async () => {
  const r = await check(say('2.10.0', '# Changelog\n\n## 2.10.0\n\n- **New** `thing` [here](http://x)\n\n## 2.0.0\n\n- old')); assert.equal(r.newer, true); assert.equal(r.latest, '2.10.0'); assert.match(r.notes, /New thing here/); assert.doesNotMatch(r.notes, /old|\*\*|http/); assert.equal(r.seen.length, 2, 'asked again within a minute: not sent');
});
test('the same or an older one', async () => { assert.equal((await check(say('2.0.0'))).newer, false); assert.equal((await check(say('1.9.9'))).newer, false); assert.equal(newer('2.10.0', '2.9.9'), true); });
test('whatever else comes back, nothing is made of it', async () => {
  for (const v of ['99', '3.0.0-<script>', '3.0.0\n', { a: 1 }, null, '99999.0.0']) { const r = await check(say(v)); assert.deepEqual([r.newer, r.latest], [false, null], String(v)); assert.match(r.error, /no version number/); }
  assert.match((await check((q, r) => r.end('null'))).error, /no version number/); assert.match((await check((q, r) => r.end('<html>'))).error, /unexpected/);
  const moved = await check((q, r) => { r.writeHead(302, { Location: 'http://127.0.0.1:1/' }); r.end(); }); assert.match(moved.error, /reach GitHub/); assert.deepEqual(moved.seen, ['/package.json'], 'redirects aren’t followed');
  assert.match((await check((q, r) => { r.write('{'); const t = setInterval(() => r.write(' '.repeat(20000)), 1); r.on('close', () => clearInterval(t)); })).error, /too long/);
  assert.match((await check((q, r) => { r.statusCode = 404; r.end(); })).error, /isn’t on GitHub yet/); assert.match((await check((q) => q.socket.destroy())).error, /reach GitHub/);
});
test('nobody answers: it gives up', { timeout: 15000 }, async () => { assert.match((await check(() => {})).error, /reach GitHub/); });
test('the repository is this one', () => assert.match(REPO, /^[\w.-]+\/Unifi-apple-home$/));

test('connecting first, offline when it has gone on too long', () => {
  const r = new Reach(), t = 1e6; assert.equal(r.of(false, false, t), 'connecting'); assert.equal(r.of(false, false, t + PATIENCE - 1), 'connecting'); assert.equal(r.of(false, false, t + PATIENCE), 'offline');
  assert.equal(r.of(true, false, t + PATIENCE + 1), 'online'); assert.equal(r.of(false, false, t + PATIENCE + 2), 'connecting', 'its time starts again'); assert.equal(r.of(false, true, t + PATIENCE + 3), 'offline', 'a refused key: at once');
});
