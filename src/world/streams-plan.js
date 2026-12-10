// Fresh water on the islands: where each stream runs, falls and pools. (Planned here; drawn by streams.js.)
//
// An island is drained the way rain would drain it. Its natural ground (carve.js `natural`) is read on a coarse
// grid, every hollow is filled to the level it would spill at and each cell sent on to the neighbour it spills
// into (a priority flood from the shore inward), and the water each cell gathers marks the valleys. A stream is
// the main stem of one of the biggest catchments that reaches the sea over a beach (never under a sea cliff):
// traced up from its mouth along the largest flow until there is little left to gather, its source high in a
// valley head. Its path is smoothed and given a water surface that only ever falls: a shallow hollow on the way
// fills into a pool, anything deeper is cut through. Where the surface drops steeply (the benches and crags of a
// high island, isle-shape.js highland) it falls over a lip into a plunge pool; where it drops a little it runs
// as rapids. Low wooded islands get a short stream or two, and a still pool or two in a hollow.
//
// Then the ground is cut to fit (carve.js): a bed a little below the banks, widening downstream; a bowl under
// each fall, with the slope behind the fall let down out of the way of the rock face streams.js stands there;
// and the corridor claimed, so nothing else is put on it. The sand is never cut (isle-shape.js carves only
// inland of the beach): there a stream spreads into a thin sheet over the beach to the sea.
//
//   STREAMS   [{ id, isle (the island's id), name, points: [{ x, y, z, w }], falls: [{ x, y, z, h, name, ... }],
//              pools: [{ x, y, z, r, depth, name }] }]   y: the water's surface; w: its width. Points run from
//              the source to the sea; a fall's lip and its pool's surface are consecutive points.
//   POOLS     the still pools no stream runs through: [{ id, isle, x, y, z, r, depth }]
//   wetAt(x, z)      0..1: 1 in the water, falling off over the wet banks (planting, the colour of the ground)
//   waterAt(x, z)    the height of the fresh water's surface here, or null (wading, swimming, sound)
//   planOf(isle)     everything worked out for one island (streams.js draws from it), or null
import { SEED } from '../core/config.js';
import { rng, fbm2, smooth } from '../core/noise.js';
import { ISLANDS } from './archipelago.js';
import { groundAt, heightAt, seaCliff, coastline, beachWidth } from './isle-shape.js';
import { registerCarve, natural, claim } from './carve.js';

const DS = 2; // metres between the points of a stream's path
const GRAV = 9.81;
const BUCKET = 8; // metres a side of the cells the carve and the lookups file their pieces in

const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------- draining

/** A binary heap of (key, cell), lowest key first. */
class Heap {
  constructor(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; this.top = 0; }
  push(key, val) {
    const K = this.k, V = this.v;
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v, out = V[0];
    this.top = K[0];
    const key = K[--this.n], val = V[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && K[c + 1] < K[c]) c++;
      if (K[c] >= key) break;
      K[i] = K[c]; V[i] = V[c]; i = c;
    }
    K[i] = key; V[i] = val;
    return out;
  }
}

/**
 * How rain drains off an island, on a grid of `h` metres: Y the natural height, K metres in from the top of the
 * beach, rec the cell each spills into, A how many cells' water passes through it, head/next the cells that
 * spill into each.
 */
function drain(isle, h) {
  const R = isle.r * (1 + (isle.ragged ?? 0.42) * 0.95) + h * 2;
  const n = Math.ceil((R * 2) / h) + 1, x0 = isle.x - R, z0 = isle.z - R, N = n * n;
  const Y = new Float32Array(N), K = new Float32Array(N), sea = new Uint8Array(N);
  let top = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const q = j * n + i, x = x0 + i * h, z = z0 + j * h, dx = x - isle.x, dz = z - isle.z;
      if (Math.hypot(dx, dz) >= coastline(Math.atan2(dz, dx), isle)) { sea[q] = 1; continue; }
      const g = groundAt(x, z, isle);
      Y[q] = g.y; K[q] = g.s - g.w;
      if (g.y > top) top = g.y;
    }
  }
  const F = new Float32Array(N), rec = new Int32Array(N).fill(-1), seen = new Uint8Array(N), order = new Int32Array(N);
  const heap = new Heap(N);
  const nb = [-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1];
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const q = j * n + i;
      if (sea[q] && nb.some((o) => !sea[q + o])) { seen[q] = 1; heap.push(0, q); }
    }
  }
  let m = 0;
  while (heap.n) {
    const q = heap.pop(), f = heap.top, i = q % n;
    if (!sea[q]) order[m++] = q;
    for (const o of nb) {
      const p = q + o;
      if (p < 0 || p >= N || seen[p] || sea[p] || Math.abs((p % n) - i) > 1) continue;
      seen[p] = 1;
      F[p] = Math.max(Y[p], f + 1e-3);
      rec[p] = q;
      heap.push(F[p], p);
    }
  }
  const A = new Float32Array(N);
  for (let k = 0; k < m; k++) A[order[k]] = 1;
  for (let k = m - 1; k >= 0; k--) { const q = order[k], r = rec[q]; if (r >= 0 && !sea[r]) A[r] += A[q]; }
  const head = new Int32Array(N).fill(-1), next = new Int32Array(N).fill(-1);
  for (let k = 0; k < m; k++) { const q = order[k], r = rec[q]; if (r >= 0 && !sea[r]) { next[q] = head[r]; head[r] = q; } }
  return { n, h, x0, z0, Y, K, F, rec, A, sea, head, next, order, m, top };
}

const arcGap = (a, b) => { const d = Math.abs(a - b) % (Math.PI * 2); return Math.min(d, Math.PI * 2 - d); };

/** The main stems of the biggest catchments that reach the sea over a beach: grid cells, source first. */
function pickStems(isle, D, { want, amin, minRise, minLen, gap, upTo }) {
  const { n, h, x0, z0, Y, A, rec, sea, head, next, order, m, top } = D;
  const outs = [];
  for (let k = 0; k < m; k++) { const q = order[k]; if (sea[rec[q]]) outs.push(q); }
  outs.sort((a, b) => A[b] - A[a]);
  const stems = [];
  for (const q of outs) {
    if (stems.length >= want || A[q] < amin * 3) break;
    const x = x0 + (q % n) * h, z = z0 + Math.floor(q / n) * h, a = Math.atan2(z - isle.z, x - isle.x);
    if (seaCliff(a, isle) > 0.06 || beachWidth(a, isle) < 5.5) continue;
    if (stems.some((s) => arcGap(s.a, a) * isle.r < gap)) continue;
    const cells = [q];
    let cur = q;
    for (;;) {
      let best = -1, most = 0;
      for (let c = head[cur]; c >= 0; c = next[c]) if (A[c] > most) { most = A[c]; best = c; }
      if (best < 0 || most < amin || Y[best] > top * upTo) break;
      cells.push(best); cur = best;
    }
    if (Y[cur] < minRise || cells.length * h < minLen) continue;
    stems.push({ a, cells: cells.reverse() });
  }
  return stems;
}

