'use strict';
const $ = s => document.querySelector(s);
const view = $('#view'), vctx = view.getContext('2d');
const W = 1080, COLS = 90, PITCH = W / COLS;
const MAX_SIDE = 1080, PHOTO_SIDE = 2048, CLIP_MAX = 5, CLIP_FPS = 20, PHOTO_LEN = 8.5;
const STYLES = { // shadow, middle, highlight, backdrop dots
  rose: { bg: '#07020a', c: [[70, 6, 52], [255, 38, 112], [255, 236, 224]], back: [92, 34, 120] },
  mono: { bg: '#030306', c: [[34, 40, 66], [138, 156, 204], [255, 255, 255]], back: [46, 58, 100] },
  ember: { bg: '#090301', c: [[80, 14, 4], [255, 112, 16], [255, 244, 196]], back: [110, 40, 20] },
  true: { bg: '#050306', back: [52, 40, 70] }
};
let src = null;          // {type, frames[], blink[], face, focus, len}
let start = performance.now(), busy = false, job = 0, lastFile = null, loading = false;
let wishes = [];
const WISHES = [ // what the request box understands
  ['hummingbird', /humm?ing ?bird|\bbird\b|nectar/, 'a hummingbird'],
  ['bee', /\bbees?\b|honey ?bee/, 'a bee'],
  ['butterfly', /butterfl/, 'a butterfly'],
  ['twinkle', /twinkl|sparkl|glint|shine/, 'a twinkle'],
  ['hearts', /heart|love|kiss/, 'hearts'],
  ['petals', /petal|blossom|confetti/, 'falling petals'],
  ['snow', /snow/, 'snow'],
  ['fireworks', /fire ?works?|crackers?|celebrat|birthday/, 'fireworks']
];
const VISITORS = ['hummingbird', 'bee', 'butterfly'];

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const say = t => { $('#status').textContent = t; };
const opt = n => document.querySelector(`input[name=${n}]:checked`)?.value || 'none';

