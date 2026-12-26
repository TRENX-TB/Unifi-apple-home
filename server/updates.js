/* Is there a newer version? Reads two public files of this project on GitHub: package.json for the version, CHANGELOG.md for what's new. Nothing is sent but the request itself,
   nothing is downloaded to run, and the app never updates itself. What comes back isn't trusted: one fixed address, no redirects, a size limit, a strict version number, plain text. */
import fs from 'node:fs';

const { version: current, repository } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
export const REPO = /github\.com\/([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(repository.url)[1];
const BASE = process.env.UPDATE_URL || `https://raw.githubusercontent.com/${REPO}/main`;                    // the variable is for tests
const HOUR = 3600e3, AGAIN = 60e3;                                                                          // by itself once a day; by hand at most once a minute
const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
export const newer = (a, b) => { const x = VERSION.exec(a), y = VERSION.exec(b); for (let i = 1; x && y && i < 4; i++) if (x[i] !== y[i]) return Number(x[i]) > Number(y[i]); return false; };

export class Updates {
  last = { latest: null, notes: '', checkedAt: null, error: null }; running = null;
  constructor({ base = BASE, now = current } = {}) { this.base = base; this.now = now; }
  async read(file, max) {
    const res = await fetch(`${this.base}/${file}`, { redirect: 'error', signal: AbortSignal.timeout(10e3), headers: { 'User-Agent': 'doorbell-homekit' } });
    if (!res.ok) throw new Error(res.status === 404 ? 'This project isn’t on GitHub yet, or it has moved' : `GitHub answered ${res.status}`);
    const parts = []; let size = 0;
    for await (const chunk of res.body) { size += chunk.length; if (size > max) throw new Error('GitHub’s answer was too long'); parts.push(chunk); }
    return Buffer.concat(parts).toString('utf8');
  }
  /** The entries of CHANGELOG.md that are newer than this version, as plain text. */
  notes(text) {
    return text.split(/^## /m).slice(1).filter((s) => newer(s.split('\n')[0].trim(), this.now)).map((s) => s.trim()).join('\n\n')
      .replace(/\*\*|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\n {2,}/g, ' ').slice(0, 4000);
  }
  async look() {
    try {
      const { version } = JSON.parse(await this.read('package.json', 64e3)) || {};
      if (!VERSION.test(version)) throw new Error('GitHub sent no version number');
      this.last = { latest: version, notes: newer(version, this.now) ? this.notes(await this.read('CHANGELOG.md', 512e3).catch(() => '')) : '', checkedAt: Date.now(), error: null };
    } catch (e) {
      this.last = { ...this.last, checkedAt: Date.now(), error: e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'Couldn’t reach GitHub' : e instanceof SyntaxError ? 'GitHub sent something unexpected' : e.message };
    }
  }
  status() { return { current: this.now, ...this.last, newer: !!this.last.latest && newer(this.last.latest, this.now) }; }
  async check() { if (!this.running && Date.now() - (this.last.checkedAt || 0) > AGAIN) this.running = this.look().finally(() => { this.running = null; }); await this.running; return this.status(); }
  start(wanted, tell) {
    const tick = async () => { if (wanted() && Date.now() - (this.last.checkedAt || 0) > 23 * HOUR) { await this.check(); tell(); } };
    setTimeout(tick, 60e3).unref(); setInterval(tick, HOUR).unref();
  }
}
