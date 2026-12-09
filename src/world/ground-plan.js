// Where everything on the island floor goes. The world is cut into square cells; each cell, once the eye
// comes near it, samples the island's ground (isle-shape.js) on a one-metre grid and plants each species
// by its own rules: up the beach from the wrack line to the berm, along the forest edge, under the canopy,
// in glades and along footpaths, on hillsides. Every choice is a pure function of the cell's position and
// the island's own seed, so a seed always grows the same island and every island grows differently.
import { fbm2, smooth, clamp } from '../core/noise.js';
import { biomeAt, heightAt } from './isle-shape.js';
import { rand } from './ground-kit.js';
import { STRIDE, accentOf } from './ground-material.js';

export const CELL = 8;
const G = CELL + 1;

/**
 * The species. lods: distances (from the eye to a cell's centre) at which the next coarser shape takes over.
 * range: how far the furthest instances reach before they have shrunk away. tier 0 is planted out to the
 * far range; tier 1 (small, dense things) only once the eye is within NEAR.
 */
export const SPECIES = [
  { name: 'turf', mat: 'plant', lods: [9, 26], range: 42, tier: 1 },
  { name: 'tallGrass', mat: 'plant', lods: [18], range: 55, tier: 0 },
  { name: 'beachGrass', mat: 'plant', lods: [14], range: 42, tier: 1 },
  { name: 'sedge', mat: 'plant', lods: [], range: 34, tier: 1 },
  { name: 'swordFern', mat: 'plant', lods: [16], range: 46, tier: 1 },
  { name: 'nestFern', mat: 'plant', lods: [], range: 42, tier: 1 },
  { name: 'taro', mat: 'plant', lods: [], range: 52, tier: 0 },
  { name: 'heliconia', mat: 'plant', lods: [], range: 58, tier: 0 },
  { name: 'ginger', mat: 'plant', lods: [], range: 52, tier: 0 },
  { name: 'shrub', mat: 'plant', lods: [18, 40], range: 72, tier: 0 },
  { name: 'shrubBeach', mat: 'plant', lods: [18, 40], range: 72, tier: 0 },
  { name: 'sapling', mat: 'plant', lods: [], range: 54, tier: 0 },
  { name: 'seedlings', mat: 'plant', lods: [], range: 24, tier: 1 },
  { name: 'palmling', mat: 'plant', lods: [], range: 46, tier: 1 },
  { name: 'creeper', mat: 'plant', lods: [16], range: 44, tier: 1 },
  { name: 'flowers', mat: 'plant', lods: [], range: 32, tier: 1 },
  { name: 'herbs', mat: 'plant', lods: [], range: 24, tier: 1 },
  { name: 'litter', mat: 'plant', lods: [], range: 21, tier: 1 },
  { name: 'frond', mat: 'plant', lods: [], range: 42, tier: 1 },
  { name: 'coconuts', mat: 'solid', lods: [], range: 30, tier: 1 },
  { name: 'log', mat: 'solid', lods: [], range: 72, tier: 0 },
  { name: 'branch', mat: 'solid', lods: [], range: 28, tier: 1 },
  { name: 'driftwood', mat: 'solid', lods: [], range: 52, tier: 0 },
  { name: 'rock', mat: 'solid', lods: [22], range: 80, tier: 0 },
  { name: 'outcrop', mat: 'solid', lods: [26], range: 86, tier: 0 },
  { name: 'wrack', mat: 'solid', lods: [], range: 24, tier: 1 },
];
export const SPECIES_INDEX = Object.fromEntries(SPECIES.map((s, i) => [s.name, i]));
/** Small, dense layers are only planted inside this distance (plus a cell). */
export const NEAR = 58;
/** Nothing is planted beyond this. */
export const FAR = 90;

// ---------------------------------------------------------------- the island's own flora