/** The hollows a coarse drain fills: the deepest cell of each, for a still pool. */
function hollows(D, { minDepth, minK }) {
  const { n, h, x0, z0, Y, K, F, sea } = D;
  const out = [];
  for (let q = 0; q < n * n; q++) {
    if (sea[q] || K[q] < minK) continue;
    const d = F[q] - Y[q];
    if (d < minDepth) continue;
    // the lowest of its neighbourhood only
    let lowest = true;
    for (let j = -2; j <= 2 && lowest; j++) for (let i = -2; i <= 2; i++) { const p = q + j * n + i; if (p !== q && p >= 0 && p < n * n && !sea[p] && Y[p] < Y[q]) { lowest = false; break; } }
    if (lowest) out.push({ x: x0 + (q % n) * h, z: z0 + Math.floor(q / n) * h, depth: d });
  }
  return out.sort((a, b) => b.depth - a.depth);
}

// ---------------------------------------------------------------------------------------------- the path

/** Laplacian smoothing of a polyline, its ends held. */
function soften(pts, passes) {
  let p = pts;
  for (let k = 0; k < passes; k++) {
    const q = p.map((v) => ({ ...v }));
    for (let i = 1; i < p.length - 1; i++) { q[i].x = 0.25 * p[i - 1].x + 0.5 * p[i].x + 0.25 * p[i + 1].x; q[i].z = 0.25 * p[i - 1].z + 0.5 * p[i].z + 0.25 * p[i + 1].z; }
    p = q;
  }
  return p;
}

/** Points every `ds` metres along a polyline. */
function resample(pts, ds) {
  const out = [{ x: pts[0].x, z: pts[0].z }];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].x, az = pts[i - 1].z, bx = pts[i].x, bz = pts[i].z, L = Math.hypot(bx - ax, bz - az);
    let t = ds - carry;
    while (t <= L) { out.push({ x: ax + ((bx - ax) * t) / L, z: az + ((bz - az) * t) / L }); t += ds; }
    carry = L - (t - ds);
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(last.x - out[out.length - 1].x, last.z - out[out.length - 1].z) > ds * 0.4) out.push({ x: last.x, z: last.z });
  return out;
}

// ---------------------------------------------------------------------------------------------- names

const STREAM_WORDS = ['Fern', 'Kingfisher', 'Heron', 'Cold', 'Clear', 'Green', 'Stony', 'Echo', 'Lily', 'Moss', 'Shadow', 'Bamboo', 'Orchid', 'Eel', 'Dove', 'Parrot', 'Silver', 'Ginger', 'Banyan', 'Firefly', 'Crayfish', 'Whisper', 'Hollow', 'Rain'];
const STREAM_KINDS = ['Stream', 'Brook', 'Creek', 'Run', 'Water'];
const FALL_WORDS = ['Thunder', 'Mist', 'Veil', 'White Stair', 'Silver Thread', 'Kingfisher', 'Echo', 'Spout', 'Green Curtain', 'Roaring Step', 'Smoke', 'Bell', 'Long Drop', 'Lantern', 'Horsetail', 'Ladder'];

// ---------------------------------------------------------------------------------------------- one island

const KINDS = {
  high: { cell: 8, want: [2, 4], amin: 21, minRise: 28, minLen: 160, gap: 120, upTo: 0.62, hw: [1.15, 2.9], depth: [0.24, 0.6], sink: 0.32, fallMin: 4.5, pools: 0 },
  jungle: { cell: 6, want: [1, 2], amin: 8, minRise: 5, minLen: 50, gap: 70, upTo: 0.9, hw: [0.9, 1.8], depth: [0.16, 0.38], sink: 0.24, fallMin: 2.4, pools: 2 },
};

/**
 * Plans one island: its streams, falls and pools, and the shapes cut for them. Returns null for an island with
 * no fresh water.
 */
function planIsland(isle, r, names) {
  const K = isle.high ? KINDS.high : isle.kind === 'jungle' ? KINDS.jungle : null;
  if (!K) return null;
  const t0 = performance.now();
  const D = drain(isle, K.cell);
  PLAN_MS.drain += performance.now() - t0;
  const want = K.want[0] + Math.floor(r() * (K.want[1] - K.want[0] + 1));
  const stems = pickStems(isle, D, { want, amin: K.amin, minRise: K.minRise, minLen: K.minLen, gap: K.gap, upTo: K.upTo });
  const streams = [];
  for (const stem of stems) {
    const s = shapeStream(isle, D, stem, K, r);
    if (s) streams.push(s);
  }
  // a high island must have one fall worth the climb: if none came of its own, the stream with the steepest
  // stretch drops over it (the gorge below is cut to fit)
  if (isle.high && streams.length && !streams.some((s) => s.falls.some((f) => f.h >= 10))) {
    let best = null;
    for (const s of streams) { const w = steepest(s, 10, 36); if (w && (!best || w.rate > best.rate)) best = { s, ...w }; }
    if (best) reshape(isle, best.s, K, [{ a: best.a, b: best.b }]);
  }
  // still pools in the hollows of a low island, clear of the streams
  const ponds = [];
  if (K.pools) {
    for (const hole of hollows(D, { minDepth: 0.35, minK: 12 })) {
      if (ponds.length >= K.pools) break;
      if (streams.some((s) => s.pts.some((p) => Math.hypot(p.x - hole.x, p.z - hole.z) < 22))) continue;
      if (ponds.some((p) => Math.hypot(p.x - hole.x, p.z - hole.z) < 30)) continue;
      // the lowest point of the hollow, felt for on the real ground
      let bx = hole.x, bz = hole.z, by = heightAt(bx, bz, isle);
      for (let k = 0; k < 24; k++) {
        const a = k * 2.39996, d = 1 + (k % 6) * 0.9, x = hole.x + Math.cos(a) * d, z = hole.z + Math.sin(a) * d, y = heightAt(x, z, isle);
        if (y < by) { by = y; bx = x; bz = z; }
      }
      const rad = Math.min(5.5, 2.6 + hole.depth * 2.2 + r() * 1.2);
      ponds.push({ x: bx, z: bz, r: rad, y: by - 0.18, depth: 0.55 + r() * 0.45 });
    }
  }
  if (!streams.length && !ponds.length) return null;
  // names
  for (const s of streams) {
    s.name = names.stream();
    for (const f of s.falls) if (f.h >= 10) { const w = names.fall(); f.name = w.fall; f.pool.name = w.pool; }
  }
  return { isle, streams, ponds };
}

