// Solmere Vale — an original open-world adventure in one file.
// Hand-rolled WebGL low-poly renderer: merged static geometry for the valley,
// primitive-drawn characters/vehicles, dynamic day-night + weather, quests,
// NPCs, horse riding, sailing, minimap and a full map. No assets, no network.

const canvas = document.getElementById('game');
const gl = canvas.getContext('webgl', { antialias: true });
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';

// ---------- math ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
function mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
function persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; }
function lookAt(e, c, up) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2]; let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx; l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const o = new Float32Array(16);
  o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
  o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1;
  return o;
}
function compose(x, y, z, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const cy = Math.cos(ry), sy2 = Math.sin(ry), cx = Math.cos(rx), sx2 = Math.sin(rx), cz = Math.cos(rz), sz2 = Math.sin(rz);
  const o = new Float32Array(16);
  o[0] = (cy * cz + sy2 * sx2 * sz2) * sx; o[1] = (cx * sz2) * sx; o[2] = (-sy2 * cz + cy * sx2 * sz2) * sx;
  o[4] = (-cy * sz2 + sy2 * sx2 * cz) * sy; o[5] = (cx * cz) * sy; o[6] = (sy2 * sz2 + cy * sx2 * cz) * sy;
  o[8] = (sy2 * cx) * sz; o[9] = (-sx2) * sz; o[10] = (cy * cx) * sz;
  o[12] = x; o[13] = y; o[14] = z; o[15] = 1; return o;
}
let seed = 1234567;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const rr = (a, b) => a + rnd() * (b - a);
const hex = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ---------- world layout ----------
const WORLD = 215, WATER_Y = 1.15;
const VILLAGE = { x: 0, z: 34 }, WINDMILL = { x: 42, z: -6 }, LIGHTHOUSE = { x: 152, z: 118 },
  CASTLE = { x: -122, z: -112 }, STONES = { x: 66, z: 116 }, LAKE = { x: -96, z: 96 }, DOCK = { x: -66, z: 96 };
const ROADS = [
  [[0, 34], [20, 8], [42, -6], [70, -40], [104, -84]],
  [[0, 34], [34, 62], [66, 116], [104, 124], [152, 118]],
  [[0, 34], [-34, 58], [-66, 96]],
  [[0, 34], [-40, -6], [-84, -62], [-122, -112]],
  [[0, 34], [6, 84], [20, 140], [52, 176]],
];
function roadDist(x, z) {
  let m = 1e9;
  for (const path of ROADS) for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1);
    m = Math.min(m, dist2(x, z, ax + dx * t, az + dz * t));
  }
  return m;
}
function gauss(x, z, cx, cz, r, h) { const d2 = ((x - cx) ** 2 + (z - cz) ** 2) / (r * r); return h * Math.exp(-d2); }
function heightAt(x, z) {
  const d = Math.hypot(x / 1.12, z) / WORLD;
  let h = 13 * (1 - d * d) - 4 * d;
  h += 2.6 * Math.sin(x * 0.021 + 1.7) * Math.cos(z * 0.019 - 0.6);
  h += 1.5 * Math.sin(x * 0.055) * Math.sin(z * 0.047 + 2.1);
  h += gauss(x, z, 126, -122, 62, 40) + gauss(x, z, 66, -152, 52, 27) + gauss(x, z, 168, -52, 46, 22);
  h += gauss(x, z, CASTLE.x, CASTLE.z, 58, 19);
  h += gauss(x, z, LIGHTHOUSE.x, LIGHTHOUSE.z, 34, 9);
  h -= gauss(x, z, LAKE.x, LAKE.z, 40, 13);
  const dv = dist2(x, z, VILLAGE.x, VILLAGE.z);
  if (dv < 52) h = lerp(5.2, h, clamp((dv - 30) / 22, 0, 1));
  const dc = dist2(x, z, CASTLE.x, CASTLE.z);
  if (dc < 30) h = lerp(24.5, h, clamp((dc - 17) / 13, 0, 1));
  const dl = dist2(x, z, LIGHTHOUSE.x, LIGHTHOUSE.z);
  if (dl < 22) h = lerp(8.6, h, clamp((dl - 11) / 11, 0, 1));
  const rd = roadDist(x, z);
  if (rd < 7 && h > WATER_Y + 0.4) h = lerp(h, Math.round(h * 2) / 2, (1 - rd / 7) * 0.45);
  return h;
}

// ---------- shaders ----------
const VS = `attribute vec3 p; attribute vec3 n; attribute vec3 c;
uniform mat4 mvp; uniform mat4 model;
varying vec3 vc; varying vec3 vn; varying float vz;
void main(){ vec4 w = model * vec4(p,1.0); gl_Position = mvp * w; vc = c; vn = mat3(model) * n; vz = gl_Position.w; }`;
const FS = `precision mediump float;
varying vec3 vc; varying vec3 vn; varying float vz;
uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 amb; uniform vec3 fogCol;
uniform float fogNear; uniform float fogFar; uniform float alpha; uniform float emissive; uniform vec3 tint;
void main(){
  vec3 N = normalize(vn);
  float dif = max(dot(N, sunDir), 0.0);
  vec3 col = vc * tint * (amb + sunCol * dif) + vc * tint * emissive;
  float f = smoothstep(fogNear, fogFar, vz);
  col = mix(col, fogCol, f);
  gl_FragColor = vec4(col, alpha);
}`;
function shader(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
const prog = gl.createProgram();
gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog); gl.useProgram(prog);
const A = { p: gl.getAttribLocation(prog, 'p'), n: gl.getAttribLocation(prog, 'n'), c: gl.getAttribLocation(prog, 'c') };
const U = {}; for (const k of ['mvp', 'model', 'sunDir', 'sunCol', 'amb', 'fogCol', 'fogNear', 'fogFar', 'alpha', 'emissive', 'tint']) U[k] = gl.getUniformLocation(prog, k);
gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

function makeBuffer(data) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return { b, count: data.length / 9 }; }
function bindBuf(buf) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.b);
  gl.enableVertexAttribArray(A.p); gl.enableVertexAttribArray(A.n); gl.enableVertexAttribArray(A.c);
  gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 36, 0);
  gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, 36, 12);
  gl.vertexAttribPointer(A.c, 3, gl.FLOAT, false, 36, 24);
}
let VP = null;
function draw(buf, model, tint = [1, 1, 1], alpha = 1, emissive = 0) {
  bindBuf(buf);
  gl.uniformMatrix4fv(U.mvp, false, VP);
  gl.uniformMatrix4fv(U.model, false, model);
  gl.uniform3fv(U.tint, tint); gl.uniform1f(U.alpha, alpha); gl.uniform1f(U.emissive, emissive);
  gl.drawArrays(gl.TRIANGLES, 0, buf.count);
}
const IDENT = compose(0, 0, 0);

// ---------- geometry builder (merged static world) ----------
class Builder {
  constructor() { this.d = []; }
  tri(a, b, c, col) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) this.d.push(p[0], p[1], p[2], nx, ny, nz, col[0], col[1], col[2]);
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  box(x, y, z, sx, sy, sz, col, ry = 0) {
    const c = Math.cos(ry), s = Math.sin(ry), hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (px, py, pz) => [x + px * c + pz * s, y + py, z - px * s + pz * c];
    const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), P(-hx, hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), P(-hx, hy, hz)];
    const sh = f => [col[0] * f, col[1] * f, col[2] * f];
    this.quad(v[4], v[5], v[6], v[7], sh(1.06)); this.quad(v[1], v[0], v[3], v[2], sh(0.55));
    this.quad(v[0], v[1], v[5], v[4], sh(0.88)); this.quad(v[2], v[3], v[7], v[6], sh(0.78));
    this.quad(v[1], v[2], v[6], v[5], sh(0.95)); this.quad(v[3], v[0], v[4], v[7], sh(0.7));
  }
  cone(x, y, z, r, h, col, seg = 7) {
    const tip = [x, y + h, z];
    for (let i = 0; i < seg; i++) {
      const a1 = i / seg * Math.PI * 2, a2 = (i + 1) / seg * Math.PI * 2;
      const f = 0.82 + 0.3 * ((i % 2) ? 1 : 0.4);
      this.tri([x + Math.cos(a1) * r, y, z + Math.sin(a1) * r], [x + Math.cos(a2) * r, y, z + Math.sin(a2) * r], tip,
        [col[0] * f, col[1] * f, col[2] * f]);
    }
  }
  cyl(x, y, z, r1, r2, h, col, seg = 9, capTop = true) {
    for (let i = 0; i < seg; i++) {
      const a1 = i / seg * Math.PI * 2, a2 = (i + 1) / seg * Math.PI * 2;
      const f = 0.8 + 0.32 * (0.5 + 0.5 * Math.cos(a1 + 0.7));
      const cc = [col[0] * f, col[1] * f, col[2] * f];
      this.quad([x + Math.cos(a1) * r1, y, z + Math.sin(a1) * r1], [x + Math.cos(a2) * r1, y, z + Math.sin(a2) * r1],
        [x + Math.cos(a2) * r2, y + h, z + Math.sin(a2) * r2], [x + Math.cos(a1) * r2, y + h, z + Math.sin(a1) * r2], cc);
      if (capTop) this.tri([x, y + h, z], [x + Math.cos(a1) * r2, y + h, z + Math.sin(a1) * r2], [x + Math.cos(a2) * r2, y + h, z + Math.sin(a2) * r2], col);
    }
  }
  prism(x, y, z, sx, sy, sz, col, ry = 0) { // gabled roof, ridge along z
    const c = Math.cos(ry), s = Math.sin(ry), hx = sx / 2, hz = sz / 2;
    const P = (px, py, pz) => [x + px * c + pz * s, y + py, z - px * s + pz * c];
    const a = P(-hx, 0, -hz), b = P(hx, 0, -hz), d = P(hx, 0, hz), e = P(-hx, 0, hz), t1 = P(0, sy, -hz), t2 = P(0, sy, hz);
    this.quad(a, t1, t2, e, col); this.quad(b, d, t2, t1, [col[0] * 0.82, col[1] * 0.82, col[2] * 0.82]);
    this.tri(a, b, t1, [col[0] * 0.9, col[1] * 0.9, col[2] * 0.9]);
    this.tri(d, e, t2, [col[0] * 0.9, col[1] * 0.9, col[2] * 0.9]);
  }
  sphere(x, y, z, r, col, seg = 8, rings = 5) {
    for (let i = 0; i < rings; i++) {
      const p1 = i / rings * Math.PI, p2 = (i + 1) / rings * Math.PI;
      for (let j = 0; j < seg; j++) {
        const t1 = j / seg * Math.PI * 2, t2 = (j + 1) / seg * Math.PI * 2;
        const P = (p, t) => [x + r * Math.sin(p) * Math.cos(t), y + r * Math.cos(p), z + r * Math.sin(p) * Math.sin(t)];
        this.quad(P(p1, t1), P(p1, t2), P(p2, t2), P(p2, t1), col);
      }
    }
  }
}

// unit primitives for dynamic objects (white vertex colour, tinted at draw)
function primBuffer(kind) {
  const b = new Builder(), W = [1, 1, 1];
  if (kind === 'box') b.box(0, 0, 0, 1, 1, 1, W);
  else if (kind === 'cone') b.cone(0, -0.5, 0, 0.5, 1, W, 8);
  else if (kind === 'cyl') b.cyl(0, -0.5, 0, 0.5, 0.5, 1, W, 10);
  else if (kind === 'sphere') b.sphere(0, 0, 0, 0.5, W, 10, 6);
  else if (kind === 'prism') b.prism(0, -0.5, 0, 1, 1, 1, W);
  return makeBuffer(b.d);
}
const PRIM = { box: primBuffer('box'), cone: primBuffer('cone'), cyl: primBuffer('cyl'), sphere: primBuffer('sphere'), prism: primBuffer('prism') };
function part(kind, x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0, alpha = 1, emissive = 0) {
  draw(PRIM[kind], compose(x, y, z, ry, rx, rz, sx, sy, sz), typeof color === 'string' ? hex(color) : color, alpha, emissive);
}

// ---------- build the valley ----------
const colliders = []; // {x,z,r}
const world = new Builder();
(function terrain() {
  const N = 150, S = WORLD * 2.25, step = S / N;
  const grassA = hex('#5da24a'), grassB = hex('#86c25e'), dry = hex('#c2b26a'), sand = hex('#ecd9a0'),
    rock = hex('#8a8d94'), snow = hex('#f4f8ff'), dirt = hex('#9a7a52'), deep = hex('#3e6b4f');
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = -S / 2 + i * step, z0 = -S / 2 + j * step;
    const pts = [[x0, z0], [x0 + step, z0], [x0 + step, z0 + step], [x0, z0 + step]].map(([x, z]) => [x, heightAt(x, z), z]);
    const cx = x0 + step / 2, cz = z0 + step / 2, h = heightAt(cx, cz);
    const slope = Math.abs(heightAt(cx + 2, cz) - h) + Math.abs(heightAt(cx, cz + 2) - h);
    let col;
    if (h < WATER_Y + 0.55) col = sand;
    else if (h > 30) col = mixc(rock, snow, clamp((h - 30) / 9, 0, 1));
    else if (slope > 2.6) col = rock;
    else {
      col = mixc(grassA, grassB, 0.5 + 0.5 * Math.sin(cx * 0.11 + cz * 0.07));
      col = mixc(col, dry, clamp((h - 13) / 16, 0, 0.65));
      col = mixc(col, deep, clamp(1 - Math.abs(h - 5) / 7, 0, 0.35));
    }
    const rd = roadDist(cx, cz);
    if (rd < 3.4 && h > WATER_Y + 0.3) col = mixc(dirt, col, clamp((rd - 1.7) / 1.7, 0, 1));
    const jitter = 0.96 + ((i * 31 + j * 17) % 7) * 0.012;
    col = [col[0] * jitter, col[1] * jitter, col[2] * jitter];
    world.quad(pts[0], pts[1], pts[2], pts[3], col);
  }
})();

