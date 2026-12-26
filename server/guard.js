/* Who may use the web page, and how often. It's meant for the home network, so without a password everybody there may; other websites never may. */
import crypto from 'node:crypto';
import net from 'node:net';

const PASSWORD = process.env.WEB_PASSWORD || '';
const PROXIES = Math.max(0, Number(process.env.TRUST_PROXY) || 0);
const EXTRA = String(process.env.ALLOWED_HOSTS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const HOME = /\.(local|lan|home|internal|localdomain|home\.arpa)$/;                                       // names nobody can register on the internet

/** Is this one of our own addresses? A website could have its own name point here (DNS rebinding) and then read everything as if it were this page.
    That takes a public name, so those count only when they're listed in ALLOWED_HOSTS. */
export function knownHost(header, extra = EXTRA) {
  if (extra.includes('*')) return true;
  let h; try { h = new URL(`http://${header}`); } catch { return false; } if (!/^[\w.:[\]-]+$/.test(header || '')) return false;
  const name = h.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return net.isIP(name) > 0 || !name.includes('.') || HOME.test(name) || extra.includes(name) || extra.includes(h.host);
}
/** A request from a page has to come from this very page. Programs like curl don't say where they come from, and no website can make a browser leave it out. */
export function sameSite(headers) {
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  const o = headers.origin; if (!o) return true; try { return new URL(o).host === headers.host; } catch { return false; }
}

/** Who is asking? Behind reverse proxies they say so, each adding the address it saw; the first one of those that can be believed is TRUST_PROXY places from the end. */
export function whoIs(req, proxies = PROXIES) { const seen = proxies ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean) : []; return seen.at(-proxies) || req.socket.remoteAddress; }

/** At most `most` times in `ms`, counted for each address. */
export class Limit {
  seen = new Map();
  constructor(most, ms) { this.most = most; this.ms = ms; }
  over(who, count = true) {
    const t = Date.now(); if (this.seen.size > 2000) for (const [k, x] of this.seen) if (t > x.until) this.seen.delete(k);
    let x = this.seen.get(who); if (!x || t > x.until) this.seen.set(who, x = { n: 0, until: t + this.ms }); if (count) x.n++; return x.n > this.most;
  }
  wait(who) { return Math.max(1, Math.ceil(((this.seen.get(who)?.until || 0) - Date.now()) / 1000)); }
}

/* Equal? Takes as long for a nearly right one as for a wrong one, so the time says nothing about how close a guess was. */
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b), n = Math.max(x.length, y.length); return crypto.timingSafeEqual(Buffer.concat([x], n), Buffer.concat([y], n)) && x.length === y.length; };
/** The optional password, asked for by the browser itself. A cookie then stands for it, because not every browser sends the password along with a WebSocket. */
export class Door {
  token = crypto.randomBytes(32).toString('base64url'); wrong = new Limit(10, 15 * 60000);
  constructor(password = PASSWORD) { this.password = password; }
  /** 'in', 'no' or 'wait' (too many wrong ones). fresh: the password was given, so the cookie is due. */
  check(headers, who) {
    if (!this.password) return { is: 'in' };
    const c = /(?:^|;\s*)dh_session=([\w-]+)/.exec(headers.cookie || ''); if (c && same(c[1], this.token)) return { is: 'in' };
    const b = /^Basic ([\w+/=]+)$/i.exec(headers.authorization || ''); if (this.wrong.over(who, false)) return { is: 'wait' }; if (!b) return { is: 'no' };
    const text = Buffer.from(b[1], 'base64').toString(); if (same(text.slice(text.indexOf(':') + 1), this.password)) return { is: 'in', fresh: true };
    return { is: this.wrong.over(who) ? 'wait' : 'no', wrong: true };
  }
  cookie(headers) { return `dh_session=${this.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${/^https/i.test(headers['x-forwarded-proto'] || '') ? '; Secure' : ''}`; }
}

/** What the page may load and run: only itself. Its scripts and the kit's onclick="…" are allowed by their fingerprints, so nothing that's slipped in could run. */
export function pagePolicy(html) {
  const sum = (s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;
  const scripts = html.split('<script>').slice(1).map((s) => s.slice(0, s.indexOf('</script>'))), accents = new Set([...html.matchAll(/\[data-accent="?(\w+)/g)].map((m) => m[1]));
  const taps = [...html.matchAll(/\bon(?:click|input)="([^"]+)"/g)].flatMap(([, s]) => (s.includes('${k}') ? [...accents].map((k) => s.replace('${k}', k)) : [s]));
  const own = [...new Set([...scripts, ...taps])].map(sum).join(' ');
  return (host) => `default-src 'none'; script-src 'unsafe-hashes' ${own}; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; connect-src 'self' ws://${host} wss://${host}; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;
}
export const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };
