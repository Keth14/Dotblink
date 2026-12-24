'use strict';
const $ = s => document.querySelector(s);
const view = $('#view'), vctx = view.getContext('2d');
const W = 1080, COLS = 96, PITCH = W / COLS;
const MAX_SIDE = 1080, CLIP_MAX = 5, CLIP_FPS = 20, PHOTO_LEN = 7;
const STYLES = {
  rose: { bg: '#0d0309', lo: [255, 70, 130], hi: [255, 236, 242] },
  mono: { bg: '#050507', lo: [130, 135, 150], hi: [255, 255, 255] },
  ember: { bg: '#0c0602', lo: [230, 100, 30], hi: [255, 240, 200] },
  true: { bg: '#070507' }
};
let src = null;          // {type, frames[], blink[], face, focus, len}
let start = performance.now(), busy = false, job = 0, lastFile = null;

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const say = t => { $('#status').textContent = t; };
const opt = n => document.querySelector(`input[name=${n}]:checked`).value;

/* ---------- input ---------- */
function shrink(el, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  c.getContext('2d', { willReadFrequently: true }).drawImage(el, 0, 0, c.width, c.height);
  return c;
}
const once = (el, ev, ms = 8000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout')), ms);
  el.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(t); rej(new Error('decode')); }, { once: true });
});

async function readVideo(file) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const url = URL.createObjectURL(file);
  try {
    v.src = url;
    await once(v, 'loadeddata');
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await once(v, 'seeked'); }
    const len = Math.min(CLIP_MAX, v.duration), n = Math.max(1, Math.floor(len * CLIP_FPS));
    const frames = [];
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / CLIP_FPS;
      if (Math.abs(v.currentTime - t) > 1e-3) { const p = once(v, 'seeked'); v.currentTime = t; await p; }
      frames.push(shrink(v, v.videoWidth, v.videoHeight));
      if (i % 10 === 0) say(`Reading clip ${Math.round(i / n * 100)}%`);
    }
    return { type: 'video', frames, len: n / CLIP_FPS, cut: v.duration > CLIP_MAX + .05 };
  } finally { URL.revokeObjectURL(url); }
}
async function readImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const c = shrink(bmp, bmp.width, bmp.height);
  bmp.close();
  return { type: 'image', frames: [c], len: PHOTO_LEN };
}