/**
 * A stream from its stem: the path, the natural floor under it, its water surface, bed and width all the way,
 * and where it falls.
 */
function shapeStream(isle, D, stem, K, r) {
  const { n, h, x0, z0 } = D;
  let pts = stem.cells.map((q) => ({ x: x0 + (q % n) * h, z: z0 + Math.floor(q / n) * h }));
  // on out to the sea, square across the beach
  const last = pts[pts.length - 1];
  const a = Math.atan2(last.z - isle.z, last.x - isle.x), edge = coastline(a, isle);
  for (let d = Math.hypot(last.x - isle.x, last.z - isle.z) + 3; d < edge + 4; d += 3) pts.push({ x: isle.x + Math.cos(a) * d, z: isle.z + Math.sin(a) * d });
  pts = resample(soften(pts, 6), DS);
  const N = pts.length;
  if (N < 12) return null;
  const P = new Array(N);
  const heading = () => {
    for (let i = 0; i < N; i++) {
      const q = P[Math.min(N - 1, i + 1)], o = P[Math.max(0, i - 1)];
      const dx = q.x - o.x, dz = q.z - o.z, L = Math.hypot(dx, dz) || 1;
      P[i].dx = dx / L; P[i].dz = dz / L;
    }
  };
  for (let i = 0; i < N; i++) { const g = groundAt(pts[i].x, pts[i].z, isle); P[i] = { x: pts[i].x, z: pts[i].z, k: g.s - g.w, s: i * DS, gy: g.y }; }
  heading();
  // a wander of its own, more where the ground is gentle (a stream on a slope runs straight down it)
  const wob = r() * 100;
  const off = P.map((p, i) => {
    if (i === 0 || i === N - 1) return 0;
    const slope = Math.abs(P[i - 1].gy - P[i + 1].gy) / (2 * DS);
    return fbm2(i * 0.045 + wob, wob * 0.3, 2) * 4.5 * (1 - smooth(0.04, 0.2, slope)) * smooth(8, 30, p.k) * smooth(0, 30, i * DS);
  });
  for (let i = 0; i < N; i++) { P[i].x += -P[i].dz * off[i]; P[i].z += P[i].dx * off[i]; }
  heading();
  // the floor of the valley under each point: the lowest of the middle and a step either side
  for (const p of P) {
    const g = groundAt(p.x, p.z, isle);
    p.k = g.s - g.w;
    p.g = Math.min(g.y, heightAt(p.x - p.dz * 1.6, p.z + p.dx * 1.6, isle), heightAt(p.x + p.dz * 1.6, p.z - p.dx * 1.6, isle));
    if (p.k < 0) p.g = g.y;
  }
  // the level the water keeps to: hollows on the way filled (to a metre and a bit), anything more cut through
  const F = new Float64Array(N);
  F[N - 1] = P[N - 1].g;
  for (let i = N - 2; i >= 0; i--) F[i] = Math.max(P[i].g, F[i + 1]);
  let run = Infinity;
  for (let i = 0; i < N; i++) { run = Math.min(run, F[i], P[i].g + 1.2); P[i].lvl = run; }
  const total = (N - 1) * DS;
  const s = { isle, pts: P, falls: [], pools: [], total };
  // where it falls: stretches where the level drops steeply
  // where it falls: where the level drops at least as steeply as a crag (a bench's riser), and far enough to be a
  // fall, but no further than a single drop would; the steep ground between is rapids
  // (each lip has a height of its own it may drop at most: some steps are a single tall fall, some a shorter one
  // with rapids below; and none in the first fifty metres, where there is too little water to make one)
  const cands = [];
  for (let a = 25; a < N - 2; a++) {
    if (P[a].k < 16) continue;
    const most = 8 + 24 * Math.pow(Math.abs(Math.sin(a * 12.9898 + s.total * 0.731) * 43758.5453) % 1, 0.8);
    let best = -1, drop = 0;
    for (let b = a + 1; b < Math.min(N, a + 15); b++) {
      const d = P[a].lvl - P[b].lvl;
      if (d > most) break;
      if (d >= K.fallMin && d / ((b - a) * DS) >= 0.8) { best = b; drop = d; }
    }
    if (best > 0) cands.push({ a, b: best, drop });
  }
  cands.sort((p, q) => q.drop - p.drop);
  const sections = [];
  for (const c of cands) {
    if (sections.length >= 3) break;
    if (sections.some((o) => c.a < o.b + 14 && o.a < c.b + 14)) continue;
    sections.push(c);
  }
  reshape(isle, s, K, sections);
  return s;
}

/** The stretch of a stream (no longer than `span` points) that drops `need` metres in the least distance. */
function steepest(s, need, span) {
  const P = s.pts;
  let best = null;
  for (let a = 25; a < P.length - 2; a++) {
    if (P[a].k < 30 || s.falls.some((f) => Math.abs(f.a - a) < 16)) continue;
    for (let b = a + 2; b < Math.min(P.length, a + span); b++) {
      const drop = P[a].lvl - P[b].lvl;
      if (drop >= need) { const rate = drop / ((b - a) * DS); if (!best || rate > best.rate) best = { a, b, rate }; break; }
    }
  }
  return best;
}

/**
 * Works out a stream's surface, bed and width from its level, turning the given steep sections (and any it
 * already had) into falls.
 */
