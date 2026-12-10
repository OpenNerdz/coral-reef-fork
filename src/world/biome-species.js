// The trees that give the islands their characters (biome.js), built like the rest of the jungle's
// (jungle-species.js, jungle-geo.js: one atlas, one material) and in the same worker:
//
//   bamboo     a clump of tall jointed culms, rising nearly straight and arching over at the top under plumes of
//              narrow leaves on short side branches; old culms yellowed, the odd dead one, papery sheaths and
//              new shoots at the foot
//   mangrove   a short trunk held up on arching prop roots that run down into the mud, stained dark where the
//              tide comes up them, aerial roots dropping from the limbs, a dense glossy crown
//   windtree   a dry-country tree shaped by the trade wind: a gnarled trunk leaning downwind, its limbs and a flat
//              crown streaming the same way, bare dead twigs on the windward side
//   cloudtree  the stunted, crooked tree of the cloud forest: thick moss on every limb, beards of lichen hanging
//              off them, epiphytes crowding the forks, a small dark crown
//
// Every shape's local +x is downwind: the planting (biome-plant.js) turns each to the wind. No three.js here.
import { GB, V3, REG, LEAF, tube, frond, spray, stalk, rosette, clump, randDir } from './jungle-geo.js';
import { mulberry32 } from './jungle-atlas.js';

const TAU = Math.PI * 2;
const v3 = (x, y, z) => new V3(x, y, z);
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const twigsFor = (r, flat, len, layers) => Math.max(4, Math.round((layers * 4 * Math.PI * r * r * (0.55 + 0.45 * flat)) / (0.5 * len * len)));

// ---------------------------------------------------------------- bamboo

/**
 * A clump of bamboo (v 0: the big one, 1: smaller and looser). Each culm is a tube textured with its nodes
 * (jungle-atlas.js paintCulm): it rises from the clump's foot leaning out a little and bows over in its top
 * third. From the nodes of the upper half short branches stand out on alternate sides, each holding a few
 * twigs of long narrow leaves (bambooLeaf) that hang from it, so the foliage is a plume along each arching
 * culm and the lower culms stand bare.
 */
