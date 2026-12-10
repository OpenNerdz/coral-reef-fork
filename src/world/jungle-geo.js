// The building blocks of the jungle's plants (jungle-species.js), ported from the owner's Isla Tormenta
// (veg/geometry.js): bark tubes, arching fronds, leafy twigs folded into a diamond, hanging lianas, rosettes.
// Every plant is one mesh using the one atlas (jungle-atlas.js). Per vertex:
//   position, normal, uv
//   aCol  = (r, g, b, 0)               a tint on the atlas texel, with the plant's own shade (crown depth) in it
//   aWind = (bend, flutter, thru, 0)   metres it sways at full wind, leaf flutter, how much light shines through
// No three.js here: it runs in a worker.
import { REG, uvIn, BLADE_FOOT } from './jungle-atlas.js';
export { REG };

export class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const l = this.length() || 1; return this.divideScalar(l); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  lerp(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
  crossVectors(a, b) {
    const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
    return this.set(x, y, z);
  }
  /** Rotation about a unit axis (Rodrigues). */
  applyAxisAngle(k, a) {
    const c = Math.cos(a), s = Math.sin(a), d = this.dot(k) * (1 - c);
    const x = this.x * c + (k.y * this.z - k.z * this.y) * s + k.x * d;
    const y = this.y * c + (k.z * this.x - k.x * this.z) * s + k.y * d;
    const z = this.z * c + (k.x * this.y - k.y * this.x) * s + k.z * d;
    return this.set(x, y, z);
  }
}
const UP = new V3(0, 1, 0);
const tmpA = new V3(), tmpB = new V3(), tmpC = new V3();

export class GB {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.w = []; this.i = []; }
  v(x, y, z, nx, ny, nz, uv, r, g, b, bend, flut, thru = 0) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(uv[0], uv[1]); this.c.push(r, g, b, 0); this.w.push(bend, flut, thru, 0);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  get tris() { return this.i.length / 3; }
  /** Plain arrays, ready to post from a worker: { position, normal, uv, col, wind, index, bounds }. */
  build() {
    const nv = this.p.length / 3;
    const position = new Float32Array(this.p);
    let y0 = Infinity, y1 = -Infinity, r = 0;
    for (let k = 0; k < nv; k++) {
      const x = position[k * 3], y = position[k * 3 + 1], z = position[k * 3 + 2];
      y0 = Math.min(y0, y); y1 = Math.max(y1, y); r = Math.max(r, Math.hypot(x, z));
    }
    // aWind.w: how high up the plant a vertex is, 0 at its foot, 1 at its top (light when there are no shadows)
    const wind = new Float32Array(this.w);
    for (let k = 0; k < nv; k++) wind[k * 4 + 3] = Math.max(0, Math.min(1, position[k * 3 + 1] / Math.max(0.5, y1)));
    return {
      position, normal: new Float32Array(this.n), uv: new Float32Array(this.uv), col: new Float32Array(this.c), wind,
      index: nv < 65536 ? new Uint16Array(this.i) : new Uint32Array(this.i),
      bounds: { y0, y1, r }, tris: this.i.length / 3,
    };
  }
}

/** The bark photo is dark: lift it to a grey-brown (Isla's). */
export const BARK = [1.45, 1.4, 1.3];

export function randDir(rnd, out = new V3()) {
  const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(a), u, s * Math.sin(a));
}

/**
 * Tube along path points [{x,y,z,r,bend}] with `sides` faces; the texture region tiles every `tile` metres
 * (rings are doubled where a tile restarts, so the atlas region never wraps). opts: ao(p, ny) and moss (tops),
 * mossSide(p, nx, nz), around (how many times the region wraps round), capEnd.
 */