function tree(x, z, s, pine) {
  const y = heightAt(x, z);
  world.cyl(x, y - 0.2, z, 0.32 * s, 0.22 * s, 1.9 * s, hex('#6e4a2c'), 6);
  if (pine) {
    const g = mixc(hex('#1f6b46'), hex('#2f8f5b'), rnd());
    world.cone(x, y + 1.3 * s, z, 1.7 * s, 3.4 * s, g, 7);
    world.cone(x, y + 3.1 * s, z, 1.25 * s, 2.8 * s, mixc(g, hex('#57b06a'), 0.35), 7);
    world.cone(x, y + 4.8 * s, z, 0.8 * s, 2.1 * s, mixc(g, hex('#7cc47e'), 0.5), 7);
  } else {
    const g = mixc(hex('#3f9142'), hex('#a8c94e'), rnd() * 0.8);
    world.sphere(x, y + 3.1 * s, z, 1.85 * s, g, 8, 5);
    world.sphere(x + 1.1 * s, y + 2.3 * s, z + 0.5 * s, 1.15 * s, mixc(g, hex('#ffd97a'), 0.18), 7, 5);
    world.sphere(x - 1.0 * s, y + 2.5 * s, z - 0.6 * s, 1.0 * s, mixc(g, hex('#2e7d46'), 0.4), 7, 5);
  }
  colliders.push({ x, z, r: 0.55 * s });
}
function house(x, z, ry, wallC, roofC, s = 1) {
  const y = heightAt(x, z);
  world.box(x, y + 1.6 * s, z, 5.4 * s, 3.2 * s, 4.6 * s, hex(wallC), ry);
  world.prism(x, y + 3.2 * s, z, 6.2 * s, 2.2 * s, 5.4 * s, hex(roofC), ry);
  const c = Math.cos(ry), sn = Math.sin(ry);
  const L = (lx, lz) => [x + lx * c + lz * sn, z - lx * sn + lz * c];
  let [dx, dz] = L(0, 2.36 * s); world.box(dx, y + 1.05 * s, dz, 1.05 * s, 2.1 * s, 0.14, hex('#5d3d22'), ry);
  for (const lx of [-1.7, 1.7]) { const [wx, wz] = L(lx * s, 2.36 * s); world.box(wx, y + 1.9 * s, wz, 0.95 * s, 0.95 * s, 0.14, hex('#ffe9a0'), ry); }
  const [chx, chz] = L(1.6 * s, -0.8 * s); world.box(chx, y + 4.6 * s, chz, 0.7 * s, 1.7 * s, 0.7 * s, hex('#9a8f88'), ry);
  colliders.push({ x, z, r: 3.4 * s });
}
(function village() {
  const walls = ['#f3e5c8', '#f7dcc0', '#e8f0d8', '#f9e8e8', '#fdf3d8'], roofs = ['#c2503c', '#a03d34', '#7a5aa0', '#3f7d8c', '#c97b3d'];
  const spots = [[-14, 18, 0.4], [13, 16, -0.5], [-18, 40, 1.2], [17, 44, 2.6], [-9, 52, 3.1], [10, 56, -2.8], [-26, 28, 0.9], [26, 30, -1.1], [-4, 12, 0.1], [22, 58, 2.2]];
  spots.forEach(([x, z, ry], i) => house(x, z, ry, walls[i % 5], roofs[i % 5], rr(0.9, 1.2)));
  // well + market stalls + lanterns
  const wy = heightAt(0, 34);
  world.cyl(0, wy, 34, 1.5, 1.5, 1.0, hex('#9aa0a8'), 10);
  world.box(-1.3, wy + 1.7, 34, 0.22, 2.4, 0.22, hex('#6e4a2c')); world.box(1.3, wy + 1.7, 34, 0.22, 2.4, 0.22, hex('#6e4a2c'));
  world.prism(0, wy + 2.9, 34, 3.6, 1.1, 2.6, hex('#c2503c'));
  colliders.push({ x: 0, z: 34, r: 1.9 });
  for (const [x, z, c] of [[-7, 27, '#e2543e'], [8, 26, '#3e8ce2'], [-8, 43, '#f2b63e']]) {
    const y = heightAt(x, z);
    world.box(x, y + 0.8, z, 3.4, 1.6, 2.0, hex('#8a6238'));
    world.prism(x, y + 2.0, z, 4.0, 1.0, 2.8, hex(c));
    for (let i = 0; i < 5; i++) world.sphere(x - 1.2 + i * 0.6, y + 1.75, z + 0.4, 0.24, hex(['#ff6b5e', '#ffb63e', '#a8e063'][i % 3]), 6, 4);
    colliders.push({ x, z, r: 2.0 });
  }
})();
const LANTERNS = [];
function lantern(x, z) {
  const y = heightAt(x, z);
  world.cyl(x, y, z, 0.09, 0.09, 3.1, hex('#4a3826'), 5);
  LANTERNS.push({ x, y: y + 3.2, z });
}
for (const path of ROADS) for (let i = 0; i < path.length - 1; i++) {
  const [ax, az] = path[i], [bx, bz] = path[i + 1], L = dist2(ax, az, bx, bz), n = Math.floor(L / 26);
  for (let k = 1; k <= n; k++) { const t = k / (n + 1), x = lerp(ax, bx, t) + 3.2, z = lerp(az, bz, t); if (heightAt(x, z) > WATER_Y + 0.4) lantern(x, z); }
}
(function landmarks() {
  // windmill (blades are dynamic)
  let y = heightAt(WINDMILL.x, WINDMILL.z);
  world.cyl(WINDMILL.x, y, WINDMILL.z, 3.4, 2.4, 11, hex('#f0e2c4'), 10);
  world.cone(WINDMILL.x, y + 11, WINDMILL.z, 3.1, 3.4, hex('#a03d34'), 10);
  world.box(WINDMILL.x, y + 1.2, WINDMILL.z + 3.3, 1.3, 2.4, 0.2, hex('#5d3d22'));
  colliders.push({ x: WINDMILL.x, z: WINDMILL.z, r: 3.8 });
  // lighthouse
  y = heightAt(LIGHTHOUSE.x, LIGHTHOUSE.z);
  for (let i = 0; i < 5; i++) world.cyl(LIGHTHOUSE.x, y + i * 3.4, LIGHTHOUSE.z, 2.7 - i * 0.22, 2.5 - i * 0.22, 3.4, hex(i % 2 ? '#e2543e' : '#fdf6ec'), 12);
  world.cyl(LIGHTHOUSE.x, y + 17, LIGHTHOUSE.z, 1.7, 1.7, 2.4, hex('#33404f'), 10);
  world.cone(LIGHTHOUSE.x, y + 19.4, LIGHTHOUSE.z, 2.2, 2.2, hex('#22303f'), 10);
  house(LIGHTHOUSE.x - 9, LIGHTHOUSE.z + 6, 0.8, '#fdf3d8', '#3f7d8c', 0.95);
  colliders.push({ x: LIGHTHOUSE.x, z: LIGHTHOUSE.z, r: 3.2 });
  // castle
  y = heightAt(CASTLE.x, CASTLE.z);
  const stone = hex('#a8adb8'), stoneD = hex('#8b909c');
  world.box(CASTLE.x, y + 4, CASTLE.z, 22, 8, 18, stone);
  world.box(CASTLE.x, y + 8.6, CASTLE.z, 23.4, 1.2, 19.4, stoneD);
  for (const [dx, dz] of [[-11, -9], [11, -9], [-11, 9], [11, 9]]) {
    world.cyl(CASTLE.x + dx, y, CASTLE.z + dz, 3.2, 2.9, 15, stone, 10);
    world.cone(CASTLE.x + dx, y + 15, CASTLE.z + dz, 3.9, 4.6, hex('#5a4a8c'), 10);
    colliders.push({ x: CASTLE.x + dx, z: CASTLE.z + dz, r: 3.6 });
  }
  world.box(CASTLE.x, y + 11, CASTLE.z, 9, 7, 8, stone);
  world.prism(CASTLE.x, y + 14.5, CASTLE.z, 10.4, 4.2, 9.4, hex('#5a4a8c'));
  world.box(CASTLE.x, y + 3, CASTLE.z + 9.1, 4.4, 6, 0.3, hex('#3a2c1c'));
  for (let i = -3; i <= 3; i++) world.box(CASTLE.x + i * 3, y + 9.9, CASTLE.z + 9.4, 1.4, 1.5, 0.8, stoneD);
  colliders.push({ x: CASTLE.x, z: CASTLE.z, r: 12.5 });
  // standing stones
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2, x = STONES.x + Math.cos(a) * 8, z = STONES.z + Math.sin(a) * 8;
    world.box(x, heightAt(x, z) + 2.2, z, 1.7, 4.6 + (i % 3), 1.1, hex('#969ca6'), a);
    colliders.push({ x, z, r: 1.2 });
  }
  // dock
  for (let i = 0; i < 7; i++) world.box(DOCK.x - i * 2.1, WATER_Y + 0.55, DOCK.z, 2.2, 0.28, 3.4, hex('#8a6238'));
  for (const dz of [-1.5, 1.5]) for (let i = 0; i < 4; i++) world.cyl(DOCK.x - i * 4.2, WATER_Y - 1, DOCK.z + dz, 0.22, 0.22, 2.2, hex('#6e4a2c'), 6);
  // fences + hay bales near windmill farm
  for (let i = 0; i < 9; i++) { const x = 30 + i * 3.1, z = 8; world.box(x, heightAt(x, z) + 0.7, z, 0.18, 1.4, 0.18, hex('#8a6238')); world.box(x + 1.5, heightAt(x, z) + 0.95, z, 3.1, 0.14, 0.1, hex('#a87c4c')); }
  for (const [x, z] of [[36, 14], [47, 16], [41, 20]]) world.cyl(x, heightAt(x, z), z, 1.15, 1.15, 1.5, hex('#e8c95e'), 9);
})();
(function nature() {
  let placed = 0, guard = 0;
  while (placed < 420 && guard++ < 6000) {
    const x = rr(-WORLD, WORLD), z = rr(-WORLD, WORLD), h = heightAt(x, z);
    if (h < WATER_Y + 0.7 || h > 27 || roadDist(x, z) < 5) continue;
    if (dist2(x, z, VILLAGE.x, VILLAGE.z) < 34 || dist2(x, z, CASTLE.x, CASTLE.z) < 20 || dist2(x, z, STONES.x, STONES.z) < 13) continue;
    tree(x, z, rr(0.8, 1.55), h > 11 || rnd() < 0.4); placed++;
  }
  for (let i = 0; i < 130; i++) {
    const x = rr(-WORLD, WORLD), z = rr(-WORLD, WORLD), h = heightAt(x, z);
    if (h < WATER_Y + 0.3) continue;
    world.sphere(x, h + 0.2, z, rr(0.5, 1.7), mixc(hex('#8a8d94'), hex('#b9bdc6'), rnd()), 6, 4);
  }
  const flowerCols = ['#ff7eb6', '#ffd23e', '#ffffff', '#b388ff', '#ff8a5e'];
  for (let i = 0; i < 500; i++) {
    const x = rr(-170, 170), z = rr(-170, 190), h = heightAt(x, z);
    if (h < WATER_Y + 0.7 || h > 16 || roadDist(x, z) < 3) continue;
    world.box(x, h + 0.28, z, 0.16, 0.55, 0.16, hex('#3f9142'));
    world.sphere(x, h + 0.62, z, 0.21, hex(flowerCols[i % 5]), 6, 4);
  }
  for (let i = 0; i < 700; i++) {
    const x = rr(-190, 190), z = rr(-190, 200), h = heightAt(x, z);
    if (h < WATER_Y + 0.6 || h > 20) continue;
    world.cone(x, h, z, 0.42, rr(0.7, 1.2), mixc(hex('#4c9a44'), hex('#93cc5e'), rnd()), 5);
  }
})();
const worldBuf = makeBuffer(world.d);
const waterBuf = (() => { const b = new Builder(); b.quad([-420, 0, -420], [420, 0, -420], [420, 0, 420], [-420, 0, 420], hex('#2e7fc2')); return makeBuffer(b.d); })();

// ---------- audio (synthesised, starts on Play) ----------
let AC = null, masterGain = null;
function initAudio() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = AC.createGain(); masterGain.gain.value = 0.5; masterGain.connect(AC.destination);
    // gentle wind: filtered noise loop
    const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    const g = AC.createGain(); g.gain.value = 0.035;
    src.connect(f); f.connect(g); g.connect(masterGain); src.start();
    const lfo = AC.createOscillator(), lg = AC.createGain();
    lfo.frequency.value = 0.07; lg.gain.value = 0.02; lfo.connect(lg); lg.connect(g.gain); lfo.start();
  } catch (e) { AC = null; }
}
function tone(freq, dur = 0.18, type = 'sine', vol = 0.16, slide = 0) {
  if (!AC) return;
  const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(masterGain); o.start(t); o.stop(t + dur + 0.02);
}
const sfx = {
  chime: () => { tone(1318, 0.35, 'sine', 0.14); setTimeout(() => tone(1760, 0.45, 'sine', 0.12), 90); },
  quest: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.4, 'triangle', 0.15), i * 110)),
  talk: () => tone(660, 0.09, 'triangle', 0.08),
  splash: () => tone(300, 0.3, 'sine', 0.1, -180),
  neigh: () => { tone(880, 0.28, 'sawtooth', 0.05, -420); },
  bell: () => { tone(784, 1.1, 'sine', 0.16); tone(1175, 0.8, 'sine', 0.07); },
  bird: () => { const f = 2200 + Math.random() * 900; tone(f, 0.12, 'sine', 0.035, 500); setTimeout(() => tone(f + 300, 0.1, 'sine', 0.03, -400), 140); },
  baa: () => { tone(520, 0.22, 'sawtooth', 0.028, -90); setTimeout(() => tone(470, 0.18, 'sawtooth', 0.022, -70), 130); },
  rest: () => [392, 494, 587].forEach((f, i) => setTimeout(() => tone(f, 0.55, 'triangle', 0.1), i * 170)),
};

// ---------- game state ----------
const G = {
  started: false, paused: false, time: 0, dayT: 0.32, // 0=midnight .25=sunrise .5=noon .75=sunset
  weather: 'Clear', weatherT: 70, coins: 0, shards: 0, quest: 0, beacons: 0, petals: 0, fish: 0,
  mode: 'foot', // foot | horse | boat
  camYaw: 2.6, camPitch: 0.34, camDist: 17,
};
const player = { x: 4, z: 66, y: 0, vy: 0, heading: Math.PI, speed: 0, hp: 100, st: 100, anim: 0, grounded: true };
player.y = heightAt(player.x, player.z);
const horse = { x: 12, z: 60, heading: -0.6, anim: 0, name: 'Bramble' };
const boat = { x: DOCK.x - 15, z: DOCK.z, heading: Math.PI / 2, bob: 0 };

