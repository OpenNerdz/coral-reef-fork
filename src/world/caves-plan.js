// Caves in the cliffs and the hills. (Planned here; drawn by caves.js.)
//
// The ground is a height field, so a cave cannot simply be dug into it: its passage is cut down into the ground
// as a trench (carve.js), and its rock is built back over that: walls, roof, the face round the mouth and the
// rock on top, one solid described here (airAt, topAt) and drawn by caves.js. Where that rock rises above the
// ground round it, it is an outcrop over the cave; where it sinks below, the ground hides it. Its top is ground
// you can walk on (roofAt, handed to the swimmer as a deck), caves.js keeps you off its walls, and nothing
// grows on it (caveClear).
//   sea    in the sea cliffs of a high island: a tall mouth at the top of the strip of shore under the cliff,
//          a passage with pools along its floor running straight in, a chamber, often a hole in its roof
//   hill   in a crag or a steep bank inland, in sight of a path: a dark mouth in a rock face, a passage, a chamber
// Each has something at its far end (`reward`) and a level bit of floor there (`end`) for whatever is left in it.
import { rng, noise3, fbm2, smooth } from '../core/noise.js';
import { SEED } from '../core/config.js';
import { ISLANDS } from './archipelago.js';
import { heightAt, seaCliff, coastline, beachWidth, trailAt, biomeAt } from './isle-shape.js';
import { registerCarve, natural, claim, claimed, carvesOf } from './carve.js';
import { wetAt } from './streams-plan.js';

const TAU = Math.PI * 2;
/** Floor kept level this far beyond a passage's walls (under its rock): the ground's coarse mesh rises only in the rock. */
export const SHELF = 3.6;
/** How far the rock reaches beyond the passage's walls. */
export const SKIN = 10;
/** Out to here beyond the walls it stands proud of the ground (and over a sea cliff, of the cliff's own rock). */
export const BAND = 6.5;
/** How far out from a sea cave's mouth its bank of shingle may run (bankAt). */
export const BANK = 22;

// ---------------------------------------------------------------- the passage, and where a point lies against it

/** Scratch for project(): lat (metres from the line), y (floor), hw, ht (half width, height), s (along), L (daylight). */
const Q = { lat: 0, y: 0, hw: 0, ht: 0, s: 0, L: 1 };
/** The nearest point of cave c's passage line to (x, z), into `out`. */
export function project(c, x, z, out = Q) {
  const P = c.pts;
  let best = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b.x - a.x, dz = b.z - a.z;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - a.x - dx * t, ez = z - a.z - dz * t;
    const d = Math.sqrt(ex * ex + ez * ez), hw = a.hw + (b.hw - a.hw) * t;
    // (measured from the walls, so where a narrow passage meets the chamber the chamber has the point)
    if (d - hw < best) {
      best = d - hw;
      out.lat = d; out.hw = hw; out.y = a.y + (b.y - a.y) * t; out.ht = a.ht + (b.ht - a.ht) * t;
      out.s = a.s + (b.s - a.s) * t; out.L = a.L + (b.L - a.L) * t;
    }
  }
  return out;
}

/** (x, z) in the cave's own frame: s in along the mouth's heading, lat across it. */
export const frame = (c, x, z) => {
  const dx = x - c.mx, dz = z - c.mz;
  return [dx * c.hx + dz * c.hz, -dx * c.hz + dz * c.hx];
};
export const toWorld = (c, s, lat) => [c.mx + c.hx * s - c.hz * lat, c.mz + c.hz * s + c.hx * lat];

/** How far a pool lets the floor down at (x, z). */
const dipAt = (c, x, z) => (c.pool ? c.pool.depth * smooth(c.pool.r, c.pool.r * 0.45, Math.hypot(x - c.pool.x, z - c.pool.z)) : 0);

/**
 * How far point (x, y, z) is from the open passage, roughly in metres (negative inside it): each piece of the
 * line with its own section (walls near upright at the floor, a rounded roof), joined, the walls and roof
 * roughened, and any hole in the roof. The open reaches a little under the floor: the floor is the ground's.
 */