export function tube(gb, path, sides, region, tile, color = [1, 1, 1], opts = {}) {
  const around = opts.around ?? 1;
  const ringVerts = (pt, tan, v) => {
    const ref = Math.abs(tan.y) < 0.9 ? UP : tmpC.set(1, 0, 0);
    const nA = new V3().crossVectors(tan, ref).normalize();
    const nB = new V3().crossVectors(tan, nA).normalize();
    const idx = [];
    for (let j = 0; j <= sides; j++) {
      const a = j / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = nA.x * ca + nB.x * sa, ny = nA.y * ca + nB.y * sa, nz = nA.z * ca + nB.z * sa;
      const ao = opts.ao ? opts.ao(pt, ny) : 1;
      const moss = Math.min(1, (opts.moss && ny > 0.2 ? opts.moss * ny : 0) + (opts.mossSide ? opts.mossSide(pt, nx, nz) : 0));
      const u = (j / sides) * around;
      idx.push(gb.v(pt.x + nx * pt.r, pt.y + ny * pt.r, pt.z + nz * pt.r, nx, ny, nz, uvIn(region, u - Math.floor(u - 1e-6), v),
        color[0] * ao * (1 - moss * 0.3), color[1] * ao * (1 + moss * 1.0), color[2] * ao * (1 - moss * 0.8), pt.bend || 0, 0, 0));
    }
    return idx;
  };
  let acc = 0;
  for (let s = 0; s < path.length - 1; s++) {
    const a = path[s], b = path[s + 1];
    const tan = tmpA.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = tan.length(); tan.divideScalar(len);
    let v0 = acc / tile, v1 = (acc + len) / tile;
    if (Math.floor(v0) !== Math.floor(v1 - 1e-6)) { v0 = 0; v1 = len / tile; acc = 0; } else { v0 -= Math.floor(v0); v1 = v0 + len / tile; }
    acc += len;
    const t2 = tan.clone();
    const r0 = ringVerts(a, t2, 1 - v0), r1 = ringVerts(b, t2, 1 - Math.min(1, v1));
    for (let j = 0; j < sides; j++) gb.quad(r0[j], r0[j + 1], r1[j + 1], r1[j]);
  }
  if (opts.capEnd) {
    const b = path[path.length - 1], a = path[path.length - 2];
    const tan = tmpA.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    const c = gb.v(b.x, b.y, b.z, tan.x, tan.y, tan.z, uvIn(region, 0.5, 0.5), 0.75, 0.62, 0.45, b.bend || 0, 0);
    const ring = ringVerts(b, tan.clone(), 0.5);
    for (let j = 0; j < sides; j++) gb.tri(c, ring[j], ring[j + 1]);
  }
}

/**
 * Frond / long leaf as a strip: base at `o`, heading yaw, starting pitch (rad, + = up), arching by `droop`
 * rad over its length. `fold` lowers the edges (a ∧ cross-section) by fold × halfWidth. Texture: the region's
 * bottom (v=1) at the base, top (v=0) at the tip, u 0..1 across. Returns the tip.
 */
export function frond(gb, o, yaw, pitch, len, halfW, segs, droop, region, opt = {}) {
  const fold = opt.fold ?? 0.3, bend0 = opt.bend0 ?? 0, bendL = opt.bendL ?? 0.6, flut = opt.flut ?? 0.06;
  const col = opt.color || [1, 1, 1], twist = opt.twist || 0, thru = opt.thru ?? 0.8;
  const dirH = new V3(Math.sin(yaw), 0, Math.cos(yaw));
  const side = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
  let px = o.x, py = o.y, pz = o.z;
  const rows = [];
  const seg = len / segs;
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const ang = pitch - droop * Math.pow(t, 1.4);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const along = new V3(dirH.x * ca, sa, dirH.z * ca);
    const tw = twist * t;
    const across = side.clone().multiplyScalar(Math.cos(tw)).addScaledVector(UP, Math.sin(tw));
    const upN = new V3().crossVectors(across, along).normalize();
    if (upN.y < 0) upN.negate();
    const hw = halfW * (opt.taper ? (1 - t * opt.taper) : 1);
    const drop = fold * hw;
    const ao0 = opt.ao0 ?? 0.75;
    const ao = ao0 + (1 - ao0) * Math.min(1, t * 1.6);
    const b = bend0 + bendL * Math.pow(t, 1.3), f = flut * t;
    const nL = upN.clone().multiplyScalar(0.7).addScaledVector(across, -0.35).addScaledVector(UP, 0.5).normalize();
    const nR = upN.clone().multiplyScalar(0.7).addScaledVector(across, 0.35).addScaledVector(UP, 0.5).normalize();
    const nC = upN.clone().addScaledVector(UP, 0.6).normalize();
    const v = 1 - t;
    const L = gb.v(px - across.x * hw, py - across.y * hw - drop, pz - across.z * hw, nL.x, nL.y, nL.z, uvIn(region, 0, v), col[0] * ao, col[1] * ao, col[2] * ao, b, f, thru);
    const C = gb.v(px, py, pz, nC.x, nC.y, nC.z, uvIn(region, 0.5, v), col[0] * ao, col[1] * ao, col[2] * ao, b, f * 0.5, thru);
    const R = gb.v(px + across.x * hw, py + across.y * hw - drop, pz + across.z * hw, nR.x, nR.y, nR.z, uvIn(region, 1, v), col[0] * ao, col[1] * ao, col[2] * ao, b, f, thru);
    rows.push([L, C, R]);
    px += along.x * seg; py += along.y * seg; pz += along.z * seg;
  }
  for (let s = 0; s < segs; s++) {
    const [l0, c0, r0] = rows[s], [l1, c1, r1] = rows[s + 1];
    if (opt.flat) gb.quad(l0, r0, r1, l1); else { gb.quad(l0, c0, c1, l1); gb.quad(c0, r0, r1, c1); }
  }
  return new V3(px, py, pz);
}

