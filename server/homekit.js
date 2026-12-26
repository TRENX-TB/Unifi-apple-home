/* A camera as Apple Home sees it: a native accessory with a setup code. The doorbell is a video doorbell, every other one an ordinary camera.
   Each stands on its own instead of behind a shared bridge: an iPhone reaches what's behind a bridge only through the home hub, one request after another, and that costs time and smoothness. */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Accessory, CameraController, Categories, Characteristic, DoorbellController, HAPStorage, Service, uuid } from '@homebridge/hap-nodejs';
import qrcode from 'qrcode-generator';
import { DATA, identity } from './config.js';
import { addSecret, log } from './log.js';
import { pickInterface } from './net.js';
import { streamingOptions } from './stream.js';

const L = log.for('homekit');
const STORE = path.join(DATA, 'homekit');
/** The doorbell's port. The other cameras have the ones after it. */
export const PORT = Number(process.env.HAP_PORT) || 47180;

/** Is the port free? HAP-NodeJS ends the whole program when it isn't, and then there'd be no page to say so. */
const portFree = (port) => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(port, '0.0.0.0', () => s.close(resolve)); });
let stored = false;

export class HomeKit {
  status = 'off'; error = ''; iface = null; acc = null; ctl = null; port = 0; busy = Promise.resolve();
  constructor(cam) { this.c = cam; this.app = cam.app; if (!stored) { fs.mkdirSync(STORE, { recursive: true }); fs.chmodSync(STORE, 0o700); HAPStorage.setCustomStoragePath(STORE); stored = true; } }
  get cfg() { return this.app.cfg; }