/* ---------- face + blink ---------- */
let mesh = null, meshResult = null;
async function findFace(c) {
  try {
    if (!mesh) {
      mesh = new FaceMesh({ locateFile: f => `vendor/face_mesh/${f}` });
      mesh.setOptions({ maxNumFaces: 4, refineLandmarks: false, minDetectionConfidence: .4, staticImageMode: true, selfieMode: false });
      mesh.onResults(r => { meshResult = r; });
    }
    meshResult = null;
    const send = mesh.send({ image: c });
    await Promise.race([send, new Promise((_, r) => setTimeout(() => r(new Error('slow')), 25000))]);
    return (meshResult?.multiFaceLandmarks || []).map(l => l.map(p => [p.x * c.width, p.y * c.height]));
  } catch (e) { console.warn('face model unavailable', e); mesh = null; return []; }
}
const EYES = [
  { up: [33, 246, 161, 160, 159, 158, 157, 173, 133], down: [33, 7, 163, 144, 145, 153, 154, 155, 133] },
  { up: [362, 398, 384, 385, 386, 387, 388, 466, 263], down: [362, 382, 381, 380, 374, 373, 390, 249, 263] }
];
function yAt(line, x) {
  for (let i = 1; i < line.length; i++) if (x <= line[i][0]) {
    const [a, b] = [line[i - 1], line[i]];
    return a[1] + (b[1] - a[1]) * clamp((x - a[0]) / ((b[0] - a[0]) || 1));
  }
  return line[line.length - 1][1];
}
// Pull the skin above each eye down over it. t: 0 open, 1 shut.
function blinkFrame(base, faces, t) {
  const out = canvas(base.width, base.height), o = out.getContext('2d', { willReadFrequently: true });
  o.drawImage(base, 0, 0);
  const from = base.getContext('2d').getImageData(0, 0, base.width, base.height);
  const to = o.getImageData(0, 0, base.width, base.height);
  const W0 = base.width, H0 = base.height;
  for (const face of faces) for (const eye of EYES) {
    const up = eye.up.map(i => face[i]).sort((a, b) => a[0] - b[0]);
    const down = eye.down.map(i => face[i]).sort((a, b) => a[0] - b[0]);
    const x0 = up[0][0], x1 = up[up.length - 1][0], width = x1 - x0;
    if (width < 6) continue;
    const open = Math.max(...up.map(p => yAt(down, p[0]) - p[1]));
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W0 - 1, Math.ceil(x1)); x++) {
      const edge = Math.sin(Math.PI * clamp((x - x0) / width));
      const top = yAt(up, x) - edge * 1.5, bot = yAt(down, x) + edge * 1.5;
      const brow = top - Math.max(open, width * .22) * edge - 1;
      const lid = top + (bot - top) * t;
      const lash = Math.max(1, width * .035) * edge;
      for (let y = Math.max(0, Math.floor(brow)); y <= Math.min(H0 - 1, Math.ceil(lid + lash)); y++) {
        const d = (y * W0 + x) * 4;
        if (y <= lid) {
          const sy = clamp(Math.round(brow + (y - brow) * (top - brow) / ((lid - brow) || 1)), 0, H0 - 1);
          const s = (sy * W0 + x) * 4;
          for (let k = 0; k < 3; k++) to.data[d + k] = from.data[s + k];
        }
        if (Math.abs(y - lid) <= lash) for (let k = 0; k < 3; k++) to.data[d + k] *= 1 - .7 * t;
      }
    }
  }
  o.putImageData(to, 0, 0);
  return out;
}
// Where the eye goes first: busiest part of the picture.
function detailCentre(c) {
  const s = canvas(64, 64), g = s.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data, L = i => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2];
  let sx = 0, sy = 0, sum = 0;
  for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) {
    const i = y * 64 + x, e = (Math.abs(L(i + 1) - L(i - 1)) + Math.abs(L(i + 64) - L(i - 64))) ** 2;
    sx += x * e; sy += y * e; sum += e;
  }
  return sum ? [sx / sum / 64 * c.width, sy / sum / 64 * c.height] : [c.width / 2, c.height / 2];
}

async function load(file) {
  if (!file) return;
  const kind = file.type.split('/')[0];
  if (kind !== 'image' && kind !== 'video') return say('That file is not a photo or a video.');
  if (file.size > 150e6) return say('That file is over 150 MB. Trim it and try again.');
  const mine = ++job;
  setButtons(false); say('Reading…');
  try {
    const s = kind === 'video' ? await readVideo(file) : await readImage(file);
    say('Looking for eyes…');
    const faces = await findFace(s.frames[0]);
    if (mine !== job) return;
    s.face = faces.length > 0;
    if (s.face) {
      const big = faces.reduce((a, b) => Math.abs(b[263][0] - b[33][0]) > Math.abs(a[263][0] - a[33][0]) ? b : a);
      s.focus = [(big[33][0] + big[263][0]) / 2, (big[33][1] + big[263][1]) / 2];
      s.span = Math.hypot(big[263][0] - big[33][0], big[263][1] - big[33][1]);
      if (s.type === 'image') s.blink = [0, .35, .7, 1].map(t => t ? blinkFrame(s.frames[0], faces, t) : s.frames[0]);
    } else s.focus = detailCentre(s.frames[0]);
    src = s; lastFile = null; $('#share').hidden = true;
    start = performance.now();
    setButtons(true);
    say(s.type === 'video' ? (s.cut ? 'Using the first 5 seconds.' : 'Ready.')
      : s.face ? 'Found their eyes. Watch them blink.' : 'No face found, so it sways in a breeze.');
  } catch (e) {
    console.error(e);
    if (mine === job) { say('Could not read that file. Try a JPG, PNG or MP4.'); setButtons(!!src); }
  }
}