export function airAt(c, x, y, z) {
  const P = c.pts;
  let out = Infinity, yf = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b.x - a.x, dz = b.z - a.z;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const lat = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    const hw = a.hw + (b.hw - a.hw) * t, ht = a.ht + (b.ht - a.ht) * t, f = a.y + (b.y - a.y) * t;
    if (lat > hw + 4) continue;
    const u = lat / hw, v = Math.max(0, y - f + 0.9) / (ht + 0.9);
    const e = (Math.cbrt(u * u * u + v * v * v) - 1) * Math.min(hw, ht) * 0.8;
    const d = Math.max(e, f - 0.9 - y);
    if (d < out) { out = d; yf = f; }
  }
  const n = c.seed;
  // the hole in the roof: a chimney up through the rock to the day
  const hole = c.hole && y > c.chamber.y + 1.5 ? Math.hypot(x - c.hole.x, z - c.hole.z) - c.hole.r * (1 + 0.25 * noise3(x * 0.5, y * 0.2 + n, z * 0.5)) : Infinity;
  if (out > 3) return Math.min(out, hole);
  const up = smooth(0.15, 1.1, y - yf);
  out += up * (0.5 * noise3(x * 0.34 + n, y * 0.42, z * 0.34 - n) + 0.2 * noise3(x * 0.9, y * 1.1 + n, z * 0.9) + 0.07 * noise3(x * 2.6 - n, y * 2.6, z * 2.6));
  return Math.min(out, hole);
}

/** The rock's own roughness at a point near its outside (added to how deep in it the point is; fine adds the small knobs). */
export const rockNoise = (c, x, y, z, fine = true) => 0.55 * noise3(x * 0.19 + c.seed, y * 0.23, z * 0.19)
  + (fine ? 0.22 * noise3(x * 0.7, y * 0.8 - c.seed, z * 0.7) + 0.08 * noise3(x * 2.1 + c.seed, y * 2.1, z * 2.1) : 0);

/** The rock's top at (x, z), or null off the cave's grid (see grid()). */
export function topAt(c, x, z) {
  const g = grid(c);
  const [s, lat] = frame(c, x, z);
  const fs = (s - g.s0) / g.step, fl = (lat + g.w) / g.step;
  if (fs < 0 || fl < 0 || fs >= g.ns - 1 || fl >= g.nl - 1) return null;
  const i = Math.floor(fs), j = Math.floor(fl), u = fs - i, v = fl - j, T = g.top, k = i * g.nl + j;
  return (T[k] * (1 - v) + T[k + 1] * v) * (1 - u) + (T[k + g.nl] * (1 - v) + T[k + g.nl + 1] * v) * u;
}

/**
 * The rock's top over a grid in the cave's frame, worked out the first time it is asked for: the ground as it
 * was before the cave was cut, pushed out over the face by `push` (less toward the sides, where the face round it
 * takes over), a little proud of it over the cut and sunk under it at the edges, where it comes up out of the soil;
 * down under the shore or the floor in front of the face; and where the ground does not stand high enough over
 * the passage to roof it, a hump of rock of its own.
 */
export function grid(c) {
  if (c.grid) return c.grid;
  const step = 0.5, s0 = -9, w = c.width;
  const ns = Math.ceil((c.reach - s0) / step) + 1, nl = Math.ceil((2 * w) / step) + 1;
  const ground = new Float32Array(ns * nl), top = new Float32Array(ns * nl);
  natural(() => {
    for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) {
      const [x, z] = toWorld(c, s0 + i * step, -w + j * step);
      ground[i * nl + j] = heightAt(x, z, c.isle);
    }
  });
  const at = (s, lat) => {
    const fs = Math.min(ns - 1.001, Math.max(0, (s - s0) / step)), fl = Math.min(nl - 1.001, Math.max(0, (lat + w) / step));
    const i = Math.floor(fs), j = Math.floor(fl), u = fs - i, v = fl - j, k = i * nl + j;
    return (ground[k] * (1 - v) + ground[k + 1] * v) * (1 - u) + (ground[k + nl] * (1 - v) + ground[k + nl + 1] * v) * u;
  };
  const q = {};
  for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) {
    const s = s0 + i * step, lat = -w + j * step;
    const [x, z] = toWorld(c, s, lat);
    project(c, x, z, q);
    const edge = q.hw + SKIN, band = q.hw + BAND;
    const push = c.push * (1 - smooth(band - 0.5, edge - 0.5, q.lat)) * (0.75 + 0.5 * fbm2(x * 0.08 + c.seed, z * 0.08, 2));
    let t = at(s + push, lat);
    t += 0.55 - 2.8 * smooth(band, edge, q.lat) + 0.3 * fbm2(x * 0.15 - c.seed, z * 0.15, 2);
    t -= 2.5 * smooth(-push - 0.3, -push - 2.5, s);
    if (s > -push - 0.6) {
      const need = q.y + q.ht + 3.2 + 0.5 * fbm2(x * 0.11, z * 0.11 + c.seed, 2);
      const hump = need - 3.2 * smooth(q.hw + 0.8, q.hw + 4.8, q.lat) ** 1.4 - 0.08 * Math.max(0, q.s - c.end.s);
      if (hump > t) t = hump;
    }
    top[i * nl + j] = t;
  }
  c.grid = { step, s0, w, ns, nl, ground, top };
  return c.grid;
}

