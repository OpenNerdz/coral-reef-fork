// The caves (planned by caves-plan.js): their rock, what is in them, and the dark.
//
// A cave's rock is one solid (caves-plan.js: under its top, within reach of the passage, less the passage) drawn as a
// surface found in a grid of points round it (surface nets: a point in each grid cell the surface crosses, joined
// across every crossed grid edge), so walls, roof, the face round the mouth and the rock on top are one piece with
// no seams of their own. Whatever of it lies under the ground is left out. It is built a few milliseconds a frame:
// coarse (1.5 m) for every cave once the world is up, fine (0.5 m) with all that is inside when you come near.
//
// Its rock is the island's: the beds, their tones and the lava standing out from the ash as in the sea cliffs
// (cliff-face.js, whose own sheet stands back across a sea cave) and the crags (cliffs.js rockLook). Inside it is
// wet and bare, and in the chamber the walls run with flowstone and stalactites hang from the roof. The dark is
// cave-light.js's: the nearest caves are handed over every frame.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, positionWorld, normalWorld, cameraPosition, float, vec2, vec3, color, mix, smoothstep, step, fract, texture,
  max, min, dot, distance, sin, abs, floor, clamp, normalize,
} from 'three/tsl';
import { CAVE_PLANS, CAVES, airAt, topAt, grid, project, frame, toWorld, SKIN, rockNoise, roofAt, caveClear, bankRise, BANK } from './caves-plan.js';
import { heightAt } from './isle-shape.js';
import { BED, bedAt, bedWarp, bedCount, isHard, bedTone, hashf, rockShade, rockNormal } from './cliffs.js';
import { detailTexture, detailSlopeTexture, toViewNormal } from '../render/surface-detail.js';
import { uniforms } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { setCaves, lightIn } from '../render/cave-light.js';
import { BuiltBuilder, KIND, builtMaterial } from './built-kit.js';
import { rng, noise3, smooth } from '../core/noise.js';
import { TIER } from '../core/config.js';
import { warm } from '../core/warm.js';

export { CAVES, roofAt, caveClear };

const TAU = Math.PI * 2;
const FINE = 0.5, COARSE = 1.5;
/** Fine within this of a cave (and everything in it), coarse within FAR. */
const NEAR = 170, FAR = 2400;
/** Milliseconds of building a frame. */
const BUDGET = 2.5;

// ------------------------------------------------------------------------------------------------- the solid

/** Where a fault shifts the beds along the coast (cliff-face.js: the same, so the beds run on across the seam). */
const fault = (u) => (hashf(Math.floor(u / 19 + 0.6 * noise3(u / 40, 0.5, 2.2))) - 0.5) * 3;
const coastU = (isle, x, z) => { let a = Math.atan2(z - isle.z, x - isle.x); if (a < 0) a += TAU; return a * isle.r; };
/**
 * Distance along the face at (x, z), for the streaks down it (cliffs.js rockShade `along`): it must run on
 * smoothly over the whole rock, or it draws stripes. A sea cave's is the sea cliffs' own (round the coast); a hill
 * cave's goes round a point behind its far end, so it never turns back on itself.
 */
const alongOf = (c, x, z) => {
  if (c.kind === 'sea') {
    // (unwrapped about the mouth, should the coast's count start again inside the cave)
    const a0 = Math.atan2(c.mz - c.isle.z, c.mx - c.isle.x), a = Math.atan2(z - c.isle.z, x - c.isle.x);
    const u0 = coastU(c.isle, c.mx, c.mz);
    return u0 + Math.atan2(Math.sin(a - a0), Math.cos(a - a0)) * c.isle.r;
  }
  const [s, l] = frame(c, x, z);
  return Math.atan2(l, c.reach + 2 - s) * 18;
};
/** How far the beds are lifted at (x, z) for cave c. */
const liftOf = (c, x, z) => bedWarp(x, z) + (c.kind === 'sea' ? fault(coastU(c.isle, x, z)) : 0);
/** The bed at lifted height yb: tone, hard (0/1) and how far up it (0..1); the sea cliffs' pile, or the crags' count. */
const BV = [0, 0, 0];
function bedOf(c, yb) {
  if (c.kind === 'sea') { const B = bedAt(yb); BV[0] = B.tone; BV[1] = B.hard === 1 ? 1 : 0; BV[2] = B.f; return BV; }
  const by = bedCount(yb), idx = Math.floor(by);
  BV[0] = bedTone(idx); BV[1] = isHard(idx) ? 1 : 0; BV[2] = by - idx;
  return BV;
}
/** How a bed stands out of the rock's face: a lava flow proud, its top worn back; the ash weathered in under it. */
const relief = (b) => (b[1] ? 0.16 - 0.2 * smooth(0.75, 1, b[2]) : -0.2 - 0.15 * smooth(0.3, 0.95, b[2]));

const Q = {};
/** The solid at one point: positive in the rock (metres, roughly). */
export function fieldAt(c, x, y, z, fine = false) {
  const t = topAt(c, x, z);
  if (t === null) return -2;
  project(c, x, z, Q);
  let v = Math.min(t - y, Q.hw + SKIN - Q.lat);
  if (Math.abs(t - y) < 2.6) v += rockNoise(c, x, y, z, fine) + relief(bedOf(c, y + liftOf(c, x, z)));
  if (Q.lat < Q.hw + 4.5 || c.hole) v = Math.min(v, airAt(c, x, y, z));
  return v;
}

/**
 * The surface of a cave's rock, a grid of cell `h` (a generator: it yields now and then, the caller decides when
 * to stop for the frame). Returns arrays for the mesh: position, index, and per vertex the rock's look.
 */