export function bamboo(v, lod) {
  const rnd = mulberry32(151 + v * 11), gb = new GB(), lr = mulberry32(157 + v * 5 + lod * 101);
  const H = v ? 12.5 : 15, n = v ? 26 : 38, foot = v ? 0.85 : 1.1;
  // every culm's measure, the same at both levels of detail
  const culms = [];
  for (let k = 0; k < n; k++) {
    const a = rnd() * TAU, d = foot * Math.sqrt(rnd()), rim = d / foot;
    const age = rnd(), dead = k < 2 && rnd() < 0.7;
    culms.push({
      x0: Math.cos(a) * d, z0: Math.sin(a) * d,
      // outward, from the middle of the clump (with a twist of its own)
      a: a + (rnd() - 0.5) * 0.7,
      h: H * (dead ? 0.35 + 0.3 * rnd() : 0.68 + 0.38 * rnd()) * (1 - 0.15 * rim),
      out: (1.2 + 4.4 * rim * rim + 1.2 * rnd()) * (dead ? 1.6 : 1), sag: 0.4 + 1.6 * rnd() * rim,
      r0: (0.07 + 0.035 * rnd()) * (1 - 0.25 * rim), age, dead,
      // young culms bright, old ones yellowed and greyed, the dead straw brown
      col: dead ? [1.6, 1.05, 1.0] : age < 0.25 ? [0.92, 1.1, 0.86] : age > 0.8 ? [1.32, 1.16, 0.72] : [1.0 + 0.1 * age, 1.0, 0.92],
    });
  }
  const at = (c, t) => {
    const lean = c.out * (0.1 * t + 0.9 * Math.pow(t, 2.5));
    return { x: c.x0 + Math.cos(c.a) * lean, y: c.h * t - c.sag * t * t * t, z: c.z0 + Math.sin(c.a) * lean };
  };
  const segs = lod ? 5 : 12, sides = lod ? 3 : 6;
  for (const c of culms) {
    const sway = 1.3 * (c.h / H);
    const path = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, p = at(c, t);
      path.push({ ...p, y: s ? p.y : -0.3, r: c.r0 * (1 - 0.55 * t), bend: sway * t * t });
    }
    // (four internodes to a tile of the culm's texture: a node every 0.4 m or so on the big clump)
    tube(gb, path, sides, REG.culm, 1.6, c.col, { ao: (p) => 0.55 + 0.45 * smooth(0, 3, p.y) });
    if (c.dead) {
      // snapped off, a ragged top and nothing else
      continue;
    }
    // a papery sheath peeling off a low node, and a twig or two of dead leaves caught round it
    if (!lod && rnd() < 0.7) {
      const p = at(c, 0.03 + 0.05 * rnd());
      frond(gb, v3(p.x, p.y + 0.25, p.z), c.a + (rnd() - 0.5), 1.2, 0.45 + 0.2 * rnd(), 0.07, 2, 0.9, REG.deadFrond,
        { fold: 0.2, flat: true, bend0: 0, bendL: 0.05, flut: 0.02, ao0: 0.6, color: [1.1, 0.9, 0.7], thru: 0.3, kind: LEAF.single, age: 0.9 });
    }
    // branches from the nodes of the upper culm, on alternate sides, and their twigs of leaves
    const m = lod ? 6 : 13;
    for (let q = 0; q < m; q++) {
      const t = 0.42 + 0.58 * ((q + 0.3 + 0.4 * lr()) / m);
      const p = at(c, t), p2 = at(c, Math.min(1, t + 0.02));
      const along = v3(p2.x - p.x, p2.y - p.y, p2.z - p.z).normalize();
      const side = q % 2 ? 1 : -1, outA = c.a + side * (0.9 + 0.6 * lr());
      const dir = v3(Math.cos(outA), 0.35 + 0.4 * lr(), Math.sin(outA)).addScaledVector(along, 0.6).normalize();
      const L = (1.25 - 0.6 * t) * (0.7 + 0.5 * lr());
      const base = v3(p.x, p.y, p.z), end = base.clone().addScaledVector(dir, L);
      const bend = sway * t * t + 0.15;
      if (!lod) tube(gb, [{ x: base.x, y: base.y, z: base.z, r: 0.016, bend: sway * t * t }, { x: end.x, y: end.y, z: end.z, r: 0.006, bend }], 3, REG.culm, 1.6, c.col);
      // twigs hanging off the branch, longest at its end
      const twigs = lod ? 2 : 3;
      for (let w = 0; w < twigs; w++) {
        const f = lod ? 0.55 + 0.45 * w : 0.35 + 0.33 * w;
        const from = base.clone().lerp(end, f);
        const d = dir.clone();
        d.y -= 0.5 + 0.5 * lr();
        d.add(randDir(lr, new V3()).multiplyScalar(0.35)).normalize();
        const len = (lod ? 1.6 : 1.05) * (0.8 + 0.4 * lr()) * (0.7 + 0.5 * f);
        spray(gb, from, d, lr() * TAU, len, REG.bambooLeaf, {
          wid: 0.5, fold: 0.18, droop: 0.25 + 0.15 * lr(), flut: 0.12, bend: () => bend + 0.1,
          color: [0.86 + 0.14 * c.age, 0.95, 0.8], ao: () => 0.6 + 0.4 * t, kind: LEAF.card, flip: lr() < 0.5,
        });
      }
    }
    // the culm's tip: a last plume, hanging from the arch
    const tip = at(c, 1), tipD = v3(Math.cos(c.a), -0.6, Math.sin(c.a)).normalize();
    for (let w = 0; w < (lod ? 1 : 3); w++) {
      const d = tipD.clone().add(randDir(lr, new V3()).multiplyScalar(0.4)).normalize();
      spray(gb, v3(tip.x, tip.y, tip.z), d, lr() * TAU, (lod ? 1.7 : 1.2) * (0.8 + 0.4 * lr()), REG.bambooLeaf,
        { wid: 0.5, fold: 0.18, droop: 0.35, flut: 0.14, bend: () => sway + 0.15, color: [0.92, 0.98, 0.8], kind: LEAF.card });
    }
  }
  // this year's shoots, in their sheaths, pushing up round the foot
  if (!lod) for (let k = 0; k < 3; k++) {
    const a = rnd() * TAU, d = foot * (0.6 + 0.5 * rnd()), h = 0.5 + 1.1 * rnd();
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    tube(gb, [{ x, y: -0.1, z, r: 0.085, bend: 0 }, { x: x * 1.02, y: h * 0.6, z: z * 1.02, r: 0.06, bend: 0.02 }, { x: x * 1.04, y: h, z: z * 1.04, r: 0.012, bend: 0.04 }],
      5, REG.palmTrunk, 0.6, [1.35, 1.05, 0.72]);
  }
  return gb;
}