/**
 * A leafy twig: a card folded down its middle into a shallow ∧, drawn as a diamond (4 vertices, 2 triangles)
 * to match the painted twig. base: where it joins its branch; dir: along the twig; roll: turn about the twig
 * (the leaf side kept facing up); len: base to tip (the diamond is opt.wid × len wide). The tip sags by
 * opt.droop × len. Normals lean on the clump's sphere (opt.sph) so a crown shades as one rounded mass.
 */
export function spray(gb, base, dir, roll, len, region, opt = {}) {
  const ref = Math.abs(dir.y) > 0.92 ? new V3(1, 0, 0) : UP;
  const s0 = new V3().crossVectors(dir, ref).normalize(), n0 = new V3().crossVectors(s0, dir).normalize();
  const side = s0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(n0, Math.sin(roll));
  const nrm = n0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(s0, -Math.sin(roll));
  if (nrm.y < 0) { nrm.negate(); side.negate(); }
  const w = len * (opt.wid ?? 0.5), fold = opt.fold ?? 0.25, col = opt.color || [1, 1, 1], thru = opt.thru ?? 1;
  const tip = base.clone().addScaledVector(dir, len); tip.y -= len * (opt.droop ?? 0.1);
  const mid = base.clone().lerp(tip, 0.5).addScaledVector(nrm, -fold * w * 0.5);
  const pts = [[base, 0.5, 1, 0.15], [mid.clone().addScaledVector(side, -w / 2), 0, 0.5, 0.75], [tip, 0.5, 0, 1], [mid.clone().addScaledVector(side, w / 2), 1, 0.5, 0.75]];
  const ids = pts.map(([p, u, v, f]) => {
    if (opt.flip) u = 1 - u;
    const nn = tmpB.copy(nrm);
    if (opt.sph) nn.multiplyScalar(0.45).add(tmpA.copy(p).sub(opt.sph).normalize().multiplyScalar(0.55)).addScaledVector(UP, 0.15).normalize();
    const ao = opt.ao ? opt.ao(p) : 1;
    return gb.v(p.x, p.y, p.z, nn.x, nn.y, nn.z, uvIn(region, u, v), col[0] * ao, col[1] * ao, col[2] * ao, opt.bend ? opt.bend(p) : 0, (opt.flut ?? 0.06) * f, thru);
  });
  gb.tri(ids[0], ids[1], ids[2]); gb.tri(ids[0], ids[2], ids[3]);
}

