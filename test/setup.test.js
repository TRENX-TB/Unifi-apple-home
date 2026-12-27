/* The first start, updating from an earlier version, starting again, the demo and erasing. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERAS, KEY, app, fakeConsole, tidy, wait } from './helpers.js';

test.after(tidy);
/* the settings without the ports: a camera gets its port when it's published, which can happen at any moment */
const kept = (v) => ({ ...v, cams: { ...v.cams, list: v.cams.list.map((c) => ({ ...c, home: { ...c.home, port: 0 } })) } });
const page = async (a) => { const r = await a.ask('/'); return r.status === 302 ? r.headers.location : r.status; };

test('the first start', { timeout: 60000 }, async (t) => {
  const c = await fakeConsole(), a = await app(); t.after(async () => { await a.stop(); c.close(); });
  assert.equal(await page(a), '/setup'); assert.equal((await a.ask('/')).headers['cache-control'], 'no-store'); assert.equal((await a.ask('/setup')).status, 200);
  assert.deepEqual((await a.ask('/api/start')).json.setup, { needed: true, again: false, host: '', keySet: false, doorbell: '', out: [] });

  await t.test('trying a console keeps nothing', async () => {
    assert.match((await a.post('/api/connection/test', { host: c.at, key: 'wrong-key' })).text, /refused the API key/);
    const r = (await a.post('/api/connection/test', { host: c.at, key: KEY })).json; assert.equal(r.version, '7.0.0'); assert.deepEqual(r.cameras.map((x) => [x.name, x.online, x.score > 1]), [['Front Door', true, true], ['Garden <b>', true, false], ['Shed', false, false]]);
    assert.equal(a.config().console.key, ''); assert.equal(await page(a), '/setup');
  });
  await t.test('a mistake leaves nothing half done', async () => {
    const all = { host: c.at, key: KEY, doorbell: 'bell1', out: [] };
    for (const wrong of [{}, { cancel: true }, { ...all, key: 'wrong-key' }, { ...all, host: 'a b' }, { ...all, doorbell: 'nobody' }, { ...all, doorbell: undefined }, { ...all, out: 'cam1' }, { ...all, out: ['nobody'] }, { ...all, out: [{}] }]) {
      const r = await a.post('/api/setup', wrong); assert.equal(r.status, 400, JSON.stringify(wrong)); const v = a.config(); assert.deepEqual([v.console.key, v.doorbell.id, v.cams.list.length, v.setup.done], ['', '', 0, false], JSON.stringify(wrong));
    }
  });
  await t.test('done, and only once', async () => {
    assert.equal((await a.post('/api/setup', { host: c.at, key: KEY, doorbell: 'bell1', out: ['cam1'] })).status, 200);
    const v = a.config(); assert.equal(v.doorbell.id, 'bell1'); assert.equal(v.homekit.name, 'Front Door'); assert.deepEqual(v.cams.list.map((x) => [x.id, x.off]), [['cam1', true], ['cam2', false]]);
    assert.equal(await page(a), 200); assert.equal((await a.ask('/setup')).headers.location, '/'); assert.equal((await a.post('/api/setup', { demo: true })).status, 409);
  });
  await t.test('starting again keeps everything, and can be left', async () => {
    const was = a.config(); assert.equal((await a.post('/api/reset', { what: 'setup' })).status, 200); assert.equal(await page(a), '/setup');
    const { setup } = (await a.ask('/api/start')).json; assert.deepEqual(setup, { needed: true, again: true, host: c.at, keySet: true, doorbell: 'bell1', out: ['cam1'] });
    assert.equal((await a.post('/api/setup', { cancel: true })).status, 200); assert.equal(await page(a), 200); assert.deepEqual(kept(a.config()), kept(was));
    await a.post('/api/reset', { what: 'setup' }); assert.equal((await a.post('/api/setup', { host: c.at, key: '', doorbell: 'bell1', out: [] })).status, 200);
    const now = a.config(); assert.deepEqual([now.homekit.mac, now.homekit.pin, now.console], [was.homekit.mac, was.homekit.pin, was.console]); assert.equal(now.cams.list[0].off, false); assert.equal(now.cams.list[0].home.mac, was.cams.list[0].home.mac);
  });
  await t.test('erasing leaves nothing behind', async () => {
    const was = a.config(); await wait(500); for (const d of [{}, { what: 'everything' }, { what: 'everything', confirm: 'erase' }]) assert.equal((await a.post('/api/reset', d)).status, 400);
    assert.equal(a.config().console.key, KEY); assert.equal((await a.post('/api/reset', { what: 'everything', confirm: 'ERASE' })).status, 200); await wait(1500);
    const left = a.everything(); for (const x of [KEY, was.homekit.pin, was.homekit.mac, was.cams.pin, 'Front Door', 'Garden']) assert.ok(!left.includes(x), x);
    assert.equal(await page(a), '/setup'); const s = (await a.ask('/api/state')).json; assert.deepEqual([s.console.hasKey, s.cameras.length, s.cams.length, s.homekit.status], [false, 0, 0, 'off']); assert.ok(!(await a.ask('/api/report')).text.includes('Garden'));
  });
});

test('whoever updates never sees the setup page', { timeout: 60000 }, async (t) => {
  const c = await fakeConsole(); t.after(() => c.close());
  const old = { console: { host: c.at, key: KEY }, doorbell: { id: 'bell1' }, camera: { id: 'bell1', name: 'Front Door', w: 1920, h: 2560 }, homekit: { name: 'My Door', iface: '', advertiser: 'ciao', mac: '0E:11:22:33:44:55', pin: '123-45-679', setupId: 'ABCD' }, cams: { pin: '223-45-679', list: [{ id: 'cam1', name: 'Garden', off: true, home: { mac: '0E:11:22:33:44:56', setupId: 'ABCE', port: 0, added: false } }] }, video: { mode: 'convert', sizes: 'wide' }, log: { detail: true } };
  const a = await app({}, { config: old }), now = a.config(); assert.equal(await page(a), 200);
  for (const [k, v] of Object.entries({ ...old, camera: undefined, cams: undefined })) if (v) assert.deepEqual(now[k], v, k); assert.equal(now.cams.pin, old.cams.pin); assert.equal(now.cams.list[0].off, true); await a.stop();
  const env = await app({ UNIFI_HOST: c.at, UNIFI_API_KEY: KEY }); assert.equal(await page(env), 200, 'set up through the container’s settings'); await env.stop();
  const none = await app({}, { config: { console: { host: '', key: '' } } }); assert.equal(await page(none), '/setup', 'installed before, but never connected'); await none.stop();
});

test('Demo Mode', { timeout: 60000 }, async (t) => {
  const c = await fakeConsole(), a = await app(); t.after(async () => { await a.stop(); c.close(); });
  assert.equal((await a.post('/api/setup', { demo: true })).status, 200); assert.equal(await page(a), 200); assert.equal((await a.ask('/api/start')).json.app.demo, true); assert.equal(a.config().console.key, '');
  await a.post('/api/settings', { app: { demo: false } }); assert.equal(await page(a), '/setup', 'nothing is connected yet');
  await a.post('/api/setup', { host: c.at, key: KEY, doorbell: 'bell1', out: [] }); await a.post('/api/settings', { app: { demo: true } }); const s = (await a.ask('/api/state')).json; assert.equal(s.cam?.name, CAMERAS[0].name, 'the real doorbell goes on'); assert.deepEqual((await a.ask('/api/events')).json.filter((e) => e.kind === 'ring'), []);
  await a.post('/api/settings', { app: { demo: false } }); assert.equal(await page(a), 200);
});