function* surface(c, h, fine) {
  const g = grid(c);
  const s0 = -8.5, l0 = -c.width + 0.5;
  const ns = Math.floor((c.reach - 0.5 - s0) / h) + 1, nl = Math.floor((2 * c.width - 1) / h) + 1;
  let tmax = -Infinity;
  for (const v of g.top) tmax = Math.max(tmax, v);
  const y0 = Math.min(...c.pts.map((p) => p.y)) - 1.6;
  const ny = Math.max(3, Math.ceil((tmax + 1.8 - y0) / h) + 1);
  // the columns: the rock's top, the passage nearest, the beds' lift
  const nc = ns * nl;
  const X = new Float32Array(nc), Z = new Float32Array(nc), T = new Float32Array(nc), lat = new Float32Array(nc), hw = new Float32Array(nc);
  const yf = new Float32Array(nc), ht = new Float32Array(nc), lift = new Float32Array(nc), lo = new Float32Array(nc), hi = new Float32Array(nc);
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nl; j++) {
      const k = i * nl + j;
      const [x, z] = toWorld(c, s0 + i * h, l0 + j * h);
      X[k] = x; Z[k] = z;
      const t = topAt(c, x, z);
      T[k] = t === null ? -1e4 : t;
      project(c, x, z, Q);
      lat[k] = Q.lat; hw[k] = Q.hw; yf[k] = Q.y; ht[k] = Q.ht;
      lift[k] = liftOf(c, x, z);
    }
  }
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nl; j++) {
      let a = Infinity, b = -Infinity;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const ii = Math.min(ns - 1, Math.max(0, i + di)), jj = Math.min(nl - 1, Math.max(0, j + dj)), t = T[ii * nl + jj];
        a = Math.min(a, t); b = Math.max(b, t);
      }
      lo[i * nl + j] = a - 1.9; hi[i * nl + j] = b + 1.9;
    }
  }
  yield;
  // the field
  const F = new Float32Array(nc * ny);
  const hole = c.hole;
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nl; j++) {
      const k = i * nl + j, x = X[k], z = Z[k], t = T[k], edge = hw[k] + SKIN - lat[k];
      const nearAir = lat[k] < hw[k] + 4.5, air0 = yf[k] - 2.2, air1 = yf[k] + ht[k] + 2.8;
      const inHole = hole && Math.hypot(x - hole.x, z - hole.z) < hole.r * 1.4 + 2;
      const o = k * ny;
      for (let q = 0; q < ny; q++) {
        const y = y0 + q * h;
        let v = t < -1e3 ? -2 : Math.min(t - y, edge);
        if (t > -1e3) {
          if (y > lo[k] && y < hi[k]) v += rockNoise(c, x, y, z, fine) + relief(bedOf(c, y + lift[k]));
          if ((nearAir && y > air0 && y < air1) || (inHole && y > c.chamber.y)) v = Math.min(v, airAt(c, x, y, z));
        }
        F[o + q] = v;
      }
    }
    if (i % 4 === 3) yield;
  }
  // a point in every cell the surface crosses
  const cell = new Int32Array((ns - 1) * (nl - 1) * (ny - 1)).fill(-1);
  const cid = (i, j, q) => (i * (nl - 1) + j) * (ny - 1) + q;
  const P = [];
  const at = (i, j, q) => F[(i * nl + j) * ny + q];
  const corner = new Float32Array(8);
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let i = 0; i < ns - 1; i++) {
    for (let j = 0; j < nl - 1; j++) {
      for (let q = 0; q < ny - 1; q++) {
        let inside = 0;
        for (let n = 0; n < 8; n++) {
          const v = at(i + (n >> 2), j + ((n >> 1) & 1), q + (n & 1));
          corner[n] = v;
          if (v > 0) inside |= 1 << n;
        }
        if (inside === 0 || inside === 255) continue;
        let ss = 0, ll = 0, yy = 0, cnt = 0;
        for (const [a, b] of E) {
          const va = corner[a], vb = corner[b];
          if ((va > 0) === (vb > 0)) continue;
          const t = va / (va - vb);
          ss += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          ll += ((a >> 1) & 1) + ((((b >> 1) & 1) - ((a >> 1) & 1)) * t);
          yy += (a & 1) + (((b & 1) - (a & 1)) * t);
          cnt++;
        }
        cell[cid(i, j, q)] = P.length / 3;
        P.push(s0 + (i + ss / cnt) * h, l0 + (j + ll / cnt) * h, y0 + (q + yy / cnt) * h);
      }
    }
    if (i % 8 === 7) yield;
  }
  // a quad across every crossed grid edge, facing out of the rock
  const index = [];
  const quad = (a, b, cc, d, out) => {
    if (a < 0 || b < 0 || cc < 0 || d < 0) return;
    if (out) index.push(a, b, cc, a, cc, d);
    else index.push(a, cc, b, a, d, cc);
  };
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nl; j++) {
      for (let q = 0; q < ny; q++) {
        const v = at(i, j, q) > 0;
        // along s, y and lat in turn (s, y, lat turn the way x, y, z do)
        if (i < ns - 1 && j > 0 && q > 0 && j < nl - 1 && q < ny - 1 && v !== at(i + 1, j, q) > 0) {
          quad(cell[cid(i, j - 1, q - 1)], cell[cid(i, j - 1, q)], cell[cid(i, j, q)], cell[cid(i, j, q - 1)], v);
        }
        if (q < ny - 1 && i > 0 && j > 0 && i < ns - 1 && j < nl - 1 && v !== at(i, j, q + 1) > 0) {
          quad(cell[cid(i - 1, j - 1, q)], cell[cid(i - 1, j, q)], cell[cid(i, j, q)], cell[cid(i, j - 1, q)], v);
        }
        if (j < nl - 1 && i > 0 && q > 0 && i < ns - 1 && q < ny - 1 && v !== at(i, j + 1, q) > 0) {
          quad(cell[cid(i - 1, j, q - 1)], cell[cid(i, j, q - 1)], cell[cid(i, j, q)], cell[cid(i - 1, j, q)], v);
        }
      }
    }
    if (i % 8 === 7) yield;
  }
  // into the world; and nothing under the ground
  const nv = P.length / 3, W3 = new Float32Array(nv * 3), under = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) {
    const [x, z] = toWorld(c, P[v * 3], P[v * 3 + 1]);
    const y = P[v * 3 + 2];
    W3[v * 3] = x; W3[v * 3 + 1] = y; W3[v * 3 + 2] = z;
    under[v] = y < heightAt(x, z, c.isle) - 0.35 ? 1 : 0;
    if (v % 4000 === 3999) yield;
  }
  const keep = new Int32Array(nv).fill(-1), pos = [], idx = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], d = index[t + 2];
    if (under[a] && under[b] && under[d]) continue;
    for (const v of [a, b, d]) {
      if (keep[v] < 0) { keep[v] = pos.length / 3; pos.push(W3[v * 3], W3[v * 3 + 1], W3[v * 3 + 2]); }
      idx.push(keep[v]);
    }
  }
  return { position: pos, index: idx };
}

/** The look of every point of a cave's rock: normals, the beds, the occlusion, the daylight in it, flowstone. */
function* looks(c, mesh, fine) {
  const { position, index } = mesh;
  const nv = position.length / 3;
  const normal = new Float32Array(nv * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, d = index[t + 2] * 3;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[d] - position[a], vy = position[d + 1] - position[a + 1], vz = position[d + 2] - position[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, d]) { normal[o] += nx; normal[o + 1] += ny; normal[o + 2] += nz; }
  }
  const rock = new Float32Array(nv * 4), along = new Float32Array(nv), cave = new Float32Array(nv * 2);
  const light = { pts: c.pts, hole: c.hole };
  for (let v = 0; v < nv; v++) {
    const o = v * 3;
    const l = Math.hypot(normal[o], normal[o + 1], normal[o + 2]) || 1;
    const nx = normal[o] / l, ny = normal[o + 1] / l, nz = normal[o + 2] / l;
    normal[o] = nx; normal[o + 1] = ny; normal[o + 2] = nz;
    const x = position[o], y = position[o + 1], z = position[o + 2];
    const L = lightIn(light, x, y, z);
    // occlusion: rock close in front of the point (a hollow, the underside of a lip), and the dark of the inside
    let ao = 1 - 0.3 * (1 - L);
    if (fine) ao *= 1 - 0.5 * smooth(-0.8, 0.4, fieldAt(c, x + nx * 0.9, y + ny * 0.9, z + nz * 0.9));
    // creepers hang from the brink over a face
    const hl = Math.hypot(nx, nz) || 1;
    const t = L < 0.97 ? null : topAt(c, x - (nx / hl) * 2, z - (nz / hl) * 2);
    // (the beds themselves are found where each pixel is drawn: only how far they are lifted here)
    rock[v * 4] = liftOf(c, x, z); rock[v * 4 + 1] = Math.max(0.15, ao); rock[v * 4 + 2] = t === null ? 99 : Math.max(0, t - y);
    along[v] = alongOf(c, x, z);
    // flowstone: down the walls of the chamber, and a little along the passage
    const dc = Math.hypot(x - c.chamber.x, z - c.chamber.z);
    cave[v * 2] = L;
    cave[v * 2 + 1] = (1 - L) * Math.max(smooth(c.chamber.r + 3, c.chamber.r - 1.5, dc), 0.3);
    if (v % 2000 === 1999) yield;
  }
  return { normal, rock, along, cave };
}

// ------------------------------------------------------------------------------------------------- the inside

/** The roof over (x, z) of cave c, from floor height f: where the open ends going up (or null: no roof near). */
function roofOver(c, x, f, z) {
  for (let y = f + 0.6; y < f + 14; y += 0.12) if (airAt(c, x, y, z) > 0) return y;
  return null;
}

/**
 * What hangs and stands in a cave, as more of its rock (same arrays): stalactites from the roof of the chamber and
 * the far passage, stalagmites under some of them, kept off the floor where things lie.
 */
