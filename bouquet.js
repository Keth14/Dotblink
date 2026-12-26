'use strict';
const $ = s => document.querySelector(s);
const view = $('#view'), vctx = view.getContext('2d');
const W = 1080, H = 1920, LEN = 14, FPS = 30, D = .0115; // D = gap between dots
const glc = Object.assign(document.createElement('canvas'), { width: W, height: H });
const gl = glc.getContext('webgl', { antialias: false, preserveDrawingBuffer: true });
const opt = n => document.querySelector(`input[name=${n}]:checked`).value;
const say = t => { $('#status').textContent = t; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;

/* ---------- little vector kit ---------- */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / (Math.hypot(...a) || 1));
const mix = (a, b, k) => add(a, mul(sub(b, a), clamp(k)));
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/* ---------- points ---------- */
let data;
function point(p, n, c, birth, wing = 0) { data.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], birth, wing, rnd()); }
// Sample a surface f(u,v) evenly enough that no holes show.
function surface(f, col, birth, gap = D) {
  const span = g => { let s = 0, last = g(0); for (let i = 1; i <= 8; i++) { const q = g(i / 8); s += Math.hypot(...sub(q, last)); last = q; } return s; };
  const nu = Math.ceil(Math.max(span(t => f(t, .5)), span(t => f(t, .15))) / gap) + 1;
  const nv = Math.ceil(Math.max(span(t => f(.5, t)), span(t => f(.95, t))) / gap) + 1;
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = i / nu, v = j / nv, p = f(u, v);
    const n = norm(cross(sub(f(u + .004, v), p), sub(f(u, v + .004), p)));
    point(p, n, col(u, v), birth(p));
  }
}
const frame = (axis, spin) => {
  const a = norm(axis), x = norm(cross(a, Math.abs(a[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), z = cross(a, x);
  const x2 = add(mul(x, Math.cos(spin)), mul(z, Math.sin(spin)));
  return { a, x: x2, z: cross(a, x2) };
};
const place = (o, F, r, ang, h) => add(o, add(add(mul(F.x, r * Math.cos(ang)), mul(F.z, r * Math.sin(ang))), mul(F.a, h)));

/* ---------- flowers ---------- */
function rose(o, F, size, [deep, mid, pale], birth) {
  const petals = 17;
  for (let k = 0; k < petals; k++) {
    const q = k / (petals - 1), ang = k * 2.39996, wide = 1.5 + q * .5;
    surface((s, u) => {
      const side = (u - .5) * 2, round = Math.sqrt(Math.max(0, 1 - .55 * side * side));
      const r = size * (.1 + .9 * q) * (.35 + .65 * Math.sin(s * 1.45)) + size * .2 * q * q * s ** 6;
      const h = size * (.95 - .55 * q) * s * round - size * .34 * q * q * s ** 5 + size * .16 * (1 - q);
      return place(o, F, r, ang + side * wide / 2 * (.45 + .55 * Math.sin(Math.min(1, s * 1.25) * 1.57)), h);
    }, (s) => mix(mix(deep, mid, s * 1.5 + q * .3), pale, (s - .72) * 3 * (.45 + q * .6)), birth);
  }
}
function lily(o, F, size, [deep, mid, pale], birth) {
  for (let k = 0; k < 6; k++) {
    const inner = k % 2, ang = k * Math.PI / 3 + (rnd() - .5) * .16, len = size * (inner ? 1.55 : 1.7) * (.94 + rnd() * .12), wid = size * (inner ? .46 : .31);
    const spots = Array.from({ length: 46 }, () => [.1 + rnd() * .48, (rnd() - .5) * 1.15, .035 + rnd() * .05]);
    const curl = .68 + rnd() * .14, phase = rnd() * 6;
    surface((t, u) => {
      const v = (u - .5) * 2, w = wid * Math.sin(Math.PI * Math.min(.999, t) ** .72) ** .9;
      const r = len * (.78 * Math.sin(t * 1.34) + .03 * t);
      const ruffle = .028 * size / .3 * Math.sin(t * 34 + phase + v * 2) * Math.abs(v) ** 3 * Math.sin(Math.PI * t);
      const groove = -wid * .16 * Math.exp(-((v * 5) ** 2)) * Math.sin(Math.PI * t);
      const h = len * (.82 * t - curl * t ** 3) + w * .36 * v * v + groove + ruffle + (inner ? .025 : 0);
      return place(o, F, r, ang + (w * v) / Math.max(r, size * .2), h);
    }, (t, u) => {
      const v = (u - .5) * 2, av = Math.abs(v);
      let c = mix(pale, mid, 1.7 - av * 1.75 - Math.max(0, t - .55) * 1.8);
      c = mix(c, deep, (1 - av * 3.2) * (1.15 - t * .9));
      c = mul(c, 1 - .11 * Math.max(0, Math.sin(v * 31 + t * 3)) * (1 - t)); // veins
      for (const [st, sv, sr] of spots) if (Math.hypot((t - st) * 3.4, v - sv) < sr) c = deep;
      c = mix(c, rgb('#d9e58c'), (.24 - t) * 5 * (1 - av));
      return mix(c, rgb('#fffaf6'), (av - .86) * 6);
    }, birth, D * .85);
  }
  for (let k = 0; k < 7; k++) {
    const ang = k * .9 + .4, pistil = k === 6, len = size * (pistil ? 1.35 : 1 + rnd() * .25), tip = [];
    surface((t, u) => {
      const r = pistil ? len * .2 * t * t : len * .62 * t * t, h = len * (.98 * t - .12 * t * t);
      const p = place(o, F, r, ang, h), a = u * 6.283;
      if (t > .99) tip[0] = p;
      return add(p, add(mul(F.x, .006 * Math.cos(a)), mul(F.z, .006 * Math.sin(a))));
    }, t => mix(rgb('#a9c25e'), rgb(pistil ? '#b7a45e' : '#f3d9c4'), t), birth);
    if (pistil) blob(tip[0], .022, rgb('#8d2c4c'), birth);
    else { // anthers are little bars lying across the filament
      const side = add(mul(F.x, Math.cos(ang + 1.57)), mul(F.z, Math.sin(ang + 1.57)));
      for (let i = -4; i <= 4; i++) blob(add(tip[0], mul(side, i * .007)), .011 - Math.abs(i) * .0008, i % 2 ? rgb('#a8461a') : rgb('#7e2f16'), birth);
    }
  }
}
function tulip(o, F, size, [deep, mid, pale], birth) {
  const open = .5 + rnd() * .22, tall = size * (1.55 + rnd() * .2);
  for (let k = 0; k < 6; k++) {
    const inner = k % 2, ang = k * Math.PI / 3 + .3 + (rnd() - .5) * .12;
    surface((t, u) => {
      const v = (u - .5) * 2;
      // egg shaped cup: fat low down, petals leaning back in at the top
      const belly = Math.sin(Math.min(1, t * 1.55) * 1.5708) ** .65 * (1 - (1 - open) * Math.max(0, t - .5) ** 2 * 2.6);
      const r = size * (inner ? .56 : .66) * belly * (1 - .07 * v * v);
      const half = .86 * Math.sqrt(Math.max(.012, 1 - Math.max(0, (t - .5) / .5) ** 2.2));
      const h = tall * (inner ? 1.03 : .97) * t * (1 - .1 * v * v * t * t);
      return place(o, F, r + size * .025 * Math.exp(-((v * 4) ** 2)) * t + size * .05 * t ** 8, ang + v * half, h);
    }, (t, u) => {
      const v = Math.abs(u - .5) * 2;
      let c = mix(deep, mid, t * 1.5);
      c = mix(c, pale, (t - .45) * 1.1 + (v - .55) * 1.3);
      c = mul(c, 1 - .13 * Math.max(0, Math.sin(u * 55)) * (.3 + t * .7) - (inner ? .06 : 0));
      return mix(c, mix(mid, pale, .5), (v - .88) * 6);
    }, birth, D * .85);
  }
  surface((t, u) => { const a = u * 6.283; return place(o, F, size * .09, a, -size * .9 * (1 - t)); }, () => rgb('#4f7d3c'), birth);
}
function blob(o, r, col, birth, count) {
  const n = count || Math.ceil(12.6 * r * r / (D * D) * .8);
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + .5) / n, q = Math.sqrt(1 - y * y), a = i * 2.39996, d = [q * Math.cos(a), y, q * Math.sin(a)];
    point(add(o, mul(d, r)), d, col, birth(o));
  }
}
function leaf(o, dir, len, birth) {
  const F = frame(dir, rnd() * 6.283);
  surface((t, u) => {
    const v = (u - .5) * 2, w = len * .24 * Math.sin(Math.PI * Math.min(.999, t) ** .8);
    return add(o, add(add(mul(F.a, len * t), mul(F.x, w * v)), mul(F.z, len * (.18 * t * t) + w * .4 * v * v)));
  }, (t, u) => mix(rgb('#1f4a2c'), rgb('#6e9a4f'), t * .7 + (Math.abs(u - .5) < .03 ? .5 : 0)), birth, D * 1.15);
}

/* ---------- wrap, ribbon, butterflies ---------- */
const WRAPS = { blush: ['#c96f8c', '#f4bccb', '#fff0f2'], ivory: ['#b9a488', '#eee0c6', '#8c2f4c'], night: ['#15173a', '#38397a', '#f0c46a'] };
const BLOOMS = [['#c2185b', '#ff6f9f', '#ffd9c2'], ['#7d0f36', '#d63a6c', '#ffe3ea'], ['#8a1c3c', '#e86f8e', '#ffd3d6'], ['#b0566a', '#eaa7a4', '#fff0e4'], ['#6e0a2a', '#b41f4e', '#f47c99']];
const SKINS = { lily: [1, 2], rose: [2, 3, 4], tulip: [0, 1, 3] };
function paper(colors, birth) {
  const [deep, light] = colors.map(rgb);
  [[0, 1.3, 1], [.62, 1.19, .9]].forEach(([turn, mouth, high], layer) => {
    surface((u, s) => {
      const a = u * 6.283, corner = Math.abs(((a / 6.283 * 5 + turn * 2) % 1) - .5) * 2;
      const fold = 1 + .05 * Math.sin(a * 11 + layer * 2 + s * 2) + .025 * Math.sin(a * 27);
      const r = (.17 + (mouth - .17) * s ** .92) * fold;
      const y = -1.35 + s * (1.75 * high + .5 * (1 - corner) ** 1.6 * s ** 2 - .34 * Math.max(0, Math.cos(a - 1.5708)) * s);
      return [r * Math.cos(a), y, r * Math.sin(a) * .82];
    }, (u, s) => {
      const c = mix(deep, light, .25 + s * .7 + .1 * Math.sin(u * 190) + layer * .12);
      return s > .975 ? rgb(colors[2]) : c;
    }, birth, D * .88);
  });
  surface((u, s) => { // skirt under the tie
    const a = u * 6.283, r = (.18 + .45 * s ** .8) * (1 + .13 * Math.sin(a * 12) * s);
    return [r * Math.cos(a), -1.35 - .55 * s, r * Math.sin(a) * .82];
  }, (u, s) => mix(deep, light, .4 + s * .5 + .15 * Math.sin(u * 75)), birth);
}
function bow(color, birth) {
  const base = rgb(color), o = [0, -1.34, .2];
  const band = (f, w) => surface((t, u) => { const p = f(t); return add(p, [0, (u - .5) * w, 0]); }, t => mix(mul(base, .78), base, Math.sin(t * 9) * .5 + .6), birth);
  for (const side of [-1, 1]) {
    band(t => { const a = t * 6.283; return add(o, [side * .3 * (1 - Math.cos(a)), .13 * Math.sin(a) + side * .02, .07 * Math.sin(a * .5)]); }, .13);
    band(t => add(o, [side * (.05 + .3 * t + .05 * Math.sin(t * 6)), -.66 * t, .08 + .2 * Math.sin(t * 2.4)]), .1);
  }
  band(t => { const a = t * 6.283; return [.2 * Math.cos(a), -1.34, .17 * Math.sin(a)]; }, .14);
  blob(o, .08, base, birth);
}
function butterfly(id) { // wings are stored flat around the origin; the shader flies and flaps them
  const col = [rgb('#0d2a7a'), rgb('#2f86f0'), rgb('#bfe6ff')];
  for (const side of [-1, 1]) for (const [ang, len, wid] of [[.62, .27, .16], [-.66, .18, .13]]) {
    const step = D * .85;
    for (let a = 0; a <= len; a += step) for (let b = -wid / 2; b <= wid / 2; b += step) {
      const t = a / len, edge = Math.abs(b) / (wid / 2 * Math.sin(Math.PI * Math.min(.98, .12 + t * .86)) || .001);
      if (edge > 1) continue;
      const x = a * Math.cos(ang) - b * Math.sin(ang), z = -(a * Math.sin(ang) + b * Math.cos(ang));
      let c = edge > .8 || t > .88 ? col[0] : mix(col[1], col[2], (1 - t) * .9 - edge * .3);
      if ((edge > .82 || t > .9) && rnd() > .9) c = [1, 1, 1];
      point([side * x, 0, z], [0, 1, 0], c, 0, id + (side > 0 ? .25 : .75));
    }
  }
  for (let i = 0; i < 16; i++) point([0, 0, -.09 + i * .011], [0, 1, 0], [.06, .05, .12], 0, id + .5);
}

/* ---------- the bouquet ---------- */
let count = 0, focus = [0, .7, 1];
function build() {
  seed = 7; data = [];
  const pick = opt('flowers'), wrap = WRAPS[opt('wrap')];
  const birth = p => clamp((p[1] + 1.95) / 3.9); // grows from the bottom up
  paper(wrap, birth);
  bow(opt('wrap') === 'night' ? '#f0c46a' : opt('wrap') === 'ivory' ? '#8c2f4c' : '#fff1f4', birth);
  const hub = [0, -.05, 0], total = pick === 'tulip' ? 19 : 21, spots = [];
  for (let i = 0; i < total; i++) {
    const q = i ? (i + .3) / total : 0, tilt = Math.sqrt(q) * 1.22, a = i * 2.39996 + 1.57;
    const dir = norm([Math.sin(tilt) * Math.cos(a), Math.cos(tilt) * .72 + .1, Math.sin(tilt) * Math.sin(a) * .9 + .22]);
    spots.push({ dir, pos: add(hub, [dir[0] * 1.08, dir[1] * 1.18 + .12, dir[2] * .9]), i });
  }
  const front = spots.reduce((a, b) => (b.pos[2] + b.pos[1] * .35 > a.pos[2] + a.pos[1] * .35 ? b : a));
  focus = add(front.pos, mul(front.dir, .12));
  for (const s of spots) {
    const kind = pick === 'mix' ? (s === front || s.i % 3 === 1 ? 'lily' : 'rose') : pick;
    const skin = BLOOMS[SKINS[kind][s.i % SKINS[kind].length]].map(rgb);
    const axis = norm(add(s.dir, [0, .12, .2])), F = frame(axis, rnd() * 6.283);
    if (kind === 'lily') lily(add(s.pos, mul(axis, .02)), F, .3 + rnd() * .025, skin, birth);
    else if (kind === 'rose') rose(add(s.pos, mul(axis, -.04)), F, .29 + rnd() * .04, skin, birth);
    else tulip(add(s.pos, mul(axis, -.2)), F, .3 + rnd() * .025, skin, birth);
  }
  for (let i = 0; i < 70; i++) { // leaves and tiny white buds fill the gaps
    const a = rnd() * 6.283, t = .2 + rnd() * 1.25, dir = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
    const at = add(hub, [dir[0] * .72, dir[1] * .8, dir[2] * .6]);
    if (i < 30) leaf(at, norm(add(dir, [0, .1, 0])), .42 + rnd() * .2, birth);
    else for (let k = 0; k < 6; k++) blob(add(at, [dir[0] * .3 + (rnd() - .5) * .18, dir[1] * .3 + (rnd() - .5) * .18, dir[2] * .3 + (rnd() - .5) * .18]), .017, rgb('#fdf3ea'), birth);
  }
  butterfly(1); butterfly(2); butterfly(3);
  const arr = new Float32Array(data); count = arr.length / 12; data = null;
  gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
}

/* ---------- drawing ---------- */
const VS = `
attribute vec3 p, n, c; attribute vec3 m;
uniform float time, yaw, zoom, pitch; uniform vec3 look;
varying vec3 col;
vec3 spin(vec3 v){ float s=sin(yaw), k=cos(yaw); v=vec3(k*v.x+s*v.z, v.y, k*v.z-s*v.x);
  s=sin(pitch); k=cos(pitch); return vec3(v.x, k*v.y-s*v.z, s*v.y+k*v.z); }
void main(){
  float birth=m.x, wing=m.y, r=m.z; vec3 q=p, nn=n; float grow;
  if(wing>0.5){
    float id=floor(wing), side=fract(wing)<0.5?1.0:(fract(wing)>0.6?-1.0:0.0);
    float flap=sin(time*13.0+id*2.0)*0.95+0.2;
    q=vec3(p.x*cos(flap), abs(p.x)*sin(flap), p.z);
    float a=time*(0.42+0.09*id)+id*2.3, rad=1.15+0.18*sin(time*0.7+id);
    vec3 at=vec3(cos(a)*rad, 0.75+0.62*sin(time*0.53*id+id*1.7), sin(a)*rad*0.8+0.25);
    float h=-a; q=vec3(cos(h)*q.x-sin(h)*q.z, q.y+q.z*0.35, sin(h)*q.x+cos(h)*q.z);
    q+=at; grow=clamp((time-0.2*id)/1.2,0.0,1.0); birth=0.0;
  } else {
    float start=0.35+birth*3.4+r*0.45; grow=clamp((time-start)/0.9,0.0,1.0);
    float e=1.0-pow(1.0-grow,3.0);
    float a=r*40.0+(1.0-e)*5.0;
    vec3 from=vec3(-2.2+cos(a)*0.5, p.y*0.4-0.6+sin(a*1.7)*0.5, sin(a)*0.8);
    q=mix(from,p,e);
    q+=nn*0.006*sin(time*2.0+p.x*7.0+p.y*5.0)*e;
  }
  float out_=smoothstep(12.9,14.0,time);
  q+=vec3(sin(r*91.0), cos(r*47.0)+0.6, sin(r*133.0))*out_*out_*(0.4+r);
  vec3 v=spin(q-look), sn=spin(nn);
  float depth=5.6-v.z*1.0;
  float persp=5.6/depth*zoom;
  gl_Position=vec4(v.x*persp/1.5, v.y*persp/2.6667+0.04, clamp(-v.z/8.0,-1.0,1.0), 1.0);
  float dif=abs(dot(sn, normalize(vec3(-0.45,0.55,0.7))));
  float inside=wing>0.5?1.0:mix(0.6,1.08,clamp((length(p-vec3(0.0,0.2,0.0))-0.45)/1.0,0.0,1.0));
  col=c*(0.5+0.62*dif)*inside + pow(dif,9.0)*0.14;
  if(wing<0.5 && grow<1.0) col=mix(vec3(1.0,0.78,0.86), col, grow);
  if(r>0.996) col+=0.5*max(0.0,sin(time*5.0+r*900.0));
  float dot_=${(D * 1.6 * 360).toFixed(2)}*persp;
  gl_PointSize=grow<=0.0 ? 0.0 : dot_*(0.45+0.55*grow)*(1.0-out_*0.6);
}`;
const FS = `precision mediump float; varying vec3 col;
void main(){ vec2 d=gl_PointCoord-0.5; float l=dot(d,d); if(l>0.25) discard; gl_FragColor=vec4(col*(1.08-l*1.1),1.0); }`;
function setup() {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  build();
  [['p', 0], ['n', 3], ['c', 6], ['m', 9]].forEach(([name, at]) => {
    const i = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, at * 4);
  });
  gl.enable(gl.DEPTH_TEST); gl.viewport(0, 0, W, H); gl.clearColor(.024, .008, .02, 1);
  return Object.fromEntries(['time', 'yaw', 'zoom', 'pitch', 'look'].map(n => [n, gl.getUniformLocation(prog, n)]));
}
function render(ctx, t) {
  // hold on the whole bouquet, dive into the blooms, come back out
  const dive = ease(clamp((t - 5.2) / 2.3)) * (1 - ease(clamp((t - 9.3) / 2)));
  gl.uniform1f(U.time, t);
  gl.uniform1f(U.zoom, 1 + 1.75 * dive);
  gl.uniform1f(U.yaw, .55 * Math.sin(t * .62 - 1.2) * (1 - .7 * dive) + .12 * Math.sin(t * 1.1) * dive);
  gl.uniform1f(U.pitch, .12 + .2 * dive);
  gl.uniform3fv(U.look, mix([0, -.08, 0], focus, dive));
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.drawArrays(gl.POINTS, 0, count);
  ctx.drawImage(glc, 0, 0);
  drawLine(ctx, t);
}
function drawLine(ctx, t) {
  const text = $('#note').value.trim();
  const a = clamp((t - 10.6) / .5) * (1 - clamp((t - 13.2) / .7));
  if (!text || !a) return;
  ctx.save(); ctx.font = '800 80px Doto, monospace'; ctx.textAlign = 'center';
  const lines = [''];
  for (const word of text.split(/\s+/)) {
    const cur = lines[lines.length - 1], next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width <= W - 120 || !cur) lines[lines.length - 1] = next; else lines.push(word);
  }
  const shown = Math.floor(clamp((t - 10.6) / 1.4) * text.length);
  const top = H - 170 - (lines.length - 1) * 96 - 220, shade = ctx.createLinearGradient(0, top, 0, H);
  shade.addColorStop(0, 'rgba(6,2,5,0)'); shade.addColorStop(.6, 'rgba(6,2,5,.9)');
  ctx.globalAlpha = a; ctx.fillStyle = shade; ctx.fillRect(0, top, W, H - top);
  ctx.globalAlpha = a; ctx.fillStyle = '#fff3f6'; ctx.shadowColor = '#ff3d7f'; ctx.shadowBlur = 24;
  let used = 0;
  lines.forEach((l, i) => {
    const part = l.slice(0, Math.max(0, shown - used)); used += l.length + 1;
    ctx.textAlign = 'left';
    ctx.fillText(part, W / 2 - Math.min(W - 80, ctx.measureText(l).width) / 2, H - 170 - (lines.length - 1 - i) * 96, W - 80);
  });
  ctx.restore();
}