const NPCS = [
  { name: 'Elder Mara', x: 3, z: 38, home: [3, 38], shirt: '#7a4a9c', skin: '#f2c49b', hair: '#e8e8e8', elder: true, wander: 0 },
  { name: 'Pip the baker', x: -7, z: 30, home: [-7, 30], shirt: '#e2543e', skin: '#c98a5e', hair: '#3a2c1c', wander: 6 },
  { name: 'Sella', x: 9, z: 44, home: [9, 44], shirt: '#3e8ce2', skin: '#f7d7b5', hair: '#8c4a1e', wander: 9 },
  { name: 'Old Tam', x: -12, z: 46, home: [-12, 46], shirt: '#5d8a4a', skin: '#e0aa7e', hair: '#d8d8d8', wander: 7 },
  { name: 'Wren', x: 16, z: 36, home: [16, 36], shirt: '#f2b63e', skin: '#a86b42', hair: '#1e1e2e', wander: 11 },
  { name: 'Keeper Ivo', x: LIGHTHOUSE.x - 6, z: LIGHTHOUSE.z + 3, home: [LIGHTHOUSE.x - 6, LIGHTHOUSE.z + 3], shirt: '#33404f', skin: '#f2c49b', hair: '#5d3d22', wander: 4 },
  { name: 'Fenn the miller', x: WINDMILL.x + 6, z: WINDMILL.z + 5, home: [WINDMILL.x + 6, WINDMILL.z + 5], shirt: '#c97b3d', skin: '#e8b98a', hair: '#2e2e3e', wander: 6 },
];
NPCS.forEach(n => { n.heading = rr(0, 6.28); n.anim = rr(0, 9); n.tx = n.x; n.tz = n.z; n.wait = rr(0, 3); });

const SHARD_SPOTS = [[24, 96], [-38, 18], [58, 44], [-58, -28], [96, 78], [18, -52], [-24, 128], [118, 20]];
const shards = SHARD_SPOTS.map(([x, z]) => ({ x, z, y: heightAt(x, z) + 1.6, taken: false }));
const BEACONS = [
  { name: 'Standing Stones beacon', x: STONES.x, z: STONES.z, lit: false },
  { name: 'Windmill beacon', x: WINDMILL.x + 8, z: WINDMILL.z - 4, lit: false },
  { name: 'Castle beacon', x: CASTLE.x + 16, z: CASTLE.z + 14, lit: false },
];
const QUESTS = [
  { title: 'A Village in Need', text: 'Speak with Elder Mara by the village well.', target: () => NPCS[0] },
  { title: 'Shards of First Light', text: 'Gather the 8 sun shards scattered across the vale. Follow the golden beams!', target: () => shards.find(s => !s.taken) || NPCS[0] },
  { title: 'A Parcel for the Keeper', text: 'Ride Bramble (E) or sail the lake, and deliver Mara’s parcel to Keeper Ivo at the lighthouse, far south-east.', target: () => NPCS[5] },
  { title: 'Light the Three Beacons', text: 'Climb to each beacon and press E to light it: Standing Stones, Windmill hill, Castle rock.', target: () => BEACONS.find(b => !b.lit) || NPCS[0] },
  { title: 'The Festival of First Light', text: 'Return to Elder Mara — the vale is ready to celebrate!', target: () => NPCS[0] },
  { title: 'Free Roam', text: 'Solmere is yours. Ride, sail, explore every landmark — press M for the map.', target: () => null },
];

// particles (sparkles, fireworks, rain handled separately)
const particles = [];
function burst(x, y, z, color, n = 26, spread = 5, up = 6) {
  for (let i = 0; i < n; i++) particles.push({
    x, y, z, vx: rr(-spread, spread), vy: rr(1, up), vz: rr(-spread, spread),
    life: rr(0.7, 1.6), t: 0, color,
  });
}
const clouds = Array.from({ length: 26 }, () => ({ x: rr(-320, 320), y: rr(62, 92), z: rr(-320, 320), s: rr(14, 30), v: rr(0.7, 1.6) }));
const birds = Array.from({ length: 9 }, (_, i) => ({ a: i * 0.7, r: rr(40, 90), h: rr(34, 52), cx: rr(-60, 60), cz: rr(-40, 80), sp: rr(0.05, 0.1) }));
const fireflies = Array.from({ length: 90 }, () => { const x = rr(-150, 170), z = rr(-120, 190); return { x, z, y: heightAt(x, z) + rr(0.6, 2.6), p: rr(0, 9) }; });