function formations(c, R, add) {
  // in clusters, along the cracks the water comes down
  const clusters = Math.round(5 + c.chamber.r * 1.5);
  for (let k = 0, tries = 0; k < clusters && tries < clusters * 6; tries++) {
    const a = R() * TAU, d = Math.sqrt(R()) * (c.chamber.r + 1.5);
    const cx = c.chamber.x + Math.cos(a) * d, cz = c.chamber.z + Math.sin(a) * d;
    if (airAt(c, cx, heightAt(cx, cz, c.isle) + 0.5, cz) > -0.3) continue;
    k++;
    const along = R() * Math.PI, many = 3 + Math.floor(R() * 7);
    for (let i = 0; i < many; i++) {
      const t = (R() - 0.5) * 1.6, x = cx + Math.cos(along) * t + (R() - 0.5) * 0.25, z = cz + Math.sin(along) * t + (R() - 0.5) * 0.25;
      const f = heightAt(x, z, c.isle);
      if (airAt(c, x, f + 0.5, z) > -0.3) continue;
      const roof = roofOver(c, x, f, z);
      if (roof === null || roof - f < 2.2) continue;
      if (c.hole && Math.hypot(x - c.hole.x, z - c.hole.z) < c.hole.r + 0.8) continue;
      const len = Math.min(roof - f - 1.95, 0.12 + R() ** 2.5 * 1.3), r0 = 0.025 + len * 0.07 + R() * 0.03;
      add(x, roof + 0.3, z, -1, len + 0.3, r0, R);
      // and under a few, a stubby heap rising to meet it (not where you would walk to the end, nor in the pool)
      const clear = Math.hypot(x - c.end.x, z - c.end.z) > 2.4 && (!c.pool || Math.hypot(x - c.pool.x, z - c.pool.z) > c.pool.r + 0.5);
      if (clear && R() < 0.3) add(x + (R() - 0.5) * 0.15, f - 0.06, z + (R() - 0.5) * 0.15, 1, 0.12 + R() * 0.55, 0.12 + R() * 0.16, R);
    }
  }
}

/** A lump of rock, as points and faces of a twice-cut icosahedron (made once). */
let LUMP = null;
function lumpShape() {
  if (LUMP) return LUMP;
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, key = new Map(), pts = [], faces = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    if (!key.has(k)) { key.set(k, pts.length / 3); pts.push(p.getX(i), p.getY(i), p.getZ(i)); }
    faces.push(key.get(k));
  }
  g.dispose();
  LUMP = { pts, faces };
  return LUMP;
}

/**
 * What has come down on a cave's floor, as more of its rock (same arrays): blocks fallen from the roof lying at
 * the walls' feet, and smaller stones out across the floor; a sea cave's rolled round by the waves, a hill cave's
 * sharp-edged. Kept off where you would walk to the end and out of its pool.
 */
function rubble(c, R, A) {
  const P = c.pts, cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z));
  const total = cum[cum.length - 1], start = cum[1] + 1.5, sea = c.kind === 'sea';
  const light = { pts: c.pts, hole: c.hole }, { pts, faces } = lumpShape(), nv = pts.length / 3;
  const want = Math.round(total * 1.3);
  for (let k = 0, tries = 0; k < want && tries < want * 4; tries++) {
    const d = start + R() * (total - start);
    let i = 1;
    while (i < P.length - 1 && cum[i] < d) i++;
    const a = P[i - 1], b = P[i], t = Math.min(1, Math.max(0, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    const len = cum[i] - cum[i - 1] || 1, nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
    const hw = a.hw + (b.hw - a.hw) * t, foot = R() < 0.7;
    const lat = foot ? (R() < 0.5 ? -1 : 1) * hw * (0.6 + R() * 0.35) : (R() - 0.5) * hw * 1.1;
    const x = a.x + (b.x - a.x) * t + nx * lat, z = a.z + (b.z - a.z) * t + nz * lat;
    const f = heightAt(x, z, c.isle);
    if (airAt(c, x, f + 0.3, z) > -0.05) continue;
    if (Math.hypot(x - c.end.x, z - c.end.z) < 2.6) continue;
    if (c.pool && Math.hypot(x - c.pool.x, z - c.pool.z) < c.pool.r + 0.3) continue;
    k++;
    const r = foot ? 0.14 + R() ** 2 * 0.42 : 0.05 + R() * 0.13;
    const rx = r * (0.8 + R() * 0.5), ry = r * (sea ? 0.5 + R() * 0.2 : 0.55 + R() * 0.35), rz = r * (0.8 + R() * 0.5);
    const yaw = R() * TAU, cy = Math.cos(yaw), sy = Math.sin(yaw), y0 = f + ry * 0.35, rough = sea ? 0.06 : 0.22, seed = R() * 100;
    const base = A.position.length / 3, L = lightIn(light, x, f + 0.5, z), lift = liftOf(c, x, z), al = alongOf(c, x, z);
    for (let v = 0; v < nv; v++) {
      const px = pts[v * 3], py = pts[v * 3 + 1], pz = pts[v * 3 + 2];
      // (out of round by a hash of the point, the same for the point however many faces share it)
      const j = 1 + rough * (Math.sin(px * 7.1 + seed) * Math.sin(py * 5.3 - seed) + Math.sin(pz * 6.7 + seed * 1.3) * 0.6);
      const lx = px * rx * j, ly = Math.max(py, -0.55) * ry * j, lz = pz * rz * j;
      A.position.push(x + lx * cy - lz * sy, y0 + ly, z + lx * sy + lz * cy);
      const gx = px / rx, gy = py / ry, gz = pz / rz, gl = Math.hypot(gx, gy, gz) || 1;
      A.normal.push((gx * cy - gz * sy) / gl, gy / gl, (gx * sy + gz * cy) / gl);
      // (the bed the same all over a stone, one stone being of one rock)
      A.rock.push(lift + y0 - (y0 + ly), 0.45 + 0.4 * (py + 1) / 2, 99, 0);
      A.along.push(al);
      A.cave.push(L, 0);
    }
    for (let q = 0; q < faces.length; q += 3) A.index.push(base + faces[q], base + faces[q + 1], base + faces[q + 2]);
  }
}

/** A tapering spike from (x, y, z) pointing up (dir 1) or down (-1), a little out of round, into the arrays. */
function spike(A, x, y, z, dir, len, r0, R, c) {
  const sides = 7, rings = 6, base = A.position.length / 3, ph = R() * 6;
  const bend = [(R() - 0.5) * 0.06, (R() - 0.5) * 0.06];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    // hanging: a long taper to a drip-thin tip, swollen in rings where the drip paused; standing: a stubby round
    // heap, widest at its foot
    const r = (dir < 0 ? r0 * (1 - t) ** 1.7 : r0 * Math.sqrt(Math.max(0, 1 - t ** 1.8))) * (1 + 0.12 * Math.sin(t * 17 + ph)) + 0.004;
    const cy = y + dir * len * t, cx = x + bend[0] * t * len, cz = z + bend[1] * t * len;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * TAU + ph, w = 1 + 0.18 * Math.sin(a * 2 + ph + t * 3);
      const nx = Math.cos(a), nz = Math.sin(a);
      A.position.push(cx + nx * r * w, cy, cz + nz * r * w);
      A.normal.push(nx, dir * 0.25, nz);
      A.rock.push(liftOf(c, cx, cz), 0.7, 99, 0);
      A.along.push(alongOf(c, cx, cz));
      A.cave.push(0.02, 1);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = base + i * sides + j, b = base + i * sides + ((j + 1) % sides);
    if (dir > 0) A.index.push(a, b + sides, b, a, a + sides, b + sides);
    else A.index.push(a, b, b + sides, a, b + sides, a + sides);
  }
}

// ------------------------------------------------------------------------------------------------- materials

/** The sea cliffs' pile of beds (cliffs.js bedAt) as a texture, 5 cm a texel from 80 m down to 420 m up: tone, hard, how far up. */
let pileTex = null;
function pileTexture() {
  if (pileTex) return pileTex;
  const N = 100, data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const B = bedAt(-80 + (i + 0.5) * 0.05);
    data[i * 4] = Math.round(B.tone * 255); data[i * 4 + 1] = B.hard === 1 ? 255 : 0; data[i * 4 + 2] = Math.round(B.f * 255); data[i * 4 + 3] = 255;
  }
  pileTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  pileTex.magFilter = pileTex.minFilter = THREE.NearestFilter;
  pileTex.generateMipmaps = false;
  pileTex.needsUpdate = true;
  return pileTex;
}
const hashNode = (n) => fract(sin(n.mul(12.9898)).mul(43758.5453));

const rockMats = {};
/**
 * The cave's rock: the cliffs' rock outside; inside wet, bare and darker, with flowstone in the chamber. A sea
 * cave's beds are the sea cliffs' pile, a hill cave's the crags' count (as cliffs.js rockLook has them).
 */