function reshape(isle, s, K, sections) {
  const P = s.pts, N = P.length;
  // falls too close together: the bigger one stands
  const all = [...s.falls.map((f) => ({ a: f.a, b: f.b })), ...sections].sort((p, q) => p.a - q.a);
  const keep = [];
  for (const sec of all) {
    const prev = keep[keep.length - 1];
    if (prev && sec.a - prev.b < 14) { if (P[sec.a].lvl - P[sec.b].lvl > P[prev.a].lvl - P[prev.b].lvl) keep[keep.length - 1] = sec; continue; }
    keep.push(sec);
  }
  // the water drops all at once at the lip: below it, the level of the foot
  for (const { a, b } of keep) for (let i = a + 1; i <= b; i++) P[i].lvl = P[b].lvl;
  const [hw0, hw1] = K.hw, [d0, d1] = K.depth;
  for (let i = 0; i < N; i++) {
    const p = P[i], f = i / (N - 1);
    const slope = Math.max(0, (P[Math.max(0, i - 1)].lvl - P[Math.min(N - 1, i + 1)].lvl) / (2 * DS));
    p.slope = slope;
    const inland = smooth(0, 12, p.k);
    // (on the sand it lies on the sand, a film a few centimetres deep, fanning out toward the sea)
    p.y = p.k > 0 ? p.lvl - K.sink * inland : p.g + 0.025;
    p.hw = (hw0 + (hw1 - hw0) * Math.pow(f, 0.8)) * (1 - 0.3 * smooth(0.1, 0.5, slope)) * (1 + 0.8 * (1 - smooth(-3, 8, p.k)));
    p.depth = Math.max(0.02, (d0 + (d1 - d0) * f) * smooth(-1, 10, p.k));
  }
  // the surface never rises on its way down (where the sink eases off toward the beach it is held up instead)
  const lips = new Set(keep.map((k) => k.a));
  for (let i = N - 2; i >= 0; i--) if (!lips.has(i) && P[i].y < P[i + 1].y) P[i].y = P[i + 1].y;
  for (const p of P) { p.bed = p.y - p.depth; p.pool = 0; }
  // the falls and their pools
  s.falls = [];
  s.pools = [];
  for (const { a, b } of keep) {
    const L = P[a], H = L.y - P[a + 1].y;
    let ux = 0, uz = 0;
    for (let i = Math.max(0, a - 2); i <= Math.min(N - 1, a + 3); i++) { ux += P[i].dx; uz += P[i].dz; }
    const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
    // thrown clear of the lip by the speed it comes over at
    const v0 = 0.9 + 0.35 * L.hw, throwOut = v0 * Math.sqrt((2 * H) / GRAV);
    // (wide enough that the face behind the fall stands in the pool, however far the water is thrown)
    const rp = Math.min(9.5, Math.max(Math.min(7.5, 2.6 + 0.22 * H), throwOut / 0.7 + 0.6)), depth = Math.min(3.2, 1.5 + 0.08 * H);
    const rw = throwOut + rp * 0.28;
    const cx = L.x + ux * rw, cz = L.z + uz * rw;
    const py = P[a + 1].y;
    const pool = { x: cx, z: cz, y: py, r: rp, depth, bed: py - depth, ux: -ux, uz: -uz, rw, theta: 1.45, back: 6, top: L.y - L.depth, lip: L.y, name: null };
    // The face round the head of the pool reaches round it either way for as long as the ground there stands
    // well over the water (in a gorge, nearly all the way round; under a crag on open ground, just the head).
    const reach = (sign) => {
      let t = 0.9;
      for (let phi = 0.9; phi <= 2.6; phi += 0.1) {
        const c = Math.cos(phi), s = Math.sin(phi) * sign, rho = faceRadius(pool, phi) + 2;
        const dx = pool.ux * c - pool.uz * s, dz = pool.uz * c + pool.ux * s;
        if (heightAt(cx + dx * rho, cz + dz * rho, isle) < py + 3) break;
        t = phi;
      }
      return t;
    };
    pool.tP = reach(1);
    pool.tN = reach(-1);
    pool.theta = Math.max(pool.tP, pool.tN);
    s.pools.push(pool);
    s.falls.push({
      a, b, x: L.x, y: L.y, z: L.z, h: H, name: null, dx: ux, dz: uz, width: L.hw * 1.7, speed: v0,
      foot: { x: L.x + ux * throwOut, y: py, z: L.z + uz * throwOut }, pool,
    });
    // the pool's water: the stream below the lip widens round it, level all the way
    for (let i = a + 1; i < N; i++) {
      const p = P[i], d = Math.hypot(p.x - cx, p.z - cz);
      if (d > rp + 2 && i > b) break;
      if (d < rp) {
        p.hw = Math.max(p.hw, Math.sqrt(rp * rp - d * d));
        p.y = Math.min(p.y, py);
        p.pool = Math.max(p.pool, 1 - d / rp);
      }
    }
  }
  // what the water does: how fast it runs, and white water where a steep run meets slack water
  for (let i = 0; i < N; i++) {
    const p = P[i];
    p.speed = 0.35 + 2.6 * Math.sqrt(Math.min(1, p.slope)) + (p.k < 0 ? 0.3 : 0);
    let up = 0;
    for (let j = Math.max(0, i - 4); j < i; j++) up = Math.max(up, P[j].slope * (1 - (i - j) / 5));
    p.white = Math.min(1, smooth(0.08, 0.4, p.slope) * 0.6 + Math.max(0, up - p.slope) * 2.2);
  }
  for (const f of s.falls) for (let i = f.a + 1; i < N; i++) { const p = P[i], d = Math.hypot(p.x - f.foot.x, p.z - f.foot.z); if (d > f.pool.r * 1.6) break; p.white = Math.max(p.white, 1 - d / (f.pool.r * 1.6)); }
  // how long the water takes to get to each point (what streams.js carries its ripples along by)
  let tau = 0;
  for (let i = 0; i < N; i++) {
    if (i) tau += DS / Math.max(0.5, (P[i].speed + P[i - 1].speed) / 2);
    P[i].tau = tau;
    P[i].i = i;
  }
}

// ---------------------------------------------------------------------------------------------- the cut

/**
 * The ground cut for one island's water: every run of a stream as segments, every pool as a bowl, filed in
 * cells so a height asked anywhere on the island looks at only what is near it.
 */