// ---------- moonpetals, wildlife, balloon, falls & campsite ----------
const PETAL_SPOTS = [
  [6, 62, 'the village lane'], [48, 2, 'Windmill hill'], [58, 108, 'the Standing Stones'],
  [-52, 88, 'the lake shore'], [-104, -96, 'Castle rock'], [140, 104, 'the lighthouse path'],
];
const petals = PETAL_SPOTS.map(([x, z, where]) => ({ x, z, where, y: heightAt(x, z), taken: false, phase: rr(0, 6.28) }));
const CAMP = { x: -50, z: 82 };
const FALLS = { x: 84, z: -60 };
const balloon = { x: -26, z: 6, y: 54, baseY: 52, heading: 0.7 };
function grazer(homeX, homeZ, spread) {
  return {
    x: homeX + rr(-spread, spread), z: homeZ + rr(-spread, spread),
    homeX, homeZ, spread, heading: rr(0, 6.28), anim: rr(0, 9),
    tx: homeX, tz: homeZ, wait: rr(0, 4), graze: rr(0, 9), flee: 0,
  };
}
const sheep = [
  ...Array.from({ length: 5 }, () => grazer(20, 66, 7)),
  ...Array.from({ length: 4 }, () => grazer(38, 18, 6)),
];
const deer = [
  ...Array.from({ length: 3 }, () => grazer(52, 104, 9)),
  ...Array.from({ length: 2 }, () => grazer(96, 112, 8)),
  grazer(-30, -24, 10),
];
const butterflies = Array.from({ length: 24 }, (_, i) => {
  const cx = [-14, 18, 44, 60][i % 4], cz = [48, 62, 14, 104][i % 4];
  return { cx, cz, a: rr(0, 6.28), r: rr(3, 11), h: rr(1.2, 3.2), sp: rr(0.25, 0.55),
    col: ['#ff7eb6', '#ffd23e', '#7ee2ff', '#b388ff', '#ff8a5e'][i % 5] };
});
// Ember the fox: a companion who trots after you and sits when you stop.
const fox = { x: 7, z: 70, heading: Math.PI, anim: 0, moving: 0, sit: 0, name: 'Ember' };
function updateFox(dt) {
  const dx = player.x - fox.x, dz = player.z - fox.z;
  const d = Math.hypot(dx, dz);
  if (d > 52 && G.started) {
    fox.x = player.x - Math.sin(player.heading) * 4;
    fox.z = player.z - Math.cos(player.heading) * 4;
    burst(fox.x, heightAt(fox.x, fox.z) + 1, fox.z, '#ffab6a', 14, 1.8, 3.4);
    return;
  }
  if (!G.started || G.mode === 'boat' || d < 3.1) {
    fox.moving = 0;
    fox.sit = Math.min(1, fox.sit + dt * 2.4);
    if (d > 0.4) fox.heading = Math.atan2(dx, dz);
    return;
  }
  fox.sit = Math.max(0, fox.sit - dt * 5);
  const want = Math.atan2(dx, dz);
  let diff = ((want - fox.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  fox.heading += clamp(diff, -dt * 6.5, dt * 6.5);
  const speed = d > 17 ? 17.5 : d > 8 ? 11 : 6.4;
  fox.x += Math.sin(fox.heading) * speed * dt;
  fox.z += Math.cos(fox.heading) * speed * dt;
  fox.anim += dt * speed * 1.55;
  fox.moving = clamp(speed / 11, 0.35, 1.35);
}
function drawFox() {
  if (G.mode === 'boat') return;
  const y = Math.max(heightAt(fox.x, fox.z), WATER_Y - 0.45);
  const L = localFrame(fox.x, y, fox.z, fox.heading);
  const coat = '#e8762e', cream = '#fff1dd', dark = '#4a2c18';
  const sitDrop = fox.sit * 0.16;
  let p = L(0, 0.74 - sitDrop, -fox.sit * 0.14);
  part('box', p[0], p[1], p[2], 0.52, 0.56, 1.18, coat, fox.heading, -fox.sit * 0.88);
  p = L(0, 0.58 - sitDrop, 0.34);
  part('box', p[0], p[1], p[2], 0.44, 0.42, 0.62, cream, fox.heading, -fox.sit * 0.4);
  p = L(0, 1.02 - sitDrop * 0.55, 0.78);
  part('box', p[0], p[1], p[2], 0.48, 0.46, 0.52, coat, fox.heading);
  p = L(0, 0.9 - sitDrop * 0.55, 1.18);
  part('cone', p[0], p[1], p[2], 0.34, 0.58, 0.34, cream, fox.heading, Math.PI / 2);
  p = L(0, 0.92 - sitDrop * 0.55, 1.47);
  part('sphere', p[0], p[1], p[2], 0.17, 0.15, 0.17, dark, fox.heading);
  for (const ex of [-0.19, 0.19]) {
    p = L(ex, 1.42 - sitDrop * 0.55, 0.68);
    part('cone', p[0], p[1], p[2], 0.27, 0.52, 0.2, coat, fox.heading, -0.12, ex > 0 ? -0.18 : 0.18);
    p = L(ex, 1.4 - sitDrop * 0.55, 0.76);
    part('cone', p[0], p[1], p[2], 0.14, 0.34, 0.1, cream, fox.heading, -0.12, ex > 0 ? -0.18 : 0.18);
    p = L(ex * 0.72, 1.08 - sitDrop * 0.55, 1.05);
    part('sphere', p[0], p[1], p[2], 0.09, 0.11, 0.06, dark, fox.heading);
  }
  const wag = Math.sin(G.time * (fox.sit > 0.5 ? 7.5 : 3.2)) * (0.22 + fox.sit * 0.3);
  p = L(wag * 0.5, 0.78 - sitDrop, -0.92);
  part('box', p[0], p[1], p[2], 0.4, 0.46, 0.95, coat, fox.heading + wag, 0.72 - fox.sit * 0.85);
  p = L(wag * 0.85, 0.5 - sitDrop * 0.4, -1.38);
  part('sphere', p[0], p[1], p[2], 0.42, 0.44, 0.52, cream, fox.heading + wag);
  const legs = [[-0.19, 0.42, 0], [0.19, 0.42, Math.PI], [-0.19, -0.42, Math.PI], [0.19, -0.42, 0]];
  for (const [lx, lz, ph] of legs) {
    const front = lz > 0;
    p = L(lx, front ? 0.34 : 0.34 - sitDrop * 0.5, lz + (front ? 0 : -fox.sit * 0.3));
    part('box', p[0], p[1], p[2], 0.16, front ? 0.68 : 0.68 - sitDrop * 0.7, 0.19,
      dark, fox.heading, Math.sin(fox.anim + ph) * 0.72 * fox.moving - (front ? 0 : fox.sit * 0.9));
  }
  p = L(0, 0.98 - sitDrop * 0.55, 0.52);
  part('box', p[0], p[1], p[2], 0.54, 0.16, 0.2, '#2e7d8c', fox.heading);
  p = L(0, 0.82 - sitDrop * 0.55, 0.66);
  part('sphere', p[0], p[1], p[2], 0.15, 0.17, 0.09, '#ffd23e', fox.heading, 0, 0, 1, 0.7);
}

// Signposts: fast-travel between the six landmarks, one hop per press of E.
const SIGNPOSTS = [
  { name: 'Solmere Village', x: 4, z: 58 },
  { name: 'Windmill hill', x: 38, z: -1 },
  { name: 'Standing Stones', x: 60, z: 106 },
  { name: 'the lighthouse', x: 144, z: 112 },
  { name: 'Castle Rock', x: -108, z: -98 },
  { name: 'the lake dock', x: -60, z: 90 },
];
let signCooldown = 0;
function useSignpost(from) {
  if (signCooldown > 0) return;
  signCooldown = 1.2;
  const idx = SIGNPOSTS.indexOf(from);
  const dest = SIGNPOSTS[(idx + 1) % SIGNPOSTS.length];
  burst(player.x, player.y + 1.8, player.z, '#7ee2ff', 34, 3, 6);
  G.mode = 'foot';
  player.x = dest.x;
  player.z = dest.z;
  player.y = heightAt(dest.x, dest.z);
  player.vy = 0;
  player.grounded = true;
  fox.x = dest.x + 2.2;
  fox.z = dest.z + 1.4;
  burst(dest.x, player.y + 1.8, dest.z, '#ffd97a', 38, 3.4, 6.5);
  sfx.quest();
  toast('🪧 Signpost trail', `You arrive at ${dest.name} — press E again for the next stop`);
}
function drawSignposts(dayF) {
  for (const sp of SIGNPOSTS) {
    const gy = heightAt(sp.x, sp.z);
    const near = G.started && dist2(player.x, player.z, sp.x, sp.z) < 14;
    part('cyl', sp.x, gy + 1.55, sp.z, 0.24, 3.1, 0.24, '#6e4a2c');
    part('cone', sp.x, gy + 3.45, sp.z, 0.85, 0.75, 0.85, '#a03d34');
    part('box', sp.x + 0.85, gy + 2.72, sp.z, 2.15, 0.5, 0.14, '#a87c4c', 0.5);
    part('cone', sp.x + 2.05, gy + 2.72, sp.z - 0.52, 0.5, 0.72, 0.16, '#a87c4c', 0, 0, -Math.PI / 2);
    part('box', sp.x - 0.8, gy + 2.08, sp.z, 1.95, 0.46, 0.14, '#8a6238', -0.65);
    part('cone', sp.x - 1.9, gy + 2.08, sp.z + 0.55, 0.46, 0.66, 0.16, '#8a6238', 0, 0, Math.PI / 2);
    part('box', sp.x, gy + 1.32, sp.z + 0.3, 0.4, 0.52, 0.4, '#ffca6a', 0, 0, 0, 1, dayF < 0.75 ? 1.3 : 0.3);
    if (near) {
      const pulse = 1 + Math.sin(G.time * 4.2) * 0.14;
      part('cyl', sp.x, gy + 0.16, sp.z, 2.5 * pulse, 0.14, 2.5 * pulse, '#ffd97a', 0, 0, 0, 0.4, 0.9);
    }
  }
}
// Fishing off the lake dock: cast, watch the bobber, strike when it dips.
const FISH_SPECIES = [
  { name: 'Sun perch', coins: 6, weight: 42, col: '#ffb63e', size: 0.55 },
  { name: 'Vale trout', coins: 11, weight: 30, col: '#7ec8a9', size: 0.75 },
  { name: 'Dusk carp', coins: 18, weight: 16, col: '#c98a5e', size: 0.95 },
  { name: 'Moon eel', coins: 30, weight: 9, col: '#9db8ff', size: 1.1 },
  { name: 'Golden koi', coins: 80, weight: 3, col: '#ffd23e', size: 1.0 },
];
const fishing = { state: 'idle', t: 0, biteAt: 0, bobX: 0, bobZ: 0, ripple: 0, lastCatch: null };
function nearDock() {
  return dist2(player.x, player.z, DOCK.x - 8, DOCK.z) < 7.5 && G.mode === 'foot';
}
function castFishing() {
  fishing.state = 'waiting';
  fishing.t = 0;
  fishing.ripple = 0;
  fishing.biteAt = rr(2.4, 6.8);
  fishing.bobX = player.x + Math.sin(player.heading) * 7.5;
  fishing.bobZ = player.z + Math.cos(player.heading) * 7.5;
  if (heightAt(fishing.bobX, fishing.bobZ) > WATER_Y) {
    fishing.bobX = DOCK.x - 19;
    fishing.bobZ = DOCK.z + rr(-3, 3);
  }
  tone(920, 0.16, 'sine', 0.07, -520);
  setTimeout(() => sfx.splash(), 260);
  toast('🎣 Cast!', 'Watch the bobber — press E the moment it dips');
}
function pickFish() {
  const night = G.dayT < 0.24 || G.dayT > 0.8;
  let total = 0;
  const weights = FISH_SPECIES.map(f => {
    let w = f.weight;
    if (night && f.name === 'Moon eel') w *= 3.2;
    if (G.weather === 'Rain' && f.name === 'Vale trout') w *= 1.8;
    total += w;
    return w;
  });
  let roll = rnd() * total;
  for (let i = 0; i < FISH_SPECIES.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return FISH_SPECIES[i];
  }
  return FISH_SPECIES[0];
}
function reelFishing() {
  if (fishing.state === 'bite') {
    const f = pickFish();
    fishing.lastCatch = f;
    G.fish++;
    G.coins += f.coins;
    sfx.chime();
    burst(fishing.bobX, WATER_Y + 1.1, fishing.bobZ, f.col, 34, 2.8, 6.2);
    burst(fishing.bobX, WATER_Y + 0.5, fishing.bobZ, '#bfe6ff', 22, 3.4, 4.2);
    toast(`🐟 ${f.name}!`, `Sold at the market stall for ${f.coins} coins · ${G.fish} fish caught`);
    if (f.name === 'Golden koi') fireworks();
  } else {
    toast('🎣 Reeled in early', 'The fish are still down there — cast again');
    sfx.splash();
  }
  fishing.state = 'idle';
  fishing.t = 0;
}
function updateFishing(dt) {
  if (fishing.state === 'idle') return;
  fishing.t += dt;
  fishing.ripple = (fishing.ripple + dt * 0.55) % 1;
  if (!nearDock() && dist2(player.x, player.z, fishing.bobX, fishing.bobZ) > 16) {
    fishing.state = 'idle';
    toast('🎣 Line snagged', 'You wandered too far from the dock');
    return;
  }
  if (fishing.state === 'waiting' && fishing.t >= fishing.biteAt) {
    fishing.state = 'bite';
    fishing.t = 0;
    tone(1560, 0.14, 'sine', 0.13);
    setTimeout(() => tone(1560, 0.14, 'sine', 0.13), 150);
    burst(fishing.bobX, WATER_Y + 0.7, fishing.bobZ, '#ffffff', 16, 2.2, 3.6);
  } else if (fishing.state === 'bite' && fishing.t > 1.15) {
    fishing.state = 'idle';
    toast('💨 It got away…', 'Strike faster when the bobber dips');
    sfx.splash();
  }
}
function drawFishing() {
  if (fishing.state === 'idle') return;
  const dip = fishing.state === 'bite' ? -0.34 + Math.sin(G.time * 22) * 0.07 : Math.sin(G.time * 2.3) * 0.09;
  const bobY = WATER_Y + 0.22 + dip;
  part('sphere', fishing.bobX, bobY, fishing.bobZ, 0.42, 0.42, 0.42, '#e2543e');
  part('sphere', fishing.bobX, bobY + 0.2, fishing.bobZ, 0.3, 0.26, 0.3, '#fdf6ec');
  for (let i = 0; i < 3; i++) {
    const phase = (fishing.ripple + i / 3) % 1;
    const radius = 0.8 + phase * (fishing.state === 'bite' ? 4.6 : 3.1);
    part('cyl', fishing.bobX, WATER_Y + 0.1, fishing.bobZ, radius, 0.07, radius,
      '#dff4ff', 0, 0, 0, 0.4 * (1 - phase), 0.5);
  }
  const shadowA = G.time * 0.9;
  part('box', fishing.bobX + Math.cos(shadowA) * 2.1, WATER_Y - 0.32, fishing.bobZ + Math.sin(shadowA) * 2.1,
    0.5, 0.22, 1.35, '#1d4a5e', -shadowA, 0, 0, 0.55);
  const handX = player.x + Math.sin(player.heading) * 0.55;
  const handZ = player.z + Math.cos(player.heading) * 0.55;
  const handY = player.y + 1.55;
  const tipX = player.x + Math.sin(player.heading) * 2.5;
  const tipZ = player.z + Math.cos(player.heading) * 2.5;
  const tipY = player.y + 3.15;
  for (let i = 0; i < 6; i++) {
    const t = i / 6;
    part('box', lerp(handX, tipX, t), lerp(handY, tipY, t), lerp(handZ, tipZ, t),
      0.09, 0.5, 0.09, '#6e4a2c', player.heading, 0.98);
  }
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const sag = Math.sin(t * Math.PI) * 0.85;
    part('box', lerp(tipX, fishing.bobX, t), lerp(tipY, bobY + 0.3, t) - sag, lerp(tipZ, fishing.bobZ, t),
      0.035, 0.035, 0.035, '#ffffff', 0, 0, 0, 0.85, 0.4);
  }
  if (fishing.state === 'bite') {
    const bounce = Math.abs(Math.sin(G.time * 9)) * 0.55;
    part('cone', fishing.bobX, bobY + 1.65 + bounce, fishing.bobZ, 0.62, 1.15, 0.62,
      '#ffd23e', G.time * 3, Math.PI, 0, 1, 1.25);
    part('sphere', fishing.bobX, bobY + 0.85 + bounce, fishing.bobZ, 0.3, 0.3, 0.3,
      '#ffd23e', 0, 0, 0, 1, 1.25);
  }
}
function updateGrazer(a, dt, speed, shyRadius) {
  const pd = dist2(player.x, player.z, a.x, a.z);
  a.graze += dt;
  if (G.started && pd < shyRadius) {
    a.flee = 1.6;
    a.tx = a.x + (a.x - player.x) * 2.2;
    a.tz = a.z + (a.z - player.z) * 2.2;
    a.wait = 0;
  } else if (a.flee > 0) {
    a.flee -= dt;
  }
  a.wait -= dt;
  const d = dist2(a.x, a.z, a.tx, a.tz);
  if (d < 0.8) {
    if (a.wait < -3) {
      a.tx = a.homeX + rr(-a.spread, a.spread);
      a.tz = a.homeZ + rr(-a.spread, a.spread);
      a.wait = rr(1.5, 5);
    }
    return 0;
  }
  if (a.wait > 0 && a.flee <= 0) return 0;
  const want = Math.atan2(a.tx - a.x, a.tz - a.z);
  let diff = ((want - a.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  a.heading += clamp(diff, -dt * 3.2, dt * 3.2);
  const sp = a.flee > 0 ? speed * 2.6 : speed;
  a.x += Math.sin(a.heading) * sp * dt;
  a.z += Math.cos(a.heading) * sp * dt;
  a.anim += dt * sp * 2.6;
  return clamp(sp / 3, 0.25, 1);
}
function updateWildlife(dt) {
  signCooldown = Math.max(0, signCooldown - dt);
  updateFox(dt);
  if (G.started) updateFishing(dt);
  for (const s of sheep) s.moving = updateGrazer(s, dt, 1.15, 5.5);
  for (const d of deer) d.moving = updateGrazer(d, dt, 1.7, 11);
  for (const b of butterflies) b.a += dt * b.sp;
  balloon.x += Math.sin(balloon.heading) * dt * 2.1;
  balloon.z += Math.cos(balloon.heading) * dt * 2.1;
  balloon.heading += Math.sin(G.time * 0.021) * dt * 0.05;
  if (balloon.x > 230) balloon.x = -230;
  if (balloon.x < -230) balloon.x = 230;
  if (balloon.z > 240) balloon.z = -220;
  if (balloon.z < -230) balloon.z = 230;
  balloon.y = balloon.baseY + Math.sin(G.time * 0.16) * 4.5;
  if (!G.started) return;
  for (const p of petals) {
    if (p.taken) continue;
    if (dist2(player.x, player.z, p.x, p.z) > 3.0) continue;
    p.taken = true;
    G.petals++;
    G.coins += 15;
    sfx.chime();
    burst(p.x, p.y + 1.6, p.z, '#ff9ed2', 38, 3.2, 6.5);
    burst(p.x, p.y + 1.6, p.z, '#ffffff', 16, 2.2, 5);
    if (G.petals >= petals.length) {
      toast('🌸 Every moonpetal found!', 'The vale blooms for the festival (+15 coins)');
      fireworks();
    } else {
      toast(`🌸 Moonpetal ${G.petals} / ${petals.length}`, `Found by ${p.where} (+15 coins)`);
    }
  }
  if (Math.random() < dt * 0.05 && sheep.some(s => dist2(player.x, player.z, s.x, s.z) < 16)) sfx.baa();
}

// ---------- character drawing ----------
function drawPerson(x, y, z, heading, anim, speedF, shirt, skin, hair, opts = {}) {
  const sw = Math.sin(anim) * 0.65 * speedF, sw2 = Math.sin(anim + Math.PI) * 0.65 * speedF;
  const bob = Math.abs(Math.sin(anim)) * 0.12 * speedF;
  const c = Math.cos(heading), s = Math.sin(heading);
  const L = (lx, ly, lz) => [x + lx * c + lz * s, y + ly + bob, z - lx * s + lz * c];
  // legs
  let p = L(-0.17, 0.48, 0); part('box', p[0], p[1], p[2], 0.26, 0.95, 0.3, opts.pants || '#4a5a7a', heading, sw);
  p = L(0.17, 0.48, 0); part('box', p[0], p[1], p[2], 0.26, 0.95, 0.3, opts.pants || '#4a5a7a', heading, sw2);
  // torso + belt + scarf
  p = L(0, 1.32, 0); part('box', p[0], p[1], p[2], 0.72, 0.85, 0.42, shirt, heading);
  p = L(0, 0.98, 0); part('box', p[0], p[1], p[2], 0.74, 0.16, 0.44, '#5d3d22', heading);
  if (opts.scarf) { p = L(0, 1.72, 0.1); part('box', p[0], p[1], p[2], 0.6, 0.22, 0.5, opts.scarf, heading); }
  // arms
  p = L(-0.48, 1.3, 0); part('box', p[0], p[1], p[2], 0.22, 0.8, 0.26, shirt, heading, sw2 * 0.9);
  p = L(0.48, 1.3, 0); part('box', p[0], p[1], p[2], 0.22, 0.8, 0.26, shirt, heading, opts.wave ? -2.6 + Math.sin(G.time * 6) * 0.4 : sw * 0.9);
  // head + hair + eyes
  p = L(0, 2.05, 0); part('box', p[0], p[1], p[2], 0.52, 0.55, 0.5, skin, heading);
  p = L(0, 2.36, -0.03); part('box', p[0], p[1], p[2], 0.56, 0.24, 0.54, hair, heading);
  p = L(0, 2.12, -0.24); part('box', p[0], p[1], p[2], 0.56, 0.5, 0.1, hair, heading);
  for (const ex of [-0.13, 0.13]) { p = L(ex, 2.08, 0.26); part('box', p[0], p[1], p[2], 0.07, 0.1, 0.03, '#22222e', heading); }
  if (opts.hat) { p = L(0, 2.52, 0); part('cone', p[0], p[1], p[2], 0.85, 0.75, 0.85, opts.hat, heading); }
  if (opts.pack) { p = L(0, 1.35, -0.34); part('box', p[0], p[1], p[2], 0.55, 0.7, 0.3, '#8a6238', heading); }
}
function drawHorse(x, y, z, heading, anim, speedF) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const L = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const coat = '#8a5a34', dark = '#5d3a1e';
  let p = L(0, 1.55, 0); part('box', p[0], p[1], p[2], 0.85, 0.95, 2.3, coat, heading);
  p = L(0, 2.05, 0.1); part('box', p[0], p[1], p[2], 0.95, 0.28, 1.0, '#c2503c', heading); // saddle blanket
  p = L(0, 2.22, 0.1); part('box', p[0], p[1], p[2], 0.7, 0.22, 0.8, '#6e4a2c', heading);
  p = L(0, 2.15, 1.35); part('box', p[0], p[1], p[2], 0.5, 1.15, 0.62, coat, heading, 0.55); // neck
  p = L(0, 2.62, 1.95); part('box', p[0], p[1], p[2], 0.44, 0.5, 1.05, coat, heading, 0.25); // head
  p = L(0, 2.45, 2.45); part('box', p[0], p[1], p[2], 0.36, 0.36, 0.4, '#a87c4c', heading);
  for (const ex of [-0.16, 0.16]) { p = L(ex, 3.02, 1.62); part('cone', p[0], p[1], p[2], 0.16, 0.42, 0.16, dark, heading); }
  p = L(0, 2.5, 1.05); part('box', p[0], p[1], p[2], 0.2, 1.1, 0.55, dark, heading, 0.55); // mane
  p = L(0, 1.75, -1.35); part('box', p[0], p[1], p[2], 0.24, 1.25, 0.3, dark, heading, -0.35 + Math.sin(G.time * 3) * 0.12); // tail
  const legs = [[-0.3, 0.85, 0], [0.3, 0.85, Math.PI], [-0.3, -0.85, Math.PI], [0.3, -0.85, 0]];
  for (const [lx, lz, ph] of legs) {
    p = L(lx, 0.62, lz);
    part('box', p[0], p[1], p[2], 0.26, 1.3, 0.3, coat, heading, Math.sin(anim + ph) * 0.62 * speedF);
    p = L(lx, 0.08, lz + Math.sin(anim + ph) * 0.55 * speedF);
    part('box', p[0], p[1], p[2], 0.28, 0.16, 0.34, '#3a2c1c', heading);
  }
}
function drawBoat(x, y, z, heading) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const L = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  let p = L(0, 0.45, 0); part('box', p[0], p[1], p[2], 2.0, 0.9, 5.2, '#8a5a34', heading);
  p = L(0, 0.95, 0); part('box', p[0], p[1], p[2], 2.3, 0.3, 5.6, '#a87c4c', heading);
  p = L(0, 0.8, 3.1); part('prism', p[0], p[1], p[2], 1.9, 1.0, 1.8, '#8a5a34', heading + Math.PI / 2);
  p = L(0, 3.1, 0.3); part('cyl', p[0], p[1], p[2], 0.22, 5.4, 0.22, '#6e4a2c', heading);
  // sail: two triangles approximated by rotated thin boxes
  p = L(0.06, 3.6, -0.75); part('box', p[0], p[1], p[2], 0.07, 3.6, 2.1, '#fdf6ec', heading, 0, 0.1);
  p = L(0.06, 4.9, -0.2); part('box', p[0], p[1], p[2], 0.07, 1.2, 1.0, '#e2543e', heading);
  p = L(0, 6.0, 0.3); part('box', p[0], p[1], p[2], 0.06, 0.5, 1.1, '#ffd23e', heading + Math.sin(G.time * 4) * 0.2);
  p = L(0, 1.25, -1.9); part('box', p[0], p[1], p[2], 1.7, 0.18, 0.5, '#6e4a2c', heading);
}

// ---------- input ----------
const keys = {};
let dragging = false, lastMX = 0, lastMY = 0;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (!G.started) return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyM') toggleMap();
  if (e.code === 'KeyN') { G.dayT = (G.dayT + 0.25) % 1; toast('🕐 Time flows…', dayName()); }
  if (e.code === 'KeyF') cycleWeather();
  if (e.code === 'KeyP') { G.paused = !G.paused; toast(G.paused ? '⏸ Paused' : '▶ Resumed', ''); }
  if (e.code === 'KeyR') { player.x = 4; player.z = 66; player.y = heightAt(4, 66); G.mode = 'foot'; toast('🏠 Back to the village', ''); }
});
addEventListener('keyup', e => keys[e.code] = false);
canvas.addEventListener('mousedown', e => { dragging = true; lastMX = e.clientX; lastMY = e.clientY; });
addEventListener('mouseup', () => dragging = false);
addEventListener('mousemove', e => {
  if (!dragging) return;
  G.camYaw -= (e.clientX - lastMX) * 0.0052;
  G.camPitch = clamp(G.camPitch + (e.clientY - lastMY) * 0.004, 0.05, 1.25);
  lastMX = e.clientX; lastMY = e.clientY;
});
addEventListener('wheel', e => { G.camDist = clamp(G.camDist + Math.sign(e.deltaY) * 2.2, 8, 42); }, { passive: true });
$('playBtn').addEventListener('click', startGame);
function startGame() {
  if (G.started) return;
  G.started = true; initAudio(); sfx.quest();
  $('title').style.display = 'none';
  setQuest(0);
  toast('✦ Solmere Vale', 'Speak with Elder Mara by the well');
}
function dayName() {
  const t = G.dayT;
  return t < 0.22 || t > 0.82 ? '🌙 Night' : t < 0.34 ? '🌅 Morning' : t < 0.62 ? '☀ Midday' : t < 0.78 ? '🌇 Golden hour' : '🌆 Dusk';
}
function cycleWeather() {
  const order = ['Clear', 'Cloudy', 'Rain'];
  G.weather = order[(order.indexOf(G.weather) + 1) % 3]; G.weatherT = 80;
  toast(G.weather === 'Rain' ? '🌧 Rain rolls over the vale' : G.weather === 'Cloudy' ? '☁ Clouds gather' : '☀ Skies clear', '');
}
let toastTimer = null;
function toast(main, sub) {
  const el = $('toast');
  el.innerHTML = main + (sub ? `<small>${sub}</small>` : '');
  el.style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.style.display = 'none', 3400);
}
let dialogTimer = null;
function dialog(who, text, secs = 6) {
  $('dialogWho').textContent = who; $('dialogText').textContent = text;
  $('dialog').style.display = 'block'; sfx.talk();
  clearTimeout(dialogTimer); dialogTimer = setTimeout(() => $('dialog').style.display = 'none', secs * 1000);
}
function setQuest(i) {
  G.quest = i;
  $('questTitle').textContent = QUESTS[i].title;
  $('questText').textContent = QUESTS[i].text;
  $('status').textContent = QUESTS[i].title + '. ' + QUESTS[i].text;
}
function completeQuest(coins, msg) {
  G.coins += coins; sfx.quest();
  burst(player.x, player.y + 2.5, player.z, '#ffd23e', 40, 4, 8);
  toast('✦ Quest complete!', msg + `  (+${coins} coins)`);
  setQuest(Math.min(G.quest + 1, QUESTS.length - 1));
}

