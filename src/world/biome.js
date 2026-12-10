// The character of each island, so one is not the next: its biome, dealt from the seed, and on the high islands
// the country you climb through from the beach to the top. Everything that grows or colours the ground asks
// here (trees-place.js, ground-plan.js, island.js), and so does the chart (landTint), so what you see from the
// boat, on foot and on the chart is the same island.
//
//   rainforest  today's forest: a tall closed canopy, giants and banyans, ferns and gingers under it
//   palm        a coconut grove: palms over grass, open and light, sandy soil
//   bamboo      dense stands of tall bamboo, clear ground between them under a litter of their leaves
//   scrub       dry grassland: tall straw-coloured grass, wind-bent trees alone or in thickets, red earth
//   mangrove    mangroves standing in the shallows on their prop roots round the sheltered side, mud for sand
//   volcanic    black sand, dark rock, hardy plants low down, a bare mountain of cinders above them and
//               tongues of young lava down to the sea
//   home, sandbank  as they always were
//
// A high island has zones: lowland forest, then (rainforest) a band of mossy, stunted cloud forest and tree
// ferns, then open grass, low shrubs and rock to the top; (volcanic) a thin hardy wood, fern and grass slopes,
// then bare cinders. The bands climb the valleys and drop on the ridges, and the valleys are lusher.
import { SEED } from '../core/config.js';
import { rng, smooth, clamp } from '../core/noise.js';
import { ISLANDS } from './archipelago.js';
import { heightAt } from './isle-shape.js';
import { natural } from './carve.js';
import { wetAt } from './streams-plan.js';
import { keepClear } from './landmarks-plan.js';

const TAU = Math.PI * 2;
/** The trade wind blows toward here (ground-material.js WIND): the lee shore faces it, the windward one away. */
export const TRADE = (() => { const l = Math.hypot(0.9, 0.42); return { x: 0.9 / l, z: 0.42 / l }; })();

/** ?biomes=0 puts every island back in the one forest it had before (for measuring what the variety costs). */
export const BIOMES_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('biomes') !== '0';

export const BIOMES = ['rainforest', 'palm', 'bamboo', 'scrub', 'mangrove', 'volcanic'];

// ---------------------------------------------------------------- which island is which
/**
 * Dealt from the seed like cards, so a world never has two big islands alike until it has more than there are
 * kinds. The first big low island (the nearest, usually) is always rainforest: the forest everyone knows is
 * always somewhere to be found.
 */
const DEALT = (() => {
  const r = rng(((SEED >>> 0) * 7717 + 31) >>> 0);
  const deck = (cards) => { const d = cards.slice(); for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; };
  // the big low islands after the first take the three strongest characters first; the cays the rest of them
  // and the palm groves, then palms, mangroves and scrub again
  const strong = deck(['bamboo', 'scrub', 'mangrove']);
  const low = strong.slice(), cay = [];
  // the mountains: one of each (a third and later ones, either)
  const high = [...deck(['volcanic', 'rainforest']), r() < 0.5 ? 'volcanic' : 'rainforest'];
  const jungles = ISLANDS.filter((i) => i.kind === 'jungle' && !i.high).length;
  for (let k = Math.max(0, jungles - 1); k < strong.length; k++) cay.push(strong[k]);
  cay.push('palm');
  const order = deck(cay).concat(deck(['palm', 'mangrove', 'scrub', 'palm', 'bamboo']));
  const out = new Map();
  let li = 0, hi = 0, ci = 0, first = true;
  for (const isle of ISLANDS) {
    let b;
    if (isle.kind === 'home') b = 'home';
    else if (isle.kind === 'sandbank') b = 'sandbank';
    else if (isle.high) b = high[Math.min(hi++, high.length - 1)];
    else if (isle.kind === 'jungle') { b = first ? 'rainforest' : low[li++ % low.length]; first = false; }
    else b = order[ci++ % order.length];
    out.set(isle.id, b);
  }
  return out;
})();