const KIND = {
  // a low palm island: grass, beach shrubs, creepers and coconuts; few ferns, no rock to speak of
  cay: { turf: 1, tallGrass: 0.7, beachGrass: 1, sedge: 0.7, swordFern: 0.45, nestFern: 0.25, taro: 0.35, heliconia: 0.25, ginger: 0.2, shrubForest: 0.7, shrubBright: 1.2, shrubBeach: 1, sapling: 0.8, seedlings: 1, palmling: 1.4, creeper: 1, flowers: 0.9, herbs: 0.8, litter: 1, frond: 1.6, coconuts: 1.6, log: 0.5, branch: 0.8, driftwood: 1, rockGrey: 0, rockCoral: 1, outcrop: 0, wrack: 1 },
  // a big wooded island with hills: ferns, aroids, gingers and heliconias, rock and fallen timber
  jungle: { turf: 0.9, tallGrass: 1, beachGrass: 0.8, sedge: 1, swordFern: 1.2, nestFern: 1, taro: 1, heliconia: 1, ginger: 1, shrubForest: 1, shrubBright: 0.6, shrubBeach: 0.7, sapling: 1.1, seedlings: 1, palmling: 0.7, creeper: 1, flowers: 1, herbs: 1, litter: 1.1, frond: 0.8, coconuts: 0.8, log: 1.2, branch: 1.1, driftwood: 1, rockGrey: 1, rockCoral: 0.3, outcrop: 1, wrack: 1 },
  // a bar of sand: the wrack line, a little beach grass and creeper, the odd stranded nut
  sandbank: { turf: 0.2, tallGrass: 0.1, beachGrass: 1, sedge: 0.4, swordFern: 0, nestFern: 0, taro: 0, heliconia: 0, ginger: 0, shrubForest: 0, shrubBright: 0.3, shrubBeach: 1, sapling: 0, seedlings: 0.3, palmling: 1, creeper: 1.2, flowers: 0.3, herbs: 0.2, litter: 0.4, frond: 1, coconuts: 1, log: 0, branch: 0.3, driftwood: 1.4, rockGrey: 0, rockCoral: 0.6, outcrop: 0, wrack: 1.3 },
};
KIND.home = { ...KIND.cay, turf: 1.2, flowers: 1.1, swordFern: 0.6, heliconia: 0.5 };

const floras = new Map();
/** Per island: how much of each species, the grass's colour, which flowers. Drawn from the island's seed. */
export function flora(isle) {
  if (floras.has(isle)) return floras.get(isle);
  const r = rand((isle.seed ?? 1) * 7919 + 17);
  const k = KIND[isle.kind] ?? KIND.cay;
  const w = {};
  for (const [name, v] of Object.entries(k)) w[name] = v * (v > 0 ? r.range(0.65, 1.4) : 0);
  const pick = (list, n) => {
    const out = [];
    while (out.length < n) { const c = r.pick(list); if (!out.includes(c)) out.push(c); }
    return out.map(accentOf);
  };
  const f = {
    w,
    seed: isle.seed ?? 1,
    // -1 lush .. 1 parched: some islands are greener than others
    dryness: r.range(-0.35, 0.35) + (isle.kind === 'sandbank' ? 0.3 : isle.kind === 'jungle' ? -0.15 : 0.1),
    heliconia: pick(['red', 'scarlet', 'orange', 'gold', 'crimson'], 2),
    ginger: pick(['red', 'crimson', 'blush', 'pink'], 2),
    shrub: pick(['red', 'white', 'yellow', 'orange', 'pink', 'cream'], 2),
    wild: pick(['yellow', 'white', 'purple', 'gold', 'lilac', 'blush', 'orange'], 3),
    glory: pick(['pink', 'purple', 'lilac', 'pink'], 2),
    shrubFlowering: r.range(0.1, 0.45),
  };
  floras.set(isle, f);
  return f;
}

// ---------------------------------------------------------------- noise helpers

/** Patchiness in 0..1 at a frequency, offset per species and island. */
const patch = (x, z, f, o) => clamp(0.5 + 1.1 * fbm2(x * f + o * 17.3, z * f - o * 9.1, 2));

/** Mix of 32-bit integers into a seed. */
const hash = (a, b, c, d) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
};

// ---------------------------------------------------------------- the cell

/**
 * A cell's ground: the biome sampled every metre. Returns false if the cell is all sea.
 */