function carveFor(plan) {
  const { isle } = plan;
  const segs = [], bowls = [];
  plan.ribbons = [];
  for (const s of plan.streams) {
    const P = s.pts;
    // the stream in runs, broken at each fall: above it the run ends at the lip; below, it starts a little
    // behind the lip (under the rock), at the pool's level
    const cuts = [0, ...s.falls.map((f) => f.a + 1), P.length];
    for (let c = 0; c + 1 < cuts.length; c++) {
      const from = cuts[c], to = cuts[c + 1];
      const run = [];
      if (c > 0) {
        const f = s.falls[c - 1], L = P[f.a];
        run.push({ ...P[from], x: L.x - f.dx * 0.8, z: L.z - f.dz * 0.8, y: P[from].y, bed: f.pool.bed, hw: Math.max(P[from].hw, 1), pool: 1, white: 0.5, behind: true });
      }
      for (let i = from; i < to; i++) run.push(P[i]);
      if (c + 1 < cuts.length - 1) {
        // the last point of a run above a fall is its lip
        run[run.length - 1] = { ...run[run.length - 1], lip: true };
      }
      plan.ribbons.push({ stream: s, pts: run });
    }
    for (const f of s.falls) {
      // (the stream's last few metres to the lip, for the notch it has worn in the rock: rockTopAt)
      f.pool.path = P.slice(Math.max(0, f.a - 10), f.a + 1);
      f.pool.L = P[f.a];
      bowls.push(f.pool);
    }
  }
  for (const p of plan.ponds) bowls.push({ ...p, bed: p.y - p.depth, rw: 0, theta: 0, back: 0, still: true });
  // the segments, with what the cut needs at each end
  for (const rb of plan.ribbons) {
    const pts = rb.pts;
    for (const p of pts) {
      const cut = Math.max(0, p.g - p.y);
      p.edge = Math.max(p.hw * 1.08 + 0.15, 1.35);
      p.bank = 0.75 + 0.9 * smooth(0.5, 6, cut);
      // (as far out as the gentlest bank cutAt gives can still be below the ground)
      p.reach = p.edge + (cut + 3) / (p.bank * 0.72) + 5.5;
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const A = pts[i], B = pts[i + 1], dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
      if (L < 1e-3) continue;
      const reach = Math.max(A.reach, B.reach);
      segs.push({
        A, B, ax: A.x, az: A.z, dx: dx / L, dz: dz / L, L, reach, sheet: A.k <= 0 && B.k <= 0,
        // (its box, reach and all: most of what a cell holds is ruled out by this alone)
        x0: Math.min(A.x, B.x) - reach, x1: Math.max(A.x, B.x) + reach, z0: Math.min(A.z, B.z) - reach, z1: Math.max(A.z, B.z) + reach,
      });
    }
  }
  plan.segs = segs;
  plan.bowls = bowls;
  // the cells
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const grow = (x, z, rr) => { x0 = Math.min(x0, x - rr); z0 = Math.min(z0, z - rr); x1 = Math.max(x1, x + rr); z1 = Math.max(z1, z + rr); };
  for (const g of segs) { grow(g.ax, g.az, g.reach); grow(g.B.x, g.B.z, g.reach); }
  for (const b of bowls) grow(b.x, b.z, bowlReach(b));
  const nx = Math.ceil((x1 - x0) / BUCKET) + 1, nz = Math.ceil((z1 - z0) / BUCKET) + 1;
  const cells = new Array(nx * nz).fill(null);
  const file = (item, xa, za, xb, zb) => {
    const i0 = Math.max(0, Math.floor((xa - x0) / BUCKET)), i1 = Math.min(nx - 1, Math.floor((xb - x0) / BUCKET));
    const j0 = Math.max(0, Math.floor((za - z0) / BUCKET)), j1 = Math.min(nz - 1, Math.floor((zb - z0) / BUCKET));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (cells[j * nx + i] ??= []).push(item);
  };
  for (const g of segs) file(g, Math.min(g.ax, g.B.x) - g.reach, Math.min(g.az, g.B.z) - g.reach, Math.max(g.ax, g.B.x) + g.reach, Math.max(g.az, g.B.z) + g.reach);
  for (const b of bowls) { const rr = (b.reach = bowlReach(b)); file(b, b.x - rr, b.z - rr, b.x + rr, b.z + rr); }
  plan.cells = { x0, z0, nx, nz, list: cells };
  registerCarve(isle, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 + 1, apply: (x, z, y) => cutAt(plan, x, z, y) });
}

const bowlReach = (b) => Math.max(b.r + 4.5, b.r + 0.35 + b.back + 2, b.rw + b.back + 2);

/**
 * How far from the middle of a fall's pool the rock face round its head stands, at angle phi from the way up to
 * the lip: the lip itself at the head, the pool's rim further round.
 */
export const faceRadius = (b, phi) => lerp(b.rw, b.r + 0.35, smooth(0.5, 1.6, Math.abs(phi)));

/** Where a point lies against a segment: t along it (0..1), u to the side (signed: + to the right of the flow). */
const HIT = { t: 0, u: 0, raw: 0, inside: true };
function against(g, x, z) {
  const px = x - g.ax, pz = z - g.az, raw = (px * g.dx + pz * g.dz) / g.L;
  const t = Math.min(1, Math.max(0, raw));
  const qx = px - g.dx * g.L * t, qz = pz - g.dz * g.L * t;
  HIT.t = t;
  HIT.raw = raw;
  HIT.inside = raw > -0.02 && raw < 1.02;
  HIT.u = Math.hypot(qx, qz) * (qx * g.dz - qz * g.dx >= 0 ? 1 : -1);
  return HIT;
}

const rims = [];
let noHollow = false;
/**
 * The ground at (x, z) as it would be with everything cut for the water but the hollow let down behind each fall
 * (the rock streams.js stands there takes its top from this).
 */
export function groundBeside(isle, x, z) {
  noHollow = true;
  try { return heightAt(x, z, isle); } finally { noHollow = false; }
}

/** How far the face round a fall's pool stands in or out of its line, at angle phi (a little ragged). */
export const faceWob = (b, phi) => Math.sin(phi * 5.3 + b.x) * 0.25 + Math.sin(phi * 11.7 + b.z) * 0.12;

/**
 * The top of the rock a fall comes over, at (x, z) behind its face (g: the ground there, as cut). It is the ground
 * as it was before the hollow was let down behind the fall, so the head of the pool is the island's own bench or
 * crag clad in rock; save that beside the stream it is kept up into banks just over the water, and in the
 * stream's own notch it is the bed. Where the ground was hardly let down at all it stays under it.
 */
export function rockTopAt(isle, b, x, z, g) {
  const L = b.L, path = b.path;
  let l = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const A = path[i], C = path[i + 1], dx = C.x - A.x, dz = C.z - A.z, l2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - A.x) * dx + (z - A.z) * dz) / l2));
    l = Math.min(l, Math.hypot(x - A.x - dx * t, z - A.z - dz * t));
  }
  const bank = b.top + (L.depth + 0.22) * smooth(L.hw * 0.7, L.hw + 1.3, l) + 0.18 * Math.sin(x * 1.3 + z * 0.7) * smooth(L.hw, L.hw + 2, l);
  const was = groundBeside(isle, x, z);
  const clad = lerp(g - 0.6, was - 0.08, smooth(0.3, 1.2, was - g));
  return lerp(bank, clad, smooth(L.hw + 2.2, L.hw + 6.5, l));
}