function rockMaterial(sea) {
  const key = sea ? 'sea' : 'hill';
  if (rockMats[key]) return rockMats[key];
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.name = `cave-rock-${key}`;
  // (the rock is closed: its back faces cast the shadow, so its lit faces do not shadow themselves in stripes)
  m.shadowSide = THREE.BackSide;
  const rock = attribute('aRock', 'vec4'), along = attribute('aAlong', 'float'), cave = attribute('aCave', 'vec2');
  const n0 = normalWorld;
  const inner = float(1).sub(cave.x);
  // the bed at this pixel: its tone, lava or ash, how far up it
  const yb = positionWorld.y.add(rock.x);
  let tone, hard, f;
  if (sea) {
    const i = clamp(floor(yb.add(80).div(0.05)), 0, 9999);
    const b = texture(pileTexture(), vec2(i.mod(100).add(0.5).div(100), floor(i.div(100)).add(0.5).div(100)));
    tone = b.r; hard = step(0.5, b.g); f = b.b;
  } else {
    const by = yb.div(BED).add(sin(yb.mul(0.55)).mul(0.22)).add(sin(yb.mul(1.7).add(1.3)).mul(0.09));
    const idx = floor(by);
    tone = hashNode(idx.mul(13).add(11)); hard = step(0.42, hashNode(idx.mul(7).add(3))); f = fract(by);
  }
  // under each lava lip the ash is in shade
  const lip = float(1).sub(smoothstep(0.62, 1.0, f).mul(float(1).sub(hard)).mul(0.45)).sub(smoothstep(0.04, 0.0, f).mul(0.3));
  const ao = rock.y.mul(lip);
  const flow = Fn(() => {
    const tex = detailTexture();
    const st = texture(tex, vec2(along.mul(0.31), positionWorld.y.mul(0.03))).b;
    return cave.y.mul(smoothstep(0.4, 0.62, st.add(texture(tex, positionWorld.xz.mul(0.21)).g.sub(0.5).mul(0.35)))).mul(smoothstep(0.85, 0.4, abs(n0.y)).mul(0.6).add(0.4));
  })();
  const seep = Fn(() => {
    const tex = detailTexture();
    const st = texture(tex, vec2(along.mul(1.9), positionWorld.y.mul(0.05))).b.add(texture(tex, positionWorld.xz.mul(0.4)).b.sub(0.5).mul(0.2));
    return smoothstep(0.56, 0.7, st).mul(smoothstep(0.05, 0.5, inner)).mul(float(1).sub(flow)).mul(smoothstep(0.9, 0.5, abs(n0.y)));
  })();
  const albedo = Fn(() => {
    const c = rockShade(positionWorld, n0, { tone, hard, top: f.mul(hard), ao, along, drop: rock.z }).toVar();
    // inside: no green and no lichen, the rock wet and darker, browner where water has run over it
    const grey = dot(c, vec3(0.3, 0.59, 0.11));
    // (keeping enough of the beds' own colour that the strata run on in from the face)
    c.assign(mix(c, vec3(grey).mul(vec3(0.93, 0.88, 0.8)).mul(0.78), smoothstep(0.05, 0.6, inner).mul(0.6)));
    // (and nothing green grows in the dark)
    const green = smoothstep(0.0, 0.05, c.y.sub(max(c.x, c.z)));
    c.assign(mix(c, vec3(grey).mul(vec3(0.9, 0.86, 0.8)).mul(0.7), green.mul(smoothstep(0.05, 0.4, inner))));
    const tex = detailTexture();
    // seeps: dark wet streaks where water comes down the walls
    c.mulAssign(float(1).sub(seep.mul(0.42)));
    const cream = mix(color('#a48c6c'), color('#d4c4a6'), texture(tex, vec2(along.mul(1.7), positionWorld.y.mul(0.4))).b);
    c.assign(mix(c, cream, flow.mul(0.8)));
    // far off, the cave keeps its own dark (near, cave-light.js darkens all that is in it)
    c.mulAssign(mix(float(1), cave.x.max(0.03), smoothstep(430, 520, distance(cameraPosition, positionWorld))));
    return c;
  })();
  m.colorNode = albedo;
  m.normalNode = Fn(() => toViewNormal(rockNormal(positionWorld, n0)))();
  const occ = mix(float(0.4), float(1), ao).mul(mix(float(1), float(0.35), smoothstep(-0.05, -0.7, n0.y)));
  m.aoNode = occ;
  // the light the sky's bounce gives a face (as cliffs.js gives the cliffs'), none of it inside
  m.emissiveNode = albedo.mul(mix(uniforms.airGroundFill.mul(0.6), uniforms.airSkyFill, n0.y.mul(0.5).add(0.5))).mul(occ.mul(0.6).add(0.15)).mul(0.9).mul(cave.x);
  // wet: glints in the torch, most of all on the flowstone
  m.roughnessNode = mix(mix(mix(float(0.92), float(0.45), max(W.wet, smoothstep(1.3, 0.3, positionWorld.y)).mul(0.8)), float(0.42), max(inner.mul(0.75), flow)), float(0.18), seep);
  rockMats[key] = m;
  return m;
}

const floorMats = {};
/** A cave's floor: wet sand, shingle and pools' edges in a sea cave; grit, silt and fallen chips in a hill cave. */
function floorMaterial(sea) {
  const key = sea ? 'sea' : 'hill';
  if (floorMats[key]) return floorMats[key];
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.name = `cave-floor-${key}`;
  const wp = positionWorld;
  const tex = detailTexture();
  const fine = texture(tex, wp.xz.mul(1.3)), mid = texture(tex, wp.xz.mul(0.31)), big = texture(tex, wp.xz.mul(0.05));
  // stones: pebbles (sea) or chips of the roof (hill), each one of the texture's cells (G, 0 at a cell's middle),
  // lying in drifts; two sizes
  const c1 = texture(tex, wp.xz.mul(sea ? 0.45 : 0.7)), c2 = texture(tex, wp.xz.mul(sea ? 1.1 : 1.6).add(0.37));
  const drift = smoothstep(0.4, 0.62, mid.b.add(big.g.sub(0.5).mul(0.6)));
  const peb1 = smoothstep(0.5, 0.36, c1.g).mul(drift), peb2 = smoothstep(0.46, 0.3, c2.g).mul(drift.mul(0.7).add(0.3));
  const stones = max(peb1, peb2.mul(0.8));
  const base = sea
    ? mix(mix(color('#5c5446'), color('#7c725e'), mid.b), color('#3f3b34'), smoothstep(0.6, 0.85, big.g))
    : mix(mix(color('#4f463b'), color('#6b6050'), mid.b), color('#5a5550'), smoothstep(0.5, 0.75, big.g));
  // (each stone its own shade, a darker rim round it where it sits in the sand)
  const stone = mix(color(sea ? '#6d6a63' : '#655f57'), color(sea ? '#a29d92' : '#8a8173'), c1.a.mul(0.6).add(c2.b.mul(0.4)));
  const rim = smoothstep(0.62, 0.5, min(c1.g, c2.g.add(0.04))).mul(drift).mul(float(1).sub(stones)).mul(0.35);
  // pools left by the tide in a sea cave's hollows: black and still
  const pool = sea ? smoothstep(0.3, 0.24, mid.b.add(big.g.sub(0.5).mul(0.5)).add(fine.a.sub(0.5).mul(0.04))).mul(smoothstep(0.7, 0.3, attribute('aLight', 'float'))) : float(0);
  const dry = mix(base.mul(fine.b.mul(0.3).add(0.85)), stone, stones.mul(sea ? 0.85 : 0.65)).mul(float(1).sub(rim));
  // (what lies under a pool's water still shows through it, darkened)
  // (out in the day the bank and the apron dry and bleach paler than the floor inside)
  const day = attribute('aLight', 'float');
  const albedo = mix(mix(dry, dry.mul(1.5).add(color('#1c1a14')), day.mul(0.75)), dry.mul(0.35).add(color('#0c1210').mul(0.5)), pool.mul(0.9));
  m.colorNode = albedo;
  // the light the sky's bounce gives it out in the open, in shade (as the rock has it): none inside
  m.emissiveNode = albedo.mul(mix(uniforms.airGroundFill.mul(0.6), uniforms.airSkyFill, 0.85)).mul(0.5).mul(attribute('aLight', 'float'));
  // wet: the sea cave's floor all of it, a hill cave's in patches where it drips
  const wet = sea ? smoothstep(0.35, 0.55, big.b.add(0.2)) : smoothstep(0.62, 0.7, mid.a.add(big.b.sub(0.5).mul(0.4)));
  m.roughnessNode = mix(mix(mix(float(0.95), float(0.3), wet), float(0.9), attribute('aLight', 'float').mul(0.7)).sub(stones.mul(0.15)), float(0.04), pool);
  // the stones' rounded tops from the slopes of their cells (surface-detail.js); the pools flat
  const bump = Fn(() => {
    const slopes = detailSlopeTexture();
    const s1 = texture(slopes, wp.xz.mul(sea ? 0.45 : 0.7)).mul(2).sub(1), s2 = texture(slopes, wp.xz.mul(sea ? 1.1 : 1.6).add(0.37)).mul(2).sub(1);
    const tilt = s1.ba.mul(peb1.mul(1.4)).add(s2.ba.mul(peb2.mul(1.1))).add(vec2(fine.b.sub(0.5), fine.a.sub(0.5)).mul(0.4));
    return toViewNormal(normalize(vec3(tilt.x.negate(), 1, tilt.y.negate()).mul(float(1).sub(pool)).add(vec3(0, 1, 0).mul(pool))));
  });
  m.normalNode = bump();
  // its edge outside, ragged: cut where aFade (floorMesh) runs out, give or take
  m.opacityNode = attribute('aFade', 'float').add(mid.r.sub(0.5).mul(0.8)).add(fine.r.sub(0.5).mul(0.35));
  m.alphaTest = 0.5;
  floorMats[key] = m;
  return m;
}