// ---------------------------------------------------------------- mangrove

/**
 * A mangrove (v: two builds). Its foot (y 0) is put at the water's surface where it stands in the shallows
 * (biome-plant.js), so the prop roots arch out from the trunk a metre or two above the water and run down
 * through it to 2.6 m below, into the mud: however deep the flat is there (to two metres), they reach it.
 */
export function mangrove(v, lod) {
  const rnd = mulberry32(131 + v * 7), gb = new GB(), lr = mulberry32(133 + v * 3 + lod * 17);
  const top = v ? 5.0 : 4.2, deep = -2.6;
  // (grey-brown, paler than the forest's bark)
  const bark = [1.55, 1.42, 1.3];
  // the tide's mark: dark, olive with algae and mud below the high-water line, pale and dry above it
  const tideAo = (p) => 0.5 + 0.5 * smooth(-0.3, 0.9, p.y);
  const tideMoss = (p) => 0.55 * (1 - smooth(-0.2, 0.8, p.y));
  const trunk = [{ x: 0, y: 0.5, z: 0, r: 0.13, bend: 0 }, { x: 0.1, y: 2.2, z: 0.05, r: 0.12, bend: 0.05 }, { x: 0.2, y: top, z: 0.1, r: 0.09, bend: 0.2 }];
  tube(gb, trunk, lod ? 4 : 7, REG.bark, 4, bark, { ao: tideAo, mossSide: tideMoss });
  // limbs out to the crown's clumps
  const clumps = [];
  const nl = v ? 6 : 5;
  for (let k = 0; k < nl; k++) {
    const a = (k / nl) * TAU + rnd() * 0.6, out = 1.4 + 1.3 * rnd(), y0 = top - 1.2 - 0.8 * rnd();
    const end = { x: Math.cos(a) * out, y: top + 0.6 + 1.0 * rnd(), z: Math.sin(a) * out };
    tube(gb, [{ x: 0.1, y: y0, z: 0.05, r: 0.08, bend: 0.1 }, { ...end, r: 0.035, bend: 0.3 }], lod ? 3 : 4, REG.bark, 3, bark);
    clumps.push({ c: v3(end.x, end.y + 0.3, end.z), r: 1.3 + 0.6 * rnd(), limb: end, a });
  }
  clumps.push({ c: v3(0.2, top + 1.4, 0.1), r: 1.8, limb: null, a: 0 });
  // Prop roots: from the trunk (and a few from the limbs), each a smooth arch that leaves the stem near level,
  // bows out and comes down to the water upright, then runs on down into the mud. Now and then one forks at its
  // shoulder and sends a second leg down beside the first.
  const roots = lod ? 9 : 22, steps = lod ? 4 : 9;
  const arch = (s, e, rise, r0, r1, sides) => {
    // a cubic from s (on the stem) to e (where it meets the water), leaving level and arriving upright
    const c1 = { x: s.x + (e.x - s.x) * 0.45, y: s.y + rise, z: s.z + (e.z - s.z) * 0.45 }, c2 = { x: e.x, y: e.y + (s.y - e.y) * 0.75 + rise * 0.5, z: e.z };
    const path = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
      path.push({ x: b0 * s.x + b1 * c1.x + b2 * c2.x + b3 * e.x, y: b0 * s.y + b1 * c1.y + b2 * c2.y + b3 * e.y, z: b0 * s.z + b1 * c1.z + b2 * c2.z + b3 * e.z, r: r0 + (r1 - r0) * t, bend: 0 });
    }
    path.push({ x: e.x * 1.01, y: -0.9, z: e.z * 1.01, r: r1, bend: 0 }, { x: e.x * 1.02, y: deep, z: e.z * 1.02, r: r1, bend: 0 });
    tube(gb, path, sides, REG.bark, 2.5, bark, { ao: tideAo, mossSide: tideMoss });
    return path;
  };
  for (let k = 0; k < roots; k++) {
    const a = (k / roots) * TAU + rnd() * 0.45, high = k % 5 === 4;
    const y0 = high ? top - 0.5 - 0.6 * rnd() : 0.7 + 1.6 * rnd(), out = (high ? 2.3 : 1.0) + 1.4 * rnd() + 0.25 * y0;
    const ca = Math.cos(a), sa = Math.sin(a), from = high ? 0.5 : 0.12;
    const s = { x: ca * from, y: y0, z: sa * from }, e = { x: ca * out, y: 0.15, z: sa * out };
    const path = arch(s, e, 0.2 + 0.35 * rnd(), high ? 0.04 : 0.05, 0.04, lod ? 3 : 5);
    if (!lod && rnd() < 0.4) {
      const sh = path[Math.round(steps * 0.45)], b = a + (rnd() < 0.5 ? -1 : 1) * (0.3 + 0.25 * rnd()), o2 = out * (0.85 + 0.25 * rnd());
      arch({ x: sh.x, y: sh.y, z: sh.z }, { x: Math.cos(b) * o2, y: 0.15, z: Math.sin(b) * o2 }, 0.1, 0.036, 0.034, 4);
    }
  }
  // aerial roots dropping straight from the limbs into the water
  if (!lod) for (const cl of clumps) {
    if (!cl.limb || rnd() < 0.4) continue;
    const p = cl.limb, f = 0.55 + 0.25 * rnd();
    tube(gb, [{ x: p.x * f, y: p.y - 0.4, z: p.z * f, r: 0.025, bend: 0.1 }, { x: p.x * f * 1.03, y: 0.5, z: p.z * f * 1.03, r: 0.03, bend: 0.02 }, { x: p.x * f * 1.04, y: deep, z: p.z * f * 1.04, r: 0.03, bend: 0 }],
      3, REG.bark, 3, bark, { ao: tideAo, mossSide: tideMoss });
  }
  // the crown: dense, rounded and glossy
  for (const cl of clumps) {
    const len = lod ? 1.35 : 0.9;
    clump(gb, lr, cl.c, cl.r, twigsFor(cl.r, 0.62, len, lod ? 1.4 : 2.1), {
      regions: [REG.bushS1, REG.bushS2], len: [len * 0.85, len * 1.15], flat: 0.62,
      ao: (p) => 0.42 + 0.33 * Math.min(1, p.distanceTo(cl.c) / cl.r) + 0.25 * smooth(top - 0.5, top + 2.5, p.y),
      bend: () => 0.28, color: () => [0.78, 0.94, 0.76], branchlets: lod ? 0 : 2, barkCol: bark, under: 0.35,
    });
  }
  // the long green seedlings hanging under the crown, ready to drop
  if (!lod) for (let k = 0; k < 14; k++) {
    const cl = clumps[k % clumps.length], d = randDir(lr);
    const p = cl.c.clone().add(v3(d.x * cl.r * 0.7, -cl.r * 0.55, d.z * cl.r * 0.7));
    stalk(gb, p, p.clone().add(v3(0.02, -0.32 - 0.18 * lr(), 0.02)), 0.012, [0.55, 0.75, 0.3], 0.3, 0.35);
  }
  return gb;
}