function sampleGround(cell) {
  const { x0, z0, isle } = cell;
  // all sea? check the corners and the middle first
  let dry = false;
  for (const [u, v] of [[0, 0], [CELL, 0], [0, CELL], [CELL, CELL], [CELL / 2, CELL / 2]]) {
    if (biomeAt(x0 + u, z0 + v, isle).s > -3) { dry = true; break; }
  }
  if (!dry) return false;
  const n = G * G;
  const F = { y: new Float32Array(n), s: new Float32Array(n), inland: new Float32Array(n), open: new Float32Array(n), trail: new Float32Array(n), a: new Float32Array(n) };
  let any = false, ymin = 1e9, ymax = -1e9;
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const b = biomeAt(x0 + i, z0 + j, isle);
      const k = j * G + i;
      F.y[k] = b.y; F.s[k] = b.s; F.inland[k] = b.inland; F.open[k] = b.open; F.trail[k] = b.trail; F.a[k] = b.a;
      if (b.s > -0.5) any = true;
      if (b.y < ymin) ymin = b.y;
      if (b.y > ymax) ymax = b.y;
    }
  }
  if (!any) return false;
  cell.F = F;
  cell.ymin = ymin;
  cell.ymax = ymax;
  return true;
}

/** Everything a planting rule wants to know about a point, bilinear from the cell's grid. */
const E = { y: 0, s: 0, inland: 0, open: 0, trail: 0, a: 0, gx: 0, gz: 0, slope: 0, forest: 0, light: 1, glade: 0, path: 0, edge: 0, berm: 0, hill: 0 };
function env(cell, x, z) {
  const F = cell.F;
  const fx = Math.min(CELL - 1e-4, Math.max(0, x - cell.x0)), fz = Math.min(CELL - 1e-4, Math.max(0, z - cell.z0));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const k = j * G + i;
  const lerp = (A) => (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + G] * (1 - u) + A[k + G + 1] * u) * v;
  E.s = lerp(F.s); E.inland = lerp(F.inland); E.open = lerp(F.open); E.trail = lerp(F.trail);
  E.a = F.a[k];
  const Y = F.y;
  E.gx = (Y[k + 1] - Y[k]) * (1 - v) + (Y[k + G + 1] - Y[k + G]) * v;
  E.gz = (Y[k + G] - Y[k]) * (1 - u) + (Y[k + G + 1] - Y[k + 1]) * u;
  E.slope = Math.hypot(E.gx, E.gz);
  E.y = lerp(Y);
  const inl = E.inland;
  // how closed the canopy is overhead, and the flecks of sun that come through it
  E.forest = inl > 0 ? clamp(1 - E.open) * smooth(0, 7, inl) : 0;
  const fleck = patch(x, z, 0.21, 3.7);
  E.light = clamp(1 - 0.86 * E.forest + E.forest * 0.42 * smooth(0.55, 0.85, fleck), 0.1, 1);
  E.glade = inl > 0 ? smooth(0.45, 0.85, E.open) * (1 - E.trail) * smooth(1, 6, inl) : 0;
  E.path = inl > 0 ? E.trail * smooth(0, 3, inl) : 0;
  E.edge = smooth(-2.5, 0.5, inl) * (1 - smooth(4, 10, inl));
  E.berm = smooth(-5.5, -1.5, inl) * (1 - smooth(0.5, 3, inl));
  E.hill = smooth(5, 16, E.y);
  return E;
}

// ---------------------------------------------------------------- planting

/**
 * Plants a cell's tier (0: big and far-seen things, 1: small and dense) into cell.data[species] =
 * { arr: Float32Array (STRIDE floats each, sorted by fade distance, furthest first), n }.
 */