  /** Everything that changes what is published goes through here, one at a time. */
  queue(fn) { return (this.busy = this.busy.then(fn, fn)); }
  publish() { return this.queue(() => this._publish()); }
  async _publish() {
    const cam = this.c, { bell, rec } = cam, name = bell ? 'the doorbell' : rec?.name; await this._down(); if (!rec || !cam.id || rec.off || cam.closed) return;
    this.setStatus('starting'); this.triedAt = Date.now();
    try {
      const port = await this.findPort(), h = cam.who;
      this.iface = await pickInterface(h.iface, this.app.unifi.host);
      if (this.iface?.missing) L.warn(`The network ${h.iface} isn’t there any more; using all of them`);
      const acc = new Accessory(h.name, uuid.generate(`doorbell-homekit:${h.mac}`));
      acc.getService(Service.AccessoryInformation)
        .setCharacteristic(Characteristic.Manufacturer, 'Ubiquiti').setCharacteristic(Characteristic.Model, rec.model || (bell ? 'UniFi Doorbell' : 'UniFi Camera'))
        .setCharacteristic(Characteristic.SerialNumber, rec.mac || rec.id.slice(-12)).setCharacteristic(Characteristic.FirmwareRevision, this.app.version);
      const options = streamingOptions(cam.shape()), ctl = new (bell ? DoorbellController : CameraController)({ cameraStreamCount: 4, delegate: cam.streams, streamingOptions: options });
      acc.configureController(ctl); this.sizes = options.video.resolutions;
      // Apple devices remember the sizes and only read them again when the accessory has changed. Its description counts as such a change; the sizes alone don't
      for (const s of acc.services) if (s.UUID === Service.CameraRTPStreamManagement.UUID) s.getCharacteristic(Characteristic.SupportedVideoStreamConfiguration).setProps({ description: `Sizes ${this.sizes.map((x) => x.join('x')).join(' ')}` });
      acc.on('paired', () => { this.keep(true); L.info(`Added to Apple Home: ${name}`); this.app.system('Added to Apple Home', bell ? 'The setup code was used' : rec.name); this.app.changed(); });
      acc.on('unpaired', () => { this.keep(false); L.warn(`Removed from Apple Home: ${name}`); this.app.system('Removed from Apple Home', bell ? 'It can be added again with the setup code' : rec.name); this.app.changed(); });
      acc.on('identify', (p, cb) => { L.info(`Apple Home asked ${name} to identify itself`); cb(); });
      acc.on('characteristic-warning', (w) => L.debug(`HomeKit: ${w.message}`));
      this.acc = acc; this.ctl = ctl;
      await acc.publish({ username: h.mac, pincode: h.pin, setupID: h.setupId, category: bell ? Categories.VIDEO_DOORBELL : Categories.IP_CAMERA, port, addIdentifyingMaterial: false, advertiser: h.advertiser,
        // IPv4 only: with IPv6 an iPhone may ask for its video on an address that only means something together with a network's name
        bind: this.iface && !this.iface.missing ? [this.iface.name, '0.0.0.0'] : '0.0.0.0' });
      this.uri = acc.setupURI(); this.keep(this.paired);
      this.setStatus('ready');
      L.info(`“${h.name}” is offered to Apple Home on ${this.iface?.name || 'every network'} (${this.iface?.ip || 'any address'}), port ${port}${this.paired ? '' : '. It isn’t in a home yet'}`);
    } catch (e) {
      const why = e.code === 'EADDRINUSE' ? `port ${this.port || PORT} is taken by another program. Set HAP_PORT to a free one` : e.message;
      this.setStatus('error', why); L.error(`HomeKit could not start for ${name}: ${why}`);
      await this._down(true);
    }
  }
  /** The doorbell's port is fixed. Another camera moves on to the next one if its own is taken; Apple Home is told where it is. */
  async findPort() {
    if (this.c.bell) { this.port = PORT; await portFree(PORT); return PORT; }
    const mine = this.c.own.home, taken = new Set([PORT, Number(process.env.WEB_PORT) || 8480, ...this.cfg.v.cams.list.filter((r) => r !== this.c.own).map((r) => r.home.port)]);
    for (let p = mine.port || PORT + 1, tries = 0; ; p = p < 65535 ? p + 1 : 1025) {
      if (taken.has(p)) continue; this.port = p;
      try { await portFree(p); } catch (e) { if (e.code !== 'EADDRINUSE' || ++tries > 50) throw e; continue; }
      if (mine.port !== p) { mine.port = p; this.cfg.save(); } return p;
    }
  }
  /** Is it in a home? Remembered for the other cameras, so that one that goes missing for a while keeps its place. */
  keep(added) { const h = this.c.own?.home; if (h && !!h.added !== added) { h.added = added; this.cfg.save(); } }
  /** Anything HAP-NodeJS could only throw into the open, with the accessory's address in it. Returns whether it was this one's. */
  broke(e) { const m = e?.message || ''; if (!/HAP server/.test(m) || !this.c.who?.mac || !m.includes(this.c.who.mac)) return false; this.queue(async () => { await this._down(true); this.setStatus('error', m.replace(/^\[[^\]]*\] /, '')); }); return true; }
  async _down(keep) {
    const acc = this.acc; this.acc = this.ctl = null; if (!keep) this.setStatus('off');
    if (acc) { this.c.streams.endAll('HomeKit was restarted'); try { await acc.unpublish(); } catch (e) { L.debug(`unpublish: ${e.message}`); } }
  }
  unpublish() { return this.queue(() => this._down()); }
  /** Forget every pairing and start over as if it came out of the box: the doorbell with a new code, another camera with the one they share. */
  reset() {
    return this.queue(async () => {
      await this._down(); const id = this.c.who.mac.replace(/:/g, ''), now = identity();
      for (const f of fs.readdirSync(STORE)) if (f.includes(id)) fs.rmSync(path.join(STORE, f), { recursive: true, force: true });
      if (this.c.bell) { Object.assign(this.cfg.v.homekit, now); addSecret(now.pin); } else Object.assign(this.c.own.home, { mac: now.mac, setupId: now.setupId, added: false });
      this.cfg.save(); L.warn(this.c.bell ? 'HomeKit was reset: new setup code, all pairings forgotten' : `${this.c.own.name} was reset: all its pairings are forgotten`);
      await this._publish();
    });
  }
  setStatus(s, error = '') { this.status = s; this.error = error; this.app.changed(); }

  get paired() { const i = this.acc?._accessoryInfo; return i ? i.paired() : !!this.c.own?.home.added; }
  connections() { return [...(this.acc?._server?.httpServer?.connections || [])]; }
  /** How many phones, HomePods and Apple TVs are signed up for rings right now. */
  listening() {
    const c = this.acc?.getService(Service.Doorbell)?.getCharacteristic(Characteristic.ProgrammableSwitchEvent); if (!c) return 0;
    return new Set(this.connections().filter((x) => { try { return x.hasEventNotifications(this.acc.aid, c.iid); } catch { return false; } }).map((x) => x.remoteAddress)).size;
  }
  ring() { if (!this.ctl) return null; this.ctl.ringDoorbell(); return this.listening(); }
  stopView(id) { try { this.ctl?.forceStopStreamingSession(id); } catch { /* already gone */ } }

  view() {
    const out = { status: this.status, error: this.error, paired: this.paired, connected: new Set(this.connections().map((c) => c.remoteAddress)).size, port: this.port || PORT }; if (!this.c.bell) return out;
    return { ...out, name: this.c.who.name, listening: this.listening(), iface: this.iface?.name || '', ip: this.iface?.ip || '', auto: !!this.iface?.auto, sizes: (this.sizes || []).filter((s) => s[2] === 30).map((s) => s.slice(0, 2)) };
  }
  pairing() {
    if (!this.acc || !this.uri) return null;
    const q = qrcode(0, 'M'); q.addData(this.uri, 'Alphanumeric'); q.make();
    let d = ''; const n = q.getModuleCount();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) { let w = 1; while (x + w < n && q.isDark(y, x + w)) w++; d += `M${x} ${y}h${w}v1h-${w}z`; x += w - 1; }
    return { name: this.c.who.name, code: this.c.who.pin, uri: this.uri, qr: { n, d }, paired: this.paired };
  }
}