/* ---------- your own song ---------- */
let song = null; const player = new Audio();
async function loadSong(file) {
  if (!file) return;
  if (file.size > 40e6) return say('That song file is over 40 MB.');
  try {
    const ac = new AudioContext(), full = await ac.decodeAudioData(await file.arrayBuffer());
    ac.close();
    const rate = full.sampleRate, n = Math.round(LEN * rate), pcm = [0, 1].map(ch => {
      const out = new Float32Array(n), from = full.getChannelData(Math.min(ch, full.numberOfChannels - 1));
      for (let i = 0; i < Math.min(n, from.length); i++) out[i] = from[i] * Math.min(1, i / (rate * .4), (Math.min(n, from.length) - i) / (rate * 1.5));
      return out;
    });
    song = { pcm, rate };
    URL.revokeObjectURL(player.src); player.src = URL.createObjectURL(file);
    restart(); play(); say('Song added. The first 14 seconds are used.');
  } catch (e) { console.warn(e); say('Could not read that song. Try an MP3 or M4A.'); }
}
function play() { if (player.src) { player.currentTime = 0; player.play().catch(() => {}); } }
async function audioConfig() {
  if (!song || !('AudioEncoder' in window)) return null;
  for (const [codec, kind] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
    const c = { codec, sampleRate: song.rate, numberOfChannels: 2, bitrate: 128000 };
    if ((await AudioEncoder.isConfigSupported(c)).supported) return { ...c, kind };
  }
  return null;
}
async function addSound(muxer, config) {
  let failed = null;
  const enc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: e => { failed = e; } });
  enc.configure(config);
  const { pcm, rate } = song, step = 4096;
  for (let i = 0; i < pcm[0].length; i += step) {
    const n = Math.min(step, pcm[0].length - i), block = new Float32Array(n * 2);
    block.set(pcm[0].subarray(i, i + n)); block.set(pcm[1].subarray(i, i + n), n);
    const a = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / rate * 1e6), data: block });
    enc.encode(a); a.close();
  }
  await enc.flush(); enc.close();
  if (failed) throw failed;
}