/** The island's biome (see the top of this file). */
export function biomeOf(isle) {
  if (!BIOMES_ON) return isle.kind === 'home' || isle.kind === 'sandbank' ? isle.kind : 'rainforest';
  return DEALT.get(isle.id) ?? 'rainforest';
}

/** Whether the island is wooded (has a biome of its own to show). */
export const wooded = (isle) => isle.kind === 'jungle' || isle.kind === 'cay';

/**
 * Whether its woods stand in undergrowth (jungle.js draws bushes at the trees' feet far off): not a palm grove
 * over grass, not the clear floor of a bamboo forest, not the grassland.
 */
export const underwood = (isle) => !['palm', 'bamboo', 'scrub'].includes(biomeOf(isle));

// ---------------------------------------------------------------- the mangrove shore
/**
 * The stretch of shore mangroves hold, as bearings round the island: { from, span } (span 0: none). On most
 * islands a stretch or none, as the planting always drew it (the same draws, trees-place.js); on a mangrove
 * island, a long sweep of the sheltered side, centred on the lee of the trade wind.
 */
const arcs = new Map();
export function mangroveArc(isle) {
  let m = arcs.get(isle.id);
  if (m) return m;
  // (exactly the planting's own first draws: trees-place.js keeps its sequence)
  const r = rng(7919 + (isle.seed ?? 0) * 131 + (isle.id ?? 0) * 17);
  if (isle.kind === 'sandbank') r();
  const from = r() * TAU, span = isle.kind === 'jungle' ? (r() < 0.75 ? r.range(0.5, 1.2) : 0) : isle.kind === 'cay' ? (r() < 0.35 ? r.range(0.4, 0.8) : 0) : 0;
  m = { from, span };
  if (biomeOf(isle) === 'mangrove') {
    const q = rng((isle.seed ?? 0) * 977 + 5);
    const lee = Math.atan2(TRADE.z, TRADE.x) + q.range(-0.6, 0.6);
    m.span = q.range(2.4, 3.6);
    m.from = lee - m.span / 2;
  } else if (biomeOf(isle) === 'scrub' || biomeOf(isle) === 'volcanic') m.span = 0;
  arcs.set(isle.id, m);
  return m;
}
/** 0..1: how far into the mangrove stretch bearing a is (soft at its two ends). */
export function mangroveAt(a, isle) {
  const m = mangroveArc(isle);
  if (!m.span) return 0;
  const d = ((a - m.from) % TAU + TAU) % TAU;
  if (d > m.span) return 0;
  const end = Math.min(d, m.span - d);
  return smooth(0, Math.min(0.18, m.span * 0.25), end);
}

// ---------------------------------------------------------------- the lie of the land on a high island
/**
 * How much of a hollow or a crest the ground is, from the island's chart (isle-shape.js highAt): the chart
 * blurred over thirty and seventy metres, less itself. Positive in a valley, negative on a ridge, in metres.
 */
function relief(isle) {
  if (isle.relief) return isle.relief;
  natural(() => heightAt(isle.x, isle.z, isle));
  const g = isle.chart, n = g.n, D = g.data;
  const blur = (src, r) => {
    const tmp = new Float32Array(n * n), out = new Float32Array(n * n), w = 2 * r + 1;
    for (let j = 0; j < n; j++) {
      let acc = 0;
      const row = j * n;
      for (let i = -r; i <= r; i++) acc += src[row + Math.min(n - 1, Math.max(0, i))];
      for (let i = 0; i < n; i++) { tmp[row + i] = acc / w; acc += src[row + Math.min(n - 1, i + r + 1)] - src[row + Math.max(0, i - r)]; }
    }
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += tmp[Math.min(n - 1, Math.max(0, j)) * n + i];
      for (let j = 0; j < n; j++) { out[j * n + i] = acc / w; acc += tmp[Math.min(n - 1, j + r + 1) * n + i] - tmp[Math.max(0, j - r) * n + i]; }
    }
    return out;
  };
  const step = (g.x1 ?? 0) || 3.5;
  const a = blur(blur(D, Math.round(15 / step)), Math.round(15 / step)), b = blur(blur(D, Math.round(35 / step)), Math.round(35 / step));
  const lie = new Float32Array(n * n);
  let peak = 0;
  for (let k = 0; k < n * n; k++) { lie[k] = 0.55 * (a[k] - D[k]) + 0.45 * (b[k] - D[k]); peak = Math.max(peak, D[k]); }
  isle.relief = { lie, broad: b, peak, n, x0: g.x0, z0: g.z0, step };
  return isle.relief;
}
/** A field on the chart's grid, at (x, z), bilinear. */
function sample(R, F, x, z) {
  const fx = Math.min(R.n - 1.001, Math.max(0, (x - R.x0) / R.step)), fz = Math.min(R.n - 1.001, Math.max(0, (z - R.z0) / R.step));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, q = j * R.n + i;
  return (F[q] * (1 - u) + F[q + 1] * u) * (1 - v) + (F[q + R.n] * (1 - u) + F[q + R.n + 1] * u) * v;
}