/* ---------- sampling ---------- */
const sampler = canvas(COLS, 171), sctx = sampler.getContext('2d', { willReadFrequently: true });
function crop(c, aspect) { // cover-crop rectangle, kept around the focus point
  let w = c.width, h = w * aspect;
  if (h > c.height) { h = c.height; w = h / aspect; }
  const [fx, fy] = src.focus;
  return [clamp(fx - w / 2, 0, c.width - w), clamp(fy - h / 2, 0, c.height - h), w, h];
}
let levels = null, cam = null;
function autoLevels(data) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < data.length; i += 4) hist[(data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8]++;
  const n = data.length / 4; let lo = 0, hi = 255, a = 0;
  while (lo < 255 && (a += hist[lo]) < n * .02) lo++;
  a = 0;
  while (hi > 0 && (a += hist[hi]) < n * .02) hi--;
  return [lo, Math.max(hi, lo + 40)];
}
const BLINKS = [.55, 4.4, 5.9, 6.2];
function sourceAt(t) {
  if (src.type === 'video') return src.frames[Math.floor(t * CLIP_FPS) % src.frames.length];
  if (!src.blink) return src.frames[0];
  let shut = 0;
  for (const b of BLINKS) shut = Math.max(shut, 1 - Math.abs(t - b) / .14);
  return src.blink[Math.round(clamp(shut) * 3)];
}
const duration = () => !src ? 7 : src.type === 'image' ? PHOTO_LEN : src.len * Math.max(1, Math.ceil(6 / src.len));

