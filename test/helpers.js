/* The real app on free ports, and a stand-in UniFi console that writes down which keys it was given. */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

export const KEY = 'not-a-real-key', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-web-'));
const APP = fileURLToPath(new URL('../server/index.js', import.meta.url));
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-subj', '/CN=console', '-days', '2', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`], { stdio: 'ignore' });
export const PRINT = execFileSync('openssl', ['x509', '-in', `${dir}/c.pem`, '-noout', '-fingerprint', '-sha256']).toString().split('=')[1].trim();

export const CAMERAS = [{ id: 'bell1', name: 'Front Door', modelName: 'UVC Doorbell Lite', state: 'CONNECTED' }, { id: 'cam1', name: 'Garden <b>', modelName: 'UVC G5 Bullet', state: 'CONNECTED' }, { id: 'cam2', name: 'Shed', modelName: 'UVC G4 Instant', state: 'DISCONNECTED' }];
export async function fakeConsole(cameras = CAMERAS) {
  const keys = [], s = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (q, r) => {
    keys.push(q.headers['x-api-key']); r.setHeader('Content-Type', 'application/json'); if (q.headers['x-api-key'] !== KEY) { r.statusCode = 401; r.end('{}'); return; }
    if (q.url.endsWith('/meta/info')) r.end('{"applicationVersion":"7.0.0"}'); else if (q.url.endsWith('/cameras')) r.end(JSON.stringify(cameras)); else { r.statusCode = 404; r.end('{"error":"not here"}'); }
  });
  s.on('upgrade', (q, sock) => { keys.push(q.headers['x-api-key']); sock.destroy(); });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); return { at: `127.0.0.1:${s.address().port}`, keys, close: () => { s.closeAllConnections(); s.close(); } };
}

/** config: what's in the data folder already, as an earlier version left it. */
export async function app(env = {}, { config, data = fs.mkdtempSync(path.join(dir, 'data-')) } = {}) {
  if (config) fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify(config));
  const port = await freePort(), hap = await freePort();
  const p = spawn(process.execPath, [APP], { env: { PATH: process.env.PATH, DATA_DIR: data, WEB_HOST: '127.0.0.1', WEB_PORT: port, HAP_PORT: hap, UPDATE_URL: 'http://127.0.0.1:1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const ask = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port, path: url, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, text: t, get json() { return JSON.parse(t); } })); }); q.on('error', no); q.end(typeof body === 'string' ? body : body && JSON.stringify(body)); });
  for (let i = 0; ; i++) { try { if ((await ask('/healthz')).status === 200) break; } catch (e) { if (i > 300 || p.exitCode !== null) throw new Error(`It didn't start: ${e.message}\n${out}`); } await wait(100); }
  return {
    port, ask, data, log: () => out, post: (url, body = {}) => ask(url, { method: 'POST', body }), config: () => JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')),
    socket: (opt) => new Promise((ok) => { const w = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, opt); w.on('open', () => { w.close(); ok(true); }); w.on('error', () => ok(false)); }),
    everything: () => fs.readdirSync(data, { recursive: true }).map((f) => path.join(data, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'latin1')).join('\n'),
    stop: () => new Promise((r) => { p.once('exit', r); p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 4000).unref(); }),
  };
}
export const tidy = () => fs.rmSync(dir, { recursive: true, force: true });