/**
 * The top of the rock round the head of a fall's pool at (x, z), or -Infinity where there is none: what you
 * stand on up there, and the wall you come up against from the pool (the ground under it is let down).
 */
export function rockAt(x, z) {
  const plan = planAt(x, z);
  if (!plan) return -Infinity;
  const C = plan.cells;
  const i = Math.floor((x - C.x0) / BUCKET), j = Math.floor((z - C.z0) / BUCKET);
  if (i < 0 || j < 0 || i >= C.nx || j >= C.nz) return -Infinity;
  const list = C.list[j * C.nx + i];
  let best = -Infinity;
  if (!list) return best;
  for (const b of list) {
    if (!b.path) continue;
    const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
    const phi = Math.atan2(dz * b.ux - dx * b.uz, dx * b.ux + dz * b.uz);
    if (Math.abs(phi) > (phi >= 0 ? b.tP : b.tN)) continue;
    const rf = faceRadius(b, phi) + faceWob(b, phi);
    if (d < rf - 0.3 || d > rf + b.back - 0.4) continue;
    const top = rockTopAt(plan.isle, b, x, z, heightAt(x, z, plan.isle));
    if (top > best) best = top;
  }
  return best;
}
/** The ground at (x, z) with the water's cut in it; y is the ground as it was. */
function cutAt(plan, x, z, y) {
  const C = plan.cells;
  const i = Math.floor((x - C.x0) / BUCKET), j = Math.floor((z - C.z0) / BUCKET);
  if (i < 0 || j < 0 || i >= C.nx || j >= C.nz) return y;
  const list = C.list[j * C.nx + i];
  if (!list) return y;
  let chan = Infinity, lev = -Infinity, fall = Infinity;
  for (let n = 0; n < list.length; n++) {
    const it = list[n];
    if (it.A) {
      if (it.sheet || x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1) continue;
      const { t, u: su, inside } = against(it, x, z), u = Math.abs(su);
      const A = it.A, B = it.B;
      const edge = lerp(A.edge, B.edge, t);
      if (u > lerp(A.reach, B.reach, t)) continue;
      const sy = lerp(A.y, B.y, t), bed = lerp(A.bed, B.bed, t), bank = lerp(A.bank, B.bank, t);
      // the bed across the middle, a bank up to just above the water at the edge, the valley side beyond
      // (the side is no ruled slope: a low shelf of gravel beside the water, then the bank steepening out of it,
      // and steeper on one side than the other in turn as the stream winds: the cut side and the slip-off side)
      let c;
      if (u < edge) c = bed + (sy + 0.1 - bed) * smooth(Math.max(0.5, edge * 0.38), edge, u);
      else {
        const d = u - edge, lean = 0.5 * fbm2(x * 0.045 + (su > 0 ? 17 : -9), z * 0.045, 2), k = bank * (1 + lean);
        c = sy + 0.1 + 0.22 * d + (k - 0.22) * (d * d) / (d + 1.3 + 1.2 * Math.max(0, -lean * 2));
      }
      if (c < chan) chan = c;
      // a low bank kept up, so the water never spills over the side of its run (beside the run only: off the end
      // of a segment the next one is in charge)
      if (inside && !A.behind && !B.lip) {
        const tent = sy + 0.08 - Math.max(0, Math.abs(u - edge - 0.6) - 0.6) * 1.2;
        if (tent > lev) lev = tent;
      }
    } else {
      const b = it, dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
      if (d > b.reach) continue;
      // the bowl: deepest in the middle, its rim just above the water, a steep bank just beyond (and past that
      // the ground as it was)
      const bowl = d < b.r ? b.bed + (b.y + 0.1 - b.bed) * smooth(b.r * 0.25, b.r, d) : b.y + 0.1 + (d - b.r) * 1.5 + smooth(b.r + 1.5, b.r + 4, d) * 60;
      if (bowl < fall) fall = bowl;
      // behind the fall and round the head of its pool the ground is let down under the rock (streams.js stands
      // a face there, and its top where the ground was)
      const al = dx * b.ux + dz * b.uz, lat = dz * b.ux - dx * b.uz, th = Math.atan2(lat, al);
      const w = b.still ? 0 : 1 - smooth((th >= 0 ? b.tP : b.tN) - 0.4, th >= 0 ? b.tP : b.tN, Math.abs(th));
      // and a rim kept up all round, just over the water, so the pool never spills where the ground was low
      // (not where it runs out into its stream, nor behind the fall)
      if (w < 1) rims.push(b, d, w);
      if (w <= 0 || noHollow) continue;
      const rf = faceRadius(b, th);
      if (d > rf + b.back + 1.5) continue;
      const hol = b.bed + (b.top - 1.1 - b.bed) * smooth(rf + 1, rf + b.back, d) + (1 - w) * 40;
      if (hol < fall) fall = hol;
    }
  }
  for (let k = 0; k < rims.length; k += 3) {
    const b = rims[k], d = rims[k + 1], w = rims[k + 2];
    if (chan < b.y - 0.02) continue;
    const tent = b.y + 0.08 - Math.max(0, Math.abs(d - b.r - 0.5) - 0.5) * 1.5 - w * 3;
    if (tent > lev) lev = tent;
  }
  rims.length = 0;
  let out = y;
  if (chan < Infinity) out = smin(out, chan, 0.45);
  if (lev > -Infinity) out = smax(out, lev, 0.12);
  if (fall < Infinity) out = smin(out, fall, 0.5);
  if (out === y) return y;
  // the sand is never cut (isle-shape.js): the cut eases out toward the top of the beach
  const dx = x - plan.isle.x, dz = z - plan.isle.z, a = Math.atan2(dz, dx);
  const k = coastline(a, plan.isle) - Math.hypot(dx, dz) - beachWidth(a, plan.isle);
  return y + (out - y) * smooth(0, 3, k);
}

// ---------------------------------------------------------------------------------------------- wet ground

/**
 * How wide the water really stands at each point (where the cut ground rises out of it, either side), and the
 * wetness of the ground round it on a metre grid: 1 in the water, falling away over the banks, and spray round
 * the foot of each fall.
 */