/* ---------- input ---------- */
function shrink(el, w, h, max = MAX_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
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
  const c = shrink(bmp, bmp.width, bmp.height, PHOTO_SIDE);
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
let seg = null, segResult = null;
async function personMask(c) {
  try {
    if (!seg) {
      seg = new SelfieSegmentation({ locateFile: f => `vendor/selfie/${f}` });
      seg.setOptions({ modelSelection: 0, selfieMode: false });
      seg.onResults(r => { segResult = r; });
    }
    segResult = null;
    await Promise.race([seg.send({ image: c }), new Promise((_, r) => setTimeout(() => r(new Error('slow')), 20000))]);
    if (!segResult) return null;
    const m = canvas(c.width, c.height);
    m.getContext('2d', { willReadFrequently: true }).drawImage(segResult.segmentationMask, 0, 0, m.width, m.height);
    return m;
  } catch (e) { console.warn('cut-out model unavailable', e); seg = null; return null; }
}
const coverage = m => {
  const d = m.getContext('2d').getImageData(0, 0, m.width, m.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) n += d[i] > 127;
  return n / (d.length / 4);
};
// No person: whatever differs from the colours round the edge is the subject.
function standOut(c) {
  const k = 160 / Math.max(c.width, c.height);
  const m = canvas(Math.max(8, Math.round(c.width * k)), Math.max(8, Math.round(c.height * k))), g = m.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, m.width, m.height);
  const img = g.getImageData(0, 0, m.width, m.height), d = img.data, edge = [];
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++)
    if (x < 2 || y < 2 || x > m.width - 3 || y > m.height - 3) edge.push((y * m.width + x) * 4);
  const refs = edge.filter((_, i) => i % Math.ceil(edge.length / 48) === 0).map(i => [d[i], d[i + 1], d[i + 2]]);
  for (let i = 0; i < d.length; i += 4) {
    let best = 1e9;
    for (const [r, gr, b] of refs) best = Math.min(best, Math.abs(d[i] - r) + Math.abs(d[i + 1] - gr) + Math.abs(d[i + 2] - b));
    d[i + 3] = clamp((best - 45) / 45) * 255;
  }
  g.putImageData(img, 0, 0);
  // a real subject rarely runs along much of the border; if it does, this is a close-up, so keep everything
  const a = g.getImageData(0, 0, m.width, m.height).data;
  const onEdge = edge.filter(i => a[i + 3] > 127).length / edge.length;
  const share = coverage(m);
  return share > .03 && share < .85 && onEdge < .12 ? m : null;
}
async function cutOut(c, person) { // the person model is only trusted once a face is seen
  const k = Math.min(1, 512 / Math.max(c.width, c.height));
  const small = canvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k)));
  small.getContext('2d').drawImage(c, 0, 0, small.width, small.height);
  const m = person ? await personMask(small) : null;
  if (m) { const share = coverage(m); if (share > .06 && share < .96) return m; }
  return standOut(small);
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
// A close-up of one eye has no whole face to find, so look for the iris: a dark circle surrounded by skin.
function findIris(c) {
  const k = 200 / Math.max(c.width, c.height), w = Math.round(c.width * k), h = Math.round(c.height * k);
  if (w < 60 || h < 60) return null;
  const s = canvas(w, h), g = s.getContext('2d', { willReadFrequently: true });
  g.filter = 'blur(1px)'; g.drawImage(c, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  let skin = 0;
  for (let i = 0; i < w * h; i++) {
    const [r, gr, b] = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    L[i] = (r * 54 + gr * 183 + b * 19) / 256;
    if (r > 60 && gr > r * .55 && gr < r * .93 && b > gr * .6 && b < gr * 1.02) skin++;
  }
  if (skin < w * h * .35) return null;
  const px = (x, y) => clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1);
  // only the sides of the circle are tested: eyelids usually hide its top and bottom
  const arc = [];
  for (let a = -35; a <= 51; a += 8.5) for (const side of [0, 180]) arc.push([Math.cos((a + side) * Math.PI / 180), Math.sin((a + side) * Math.PI / 180)]);
  let best = null;
  for (let r = 7; r <= Math.round(Math.max(w, h) * .12); r++) {
    const disc = [];
    for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) if (u * u + v * v <= (r * .85) ** 2) disc.push([u, v]);
    for (let y = Math.round(h * .2); y < h * .8; y++) for (let x = Math.round(w * .15); x < w * .85; x++) {
      if (L[y * w + x] > 160) continue;
      let dark = 0, sum = 0;
      for (const [u, v] of disc) { const l = L[px(x + u, y + v)]; sum += l; if (l < 100) dark++; }
      if (dark < disc.length * .8) continue;
      let edge = 0, hits = 0; const white = [0, 0], seen = [0, 0];
      for (const [u, v] of arc) {
        const step = L[px(x + u * (r + 2), y + v * (r + 2))] - L[px(x + u * (r - 2), y + v * (r - 2))];
        edge += clamp(step, -60, 60); if (step > 12) hits++;
        // the white of the eye sits beside the iris: bright-ish and much less coloured than skin
        const i = px(x + u * r * 1.4, y + v * r * 1.4), p = i * 4, side = u > 0 ? 0 : 1;
        const max = Math.max(d[p], d[p + 1], d[p + 2]), min = Math.min(d[p], d[p + 1], d[p + 2]);
        seen[side]++; if ((max - min) / (max + 1) < .3 && L[i] > 90) white[side]++;
      }
      const sclera = Math.max(white[0] / seen[0], white[1] / seen[1]);
      if (hits < arc.length * .75 || sclera < .6) continue;
      const score = edge / arc.length + 60 * hits / arc.length + 40 * sclera - sum / disc.length * .2;
      if (!best || score > best.score) best = { score, x, y, r };
    }
  }
  return best && best.score > 90 ? { x: best.x / k, y: best.y / k, r: best.r / k } : null;
}
// lid lines placed around the iris, in the same shape blinkFrame uses for a full face
function lids({ x, y, r: found }) {
  const r = found * 1.25; // the edge search tends to land just inside the true rim
  const line = pts => pts.map(([u, v]) => [x + u * r, y + v * r]);
  return {
    smooth: r,
    up: line([[-2.3, .25], [-1.5, -.45], [-.7, -.82], [0, -.92], [.7, -.82], [1.6, -.45], [2.7, .45]]),
    down: line([[-2.3, .25], [-1.5, .65], [-.7, .95], [0, 1.02], [.7, .98], [1.6, .85], [2.7, .45]])
  };
}
// Pull the skin above each eye down over it. t: 0 open, 1 shut.
function blinkFrame(base, faces, t) {
  const out = canvas(base.width, base.height), o = out.getContext('2d', { willReadFrequently: true });
  o.drawImage(base, 0, 0);
  const from = base.getContext('2d').getImageData(0, 0, base.width, base.height);
  const to = o.getImageData(0, 0, base.width, base.height);
  const W0 = base.width, H0 = base.height;
  const byX = pts => [...pts].sort((a, b) => a[0] - b[0]);
  const eyes = faces.flatMap(f => f.up ? [f] : EYES.map(e => ({ up: e.up.map(i => f[i]), down: e.down.map(i => f[i]) })));
  for (const eye of eyes) {
    const up = byX(eye.up), down = byX(eye.down);
    const x0 = up[0][0], x1 = up[up.length - 1][0], width = x1 - x0;
    if (width < 6) continue;
    const open = Math.max(...up.map(p => yAt(down, p[0]) - p[1]));
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W0 - 1, Math.ceil(x1)); x++) {
      const edge = Math.sin(Math.PI * clamp((x - x0) / width));
      const top = yAt(up, x) - edge * 1.5, bot = yAt(down, x) + edge * 1.5;
      const brow = top - Math.max(open, width * .22) * edge - 1;
      const lid = top + (bot - top) * t;
      const lash = Math.max(1, width * .035) * edge;
      if (eye.smooth) { // one eye filling the frame: paint a clean lid, since stretching its creases bends them
        if (t <= 0) continue;
        const r = eye.smooth, a = top - r * .45 * edge, z = bot + r * .3 * edge, edgeY = a + (z - a) * t;
        // one skin tone from the band between brow and eye, shaded like a rounded lid
        if (!eye.tone) {
          const cx = (up[0][0] + x1) / 2, mid = Math.round(yAt(up, cx) - r * .75), px = [];
          for (let yy = mid - 30; yy <= mid + 30; yy += 6) for (let xx = cx - r; xx <= cx + r; xx += 8) {
            const p = (clamp(yy, 0, H0 - 1) * W0 + clamp(Math.round(xx), 0, W0 - 1)) * 4;
            px.push([from.data[p], from.data[p + 1], from.data[p + 2]]);
          }
          px.sort((m, n) => (m[0] + m[1] + m[2]) - (n[0] + n[1] + n[2]));
          eye.tone = px[Math.floor(px.length * .6)];
        }
        const across = (x - x0) / width;
        for (let y = Math.max(0, Math.floor(a)); y <= Math.min(H0 - 1, Math.ceil(edgeY + lash * 2.5)); y++) {
          const d = (y * W0 + x) * 4, f = clamp((y - a) / ((z - a) || 1)), grain = (rand(x * 7 + y * 131) - .5) * 30;
          const crease = Math.max(0, 1 - Math.abs(f - .2) / .09) * edge;
          const shade = 1.12 + .22 * Math.sin(f * Math.PI) - .2 * f - .4 * clamp((across - .55) * 2) - .35 * crease;
          const blend = clamp((y - a) / (r * .35)) * clamp(edge * 2.5);
          if (y <= edgeY) for (let k = 0; k < 3; k++) to.data[d + k] = from.data[d + k] * (1 - blend) + (eye.tone[k] * shade + grain) * blend;
          if (Math.abs(y - edgeY) <= lash * 1.6) for (let k = 0; k < 3; k++) to.data[d + k] *= 1 - .75 * t;
        }
        continue;
      }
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

// The face model misses small faces, so if the whole picture shows none, look section by section.
async function searchFace(c) {
  const whole = await findFace(c);
  if (whole.length || !mesh) return whole;
  const short = Math.min(c.width, c.height);
  for (const side of [short, short * .55, short * .32].map(Math.round)) {
    if (side < 96) break;
    const steps = len => { const n = Math.ceil((len - side) / (side * .6)) + 1; return Array.from({ length: n }, (_, i) => Math.round(n > 1 ? i * (len - side) / (n - 1) : 0)); };
    const tile = canvas(side, side), g = tile.getContext('2d'), hits = [];
    for (const y of steps(c.height)) for (const x of steps(c.width)) {
      g.drawImage(c, x, y, side, side, 0, 0, side, side);
      for (const f of await findFace(tile)) {
        const face = f.map(([a, b]) => [a + x, b + y]);
        // overlapping sections see the same face twice
        if (!hits.some(h => Math.hypot(h[1][0] - face[1][0], h[1][1] - face[1][1]) < Math.abs(h[263][0] - h[33][0]) * .6)) hits.push(face);
      }
      if (!mesh) return hits;
    }
    if (hits.length) return hits;
  }
  return [];
}
async function analyse(s) {
  const [ax, ay, aw, ah] = s.area.map(Math.round);
  const part = canvas(aw, ah);
  part.getContext('2d').drawImage(s.frames[0], ax, ay, aw, ah, 0, 0, aw, ah);
  const faces = (await searchFace(part)).map(f => f.map(([x, y]) => [x + ax, y + ay]));
  s.face = faces.length > 0; s.blink = null; s.span = 0; s.eyes = null; s.iris = null;
  s.masks = [];
  for (let i = 0; i < s.frames.length; i++) {
    const piece = canvas(aw, ah);
    piece.getContext('2d').drawImage(s.frames[i], ax, ay, aw, ah, 0, 0, aw, ah);
    s.masks.push(await cutOut(piece, s.face));
    if (i % 10 === 9) say(`Lifting them off the background ${Math.round(i / s.frames.length * 100)}%`);
  }
  if (s.face) {
    const big = faces.reduce((a, b) => Math.abs(b[263][0] - b[33][0]) > Math.abs(a[263][0] - a[33][0]) ? b : a);
    s.focus = [(big[33][0] + big[263][0]) / 2, (big[33][1] + big[263][1]) / 2];
    s.span = Math.hypot(big[263][0] - big[33][0], big[263][1] - big[33][1]);
    s.eyes = [[33, 133], [362, 263]].map(([i, j]) => [(big[i][0] + big[j][0]) / 2, (big[i][1] + big[j][1]) / 2]);
    if (s.type === 'image') s.blink = [0, .35, .7, 1].map(t => t ? blinkFrame(s.frames[0], faces, t) : s.frames[0]);
  } else if (s.type === 'image' && (s.iris = findIris(part))) {
    const eye = { x: s.iris.x + ax, y: s.iris.y + ay, r: s.iris.r };
    s.face = true; s.focus = [eye.x, eye.y]; s.span = eye.r * 7; s.iris = eye; s.eyes = [[eye.x - eye.r * .3, eye.y - eye.r * .3]];
    s.masks = [null]; // the whole close-up is the subject
    s.blink = [0, .35, .7, 1].map(t => t ? blinkFrame(s.frames[0], [lids(eye)], t) : s.frames[0]);
  } else {
    const [x, y] = detailCentre(part);
    s.focus = [ax + x, ay + y];
  }
}
const found = s => s.iris ? 'Found the eye. Watch it blink.' : s.type === 'video' ? (s.cut ? 'Using the first 5 seconds.' : 'Ready.')
  : s.face ? 'Found their eyes. Watch them blink.' : 'No face found, so it moves in a breeze.';
function show(s) {
  src = s; loading = false; cam = null; version++; lastFile = null; $('#share').hidden = true;
  start = performance.now(); setButtons(true); say(found(s));
}

async function load(file) {
  if (!file) return;
  const kind = file.type.split('/')[0];
  if (kind !== 'image' && kind !== 'video') return say('That file is not a photo or a video.');
  if (file.size > 150e6) return say('That file is over 150 MB. Trim it and try again.');
  const mine = ++job;
  setButtons(false); say('Reading it and finding their eyes…'); loading = true; start = performance.now();
  try {
    const s = kind === 'video' ? await readVideo(file) : await readImage(file);
    s.area = [0, 0, s.frames[0].width, s.frames[0].height];
    say('Looking for eyes…');
    await analyse(s);
    if (mine === job) show(s);
  } catch (e) {
    console.error(e);
    if (mine === job) { loading = false; say('Could not read that file. Try a JPG, PNG or MP4.'); setButtons(!!src); }
  }
}

/* ---------- choose the area ---------- */
const dlg = $('#cropper'), pad = $('#pad'), pctx = pad.getContext('2d');
let box = null, drag = null;
const MIN_BOX = 48;
function drawPad() {
  const f = src.frames[0], [x, y, w, h] = box, u = f.width / (pad.clientWidth || f.width);
  pctx.drawImage(f, 0, 0);
  pctx.fillStyle = 'rgba(0,0,0,.65)'; pctx.beginPath(); pctx.rect(0, 0, f.width, f.height); pctx.rect(x, y, w, h); pctx.fill('evenodd');
  pctx.strokeStyle = '#ff5c8a'; pctx.lineWidth = 3 * u; pctx.strokeRect(x, y, w, h);
  pctx.fillStyle = '#fff';
  for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) { pctx.beginPath(); pctx.arc(cx, cy, 8 * u, 0, 7); pctx.fill(); }
}
function fit(x, y, w, h) { // keep the box inside the photo and not tiny
  const f = src.frames[0];
  w = clamp(w, Math.min(MIN_BOX, f.width), f.width); h = clamp(h, Math.min(MIN_BOX, f.height), f.height);
  return [clamp(x, 0, f.width - w), clamp(y, 0, f.height - h), w, h];
}
const at = e => { const b = pad.getBoundingClientRect(); return [clamp((e.clientX - b.left) / b.width) * pad.width, clamp((e.clientY - b.top) / b.height) * pad.height]; };
pad.addEventListener('pointerdown', e => {
  const [px, py] = at(e), [x, y, w, h] = box, near = 28 * pad.width / pad.clientWidth;
  const corner = [[x, y, x + w, y + h], [x + w, y, x, y + h], [x, y + h, x + w, y], [x + w, y + h, x, y]].find(c => Math.hypot(px - c[0], py - c[1]) < near);
  const inside = px > x && px < x + w && py > y && py < y + h;
  const whole = w >= pad.width - 1 && h >= pad.height - 1;
  drag = corner ? { anchor: [corner[2], corner[3]] } : inside && !whole ? { move: [px - x, py - y] } : { anchor: [px, py] };
  pad.setPointerCapture(e.pointerId);
});
pad.addEventListener('pointermove', e => {
  if (!drag) return;
  const [px, py] = at(e);
  if (drag.move) box = fit(px - drag.move[0], py - drag.move[1], box[2], box[3]);
  else {
    const [ax, ay] = drag.anchor;
    if (Math.hypot(px - ax, py - ay) < 8) return;
    box = fit(Math.min(px, ax), Math.min(py, ay), Math.abs(px - ax), Math.abs(py - ay));
  }
  drawPad();
});
['pointerup', 'pointercancel'].forEach(n => pad.addEventListener(n, () => { drag = null; }));
pad.addEventListener('keydown', e => {
  const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const size = { '+': 1, '=': 1, '-': -1 }[e.key];
  if (!move && !size) return;
  e.preventDefault();
  const step = pad.width * .03, [x, y, w, h] = box;
  box = move ? fit(x + move[0] * step, y + move[1] * step, w, h) : fit(x - size * step / 2, y - size * step * h / w / 2, w + size * step, h + size * step * h / w);
  drawPad();
});
$('#area').addEventListener('click', () => {
  if (!src || busy) return;
  pad.width = src.frames[0].width; pad.height = src.frames[0].height;
  box = [...src.area]; dlg.showModal(); drawPad();
});
async function useArea(area) {
  dlg.close();
  const s = { ...src, area }, mine = ++job;
  setButtons(false); say('Looking for eyes…');
  await analyse(s);
  if (mine === job) show(s);
}
$('#use').addEventListener('click', () => useArea(box));
$('#whole').addEventListener('click', () => useArea([0, 0, src.frames[0].width, src.frames[0].height]));
$('#cancel').addEventListener('click', () => dlg.close());

