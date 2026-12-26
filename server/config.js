/* Settings, in one file: /config/config.json. Written to a temporary file first, so a power cut can't leave half a file. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA = process.env.DATA_DIR || '/config';
const FILE = path.join(DATA, 'config.json');

const oneOf = (...v) => (x) => (v.includes(x) ? x : undefined);
const bool = (x) => (typeof x === 'boolean' ? x : undefined);
const text = (max) => (x) => (typeof x === 'string' && x.trim() && x.length <= max ? x.trim() : undefined);

/* What the web page may change, and what counts as a valid value. */
const RULES = {
  homekit: { name: text(40), iface: (x) => (typeof x === 'string' && /^[\w.@:-]{0,32}$/.test(x) ? x : undefined), advertiser: oneOf('ciao', 'bonjour-hap') },
  video: { mode: oneOf('auto', 'convert'), sizes: oneOf('auto', 'wide') },
  log: { detail: bool },
  app: { demo: bool, updateCheck: bool },
};
const DEFAULTS = () => ({
  console: { host: '', key: '' },
  doorbell: { id: '' },
  camera: null,                                  // what the doorbell is and the shape of its picture, remembered so it can be in Home before UniFi answers
  homekit: { name: 'Doorbell', iface: '', advertiser: 'ciao', ...identity() },
  cams: { pin: identity().pin, list: [] },       // your other cameras: the setup code they share, and for each one what it is, what it sends, whether it's left out and who it is in Apple Home
  video: { mode: 'auto', sizes: 'auto' },
  log: { detail: false },
  app: { demo: false, updateCheck: true },
  setup: { again: false },                       // done: true or false. Missing: an install from before there was a setup page, or a new one
});

/** A fresh HomeKit identity: address, setup code and setup id. */
export function identity() {
  const mac = [...crypto.randomBytes(6)]; mac[0] = (mac[0] | 2) & 0xfe;
  const bad = new Set(['12345678', '87654321', ...Array.from({ length: 10 }, (_, i) => String(i).repeat(8))]);   // codes Apple refuses
  let d; do { d = Array.from({ length: 8 }, () => crypto.randomInt(10)).join(''); } while (bad.has(d));
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return {
    mac: mac.map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase(),
    pin: `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`,
    setupId: Array.from({ length: 4 }, () => abc[crypto.randomInt(36)]).join(''),
  };
}

function merge(base, over) {
  for (const [k, v] of Object.entries(over || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;                 // not settings, but ways to change every object in the program
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') merge(base[k], v); else base[k] = v;
  }
  return base;
}

export { merge };
export class Config {
  constructor() {
    fs.mkdirSync(DATA, { recursive: true });
    let saved = null;
    if (fs.existsSync(FILE)) {
      const text = fs.readFileSync(FILE, 'utf8');                  // not allowed to read it: stop here. Starting over would lose the place in Apple Home
      try { saved = JSON.parse(text); } catch {
        const keep = `${FILE}.broken-${Date.now()}`; fs.renameSync(FILE, keep);
        this.problem = `config.json could not be read, so it was set aside as ${path.basename(keep)} and new settings were started.`;
      }
    }
    this.v = merge(DEFAULTS(), saved);
    if (!this.v.console.host && process.env.UNIFI_HOST) this.v.console.host = process.env.UNIFI_HOST.trim();
    if (!this.v.console.key && process.env.UNIFI_API_KEY) this.v.console.key = process.env.UNIFI_API_KEY.trim();
    this.v.setup.done ??= !!(this.v.console.host && this.v.console.key);
    this.save();
  }
  save() {
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.v, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  }
  /** As if newly installed. The files are overwritten before they go, so that the key and the pairings can't be read out of them afterwards. */
  erase() {
    for (const f of fs.readdirSync(DATA, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue; const p = path.join(f.parentPath, f.name), fd = fs.openSync(p, 'r+');
      try { fs.writeSync(fd, Buffer.alloc(fs.fstatSync(fd).size)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.rmSync(p);
    }
    this.v = DEFAULTS(); this.v.setup.done = false; this.save();
  }
  /** Apply what the web page sent. Returns the names that changed; throws on anything it doesn't know. */
  patch(p) {
    const next = [];
    for (const [group, vals] of Object.entries(p || {})) {
      if (!Object.hasOwn(RULES, group) || !vals || typeof vals !== 'object') throw new Error(`Unknown setting: ${group}`);
      for (const [k, raw] of Object.entries(vals)) {
        const rule = Object.hasOwn(RULES[group], k) && RULES[group][k];
        const v = rule ? rule(raw) : undefined;
        if (v === undefined) throw new Error(`Not a valid value for ${group}.${k}`);
        if (this.v[group][k] !== v) next.push([group, k, v]);
      }
    }
    next.forEach(([g, k, v]) => { this.v[g][k] = v; });
    if (next.length) this.save();
    return next.map(([g, k]) => `${g}.${k}`);
  }
  /** For the web page: everything but the key and HomeKit's own identity. */
  view() { const { homekit: h, video: v, log, app } = this.v; return { homekit: { name: h.name, iface: h.iface, advertiser: h.advertiser }, video: { mode: v.mode === 'convert' ? 'convert' : 'auto', sizes: v.sizes }, log: { detail: log.detail }, app: { demo: app.demo, updateCheck: app.updateCheck } }; }
}