function wetFor(plan) {
  const { isle } = plan;
  const t0 = performance.now();
  // (u is measured to the right of the flow, along (dz, -dx), as against() measures it)
  const measure = (p) => {
    for (const side of [-1, 1]) {
      let ext = p.edge + 2.5;
      for (let u = p.edge * 0.8; u < p.edge + 2.5; u += 0.5) {
        if (heightAt(p.x + p.dz * u * side, p.z - p.dx * u * side, isle) > p.y + 0.04) { ext = u + 0.25; break; }
      }
      if (side < 0) p.extL = ext; else p.extR = ext;
    }
  };
  for (const rb of plan.ribbons) {
    const P = rb.pts;
    // every third point measured (and the last, and each lip); those between are drawn between their neighbours
    // where the two are alike, and measured too where they are not
    const key = (i) => i % 3 === 0 || i === P.length - 1 || P[i].lip;
    for (let i = 0; i < P.length; i++) if (P[i].k > 0 && key(i)) measure(P[i]);
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p.k <= 0) { p.extL = p.extR = p.hw; continue; }
      if (key(i)) continue;
      let a = i - 1, b = i + 1;
      while (a > 0 && !key(a)) a--;
      while (b < P.length - 1 && !key(b)) b++;
      const A = P[a], B = P[b], t = (i - a) / (b - a);
      if (A.k > 0 && B.k > 0 && Math.abs(A.extL - B.extL) < 0.6 && Math.abs(A.extR - B.extR) < 0.6) {
        p.extL = lerp(A.extL, B.extL, t);
        p.extR = lerp(A.extR, B.extR, t);
      } else measure(p);
    }
  }
  PLAN_MS.ext = (PLAN_MS.ext ?? 0) + performance.now() - t0;
  const C = plan.cells, x0 = Math.floor(C.x0), z0 = Math.floor(C.z0);
  const nx = Math.ceil(C.nx * BUCKET) + 1, nz = Math.ceil(C.nz * BUCKET) + 1;
  const wet = new Uint8Array(nx * nz), bed = new Uint8Array(nx * nz);
  const BANK = 8;
  // each segment brushes a strip across itself, 0.7 m at a time (a lattice that fine leaves no metre square out)
  for (const g of plan.segs) {
    // (on the sand only a narrow wet edge either side: the sand drains)
    const bank = g.sheet ? 1.6 : BANK;
    const A = g.A, B = g.B, rr = Math.max(A.extL, A.extR, B.extL, B.extR) + bank;
    const pad = 0.35 + 0.1 * g.L;
    for (let a = -pad; a < g.L + pad; a += 0.7) {
      const t = Math.min(1, Math.max(0, a / g.L)), eL = lerp(A.extL, B.extL, t), eR = lerp(A.extR, B.extR, t);
      const cx = g.ax + g.dx * a, cz = g.az + g.dz * a;
      for (let u = -rr; u <= rr; u += 0.7) {
        const i = Math.round(cx + g.dz * u - x0), j = Math.round(cz - g.dx * u - z0);
        if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
        const q = j * nx + i, ext = u < 0 ? eL : eR, au = Math.abs(u);
        const w = 255 - 255 * smooth(-0.3, bank, au - ext);
        if (w > wet[q]) wet[q] = w;
        if (g.sheet || au > ext + 0.5) continue;
        // (the bed's stones give out into the sand in a tongue as the stream comes onto the beach, not at a line)
        const b = (255 - 255 * smooth(ext - 0.7, ext + 0.5, au)) * smooth(0.5, 9, lerp(A.k, B.k, t) + fbm2(cx * 0.21, cz * 0.21, 2) * 3);
        if (b > bed[q]) bed[q] = b;
      }
    }
  }
  const stamp = (xa, za, xb, zb, fn) => {
    const i0 = Math.max(0, Math.floor(xa - x0)), i1 = Math.min(nx - 1, Math.ceil(xb - x0));
    const j0 = Math.max(0, Math.floor(za - z0)), j1 = Math.min(nz - 1, Math.ceil(zb - z0));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i, x0 + i, z0 + j);
  };
  for (const b of plan.bowls) {
    const spray = b.still ? 0 : Math.min(22, 5 + (b.lip - b.y) * 0.6), rr = b.r + Math.max(BANK, spray);
    stamp(b.x - rr, b.z - rr, b.x + rr, b.z + rr, (q, x, z) => {
      const d = Math.hypot(x - b.x, z - b.z);
      const w = Math.max(1 - smooth(-0.3, BANK, d - b.r), spray ? 0.9 * (1 - smooth(b.r, b.r + spray, d)) : 0);
      if (w * 255 > wet[q]) wet[q] = w * 255;
      const bb = 1 - smooth(b.r - 0.8, b.r + 0.6, d);
      if (bb * 255 > bed[q]) bed[q] = bb * 255;
    });
  }
  plan.wet = { x0, z0, nx, nz, wet, bed };
}

// ---------------------------------------------------------------------------------------------- the world's

const PLANS = new Map();
export const STREAMS = [];
export const POOLS = [];
/** What the planning cost, milliseconds (tests). */
export const PLAN_MS = { drain: 0, shape: 0, cut: 0, wet: 0, total: 0 };