/** Height of the rock's top you could stand on at (x, z) of cave c, or -Infinity (an open cut, the hole, off it). */
function topFloor(c, x, z) {
  const q = project(c, x, z);
  if (q.lat > q.hw + SKIN) return -Infinity;
  const t = topAt(c, x, z);
  if (t === null) return -Infinity;
  if (q.lat < q.hw + 0.3 && t < q.y + q.ht + 0.8) return -Infinity;
  if (c.hole && Math.hypot(x - c.hole.x, z - c.hole.z) < c.hole.r + 0.3) return -Infinity;
  return t + rockNoise(c, x, t, z, false);
}

// ---------------------------------------------------------------- where caves go

const r = rng(SEED * 613 + 29);
const PLANS = [];
const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * A cave from its mouth (mx, mz, floor y0), its heading in (hx, hz), and its run: [{ s, lat, y, hw, ht }] from the
 * mouth in (lat across the heading), the last being the chamber's middle with the chamber's size.
 */
function make(isle, kind, mx, mz, hx, hz, y0, run, { push, pool, hole, reward }) {
  const c = { isle, kind, mx, mz, hx, hz, y0, seed: r() * 100, push, reward, pool: null, hole: null };
  // the line starts outside the mouth, its floor sunk there, so the passage opens right through the face
  const line = [{ s: -7, lat: run[0].lat, y: y0 - 1.6, hw: run[0].hw * 1.15, ht: run[0].ht + 1.6 }, ...run];
  c.pts = [];
  let along = -7;
  for (const p of line) {
    const [x, z] = toWorld(c, p.s, p.lat), prev = c.pts[c.pts.length - 1];
    if (prev) along += Math.hypot(x - prev.x, z - prev.z);
    c.pts.push({ x, z, y: p.y, hw: p.hw, ht: p.ht, s: along, L: 1 });
  }
  // daylight: gone a dozen metres in, further behind a big mouth
  const reach = 6 + run[0].ht * 1.1;
  for (const p of c.pts) p.L = p.s <= 0 ? 1 : 0.012 + 0.988 * (1 - smooth(-0.5, reach, p.s)) ** 1.6;
  const last = c.pts[c.pts.length - 1];
  c.chamber = { x: last.x, z: last.z, y: last.y, r: last.hw, ht: last.ht };
  c.bottom = Math.min(...c.pts.map((p) => p.y)) - 3;
  c.reach = Math.max(...c.pts.map((p) => frame(c, p.x, p.z)[0] + p.hw)) + SKIN + 1;
  c.width = Math.max(...c.pts.map((p) => Math.abs(frame(c, p.x, p.z)[1]) + p.hw)) + SKIN + 1;
  // something to find at the far end, on level floor to one side; a pool to the other, and over it perhaps a
  // hole in the roof
  const side = r.sign(), off = Math.min(c.chamber.r * 0.45, 2.4), [ls, ll] = frame(c, last.x, last.z);
  const [ex, ez] = toWorld(c, ls - off * 0.3, ll - side * off);
  c.end = { s: last.s, x: ex, y: last.y, z: ez };
  if (pool) {
    const [px, pz] = toWorld(c, ls + off * 0.35, ll + side * off * 1.15);
    c.pool = { x: px, z: pz, r: Math.min(c.chamber.r * 0.48, r.range(1.6, 2.6)), depth: 0.5, y: last.y - 0.08 };
  }
  if (hole) c.hole = { x: (c.pool ?? c.chamber).x, z: (c.pool ?? c.chamber).z, r: r.range(1.1, 1.6) };
  // (round the rock's whole grid, which runs from 9 m before the mouth)
  c.radius = Math.max(Math.hypot(c.reach * 0.42 + 9, c.width), Math.hypot(c.reach * 0.58, c.width));
  [c.cx, c.cz] = toWorld(c, c.reach * 0.42, 0);
  return c;
}