/** A strip of grass blades rising from `o` (see Isla's bladeStrip). */
export function bladeStrip(gb, o, yaw, pitch, len, w, segs, droop, region, opt = {}) {
  const dirH = new V3(Math.sin(yaw), 0, Math.cos(yaw)), side0 = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
  const col = opt.color || [1, 1, 1], ao0 = opt.ao0 ?? 0.62, twist = opt.twist || 0, H = opt.H || 0.6, bend = opt.bend ?? 0.14;
  const p = o.clone(), rows = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs, ang = pitch - droop * Math.pow(t, 1.5);
    const along = new V3(dirH.x * Math.cos(ang), Math.sin(ang), dirH.z * Math.cos(ang));
    const across = side0.clone().applyAxisAngle(along, twist * t);
    const n = new V3().crossVectors(across, along);
    if (n.y < 0) n.negate();
    n.multiplyScalar(0.4).add(UP).normalize();
    const k = BLADE_FOOT + (1 - BLADE_FOOT) * t, hw = w * 0.5 * k, ao = ao0 + (1 - ao0) * Math.pow(t, 0.7);
    const hy = Math.max(0, p.y) / H, b = bend * hy * hy, f = 0.02 * t + 0.001;
    rows.push([-1, 1].map(sd => gb.v(p.x + across.x * hw * sd, p.y + across.y * hw * sd, p.z + across.z * hw * sd, n.x, n.y, n.z,
      uvIn(region, 0.5 + 0.5 * k * sd, 1 - t), col[0] * ao, col[1] * ao, col[2] * ao, b, f, 0.6)));
    p.addScaledVector(along, len / segs);
  }
  for (let s = 0; s < segs; s++) gb.quad(rows[s][0], rows[s][1], rows[s + 1][1], rows[s + 1][0]);
}

/** A thin stalk from a to b: two crossed ribbons r wide, coloured col (a solid texel of the banana leaf). */
export function stalk(gb, a, b, r, col, bendA = 0, bendB = 0.15) {
  const d = b.clone().sub(a).normalize(), ref = Math.abs(d.y) > 0.95 ? new V3(1, 0, 0) : UP;
  const s1 = new V3().crossVectors(d, ref).normalize(), s2 = new V3().crossVectors(d, s1).normalize();
  for (const s of [s1, s2]) {
    const n = new V3().crossVectors(s, d).normalize().addScaledVector(UP, 0.5).normalize();
    const uv = uvIn(REG.banana, 0.5, 0.95);
    const ids = [[a, -1, bendA], [a, 1, bendA], [b, 1, bendB], [b, -1, bendB]].map(([p, sd, bb]) =>
      gb.v(p.x + s.x * r * sd, p.y + s.y * r * sd, p.z + s.z * r * sd, n.x, n.y, n.z, uv, col[0], col[1], col[2], bb, 0, 0.3));
    gb.quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

/** An epiphyte rosette at o: stiff strap leaves arching out and up from a cup (bromeliad, bird's-nest fern). */
export function rosette(gb, rnd, o, len, bend, n = 9) {
  for (let k = 0; k < n; k++) {
    const yaw = k * 2.39996 + rnd() * 0.4, p = 0.3 + 0.7 * rnd();
    const dir = new V3(Math.sin(yaw) * Math.cos(p), Math.sin(p), Math.cos(yaw) * Math.cos(p));
    spray(gb, o, dir, (rnd() - 0.5) * 0.4, len * (0.75 + 0.35 * rnd()), REG.leafB,
      { wid: 0.42, fold: 0.3, droop: 0.3, flut: 0.03, color: [1.05, 1.1, 0.9], bend: () => bend + 0.05 });
  }
}

/**
 * A hanging liana: crossed strips from `top` down `len` metres, the vine texture tiling down them every TILE m.
 * strips: 2 (near) or 1 (far).
 */
export function vine(gb, top, rnd, len, strips = 2, sway = 0.3) {
  const TILE = 5.6, STEP = TILE / 4, w = 0.32 + rnd() * 0.12;
  len = Math.max(1.5, len);
  for (let q = 0; q < strips; q++) {
    const a = rnd() * 3.14 + q * 1.57, dx = Math.cos(a) * w, dz = Math.sin(a) * w;
    const drift = (rnd() - 0.5) * 0.08;
    for (let d = 0; d < len - 1e-3; d += STEP) {
      const d1 = Math.min(len, d + STEP), tile = Math.floor(d / TILE + 1e-6) * TILE;
      const row = (dd, v) => {
        const y = top.y - dd, s = sway + Math.min(1.2, dd * 0.11), ox = drift * dd;
        return [gb.v(top.x - dx + ox, y, top.z - dz, dz, 0.3, -dx, uvIn(REG.vine, 0, v), 0.85, 0.85, 0.85, s, 0.05, 0.5),
          gb.v(top.x + dx + ox, y, top.z + dz, dz, 0.3, -dx, uvIn(REG.vine, 1, v), 0.85, 0.85, 0.85, s, 0.05, 0.5)];
      };
      const r0 = row(d, (d - tile) / TILE), r1 = row(d1, Math.min(1, (d1 - tile) / TILE));
      gb.quad(r0[0], r0[1], r1[1], r1[0]);
    }
  }
}

/** A small rounded lump (fruit, nut, knot): an octahedron with round normals, coloured col, on a solid texel. */
export function lump(gb, c, r, col, bend, region = REG.palmTrunk, ry = r) {
  const pts = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1, 0]];
  const ids = pts.map(([x, y, z]) => gb.v(c.x + x * r, c.y + y * ry, c.z + z * r, x, y, z, uvIn(region, 0.5, 0.5), col[0], col[1], col[2], bend, 0, 0));
  const f = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]];
  for (const [a1, b1, c1] of f) gb.tri(ids[a1], ids[c1], ids[b1]);
}