{
  // (each high island's mountain is charted once, by whoever asks for its ground first: not the water's cost)
  const tc = performance.now();
  natural(() => { for (const isle of ISLANDS) heightAt(isle.x, isle.z, isle); });
  PLAN_MS.chart = performance.now() - tc;
  const t0 = performance.now();
  const r = rng(((SEED >>> 0) * 6151 + 977) >>> 0);
  const used = new Set();
  const once = (make) => { for (let k = 0; k < 40; k++) { const v = make(); if (!used.has(v)) { used.add(v); return v; } } return make(); };
  const names = {
    stream: () => once(() => `${r.pick(STREAM_WORDS)} ${r.pick(STREAM_KINDS)}`),
    fall: () => {
      const w = once(() => r.pick(FALL_WORDS));
      return r() < 0.5 && !w.includes(' ') ? { fall: `${w} Falls`, pool: `${w} Pool` } : { fall: `the ${w}`, pool: `the Pool under the ${w}` };
    },
  };
  const plans = natural(() => ISLANDS.map((isle) => planIsland(isle, rng(((SEED >>> 0) * 131 + (isle.seed ?? 0) * 7 + isle.id) >>> 0), names)).filter(Boolean));
  // the tallest fall of all is the long fall
  let tallest = null;
  for (const p of plans) for (const s of p.streams) for (const f of s.falls) if (f.name && (!tallest || f.h > tallest.h)) tallest = f;
  if (tallest) { tallest.name = 'the Long Fall'; tallest.pool.name = 'the Long Pool'; }
  const t1 = performance.now();
  PLAN_MS.shape = t1 - t0 - PLAN_MS.drain;
  for (const plan of plans) {
    carveFor(plan);
    PLANS.set(plan.isle.id, plan);
  }
  const t2 = performance.now();
  PLAN_MS.cut = t2 - t1;
  // (the cut ground is only asked for once every island's cut is in)
  for (const plan of plans) {
    wetFor(plan);
    const { isle } = plan;
    for (const s of plan.streams) {
      const points = [];
      for (const rb of plan.ribbons) if (rb.stream === s) for (const p of rb.pts) if (!p.behind) points.push({ x: p.x, y: p.y, z: p.z, w: p.extL + p.extR });
      s.id = STREAMS.length;
      STREAMS.push({
        id: s.id, isle: isle.id, name: s.name, points,
        falls: s.falls.map((f) => ({ x: f.x, y: f.y, z: f.z, h: f.h, name: f.name, dx: f.dx, dz: f.dz, foot: { ...f.foot } })),
        pools: s.pools.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r, depth: p.depth, name: p.name })),
      });
      // the ground it runs through is the stream's
      for (const rb of plan.ribbons) if (rb.stream === s) for (let i = 0; i < rb.pts.length; i += 4) { const p = rb.pts[i]; claim(isle, p.x, p.z, Math.max(p.extL, p.extR) + 4, 'stream'); }
      for (const f of s.falls) claim(isle, f.pool.x, f.pool.z, f.pool.r + f.pool.back + 6, 'fall');
    }
    for (const p of plan.ponds) {
      POOLS.push({ id: POOLS.length, isle: isle.id, x: p.x, y: p.y, z: p.z, r: p.r, depth: p.depth });
      claim(isle, p.x, p.z, p.r + 4, 'pool');
    }
  }
  PLAN_MS.wet = performance.now() - t2;
  PLAN_MS.total = performance.now() - t0;
}

/** Everything planned for an island's water (streams.js), or null. */
export const planOf = (isle) => PLANS.get(isle.id) ?? null;

const planAt = (x, z) => {
  for (const plan of PLANS.values()) {
    const W = plan.wet;
    if (x >= W.x0 && z >= W.z0 && x < W.x0 + W.nx - 1 && z < W.z0 + W.nz - 1) return plan;
  }
  return null;
};

/** 0..1: 1 in fresh water, falling away over the wet ground beside it (and round the foot of a fall). */
export function wetAt(x, z) {
  const plan = planAt(x, z);
  if (!plan) return 0;
  const W = plan.wet, fx = x - W.x0, fz = z - W.z0, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, q = j * W.nx + i, w = W.wet;
  return ((w[q] * (1 - u) + w[q + 1] * u) * (1 - v) + (w[q + W.nx] * (1 - u) + w[q + W.nx + 1] * u) * v) / 255;
}

/** Whether (x, z) lies in the water itself: in a stream's run (over the sand too) or a pool. */
export function inWater(x, z) {
  // (nowhere near water, the wet grid says so at once)
  return wetAt(x, z) > 0.5 && waterAt(x, z) !== null;
}

/**
 * What of the fresh water is heard from (x, z) (src/audio/live.js): the stretch of running water that sounds
 * loudest there within a hundred metres, and the loudest fall within six hundred. Each `loud` is 0..1 (1 at the
 * water's edge, for a stream; at the foot of a tall fall, for a fall), with its distance and where it is.
 */
export function soundsNear(x, z, out) {
  out.stream = 0; out.streamDist = 1e4; out.streamX = x; out.streamZ = z; out.streamWhite = 0;
  out.fall = 0; out.fallDist = 1e4; out.fallX = x; out.fallZ = z;
  for (const plan of PLANS.values()) {
    const W = plan.wet;
    if (x < W.x0 - 600 || z < W.z0 - 600 || x > W.x0 + W.nx + 600 || z > W.z0 + W.nz + 600) continue;
    const near = x > W.x0 - 100 && z > W.z0 - 100 && x < W.x0 + W.nx + 100 && z < W.z0 + W.nz + 100;
    for (const s of plan.streams) {
      for (const f of s.falls) {
        // (a tall fall carries: its roar falls away over a distance that grows with its height)
        const d = Math.hypot(f.foot.x - x, f.foot.z - z), loud = Math.pow(Math.min(1, f.h / 25), 0.8) / (1 + d / (12 + f.h));
        if (loud > out.fall) { out.fall = loud; out.fallDist = d; out.fallX = f.foot.x; out.fallZ = f.foot.z; }
      }
      if (!near) continue;
      const P = s.pts;
      for (let i = 0; i < P.length; i += 2) {
        const p = P[i], d = Math.max(0, Math.hypot(p.x - x, p.z - z) - p.hw);
        if (d > 100) continue;
        // still water is quiet, a riffle chatters, white water roars
        const voice = 0.25 + 0.75 * Math.min(1, (p.white ?? 0) * 1.4 + Math.min(1, (p.speed ?? 0) / 3) * 0.3);
        const loud = voice / (1 + d / 7);
        if (loud > out.stream) { out.stream = loud; out.streamDist = d; out.streamX = p.x; out.streamZ = p.z; out.streamWhite = p.white ?? 0; }
      }
    }
  }
  return out;
}

/** The height of the fresh water's surface at (x, z), or null where there is none. */
export function waterAt(x, z) {
  const plan = planAt(x, z);
  if (!plan) return null;
  const C = plan.cells;
  const i = Math.floor((x - C.x0) / BUCKET), j = Math.floor((z - C.z0) / BUCKET);
  if (i < 0 || j < 0 || i >= C.nx || j >= C.nz) return null;
  const list = C.list[j * C.nx + i];
  if (!list) return null;
  let best = null;
  for (const it of list) {
    let y = null;
    if (it.A) {
      if (x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1) continue;
      const { t, u, raw } = against(it, x, z);
      // (beside the segment only, as the water is drawn: off its ends the next is in charge, or the water stops,
      // at the lip or the spring)
      if (raw < -0.1 || raw > (it.B.lip ? 1 : 1.1)) continue;
      const ext = u < 0 ? lerp(it.A.extL, it.B.extL, t) : lerp(it.A.extR, it.B.extR, t);
      if (Math.abs(u) < ext) y = lerp(it.A.y, it.B.y, t);
    } else if (Math.hypot(x - it.x, z - it.z) < it.r) y = it.y;
    if (y !== null && (best === null || y > best)) best = y;
  }
  return best;
}