/** Cuts a cave's passage into the ground: a level floor out to a shelf under its walls, then back up to the ground. */
function carveOf(c) {
  const q = {};
  registerCarve(c.isle, {
    x: c.cx, z: c.cz, r: c.radius + 6,
    apply(x, z, y) {
      project(c, x, z, q);
      const [s, lat] = frame(c, x, z);
      let target = q.y - 0.03 - dipAt(c, x, z);
      let t = smooth(q.hw + SHELF, q.hw + SHELF + 3.5, q.lat);
      // in front of the mouth the floor carries on level, back into the ground over a few metres
      if (s < 0) { target = c.y0 - 0.03; t = Math.max(t, smooth(-1, -6, s)); }
      void lat;
      return Math.min(y, target + (y - target) * t);
    },
  });
  for (const p of c.pts) claim(c.isle, p.x, p.z, p.hw + SKIN, 'cave');
}

/**
 * Before a sea cave the shore under the cliff drops a metre and more straight to the sea floor (and the shore is
 * not the carves' to change): a bank of shingle washed out of the mouth runs down under the water instead, so you
 * can wade out of the sea and in. Its top at (x, z), where it stands above the ground, or -Infinity.
 */
export function bankAt(c, x, z) {
  const rise = bankRise(c, x, z);
  return rise > 0.02 ? heightAt(x, z, c.isle) + rise : -Infinity;
}

/** How far a sea cave's bank of shingle stands over the ground at (x, z): 0 off it. */
export function bankRise(c, x, z) {
  if (c.kind !== 'sea') return 0;
  const [s, lat] = frame(c, x, z);
  if (s > 2.5 || s < -BANK) return 0;
  // (a fan, spreading as it runs out from the mouth; and on in through the mouth a little, over the step where the
  // cave's floor meets the shore)
  const hw = c.pts[1].hw, out = Math.max(0, -s), w1 = Math.min(hw + 5 + 0.3 * out, c.width - 2.5);
  const k = smooth(w1, hw + 1.5 + 0.15 * out, Math.abs(lat)) * smooth(-BANK, 1 - BANK, s) * smooth(2.5, 1.5, s);
  if (k <= 0) return 0;
  // its top down the middle: never lower than the shore landward of it less one in three (bankLine), so it meets
  // the shore wherever the shore begins and runs on down at that slope until it is under the sea floor
  const B = c.bank ??= bankLine(c);
  const f = (s + BANK) / 0.25, i = Math.min(B.length - 2, Math.floor(f)), ramp = B[i] + (B[i + 1] - B[i]) * (f - i);
  return Math.max(0, ramp - heightAt(x, z, c.isle)) * k;
}

/** The shingle bank's top along the middle of a sea cave's approach, s from -BANK to 2.5 every 0.25 m. */
function bankLine(c) {
  const n = Math.round((BANK + 2.5) / 0.25) + 1, B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [x, z] = toWorld(c, -BANK + i * 0.25, 0);
    B[i] = heightAt(x, z, c.isle);
  }
  for (let i = n - 2; i >= 0; i--) B[i] = Math.max(B[i], B[i + 1] - 0.25 * 0.33);
  return B;
}

/**
 * Whether a stream comes near a cave whose mouth is at (mx, mz) facing (hx, hz) (inward): its water, or the
 * valley it has cut (streams-plan.js, whose carves are in before these, the planning seeing the ground without
 * them), anywhere on the way up to the mouth or over the rock the passage runs under.
 */
function streamNear(isle, mx, mz, hx, hz, s0, s1) {
  const list = carvesOf(isle);
  for (let s = s0; s <= s1; s += 2) {
    for (const lat of s < 4 ? [-5, -2.5, 0, 2.5, 5] : [-10, -5, 0, 5, 10]) {
      const x = mx + hx * s - hz * lat, z = mz + hz * s + hx * lat;
      if (wetAt(x, z) > 0.02) return true;
      const y = heightAt(x, z, isle);
      let v = y;
      for (const sh of list) if ((x - sh.x) ** 2 + (z - sh.z) ** 2 < sh.r * sh.r) v = sh.apply(x, z, v);
      if (Math.abs(v - y) > 0.35) return true;
    }
  }
  return false;
}