/* ---------- page ---------- */
let U = null, start = 0, busy = false, lastFile = null, soundNote = '', lap = 0;
const restart = () => { start = performance.now(); lastFile = null; $('#share').hidden = true; };
function readLink() {
  const q = new URLSearchParams(location.hash.slice(1));
  for (const [key, name] of [['f', 'flowers'], ['w', 'wrap']]) {
    const el = [...document.querySelectorAll(`input[name=${name}]`)].find(e => e.value === q.get(key));
    if (el) el.checked = true;
  }
  $('#note').value = (q.get('m') || '').slice(0, 60);
}
function loop(now) {
  if (!busy) {
    const s = Math.max(0, now - start) / 1000, round = Math.floor(s / LEN);
    if (round !== lap) { lap = round; play(); }
    render(vctx, s % LEN);
  }
  requestAnimationFrame(loop);
}
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function mp4(c, ctx) {
  if (!('VideoEncoder' in window)) return null;
  const base = { width: W, height: H, bitrate: 8e6, framerate: FPS };
  let config = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42002a'])
    if ((await VideoEncoder.isConfigSupported({ ...base, codec })).supported) { config = { ...base, codec }; break; }
  if (!config) return null;
  const sound = await audioConfig();
  const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H }, fastStart: 'in-memory',
    ...(sound && { audio: { codec: sound.kind, numberOfChannels: 2, sampleRate: song.rate } }) });
  let failed = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { failed = e; } });
  enc.configure(config);
  for (let i = 0; i < LEN * FPS && !failed; i++) {
    render(ctx, i / FPS);
    const f = new VideoFrame(c, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(f, { keyFrame: i % 60 === 0 }); f.close();
    while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
    if (i % 6 === 0) { say(`Making your video ${Math.round(i / (LEN * FPS) * 100)}%`); await new Promise(r => setTimeout(r)); }
  }
  if (failed) throw failed;
  await enc.flush(); enc.close();
  if (sound) await addSound(muxer, sound);
  muxer.finalize();
  soundNote = !song ? '' : !sound ? ' This browser could not add the song.' : sound.kind === 'opus' ? ' The sound may not play on some phones; check it before sending.' : '';
  return new File([muxer.target.buffer], 'bouquet.mp4', { type: 'video/mp4' });
}
async function record(c, ctx) { // browsers without an H.264 encoder record in real time
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('no recorder');
  render(ctx, 0);
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start();
  const t0 = performance.now();
  await new Promise(done => (function step() {
    const t = (performance.now() - t0) / 1000;
    if (t >= LEN) return done();
    render(ctx, t); say(`Recording ${Math.round(t / LEN * 100)}% — keep this tab open`); requestAnimationFrame(step);
  })());
  rec.stop(); await stopped;
  const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
  return new File(parts, `bouquet.${ext}`, { type: `video/${ext}` });
}
const lock = on => { busy = on; document.querySelectorAll('.panel input,.panel button').forEach(e => { e.disabled = on; }); };
$('#save').addEventListener('click', async () => {
  lock(true); player.pause(); soundNote = song ? ' The song could not be added in this browser.' : '';
  try {
    await document.fonts.load('800 80px Doto');
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), ctx = c.getContext('2d');
    lastFile = await mp4(c, ctx).catch(e => { console.warn(e); return null; }) || await record(c, ctx);
    download(lastFile);
    $('#share').hidden = !navigator.canShare?.({ files: [lastFile] });
    say('Saved to your downloads.' + soundNote);
  } catch (e) { console.error(e); say('This browser could not make the video. Try Chrome.'); }
  lock(false); start = performance.now(); play();
});
$('#still').addEventListener('click', () => {
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
  render(c.getContext('2d'), 12.4);
  c.toBlob(b => { download(new File([b], 'bouquet.png', { type: 'image/png' })); say('Picture saved.'); });
});
$('#share').addEventListener('click', () => navigator.share({ files: [lastFile] }).catch(() => {}));
$('#link').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#${new URLSearchParams({ f: opt('flowers'), w: opt('wrap'), m: $('#note').value.trim() })}`;
  try { await navigator.clipboard.writeText(url); say('Link copied. Send it to them.'); }
  catch { history.replaceState(null, '', url); say('Copy the address bar and send it.'); }
});
document.querySelectorAll('.panel input[type=radio]').forEach(e => e.addEventListener('change', () => { build(); restart(); }));
$('#note').addEventListener('input', () => { lastFile = null; $('#share').hidden = true; });
view.addEventListener('click', () => { if (!busy) { restart(); play(); } });
$('#song').addEventListener('change', e => { loadSong(e.target.files[0]); e.target.value = ''; });
addEventListener('hashchange', () => { readLink(); build(); restart(); });
try {
  if (!gl) throw new Error('no webgl');
  readLink(); U = setup(); start = performance.now(); requestAnimationFrame(loop);
} catch (e) {
  console.error(e); say('This browser cannot draw the 3D bouquet. Try Chrome or Safari.');
  document.querySelectorAll('.panel button').forEach(b => { b.disabled = true; });
}