/* ---------- sampling ---------- */
const sampler = canvas(COLS, 160), sctx = sampler.getContext('2d', { willReadFrequently: true });
const soft = canvas(16, 16), softctx = soft.getContext('2d');
function placing(H) { // where the chosen area sits inside a W x H frame
  const [ax, ay, aw, ah] = src.area, k = Math.min(W / aw, H / ah);
  return { k, x: (W - aw * k) / 2, y: (H - ah * k) / 2, w: aw * k, h: ah * k };
}
function compose(img, H, rows, view, isMask) { // view = camera rectangle in frame pixels
  const [ax, ay, aw, ah] = src.area, p = placing(H), [vx, vy, vw, vh] = view;
  sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, COLS, rows);
  const sx = COLS / vw, sy = (H / PITCH) / vh;
  sctx.setTransform(sx, 0, 0, sy, -vx * sx, -vy * sy);
  if (isMask) sctx.drawImage(img, p.x, p.y, p.w, p.h);
  else if (p.w < W - 1 || p.h < H - 1) {
    soft.width = 16; soft.height = Math.max(1, Math.round(16 * H / W));
    const c = Math.max(soft.width / aw, soft.height / ah);
    softctx.drawImage(img, ax, ay, aw, ah, (soft.width - aw * c) / 2, (soft.height - ah * c) / 2, aw * c, ah * c);
    sctx.drawImage(soft, 0, 0, W, H);
    sctx.fillStyle = 'rgba(0,0,0,.62)'; sctx.fillRect(0, 0, W, H);
  }
  if (!isMask) sctx.drawImage(img, ax, ay, aw, ah, p.x, p.y, p.w, p.h);
  return sctx.getImageData(0, 0, COLS, rows).data;
}
let levels = null, cam = null, version = 0;
function autoLevels(data) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < data.length; i += 4) hist[(data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8]++;
  const n = data.length / 4; let lo = 0, hi = 255, a = 0;
  while (lo < 255 && (a += hist[lo]) < n * .02) lo++;
  a = 0;
  while (hi > 0 && (a += hist[hi]) < n * .02) hi--;
  return [lo, Math.max(hi, lo + 96)];
}
const BLINKS = [2.2, 5.3, 6.9, 7.15];
function sourceAt(t) {
  if (src.type === 'video') return src.frames[Math.floor(t * CLIP_FPS) % src.frames.length];
  if (!src.blink) return src.frames[0];
  let shut = 0;
  for (const b of BLINKS) shut = Math.max(shut, 1 - Math.abs(t - b) / .14);
  return src.blink[Math.round(clamp(shut) * 3)];
}
const duration = () => {
  if (!src) return 7;
  const extra = wishes.some(w => VISITORS.includes(w)) ? 2 : 0; // time for a visitor to arrive and stay
  return src.type === 'image' ? PHOTO_LEN + extra : src.len * Math.max(1, Math.ceil((8 + extra) / src.len));
};

