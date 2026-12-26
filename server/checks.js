/* The checks: the whole way from the doorbell button to the Apple TV, one step at a time, with what to do when a step fails. */
import * as ff from './ffmpeg.js';
import { PORT } from './homekit.js';
import { findHomeKit, interfaces, onDockerBridge } from './net.js';

const ok = (detail, more = {}) => ({ status: 'ok', detail, ...more }), warn = (detail, fix, more = {}) => ({ status: 'warn', detail, fix, ...more });
const fail = (detail, fix, more = {}) => ({ status: 'fail', detail, fix, ...more }), skip = (detail) => ({ status: 'skip', detail }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const KEY_FIX = 'Open your console in a browser as an administrator, go to UniFi Protect → Integrations (https://your-console/protect/integrations) and create an API key there. On some versions it’s under Settings → Control Plane → Integrations. Then paste it in Settings here.';

export const CHECKS = [
  { id: 'console', title: 'Console', icon: 'server', what: 'Reaches your UniFi console and asks which version of Protect it runs.', async run(b) {
    if (!b.unifi.ready) return fail('No address or key yet', `Enter the console’s address and an API key in Settings. ${KEY_FIX}`);
    try { const m = await b.unifi.meta(); return ok(`Protect ${m.applicationVersion || '?'}, ${b.unifi.api.ms} ms`); } catch (e) {
      if (e.kind === 'missing') return warn('Reached, but Protect is an old version', 'Update UniFi Protect on the console. Rings and streams through the official API need a recent version (7 or later).');
      return fail(e.message, e.kind === 'auth' || e.kind === 'forbidden' ? KEY_FIX : 'Check the address in Settings, and that this server can open https://that-address. If the console is on another network, its firewall has to let this server through on port 443.');
    } } },
  { id: 'doorbell', title: 'Doorbell', icon: 'doorbell', what: 'Looks the chosen doorbell up in Protect and sees whether it’s online.', async run(b) {
    if (b.unifi.api.status !== 'ok') return skip('Needs the console first');
    const id = b.cfg.v.doorbell.id; if (!id) return fail('None chosen', 'Pick your doorbell in Settings → Doorbell.');
    try { const c = await b.unifi.camera(id); b.bell.know(c); if (!c.online) return fail(`${c.name} is ${c.state.toLowerCase() || 'offline'}`, 'The doorbell has lost its connection to the console. Check its cable or Wi-Fi, and that it shows as online in UniFi Protect.'); return ok([c.name, c.model].filter(Boolean).join(' · ')); } catch (e) {
      return fail(e.kind === 'missing' ? 'Not on this console any more' : e.message, 'Pick your doorbell again in Settings → Doorbell.');
    } } },
  { id: 'events', title: 'Rings', icon: 'bell', what: 'The open connection on which the console reports a press of the button, the moment it happens.', async run(b) {
    if (!b.unifi.ready) return skip('Needs the console first');
    for (let i = 0; i < 30 && b.unifi.events.status === 'connecting'; i++) await sleep(200);
    const e = b.unifi.events; if (e.status !== 'ok') return fail(e.error ? `Down: ${e.error}` : 'Not connected', 'It’s tried again by itself every few seconds. If it stays down, restart UniFi Protect and look at the log under Debug.');
    const ring = b.history.find((x) => x.kind === 'ring' && !x.test);
    return ok(ring ? `Last ring ${ago(ring.at)}` : 'Listening, no rings so far', { hint: `Connected ${ago(e.since)}. ${b.rawCount ? `${b.rawCount} messages since this app started.` : 'Nothing has come in since this app started. Press the doorbell and look under Debug → Log and UniFi Messages: a “ring” should appear within a second.'}` });
  } },
  { id: 'picture', title: 'Still Picture', icon: 'camera', what: 'Takes a picture, as Apple Home does for the notification and the tile.', async run(b) {
    if (!b.cam) return skip('Needs the doorbell first');
    try { const p = await b.picture(0), z = ff.jpegSize(p.body); if (b.picErr) return fail(b.picErr, 'Open the doorbell in UniFi Protect and see whether it shows a picture there.'); return (p.ms > 4000 ? (d) => warn(d, 'Apple Home gives up on slow pictures. A slow one usually means weak Wi-Fi at the doorbell, or a busy console.') : ok)(`${z ? `${z.w}×${z.h}, ` : ''}${(p.ms / 1000).toFixed(1)} s`); } catch (e) { return fail(e.message, 'Open the doorbell in UniFi Protect and see whether it shows a picture there.'); } } },
  { id: 'stream', title: 'Video Stream', icon: 'video', what: 'Watches the doorbell’s stream for three seconds: its size, its pace, and how evenly it comes in.', async run(b) {
    if (!b.cam) return skip('Needs the doorbell first');
    try { await b.hub.ready(14000); } catch (e) { return fail(e.message, 'This server has to reach the console on port 7447 (or 7441). If they’re on different networks, allow those ports in the UniFi firewall.'); }
    await sleep(3000); const s = b.hub.info, v = b.hub.view(), h = s.codec === 'hevc', detail = `${s.w}×${s.h}, ${v.fps ?? s.fps} fps, ${h ? 'H.265' : 'H.264'}`;
    const hint = `${s.via}, ${(v.kbps / 1000).toFixed(1)} Mbps${v.gap ? `, a full picture every ${v.gap} s` : ''}. Pictures come in up to ${v.jitter} ms unevenly; the app evens that out before they go to Apple. ${h ? 'Apple Home needs H.264, so every live view is converted. Turning Enhanced Encoding off for the doorbell in UniFi Protect makes that unnecessary.' : 'Apple TV gets this picture untouched.'}${s.audio ? '' : ' There’s no sound in it: the microphone is off in UniFi Protect.'}`;
    if (v.fps && v.fps < s.fps * 0.8) return warn(detail, `The doorbell should send ${s.fps} pictures a second. Fewer arrive, so the picture will stutter. Look at its connection in UniFi Protect, and at how busy the console is.`, { hint });
    return v.jitter > 350 ? warn(detail, 'Pictures arrive very unevenly, more than the app can even out. That’s usually weak Wi-Fi at the doorbell, or a busy console.', { hint }) : ok(detail, { hint });
  } },
  { id: 'convert', title: 'Video Tools', icon: 'gauge', what: 'Tries out what makes a picture smaller for slow connections or an Apple Watch, and the sound format Apple Home uses.', async run(b) {
    const c = await ff.probeCaps(), t = await ff.soundTest();
    if (!t.ok) return fail(`Apple’s sound format doesn’t work: ${t.why}`, 'The ffmpeg in this container is incomplete. Build the image again.');
    if (c.hw.ok) return ok(`Quick Sync, ${c.hw.speed}× real time`, { hint: `Uses ${c.hw.device}. At home nothing is converted; this is for views from away.` });
    const p = await ff.cpuSpeed(); if (!p.ok) return fail(p.why, 'The ffmpeg in this container doesn’t work. Build the image again.');
    const hint = `Quick Sync isn’t used: ${c.hw.why}. At home nothing is converted, so this only matters for views from away${b.all.some((c) => c.rec?.codec === 'hevc') ? ', and for cameras that send H.265' : ''}.`, detail = `Processor, ${p.speed}× real time`;
    return p.speed < 1.5 ? fail(detail, 'The processor is too slow or too busy to convert live video. Turn on Quick Sync for this container: see “Quick Sync” in README.md.', { hint })
      : warn(detail, 'This works, only with more load on the processor. For Quick Sync on Unraid, run “ls /dev/dri” in the terminal. If renderD128 is there, add the device /dev/dri to this container. If it isn’t, see “Quick Sync” in README.md.', { hint });
  } },
  { id: 'network', title: 'Network', icon: 'wifi', what: 'Looks at how this container is connected. HomeKit only works when it’s on your home network itself.', async run(b) {
    const i = b.home.iface, all = interfaces(); if (!all.length) return fail('No network', 'The container has no network. Set its network type to Host.');
    if (onDockerBridge()) return fail(`Behind Docker’s own network (${all[0].ip})`, 'Apple Home can’t see through it. Edit the container in Unraid and set Network Type to Host (or br0 with an address of its own).');
    if (!i) return skip(`${all.map((x) => x.ip).join(', ')}. Chosen once there’s a doorbell`);
    if (i.missing) return fail(`${i.name} isn’t there any more`, 'Choose another network under Debug → If Apple Home Can’t Find It, or Automatic.');
    return ok(`${i.ip} on ${i.name}`, { hint: `${i.auto ? 'Chosen by itself, because it’s the way to your console.' : 'Chosen under Debug.'} Your Apple TV and iPhone have to be on this network, or on one that passes mDNS on to it.${all.length > 1 ? ` This server also has ${all.filter((x) => x.name !== i.name).map((x) => `${x.name} (${x.ip})`).join(', ')}.` : ''}` });
  } },
  { id: 'announce', title: 'Announcement', icon: 'cast', what: 'Asks the network who offers HomeKit, as an iPhone does, and sees whether your doorbell and cameras answer.', async run(b) {
    if (b.home.status === 'error') return fail(b.home.error, `HomeKit needs port ${PORT}. Set another one with HAP_PORT if something else uses it.`);
    if (b.home.status !== 'ready') return skip('Starts once there’s a doorbell');
    const r = await findHomeKit(b.home.iface?.ip), named = (n) => r.found.filter((f) => f.name === n || f.name.startsWith(`${n} (`)), mine = named(b.cfg.v.homekit.name)[0], cams = [...b.others.values()].filter((c) => c.home.status === 'ready');
    const names = cams.map((c) => c.who.name), mute = names.filter((n) => !named(n).length), rest = r.found.filter((f) => f !== mine && !names.some((n) => named(n).includes(f)));
    const hint = rest.length ? `Also found: ${rest.map((f) => f.name).slice(0, 8).join(', ')}.` : '';
    if (mine && mute.length) return warn(`No answer from ${mute.join(', ')}`, 'Run this check once more. If it stays silent, use Debug → Restart HomeKit.', { hint: `“${mine.name}” answers. ${hint}` });
    if (mine) return cams.length ? ok(`All ${cams.length + 1} answer`, { hint: [`${[mine.name, ...names].join(', ')}.`, hint].filter(Boolean).join(' ') }) : ok(`“${mine.name}” answers`, { hint });
    return fail(r.error || 'No answer on the network', 'Try the other Announcer under Debug → If Apple Home Can’t Find It, then run the checks again. If the container runs on br0, some switches need IGMP Snooping off or mDNS allowed for that network.', { hint });
  } },
  { id: 'paired', title: 'Apple Home', icon: 'home', what: 'Is the doorbell in a home, and is anybody connected to hear it ring?', async run(b) {
    if (b.home.status !== 'ready') return skip('Needs HomeKit first');
    const h = b.home.view(); if (!h.paired) return warn('Not added yet', 'On your iPhone open Home, tap +, Add Accessory, and scan the code under Settings → Add to Apple Home here.');
    if (!h.connected) return warn('Added, but nobody is connected', 'Your Apple TV and iPhone can’t reach this server right now. Are they on the same network? Open the Home app and try once more.');
    if (!h.listening) return warn(`${h.connected} connected, none listening for rings`, 'In the Home app open the doorbell’s settings → Notifications and allow them.');
    return ok(`${h.listening} Apple ${h.listening === 1 ? 'device' : 'devices'} listening for rings`);
  } },
  { id: 'cameras', title: 'Other Cameras', icon: 'camera', what: 'Opens the stream of each of your other cameras for a moment, takes a still picture, and sees whether it’s in Apple Home.', async run(b) {
    if (b.unifi.api.status !== 'ok') return skip('Needs the console first');
    const all = [...b.others.values()].filter((c) => !c.own.off); if (!all.length) return skip('None to check');
    const see = async (c) => {
      const say = (ok, text) => ({ c, ok, text: `${c.own.name}: ${text}` });
      if (c.gone) return say(false, 'isn’t on the console any more. Turn it off under Cameras if it won’t come back.');
      try { await c.hub.ready(14000); } catch (e) { return say(false, `no stream, ${e.message}.`); }
      const s = c.hub.info, what = `${s.w}×${s.h}, ${s.codec === 'hevc' ? 'H.265' : 'H.264'}${s.audio ? '' : ', no sound'}`;
      try { await c.picture(0); } catch (e) { return say(false, `${what}, but no still picture: ${e.message}`); }
      if (c.home.status === 'error') return say(false, `${what}, but ${c.home.error}`);
      return say(true, `${what}, ${c.home.paired ? 'in Home' : 'not in Home yet'}`);
    };
    const r = []; for (let i = 0; i < all.length; i += 3) r.push(...await Promise.all(all.slice(i, i + 3).map(see)));
    const bad = r.filter((x) => !x.ok), out = r.filter((x) => x.ok && !x.c.home.paired).length, hint = r.map((x) => x.text).join('\n');
    if (bad.length) return fail(`${bad.map((x) => x.c.own.name).join(', ')} ${bad.length === 1 ? 'has' : 'have'} a problem`, 'See Details below. A camera that’s offline has lost its connection to the console: check its cable or Wi-Fi. For one without a stream, see whether UniFi Protect itself shows its picture.', { hint });
    if (out) return warn(`${r.length === 1 ? 'It works' : `All ${r.length} work`}, ${out} not in Apple Home yet`, 'Add them under Cameras, or turn off the ones you don’t want there.', { hint });
    return ok(r.length === 1 ? 'It works' : `All ${r.length} work`, { hint });
  } },
];
export const toCome = ({ id, title, icon, what }) => ({ id, title, icon, what, status: 'wait', detail: '' });
export async function runChecks(b, push, only) {
  const items = only ? b.checks.items.map((x) => (x.id === only ? { ...x, status: 'wait' } : x)) : CHECKS.map(toCome);
  push(items);
  for (const [i, c] of CHECKS.entries()) {
    if (only && c.id !== only) continue;
    items[i] = { ...toCome(c), status: 'run' }; push([...items]);
    const t0 = Date.now(); let r; try { r = await c.run(b); } catch (e) { r = fail(e.message, 'This wasn’t expected. Look at the log under Debug.'); }
    items[i] = { ...toCome(c), ...r, took: Date.now() - t0 }; push([...items]);
  }
}