export function plantCell(cell, tier) {
  if (cell.F === undefined) {
    if (!sampleGround(cell)) { cell.F = null; return; }
  }
  if (cell.F === null) return;
  const isle = cell.isle;
  const fl = flora(isle);
  const W = fl.w;
  const { x0, z0, ci, cj } = cell;
  const out = cell.data;
  const tmp = [];

  const emit = (name, x, z, { yaw, scale = 1, yScale = 1, hue = 0, accent = -1, light = 1, fade = 1, sink = 0, y = null, follow = 1 }) => {
    const sp = SPECIES_INDEX[name];
    const e = E;
    const gy = y ?? heightAt(x, z, isle);
    tmp.push({ sp, v: [x, gy - sink, z, yaw, scale, yScale, e.gx * follow, e.gz * follow, hue, accent, light, SPECIES[sp].range * fade] });
  };
  const rng = (id) => rand(hash(ci, cj, id, fl.seed));
  const occ = cell.occ;
  const occAt = (x, z) => {
    const i = Math.floor((x - x0) * 2), j = Math.floor((z - z0) * 2);
    return i >= 0 && j >= 0 && i < 16 && j < 16 ? occ[j * 16 + i] : 0;
  };
  const claim = (x, z, r) => {
    const i0 = Math.max(0, Math.floor((x - r - x0) * 2)), i1 = Math.min(15, Math.floor((x + r - x0) * 2));
    const j0 = Math.max(0, Math.floor((z - r - z0) * 2)), j1 = Math.min(15, Math.floor((z + r - z0) * 2));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) occ[j * 16 + i] = 1;
  };
  /**
   * Candidates for one planting rule: perM2 points per square metre (times the island's liking for it)
   * scattered over the cell, jittered on a grid when `grid`. Each rule has its own random stream.
   */
  const scatter = (rule, perM2, fn, grid = false) => {
    const want = perM2 * (W[rule] ?? 1) * CELL * CELL;
    if (want <= 0) return;
    let id = 0;
    for (let i = 0; i < rule.length; i++) id = (id * 31 + rule.charCodeAt(i)) | 0;
    const r = rng(id);
    // fractional counts: the remainder is a coin toss, so thin species still appear somewhere
    let n = Math.floor(want);
    if (r() < want - n) n++;
    if (grid && n > 4) {
      const side = Math.max(1, Math.round(Math.sqrt(n)));
      const step = CELL / side;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) fn(x0 + (i + r()) * step, z0 + (j + r()) * step, r);
    } else {
      for (let k = 0; k < n; k++) fn(x0 + r() * CELL, z0 + r() * CELL, r);
    }
  };
  const fadeFar = (r) => 0.88 + 0.12 * r();
  const fadeThin = (r) => 0.3 + 0.7 * Math.sqrt(r());
  const blockers = cell.blockers;

  if (tier === 0) {
    // ---- rock: hills and steep ground on the big islands; beachrock and coral boulders on the cays
    scatter('outcrop', 0.004, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 4) return;
      const p = smooth(0.3, 0.9, e.hill + e.slope * 0.8) * smooth(0.45, 0.7, patch(x, z, 0.03, 11));
      if (r() > p) return;
      const s = r.range(0.9, 1.8);
      const yaw = r() * Math.PI * 2;
      emit('outcrop', x, z, { yaw, scale: s, yScale: r.range(0.7, 1.1), sink: 0.15 * s, light: e.light, accent: 0.3 + 0.6 * e.forest + 0.3 * e.hill, fade: fadeFar(r), hue: r.range(-1, 1) });
      claim(x, z, 1.6 * s);
      blockers.push({ x, z, r: 1.15 * s, outcrop: true, yaw, s });
    });
    scatter('rockGrey', 0.035, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 1) return;
      const p = (0.05 + smooth(0.2, 1, e.hill + e.slope * 0.7)) * smooth(0.35, 0.65, patch(x, z, 0.05, 12)) * (1 - e.path * 0.9);
      if (r() > p) return;
      const s = r.range(0.25, 1.1) * (r() < 0.12 ? 1.8 : 1) * (0.7 + 0.5 * e.hill);
      emit('rock', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.55, 1.05), sink: 0.06 * s, light: e.light, accent: 0.2 + 0.7 * e.forest, fade: fadeFar(r), hue: r.range(-0.55, 0.15) });
      if (s > 0.75) blockers.push({ x, z, r: 0.5 * s });
      claim(x, z, 0.45 * s);
    });
    scatter('rockCoral', 0.02, (x, z, r) => {
      const e = env(cell, x, z);
      // beachrock in the swash and coral boulders thrown up on the berm and in the woods
      const p = (e.y > 0.05 && e.y < 0.6 ? 0.25 : 0) + e.berm * 0.4 + e.forest * 0.18;
      if (e.s < 0.3 || r() > p * smooth(0.5, 0.75, patch(x, z, 0.04, 13))) return;
      const s = r.range(0.2, 0.75);
      emit('rock', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.45, 0.85), sink: 0.08 * s, light: e.light, accent: 0.6 * e.forest, fade: fadeFar(r), hue: r.range(0.65, 1) });
      if (s > 0.6) blockers.push({ x, z, r: 0.45 * s });
      claim(x, z, 0.4 * s);
    });
    // ---- fallen timber
    scatter('log', 0.012, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 3) return;
      const p = e.forest * (1 - e.path) * (0.6 + 0.6 * e.hill);
      if (r() > p) return;
      const length = r.range(2.5, 7.5), girth = r.range(0.45, 1.0) * (0.6 + length / 12);
      const yaw = r() * Math.PI * 2;
      const radius = 0.07 * length * girth;
      emit('log', x, z, { yaw, scale: length, yScale: girth, sink: radius * 0.12, light: e.light, accent: 0.4 + 0.6 * e.forest, fade: fadeFar(r), hue: r.range(-1, 0.6) });
      if (radius > 0.16) {
        const steps = Math.max(2, Math.round(length / (radius * 2.2)));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps - 0.5;
          blockers.push({ x: x + Math.cos(yaw) * t * length * 0.92, z: z + Math.sin(yaw) * t * length * 0.92, r: radius * 1.1 });
        }
      }
      claim(x, z, 1);
    });
    scatter('driftwood', 0.02, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 0 || e.inland > -1) return;
      // thrown up along the high-tide line and against the foot of the berm
      const p = Math.exp(-(((e.y - 0.75) / 0.3) ** 2)) * 0.8 + e.berm * 0.25;
      if (r() > p * smooth(0.45, 0.7, patch(x, z, 0.05, 14))) return;
      const length = r.range(1.0, 3.6);
      const yaw = e.a + Math.PI / 2 + r.range(-0.7, 0.7);
      emit('driftwood', x, z, { yaw, scale: length, yScale: r.range(0.6, 1.2), sink: 0.01, fade: fadeFar(r) });
      if (length > 2.8) blockers.push({ x, z, r: 0.25 });
    });
    // ---- the big plants
    scatter('shrubForest', 0.16, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < -0.5) return;
      const p = (e.forest * 0.35 + e.edge * 0.6 + e.glade * 0.12 * (1 - smooth(0.7, 1, e.open))) * (1 - e.path) * smooth(0.35, 0.65, patch(x, z, 0.06, 21));
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.6, 1.5) * (0.75 + 0.35 * e.light);
      emit('shrub', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.8, 1.25), sink: 0.05, light: e.light, hue: -0.45 + fl.dryness * 0.3 + r.range(-0.2, 0.2), accent: r() < fl.shrubFlowering * e.light ? r.pick(fl.shrub) : -1, fade: fadeFar(r) });
      claim(x, z, 0.5 * s);
    });
    scatter('shrubBright', 0.1, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < -2) return;
      const p = (e.edge * 0.8 + e.glade * 0.2 + e.forest * 0.05) * (1 - e.path) * smooth(0.4, 0.65, patch(x, z, 0.05, 22));
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.6, 1.4);
      emit('shrub', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.7, 1.2), sink: 0.05, light: e.light, hue: 0.3 + fl.dryness * 0.3 + r.range(-0.2, 0.2), accent: r() < 0.5 ? r.pick([accentOf('white'), accentOf('cream')]) : -1, fade: fadeFar(r) });
      claim(x, z, 0.5 * s);
    });
    scatter('shrubBeach', 0.08, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2 || e.inland > 3) return;
      const p = (e.berm * 0.9 + smooth(-7, -3, e.inland) * 0.15) * smooth(0.45, 0.7, patch(x, z, 0.05, 23));
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.5, 1.2);
      emit('shrubBeach', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.6, 1.0), sink: 0.06, hue: fl.dryness * 0.5 + r.range(-0.1, 0.3), accent: r() < 0.35 ? accentOf('white') : -1, fade: fadeFar(r) });
      claim(x, z, 0.5 * s);
    });
    scatter('heliconia', 0.06, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 1) return;
      const p = (e.edge * 0.5 + e.glade * 0.35 + e.path * 0.25 + e.forest * 0.25 * e.light) * smooth(0.55, 0.72, patch(x, z, 0.045, 24));
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.75, 1.3);
      emit('heliconia', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.85, 1.2), sink: 0.04, light: e.light, hue: r.range(-0.2, 0.2), accent: r() < 0.75 ? r.pick(fl.heliconia) : -1, fade: fadeFar(r) });
      claim(x, z, 0.5);
    });
    scatter('taro', 0.07, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 2) return;
      // damp hollows and low ground under the trees
      const low = 1 - smooth(1.5, 7, e.y - 1.3);
      const p = e.forest * (0.25 + 0.75 * low) * smooth(0.55, 0.72, patch(x, z, 0.05, 25)) * (1 - e.path * 0.8);
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.65, 1.35);
      emit('taro', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.85, 1.15), sink: 0.03, light: e.light, hue: -0.2 + r.range(-0.15, 0.15), fade: fadeFar(r) });
      claim(x, z, 0.45 * s);
    });
    scatter('ginger', 0.05, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 2) return;
      const p = (e.forest * 0.6 + e.edge * 0.3 + e.path * 0.25) * smooth(0.55, 0.72, patch(x, z, 0.05, 26));
      if (r() > p || occAt(x, z)) return;
      const s = r.range(0.75, 1.25);
      emit('ginger', x, z, { yaw: r() * Math.PI * 2, scale: s, yScale: r.range(0.8, 1.2), sink: 0.03, light: e.light, hue: r.range(-0.2, 0.15), accent: r() < 0.6 ? r.pick(fl.ginger) : -1, fade: fadeFar(r) });
      claim(x, z, 0.4);
    });
    scatter('sapling', 0.05, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 3) return;
      const p = (e.forest * (0.3 + 0.7 * e.light) + e.glade * 0.08) * (1 - e.path) * smooth(0.4, 0.6, patch(x, z, 0.08, 27));
      if (r() > p) return;
      emit('sapling', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.7, 1.3), yScale: r.range(0.8, 1.3), sink: 0.02, light: e.light, hue: r.range(-0.25, 0.2), fade: fadeFar(r) });
    });
    scatter('tallGrass', 0.9, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2) return;
      const p = (e.glade * 0.85 * (1 - e.forest) + e.path * 0.12 * (1 - smooth(0.85, 1, e.trail)) + e.berm * 0.12 + e.edge * 0.1) * smooth(0.42, 0.62, patch(x, z, 0.07, 28));
      if (r() > p || occAt(x, z)) return;
      emit('tallGrass', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.7, 1.2), yScale: r.range(0.75, 1.3), sink: 0.03, light: e.light, hue: fl.dryness + r.range(-0.25, 0.35) + e.berm * 0.3, fade: fadeThin(r) * 0.4 + 0.6 });
    });
  } else {
    // ---- the beach
    scatter('wrack', 0.6, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 0 || e.inland > -1) return;
      const p = Math.exp(-(((e.y - 0.7) / 0.16) ** 2)) * smooth(0.35, 0.6, patch(x, z, 0.09, 31));
      if (r() > p) return;
      emit('wrack', x, z, { yaw: e.a + Math.PI / 2 + r.range(-0.35, 0.35), scale: r.range(0.8, 1.4), yScale: 1, sink: 0.005, fade: fadeThin(r) });
    });
    scatter('creeper', 0.16, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2.5 || e.inland > 2.5) return;
      const p = smooth(-9, -3, e.inland) * (1 - smooth(0.5, 2.5, e.inland)) * smooth(0.5, 0.72, patch(x, z, 0.035, 32));
      if (r() > p) return;
      // the runners reach down the beach toward the sea
      emit('creeper', x, z, { yaw: e.a + r.range(-0.6, 0.6), scale: r.range(0.75, 1.25), sink: 0.0, hue: fl.dryness * 0.3 + r.range(-0.15, 0.15), accent: r() < 0.85 ? r.pick(fl.glory) : -1, fade: fadeFar(r) });
    });
    scatter('beachGrass', 1.1, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2) return;
      const p = (e.berm * 0.9 + smooth(-8, -3, e.inland) * (1 - smooth(-2, 1, e.inland)) * 0.25 + e.edge * 0.15 * (1 - e.forest)) * smooth(0.35, 0.6, patch(x, z, 0.08, 33));
      if (r() > p) return;
      emit('beachGrass', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.7, 1.3), yScale: r.range(0.7, 1.3), sink: 0.02, hue: fl.dryness * 0.6 + r.range(-0.2, 0.3), fade: fadeThin(r) });
    });
    // ---- grass and sedge in the open
    scatter('turf', 4.2, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 1) return;
      const core = smooth(0.85, 0.98, e.trail);
      // on the bare sand of the back beach grass only comes in clumped patches, never as lone tufts
      const sandy = e.berm * 0.4 * smooth(0.58, 0.74, patch(x, z, 0.06, 52));
      const open = e.glade * (0.75 + 0.25 * smooth(0.3, 0.6, patch(x, z, 0.12, 34))) + e.path * (1 - core * 0.7) + sandy + e.edge * 0.35 * (1 - e.forest) * smooth(0, 3, e.inland);
      const p = Math.max(open, e.forest * 0.12 * smooth(0.6, 0.85, patch(x, z, 0.21, 3.7)) + (1 - e.forest) * 0.15 * smooth(0, 5, e.inland));
      if (r() > p) return;
      const short = core * 0.45 + e.forest * 0.3;
      emit('turf', x, z, {
        yaw: r() * Math.PI * 2, scale: r.range(0.85, 1.2), yScale: r.range(0.75, 1.35) * (1 - short) * (0.85 + 0.75 * e.glade * patch(x, z, 0.09, 51)), sink: 0.015, light: e.light,
        hue: clamp(fl.dryness + e.berm * 0.5 + core * 0.25 - e.forest * 0.45 + (patch(x, z, 0.05, 50) - 0.5) * 0.8 + r.range(-0.15, 0.15), -1, 1), fade: fadeThin(r),
      });
    }, true);
    scatter('sedge', 0.3, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2) return;
      const low = 1 - smooth(1, 5, e.y - 1.3);
      const p = (e.path * 0.5 * (1 - smooth(0.9, 1, e.trail)) + e.glade * 0.25 + e.berm * 0.2 + e.forest * 0.1 * low) * smooth(0.45, 0.68, patch(x, z, 0.09, 35));
      if (r() > p || occAt(x, z)) return;
      emit('sedge', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.8, 1.3), yScale: r.range(0.8, 1.2), sink: 0.02, light: e.light, hue: fl.dryness * 0.5 + r.range(-0.2, 0.2), fade: fadeThin(r) });
    });
    scatter('flowers', 0.35, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2) return;
      const p = (e.glade * 0.8 + e.path * 0.25 * (1 - smooth(0.9, 1, e.trail)) + e.berm * 0.12) * (1 - e.forest) * smooth(0.5, 0.7, patch(x, z, 0.1, 36));
      if (r() > p) return;
      emit('flowers', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.8, 1.3), yScale: r.range(0.8, 1.25), sink: 0.01, light: e.light, hue: fl.dryness * 0.3, accent: r.pick(fl.wild), fade: fadeThin(r) });
    });
    // ---- the forest floor
    scatter('litter', 1.6, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < -2.5) return;
      const p = (e.forest * 0.95 + smooth(-2.5, 1, e.inland) * 0.3) * (1 - smooth(0.9, 1, e.trail) * 0.6);
      if (r() > p) return;
      emit('litter', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.8, 1.3), sink: -0.004, light: e.light, hue: r.range(-0.3, 0.3), fade: fadeThin(r) });
    }, true);
    scatter('herbs', 0.9, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 1) return;
      const p = (e.forest * 0.7 + e.glade * 0.15) * (1 - e.path) * smooth(0.45, 0.68, patch(x, z, 0.11, 37));
      if (r() > p) return;
      emit('herbs', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.8, 1.4), yScale: r.range(0.7, 1.3), sink: 0.005, light: e.light, hue: r.range(-0.4, 0.2), fade: fadeThin(r) });
    });
    scatter('seedlings', 0.5, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 2) return;
      const p = e.forest * (0.3 + 0.7 * e.light) * (1 - e.path) * smooth(0.4, 0.65, patch(x, z, 0.13, 38));
      if (r() > p) return;
      emit('seedlings', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.8, 1.3), yScale: r.range(0.7, 1.4), sink: 0.005, light: e.light, hue: r.range(-0.3, 0.2), fade: fadeThin(r) });
    });
    scatter('swordFern', 0.45, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 1) return;
      const p = (e.forest * (0.4 + 0.5 * e.hill) + e.path * 0.3 * (1 - smooth(0.85, 1, e.trail)) + e.edge * 0.15 + e.glade * 0.1 * (1 - smooth(0.6, 0.9, e.open))) * smooth(0.4, 0.65, patch(x, z, 0.07, 39));
      if (r() > p || occAt(x, z)) return;
      emit('swordFern', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.65, 1.35), yScale: r.range(0.8, 1.2), sink: 0.03, light: e.light, hue: r.range(-0.3, 0.25) + fl.dryness * 0.3, fade: fadeThin(r) * 0.3 + 0.7 });
    });
    scatter('nestFern', 0.05, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 3) return;
      const p = e.forest * (0.3 + 0.7 * smooth(0.2, 0.8, e.hill + e.slope)) * smooth(0.45, 0.65, patch(x, z, 0.06, 40));
      if (r() > p || occAt(x, z)) return;
      emit('nestFern', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.7, 1.4), yScale: r.range(0.8, 1.1), sink: 0.03, light: e.light, hue: r.range(-0.2, 0.2), fade: fadeFar(r) });
    });
    scatter('palmling', 0.05, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 3) return;
      const p = (e.berm * 0.6 + e.edge * 0.4 + e.forest * 0.2) * smooth(0.45, 0.68, patch(x, z, 0.08, 41));
      if (r() > p || occAt(x, z)) return;
      emit('palmling', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.6, 1.5), yScale: r.range(0.8, 1.2), sink: 0.04, light: e.light, hue: fl.dryness * 0.3 + r.range(-0.2, 0.2), fade: fadeFar(r) });
    });
    scatter('frond', 0.05, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 4) return;
      const p = (e.berm * 0.5 + e.edge * 0.6 + e.forest * 0.35) * (1 - e.path * 0.7);
      if (r() > p) return;
      emit('frond', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.75, 1.15), sink: 0.0, light: e.light, hue: r.range(-0.3, 0.4), fade: fadeFar(r) });
    });
    scatter('coconuts', 0.06, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.s < 2.5) return;
      const p = e.berm * 0.6 + e.edge * 0.5 + e.forest * 0.25 + smooth(-8, -3, e.inland) * 0.12;
      if (r() > p) return;
      emit('coconuts', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.85, 1.15), sink: 0.0, light: e.light, fade: fadeFar(r) });
    });
    scatter('branch', 0.14, (x, z, r) => {
      const e = env(cell, x, z);
      if (e.inland < 1) return;
      const p = e.forest * (1 - e.path * 0.8);
      if (r() > p) return;
      emit('branch', x, z, { yaw: r() * Math.PI * 2, scale: r.range(0.6, 1.8), yScale: r.range(0.7, 1.3), sink: 0.0, light: e.light, hue: r.range(-0.6, 0.6), accent: 0.5 * e.forest, fade: fadeThin(r) });
    });
  }

  // sort each species' new instances furthest-fading first, so a far cell can take just a prefix
  const bySp = new Map();
  for (const t of tmp) {
    if (!bySp.has(t.sp)) bySp.set(t.sp, []);
    bySp.get(t.sp).push(t.v);
  }
  for (const [sp, list] of bySp) {
    list.sort((a, b) => b[11] - a[11]);
    const arr = new Float32Array(list.length * STRIDE);
    list.forEach((v, i) => arr.set(v, i * STRIDE));
    out[sp] = { arr, n: list.length };
  }
}

/** A new, unplanted cell. */
export function makeCell(ci, cj, isle) {
  return {
    ci, cj, isle, x0: ci * CELL, z0: cj * CELL, cx: (ci + 0.5) * CELL, cz: (cj + 0.5) * CELL,
    F: undefined, tier: -1, data: new Array(SPECIES.length).fill(null), blockers: [], occ: new Uint8Array(256), ymin: 0, ymax: 0, used: 0,
  };
}