/* ---------- drawing ---------- */
function demoCell(x, y, rows, t) { // a dot heart that beats, shown before any upload
  const beat = 1 + .05 * Math.max(0, Math.sin(t * 5)) ** 3;
  const X = (x - COLS / 2) / (COLS * .34 * beat), Y = -(y - rows * .47) / (COLS * .34 * beat);
  const f = (X * X + Y * Y - 1) ** 3 - X * X * Y * Y * Y;
  return f < 0 ? clamp(1.05 - .55 * Math.hypot(X + .45, Y - .55)) : .04;
}
function render(ctx, H, t) {
  const st = STYLES[opt('style')], rows = Math.ceil(H / PITCH), len = duration();
  ctx.fillStyle = st.bg; ctx.fillRect(0, 0, W, H);
  let data = null, z = 1;
  if (src) {
    const r = crop(src.frames[0], H / W), tall = H / PITCH;
    if (sampler.height !== rows) sampler.height = rows;
    const sample = q => { sctx.clearRect(0, 0, COLS, rows); sctx.drawImage(q[0], q[1], q[2], q[3], q[4], 0, 0, COLS, tall); return sctx.getImageData(0, 0, COLS, rows).data; };
    const key = `${H}|${job}`;
    if (!levels || levels.key !== key) levels = { key, v: autoLevels(sample([src.frames[0], ...r])) };
    // camera: hold close on the eyes, then pull back to the whole picture
    const close = src.span ? clamp(r[2] / (src.span * 1.45), 1.5, 4.5) : 2.6;
    if ($('#zoom').checked) z = Math.pow(close, 1 - ease(clamp((t - 1.2) / 2.8)));
    const k = close > 1 ? (z - 1) / (close - 1) : 0, w = r[2] / z, h = r[3] / z;
    const cx = clamp(r[0] + r[2] / 2 + (src.focus[0] - r[0] - r[2] / 2) * k, r[0] + w / 2, r[0] + r[2] - w / 2);
    const cy = clamp(r[1] + r[3] / 2 + (src.focus[1] - r[1] - r[3] / 2) * k, r[1] + h / 2, r[1] + r[3] - h / 2);
    cam = [cx - w / 2, cy - h / 2, w, h];
    data = sample([sourceAt(t), ...cam]);
  }
  const p = PITCH, ox = 0, oy = 0;
  const sway = src && src.type === 'image' && !src.face;
  const x0 = 0, x1 = COLS, y0 = 0, y1 = rows;
  const buckets = new Map();
  for (let y = y0; y < y1; y++) {
    const lean = sway ? Math.sin(t * Math.PI * 2 / 3.5 + y * .045) * 2.6 * z * (1 - y / rows) ** 1.3 : 0;
    for (let x = x0; x < x1; x++) {
      let v, rgb = null;
      if (data) {
        const sx = clamp(x + lean, 0, COLS - 1), a = Math.floor(sx), b = Math.min(COLS - 1, a + 1), m = sx - a;
        const i = (y * COLS + a) * 4, j = (y * COLS + b) * 4;
        const R = data[i] + (data[j] - data[i]) * m, G = data[i + 1] + (data[j + 1] - data[i + 1]) * m, B = data[i + 2] + (data[j + 2] - data[i + 2]) * m;
        const [lo, hi] = levels.v;
        v = clamp(((R * 54 + G * 183 + B * 19) / 256 - lo) / (hi - lo)) ** 1.15;
        if (!st.lo) { const g = 255 / Math.max(R, G, B, 1) * (.55 + .45 * v); rgb = [R * g, G * g, B * g]; }
      } else v = demoCell(x, y, rows, t);
      if (sway && v > .6) v *= 1 + .12 * Math.sin(t * 4 + x * 7.3 + y * 3.1);
      const col = rgb ? rgb.map(n => Math.min(255, Math.round(n / 24) * 24))
        : (st.lo || STYLES.rose.lo).map((n, q) => Math.round(n + ((st.hi || STYLES.rose.hi)[q] - n) * Math.round(v * 20) / 20));
      const key = col.join(',');
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(ox + (x + .5) * p, oy + (y + .5) * p, p * (.09 + .43 * Math.min(1, v)));
    }
  }
  for (const [col, d] of buckets) {
    ctx.fillStyle = `rgb(${col})`; ctx.beginPath();
    for (let i = 0; i < d.length; i += 3) { ctx.moveTo(d[i] + d[i + 2], d[i + 1]); ctx.arc(d[i], d[i + 1], d[i + 2], 0, 7); }
    ctx.fill();
  }
  drawNote(ctx, H, $('#zoom').checked ? clamp((t - 3.6) / .9) * clamp((len - t) / .3) : 1);
}
function drawNote(ctx, H, alpha) {
  const text = $('#note').value.trim();
  if (!text || alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = alpha;
  ctx.font = '800 66px Doto, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const lines = [''];
  for (let word of text.split(/\s+/)) {
    const cur = lines[lines.length - 1], next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width <= W - 140) lines[lines.length - 1] = next;
    else {
      if (cur) lines.push('');
      for (const ch of word) {
        if (ctx.measureText(lines[lines.length - 1] + ch).width > W - 140) lines.push('');
        lines[lines.length - 1] += ch;
      }
    }
  }
  const top = H - 100 - (lines.length - 1) * 84;
  const g = ctx.createLinearGradient(0, top - 200, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.6, 'rgba(0,0,0,.88)');
  ctx.fillStyle = g; ctx.fillRect(0, top - 200, W, H - top + 200);
  ctx.fillStyle = '#fff';
  lines.forEach((l, i) => ctx.fillText(l, W / 2, top + i * 84));
  ctx.restore();
}

function loop(now) {
  if (!busy) {
    const H = Number(opt('shape'));
    if (view.height !== H) view.height = H;
    render(vctx, H, (Math.max(0, now - start) / 1000) % duration());
  }
  requestAnimationFrame(loop);
}