let glowMat = null;
/** Glow-worms: their own light, blue-green, each breathing slowly. */
function glowMaterial() {
  if (glowMat) return glowMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  m.name = 'cave-glow';
  const seed = attribute('aSeed', 'float');
  m.colorNode = vec3(0.02);
  m.emissiveNode = mix(color('#59e0d0'), color('#8ff0c0'), fract(seed.mul(7.3))).mul(sin(uniforms.time.mul(0.35).add(seed.mul(40))).mul(0.35).add(0.75)).mul(seed.mul(1.4).add(0.6)).mul(2.2);
  m.userData.glows = true;
  glowMat = m;
  return m;
}

let waterMat = null;
/** Still water on a cave's floor: black and glassy, the torch glinting on it. */
function waterMaterial() {
  if (waterMat) return waterMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0 });
  m.name = 'cave-water';
  m.colorNode = color('#0b1716');
  // drips: rings now and then
  m.normalNode = Fn(() => {
    const p = positionWorld.xz;
    const k = sin(p.x.mul(5.1).add(uniforms.time.mul(1.3))).mul(sin(p.y.mul(4.3).sub(uniforms.time.mul(1.1)))).mul(0.03);
    return toViewNormal(vec3(k, 1, k.mul(-0.7)).normalize());
  })();
  m.emissiveNode = color('#0d1a1a').mul(0.4).mul(W.daySky);
  waterMat = m;
  return m;
}

let shaftMat = null;
/** Daylight falling down the hole in a roof: a soft column, brighter where the sun is out. */
function shaftMaterial() {
  if (shaftMat) return shaftMat;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  m.name = 'cave-shaft';
  m.fog = false;
  const v = attribute('aShaft', 'vec2'); // x: round the column (0..1 at the edge), y: 0 top .. 1 bottom
  const edge = smoothstep(1, 0.2, v.x);
  const ends = smoothstep(0, 0.15, v.y).mul(smoothstep(1, 0.75, v.y));
  const mote = texture(detailTexture(), positionWorld.xz.mul(0.4).add(vec2(uniforms.time.mul(0.01), positionWorld.y.mul(0.06)))).b.mul(0.5).add(0.6);
  m.colorNode = color('#fff1d6').mul(edge.mul(ends).mul(mote).mul(0.09).mul(W.sunVis.mul(0.7).add(0.3)).mul(W.daySky));
  shaftMat = m;
  return m;
}

let boneMat = null;
/** Bone, stone and charcoal: each vertex its own colour. */
function propMaterial() {
  if (boneMat) return boneMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  m.name = 'cave-props';
  const tint = attribute('aTint', 'vec3'), tex = detailTexture();
  // stained and pitted, darker in the cracks
  const grain = texture(tex, positionWorld.xz.mul(2.1).add(positionWorld.y)).b;
  m.colorNode = tint.mul(grain.mul(0.35).add(0.75));
  boneMat = m;
  return m;
}

// ------------------------------------------------------------------------------------------------- the rewards

/** A colour-per-vertex builder for the small things (bones, stones). */
class Props {
  constructor() { this.position = []; this.normal = []; this.color = []; this.index = []; }
  /** A lumpy ellipsoid at p with radii (rx, ry, rz) turned by yaw, flattened below `floor`. */
  lump(p, rx, ry, rz, yaw, col, R, { floor = -Infinity, rough = 0.15, detail = 7 } = {}) {
    const base = this.position.length / 3, ph = R() * 50, cy = Math.cos(yaw), sy = Math.sin(yaw);
    for (let i = 0; i <= detail; i++) {
      const th = (i / detail) * Math.PI;
      for (let j = 0; j <= detail * 2; j++) {
        const fi = (j / (detail * 2)) * TAU;
        const nx = Math.sin(th) * Math.cos(fi), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(fi);
        const k = 1 + rough * noise3(nx * 1.8 + ph, ny * 1.8, nz * 1.8 - ph);
        let lx = nx * rx * k, ly = ny * ry * k, lz = nz * rz * k;
        const x = p.x + lx * cy - lz * sy, z = p.z + lx * sy + lz * cy;
        let y = p.y + ly;
        if (y < floor) y = floor + (y - floor) * 0.15;
        this.position.push(x, y, z);
        const gx = nx / rx, gy = ny / ry, gz = nz / rz, gl = Math.hypot(gx, gy, gz);
        this.normal.push((gx * cy - gz * sy) / gl, gy / gl, (gx * sy + gz * cy) / gl);
        const sh = 0.85 + 0.3 * R();
        this.color.push(col[0] * sh, col[1] * sh, col[2] * sh);
        void lx; void ly; void lz;
      }
    }
    const w = detail * 2 + 1;
    for (let i = 0; i < detail; i++) for (let j = 0; j < detail * 2; j++) {
      const a = base + i * w + j;
      this.index.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
  /** A bent bone or rib along points, radius r (a function of 0..1 along it, or a number), capped by knobs. */
  tube(points, r, col, R) {
    const sides = 6, base = this.position.length / 3;
    let n = null;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const t = new THREE.Vector3().subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]).normalize();
      if (!n) n = new THREE.Vector3().crossVectors(Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), t).normalize();
      else n.addScaledVector(t, -n.dot(t)).normalize();
      const b = new THREE.Vector3().crossVectors(t, n);
      const rr = typeof r === 'function' ? r(i / (points.length - 1)) : r;
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * TAU, nn = n.clone().multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a) * 0.75);
        this.position.push(p.x + nn.x * rr, p.y + nn.y * rr, p.z + nn.z * rr);
        const nl = nn.length();
        this.normal.push(nn.x / nl, nn.y / nl, nn.z / nl);
        const sh = 0.92 + 0.12 * R();
        this.color.push(col[0] * sh, col[1] * sh, col[2] * sh);
      }
    }
    for (let i = 0; i < points.length - 1; i++) for (let j = 0; j < sides; j++) {
      const a = base + i * sides + j, b = base + i * sides + ((j + 1) % sides);
      this.index.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }
  /** A bone from a to b: a shaft with a knob at each end. */
  bone(a, b, r, col, R) {
    const d = new THREE.Vector3().subVectors(b, a), L = d.length(), yaw = Math.atan2(d.z, d.x);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    // (shafts lie flat on the floor here: a long thin lump along its length)
    this.lump(mid, L / 2, r, r, -yaw, col, R, { rough: 0.05, detail: 5 });
    this.lump(a, r * 1.9, r * 1.5, r * 1.7, -yaw, col, R, { rough: 0.12, detail: 4 });
    this.lump(b, r * 1.7, r * 1.4, r * 1.9, -yaw + 0.5, col, R, { rough: 0.12, detail: 4 });
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.color, 3));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