// ---------- interaction ----------
function nearestInteract() {
  const px = player.x, pz = player.z;
  if (G.mode === 'horse') return { label: 'Dismount Bramble', act: () => { G.mode = 'foot'; player.x = horse.x + 2; player.z = horse.z; player.y = heightAt(player.x, player.z); } };
  if (G.mode === 'boat') return { label: 'Step ashore', act: () => { G.mode = 'foot'; } };
  if (fishing.state === 'bite') return { label: 'Strike! Reel it in', act: reelFishing };
  if (fishing.state === 'waiting') return { label: 'Reel in the line', act: reelFishing };
  if (nearDock()) return { label: 'Cast a fishing line', act: castFishing };
  for (const sp of SIGNPOSTS) {
    if (dist2(px, pz, sp.x, sp.z) < 4.6) {
      const dest = SIGNPOSTS[(SIGNPOSTS.indexOf(sp) + 1) % SIGNPOSTS.length];
      return { label: `Signpost trail to ${dest.name}`, act: () => useSignpost(sp) };
    }
  }
  if (dist2(px, pz, CAMP.x, CAMP.z) < 5.2) return { label: 'Rest at the lakeside campfire', act: restAtCamp };
  for (const n of NPCS) if (dist2(px, pz, n.x, n.z) < 4.2) return { label: 'Talk to ' + n.name, act: () => talkTo(n) };
  for (const b of BEACONS) if (!b.lit && dist2(px, pz, b.x, b.z) < 5) return { label: 'Light the ' + b.name, act: () => lightBeacon(b) };
  if (dist2(px, pz, horse.x, horse.z) < 4.5) return { label: 'Ride Bramble the horse', act: () => { G.mode = 'horse'; sfx.neigh(); toast('🐴 Bramble', 'Shift to gallop · E to dismount'); } };
  if (dist2(px, pz, boat.x, boat.z) < 6) return { label: 'Sail the little boat', act: () => { G.mode = 'boat'; sfx.splash(); toast('⛵ Fair winds!', 'W/S sail · A/D steer · E step ashore'); } };
  return null;
}
function interact() { const it = nearestInteract(); if (it) it.act(); }
function talkTo(n) {
  n.heading = Math.atan2(player.x - n.x, player.z - n.z);
  if (n.elder && G.quest === 0) {
    dialog('ELDER MARA', 'Ah, a traveller with kind eyes! Tonight is the Festival of First Light, but the vale’s sun shards have scattered and our three beacons stand cold. Gather the 8 shards for me, would you? Follow the golden beams.', 9);
    setTimeout(() => completeQuest(20, 'Gather the 8 sun shards'), 400);
  } else if (n.elder && G.quest === 4) {
    dialog('ELDER MARA', 'Look at them burn — stones, windmill and castle, all answering each other across the vale! You have given Solmere its festival back. Stay, eat, dance… and take this purse, you have earned it.', 9);
    setTimeout(() => { completeQuest(150, 'The Festival of First Light begins!'); fireworks(); }, 400);
  } else if (n.name === 'Keeper Ivo' && G.quest === 2) {
    dialog('KEEPER IVO', 'Mara’s parcel! Lamp oil and festival candles — bless you for crossing the whole vale. The light will shine tonight because of you.', 8);
    setTimeout(() => completeQuest(60, 'Now light the three beacons'), 400);
  } else {
    const lines = {
      'Elder Mara': 'The beacons remember every festival, child. So will we.',
      'Pip the baker': 'Honey rolls, still warm! The festival crowd will eat me out of house and home.',
      'Sella': 'I saw a sun shard glittering by the standing stones. Or was it a firefly with ambitions?',
      'Old Tam': 'In my day we rode Bramble’s grandfather. Twice the horse, half the manners.',
      'Wren': 'Race you to the windmill! …Fine, walk. But I’m counting this as a win.',
      'Keeper Ivo': 'From my lamp room you can see the whole vale — castle, lake, even the snow peaks.',
      'Fenn the miller': 'Wind’s fair today. If you light my beacon, mind the sails — they bite.',
    };
    dialog(n.name.toUpperCase(), lines[n.name] || 'Fine day in the vale!', 5);
  }
}
function lightBeacon(b) {
  b.lit = true; G.beacons++; sfx.bell();
  burst(b.x, heightAt(b.x, b.z) + 6, b.z, '#ffb63e', 60, 3, 9);
  toast('🔥 ' + b.name + ' lit!', `${G.beacons} of 3 beacons burning`);
  if (G.quest === 3 && G.beacons >= 3) setTimeout(() => completeQuest(100, 'Return to Elder Mara'), 600);
}
function fireworks() {
  const cols = ['#ffd23e', '#ff7eb6', '#7ee2ff', '#a8e063', '#b388ff'];
  for (let i = 0; i < 14; i++) setTimeout(() => {
    const x = player.x + rr(-40, 40), z = player.z + rr(-40, 40);
    burst(x, heightAt(x, z) + rr(26, 40), z, cols[i % 5], 70, 9, 3);
    tone(180, 0.5, 'sine', 0.12, -100);
  }, i * 420);
}

function restAtCamp() {
  player.hp = 100;
  player.st = 100;
  sfx.rest();
  burst(CAMP.x, heightAt(CAMP.x, CAMP.z) + 2.2, CAMP.z, '#ffb63e', 30, 2.4, 5.5);
  G.dayT = G.dayT < 0.72 ? 0.735 : 0.3;
  toast('🏕 Rested by the campfire', 'Health and stamina restored · ' + dayName());
}

