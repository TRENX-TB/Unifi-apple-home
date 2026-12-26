/* Everything that has to do with ffmpeg: what this build and this machine can do, what a stream holds, and the commands. */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { NOW } from './flow.js';
import { log } from './log.js';

const L = log.for('video');
const JF = '/usr/lib/jellyfin-ffmpeg';
export const FFMPEG = process.env.FFMPEG || (fs.existsSync(`${JF}/ffmpeg`) ? `${JF}/ffmpeg` : 'ffmpeg');
export const FFPROBE = process.env.FFPROBE || (fs.existsSync(`${JF}/ffprobe`) ? `${JF}/ffprobe` : 'ffprobe');
export const children = new Set();

export function start(args) {
  const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(p); p.once('close', () => children.delete(p)); p.on('error', (e) => L.error(`ffmpeg: ${e.message}`));
  return p;
}
/** Ask ffmpeg to finish, and make sure of it. */
export function stop(p) {
  if (!p || p.exitCode !== null || p.signalCode) return;
  p.kill('SIGTERM'); const t = setTimeout(() => p.kill('SIGKILL'), 1500); p.once('close', () => clearTimeout(t));
}
/** Follow what ffmpeg says. fn(level, text) */
export function listen(p, fn) {
  let rest = '';
  p.stderr.on('data', (d) => { rest += d; const rows = rest.split('\n'); rest = rows.pop(); for (const r of rows) if (r.trim()) fn(...readLine(r)); });
}
const run = (bin, args, { timeout = 15000, input } = {}) => new Promise((resolve) => {
  const p = execFile(bin, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 32e6, encoding: 'buffer' }, (e, out, err) => resolve({ ok: !e, out, err: String(err).trim(), late: !!e?.killed }));
  p.stdin.on('error', () => {}); p.stdin.end(input);
});
const lastLine = (s) => s.split('\n').filter(Boolean).at(-1)?.replace(/^\[[^\]]*\]\s*/, '') || '';

/* ---------- what this machine can do ---------- */
export const caps = { checked: false, version: '', eld: false, cpu: false, hw: { ok: false, device: '', why: 'Not checked yet', speed: null } };
const renderNodes = () => { try { return fs.readdirSync('/dev/dri').filter((f) => /^renderD\d+$/.test(f)).map((f) => `/dev/dri/${f}`); } catch { return []; } };

export async function probeCaps() {
  const v = await run(FFMPEG, ['-hide_banner', '-version']);
  if (!v.ok) { Object.assign(caps, { checked: true, version: '', eld: false, cpu: false, hw: { ok: false, device: '', why: 'ffmpeg is missing', speed: null } }); return caps; }
  caps.version = /version (\S+)/.exec(String(v.out))?.[1] || '?';
  const e = String((await run(FFMPEG, ['-hide_banner', '-encoders'])).out);
  caps.eld = /libfdk_aac/.test(e); caps.cpu = /libx264/.test(e); caps.hw = await tryHardware(/h264_vaapi/.test(e));
  caps.checked = true;
  L.info(`ffmpeg ${caps.version}. Intel Quick Sync: ${caps.hw.ok ? `ready on ${caps.hw.device}` : `not used (${caps.hw.why})`}`);
  return caps;
}
const SAMPLE = (w, h) => ['-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=24:duration=2`], times = (t0) => Math.round(20000 / (performance.now() - t0)) / 10;
async function tryHardware(built) {
  const nodes = renderNodes();
  if (!built) return { ok: false, device: '', why: 'this ffmpeg was built without it', speed: null };
  if (!nodes.length) return { ok: false, device: '', why: '/dev/dri isn’t passed to the container', speed: null };
  let why = '';
  for (const device of nodes) {                       // really encode two seconds, as large as a tall doorbell's picture, so "ready" means it works
    const t0 = performance.now(), r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va', ...SAMPLE(1920, 2560), '-vf', 'format=nv12,hwupload', ...vaapiCodec(8000, 24, '5.0'), '-f', 'null', '-']);
    if (r.ok) return { ok: true, device, why: '', speed: times(t0) };
    why = lastLine(r.err) || 'the test encode failed';
  }
  return { ok: false, device: nodes[0], why, speed: null };
}
/** How fast the processor converts, as a multiple of real time. */
export async function cpuSpeed() {
  const t0 = performance.now(), r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...SAMPLE(1200, 1600), ...cpuCodec(4000, 24, '4.0'), '-f', 'null', '-']);
  return r.ok ? { ok: true, speed: times(t0) } : { ok: false, why: lastLine(r.err) };
}
/** A round trip through the sound format HomeKit uses. */
export async function soundTest() {
  const a = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=440:r=16000:d=0.5', '-ac', '1', ...ELD, '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov', 'pipe:1']);
  if (!a.ok) return { ok: false, why: lastLine(a.err) };
  const b = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-c:a', 'libfdk_aac', '-i', 'pipe:0', '-f', 's16le', 'pipe:1'], { input: a.out });
  return b.ok && b.out.length > 8000 ? { ok: true } : { ok: false, why: lastLine(b.err) || 'nothing came back' };
}