/* ---------- export ---------- */
function setButtons(on) { $('#save').disabled = $('#still').disabled = !on; }
function lock(on) {
  busy = on;
  document.querySelectorAll('.panel input').forEach(e => { e.disabled = on; });
  setButtons(!on && !!src);
}
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const FPS = 30;
async function mp4(c, ctx, H) {
  if (!('VideoEncoder' in window)) return null;
  const base = { width: W, height: H, bitrate: 8e6, framerate: FPS };
  let config = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42002a']) {
    if ((await VideoEncoder.isConfigSupported({ ...base, codec })).supported) { config = { ...base, codec }; break; }
  }
  if (!config) return null;
  const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H }, fastStart: 'in-memory' });
  let failed = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { failed = e; } });
  enc.configure(config);
  const n = Math.round(duration() * FPS);
  for (let i = 0; i < n && !failed; i++) {
    render(ctx, H, i / FPS);
    const frame = new VideoFrame(c, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(frame, { keyFrame: i % 60 === 0 }); frame.close();
    while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
    if (i % 6 === 0) { say(`Making your video ${Math.round(i / n * 100)}%`); await new Promise(r => setTimeout(r)); }
  }
  if (failed) throw failed;
  await enc.flush(); enc.close(); muxer.finalize();
  return new File([muxer.target.buffer], 'dotblink.mp4', { type: 'video/mp4' });
}
async function record(c, ctx, H) { // fallback for browsers without an H.264 encoder
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('no recorder');
  render(ctx, H, 0);
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start();
  const t0 = performance.now(), len = duration();
  await new Promise(done => {
    (function step() {
      const t = (performance.now() - t0) / 1000;
      if (t >= len) return done();
      render(ctx, H, t); say(`Recording ${Math.round(t / len * 100)}% — keep this tab open`);
      requestAnimationFrame(step);
    })();
  });
  rec.stop(); await stopped;
  const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
  return new File(parts, `dotblink.${ext}`, { type: `video/${ext}` });
}
$('#save').addEventListener('click', async () => {
  lock(true);
  try {
    await document.fonts.load('800 66px Doto');
    const H = Number(opt('shape')), c = canvas(W, H), ctx = c.getContext('2d');
    lastFile = await mp4(c, ctx, H).catch(e => { console.warn(e); return null; }) || await record(c, ctx, H);
    download(lastFile);
    $('#share').hidden = !navigator.canShare?.({ files: [lastFile] });
    say('Saved to your downloads.');
  } catch (e) { console.error(e); say('This browser could not make the video. Try Chrome.'); }
  lock(false); start = performance.now();
});
$('#still').addEventListener('click', () => {
  const H = Number(opt('shape')), c = canvas(W, H);
  render(c.getContext('2d'), H, duration() - .5);
  c.toBlob(b => { download(new File([b], 'dotblink.png', { type: 'image/png' })); say('Picture saved.'); });
});
$('#share').addEventListener('click', () => navigator.share({ files: [lastFile] }).catch(() => {}));

/* ---------- controls ---------- */
const changed = () => { lastFile = null; $('#share').hidden = true; start = performance.now(); };
$('#file').addEventListener('change', e => { load(e.target.files[0]); e.target.value = ''; });
document.querySelectorAll('#styles input,#shapes input,#zoom').forEach(e => e.addEventListener('change', changed));
$('#note').addEventListener('input', () => { lastFile = null; $('#share').hidden = true; });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!busy) load(e.dataTransfer.files[0]); });
view.addEventListener('click', e => { // tap the picture to choose where the close-up starts
  if (!src || busy) return;
  const b = view.getBoundingClientRect(), r = cam;
  src.focus = [r[0] + (e.clientX - b.left) / b.width * r[2], r[1] + (e.clientY - b.top) / b.height * r[3]];
  changed();
});
requestAnimationFrame(loop);