/**
 * A volcano's young lava: two or three tongues of black clinker from high on the mountain down to the sea,
 * each run downhill over the broad slope of the island's chart (so it does not drop into every gully), kept
 * off the streams and off whatever stands on the island (a cave, a landmark). Nothing grows on it but grass and
 * sedge in its cracks. A raster on the chart's grid, 0..1, or null.
 */
function lava(isle) {
  if (isle.lava !== undefined) return isle.lava;
  isle.lava = null;
  if (!isle.high || biomeOf(isle) !== 'volcanic') return null;
  const R = relief(isle), D = isle.chart.data, B = R.broad, Lie = R.lie, h = R.step, n = R.n;
  // the top of the mountain (not always over the island's middle)
  let top = 0;
  for (let k = 1; k < n * n; k++) if (D[k] > D[top]) top = k;
  const px = R.x0 + (top % n) * h, pz = R.z0 + Math.floor(top / n) * h;
  const grad = (F, x, z, g) => { g[0] = sample(R, F, x + h, z) - sample(R, F, x - h, z); g[1] = sample(R, F, x, z + h) - sample(R, F, x, z - h); return Math.hypot(g[0], g[1]) || 1; };
  const r = rng((isle.seed ?? 0) * 613 + 29), gs = [0, 0], gl = [0, 0];
  const want = r() < 0.5 ? 2 : 3, lines = [], starts = [], o0 = r() * TAU;
  for (let t = 0; t < 24 && lines.length < want; t++) {
    const b0 = o0 + t * 2.39996;
    if (starts.some((s) => Math.abs(((b0 - s + Math.PI) % TAU + TAU) % TAU - Math.PI) < 1.1)) continue;
    // from where the bearing comes down off the bare top
    let x = px, z = pz, d = 0;
    while (d < isle.r && sample(R, D, x, z) > 0.6 * R.peak) { d += 4; x = px + Math.cos(b0) * d; z = pz + Math.sin(b0) * d; }
    // then down the broad slope, keeping to the spurs between the gullies (where the streams run)
    let dx = Math.cos(b0), dz = Math.sin(b0), ok = false;
    const pts = [];
    for (let k = 0; k < 400; k++) {
      pts.push(x, z);
      if (sample(R, D, x, z) < 0.4) { ok = true; break; }
      if (wetAt(x, z) > 0.08 || keepClear(isle, x, z, 12)) break;
      const a = grad(B, x, z, gs), b = grad(Lie, x, z, gl), ox = x - px, oz = z - pz, ol = Math.hypot(ox, oz) || 1;
      dx = dx * 0.75 - (gs[0] / a) * 0.15 - (gl[0] / b) * 0.1 + (ox / ol) * 0.08; dz = dz * 0.75 - (gs[1] / a) * 0.15 - (gl[1] / b) * 0.1 + (oz / ol) * 0.08;
      const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
      x += dx * 3; z += dz * 3;
    }
    if (!ok || pts.length < 30) continue;
    lines.push(pts); starts.push(b0);
  }
  if (!lines.length) return null;
  // laid on the grid: narrow at the top, spreading as it comes down, its edges lobed
  const F = new Float32Array(n * n);
  for (const L of lines) {
    const m = L.length / 2, o = r() * 10;
    for (let k = 0; k < m; k++) {
      const x = L[k * 2], z = L[k * 2 + 1], f = k / m;
      const half = 4 + 14 * f + 3.5 * Math.sin(k * 0.41 + o) * Math.sin(k * 0.13 + o * 2), reach = half + 3;
      const i0 = Math.max(0, Math.floor((x - reach - R.x0) / h)), i1 = Math.min(n - 1, Math.ceil((x + reach - R.x0) / h));
      const j0 = Math.max(0, Math.floor((z - reach - R.z0) / h)), j1 = Math.min(n - 1, Math.ceil((z + reach - R.z0) / h));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = R.x0 + i * h, cz = R.z0 + j * h, q = j * n + i;
        let v = smooth(half + 3, half - 3, Math.hypot(cx - x, cz - z)) * smooth(0, 4, f * m);
        if (v <= F[q]) continue;
        v *= 1 - smooth(0, 0.1, wetAt(cx, cz));
        if (v > F[q] && !keepClear(isle, cx, cz, 4)) F[q] = v;
      }
    }
  }
  isle.lava = { F, lines: lines.length };
  return isle.lava;
}
/** 0..1: on a volcano's young lava (lava above). */
export function lavaAt(x, z, isle) {
  const L = lava(isle);
  return L ? sample(isle.relief, L.F, x, z) : 0;
}
function lieAt(isle, x, z) {
  const R = relief(isle);
  return sample(R, R.lie, x, z);
}