// ---------- drawing the living vale ----------
function localFrame(x, y, z, heading) {
  const c = Math.cos(heading), s = Math.sin(heading);
  return (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
}
function drawSheep(a) {
  const y = heightAt(a.x, a.z);
  const L = localFrame(a.x, y, a.z, a.heading);
  const moving = a.moving || 0;
  const wool = '#f6f1e3', face = '#4a4038';
  let p = L(0, 0.92, 0);
  part('sphere', p[0], p[1], p[2], 1.25, 1.05, 1.65, wool, a.heading);
  for (const [lx, lz, s] of [[-0.34, 0.3, 0.72], [0.36, -0.18, 0.78], [0, -0.62, 0.7], [-0.2, 0.68, 0.62]]) {
    p = L(lx, 1.28, lz);
    part('sphere', p[0], p[1], p[2], s, s * 0.82, s, '#fffaf0', a.heading);
  }
  const grazeDip = moving > 0.05 ? 0 : Math.max(0, Math.sin(a.graze * 0.55)) * 0.55;
  p = L(0, 1.08 - grazeDip, 1.02 + grazeDip * 0.35);
  part('box', p[0], p[1], p[2], 0.42, 0.5, 0.62, face, a.heading, grazeDip * 0.8);
  for (const ex of [-0.34, 0.34]) {
    p = L(ex, 1.28 - grazeDip, 0.92 + grazeDip * 0.3);
    part('box', p[0], p[1], p[2], 0.34, 0.12, 0.2, face, a.heading, 0, ex > 0 ? -0.5 : 0.5);
  }
  p = L(0, 1.42, 0.78);
  part('sphere', p[0], p[1], p[2], 0.55, 0.42, 0.55, wool, a.heading);
  for (const [lx, lz, ph] of [[-0.34, 0.55, 0], [0.34, 0.55, Math.PI], [-0.34, -0.55, Math.PI], [0.34, -0.55, 0]]) {
    p = L(lx, 0.34, lz);
    part('box', p[0], p[1], p[2], 0.17, 0.72, 0.2, face, a.heading, Math.sin(a.anim + ph) * 0.55 * moving);
  }
  p = L(0, 1.05, -0.92);
  part('sphere', p[0], p[1] + Math.sin(G.time * 5 + a.graze) * 0.05, p[2], 0.34, 0.4, 0.34, wool, a.heading);
}
function drawDeer(a) {
  const y = heightAt(a.x, a.z);
  const L = localFrame(a.x, y, a.z, a.heading);
  const moving = a.moving || 0;
  const coat = '#b07a45', cream = '#f0dcbc';
  let p = L(0, 1.42, 0);
  part('box', p[0], p[1], p[2], 0.78, 0.88, 1.9, coat, a.heading);
  p = L(0, 1.18, 0.08);
  part('box', p[0], p[1], p[2], 0.7, 0.42, 1.7, cream, a.heading);
  for (const [lx, lz] of [[-0.41, 0.35], [0.41, -0.1], [-0.41, -0.55], [0.41, 0.62]]) {
    p = L(lx, 1.58, lz);
    part('sphere', p[0], p[1], p[2], 0.16, 0.16, 0.16, '#fff6e0', a.heading);
  }
  const alert = a.flee > 0 ? 0.35 : 0;
  p = L(0, 2.02 + alert, 1.08);
  part('box', p[0], p[1], p[2], 0.4, 1.05, 0.48, coat, a.heading, 0.62 - alert);
  p = L(0, 2.52 + alert, 1.52);
  part('box', p[0], p[1], p[2], 0.42, 0.48, 0.82, coat, a.heading, 0.18);
  p = L(0, 2.4 + alert, 1.96);
  part('box', p[0], p[1], p[2], 0.3, 0.3, 0.3, '#5d3a1e', a.heading);
  for (const ex of [-0.34, 0.34]) {
    p = L(ex, 2.72 + alert, 1.34);
    part('box', p[0], p[1], p[2], 0.42, 0.11, 0.22, cream, a.heading, 0, ex > 0 ? -0.45 : 0.45);
    p = L(ex * 0.72, 3.12 + alert, 1.22);
    part('box', p[0], p[1], p[2], 0.09, 0.85, 0.09, '#8a6a42', a.heading, -0.25, ex > 0 ? -0.42 : 0.42);
    p = L(ex * 1.25, 3.38 + alert, 1.08);
    part('box', p[0], p[1], p[2], 0.07, 0.5, 0.07, '#8a6a42', a.heading, 0.3, ex > 0 ? -0.8 : 0.8);
  }
  for (const [lx, lz, ph] of [[-0.27, 0.72, 0], [0.27, 0.72, Math.PI], [-0.27, -0.72, Math.PI], [0.27, -0.72, 0]]) {
    p = L(lx, 0.55, lz);
    part('box', p[0], p[1], p[2], 0.19, 1.15, 0.23, coat, a.heading, Math.sin(a.anim + ph) * 0.6 * moving);
  }
  p = L(0, 1.72, -1.06);
  part('cone', p[0], p[1], p[2], 0.34, 0.62, 0.34, cream, a.heading, Math.PI + 0.4);
}
function drawBalloon() {
  const sway = Math.sin(G.time * 0.5) * 0.035;
  const x = balloon.x, y = balloon.y, z = balloon.z;
  part('sphere', x, y, z, 11.5, 13.5, 11.5, '#e2543e', balloon.heading, 0, sway);
  const stripeCols = ['#fdf6ec', '#3e8ce2', '#fdf6ec', '#f2b63e'];
  for (let i = 0; i < 8; i++) {
    const a = balloon.heading + i * Math.PI / 4;
    part('box', x + Math.sin(a) * 5.35, y + 0.4, z + Math.cos(a) * 5.35,
      2.15, 11.6, 0.55, stripeCols[i % 4], a, 0, sway);
  }
  part('sphere', x, y + 6.15, z, 5.2, 2.4, 5.2, '#a03d34', balloon.heading, 0, sway);
  part('cone', x, y - 6.9, z, 4.6, 3.4, 4.6, '#c2503c', balloon.heading, Math.PI, sway);
  for (const [lx, lz] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) {
    part('cyl', x + lx * 0.82, y - 9.4, z + lz * 0.82, 0.09, 4.6, 0.09, '#4a3826',
      balloon.heading, lz * 0.14, -lx * 0.14);
  }
  const flame = 1 + Math.sin(G.time * 11) * 0.22;
  part('cone', x, y - 10.6, z, 1.15 * flame, 2.1 * flame, 1.15 * flame, '#ffb63e', 0, 0, 0, 0.92, 1.35);
  part('box', x, y - 12.5, z, 3.5, 2.3, 3.5, '#8a6238', balloon.heading, 0, sway);
  part('box', x, y - 11.45, z, 3.85, 0.42, 3.85, '#6e4a2c', balloon.heading, 0, sway);
  for (const lx of [-2.05, 2.05]) {
    const c = Math.cos(balloon.heading), s = Math.sin(balloon.heading);
    part('sphere', x + lx * c, y - 12.9, z - lx * s, 0.85, 1.15, 0.85, '#c9b18a', balloon.heading);
  }
  const gy = Math.max(heightAt(x, z), WATER_Y);
  part('sphere', x + 3, gy + 0.16, z + 2, 9.5, 0.22, 9.5, '#1c3a24', 0, 0, 0, 0.22);
}
function drawRainbow(dayF) {
  if (G.weather !== 'Clear' || dayF < 0.42 || dayF > 0.96) return;
  const bands = ['#ff6b5e', '#ffb63e', '#ffd23e', '#7ed957', '#4aa8e8', '#b388ff'];
  const cx = LAKE.x + 6, cz = LAKE.z - 26;
  bands.forEach((col, band) => {
    const radius = 58 - band * 2.1;
    for (let i = 0; i <= 26; i++) {
      const a = i / 26 * Math.PI;
      const x = cx + Math.cos(a) * radius;
      const y = WATER_Y + Math.sin(a) * radius * 0.72;
      if (y < WATER_Y + 1.2) continue;
      part('box', x, y, cz, 5.6, 1.75, 0.5, col, 0, 0, a - Math.PI / 2, 0.34, 0.55);
    }
  });
}
function drawFalls() {
  const gy = heightAt(FALLS.x, FALLS.z);
  const rock = '#7d828c', rockD = '#62676f';
  part('sphere', FALLS.x - 4.6, gy + 4.6, FALLS.z, 7.5, 10.5, 7, rock, 0.4);
  part('sphere', FALLS.x + 4.8, gy + 5.4, FALLS.z + 0.6, 8.2, 12, 7.4, rockD, -0.3);
  part('sphere', FALLS.x, gy + 10.6, FALLS.z, 11.5, 4.6, 7.6, rock, 0.15);
  part('sphere', FALLS.x - 2.5, gy + 12.6, FALLS.z - 0.5, 5.5, 2.6, 5, '#5da24a', 0.2);
  part('sphere', FALLS.x + 3.4, gy + 12.9, FALLS.z + 0.4, 4.6, 2.3, 4.4, '#86c25e', -0.2);
  const sheet = 0.62 + Math.sin(G.time * 3.1) * 0.08;
  part('box', FALLS.x, gy + 5.2, FALLS.z + 3.55, 3.7, 10.6, 0.42, '#bfe6ff', 0, 0.06, 0, sheet, 0.5);
  part('box', FALLS.x - 1.25, gy + 5.0, FALLS.z + 3.85, 1.05, 10.1, 0.3, '#ffffff', 0, 0.06, 0, sheet * 0.85, 0.7);
  part('box', FALLS.x + 1.35, gy + 5.4, FALLS.z + 3.8, 0.85, 9.7, 0.3, '#dff4ff', 0, 0.06, 0, sheet * 0.8, 0.65);
  for (let i = 0; i < 7; i++) {
    const fallT = ((G.time * 0.85 + i / 7) % 1);
    part('sphere', FALLS.x + Math.sin(i * 2.7) * 1.35, gy + 10 - fallT * 9.6, FALLS.z + 4.15,
      0.5, 1.15, 0.5, '#ffffff', 0, 0, 0, 0.55, 0.8);
  }
  part('cyl', FALLS.x, gy + 0.22, FALLS.z + 6.4, 7.6, 0.42, 7.6, '#3f9fd8', 0, 0, 0, 0.82, 0.25);
  part('cyl', FALLS.x, gy + 0.48, FALLS.z + 5.2, 4.4, 0.3, 4.4, '#eaf9ff', 0, 0, 0, 0.5, 0.6);
  for (let i = 0; i < 6; i++) {
    const puff = 0.5 + 0.5 * Math.sin(G.time * 2.2 + i * 1.7);
    part('sphere', FALLS.x + Math.cos(i * 1.9) * 2.4, gy + 0.9 + puff * 0.8, FALLS.z + 5 + Math.sin(i * 1.9) * 1.5,
      1.7 + puff, 1.15 + puff * 0.6, 1.7 + puff, '#ffffff', 0, 0, 0, 0.32, 0.5);
  }
}
function drawCamp(dayF) {
  const gy = heightAt(CAMP.x, CAMP.z);
  const tents = [[-5.5, -2.5, 0.7, '#e2543e'], [5.2, -3.4, -0.8, '#3e8ce2'], [0.5, -7.5, 0.1, '#f2b63e']];
  for (const [dx, dz, ry, col] of tents) {
    const tx = CAMP.x + dx, tz = CAMP.z + dz, ty = heightAt(tx, tz);
    part('prism', tx, ty + 1.55, tz, 4.3, 3.1, 4.8, col, ry);
    part('box', tx + Math.sin(ry) * 2.42, ty + 1.05, tz + Math.cos(ry) * 2.42, 1.35, 2.1, 0.16, '#2c2118', ry);
    part('cyl', tx, ty + 3.45, tz, 0.09, 1.15, 0.09, '#6e4a2c', ry);
    part('box', tx + 0.55, ty + 3.78, tz, 1.15, 0.55, 0.07, '#fdf6ec', ry + Math.sin(G.time * 3 + dx) * 0.16);
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    part('sphere', CAMP.x + Math.cos(a) * 1.75, gy + 0.32, CAMP.z + Math.sin(a) * 1.75, 0.72, 0.58, 0.72, '#8a8d94', a);
  }
  for (const a of [0.4, 2.2, 4.1]) {
    part('cyl', CAMP.x, gy + 0.42, CAMP.z, 0.34, 2.5, 0.34, '#5d3d22', a, Math.PI / 2, 0);
  }
  const fl = 1 + Math.sin(G.time * 10.5) * 0.18;
  part('cone', CAMP.x, gy + 1.35, CAMP.z, 1.75 * fl, 2.7 * fl, 1.75 * fl, '#ff8a3e', G.time * 1.9, 0, 0, 0.94, 1.25);
  part('cone', CAMP.x, gy + 1.2, CAMP.z, 1.0, 1.9 * fl, 1.0, '#ffd23e', -G.time * 2.6, 0, 0, 0.96, 1.5);
  if (dayF < 0.78) part('sphere', CAMP.x, gy + 1.7, CAMP.z, 6.4, 4.6, 6.4, '#ffb63e', 0, 0, 0, 0.13, 1.1);
  for (const [dx, dz, ry] of [[-3.1, 1.8, 1.2], [3.2, 1.5, -1.1], [0.2, 3.6, 0.05]]) {
    const lx = CAMP.x + dx, lz = CAMP.z + dz;
    part('cyl', lx, heightAt(lx, lz) + 0.42, lz, 0.46, 3.4, 0.46, '#8a6238', ry, Math.PI / 2, 0);
  }
  if (Math.random() < 0.4) burst(CAMP.x, gy + 2.5, CAMP.z, '#ffb63e', 1, 0.55, 2.1);
}
function drawPetals(dayF) {
  for (const p of petals) {
    if (p.taken) continue;
    const bob = Math.sin(G.time * 2.1 + p.phase) * 0.16;
    const glow = dayF < 0.62 ? 1.35 : 0.72;
    part('cyl', p.x, p.y + 0.55, p.z, 0.13, 1.15, 0.13, '#2e7d46');
    for (let i = 0; i < 6; i++) {
      const a = p.phase + G.time * 0.55 + i * Math.PI / 3;
      part('sphere', p.x + Math.cos(a) * 0.52, p.y + 1.22 + bob, p.z + Math.sin(a) * 0.52,
        0.72, 0.24, 0.46, i % 2 ? '#ffb7dc' : '#ff7eb6', -a, 0, 0.28, 1, glow);
    }
    part('sphere', p.x, p.y + 1.34 + bob, p.z, 0.52, 0.42, 0.52, '#fff3a0', 0, 0, 0, 1, glow + 0.35);
    part('cyl', p.x, p.y + 5.4, p.z, 0.3, 8.6, 0.3, '#ff9ed2', 0, 0, 0, dayF < 0.62 ? 0.24 : 0.1, 0.95);
    if (Math.random() < 0.1) burst(p.x, p.y + 1.7 + bob, p.z, '#ff9ed2', 1, 0.6, 1.4);
  }
}
function drawButterflies(dayF) {
  if (dayF < 0.4 || G.weather === 'Rain') return;
  for (const b of butterflies) {
    const x = b.cx + Math.cos(b.a) * b.r;
    const z = b.cz + Math.sin(b.a * 1.35) * b.r * 0.72;
    const y = heightAt(x, z) + b.h + Math.sin(G.time * 2.4 + b.a * 5) * 0.45;
    const flap = Math.sin(G.time * 17 + b.a * 9) * 0.95;
    const heading = -b.a;
    part('box', x, y, z, 0.13, 0.13, 0.62, '#33404f', heading);
    part('box', x - Math.cos(b.a) * 0.42, y + Math.abs(flap) * 0.22, z + Math.sin(b.a) * 0.42,
      0.82, 0.05, 0.58, b.col, heading, 0, flap, 0.94, 0.45);
    part('box', x + Math.cos(b.a) * 0.42, y + Math.abs(flap) * 0.22, z - Math.sin(b.a) * 0.42,
      0.82, 0.05, 0.58, b.col, heading, 0, -flap, 0.94, 0.45);
  }
}
function drawWildlife(sky) {
  drawRainbow(sky.dayF);
  drawBalloon();
  drawFalls();
  drawCamp(sky.dayF);
  for (const s of sheep) drawSheep(s);
  for (const d of deer) drawDeer(d);
  drawPetals(sky.dayF);
  drawButterflies(sky.dayF);
  drawSignposts(sky.dayF);
  drawFox();
  drawFishing();
}

// ---------- update ----------
function collide(x, z, r) {
  for (const c of colliders) {
    const d = dist2(x, z, c.x, c.z), min = c.r + r;
    if (d < min && d > 0.001) { x = c.x + (x - c.x) / d * min; z = c.z + (z - c.z) / d * min; }
  }
  return [clamp(x, -WORLD - 30, WORLD + 30), clamp(z, -WORLD - 30, WORLD + 30)];
}
function update(dt) {
  G.time += dt;
  G.dayT = (G.dayT + dt / 300) % 1;
  G.weatherT -= dt;
  if (G.weatherT < 0) { G.weather = ['Clear', 'Clear', 'Cloudy', 'Rain'][Math.floor(rnd() * 4)]; G.weatherT = rr(70, 130); }
  for (const c of clouds) { c.x += c.v * dt * (G.weather === 'Rain' ? 2.2 : 1); if (c.x > 340) c.x = -340; }
  updateWildlife(dt);
  // NPC wander
  for (const n of NPCS) {
    n.wait -= dt;
    const d = dist2(n.x, n.z, n.tx, n.tz);
    if (d < 0.6 || n.wait < -14) {
      n.tx = n.home[0] + rr(-n.wander, n.wander); n.tz = n.home[1] + rr(-n.wander, n.wander); n.wait = rr(1, 5);
    } else if (n.wait <= 0 && dist2(player.x, player.z, n.x, n.z) > 3.4) {
      const a = Math.atan2(n.tx - n.x, n.tz - n.z);
      n.heading = a; n.x += Math.sin(a) * dt * 1.5; n.z += Math.cos(a) * dt * 1.5; n.anim += dt * 6;
    }
  }
  if (!G.started || G.paused) return;
  // movement input (camera relative)
  const fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  if (G.mode === 'boat') {
    boat.heading += strafe * dt * 0.9;
    const sp = fwd * (sprint ? 15 : 8.5);
    boat.x += Math.sin(boat.heading) * sp * dt;
    boat.z += Math.cos(boat.heading) * sp * dt;
    boat.x = clamp(boat.x, -WORLD - 60, WORLD + 60); boat.z = clamp(boat.z, -WORLD - 60, WORLD + 60);
    if (heightAt(boat.x, boat.z) > WATER_Y - 0.4 && fwd !== 0) { // run aground: nudge back
      boat.x -= Math.sin(boat.heading) * sp * dt * 1.6; boat.z -= Math.cos(boat.heading) * sp * dt * 1.6;
    }
    player.x = boat.x; player.z = boat.z; player.y = WATER_Y + 1.15; player.heading = boat.heading;
    player.anim += dt * 2;
  } else {
    const mount = G.mode === 'horse';
    const baseSpeed = mount ? (sprint ? 24 : 13) : (sprint && player.st > 1 ? 11.5 : 6.8);
    const moving = fwd !== 0 || strafe !== 0;
    if (moving) {
      const moveA = G.camYaw + Math.atan2(strafe, fwd);
      // smooth-turn heading toward move direction
      let diff = ((moveA - player.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      player.heading += clamp(diff, -dt * 9, dt * 9);
      const inWater = !mount && heightAt(player.x, player.z) < WATER_Y - 0.5;
      const sp = baseSpeed * (inWater ? 0.45 : 1);
      let nx = player.x + Math.sin(moveA) * sp * dt, nz = player.z + Math.cos(moveA) * sp * dt;
      [nx, nz] = collide(nx, nz, mount ? 1.1 : 0.55);
      player.x = nx; player.z = nz; player.speed = sp;
      player.anim += dt * (mount ? sp * 0.62 : sp * 1.35);
      if (sprint && !mount) player.st = Math.max(0, player.st - dt * 17);
    } else player.speed = 0;
    if (!sprint) player.st = Math.min(100, player.st + dt * 13);
    const groundY = Math.max(heightAt(player.x, player.z), WATER_Y - 0.55);
    if (keys.Space && player.grounded && !mount) { player.vy = 8.6; player.grounded = false; }
    if (!player.grounded) {
      player.vy -= 24 * dt; player.y += player.vy * dt;
      if (player.y <= groundY) { player.y = groundY; player.vy = 0; player.grounded = true; }
    } else player.y = lerp(player.y, groundY, clamp(dt * 14, 0, 1));
    if (mount) { horse.x = player.x; horse.z = player.z; horse.heading = player.heading; horse.anim = player.anim; }
  }
  player.hp = Math.min(100, player.hp + dt * 1.2);
  // shard pickup
  if (G.quest >= 1) for (const s of shards) {
    if (!s.taken && dist2(player.x, player.z, s.x, s.z) < 3.2 && Math.abs(player.y + 1.4 - s.y) < 4) {
      s.taken = true; G.shards++; sfx.chime();
      burst(s.x, s.y, s.z, '#ffd23e', 34, 3.5, 6);
      toast(`✦ Sun shard ${G.shards} / 8`, G.shards >= 8 ? '' : 'The vale grows brighter…');
      if (G.quest === 1 && G.shards >= 8) setTimeout(() => completeQuest(50, 'Deliver Mara’s parcel to the lighthouse'), 500);
    }
  }
  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.t += dt;
    if (p.t > p.life) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.z += p.vz * dt; p.y += p.vy * dt; p.vy -= 7.5 * dt;
  }
  if (AC && G.dayT > 0.27 && G.dayT < 0.72 && Math.random() < dt * 0.14) sfx.bird();
}

// ---------- sky / lighting ----------
function skyState() {
  const t = G.dayT, ang = (t - 0.25) * Math.PI * 2; // sunrise at .25
  const sunEl = Math.sin(ang), sunAz = Math.cos(ang);
  const dayF = clamp(sunEl * 2.9 + 0.42, 0, 1);
  const duskF = clamp(1 - Math.abs(sunEl) * 3.2, 0, 1) * (sunEl > -0.25 ? 1 : 0);
  let sky = mixc(hex('#101e3c'), hex('#6fb7f2'), dayF);
  sky = mixc(sky, hex('#ff8f4d'), duskF * 0.62);
  if (G.weather === 'Rain') sky = mixc(sky, hex('#5a6b7d'), 0.55);
  else if (G.weather === 'Cloudy') sky = mixc(sky, hex('#a8bccb'), 0.4);
  const sunCol = mixc(hex('#54648c'), hex('#fff2d8'), dayF);
  const amb = mixc(hex('#4d5f86'), hex('#a8bed8'), dayF);
  const fogFar = G.weather === 'Rain' ? 190 : G.weather === 'Cloudy' ? 300 : 430;
  return { sky, sunDir: [sunAz * 0.75, Math.max(sunEl, -0.35), 0.42], sunCol, amb, dayF, duskF, fogFar, sunEl, sunAz };
}

// ---------- render ----------
const markerCtx = $('markers').getContext('2d');
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 1.6);
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  $('markers').width = innerWidth; $('markers').height = innerHeight;
  gl.viewport(0, 0, canvas.width, canvas.height);
}
addEventListener('resize', resize); resize();