/* ---------- streams ---------- */
/** Protect hands out rtsps://host:7441/x?enableSrtp, whose encryption ffmpeg can't undo. The same stream is on 7447 without it; 7441 without the suffix is the fallback. */
export function links(url, host) {
  let u; try { u = new URL(url); } catch { return []; }
  if (!/^rtsps?:$/.test(u.protocol)) return [];
  const h = host.includes(':') ? `[${host}]` : host, p = u.pathname;
  if (u.protocol === 'rtsp:') return [`rtsp://${h}:${u.port || 554}${p}`];
  return [...(!u.port || u.port === '7441' ? [`rtsp://${h}:7447${p}`] : []), `rtsps://${h}:${u.port || 7441}${p}`];
}
const fromConsole = (url) => ['-rtsp_transport', 'tcp', '-timeout', '6000000', '-i', url];

export async function probeStream(url) {
  const t0 = performance.now();
  const r = await run(FFPROBE, ['-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-timeout', '6000000', '-analyzeduration', '2000000', '-show_streams', '-of', 'json', url], { timeout: 12000 });
  if (!r.ok) return { ok: false, why: r.late ? 'no picture came within 12 seconds' : lastLine(r.err).replace(/^.*?: (?=[A-Z])/, '') || 'the stream could not be opened' };
  let s = []; try { s = JSON.parse(r.out).streams || []; } catch { /* handled below */ }
  const v = s.find((x) => x.codec_type === 'video'), a = s.find((x) => x.codec_type === 'audio');
  if (!v || !v.width) return { ok: false, why: 'the stream has no picture in it' };
  const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
  return { ok: true, codec: v.codec_name, w: v.width, h: v.height, fps: n && d ? Math.round(n / d) : 24, audio: a ? a.codec_name : '', ms: Math.round(performance.now() - t0) };
}

/* ---------- sizes: always the camera's own shape, never larger than its own picture ---------- */
const even = (x) => Math.max(2, Math.round(x / 2) * 2);
/** As large as fits into w × h. A tall picture is measured against a tall frame, also when it was asked for lying down. */
export function fit(src, w, h) { const [a, b] = (src.h > src.w) === (h > w) ? [w, h] : [h, w], k = Math.min(1, a / src.w, b / src.h); return { w: even(src.w * k), h: even(src.h * k) }; }
/** The smallest H.264 level that holds this picture. */
export function levelFor(w, h, fps) { const n = Math.ceil(w / 16) * Math.ceil(h / 16), r = n * fps; return n <= 3600 && r <= 108000 ? '3.1' : n <= 8192 && r <= 245760 ? '4.0' : n <= 22080 && r <= 589824 ? '5.0' : '5.1'; }

/* ---------- commands ---------- */
const rate = (k, room) => ['-b:v', `${k}k`, '-maxrate', `${k}k`, '-bufsize', `${room || k * 2}k`];                                  // room: no single picture may be larger than this
const vaapiCodec = (kbps, fps, level, every = 2, room = 0) => ['-c:v', 'h264_vaapi', '-profile:v', 'high', '-level', level.replace('.', ''), '-bf', '0', '-g', String(Math.round(fps * every)), '-rc_mode', 'CBR', ...rate(kbps, room), '-async_depth', '1'];
const cpuCodec = (kbps, fps, level, every = 2, room = 0) => ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level:v', level, '-bf', '0', '-g', String(Math.round(fps * every)), ...rate(kbps, room)];
const ELD = ['-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-flags', '+global_header', '-ar', '16k', '-b:a', '24k'];
const PICTURE = 1200, SOUND = 188;                                                                 // bytes a packet: larger pictures' packets get lost on some networks, and sound has to go one piece at a time
const HEADS = ['-bsf:v', 'dump_extra=freq=keyframe'];                                              // whoever starts at a full picture finds what's needed to read it right there
const toApp = (url, size = PICTURE) => ['-muxdelay', '0', '-f', 'rtsp', '-rtsp_transport', 'tcp', '-pkt_size', String(size), url];
const fromApp = (url) => ['-copyts', '-rtsp_transport', 'tcp', '-timeout', '15000000', '-analyzeduration', '0', '-fpsprobesize', '0', '-i', url];
/* -copyts: the times count as the app gives them; otherwise ffmpeg may take the first moment it's sure of for zero, and then leaves out the next five seconds */
const OWN_TIME = ['-fps_mode', 'passthrough', '-enc_time_base', '1:90000'];                       // every picture keeps the moment the camera gave it
const atMost = (fps) => `select='gte(t,${NOW})*(isnan(prev_selected_t)+gte(t-prev_selected_t,${(0.75 / fps).toFixed(4)}))'`;           // from the present on, and no more pictures than asked for