/** Sea caves: where a high island's cliff stands tall straight off its strip of shore, with high ground behind. */
function seaSites(isle, want) {
  const n = Math.round((TAU * isle.r) / 6);
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + r() * 0.5) / n) * TAU;
    const cliff = seaCliff(a, isle);
    if (cliff < 0.6) continue;
    const edge = coastline(a, isle), w = beachWidth(a, isle), ca = Math.cos(a), sa = Math.sin(a);
    const at = (k) => heightAt(isle.x + ca * (edge - w - k), isle.z + sa * (edge - w - k), isle);
    const h0 = at(0), face = at(9) - h0;
    if (face < 13) continue;
    const behind = Math.min(at(20), at(32), at(46));
    if (behind < h0 + 14) continue;
    list.push({ a, edge, w, h0, score: face * 0.4 + cliff * 8 + Math.min(behind - h0, 40) * 0.25 + r() * 8 });
  }
  list.sort((p, q) => q.score - p.score);
  const out = [];
  for (const p of list) {
    if (out.length >= want) break;
    if (out.some((o) => Math.abs(turn(o.a - p.a)) * isle.r < 120)) continue;
    const ca = Math.cos(p.a), sa = Math.sin(p.a), d = p.edge - p.w;
    if (claimed(isle, isle.x + ca * (d - 22), isle.z + sa * (d - 22), 26)) continue;
    if (streamNear(isle, isle.x + ca * d, isle.z + sa * d, -ca, -sa, 0, 40)) continue;
    out.push(p);
  }
  return out.map((p) => {
    const ca = Math.cos(p.a), sa = Math.sin(p.a), d = p.edge - p.w;
    const len = r.range(20, 34), hw0 = r.range(2.6, 3.4), ht0 = r.range(5, 7.5), R = r.range(5.5, 8), wob = r.range(0.6, 1.8), ph = r() * 6;
    const hw1 = r.range(2, 2.8), ht1 = r.range(3.6, 4.6);
    // the floor: down off the top of the shore to a run of pools, rising to a dry bank of shingle at the back
    const floor = (s) => (s < 5 ? p.h0 + (0.42 - p.h0) * smooth(0, 5, s) : 0.42 + 0.22 * Math.sin(s * 0.55 + ph) + 0.5 * smooth(len - 6, len + 2, s));
    const run = [];
    for (let s = 0; s < len; s += 6) {
      run.push({ s, lat: wob * Math.sin(s * 0.13 + ph) * smooth(0, 10, s), y: floor(s), hw: hw0 + (hw1 - hw0) * smooth(0, 10, s), ht: ht0 + (ht1 - ht0) * smooth(0, 12, s) + 0.4 * Math.sin(s * 0.3) });
    }
    run.push({ s: len + R * 0.55, lat: wob * Math.sin((len + R) * 0.13 + ph) + r.range(-2, 2), y: floor(len + R), hw: R, ht: r.range(6, 8.5) });
    return make(isle, 'sea', isle.x + ca * d, isle.z + sa * d, -ca, -sa, p.h0, run, { push: 2.1, pool: true, hole: r() < 0.6, reward: r() < 0.5 ? 'glow' : 'bones' });
  });
}

/**
 * Hill caves: a mouth at the foot of a steep rise inland, with level ground in front, the rise carrying on above
 * the passage, and a path in sight.
 */