/**
 * The zone at a point of an island, at ground height y. Every field 0..1:
 *   up      how far up the mountain (y over its peak; 0 on a low island)
 *   valley  in a hollow or a gully (1) .. on a ridge or a crest (0); 0.5 on an even slope
 *   forest  how much forest the ground holds here (1 the lowland's, less up the mountain)
 *   cloud   in the cloud forest's band (mossy, stunted trees, tree ferns)
 *   open    open hillside: grass, fern, low shrubs
 *   bare    bare ground: rock and cinders (volcanic), the rocky top of a mountain
 * Returns one shared object: copy what you keep.
 */
const Z = { up: 0, valley: 0.5, forest: 1, cloud: 0, open: 0, bare: 0 };
export function zoneAt(x, z, isle, y) {
  Z.up = 0; Z.valley = 0.5; Z.forest = 1; Z.cloud = 0; Z.open = 0; Z.bare = 0;
  if (!isle.high || !BIOMES_ON) return Z;
  const lie = lieAt(isle, x, z), peak = isle.relief.peak;
  Z.up = clamp(y / Math.max(20, peak));
  Z.valley = clamp(0.5 + lie / 14);
  // the bands' edges wander, climb the gullies and come down the ridges
  const jit = 0.035 * Math.sin(x * 0.031 + z * 0.017 + isle.seed) + 0.03 * Math.sin(z * 0.043 - x * 0.023);
  const u = Z.up - 0.16 * (Z.valley - 0.5) + jit;
  if (biomeOf(isle) === 'volcanic') {
    Z.open = smooth(0.2, 0.34, u);
    Z.bare = Math.max(smooth(0.42, 0.56, u), lavaAt(x, z, isle));
    Z.forest = (1 - Z.open * 0.8) * (1 - Z.bare);
  } else {
    Z.cloud = smooth(0.3, 0.38, u) * (1 - smooth(0.62, 0.7, u));
    Z.open = smooth(0.62, 0.72, u);
    Z.bare = smooth(0.82, 0.92, u) * smooth(0.55, 0.3, Z.valley);
    Z.forest = 1 - Z.open * 0.92;
  }
  return Z;
}

// ---------------------------------------------------------------- what the ground looks like
/**
 * Each biome's ground, as sRGB colours (island.js, through biome-ground.js): sand (dry, two shades), the wet band,
 * the reef flat's sand under water, the soil and the leaf mat under the trees, the grass of open ground and the
 * colour a stretch of floor takes far off (when its plants are no longer drawn), the bare earth, and how much
 * of the floor is grass (`grass`), bare (`earth`), and how dark its rock is (`rock`).
 */