/** The connection to a camera: its picture as it is, and its sound the way Apple Home wants it. */
export const hubArgs = ({ url, picture, sound }) => ['-loglevel', 'level+info', '-nostats', '-fflags', '+genpts+discardcorrupt', '-analyzeduration', '1500000', '-probesize', '3000000', ...fromConsole(url),
  '-map', '0:v:0', '-c:v', 'copy', ...HEADS, ...toApp(picture), ...(sound ? ['-map', '0:a:0', '-ac', '1', ...ELD, ...toApp(sound, SOUND)] : [])];

/** The same picture smaller, or made into H.264. how: hw · cpu */
export const convertArgs = ({ from, to, how, w, h, fps, kbps, level, every, room }) => ['-loglevel', 'level+warning', '-flags', 'low_delay',
  ...(how === 'hw' ? ['-init_hw_device', `vaapi=va:${caps.hw.device}`, '-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi', '-filter_hw_device', 'va'] : []), ...fromApp(from), '-map', '0:v:0',
  '-vf', `${atMost(fps)},${how === 'hw' ? `scale_vaapi=w=${w}:h=${h}:format=nv12` : `scale=${w}:${h}:flags=bicubic`}`, ...(how === 'hw' ? vaapiCodec : cpuCodec)(kbps, fps, level, every, room), ...OWN_TIME, ...HEADS, ...toApp(to)];

/** Live picture for the web page: JPEGs with a length in front of each. */
export const previewArgs = (from, src) => { const o = fit(src, 960, 1280); return ['-loglevel', 'level+error', '-flags', 'low_delay', ...fromApp(from), '-map', '0:v:0', '-vf', `${atMost(Math.min(src.fps, 24))},scale=${o.w}:${o.h}:flags=fast_bilinear`, '-c:v', 'mjpeg', '-q:v', '5', ...OWN_TIME, '-f', 'mpjpeg', '-flush_packets', '1', 'pipe:1']; };
export function onJpegs(stream, fn) {
  let buf = Buffer.alloc(0);
  stream.on('data', (c) => {
    buf = buf.length ? Buffer.concat([buf, c]) : c;
    for (;;) {
      const e = buf.indexOf('\r\n\r\n'); if (e < 0) return;
      const n = Number(/content-length:\s*(\d+)/i.exec(buf.toString('latin1', 0, e))?.[1]); if (!n) { buf = buf.subarray(e + 4); continue; }
      if (buf.length < e + 4 + n) return;
      fn(Buffer.from(buf.subarray(e + 4, e + 4 + n))); buf = buf.subarray(e + 4 + n);
    }
  });
}
/** What the open stream shows right now, for when UniFi has no still picture to give. */
export async function still(from) {
  const r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...fromApp(from), '-map', '0:v:0', '-vf', atMost(24), '-fps_mode', 'passthrough', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'], { timeout: 6000 });
  if (!r.ok || r.out.length < 100) throw new Error(lastLine(r.err) || 'the stream gave no picture'); return r.out;
}
/** A smaller copy of a picture, in its own shape. */
export async function shrink(jpeg, w, h) {
  const src = jpegSize(jpeg); if (!src) return jpeg;
  const o = fit(src, w, h); if (o.w >= src.w) return jpeg;
  const r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'mjpeg', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${o.w}:${o.h}:flags=area`, '-c:v', 'mjpeg', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'], { timeout: 5000, input: jpeg });
  return r.ok && r.out.length > 100 ? r.out : jpeg;
}
export function jpegSize(b) {
  for (let o = 2; o + 9 < b.length && b[o] === 0xff;) { const m = b[o + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) }; o += 2 + b.readUInt16BE(o + 2); }
  return null;
}
/** "[warning] text" → [level, text] */
export function readLine(s) { const m = /^(?:\[[^\]]* @ 0x[0-9a-f]+\] )*\[(\w+)\] (.*)$/.exec(s); return m ? [m[1], m[2]] : ['info', s]; }
/** What a decoder says when it joins in the middle: until the next full picture it can't make sense of things. Nothing is wrong. */
export const isChatter = (s) => /ref with POC|frame RPS|missing reference|reference picture|decode_slice|no frame!|non-existing PPS|error while decoding|co located|mmco|concealing|missed \d+ packets|max delay reached|CABAC|level prefix|unavailable|cu_qp|PPS id out of range|submitting packet to decoder|deprecated/i.test(s);