/* ---------- drawing ---------- */
function demoCell(x, y, rows, t) { // a dot heart that beats, shown before any upload and while reading one
  const beat = 1 + (loading ? .16 : .05) * Math.max(0, Math.sin(t * (loading ? 8 : 5))) ** 3;
  const X = (x - COLS / 2) / (COLS * .36 * beat), Y = -(y - rows * .47) / (COLS * .36 * beat);
  const f = (X * X + Y * Y - 1) ** 3 - X * X * Y * Y * Y;
  return f < 0 ? clamp(1.05 - .5 * Math.hypot(X + .45, Y - .55)) : -1;
}
const rand = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const ramp = (c, v) => v < .66 ? mix(c[0], c[1], v / .66) : mix(c[1], c[2], (v - .66) / .34);
function paint(ctx, buckets) {
  for (const [col, d] of buckets) {
    ctx.fillStyle = `rgb(${col})`; ctx.beginPath();
    for (let i = 0; i < d.length; i += 3) { ctx.moveTo(d[i] + d[i + 2], d[i + 1]); ctx.arc(d[i], d[i + 1], d[i + 2], 0, 7); }
    ctx.fill();
  }
  buckets.clear();
}
const buckets = new Map();
function dot(x, y, r, col) {
  if (r < .4) return;
  const key = col.map(n => Math.min(255, Math.round(n / 12) * 12)).join(',');
  let list = buckets.get(key);
  if (!list) buckets.set(key, list = []);
  list.push(x, y, r);
}
const HEART = ['.#.#.', '#####', '#####', '.###.', '..#..'], PETAL = ['..#..', '.###.', '.###.', '..#..', '..#..'];
function drift(H, t, falling, col, keep) { // hearts rise for a face, petals fall for flowers
  for (let i = 0; i < 16; i++) {
    const speed = 110 + rand(i) * 150, size = 7 + rand(i + 40) * 6;
    const along = (rand(i + 7) * (H + 200) + t * speed) % (H + 200) - 100;
    const x = rand(i + 19) * W + Math.sin(t * 1.3 + i * 2.1) * 45, y = falling ? along : H - along;
    const turn = falling ? t * (1 + rand(i)) + i : 0, co = Math.cos(turn), si = Math.sin(turn);
    (falling ? PETAL : HEART).forEach((row, r) => [...row].forEach((ch, c) => {
      if (ch !== '#') return;
      const u = (c - 2) * size * 1.6, v = (r - 2) * size * 1.6, px = x + u * co - v * si, py = y + u * si + v * co;
      if (keep(px, py)) dot(px, py, size * .62, col);
    }));
  }
}
/* ---------- little extras ---------- */
const PAL = { g: [40, 220, 150], d: [20, 140, 120], r: [255, 60, 100], w: [225, 245, 255], k: [120, 120, 150], y: [255, 205, 40], o: [255, 140, 40], p: [200, 120, 255] };
const SPRITES = { // two wing positions each, facing left
  hummingbird: [
    ['.........ww....', '........www....', '.......www.....', '....ggwww......', '...gkgggg......', 'kkkkrrgggg.....', '....rrggggdd...', '.....wwggdddd..', '.......ww...ddd', '.............dd'],
    ['...............', '...............', '...............', '....gggg.......', '...gkgggg......', 'kkkkrrgwww.....', '....rrggwwwd...', '.....wwggwwwd..', '.......ww.wwddd', '.............dd']],
  bee: [
    ['...ww.ww.', '..wwwwww.', '...wwww..', '.yykyyky.', 'kyykyykyk', '.yykyyky.', '..yk.yk..'],
    ['.........', '.........', '..wwwwww.', '.yykyyky.', 'kyykyykyk', '.yykyyky.', '..yk.yk..']],
  butterfly: [
    ['oo.....oo', 'oyo...oyo', 'oyyo.oyyo', '.ooykyoo.', '..ookoo..', '.oyokoyo.', '.oo.k.oo.'],
    ['...o.o...', '..oy.yo..', '..oy.yo..', '...oko...', '...oko...', '..oykyo..', '...oko...']]
};
function sprite(ctx, kind, x, y, size, frame, flip, ax = 0, ay = 0) { // (ax, ay): the sprite cell that sits on (x, y)
  const art = SPRITES[kind][frame], cells = [];
  art.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== '.') cells.push([x + (c - ax) * size * (flip ? -1 : 1), y + (r - ay) * size, PAL[ch]]); }));
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); // dark rim so it reads on a bright picture
  for (const [px, py] of cells) { ctx.moveTo(px + size, py); ctx.arc(px, py, size, 0, 7); }
  ctx.fill();
  for (const [px, py, col] of cells) dot(px, py, size * .58, col);
  paint(ctx, buckets);
}
// where the eyes (or the chosen spot) end up once the camera has pulled back
const inFrame = ([x, y], p) => [p.x + (x - src.area[0]) * p.k, p.y + (y - src.area[1]) * p.k];
const toView = ([x, y]) => [(x - cam[0]) * W / cam[2], (y - cam[1]) * W / cam[2]];
function visitor(ctx, H, t, kind, n, spot) {
  const from = ($('#zoom').checked ? 4.6 : 1.8) + n * .5, q = ease(clamp((t - from) / 1.8));
  if (t < from) return;
  const left = spot[0] < W * .6, side = left ? 1 : -1; // come in from the roomier side, facing the spot
  const size = kind === 'hummingbird' ? 24 : kind === 'bee' ? 19 : 18;
  const [ax, ay] = kind === 'hummingbird' ? [0, 5] : kind === 'bee' ? [0, 4] : [4, 5];
  const bob = Math.sin(t * 6 + n) * 7 * (kind === 'butterfly' ? 1 - q * .7 : 1);
  const sip = q >= 1 && kind !== 'butterfly' ? Math.max(0, Math.sin(t * 3.2)) * size : 0;
  const x = spot[0] + side * ((1 - q) * W * .75 + (kind === 'butterfly' ? 0 : sip * .4 + size * .6));
  const y = spot[1] - (1 - q) * H * .22 + bob + Math.sin((1 - q) * 9) * 50 * (1 - q);
  const rate = kind === 'butterfly' ? (q < 1 ? 9 : 2.5) : 16;
  sprite(ctx, kind, x, y, size, Math.floor(t * rate) % 2, !left, ax, ay);
  if (sip) for (let i = 0; i < 3; i++) { // nectar travelling up the beak
    const k = (t * 1.6 + i / 3) % 1;
    dot(spot[0] + side * k * size * 3, spot[1] - Math.sin(k * Math.PI) * 8, 10 * (1 - k * .5), PAL.y);
  }
  paint(ctx, buckets);
}
function star(x, y, size, col) {
  if (size < 1) return;
  dot(x, y, size * .3, col);
  for (let i = 1; i <= 4; i++) for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) dot(x + u * i * size * .42, y + v * i * size * .42, size * .2 * (1 - i / 5), col);
}
function extras(ctx, H, t, place, tone) {
  const from = $('#zoom').checked ? 5.2 : 2;
  const spot = toView(inFrame(src.focus, place));
  if (wishes.includes('twinkle') && t > from) {
    const at = src.eyes ? src.eyes.map(p => toView(inFrame(p, place))) : [spot];
    at.forEach(([x, y], i) => { // a soft dark disc so the glint reads on pale skin
      const g = ctx.createRadialGradient(x + 12, y - 8, 0, x + 12, y - 8, 70);
      g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(x - 58, y - 78, 140, 140);
    });
    at.forEach(([x, y], i) => star(x + 12, y - 8, (52 + 44 * Math.sin((t - from) * 5 - i * .5)) * clamp((t - from) / .4), [255, 250, 220]));
  }
  if (wishes.includes('snow') && t > 1) for (let i = 0; i < 70; i++)
    dot((rand(i) * W + Math.sin(t + i) * 30 + W) % W, (rand(i + 3) * H + t * (70 + rand(i + 5) * 110)) % H, 3 + rand(i + 8) * 6, [235, 245, 255]);
  if (wishes.includes('hearts') && t > from) drift(H, t, false, tone, () => true);
  if (wishes.includes('petals') && t > from) drift(H, t, true, tone, () => true);
  if (wishes.includes('fireworks') && t > from) for (let b = 0; b < 4; b++) {
    const k = ((t - from) * .7 + b * .27) % 1, cx = (.15 + rand(b + 2) * .7) * W, cy = (.08 + rand(b + 6) * .28) * H;
    const col = [PAL.y, PAL.r, PAL.w, PAL.p][b];
    for (let i = 0; i < 34; i++) {
      const ang = i * .5236 + b, far = (i % 2 ? 300 : 190) * (1 - (1 - k) ** 3);
      dot(cx + Math.cos(ang) * far, cy + Math.sin(ang) * far + k * k * 70, 14 * (1 - k * .8), col);
    }
  }
  paint(ctx, buckets);
  if (opt('fx') === 'butterflies') for (let i = 0; i < 4; i++) { // a flutter across, above the message
    const k = (t - 2 - i * .7) / 5.5;
    if (k <= 0 || k >= 1) continue;
    const ltr = i % 2 === 0;
    sprite(ctx, 'butterfly', ltr ? k * (W + 240) - 120 : W + 120 - k * (W + 240),
      H * (.12 + .17 * i) + Math.sin(k * 14 + i) * 90, 14 + i % 2 * 4, Math.floor(t * 9 + i) % 2, false, 4, 3);
  }
  // with a face, visitors settle beside the head so they never cover the eyes
  const perch = src.face && src.span ? toView(inFrame([src.focus[0] + src.span * 1.7, src.focus[1] - src.span * .5], place)) : spot;
  wishes.filter(w => VISITORS.includes(w)).forEach((w, n) => visitor(ctx, H, t, w, n, [perch[0], perch[1] + n * 170]));
}