// (rainforest: exactly the colours the ground always had, island.js)
export const LOOKS = {
  rainforest: {
    sand: ['#dccfb2', '#efe6d0'], wet: ['#c3b28b', '#d2c3a0'], flat: '#d8cfb2', shell: 1,
    soil: ['#2b2419', '#433727'], leaves: ['#6b5230', '#8a6c3a', '#4f4a26'], mat: ['#3f3123', '#6a553b'], grass: ['#3f5a20', '#5f7a2e'], far: ['#1f3a14', '#35561f'],
    earth: ['#4d3d2b', '#6b5840'], open: ['#4f6b28', '#7d8f3c'], bare: ['#5d5a52', '#7a766c'], grassy: 0, earthy: 0, rock: 1,
  },
  palm: {
    sand: ['#e2d6ba', '#f3ecd8'], wet: ['#c7b68f', '#d6c8a4'], flat: '#dad2b6', shell: 1,
    soil: ['#4a3c2a', '#63513a'], leaves: ['#7a6444', '#957a50', '#5e5c30'], mat: ['#5a4a33', '#86704e'], grass: ['#4f6a26', '#6c8634'], far: ['#3f5a24', '#56722c'],
    earth: ['#8c7a58', '#a89674'], open: ['#4f6b28', '#7d8f3c'], bare: ['#5d5a52', '#7a766c'], grassy: 0.8, earthy: 0.12, rock: 1,
  },
  bamboo: {
    sand: ['#dccfb2', '#efe6d0'], wet: ['#c3b28b', '#d2c3a0'], flat: '#d8cfb2', shell: 1,
    soil: ['#3a2f1f', '#54452e'], leaves: ['#8c7448', '#ab9160', '#76683a'], mat: ['#77623e', '#a88f5e'], grass: ['#47621f', '#62802e'], far: ['#4a4a22', '#62602e'],
    earth: ['#5a4632', '#75604a'], open: ['#4f6b28', '#7d8f3c'], bare: ['#5d5a52', '#7a766c'], grassy: 0, earthy: 0, rock: 1,
  },
  scrub: {
    sand: ['#e0cfae', '#efe2c6'], wet: ['#c8b088', '#d6c29c'], flat: '#dacfb0', shell: 0.8,
    soil: ['#6a3c26', '#845036'], leaves: ['#86643a', '#a07c48', '#76683a'], mat: ['#6e4c30', '#906c46'], grass: ['#8e7a40', '#b09858'], far: ['#866e3a', '#a08848'],
    earth: ['#8a4a2c', '#a8623e'], open: ['#8e7a40', '#b09858'], bare: ['#7a5a44', '#94765c'], grassy: 0.85, earthy: 0.45, rock: 1.05,
  },
  mangrove: {
    sand: ['#d8cbad', '#ebe1c9'], wet: ['#bfae88', '#cfc09c'], flat: '#d4cbad', shell: 0.8,
    soil: ['#261f15', '#3b3020'], leaves: ['#5f4a2c', '#7c6236', '#4a4626'], mat: ['#33281c', '#584631'], grass: ['#3c5720', '#58742c'], far: ['#2c4c1c', '#467030'],
    earth: ['#4a3c2c', '#605040'], open: ['#4f6b28', '#7d8f3c'], bare: ['#5d5a52', '#7a766c'], grassy: 0, earthy: 0, rock: 1,
  },
  volcanic: {
    sand: ['#353331', '#48443f'], wet: ['#201f1d', '#2b2926'], flat: '#3e3b37', shell: 0.15,
    soil: ['#25221f', '#36312b'], leaves: ['#4a4130', '#61563c', '#3c4024'], mat: ['#2e2924', '#4f4433'], grass: ['#4a5a2a', '#66723a'], far: ['#33481f', '#4a5e2c'],
    earth: ['#2c2927', '#463a32'], open: ['#5c5a32', '#7e7846'], bare: ['#232222', '#3b3836'], grassy: 0.3, earthy: 0.4, rock: 0.42,
  },
};
LOOKS.home = LOOKS.rainforest;
LOOKS.sandbank = LOOKS.rainforest;
/** Mud, where the mangroves stand: on the shore, and under the water out over the flat. */
export const MUD = { dry: ['#43392c', '#54493a'], wet: '#2c271f', flat: '#4e4636' };
/** The cloud forest's floor of moss, and the red scoria in the volcano's cinders. */
export const HIGH = { moss: ['#2f4a1c', '#4a6a28'], scoria: '#5e3626' };