// ---------------------------------------------------------------- the wind-bent tree

/**
 * A tree of the dry grassland, cut by the trade wind (v: two builds). Its trunk leans downwind (+x) and
 * twists; two or three limbs run on from it almost level; its crown is a flat, wedge-shaped thatch lying
 * along them, thick on the lee side and thin to windward, where dead twigs stand bare.
 */
export function windtree(v, lod) {
  const rnd = mulberry32(611 + v * 23), gb = new GB(), lr = mulberry32(617 + v * 7 + lod * 59);
  const bark = [1.25, 1.12, 1.0];
  const H = v ? 7.2 : 5.6, lean = v ? 1.9 : 2.4;
  const nT = lod ? 4 : 9, trunk = [];
  for (let k = 0; k <= nT; k++) {
    const t = k / nT, y = k ? t * H * 0.55 : -0.3;
    trunk.push({ x: lean * Math.pow(t, 1.4), y, z: 0.35 * Math.sin(t * 3.2 + v), r: (v ? 0.3 : 0.26) * (1 - 0.4 * t) + (t < 0.1 ? (0.1 - t) * 1.2 : 0), bend: 0.08 * t * t });
  }
  tube(gb, trunk, lod ? 5 : 8, REG.bark, 4, bark, { ao: (p) => 0.6 + 0.4 * Math.min(1, p.y / 2), foot: { n: 4, amp: 0.4, h: 0.5, phase: v } });
  const top = trunk[nT];
  // the limbs, running on downwind and spreading a little across it
  const clumps = [];
  const nl = v ? 4 : 3;
  for (let k = 0; k < nl; k++) {
    const across = (k - (nl - 1) / 2) * (1.3 + 0.4 * rnd()), reach = 2.6 + 2.2 * rnd();
    const mid = { x: top.x + reach * 0.5, y: top.y + 0.5 + 0.5 * rnd(), z: top.z + across * 0.6, r: 0.1, bend: 0.2 };
    const end = { x: top.x + reach, y: top.y + 0.6 + 0.9 * rnd() - Math.abs(across) * 0.2, z: top.z + across, r: 0.04, bend: 0.4 };
    tube(gb, [{ ...top, r: 0.15, bend: 0.1 }, mid, end], lod ? 3 : 5, REG.bark, 4, bark);
    clumps.push({ c: v3(end.x - 0.3, end.y + 0.35, end.z), r: 1.6 + 0.5 * rnd() }, { c: v3(mid.x, mid.y + 0.45, mid.z), r: 1.2 + 0.3 * rnd() });
  }
  // over the trunk's top, a lower, thinner pad
  clumps.push({ c: v3(top.x + 0.4, top.y + 0.6, top.z), r: 1.3 });
  // to windward: dead twigs, stripped by the wind
  if (!lod) for (let k = 0; k < 6; k++) {
    const y = top.y * (0.55 + 0.45 * rnd()), f = y / top.y;
    const from = { x: top.x * f * 0.9, y, z: top.z * f, r: 0.035, bend: 0.05 };
    const L = 0.9 + 1.2 * rnd(), a = Math.PI + (rnd() - 0.5) * 1.6;
    tube(gb, [from, { x: from.x + Math.cos(a) * L, y: from.y + 0.3 + 0.4 * rnd(), z: from.z + Math.sin(a) * L, r: 0.01, bend: 0.12 }], 3, REG.bark, 3, [1.45, 1.4, 1.3]);
  }
  const crownC = v3(top.x + 2, top.y + 0.8, top.z);
  for (const cl of clumps) {
    const len = lod ? 1.3 : 0.85;
    clump(gb, lr, cl.c, cl.r, twigsFor(cl.r, 0.4, len, lod ? 1.3 : 1.8), {
      regions: [REG.sprayB2, REG.bushS1], len: [len * 0.85, len * 1.15], flat: 0.4, lift: 0.15, droop: 0.04,
      // the lee side thick and lit, the windward side thin and shaded
      ao: (p) => 0.48 + 0.28 * Math.min(1, p.distanceTo(cl.c) / cl.r) + 0.12 * smooth(-1, 2, p.x - crownC.x) + 0.15 * smooth(-0.5, 1, p.y - cl.c.y),
      bend: (p) => 0.18 + 0.06 * Math.max(0, p.y - top.y), color: (k, r) => (r() < 0.2 ? [1.25, 1.08, 0.6] : [1.08, 1.02, 0.7]), branchlets: lod ? 0 : 1, barkCol: bark, under: 0.3,
    });
  }
  return gb;
}