/** A flat card facing `normal`, centred on c (flowers): right and up span it. */
export function card(gb, c, right, up, normal, region, col, bend, flut = 0.03) {
  const ids = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, 1, 0, 0]].map(([a, b, u, v]) =>
    gb.v(c.x + right.x * a + up.x * b, c.y + right.y * a + up.y * b, c.z + right.z * a + up.z * b, normal.x, normal.y, normal.z, uvIn(region, u, v), col[0], col[1], col[2], bend, flut, 0.6));
  gb.quad(ids[0], ids[1], ids[2], ids[3]);
}

/**
 * A crown clump of leafy twigs (Isla's hardwood clumps): n twigs over the outer shell of an ellipsoid at c
 * (radius r, flattened by `flat`), pointing outward and up; fewer underneath so from below there are gaps.
 * opt: regions [a, b], len, ao(p), bend(p), color(k) -> [r,g,b], branchlets (count), under (share kept below).
 */
export function clump(gb, rnd, c, r, n, opt) {
  const flat = opt.flat ?? 0.66, regions = opt.regions, under = opt.under ?? 0.5;
  if (opt.branchlets) {
    for (let b = opt.branchlets; b > 0; b--) {
      const d = randDir(rnd); d.y = d.y * 0.5 + 0.25; d.normalize();
      const start = c.clone().add(new V3(-d.x * 0.3, -0.4 * r / 3, -d.z * 0.3));
      const end = c.clone().add(new V3(d.x * r * 0.8, d.y * r * flat * 0.8, d.z * r * 0.8));
      tube(gb, [{ x: start.x, y: start.y, z: start.z, r: opt.twigR ?? 0.07, bend: opt.bend(start) * 0.6 }, { x: end.x, y: end.y, z: end.z, r: 0.025, bend: opt.bend(end) }], 3, REG.bark, 3, opt.barkCol ?? BARK);
    }
  }
  for (let k = 0; k < n; k++) {
    const d = randDir(rnd);
    if (d.y < -0.3 && rnd() < under) d.y = -d.y;
    const rho = 0.62 + 0.38 * Math.sqrt(rnd());
    const s = c.clone().add(new V3(d.x * r * rho, d.y * r * flat * rho, d.z * r * rho));
    const len = opt.len[0] + rnd() * (opt.len[1] - opt.len[0]);
    const tw = new V3(d.x, d.y / flat, d.z).normalize().add(randDir(rnd, tmpC).multiplyScalar(0.55)).add(new V3(0, opt.lift ?? 0.3, 0)).normalize();
    const base = s.addScaledVector(tw, -len * 0.45);
    spray(gb, base, tw, rnd() * 6.28, len, regions[k % regions.length], {
      sph: c, ao: opt.ao, bend: opt.bend, flut: opt.flut ?? 0.08, droop: (opt.droop ?? 0.06) + rnd() * 0.12, flip: rnd() < 0.5,
      color: opt.color ? opt.color(k, rnd) : undefined, wid: opt.wid, fold: opt.fold,
    });
  }
}
