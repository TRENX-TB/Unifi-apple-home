import { Bridge } from './bridge.js';
import { log } from './log.js';
import { serve, WEB_PORT } from './web.js';

process.umask(0o077);                                  // whatever is written is for this user only: settings, pairings and their keys
const L = log.for('app'); let bridge;
process.on('unhandledRejection', (e) => L.error(`Unexpected: ${e?.stack || e}`));
process.on('uncaughtException', (e) => { L.error(`Unexpected: ${e?.stack || e}`); if (bridge?.broke(e)) return; setTimeout(() => process.exit(1), 200); });

bridge = new Bridge();
try { await serve(bridge); } catch (e) { L.error(e.code === 'EADDRINUSE' ? `Port ${WEB_PORT} is taken by another program. Set WEB_PORT to a free one.` : e.message); process.exit(1); }
await bridge.start();

let ending = false;
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { if (ending) return; ending = true; L.info('Stopping'); setTimeout(() => process.exit(0), 6000).unref(); await bridge.stop().catch(() => {}); process.exit(0); });