let words = null;
function wordDots(text, H) {
  const key = `${text}|${H}|${document.fonts.status}`;
  if (words && words.key === key) return words;
  const c = canvas(W, 600), g = c.getContext('2d', { willReadFrequently: true });
  let size = 116, lines;
  const wrap = () => {
    g.font = `800 ${size}px Doto, monospace`;
    const out = [''];
    for (const word of text.split(/\s+/)) {
      const cur = out[out.length - 1], next = cur ? `${cur} ${word}` : word;
      if (g.measureText(next).width <= W - 100) out[out.length - 1] = next; else if (cur) out.push(word); else out[0] = word;
    }
    return out;
  };
  for (lines = wrap(); size > 40 && (lines.length > 2 || lines.some(l => g.measureText(l).width > W - 100)); lines = wrap()) size -= 6;
  g.textAlign = 'center'; g.fillStyle = '#fff';
  const lh = size * 1.12, total = lines.length * lh, step = Math.max(4.5, size / 18);
  lines.forEach((l, i) => g.fillText(l, W / 2, size + i * lh));
  const d = g.getImageData(0, 0, W, 600).data, pts = [];
  for (let y = 0; y < Math.min(600, total + size * .4); y += step)
    for (let x = 0; x < W; x += step) if (d[(Math.round(y) * W + Math.round(x)) * 4 + 3] > 120) pts.push([x, H - total - 110 + y]);
  words = { key, pts, step, top: H - total - 130 };
  return words;
}
const bloom = canvas(135, 240), bctx = bloom.getContext('2d');
function glow(ctx, H) {
  if (bloom.height !== H / 8) bloom.height = H / 8;
  bctx.clearRect(0, 0, 135, H / 8);
  bctx.drawImage(ctx.canvas, 0, 0, 135, H / 8);
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = .5; ctx.drawImage(bloom, 0, 0, W, H);
  ctx.restore();
}
function render(ctx, H, t) {
  const name = opt('style'), st = STYLES[name], rows = Math.ceil(H / PITCH), len = duration(), zoom = $('#zoom').checked;
  ctx.fillStyle = st.bg; ctx.fillRect(0, 0, W, H);
  let data = null, mask = null, z = 1, fx = W / 2, fy = H * .45;
  let place = null;
  if (src && !loading) {
    if (sampler.height !== rows) sampler.height = rows;
    place = placing(H); const key = `${H}|${version}`;
    if (!levels || levels.key !== key) {
      const all = compose(src.frames[0], H, rows, [0, 0, W, H]);
      const a = Math.ceil(place.x / PITCH), b = Math.ceil(place.y / PITCH);
      const inner = sctx.getImageData(a, b, Math.max(1, Math.floor(place.w / PITCH)), Math.max(1, Math.floor(place.h / PITCH))).data;
      levels = { key, v: autoLevels(inner.length ? inner : all) };
    }
    // camera: hold close on the eyes, then pull back to the whole picture
    fx = place.x + (src.focus[0] - src.area[0]) * place.k; fy = place.y + (src.focus[1] - src.area[1]) * place.k;
    const close = src.span ? clamp(W / (src.span * place.k * 1.45), 1.5, 6) : 2.2;
    if (zoom) z = Math.pow(close, 1 - ease(clamp((t - 2.7) / 2.2)));
    const k = (z - 1) / (close - 1), w = W / z, h = H / z;
    const cx = clamp(W / 2 + (fx - W / 2) * k, w / 2, W - w / 2);
    const cy = clamp(H / 2 + (fy - H / 2) * k, h / 2, H - h / 2);
    cam = [cx - w / 2, cy - h / 2, w, h];
    data = compose(sourceAt(t), H, rows, cam);
    const m = src.masks[src.type === 'video' ? Math.floor(t * CLIP_FPS) % src.frames.length : 0];
    if (m) mask = compose(m, H, rows, cam, true);
    fx = (fx - cam[0]) * z; fy = (fy - cam[1]) * z;
  }
  let eyeAt = null; // the iris on screen: x, y, radius
  if (place && src.iris) {
    const [ex, ey] = toView(inFrame([src.iris.x, src.iris.y], place));
    eyeAt = [ex, ey, src.iris.r * 1.2 * place.k * W / cam[2]];
  }
  const breeze = src && src.type === 'image' && !src.face;
  // light on each cell, with local contrast so eyes and lips stay crisp
  const n = COLS * rows, lum = new Float32Array(n);
  if (data) {
    const [lo, hi] = levels.v;
    for (let i = 0; i < n; i++) lum[i] = clamp(((data[i * 4] * 54 + data[i * 4 + 1] * 183 + data[i * 4 + 2] * 19) / 256 - lo) / (hi - lo));
  }
  const plain = opt('fx') === 'none';
  const sweep = plain ? -999 : (t - 5) / 1.3 * (H + W) - 200; // one pass of light after the pull back
  const out = !plain && t > len - .55 ? ease(clamp((t - (len - .55)) / .55)) : 0;
  const front = new Uint8Array(n);
  for (let y = 0; y < rows; y++) {
    const lean = breeze ? Math.sin(t * 2.1 + y * .03) * 3.2 * z * Math.max(0, 1 - y / rows) ** 1.2 : 0;
    for (let x = 0; x < COLS; x++) {
      const i = y * COLS + x, j = y * COLS + clamp(Math.round(x + lean), 0, COLS - 1);
      let v, m, rgb = null;
      if (data) {
        m = mask ? mask[j * 4 + 3] / 255 : 1;
        const s = m > .5 ? j : i;
        const soft = (lum[s - (s % COLS > 1 ? 2 : 0)] + lum[s + (s % COLS < COLS - 2 ? 2 : 0)] + lum[s >= 2 * COLS ? s - 2 * COLS : s] + lum[s < n - 2 * COLS ? s + 2 * COLS : s]) / 4;
        v = clamp(lum[s] + (lum[s] - soft) * .9);
        v = (v * v * (3 - 2 * v) * .6 + v * .4) ** (src.iris ? 1.5 : 1.3);
        if (!st.c) { const R = data[s * 4], G = data[s * 4 + 1], B = data[s * 4 + 2], mean = (R + G + B) / 3, gain = (60 + 195 * v) / Math.max(mean, 30);
          rgb = [R, G, B].map(q => clamp((mean + (q - mean) * 1.35) * gain, 0, 255)); }
      } else { v = demoCell(x, y, rows, t); m = v < 0 ? 0 : 1; v = Math.max(v, 0); }
      if (eyeAt && data) { // inside the iris, stretch its own dim range so it reads as an eye, not a hole
        const d2 = Math.hypot((x + .5) * PITCH - eyeAt[0], (y + .5) * PITCH - eyeAt[1]) / eyeAt[2];
        const shut = Math.max(0, ...BLINKS.map(b => 1 - Math.abs(t - b) / .14));
        if (d2 < 1.2 && shut < .5) {
          const raw = (data[i * 4] * 54 + data[i * 4 + 1] * 183 + data[i * 4 + 2] * 19) / 65536;
          v = d2 < .38 ? 0 : d2 < 1 ? clamp(.28 + raw * 1.5) : .04;
          if (Math.hypot((x + .5) * PITCH - eyeAt[0] + eyeAt[2] * .35, (y + .5) * PITCH - eyeAt[1] + eyeAt[2] * .35) < Math.max(PITCH, eyeAt[2] * .17)) v = 1;
        }
      }
      let r, col;
      if (m > .5) {
        front[i] = 1;
        r = PITCH * (.1 + .44 * v); col = rgb || ramp((st.c || STYLES.rose.c), v);
        const rim = mask && x > 0 && x < COLS - 1 && y > 0 && (mask[(j - 1) * 4 + 3] < 128 || mask[(j + 1) * 4 + 3] < 128 || mask[(j - COLS) * 4 + 3] < 128);
        if (rim) { r = Math.max(r, PITCH * .34); col = mix(col, (st.c || STYLES.rose.c)[1], .75); }
      } else { // backdrop: small quiet dots that twinkle
        const tw = rand(i) > .965 ? .5 + .5 * Math.sin(t * 3 + i) : 0;
        r = PITCH * (.07 + .09 * v + .14 * tw); col = mix(st.back, [255, 255, 255], tw * .5);
      }
      const px = (x + .5) * PITCH, py = (y + .5) * PITCH;
      const shine = Math.max(0, 1 - Math.abs(px + py - sweep) / 130);
      if (shine && m > .5) { r *= 1 + .25 * shine; col = mix(col, [255, 255, 255], shine * .6); }
      // dots swirl in from the dark, eyes first; they scatter again before the loop
      const dist = Math.hypot(px - fx, py - fy), fxName = opt('fx');
      const delay = fxName === 'ripple' ? dist / H * 1.9 : fxName === 'stardust' ? rand(i + 3) * 1.6 : dist / H * .9 + rand(i + 3) * .35;
      let q = place && !plain ? ease(clamp((t - delay) / .9)) : 1;
      q *= 1 - out;
      if (fxName === 'ripple' && place) { // rings of light travelling out from the focus
        const wave = Math.max(0, 1 - Math.abs(dist - ((t * 620) % (H * 1.3))) / 90) * (t < 5 ? 1 : .35);
        r *= q * (1 + .7 * wave); col = mix(col, [255, 255, 255], wave * .45);
        const push = wave * 16 / (dist || 1);
        dot(px + (px - fx) * push, py + (py - fy) * push, r, col);
      } else if (fxName === 'stardust' && q < 1) { // falls from the sky and flashes as it lands
        if (q > 0) dot(px + (1 - q) * 90, py - (1 - q) * (500 + rand(i + 1) * 900), r * (.4 + .6 * q), mix(col, [255, 255, 255], (1 - q) * .8));
      } else if (q < 1) {
        const a = rand(i) * 6.283 + (1 - q) * 2.4, far = (150 + rand(i + 1) * 700) * (1 - q);
        dot(px + Math.cos(a) * far, py + Math.sin(a) * far, r * (.35 + .65 * q), col);
      } else dot(px, py, r, col);
    }
  }
  if (place && !plain && t > 4.6 && !out && !wishes.some(w => ['hearts', 'petals', 'snow'].includes(w))) drift(H, t, breeze, (st.c || STYLES.rose.c)[1], (px, py) =>
    px >= 0 && px < W && py >= 0 && py < H && !front[Math.floor(py / PITCH) * COLS + Math.floor(px / PITCH)]);
  paint(ctx, buckets);
  if (place && opt('fx') === 'stardust' && !out) for (let i = 0; i < 12; i++) if (t > 2.4)
    star(rand(i + 61) * W, rand(i + 83) * H * .8, 30 * Math.max(0, Math.sin(t * 2.6 + i * 1.7)), [255, 244, 210]);
  paint(ctx, buckets);
  drawNote(ctx, H, t, len, out, zoom);
  if (place && !out) extras(ctx, H, t, place, (st.c || STYLES.rose.c)[1]);
  glow(ctx, H);
}
function drawNote(ctx, H, t, len, out, zoom) {
  const text = $('#note').value.trim();
  if (!text) return;
  const from = zoom ? 4.9 : 2;
  if (t < from) return;
  const { pts, step, top } = wordDots(text, H);
  const g = ctx.createLinearGradient(0, top - 220, 0, H), a = clamp((t - from) / .8) * (1 - out);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.55, `rgba(0,0,0,${.86 * a})`);
  ctx.fillStyle = g; ctx.fillRect(0, top - 220, W, H - top + 220);
  pts.forEach(([x, y], i) => {
    const q = ease(clamp((t - from - rand(i) * .55 - x / W * .25) / .8)) * (1 - out);
    if (q <= 0) return;
    const sx = rand(i + 5) * W, sy = rand(i + 9) * H * .8;
    dot(sx + (x - sx) * q, sy + (y - sy) * q, step * .56 * (.5 + .5 * q), [255, 244, 240]);
  });
  paint(ctx, buckets);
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
function setButtons(on) { $('#save').disabled = $('#still').disabled = $('#area').disabled = !on; }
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
  render(c.getContext('2d'), H, duration() - .7);
  c.toBlob(b => { download(new File([b], 'dotblink.png', { type: 'image/png' })); say('Picture saved.'); });
});
$('#share').addEventListener('click', () => navigator.share({ files: [lastFile] }).catch(() => {}));