export const lookOf = (isle) => LOOKS[biomeOf(isle)] ?? LOOKS.rainforest;

/**
 * Per vertex of the ground (island.js aLand): (mud, cloud, open, bare) at a point s metres in from the waterline
 * (negative out at sea), beach w wide, at height y, on a bearing m into a mangrove stretch (mangroveAt).
 */
export function groundLook(x, z, isle, y, s, w, m, out, o) {
  // mud: up the shore to the top of the beach and out over the flat, where the mangroves stand
  out[o] = m && m * smooth(-30, -18, s) * (1 - smooth(w + 1, w + 6, s));
  if (isle.high && s > w - 2) {
    const q = zoneAt(x, z, isle, y);
    out[o + 1] = q.cloud; out[o + 2] = q.open; out[o + 3] = q.bare;
  } else { out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; }
}

// ---------------------------------------------------------------- the chart
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const HX = new Map();
const rgb = (h) => { let c = HX.get(h); if (!c) HX.set(h, (c = hex(h))); return c; };
const blend = (out, h, k) => { const c = rgb(h); out[0] += (c[0] - out[0]) * k; out[1] += (c[1] - out[1]) * k; out[2] += (c[2] - out[2]) * k; };
/** The chart's land: how an island's ground looks from above (its far colour), each biome its own. */
const CHART = {
  rainforest: '#2f5a24', palm: '#6f8f3c', bamboo: '#7f8a36', scrub: '#b39a58', mangrove: '#2c4a26', volcanic: '#4a4c3c', home: '#5f8a38', sandbank: '#5f8a38',
};

/**
 * The colour of the land at (x, z), ground height y, on `isle`, for the chart: [r, g, b] 0..255, the island's
 * character as seen from the air, with its beaches (pale, black or mud), its zones and its bare tops.
 */
export function landTint(x, z, y, isle) {
  const out = [0, 0, 0];
  if (!isle) return [98, 158, 74];
  const b = biomeOf(isle), L = LOOKS[b] ?? LOOKS.rainforest;
  const dx = x - isle.x, dz = z - isle.z, a = Math.atan2(dz, dx);
  const c = rgb(CHART[b] ?? CHART.rainforest);
  out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
  // beaches: low ground near the sea
  const sandy = 1 - smooth(0.9, 1.9, y);
  if (sandy > 0) blend(out, L.sand[0], sandy * 0.9);
  const mud = mangroveAt(a, isle) * (1 - smooth(1.2, 2.6, y));
  if (mud > 0) blend(out, '#3c4a2c', mud * 0.85);
  if (isle.high) {
    const q = zoneAt(x, z, isle, y);
    if (q.cloud) blend(out, '#264a26', q.cloud * 0.8);
    if (q.open) blend(out, b === 'volcanic' ? '#4f5134' : '#7c8a48', q.open * 0.9);
    if (q.bare) blend(out, b === 'volcanic' ? '#3b3532' : '#8c877a', q.bare * 0.9);
    if (b !== 'volcanic') blend(out, '#3c6a2c', (q.valley - 0.5) * 0.6 * (1 - q.open));
  } else if (b === 'scrub') {
    // thickets in the hollows: darker
    blend(out, '#6a6a34', clamp(0.5 + 0.5 * Math.sin(x * 0.05 + z * 0.037) * Math.sin(z * 0.045 - x * 0.02)) * 0.4);
  }
  return [Math.round(out[0]), Math.round(out[1]), Math.round(out[2])];
}
