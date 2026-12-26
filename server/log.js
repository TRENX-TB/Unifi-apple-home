/* The log: the last lines in memory for the web page, and everything on the container's own log. Secrets never get in. */
import { EventEmitter } from 'node:events';

const KEEP = 2000;
const secrets = new Set();

/** Text that must never be shown or stored: the API key, the setup code, stream links. */
export function addSecret(s) { if (s && String(s).length >= 6) secrets.add(String(s)); }
export function clean(text) {
  let t = String(text);
  for (const s of secrets) t = t.split(s).join('•••');
  return t.replace(/(rtsps?:\/\/[^\s/"']+\/)[^\s"'?]+(\?enableSrtp)?/g, '$1•••');
}

class Log extends EventEmitter {
  lines = []; detail = false; n = 0;
  add(level, src, msg) {
    if (level === 'debug' && !this.detail) return;
    const line = { n: ++this.n, at: Date.now(), level, src, msg: clean(msg) };
    this.lines.push(line);
    if (this.lines.length > KEEP) this.lines.splice(0, this.lines.length - KEEP);
    (level === 'error' ? console.error : console.log)(`${new Date(line.at).toISOString()} ${level.toUpperCase().padEnd(5)} [${src}] ${line.msg}`);
    this.emit('line', line);
  }
  clear() { this.lines = []; }
  for(src) {
    const f = (level) => (msg) => this.add(level, src, msg);
    return { debug: f('debug'), info: f('info'), warn: f('warn'), error: f('error') };
  }
}
export const log = new Log();