function hillSites(isle, want, keepFrom) {
  const H = (x, z) => heightAt(x, z, isle);
  // the steepest ground, from a coarse look over the island (a high island's own chart of its mountain, isle-shape.js)
  const list = [];
  let top = 0;
  H(isle.x, isle.z);
  const g = isle.chart;
  if (g) {
    for (let j = 2; j < g.n - 2; j += 2) for (let i = 2; i < g.n - 2; i += 2) {
      const D = g.data, k = j * g.n + i, y = D[k];
      top = Math.max(top, y);
      if (y < 4) continue;
      const gx = D[k + 2] - D[k - 2], gz = D[k + 2 * g.n] - D[k - 2 * g.n], s = Math.hypot(gx, gz) / 14;
      if (s > 0.5) list.push({ x: g.x0 + i * 3.5, z: g.z0 + j * 3.5, g: s + r() * 0.2, hx: gx / (s * 14), hz: gz / (s * 14) });
    }
  } else {
    const step = 7, n = Math.ceil((isle.r * 2.3) / step), x0 = isle.x - isle.r * 1.15, z0 = isle.z - isle.r * 1.15, Y = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) Y[j * n + i] = H(x0 + i * step, z0 + j * step);
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i, y = Y[k];
      top = Math.max(top, y);
      if (y < 3) continue;
      const gx = Y[k + 1] - Y[k - 1], gz = Y[k + n] - Y[k - n], s = Math.hypot(gx, gz) / (2 * step);
      if (s > 0.16) list.push({ x: x0 + i * step, z: z0 + j * step, g: s + r() * 0.05, hx: gx / (s * 2 * step), hz: gz / (s * 2 * step) });
    }
  }
  list.sort((p, q) => q.g - p.g);
  const out = [];
  for (const p of list.slice(0, 220)) {
    if (out.length >= want) break;
    if ([...out, ...keepFrom].some((o) => Math.hypot(o.mx - p.x, o.mz - p.z) < 110)) continue;
    // the foot of the rise: down the slope until it levels off
    let mx = p.x, mz = p.z, y0 = H(mx, mz);
    for (let k = 0; k < 18; k++) {
      const ny = H(mx - p.hx, mz - p.hz);
      if (y0 - ny < 0.3) break;
      mx -= p.hx; mz -= p.hz; y0 = ny;
    }
    if (y0 < 3 || y0 > top * 0.6 || biomeAt(mx, mz, isle).inland < 30) continue;
    const at = (s, lat = 0) => H(mx + p.hx * s - p.hz * lat, mz + p.hz * s + p.hx * lat);
    // level ground to come at it from, and rising ground over the passage and to either side of it
    if (Math.abs(at(-4) - y0) > 1.2 || at(-9) > y0 + 1.2 || at(-9) < y0 - 3.5) continue;
    if (Math.min(at(8), at(14), at(22)) - y0 < (isle.high ? 4.5 : 1.5)) continue;
    if (Math.min(at(10, 7), at(10, -7), at(18, 9), at(18, -9)) < y0 - 0.3) continue;
    if (claimed(isle, mx + p.hx * 12, mz + p.hz * 12, 22) || claimed(isle, mx - p.hx * 6, mz - p.hz * 6, 6)) continue;
    if (streamNear(isle, mx, mz, p.hx, p.hz, -12, 28)) continue;
    // in sight of a path, mostly
    let path = 0;
    for (let s = 5; s <= 25; s += 5) for (const lat of [-10, 0, 10]) path = Math.max(path, trailAt(mx - p.hx * s - p.hz * lat, mz - p.hz * s + p.hx * lat, isle));
    if (path < 0.5 && r() < 0.6) continue;
    out.push({ mx, mz, y0, hx: p.hx, hz: p.hz });
  }
  return out.map((p) => {
    const len = r.range(12, 24), hw0 = r.range(1.8, 2.6), ht0 = r.range(2.9, 3.8), R = r.range(4.2, 6.4), wob = r.range(0.8, 2.4), ph = r() * 6, bend = r.range(-0.012, 0.012);
    const hw1 = r.range(1.4, 2.1), ht1 = r.range(2.5, 3.1);
    const run = [];
    const lat = (s) => wob * Math.sin(s * 0.17 + ph) * smooth(0, 8, s) + bend * s * s;
    for (let s = 0; s < len; s += 5) run.push({ s, lat: lat(s), y: p.y0 + 0.04 * s + 0.15 * Math.sin(s * 0.4 + ph) * smooth(0, 6, s), hw: hw0 + (hw1 - hw0) * smooth(0, 8, s), ht: ht0 + (ht1 - ht0) * smooth(0, 8, s) });
    const sEnd = len + R * 0.55;
    run.push({ s: sEnd, lat: lat(sEnd) + r.range(-1.5, 1.5), y: p.y0 + 0.04 * sEnd, hw: R, ht: r.range(4.4, 6.2) });
    const reward = r.pick(['glow', 'camp', 'bones']);
    return make(isle, 'hill', p.mx, p.mz, p.hx, p.hz, p.y0, run, { push: isle.high ? 1.0 : 0.6, pool: reward === 'glow' || r() < 0.35, hole: false, reward });
  });
}