const BONE = [0.78, 0.74, 0.64], STONE = [0.34, 0.32, 0.3], CHAR = [0.06, 0.055, 0.05], ASH = [0.42, 0.4, 0.38];

/** At the far end: what a cave holds (bones, an old camp), as meshes for `group`. Glow-worms are done with the roof. */
function reward(c, R, group) {
  const floorAt = (x, z) => heightAt(x, z, c.isle);
  const e = c.end, P = new Props();
  const V = (x, z, up = 0) => new THREE.Vector3(x, floorAt(x, z) + up, z);
  // the line in: things lie across it at the end
  const yaw = Math.atan2(c.hz, c.hx);
  const off = (s, l) => [e.x + c.hx * s - c.hz * l, e.z + c.hz * s + c.hx * l];
  if (c.reward === 'bones' && c.kind === 'sea') {
    // something big the sea brought in: a run of vertebrae half sunk in the shingle and ribs curving out of it
    for (let i = 0; i < 7; i++) {
      const [x, z] = off(-1.4 + i * 0.45, 1.6 + Math.sin(i * 0.6) * 0.3);
      const p = V(x, z, 0.05);
      P.lump(p, 0.2 - i * 0.012, 0.14, 0.24 - i * 0.015, yaw + i * 0.1, BONE, R, { floor: p.y - 0.08, rough: 0.2, detail: 5 });
    }
    for (let i = 0; i < 4; i++) {
      const [x, z] = off(-1.2 + i * 0.7, 2.1);
      const a = V(x, z, -0.05), len = 1.4 + R() * 0.5, dir = yaw + Math.PI / 2 + (R() - 0.5) * 0.4;
      const pts = [];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        pts.push(new THREE.Vector3(a.x + Math.cos(dir) * len * t, a.y + Math.sin(t * Math.PI) * 0.55 * (1 - t * 0.3), a.z + Math.sin(dir) * len * t));
      }
      // (sunk at both ends into the shingle)
      P.tube(pts, (t) => 0.05 - t * 0.022, BONE, R);
    }
  } else if (c.reward === 'bones') {
    // a goat that came in and did not go out: a skull, long bones, a scatter of ribs
    // the skull lying on its side: a cranium, a long narrow face, and the horns sweeping back off the brow
    const [sx, sz] = off(0.2, 0.3), sy = yaw + 0.7, fx = Math.cos(sy), fz = Math.sin(sy);
    const s = V(sx, sz, 0.075);
    P.lump(s, 0.09, 0.075, 0.075, -sy, BONE, R, { floor: s.y - 0.06, rough: 0.1 });
    P.lump(new THREE.Vector3(s.x + fx * 0.14, s.y - 0.02, s.z + fz * 0.14), 0.12, 0.045, 0.05, -sy, BONE, R, { floor: s.y - 0.07, rough: 0.08, detail: 6 });
    for (const side of [-1, 1]) {
      const hx = s.x - fz * side * 0.05, hz = s.z + fx * side * 0.05, pts = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8, back = t * 0.3, out = t * t * 0.12 * side;
        pts.push(new THREE.Vector3(hx - fx * back - fz * out, s.y + 0.06 + Math.sin(t * 2.2) * 0.12 - t * t * 0.1, hz - fz * back + fx * out));
      }
      P.tube(pts, (t) => 0.028 * (1 - t * 0.8), [0.42, 0.38, 0.32], R);
    }
    const [mx, mz] = off(0.5, 0.65);
    P.lump(V(mx, mz, 0.02), 0.11, 0.02, 0.04, -(sy + 0.5), BONE, R, { rough: 0.1, detail: 5 });
    for (let i = 0; i < 9; i++) {
      const [x, z] = off((R() - 0.5) * 2.4, (R() - 0.5) * 2);
      const a = R() * TAU, L = 0.18 + R() * 0.3, p = V(x, z, 0.025);
      P.bone(p, new THREE.Vector3(p.x + Math.cos(a) * L, p.y, p.z + Math.sin(a) * L), 0.017, BONE, R);
    }
  } else if (c.reward === 'camp') {
    // someone sat out a storm here long ago: a ring of hearth stones round old charcoal, a crate, a bedroll, a lamp
    const [hx, hz] = off(0.5, 0);
    const hp = V(hx, hz);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + R() * 0.3, x = hx + Math.cos(a) * 0.5, z = hz + Math.sin(a) * 0.5;
      const p = V(x, z, 0.06);
      P.lump(p, 0.13 + R() * 0.05, 0.09, 0.11, R() * 3, STONE, R, { floor: p.y - 0.05, rough: 0.25, detail: 5 });
    }
    P.lump(new THREE.Vector3(hp.x, hp.y + 0.01, hp.z), 0.38, 0.04, 0.36, 0, ASH, R, { rough: 0.3, detail: 6 });
    for (let i = 0; i < 6; i++) {
      const a = R() * TAU, d = R() * 0.22, p = V(hx + Math.cos(a) * d, hz + Math.sin(a) * d, 0.05);
      P.bone(p, new THREE.Vector3(p.x + Math.cos(a + 1) * 0.25, p.y, p.z + Math.sin(a + 1) * 0.25), 0.025, CHAR, R);
    }
    const B = new BuiltBuilder();
    const [cx, cz] = off(-0.4, 1.4);
    const cp = V(cx, cz), ex = new THREE.Vector3(Math.cos(yaw + 0.3), 0, Math.sin(yaw + 0.3)), ez = new THREE.Vector3(-ex.z, 0, ex.x);
    B.box(cp.clone().add(new THREE.Vector3(0, 0.22, 0)), ex.clone().multiplyScalar(0.34), new THREE.Vector3(0, 0.22, 0), ez.clone().multiplyScalar(0.24), KIND.WEATHERED, { tone: 0.6, seed: 3 });
    // its lid off and leaning on it
    B.box(cp.clone().add(ez.clone().multiplyScalar(0.36)).add(new THREE.Vector3(0, 0.24, 0)), ex.clone().multiplyScalar(0.36), ez.clone().multiplyScalar(0.012).add(new THREE.Vector3(0, 0.0, 0)), new THREE.Vector3(0, 0.24, 0).add(ez.clone().multiplyScalar(-0.08)), KIND.WEATHERED, { tone: 0.8, seed: 5 });
    const [bx, bz] = off(-0.9, -1.0);
    const bp = V(bx, bz, 0.13), bd = new THREE.Vector3(Math.cos(yaw + 1.3), 0, Math.sin(yaw + 1.3)).multiplyScalar(0.42);
    B.pole(bp.clone().sub(bd), bp.clone().add(bd), 0.13, 0.13, KIND.CANVAS, { sides: 10, tone: 0.2, seed: 2 });
    B.lashing(bp.clone().addScaledVector(bd, 0.6), bd, 0.13, 0.03, 1.2, 0.008, { seed: 1 });
    const [lx, lz] = off(-0.2, 1.4);
    const lp = V(lx, lz);
    B.pole(lp.clone().add(new THREE.Vector3(0, 0.0, 0)), lp.clone().add(new THREE.Vector3(0, 0.02, 0)), 0.07, 0.07, KIND.METAL, { sides: 8 });
    B.pole(lp.clone().add(new THREE.Vector3(0, 0.02, 0)), lp.clone().add(new THREE.Vector3(0, 0.17, 0)), 0.055, 0.055, KIND.GLASS, { sides: 8, cap: false });
    B.pole(lp.clone().add(new THREE.Vector3(0, 0.17, 0)), lp.clone().add(new THREE.Vector3(0, 0.23, 0)), 0.07, 0.025, KIND.METAL, { sides: 8 });
    B.tube([lp.clone().add(new THREE.Vector3(-0.05, 0.22, 0)), lp.clone().add(new THREE.Vector3(0, 0.3, 0)), lp.clone().add(new THREE.Vector3(0.05, 0.22, 0))], 0.005, KIND.METAL, { sides: 4 });
    const kit = new THREE.Mesh(B.build(), builtMaterial());
    kit.name = 'cave-camp';
    kit.receiveShadow = true;
    group.add(kit);
  }
  if (P.position.length) {
    const mesh = new THREE.Mesh(P.build(), propMaterial());
    mesh.name = 'cave-props';
    group.add(mesh);
  }
}