// ---------------------------------------------------------------- the cloud forest's tree

/**
 * The cloud forest's tree (v: two builds): short, crooked and many-stemmed, every limb in a sleeve of moss,
 * lichen hanging off them in beards, bromeliads and ferns in the forks, a low dark crown flattened by the wind.
 */
export function cloudtree(v, lod) {
  const rnd = mulberry32(661 + v * 19), gb = new GB(), lr = mulberry32(667 + v * 5 + lod * 43);
  const bark = [1.05, 1.0, 0.92];
  const H = v ? 8.5 : 6.5;
  // moss: thick on everything, thickest on the tops of limbs and low on the stems, in a patchwork
  const mossAll = (p, nx, nz) => {
    const patch = 0.5 + 0.5 * Math.sin(p.y * 2.3 + nx * 1.9 + nz * 2.7 + v) * Math.cos(p.y * 0.9 - nz * 1.4);
    return Math.min(1, 0.35 + 0.7 * patch * (0.6 + 0.4 * (1 - Math.min(1, p.y / H))));
  };
  const stems = v ? 3 : 2, tips = [];
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * TAU + rnd() * 0.8, lean = 0.9 + 1.4 * rnd(), h = H * (0.5 + 0.15 * rnd()), path = [];
    const nT = lod ? 3 : 7;
    for (let k = 0; k <= nT; k++) {
      const t = k / nT, kink = 0.45 * Math.sin(t * 5.5 + s * 2 + v);
      path.push({ x: Math.cos(a) * (0.15 + lean * t) + kink * Math.sin(a), y: k ? h * t : -0.3, z: Math.sin(a) * (0.15 + lean * t) - kink * Math.cos(a), r: (v ? 0.24 : 0.2) * (1 - 0.45 * t) + (t < 0.12 ? (0.12 - t) * 1.2 : 0), bend: 0.06 * t * t });
    }
    tube(gb, path, lod ? 4 : 7, REG.bark, 3.5, bark, { ao: (p) => 0.5 + 0.5 * Math.min(1, p.y / 3), mossSide: mossAll, moss: 1 });
    const top = path[nT];
    // crooked limbs off the top of each stem
    for (let k = 0; k < 3; k++) {
      const b = a + (k - 1) * 1.1 + (rnd() - 0.5) * 0.6, L = 1.6 + 1.6 * rnd();
      const kneeP = { x: top.x + Math.cos(b) * L * 0.5, y: top.y + 0.7 + 0.5 * rnd(), z: top.z + Math.sin(b) * L * 0.5, r: 0.09, bend: 0.12 };
      const end = { x: top.x + Math.cos(b + 0.4) * L, y: top.y + 1.1 + 1.0 * rnd(), z: top.z + Math.sin(b + 0.4) * L, r: 0.04, bend: 0.25 };
      tube(gb, [{ ...top, r: top.r * 0.8 }, kneeP, end], lod ? 3 : 5, REG.bark, 3, bark, { mossSide: mossAll, moss: 1 });
      tips.push({ c: v3(end.x, end.y + 0.25, end.z), knee: v3(kneeP.x, kneeP.y, kneeP.z), r: 1.15 + 0.5 * rnd() });
    }
  }
  // the crown: low, dense, dark, flat on top
  for (const cl of tips) {
    const len = lod ? 1.2 : 0.8;
    clump(gb, lr, cl.c, cl.r, twigsFor(cl.r, 0.5, len, lod ? 1.4 : 2.0), {
      regions: [REG.bushS1, REG.sprayA2], len: [len * 0.85, len * 1.15], flat: 0.5, lift: 0.25,
      ao: (p) => 0.4 + 0.35 * Math.min(1, p.distanceTo(cl.c) / cl.r) + 0.2 * smooth(-0.5, 1, p.y - cl.c.y),
      bend: () => 0.2, color: (k, r) => (r() < 0.1 ? [1.3, 0.85, 0.55] : [0.74, 0.9, 0.78]), branchlets: 0, under: 0.4,
    });
  }
  if (!lod) {
    // beards of lichen hanging off the limbs, pale grey-green
    for (const cl of tips) for (let k = 0; k < 4; k++) {
      const p = cl.knee.clone().lerp(cl.c, lr() * 0.8).add(v3((lr() - 0.5) * 0.3, -0.05, (lr() - 0.5) * 0.3));
      frond(gb, p, lr() * TAU, -1.5, 0.5 + 0.8 * lr(), 0.07 + 0.04 * lr(), 3, 0.05, REG.needles,
        { fold: 0, flat: true, bend0: 0.2, bendL: 0.25, flut: 0.05, ao0: 0.85, color: [1.45, 1.55, 1.3], thru: 0.4, kind: LEAF.strip, nUp: 0.1 });
    }
    // bromeliads and ferns in the forks
    const re = mulberry32(671 + v);
    for (const cl of tips) if (re() < 0.7) rosette(gb, re, cl.knee.clone().add(v3(0, 0.12, 0)), 0.45 + re() * 0.2, 0.15, 7);
  }
  return gb;
}