function render() {
  const sky = skyState();
  gl.clearColor(sky.sky[0], sky.sky[1], sky.sky[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  // camera
  const focus = G.started || SHOT ? [player.x, player.y + 2.4, player.z] : [0, 9, 34];
  const yaw = G.started || SHOT ? G.camYaw : G.time * 0.045 + 2.4;
  const pitch = G.started || SHOT ? G.camPitch : 0.3;
  const dist = G.started || SHOT ? G.camDist : 46;
  const eye = [focus[0] - Math.sin(yaw) * Math.cos(pitch) * dist,
               focus[1] + Math.sin(pitch) * dist,
               focus[2] - Math.cos(yaw) * Math.cos(pitch) * dist];
  eye[1] = Math.max(eye[1], heightAt(eye[0], eye[2]) + 1.6);
  VP = mul(persp(1.02, canvas.width / canvas.height, 0.1, 900), lookAt(eye, focus, [0, 1, 0]));
  gl.uniform3fv(U.sunDir, sky.sunDir); gl.uniform3fv(U.sunCol, sky.sunCol);
  gl.uniform3fv(U.amb, sky.amb); gl.uniform3fv(U.fogCol, sky.sky);
  gl.uniform1f(U.fogNear, 90); gl.uniform1f(U.fogFar, sky.fogFar);
  // sun + moon
  const sunPos = [eye[0] + sky.sunAz * 380, eye[1] + sky.sunEl * 330 + 30, eye[2] + 210];
  if (sky.sunEl > -0.18) part('sphere', sunPos[0], sunPos[1], sunPos[2], 34, 34, 34, sky.duskF > 0.4 ? '#ffab4a' : '#fff3c4', 0, 0, 0, 1, 1.6);
  if (sky.dayF < 0.45) part('sphere', eye[0] - sky.sunAz * 380, eye[1] - sky.sunEl * 300 + 60, eye[2] - 180, 20, 20, 20, '#e8efff', 0, 0, 0, 1, 1.1);
  // world + water
  draw(worldBuf, IDENT);
  const wob = Math.sin(G.time * 1.4) * 0.07;
  draw(waterBuf, compose(0, WATER_Y + wob, 0), mixc(hex('#ffffff'), sky.sky, 0.35), 0.78);
  // clouds
  const cloudCol = G.weather === 'Rain' ? '#6b7a8a' : mixc(hex('#3a4a66'), hex('#ffffff'), sky.dayF);
  for (const c of clouds) {
    part('sphere', c.x, c.y, c.z, c.s * 2.2, c.s * 0.52, c.s * 1.25, cloudCol, 0, 0, 0, G.weather === 'Clear' ? 0.82 : 0.96);
    part('sphere', c.x + c.s * 0.7, c.y + c.s * 0.16, c.z + 2, c.s * 1.4, c.s * 0.44, c.s, cloudCol, 0, 0, 0, G.weather === 'Clear' ? 0.82 : 0.96);
  }
  // windmill blades
  const wy = heightAt(WINDMILL.x, WINDMILL.z);
  for (let i = 0; i < 4; i++) {
    const a = G.time * 0.55 + i * Math.PI / 2;
    part('box', WINDMILL.x + Math.cos(a) * 3.6, wy + 12.6 + Math.sin(a) * 3.6, WINDMILL.z + 3.1, 1.5, 6.4, 0.16, '#fdf6ec', 0, 0, a + Math.PI / 2);
  }
  part('sphere', WINDMILL.x, wy + 12.6, WINDMILL.z + 3.2, 0.9, 0.9, 0.9, '#6e4a2c');
  // lighthouse lamp + rotating beam at dusk/night
  const ly = heightAt(LIGHTHOUSE.x, LIGHTHOUSE.z);
  part('sphere', LIGHTHOUSE.x, ly + 18.2, LIGHTHOUSE.z, 1.7, 1.7, 1.7, '#ffe9a0', 0, 0, 0, 1, sky.dayF < 0.7 ? 1.5 : 0.4);
  if (sky.dayF < 0.72) {
    const a = G.time * 0.45;
    part('cone', LIGHTHOUSE.x + Math.cos(a) * 26, ly + 17.4, LIGHTHOUSE.z + Math.sin(a) * 26, 7, 52, 7, '#fff2b0', 0, Math.PI / 2, 0, 0.13, 0.8);
  }
  // castle flag
  const cy = heightAt(CASTLE.x, CASTLE.z);
  part('cyl', CASTLE.x, cy + 19.5, CASTLE.z, 0.14, 4.6, 0.14, '#4a3826');
  part('box', CASTLE.x + 1.15, cy + 21.2, CASTLE.z, 2.3, 1.15, 0.07, '#7a4a9c', Math.sin(G.time * 2.4) * 0.18);
  // lanterns glow
  for (const L of LANTERNS) {
    part('box', L.x, L.y, L.z, 0.42, 0.55, 0.42, '#ffca6a', 0, 0, 0, 1, sky.dayF < 0.75 ? 1.25 : 0.25);
    part('cone', L.x, L.y + 0.48, L.z, 0.62, 0.4, 0.62, '#33404f');
  }
  // beacons
  for (const b of BEACONS) {
    const by = heightAt(b.x, b.z);
    part('cyl', b.x, by + 1.6, b.z, 1.5, 3.2, 1.5, '#8b909c');
    part('cyl', b.x, by + 3.5, b.z, 1.9, 0.7, 1.9, '#5d4630');
    if (b.lit) {
      const fl = 1 + Math.sin(G.time * 9 + b.x) * 0.16;
      part('cone', b.x, by + 5.1, b.z, 2.3 * fl, 3.6 * fl, 2.3 * fl, '#ff8a3e', G.time * 1.7, 0, 0, 0.92, 1.1);
      part('cone', b.x, by + 5.0, b.z, 1.3, 2.5 * fl, 1.3, '#ffd23e', -G.time * 2.3, 0, 0, 0.95, 1.4);
      part('cyl', b.x, by + 16, b.z, 0.7, 22, 0.7, '#ffb63e', 0, 0, 0, 0.16, 0.9);
      if (Math.random() < 0.35) burst(b.x, by + 6.4, b.z, '#ffb63e', 1, 0.7, 2.4);
    }
  }
  // sun shards + beams
  for (const s of shards) {
    if (s.taken) continue;
    const bobY = s.y + Math.sin(G.time * 2.2 + s.x) * 0.35;
    part('cone', s.x, bobY + 0.55, s.z, 0.85, 1.3, 0.85, '#ffd23e', G.time * 2.4, 0, 0, 1, 0.95);
    part('cone', s.x, bobY - 0.55, s.z, 0.85, 1.3, 0.85, '#ffb63e', G.time * 2.4, Math.PI, 0, 1, 0.95);
    part('cyl', s.x, bobY + 13, s.z, 0.55, 26, 0.55, '#ffd23e', 0, 0, 0, 0.2, 0.9);
  }
  // quest target beam
  const qt = G.started ? QUESTS[G.quest].target() : null;
  if (qt && G.quest !== 1) {
    const qy = (qt.y !== undefined ? qt.y : heightAt(qt.x, qt.z)) + 2;
    part('cyl', qt.x, qy + 15, qt.z, 0.8, 30, 0.8, '#ffe97a', 0, 0, 0, 0.22, 1.0);
    part('cone', qt.x, qy + 3.4 + Math.sin(G.time * 3) * 0.4, qt.z, 0.9, 1.5, 0.9, '#ffd23e', G.time * 2, Math.PI, 0, 1, 1.0);
  }
  // NPCs + horse + boat + player
  for (const n of NPCS) {
    const ny = heightAt(n.x, n.z);
    const moving = dist2(n.x, n.z, n.tx, n.tz) > 0.6 && n.wait <= 0;
    drawPerson(n.x, ny, n.z, n.heading, n.anim, moving ? 0.55 : 0, n.shirt, n.skin, n.hair,
      { hat: n.elder ? '#7a4a9c' : null, wave: n.elder && G.quest === 0, scarf: n.elder ? '#ffd97a' : null });
  }
  if (G.mode !== 'horse') drawHorse(horse.x, heightAt(horse.x, horse.z), horse.z, horse.heading, G.time * 1.6, 0.06);
  drawBoat(boat.x, WATER_Y + Math.sin(G.time * 1.7) * 0.14, boat.z, boat.heading);
  if (G.mode === 'horse') {
    drawHorse(player.x, player.y, player.z, player.heading, player.anim, clamp(player.speed / 16, 0, 1.25));
    const c = Math.cos(player.heading), s = Math.sin(player.heading);
    drawPerson(player.x, player.y + 2.15, player.z, player.heading, player.anim, 0.25, '#2e7d8c', '#f2c49b', '#4a2c14', { scarf: '#e2543e', pack: true });
  } else if (G.mode === 'boat') {
    drawPerson(player.x, player.y, player.z, player.heading, 0, 0, '#2e7d8c', '#f2c49b', '#4a2c14', { scarf: '#e2543e', pack: true });
  } else {
    const inWater = heightAt(player.x, player.z) < WATER_Y - 0.5;
    drawPerson(player.x, player.y + (inWater ? -0.55 : 0), player.z, player.heading, player.anim,
      clamp(player.speed / 7, 0, 1.35), '#2e7d8c', '#f2c49b', '#4a2c14', { scarf: '#e2543e', pack: true });
  }
  drawWildlife(sky);
  // birds
  if (sky.dayF > 0.35 && G.weather !== 'Rain') for (const b of birds) {
    const a = G.time * b.sp + b.a, bx = b.cx + Math.cos(a) * b.r, bz = b.cz + Math.sin(a) * b.r, by = b.h + Math.sin(G.time + b.a) * 2;
    const flap = Math.sin(G.time * 9 + b.a * 7) * 0.75;
    part('box', bx, by, bz, 0.5, 0.22, 1.1, '#33404f', -a);
    part('box', bx - Math.cos(a) * 0.85, by + flap * 0.4, bz + Math.sin(a) * 0.85, 1.7, 0.08, 0.55, '#4a5a6e', -a, 0, flap);
    part('box', bx + Math.cos(a) * 0.85, by + flap * 0.4, bz - Math.sin(a) * 0.85, 1.7, 0.08, 0.55, '#4a5a6e', -a, 0, -flap);
  }
  // fireflies + stars at night
  if (sky.dayF < 0.4) {
    for (const f of fireflies) {
      const tw = 0.5 + 0.5 * Math.sin(G.time * 2.6 + f.p);
      if (tw > 0.35) part('sphere', f.x + Math.sin(G.time * 0.7 + f.p) * 1.6, f.y + Math.sin(G.time * 1.3 + f.p) * 0.4, f.z, 0.17, 0.17, 0.17, '#d8ff8a', 0, 0, 0, tw, 1.6);
    }
    seed = 999;
    for (let i = 0; i < 220; i++) {
      const a = rnd() * Math.PI * 2, e = 0.18 + rnd() * 1.2;
      part('sphere', eye[0] + Math.cos(a) * Math.cos(e) * 760, eye[1] + Math.sin(e) * 560, eye[2] + Math.sin(a) * Math.cos(e) * 760,
        1.7, 1.7, 1.7, '#ffffff', 0, 0, 0, (1 - sky.dayF / 0.4) * (0.4 + rnd() * 0.6), 1.4);
    }
  }
  // rain
  if (G.weather === 'Rain') {
    seed = 4242;
    for (let i = 0; i < 340; i++) {
      const rx = player.x + (rnd() - 0.5) * 90, rz = player.z + (rnd() - 0.5) * 90;
      const ry = player.y + 26 - ((G.time * 34 + rnd() * 26) % 26);
      part('box', rx, ry, rz, 0.045, 1.15, 0.045, '#bcd8f2', 0, 0, 0.16, 0.55, 0.25);
    }
  }
  // particles
  for (const p of particles) {
    const a = 1 - p.t / p.life;
    part('sphere', p.x, p.y, p.z, 0.3, 0.3, 0.3, p.color, 0, 0, 0, a, 1.3);
  }
  drawMarkers(eye, focus, qt);
}
function project(x, y, z) {
  const m = VP;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13],
    cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.1) return null;
  return [(cx / cw * 0.5 + 0.5) * innerWidth, (0.5 - cy / cw * 0.5) * innerHeight, cw];
}
function drawMarkers(eye, focus, qt) {
  const ctx = markerCtx;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (!G.started) return;
  ctx.textAlign = 'center'; ctx.font = '700 12.5px "Segoe UI", sans-serif';
  for (const n of NPCS) {
    if (dist2(player.x, player.z, n.x, n.z) > 55) continue;
    const p = project(n.x, heightAt(n.x, n.z) + 3.05, n.z);
    if (!p) continue;
    ctx.fillStyle = 'rgba(6,16,30,0.55)';
    const w = ctx.measureText(n.name).width + 16;
    ctx.beginPath(); ctx.roundRect(p[0] - w / 2, p[1] - 11, w, 20, 10); ctx.fill();
    ctx.fillStyle = n.elder ? '#ffd97a' : '#eaf4ff';
    ctx.fillText((n.elder && G.quest === 0 ? '❗ ' : '') + n.name, p[0], p[1] + 3.5);
  }
  const labels = [['🏰 Castle Rock', CASTLE], ['🗼 Lighthouse', LIGHTHOUSE], ['🌾 Windmill', WINDMILL], ['🪨 Standing Stones', STONES], ['🏡 Solmere Village', VILLAGE], ['💧 Crystal Falls', FALLS], ['🏕 Lakeside Camp', CAMP]];
  ctx.font = '700 13px "Segoe UI", sans-serif';
  for (const [name, L] of labels) {
    const d = dist2(player.x, player.z, L.x, L.z);
    if (d < 42 || d > 260) continue;
    const p = project(L.x, heightAt(L.x, L.z) + 17, L.z);
    if (!p || p[0] < 0 || p[0] > innerWidth) continue;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 6;
    ctx.fillText(`${name} · ${Math.round(d)}m`, p[0], p[1]);
    ctx.shadowBlur = 0;
  }
  if (qt) {
    const qy = (qt.y !== undefined ? qt.y : heightAt(qt.x, qt.z)) + 6.4;
    const p = project(qt.x, qy, qt.z);
    if (p) {
      ctx.fillStyle = '#ffd23e'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(clamp(p[0], 36, innerWidth - 36), clamp(p[1], 70, innerHeight - 90), 13, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#5d4300'; ctx.font = '900 15px sans-serif';
      ctx.fillText('!', clamp(p[0], 36, innerWidth - 36), clamp(p[1], 70, innerHeight - 90) + 5);
    }
  }
}

// ---------- minimap / big map / HUD ----------
const mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = 336;
(function paintMap() {
  const ctx = mapBase.getContext('2d'), img = ctx.createImageData(336, 336);
  for (let j = 0; j < 336; j++) for (let i = 0; i < 336; i++) {
    const x = (i / 336 - 0.5) * WORLD * 2.15, z = (j / 336 - 0.5) * WORLD * 2.15, h = heightAt(x, z);
    let c;
    if (h < WATER_Y) c = [46, 127, 194];
    else if (h < WATER_Y + 0.6) c = [236, 217, 160];
    else if (h > 30) c = [244, 248, 255];
    else if (h > 19) c = [138, 141, 148];
    else if (roadDist(x, z) < 3.2) c = [180, 148, 102];
    else c = [86 + h * 3, 150 + h * 2, 66];
    const o = (j * 336 + i) * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
})();
function drawMap(canvasEl, big) {
  const ctx = canvasEl.getContext('2d'), S = canvasEl.width;
  ctx.clearRect(0, 0, S, S);
  ctx.drawImage(mapBase, 0, 0, S, S);
  const P = (x, z) => [ (x / (WORLD * 2.15) + 0.5) * S, (z / (WORLD * 2.15) + 0.5) * S ];
  const dot = (x, z, col, r, label) => {
    const [px, py] = P(x, z);
    ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill(); ctx.stroke();
    if (label && big) { ctx.fillStyle = '#fff'; ctx.font = '700 15px sans-serif'; ctx.textAlign = 'left'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.fillText(label, px + 9, py + 5); ctx.shadowBlur = 0; }
  };
  dot(VILLAGE.x, VILLAGE.z, '#ffb63e', big ? 7 : 5, '🏡 Village');
  dot(CASTLE.x, CASTLE.z, '#b388ff', big ? 7 : 5, '🏰 Castle');
  dot(LIGHTHOUSE.x, LIGHTHOUSE.z, '#ff6b5e', big ? 7 : 5, '🗼 Lighthouse');
  dot(WINDMILL.x, WINDMILL.z, '#7ee2ff', big ? 6 : 4, '🌾 Windmill');
  dot(STONES.x, STONES.z, '#c8ccd4', big ? 6 : 4, '🪨 Stones');
  dot(LAKE.x, LAKE.z, '#4aa8e8', big ? 6 : 4, '⛵ Lake');
  for (const s of shards) if (!s.taken) dot(s.x, s.z, '#ffd23e', big ? 4.5 : 3);
  for (const p of petals) if (!p.taken) dot(p.x, p.z, '#ff7eb6', big ? 4.5 : 3);
  dot(CAMP.x, CAMP.z, '#ff8a3e', big ? 6 : 4, '🏕 Camp');
  dot(FALLS.x, FALLS.z, '#7ee2ff', big ? 6 : 4, '💧 Crystal Falls');
  dot(balloon.x, balloon.z, '#e2543e', big ? 5 : 3.5, '🎈 Balloon');
  const qt = G.started ? QUESTS[G.quest].target() : null;
  if (qt) { const [px, py] = P(qt.x, qt.z); ctx.strokeStyle = '#ffd23e'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px, py, (big ? 13 : 9) + Math.sin(G.time * 4) * 2.5, 0, 7); ctx.stroke(); }
  // player arrow
  const [px, py] = P(player.x, player.z), a = Math.atan2(Math.sin(player.heading), -Math.cos(player.heading));
  ctx.save(); ctx.translate(px, py); ctx.rotate(a);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#223'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, -(big ? 13 : 9)); ctx.lineTo(big ? 8 : 6, big ? 10 : 7); ctx.lineTo(-(big ? 8 : 6), big ? 10 : 7); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  if (!big) { ctx.fillStyle = '#fff'; ctx.font = '800 15px sans-serif'; ctx.textAlign = 'center'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.fillText('N', S / 2, 20); ctx.shadowBlur = 0; }
}
let mapOpen = false;
function toggleMap() { mapOpen = !mapOpen; $('bigmap').style.display = mapOpen ? 'flex' : 'none'; if (mapOpen) drawMap($('bigmapCanvas'), true); }
function updateHUD() {
  $('hpFill').style.width = player.hp + '%';
  $('stFill').style.width = player.st + '%';
  $('coins').innerHTML = `🪙 ${G.coins} &nbsp;·&nbsp; ✦ Shards ${G.shards}/8 &nbsp;·&nbsp; 🔥 Beacons ${G.beacons}/3<br>🌸 Moonpetals ${G.petals}/6 &nbsp;·&nbsp; 🐟 Fish ${G.fish}`;
  $('clock').textContent = `${dayName()} · ${G.weather === 'Rain' ? '🌧 Rain' : G.weather === 'Cloudy' ? '☁ Cloudy' : '☀ Clear'}`;
  const qt = G.started ? QUESTS[G.quest].target() : null;
  $('questDist').textContent = qt ? `◆ ${Math.round(dist2(player.x, player.z, qt.x, qt.z))} m to objective` : '';
  // compass
  const inner = $('compassInner'); inner.innerHTML = '';
  const names = [[0, 'N'], [Math.PI / 2, 'E'], [Math.PI, 'S'], [Math.PI * 1.5, 'W']];
  for (const [ang, label] of names) {
    let rel = ((ang - G.camYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(rel) > 1.15) continue;
    const el = document.createElement('div'); el.className = 'tick'; el.textContent = label;
    el.style.left = (50 + rel / 1.15 * 50) + '%'; inner.appendChild(el);
  }
  if (qt) {
    const ang = Math.atan2(qt.x - player.x, -(qt.z - player.z));
    let rel = ((ang - G.camYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    rel = clamp(rel, -1.12, 1.12);
    const el = document.createElement('div'); el.className = 'pin';
    el.style.left = (50 + rel / 1.15 * 50) + '%'; inner.appendChild(el);
  }
  const it = G.started && !mapOpen ? nearestInteract() : null;
  const pr = $('prompt');
  if (it) { pr.innerHTML = `<b>E</b>${it.label}`; pr.style.display = 'block'; } else pr.style.display = 'none';
  drawMap($('minimap'), false);
  if (mapOpen) drawMap($('bigmapCanvas'), true);
}

// ---------- screenshot presets (?shot=cover|quest|ride|night) ----------
function applyShot() {
  if (!SHOT) return;
  G.started = true; $('title').style.display = 'none';
  if (SHOT === 'cover') {
    G.dayT = 0.675; G.weather = 'Clear'; setQuest(1); G.shards = 3; G.coins = 45;
    shards.slice(0, 3).forEach(s => s.taken = true);
    player.x = 9; player.z = 72; player.heading = Math.PI + 0.25; player.y = heightAt(9, 72);
    horse.x = 14.5; horse.z = 68; horse.heading = -2.4;
    balloon.x = -36; balloon.z = -8; balloon.baseY = 30; balloon.heading = 0.9;
    sheep[0].x = 17; sheep[0].z = 59; sheep[1].x = 20.5; sheep[1].z = 63; sheep[2].x = 14; sheep[2].z = 56;
    fox.x = 5.6; fox.z = 67.5; fox.heading = Math.PI + 0.3; fox.sit = 1;
    G.petals = 1; petals[3].taken = true;
    G.camYaw = Math.PI + 0.38; G.camPitch = 0.23; G.camDist = 16.5;
  } else if (SHOT === 'quest') {
    G.dayT = 0.36; G.weather = 'Clear'; setQuest(0); G.coins = 20;
    player.x = 5.5; player.z = 43; player.heading = Math.PI + 0.45; player.y = heightAt(5.5, 43);
    horse.x = 13; horse.z = 48; horse.heading = 2.2;
    balloon.x = 34; balloon.z = -16; balloon.y = 50;
    sheep[0].x = -2; sheep[0].z = 52; sheep[1].x = 1.5; sheep[1].z = 55;
    fox.x = 8.6; fox.z = 46.5; fox.heading = Math.PI + 0.8; fox.sit = 1;
    G.camYaw = Math.PI + 0.95; G.camPitch = 0.3; G.camDist = 13.5;
    dialog('ELDER MARA', 'Ah, a traveller with kind eyes! Tonight is the Festival of First Light — gather the 8 sun shards and relight our three beacons.', 60);
  } else if (SHOT === 'ride') {
    G.dayT = 0.695; G.weather = 'Clear'; setQuest(2); G.shards = 8; G.coins = 110;
    shards.forEach(s => s.taken = true);
    G.mode = 'horse';
    player.x = 104; player.z = 119; player.heading = Math.atan2(LIGHTHOUSE.x - 104, LIGHTHOUSE.z - 119);
    player.y = heightAt(104, 119); player.speed = 22; player.anim = 2.2;
    balloon.x = 132; balloon.z = 88; balloon.baseY = 32;
    deer[3].x = 112; deer[3].z = 108; deer[4].x = 116; deer[4].z = 114;
    fox.x = 99; fox.z = 124; fox.heading = player.heading; fox.anim = 1.7; fox.moving = 1.2;
    G.petals = 4; petals.slice(0, 4).forEach(p => p.taken = true);
    G.camYaw = player.heading + 0.55; G.camPitch = 0.22; G.camDist = 17;
    toast('🐴 Riding to the lighthouse', 'Deliver Mara’s parcel to Keeper Ivo');
  } else if (SHOT === 'night') {
    G.dayT = 0.84; G.weather = 'Clear'; setQuest(3); G.shards = 8; G.coins = 170; G.beacons = 2;
    shards.forEach(s => s.taken = true);
    BEACONS[0].lit = BEACONS[1].lit = true;
    player.x = STONES.x - 12; player.z = STONES.z + 10; player.heading = Math.atan2(STONES.x - player.x, STONES.z - player.z);
    player.y = heightAt(player.x, player.z);
    balloon.x = 96; balloon.z = 76; balloon.y = 54;
    deer[0].x = 74; deer[0].z = 130; deer[1].x = 78; deer[1].z = 124;
    fox.x = 57.5; fox.z = 122.5; fox.heading = player.heading; fox.sit = 1;
    G.petals = 5; petals.forEach((p, i) => { if (i !== 2) p.taken = true; });
    G.camYaw = player.heading - 0.25; G.camPitch = 0.18; G.camDist = 16;
    toast('🔥 Standing Stones beacon lit!', '2 of 3 beacons burning');
  }
}
applyShot();

// ---------- main loop ----------
let lastT = performance.now(), hudT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastT) / 1000, 0, 0.05); lastT = now;
  update(SHOT ? dt * 0.25 : dt);
  render();
  hudT -= dt;
  if (hudT <= 0) { hudT = 0.12; updateHUD(); }
}
requestAnimationFrame(frame);