/** Glow-worms over the chamber and the far passage: lights on the roof (a cave whose reward they are). */
function glowWorms(c, R) {
  const position = [], seed = [], index = [];
  const n = Math.round(260 + c.chamber.r * 60);
  for (let tries = 0; tries < n * 2 && position.length / 12 < n; tries++) {
    const a = R() * TAU, d = Math.sqrt(R()) * (c.chamber.r + 1.5);
    const x = c.chamber.x + Math.cos(a) * d, z = c.chamber.z + Math.sin(a) * d;
    const f = heightAt(x, z, c.isle);
    if (airAt(c, x, f + 0.5, z) > -0.2) continue;
    const roof = roofOver(c, x, f, z);
    if (roof === null) continue;
    // on the roof itself (a little under it: the rock's knobs), a thread of light hanging
    const y = roof - 0.06 - R() * 0.1, s = 0.012 + R() * 0.012, k = R();
    const base = position.length / 3;
    position.push(x - s, y, z - s, x + s, y, z - s, x, y, z + s, x, y - s * 2.5, z);
    seed.push(k, k, k, k);
    index.push(base, base + 1, base + 3, base + 1, base + 2, base + 3, base + 2, base, base + 3, base, base + 2, base + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, glowMaterial());
  mesh.name = 'cave-glow';
  return mesh;
}

/** Still water: the pool at the end, and in a sea cave the run of pools along its floor. */
function waters(c) {
  const position = [], index = [];
  const disc = (x, y, z, r) => {
    const base = position.length / 3, n = 20;
    position.push(x, y, z);
    for (let i = 0; i < n; i++) position.push(x + Math.cos((i / n) * TAU) * r, y, z + Math.sin((i / n) * TAU) * r);
    for (let i = 0; i < n; i++) index.push(base, base + 1 + ((i + 1) % n), base + 1 + i);
  };
  if (c.pool) disc(c.pool.x, c.pool.y, c.pool.z, c.pool.r);
  if (c.kind === 'sea') {
    // a ribbon along the passage at the pools' level: where the floor rises over it, the floor hides it
    const P = c.pts, y = 0.52, base = position.length / 3;
    let n = 0;
    // (from a few metres in: outside, the shore's top is over the pools' level and the sea is the sea)
    for (let i = 2; i < P.length; i++) {
      const a = P[i - 1], b = P[i], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const steps = Math.max(1, Math.ceil(l / 2));
      for (let k = i === 2 ? 0 : 1; k <= steps; k++) {
        const t = k / steps, x = a.x + dx * t, z = a.z + dz * t, w = (a.hw + (b.hw - a.hw) * t) + 0.6;
        position.push(x - (dz / l) * w, y, z + (dx / l) * w, x + (dz / l) * w, y, z - (dx / l) * w);
        n++;
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // (wound either way: both faces up)
  const nrm = g.getAttribute('normal');
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, waterMaterial());
  mesh.material.side = THREE.DoubleSide;
  mesh.name = 'cave-water';
  return mesh;
}

/** The shaft of daylight down a hole in the roof. */
function shaft(c) {
  const h = c.hole;
  const f = heightAt(h.x, h.z, c.isle), t = topAt(c, h.x, h.z) ?? f + 10;
  const position = [], v = [], index = [];
  const n = 16, rings = [[t + 1, h.r * 0.95, 0], [f + 0.1, h.r * 1.25, 1]];
  for (const [y, r, k] of rings) {
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      position.push(h.x + Math.cos(a) * r, y, h.z + Math.sin(a) * r);
      v.push(1, k);
    }
  }
  // (a second, thinner column inside, for the bright core)
  for (const [y, r, k] of rings) {
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU + 0.2;
      position.push(h.x + Math.cos(a) * r * 0.5, y, h.z + Math.sin(a) * r * 0.5);
      v.push(0.3, k);
    }
  }
  for (const o of [0, 2 * (n + 1)]) for (let i = 0; i < n; i++) index.push(o + i, o + i + 1, o + n + 1 + i, o + i + 1, o + n + 2 + i, o + n + 1 + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aShaft', new THREE.Float32BufferAttribute(v, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, shaftMaterial());
  mesh.name = 'cave-shaft';
  mesh.renderOrder = 3;
  return mesh;
}

// ------------------------------------------------------------------------------------------------- the whole

function rockMesh(c, mesh, look, extra = null) {
  const g = new THREE.BufferGeometry();
  const cat = (a, b) => (b ? Float32Array.from([...a, ...b]) : Float32Array.from(a));
  g.setAttribute('position', new THREE.BufferAttribute(cat(mesh.position, extra?.position), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(cat(look.normal, extra?.normal), 3));
  g.setAttribute('aRock', new THREE.BufferAttribute(cat(look.rock, extra?.rock), 4));
  g.setAttribute('aAlong', new THREE.BufferAttribute(cat(look.along, extra?.along), 1));
  g.setAttribute('aCave', new THREE.BufferAttribute(cat(look.cave, extra?.cave), 2));
  const nv0 = mesh.position.length / 3, index = extra ? [...mesh.index, ...extra.index.map((i) => i + nv0)] : mesh.index;
  g.setIndex(index);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, rockMaterial(c.kind === 'sea'));
  m.name = `cave-${c.id}`;
  const shadows = TIER.landShadow > 0;
  m.receiveShadow = shadows;
  return m;
}

/**
 * The floor of a cave: the ground's own, cut level, but with what lies on a cave floor rather than the forest's
 * (sand and shingle in a sea cave, grit and silt in a hill cave), a skin a few centimetres over it from just
 * outside the mouth to the back of the chamber, its edges under the walls.
 */
function floorMesh(c) {
  const h = 0.5, position = [], fade = [], light = [], index = [], lit = { pts: c.pts, hole: c.hole };
  const s0 = c.kind === 'sea' ? -BANK : -6, l0 = -c.width + 2;
  const ns = Math.floor((c.reach - 6 - s0) / h) + 1, nl = Math.floor((2 * c.width - 4) / h) + 1;
  const id = new Int32Array(ns * nl).fill(-1), q = {};
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nl; j++) {
      const s = s0 + i * h, l = l0 + j * h;
      const [x, z] = toWorld(c, s, l);
      project(c, x, z, q);
      // (outside, a ragged apron of what has come out of the cave, narrowing away from the mouth; before a sea
      // cave, its bank of shingle down into the sea. How far in from its edge each point is, as aFade: the
      // material cuts the edge where it runs through, so it follows the ground and not the grid)
      const out = c.kind === 'sea' ? -0.5 : -3.2;
      const apron = Math.min(q.hw + 1.3 - Math.max(0, -s) * 0.35 - q.lat, s - out - 1.4 * noise3(x * 0.45, 3.1, z * 0.45));
      const rise = bankRise(c, x, z);
      const f = Math.max(apron / 0.6 + 0.5, rise > 0 ? (rise - 0.03) / 0.12 + 0.5 : -1);
      if (f < -1) continue;
      id[i * nl + j] = position.length / 3;
      // (inside, a little uneven: ripples of sand, a hump of silt)
      const lumpy = smooth(0.5, 2.5, apron) * (rise > 0 ? 0 : 1);
      const dy = lumpy * (0.045 * noise3(x * 0.7, 2.3, z * 0.7) + 0.02 * noise3(x * 2.2, 5.1, z * 2.2));
      const y = heightAt(x, z, c.isle) + rise + 0.035 + dy;
      position.push(x, y, z);
      fade.push(Math.min(1.5, f));
      light.push(lightIn(lit, x, y + 0.4, z));
    }
  }
  for (let i = 0; i < ns - 1; i++) {
    for (let j = 0; j < nl - 1; j++) {
      const a = id[i * nl + j], b = id[(i + 1) * nl + j], d = id[i * nl + j + 1], e = id[(i + 1) * nl + j + 1];
      // (s, lat, up turn as x, z, y: wound so it faces up; none wholly outside the edge)
      if (a >= 0 && b >= 0 && e >= 0 && Math.max(fade[a], fade[b], fade[e]) > 0.3) index.push(a, e, b);
      if (a >= 0 && e >= 0 && d >= 0 && Math.max(fade[a], fade[d], fade[e]) > 0.3) index.push(a, d, e);
    }
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aFade', new THREE.Float32BufferAttribute(fade, 1));
  g.setAttribute('aLight', new THREE.Float32BufferAttribute(light, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, floorMaterial(c.kind === 'sea'));
  m.name = `cave-${c.id}-floor`;
  m.receiveShadow = TIER.landShadow > 0;
  return m;
}

/**
 * Every cave. Returns { group, update(dt, time, camera), wallsNear(x, z, radius, out, eyeY), roofAt(x, z),
 * stats() }: wallsNear adds circles ({ x, z, r }) where a cave's rock stands at the height you are walking (its
 * walls, the face round the mouth, the edge of a hole in the roof), roofAt the rock's top you can stand on.
 */
export function createCaves({ renderer, scene, camera } = {}) {
  const group = new THREE.Group();
  group.name = 'caves';
  const shadows = TIER.landShadow > 0;
  const list = CAVE_PLANS.map((c) => {
    let ymid = 0;
    for (const p of c.pts) ymid += p.y / c.pts.length;
    let top = null;
    return {
      c, coarse: null, fine: null, inside: null, job: null, jobKind: '', dist: Infinity,
      // (the rock's highest point: its grid is worked out the first time anything comes near, not at load)
      get top() { return (top ??= grid(c).top.reduce((a, b) => Math.max(a, b), -Infinity)); },
      light: { pts: c.pts, hole: c.hole, sphere: { x: c.cx, y: ymid + 3, z: c.cz, r: c.radius + 6 } },
    };
  });
  let frames = 0, warmed = false;

  function* buildCoarse(e) {
    const mesh = yield* surface(e.c, COARSE, false);
    const look = yield* looks(e.c, mesh, false);
    e.coarse = rockMesh(e.c, mesh, look);
    e.coarse.visible = false;
    group.add(e.coarse);
  }

  function* buildFine(e) {
    const c = e.c, R = rng(1000 + c.id * 37);
    const mesh = yield* surface(c, FINE, true);
    const look = yield* looks(c, mesh, true);
    const extra = { position: [], normal: [], rock: [], along: [], cave: [], index: [] };
    formations(c, R, (x, y, z, dir, len, r0, RR) => spike(extra, x, y, z, dir, len, r0, RR, c));
    rubble(c, R, extra);
    yield;
    const fine = rockMesh(c, mesh, look, extra);
    fine.castShadow = shadows;
    const inside = new THREE.Group();
    inside.name = `cave-${c.id}-inside`;
    const floor = floorMesh(c);
    if (floor) inside.add(floor);
    yield;
    const water = waters(c);
    if (water) inside.add(water);
    if (c.reward === 'glow') inside.add(glowWorms(c, R));
    if (c.hole) inside.add(shaft(c));
    reward(c, R, inside);
    // (handed over only now, all of it at once: update() takes a fine cave to have its inside too)
    fine.visible = false; inside.visible = false;
    group.add(fine, inside);
    e.fine = fine; e.inside = inside;
  }

  /** Compiles the caves' shaders once, on a throwaway of each, out of sight. */
  function warmUp() {
    if (warmed || !renderer || !scene || !camera) return;
    warmed = true;
    const dummy = new THREE.Group();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    for (const [name, size] of [['aTint', 3], ['aRock', 4], ['aAlong', 1], ['aCave', 2], ['aSeed', 1], ['aShaft', 2], ['uv', 2], ['aGrain', 3], ['aKind', 4], ['aFade', 1], ['aLight', 1]]) g.setAttribute(name, new THREE.Float32BufferAttribute(new Array(3 * size).fill(0.5), size));
    for (const m of [rockMaterial(true), rockMaterial(false), floorMaterial(true), floorMaterial(false), glowMaterial(), waterMaterial(), shaftMaterial(), propMaterial(), builtMaterial()]) {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.copy(camera.position).add(new THREE.Vector3(0, -2000, 0));
      mesh.frustumCulled = false;
      dummy.add(mesh);
    }
    scene.add(dummy);
    warm(renderer, dummy, camera, scene, { after: () => scene.remove(dummy) });
  }

  const order = [];
  /** Works on what is to be built, nearest first, for `budget` milliseconds. */
  function build(budget) {
    if (!order.length) for (const e of list) order.push(e);
    order.sort((a, b) => a.dist - b.dist);
    const t0 = performance.now();
    for (const e of order) {
      if (performance.now() - t0 > budget) break;
      if (!e.job) {
        if (e.dist < NEAR && !e.fine) { e.job = buildFine(e); e.jobKind = 'fine'; }
        else if (e.dist < FAR && !e.coarse) { e.job = buildCoarse(e); e.jobKind = 'coarse'; }
        else continue;
      }
      while (performance.now() - t0 < budget) {
        const step = e.job.next();
        if (step.done) { e.job = null; break; }
      }
    }
  }
  const distances = (cam) => {
    const px = cam.position.x, pz = cam.position.z;
    for (const e of list) e.dist = Math.max(0, Math.hypot(px - e.c.cx, pz - e.c.cz) - e.c.radius);
  };
  return {
    group,
    caves: list,
    /** Builds at once whatever the view from `cam` wants (tests and fixed shots). */
    settle(cam = camera) { frames = Math.max(frames, 21); distances(cam); build(60000); },
    update(dt, time, cam) {
      frames++;
      distances(cam);
      // the shaders, once the world is up; the coarse rock of every cave in sight; the fine of the near ones
      if (frames > 20) {
        warmUp();
        build(BUDGET);
      }
      for (const e of list) {
        const near = e.fine && e.dist < NEAR + 30;
        if (e.fine && e.inside) { e.fine.visible = near; e.inside.visible = near && e.dist < NEAR; }
        if (e.coarse) e.coarse.visible = !near && e.dist < FAR;
        // (a fine cave left far behind goes back to coarse, and its fine is let go)
        if (e.fine && e.dist > NEAR * 2.5) {
          group.remove(e.fine, e.inside);
          e.fine.geometry.dispose();
          e.inside.traverse((o) => o.geometry?.dispose());
          e.fine = null; e.inside = null;
        }
      }
      // the dark: the nearest caves
      const lit = list.filter((e) => e.dist < 600).sort((a, b) => a.dist - b.dist).map((e) => e.light);
      setCaves(lit);
      void dt; void time;
    },
    wallsNear(x, z, radius, out, eyeY) {
      for (const e of list) {
        const c = e.c;
        if (Math.hypot(x - c.cx, z - c.cz) > c.radius + radius) continue;
        if (eyeY - 1.6 > e.top + 1.5) continue;
        // the rock at knee and at chest height, as a wall: how far into it (or short of it) you stand and which way
        // is out, handed over as one big circle whose edge lies along the rock's face there. (A circle for every
        // bit of rock near would do on the face, but one pushed into the rock is passed from circle to circle,
        // and can come out anywhere.)
        for (const y of [eyeY - 1.18, eyeY - 0.35]) {
          const f = fieldAt(c, x, y, z);
          if (f < -0.9) continue;
          const h = 0.2, fx = fieldAt(c, x + h, y, z) - fieldAt(c, x - h, y, z), fz = fieldAt(c, x, y, z + h) - fieldAt(c, x, y, z - h);
          const gl = Math.hypot(fx, fz);
          if (gl < 1e-5) continue;
          // (the field is near enough metres; where two of its parts meet its slope runs steep, and there the
          // slope would make the rock seem nearer than it is)
          const d = f / Math.min(1, Math.max(gl / (2 * h), 0.5));
          if (d < -0.45) continue;
          const R = 2.5, k = R - Math.min(d, 3);
          out.push({ x: x + (fx / gl) * k, z: z + (fz / gl) * k, r: R });
        }
        // the hole in the roof, from above
        if (c.hole && Math.hypot(x - c.hole.x, z - c.hole.z) < c.hole.r + radius + 0.5 && eyeY - 1.68 > c.chamber.y + c.chamber.ht) {
          out.push({ x: c.hole.x, z: c.hole.z, r: c.hole.r + 0.25 });
        }
      }
      return out;
    },
    roofAt,
    stats: () => ({ caves: list.length, coarse: list.filter((e) => e.coarse).length, fine: list.filter((e) => e.fine).length }),
  };
}