/* ---------- controls ---------- */
const changed = () => { lastFile = null; $('#share').hidden = true; start = performance.now(); };
$('#file').addEventListener('change', e => { load(e.target.files[0]); e.target.value = ''; });
let picked = 'swirl'; // tapping the chosen effect again turns effects off
document.querySelectorAll('#fx input').forEach(e => e.addEventListener('click', () => {
  if (picked === e.value) { e.checked = false; picked = 'none'; } else picked = e.value;
  changed();
}));
document.querySelectorAll('#styles input,#shapes input,#zoom').forEach(e => e.addEventListener('change', changed));
$('#wish').addEventListener('input', e => {
  const text = e.target.value.toLowerCase(), hits = WISHES.filter(w => w[1].test(text));
  wishes = hits.map(w => w[0]).slice(0, 3);
  $('#wishsay').textContent = !text.trim() ? 'Try: hummingbird, bee, butterfly, twinkle, hearts, petals, snow, fireworks.'
    : !hits.length ? "I can't do that one yet. Try: hummingbird, bee, butterfly, twinkle, hearts, petals, snow, fireworks."
    : `Adding ${hits.slice(0, 3).map(w => w[2]).join(' and ')}.${wishes.some(w => VISITORS.includes(w)) ? ' Tap the picture to choose where it lands.' : ''}`;
  changed();
});
$('#note').addEventListener('input', () => { lastFile = null; $('#share').hidden = true; });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!busy && !dlg.open) load(e.dataTransfer.files[0]); });
view.addEventListener('click', e => { // tap the picture to choose where the close-up starts
  if (!src || busy || !cam) return;
  const b = view.getBoundingClientRect(), p = placing(view.height), [ax, ay, aw, ah] = src.area;
  const fx = cam[0] + (e.clientX - b.left) / b.width * cam[2], fy = cam[1] + (e.clientY - b.top) / b.height * cam[3];
  src.focus = [clamp(ax + (fx - p.x) / p.k, ax, ax + aw), clamp(ay + (fy - p.y) / p.k, ay, ay + ah)];
  changed();
});
requestAnimationFrame(loop);