natural(() => {
  for (const isle of ISLANDS) {
    if (isle.kind !== 'jungle') continue;
    const sea = isle.high ? seaSites(isle, r() < 0.5 ? 3 : 2) : [];
    const hill = hillSites(isle, isle.high ? 2 : r() < 0.5 ? 2 : 1, sea);
    for (const c of [...sea, ...hill]) { carveOf(c); PLANS.push(c); }
  }
});

const NAMES = { sea: { glow: 'a glow-worm sea cave', bones: 'a sea cave' }, hill: { glow: 'a glow-worm cave', camp: 'a cave with an old camp', bones: 'a cave of bones' } };
PLANS.forEach((c, i) => { c.id = i; c.name = NAMES[c.kind][c.reward]; });

/** For caves.js: every cave as planned, its passage, solid and all. */
export const CAVE_PLANS = PLANS;

/**
 * Every cave: { id, kind: 'sea' | 'hill', name, isle (id), x, y, z (the mouth, on its floor), r (how far it runs
 * in), end: { x, y, z } (a level bit of floor at the far end, for whatever is left there) }.
 */
export const CAVES = PLANS.map((c) => ({
  id: c.id, kind: c.kind, name: c.name, isle: c.isle.id, x: c.mx, y: heightAt(c.mx, c.mz, c.isle), z: c.mz, r: Math.round(c.end.s + c.chamber.r),
  end: { x: c.end.x, y: heightAt(c.end.x, c.end.z, c.isle), z: c.end.z },
}));

/** Whether (x, z) on `isle` is a cave's (its rock, its cut, the floor before its mouth): nothing grows or lies there. */
export function caveClear(isle, x, z, pad = 0) {
  for (const c of PLANS) {
    if (c.isle !== isle) continue;
    const dx = x - c.cx, dz = z - c.cz, sea = c.kind === 'sea';
    if (dx * dx + dz * dz > (c.radius + pad + (sea ? BANK : 6)) ** 2) continue;
    const [s] = frame(c, x, z);
    // (before a sea cave's mouth, the whole strip of shore in front of it and its bank of shingle)
    if (s < (sea ? -BANK : -6) - pad) continue;
    const q = project(c, x, z);
    if (q.lat < q.hw + SKIN * 0.8 + pad || (s < 2 && q.lat < q.hw + (sea ? 5 + 0.3 * Math.max(0, -s) : 3) + pad)) return true;
  }
  return false;
}

/**
 * Whether the sea cliff's own rock (cliff-face.js) should stand back along the spoke at angle a of a high
 * island: across a sea cave, whose rock stands in front of the cliff there instead.
 */
export function caveSpoke(isle, a) {
  for (const c of PLANS) {
    if (c.isle !== isle || c.kind !== 'sea') continue;
    const edge = coastline(a, isle) - beachWidth(a, isle);
    for (const k of [0, 6, 12]) {
      const x = isle.x + Math.cos(a) * (edge - k), z = isle.z + Math.sin(a) * (edge - k);
      const [s] = frame(c, x, z);
      if (s > -4 && s < c.reach && project(c, x, z).lat < Q.hw + BAND - 0.5) return true;
    }
  }
  return false;
}

/**
 * What of a cave you could be standing on at (x, z) that the ground does not have: the rock over it, the bank of
 * shingle before a sea cave's mouth; or -Infinity (main.js hands it to the swimmer). Where one lies over the other
 * (the bank runs in under the rock round the mouth), the highest you could step onto from `feet`.
 */
export function roofAt(x, z, feet = Infinity) {
  let y = -Infinity;
  for (const c of PLANS) {
    const dx = x - c.cx, dz = z - c.cz, r = c.radius + (c.kind === 'sea' ? BANK : 0);
    if (dx * dx + dz * dz > r * r) continue;
    const top = topFloor(c, x, z), bank = bankAt(c, x, z);
    if (top > y && top <= feet + 0.6) y = top;
    if (bank > y && bank <= feet + 0.6) y = bank;
  }
  return y;
}
