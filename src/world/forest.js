// The island's vegetation, in the layers a real Maldivian island has: a low hedge of sea lettuce and beach
// heliotrope at the top of the beach, screw pines, a continuous rounded canopy of broadleaf trees behind, and
// coconut palms leaning out over the sand toward the light or standing high above the canopy.
// A few shapes of each kind are instanced many times (one draw each); far islets get cheaper shapes merged
// into one mesh. Everything also leaves a list of shadow casters for the beach.
import * as THREE from 'three/webgpu';
import { rng, smooth } from '../core/noise.js';
import { SUN_DIR } from '../core/config.js';
import { PlantBuilder, REGION, plantMaterial, lin } from './foliage.js';
import { coastline, beachWidth, placeAt } from './isle-shape.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

function randomDir(r) {
  const z = r.range(-1, 1), a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
  return V(Math.cos(a) * s, z, Math.sin(a) * s);
}

/**
 * A coconut palm leaning toward +x: a ringed trunk that leans at the foot and curves up toward the light,
 * a crown of arching fronds with drooping leaflets, a few hanging dead fronds and bunches of nuts.
 */
function palm(seed, { height, lean, curve = 0.6, fronds = 24, dead = 1, nuts = 8, k = 7, sides = 7, segs = 12 }) {
  const r = rng(seed);
  const B = new PlantBuilder();
  const pts = [V(0, -0.6, 0), V(0, 0, 0)];
  const p = V();
  const wob = r.range(-0.1, 0.1);
  const dl = height / segs;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const a = lean * (1 - curve * t);
    p.x += Math.sin(a) * dl;
    p.y += Math.cos(a) * dl;
    p.z += Math.sin(t * Math.PI * 1.4) * wob * dl;
    pts.push(p.clone());
  }
  const n = pts.length;
  B.tube(pts, (t) => 0.14 + 0.15 * Math.exp(-t * height / 0.75) + 0.025 * (1 - t), sides, lin('#b3a690'),
    (t) => [0, 0.8 + 0.2 * smooth(0, 0.12, t) - 0.2 * smooth(0.85, 1, t)], -2);
  const C = pts[n - 1].clone();
  const Tt = pts[n - 1].clone().sub(pts[n - 2]).normalize();
  // the fibrous boot where the fronds spring from
  B.lump(C.clone().addScaledVector(Tt, -0.1), V(0.27, 0.42, 0.27), lin('#6a5a3e'), 0.55, { detail: 0 });

  const crownLow = C.clone().addScaledVector(UP, -1.1);
  const frondTips = [];
  const total = fronds + dead;
  for (let f = 0; f < total; f++) {
    const isDead = f >= fronds;
    const age = isDead ? 1 : f / Math.max(1, fronds - 1);
    const phi = f * 2.39996 + r.range(-0.22, 0.22);
    const dir = V(Math.cos(phi), 0, Math.sin(phi));
    const elev = isDead ? r.range(-1.42, -1.12) : 1.0 - 1.6 * Math.pow(age, 0.85) + r.range(-0.12, 0.12);
    const L = isDead ? r.range(3.0, 4.0) : (2.7 + 2.5 * Math.sin(Math.min(1, 0.2 + age * 1.2) * Math.PI / 2)) * r.range(0.9, 1.08);
    const bendTotal = isDead ? 0.12 : 0.55 + 0.95 * age + r.range(-0.12, 0.12);
    const P = [];
    let q = C.clone().addScaledVector(dir, 0.14).addScaledVector(UP, 0.06);
    for (let i = 0; i <= k; i++) {
      P.push(q.clone());
      const t = (i + 0.5) / k;
      const ang = elev - bendTotal * Math.pow(t, 1.4);
      q = q.clone().addScaledVector(dir, (Math.cos(ang) * L) / k).addScaledVector(UP, (Math.sin(ang) * L) / k);
    }
    frondTips.push(P[k]);
    const leafLen = isDead ? 0.62 : 1.0 * r.range(0.9, 1.1);
    const droop0 = isDead ? 1.25 : 0.5 + 0.4 * age + r.range(-0.08, 0.08);
    const col = isDead
      ? lin('#7a5c3c').lerp(lin('#a6875a'), r())
      : lin('#4a7323').lerp(lin('#6a8e2c'), r()).lerp(lin('#97943a'), age * age * 0.3);
    const region = isDead ? REGION.dead : REGION.frond;
    const [u0, v0, du, dv] = region;
    for (const side of [-1, 1]) {
      const inner = [], outer = [], uin = [], uout = [], ns = [], sw = [], ao = [];
      for (let i = 0; i <= k; i++) {
        const t = i / k;
        const T = P[Math.min(k, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize();
        const S0 = V().crossVectors(T, UP);
        if (S0.lengthSq() < 1e-4) S0.crossVectors(dir, UP);
        S0.normalize();
        const N = V().crossVectors(S0, T).normalize(); // "up", square to the midrib
        const S = S0.clone().multiplyScalar(side);
        const droop = droop0 + 0.45 * t;
        const D = S.clone().multiplyScalar(Math.cos(droop)).addScaledVector(N, -Math.sin(droop));
        const len = leafLen * smooth(0.02, 0.2, t) * (1 - 0.62 * t * t);
        inner.push(P[i].clone().addScaledVector(S, 0.02));
        outer.push(P[i].clone().addScaledVector(D, len).addScaledVector(T, len * 0.3));
        const u = u0 + (0.01 + t * 0.98) * du;
        uin.push([u, v0 + dv * 0.003]);
        uout.push([u, v0 + dv * 0.995]);
        ns.push(P[i].clone().sub(crownLow).normalize().addScaledVector(UP, 0.3).normalize());
        sw.push(Math.pow(t, 1.4) * (isDead ? 0.35 : 0.75 + 0.45 * age));
        ao.push((0.5 + 0.5 * smooth(0, 0.5, t)) * (isDead ? 0.85 : 1 - 0.28 * age));
      }
      B.strip(inner, outer, uin, uout, ns, col, sw, ao);
    }
  }

  // bunches of nuts tucked under the crown
  const bunches = nuts > 0 ? 2 + (r() < 0.5 ? 1 : 0) : 0;
  const nutCols = [lin('#6d8a2a'), lin('#9c9a32'), lin('#c09232'), lin('#7a5532')];
  for (let b = 0; b < bunches; b++) {
    const psi = r() * Math.PI * 2;
    const col = r.pick(nutCols);
    const count = Math.max(2, Math.round(nuts / bunches + r.range(-1, 1)));
    for (let j = 0; j < count; j++) {
      const a = psi + r.range(-0.45, 0.45);
      const out = r.range(0.24, 0.42);
      const at = C.clone().add(V(Math.cos(a) * out, r.range(-0.62, -0.3), Math.sin(a) * out));
      const s = r.range(0.12, 0.15);
      B.lump(at, V(s, s * 1.1, s), col, 0.75, { detail: 0, aoBottom: 0.4 });
    }
  }
  return {
    builder: B,
    meta: { kind: 'palm', crown: C, radius: 4.2, trunk: pts.slice(1), tips: frondTips },
  };
}

/**
 * A broadleaf crown: overlapping lobes, each a dark solid core wrapped in leaf cards, on a short trunk.
 * Also used, smaller and paler, for sea lettuce and beach heliotrope.
 */
function crowned(seed, o) {
  const {
    height, spread, lobes, region, leaf, leafAlt, core, wood = lin('#5a4a3c'), cardSize, cards, detail = 1,
    trunk = true, limbs = true, base = 0.34, flat = 0.66,
  } = o;
  const r = rng(seed);
  const B = new PlantBuilder();
  const crownBase = height * base;
  const L = [];
  const R0 = spread * r.range(0.3, 0.35);
  L.push({ c: V(r.range(-0.3, 0.3), height - R0 * 0.82, r.range(-0.3, 0.3)), R: R0 });
  for (let i = 1; i < lobes; i++) {
    const a = (i / (lobes - 1)) * Math.PI * 2 + r.range(-0.4, 0.4);
    const R = spread * r.range(0.25, 0.32);
    const out = Math.max(0.2, spread * 0.5 - R * r.range(0.75, 1.0));
    const h = Math.max(R * flat, crownBase + R * 0.7 + Math.max(0, height - crownBase - R * 1.5) * r.range(0.05, 0.5));
    L.push({ c: V(Math.cos(a) * out, h, Math.sin(a) * out), R });
  }
  const centroid = L.reduce((acc, l) => acc.add(l.c), V()).multiplyScalar(1 / L.length);
  centroid.y -= spread * 0.12;
  if (trunk) {
    const fork = V(r.range(-0.3, 0.3), crownBase, r.range(-0.3, 0.3));
    const girth = Math.min(0.4, 0.08 + height * 0.028);
    B.tube([V(0, -0.4, 0), V(0, 0.5, 0), fork.clone().setY(crownBase * 0.6).multiplyScalar(0.7), fork], (t) => girth * (1.15 - 0.45 * t), 6, wood, (t) => [0, 0.5 + 0.15 * t]);
    if (limbs) {
      for (const l of L.slice(1)) {
        const end = l.c.clone().lerp(fork, 0.25);
        const mid = fork.clone().lerp(end, 0.5).add(V(0, 0.4, 0));
        B.tube([fork, mid, end], (t) => girth * (0.55 - 0.3 * t), 4, wood, () => [0.05, 0.4]);
      }
    }
  }
  L.forEach((l, i) => {
    B.lump(l.c, V(l.R * 0.7, l.R * 0.62, l.R * 0.7), core, 0.6, { detail, normalFrom: centroid, aoBottom: 0.55, leafy: region, rough: 0.12, seed: seed + i });
  });
  const top = height;
  for (const l of L) {
    // enough cards to wrap the lobe about twice over, whatever its size
    const n = Math.round(cards * (l.R / cardSize) ** 2);
    for (let i = 0; i < n; i++) {
      const d = randomDir(r);
      d.y = d.y * 0.8 + 0.22;
      d.normalize();
      const depth = 0.8 + 0.22 * Math.sqrt(r());
      const p = l.c.clone().addScaledVector(d, l.R * depth);
      if (L.some((other) => other !== l && p.distanceTo(other.c) < other.R * 0.7)) continue;
      const toCrown = p.clone().sub(centroid).normalize();
      const nrm = d.clone().multiplyScalar(0.5).addScaledVector(toCrown, 0.5).addScaledVector(UP, 0.12).normalize();
      const hf = Math.min(1, Math.max(0, (p.y - crownBase) / Math.max(0.5, top - crownBase)));
      // dark inside and underneath, full light only on the outer, upper leaves
      const ao = (0.45 + 0.55 * depth * depth) * (0.5 + 0.5 * smooth(-0.6, 0.7, d.y)) * (0.74 + 0.26 * hf);
      const col = leaf.clone().lerp(leafAlt, r() * 0.6);
      B.leafCard(p, nrm, cardSize * r.range(0.85, 1.15), region, r() * Math.PI * 2, col, 0.18 + 0.25 * r(), Math.min(1, ao), 0.9);
    }
  }
  return {
    builder: B,
    meta: { kind: 'crown', centre: centroid.clone().setY(L.reduce((m, l) => m + l.c.y, 0) / L.length), radius: spread * 0.5, height, lobes: L },
  };
}

/** A screw pine: stilt roots, a forked stem and tufts of long strap leaves spiralling at the branch ends. */
function pandanus(seed, { height = 5, tufts = 3, leaves = 18, k = 4 } = {}) {
  const r = rng(seed);
  const B = new PlantBuilder();
  const wood = lin('#7a6a55');
  const lean = V(r.range(-0.6, 0.6), 0, r.range(-0.6, 0.6));
  const knee = V(0, 1.3, 0).add(lean.clone().multiplyScalar(0.2));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r.range(-0.3, 0.3);
    const foot = V(Math.cos(a) * r.range(0.6, 1.0), -0.2, Math.sin(a) * r.range(0.6, 1.0));
    const mid = foot.clone().lerp(knee, 0.55).add(V(Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15));
    B.tube([foot, mid, knee], () => 0.045, 4, wood, () => [0, 0.55]);
  }
  const fork = knee.clone().add(V(0, height * 0.42, 0)).add(lean.clone().multiplyScalar(0.7));
  B.tube([knee, knee.clone().lerp(fork, 0.5), fork], (t) => 0.12 - 0.03 * t, 5, wood, () => [0, 0.6], -2);
  const strap = REGION.strap;
  for (let tf = 0; tf < tufts; tf++) {
    const a = (tf / tufts) * Math.PI * 2 + r.range(-0.5, 0.5);
    const tip = fork.clone().add(V(Math.cos(a) * r.range(0.8, 1.5), r.range(0.8, 1.8), Math.sin(a) * r.range(0.8, 1.5)));
    B.tube([fork, fork.clone().lerp(tip, 0.5).add(V(0, 0.2, 0)), tip], (t) => 0.08 - 0.03 * t, 4, wood, () => [0.05, 0.6], -2);
    for (let i = 0; i < leaves; i++) {
      const phi = i * 2.39996 + r.range(-0.2, 0.2);
      const age = i / leaves;
      const dir = V(Math.cos(phi), 0, Math.sin(phi));
      const elev = 1.1 - 1.5 * age + r.range(-0.15, 0.15);
      const len = r.range(1.3, 1.8);
      const half = 0.075;
      const side = V().crossVectors(dir, UP).normalize();
      const inner = [], outer = [], uin = [], uout = [], ns = [], sw = [], ao = [];
      let q = tip.clone();
      for (let j = 0; j <= k; j++) {
        const t = j / k;
        // a shallow keel: the two halves of the strap tilt up from the midrib
        inner.push(q.clone().addScaledVector(side, -half).addScaledVector(UP, 0.02));
        outer.push(q.clone().addScaledVector(side, half).addScaledVector(UP, 0.02));
        uin.push([strap[0] + t * strap[2] * 0.99, strap[1]]);
        uout.push([strap[0] + t * strap[2] * 0.99, strap[1] + strap[3]]);
        ns.push(q.clone().sub(tip).add(V(0, 0.6, 0)).normalize());
        sw.push(t * t * 0.7);
        ao.push(0.55 + 0.45 * t);
        const ang = elev - 1.3 * t * t;
        q = q.clone().addScaledVector(dir, (Math.cos(ang) * len) / k).addScaledVector(UP, (Math.sin(ang) * len) / k);
      }
      B.strip(inner, outer, uin, uout, ns, lin('#577a33').lerp(lin('#7f9a44'), r() * 0.7), sw, ao);
    }
  }
  return { builder: B, meta: { kind: 'crown', centre: fork.clone().add(V(0, 1, 0)), radius: 2.2, height: fork.y + 2 } };
}

const LEAF = {
  canopy: [lin('#355f21'), lin('#4d7a2a')],
  canopyCore: lin('#2a4c1d'),
  almond: [lin('#3f6a22'), lin('#6f8a2c')],
  lettuce: [lin('#5a8a2c'), lin('#80a83e')],
  lettuceCore: lin('#3c6426'),
  heliotrope: [lin('#587a4e'), lin('#7a9270')],
  heliotropeCore: lin('#45573e'),
};

let kits = {};
/** The shapes, built once and shared by every island. */
function kit(lite) {
  const key = lite ? 'lite' : 'full';
  if (kits[key]) return kits[key];
  const out = { leaning: [], tall: [], trees: [], heliotrope: [], lettuce: [], pandanus: [] };
  if (!lite) {
    const lean = [[11, 0.62, 0.62], [9.5, 0.78, 0.7], [12.5, 0.48, 0.5], [10.5, 0.7, 0.8]];
    lean.forEach(([height, l, curve], i) => out.leaning.push(palm(100 + i, { height, lean: l, curve, fronds: 24, dead: i % 2 ? 2 : 1, nuts: 9 })));
    const tall = [[12.8, 0.14], [14.6, 0.08], [11.6, 0.22]];
    tall.forEach(([height, l], i) => out.tall.push(palm(200 + i, { height, lean: l, curve: 0.3, fronds: 25, dead: i === 1 ? 0 : 2, nuts: 8 })));
    const T = [
      { height: 9.2, spread: 9.5, lobes: 5, region: REGION.broad, leaf: LEAF.almond },
      { height: 8.4, spread: 8.5, lobes: 5, region: REGION.small, leaf: LEAF.canopy },
      { height: 9.8, spread: 10.5, lobes: 6, region: REGION.small, leaf: LEAF.canopy },
      { height: 7.6, spread: 8, lobes: 4, region: REGION.broad, leaf: LEAF.canopy },
    ];
    T.forEach((t, i) => out.trees.push(crowned(300 + i, { ...t, leaf: t.leaf[0], leafAlt: t.leaf[1], core: LEAF.canopyCore, cardSize: 2.3, cards: 17 })));
    for (let i = 0; i < 2; i++) {
      out.heliotrope.push(crowned(400 + i, { height: 4.2 + i * 0.8, spread: 4.6 + i * 0.6, lobes: 4, region: REGION.small, leaf: LEAF.heliotrope[0], leafAlt: LEAF.heliotrope[1], core: LEAF.heliotropeCore, wood: lin('#6e665c'), cardSize: 1.4, cards: 17, base: 0.3 }));
    }
    for (let i = 0; i < 3; i++) {
      out.lettuce.push(crowned(500 + i, { height: 1.7 + i * 0.45, spread: 3.0 + i * 0.5, lobes: 3 + (i % 2), region: REGION.rosette, leaf: LEAF.lettuce[0], leafAlt: LEAF.lettuce[1], core: LEAF.lettuceCore, cardSize: 0.85, cards: 19, trunk: false, base: 0.15, flat: 0.55 }));
    }
    for (let i = 0; i < 2; i++) out.pandanus.push(pandanus(600 + i, { height: 4.5 + i * 1.2, tufts: 3 + i }));
  } else {
    out.leaning.push(palm(150, { height: 11, lean: 0.62, curve: 0.62, fronds: 15, dead: 1, nuts: 0, k: 3, sides: 5, segs: 5 }));
    out.tall.push(palm(250, { height: 16, lean: 0.12, curve: 0.3, fronds: 16, dead: 1, nuts: 0, k: 3, sides: 5, segs: 5 }));
    out.trees.push(crowned(350, { height: 10, spread: 9.5, lobes: 4, region: REGION.small, leaf: LEAF.canopy[0], leafAlt: LEAF.canopy[1], core: LEAF.canopyCore, cardSize: 3.2, cards: 11, detail: 0, limbs: false }));
    out.trees.push(crowned(351, { height: 8.5, spread: 8, lobes: 3, region: REGION.broad, leaf: LEAF.almond[0], leafAlt: LEAF.almond[1], core: LEAF.canopyCore, cardSize: 3.0, cards: 11, detail: 0, limbs: false }));
    out.lettuce.push(crowned(550, { height: 2.2, spread: 3.6, lobes: 3, region: REGION.rosette, leaf: LEAF.lettuce[0], leafAlt: LEAF.lettuce[1], core: LEAF.lettuceCore, cardSize: 1.6, cards: 11, trunk: false, base: 0.15, flat: 0.55, detail: 0 }));
  }
  for (const list of Object.values(out)) for (const v of list) v.geometry = lite ? null : v.builder.build();
  kits[key] = out;
  return out;
}

/** A loose Poisson-disc test on a hash grid. */
class Spacing {
  constructor(cell = 4) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return `${i},${j}`; }
  ok(x, z, r) {
    const ci = Math.floor(x / this.cell), cj = Math.floor(z / this.cell);
    const reach = Math.ceil((r + 6) / this.cell);
    for (let i = ci - reach; i <= ci + reach; i++) for (let j = cj - reach; j <= cj + reach; j++) {
      for (const p of this.map.get(this.key(i, j)) ?? []) if (Math.hypot(p.x - x, p.z - z) < Math.max(r, p.r)) return false;
    }
    return true;
  }
  add(x, z, r) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (!this.map.has(k)) this.map.set(k, []);
    this.map.get(k).push({ x, z, r });
  }
}

const SUN_RUN = new THREE.Vector2(SUN_DIR.x / SUN_DIR.y, SUN_DIR.z / SUN_DIR.y);

/**
 * Plants an island. `toward` (unit xz vector) is the side people see it from: the hedge and screw pines are
 * thinned on the far side, where only the canopy and palm crowns show over the top.
 * Returns { group, casters } — casters are ground shadows: { discs: [x, z, r, k][], lines: [x0, z0, x1, z1, half, k][] }.
 */
export function growIsland(isle, { lite = false, toward = null, density = 1 } = {}) {
  const r = rng(1000 + (isle.seed ?? 0) * 7);
  const K = kit(lite);
  const material = plantMaterial();
  const items = []; // { shape, matrix, tint, scale }
  const spacing = new Spacing(4);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const front = (a) => (toward ? Math.cos(a) * toward.x + Math.sin(a) * toward.y : 1);

  const put = (shape, x, y, z, yaw, scale, sy = 1, tint = 1, tilt = 0) => {
    q.setFromEuler(e.set(r.range(-tilt, tilt), yaw, r.range(-tilt, tilt)));
    m.compose(V(x, y, z), q, V(scale, scale * sy, scale));
    items.push({ shape, matrix: m.clone(), tint: new THREE.Color(tint, tint, tint), scale });
  };

  const lineR = (a) => coastline(a, isle) - beachWidth(a, isle);
  const walk = (stepFn, fn) => {
    let a = r() * 0.3;
    const end = a + Math.PI * 2;
    while (a < end) {
      fn(a);
      a += stepFn() / Math.max(8, lineR(a));
    }
  };

  // beach palms first: they lean out over the sand toward the light
  walk(() => r.range(3.2, 7.5) / density, (a) => {
    if (r() < 0.18) return;
    const w = beachWidth(a, isle);
    const s = w + r.range(-3.2, 2.2);
    const at = placeAt(a, s, isle);
    if (!spacing.ok(at.x, at.z, 2.2)) return;
    spacing.add(at.x, at.z, 2.2);
    const shape = r.pick(K.leaning);
    put(shape, at.x, at.y - 0.15, at.z, -a + r.range(-0.6, 0.6), r.range(0.85, 1.15), r.range(0.9, 1.12));
  });

  // the hedge: sea lettuce right at the top of the beach, a second row behind, heliotrope among it
  walk(() => r.range(1.7, 2.6) / density, (a) => {
    const back = front(a) < -0.3;
    if (back && r() < 0.35) return;
    const w = beachWidth(a, isle);
    for (const row of [0, 1]) {
      if (row === 1 && r() < 0.35) continue;
      const s = w + (row ? r.range(1.8, 4.5) : r.range(-1.4, 1.0));
      const at = placeAt(a, s, isle);
      const sc = row ? r.range(1.0, 1.5) : r.range(0.6, 1.2);
      put(r.pick(K.lettuce), at.x, at.y - 0.15, at.z, r() * 7, sc, r.range(0.7, 1.15), r.range(0.86, 1.08));
      spacing.add(at.x, at.z, 1.1);
    }
  });
  if (K.heliotrope.length) {
    walk(() => r.range(6, 12), (a) => {
      if (front(a) < -0.3 && r() < 0.5) return;
      const s = beachWidth(a, isle) + r.range(0.8, 4.2);
      const at = placeAt(a, s, isle);
      if (!spacing.ok(at.x, at.z, 2.0)) return;
      spacing.add(at.x, at.z, 2.0);
      put(r.pick(K.heliotrope), at.x, at.y - 0.1, at.z, r() * 7, r.range(0.85, 1.25), r.range(0.85, 1.1), r.range(0.9, 1.08));
    });
  }
  if (K.pandanus.length) {
    walk(() => r.range(9, 18), (a) => {
      if (front(a) < -0.2) return;
      const s = beachWidth(a, isle) + r.range(0.5, 6);
      const at = placeAt(a, s, isle);
      if (!spacing.ok(at.x, at.z, 2.2)) return;
      spacing.add(at.x, at.z, 2.2);
      put(r.pick(K.pandanus), at.x, at.y - 0.1, at.z, r() * 7, r.range(0.85, 1.2), 1, r.range(0.9, 1.05));
    });
  }

  // interior: the broadleaf canopy, rising inland, with tall palms standing up through it
  const tries = Math.round(isle.r * isle.r * 0.55 * density);
  const area = [];
  for (let i = 0; i < tries; i++) {
    const a = r() * Math.PI * 2;
    const edge = coastline(a, isle), w = beachWidth(a, isle);
    const span = edge - w - 2;
    if (span <= 0) continue;
    const d = Math.sqrt(r()) * span;
    area.push({ a, s: edge - d, w });
  }
  let tallCount = 0;
  for (const { a, s, w } of area) {
    const inland = s - w;
    const at = placeAt(a, s, isle);
    const tallPalm = r() < 0.2 && inland > 5;
    if (tallPalm) {
      if (!spacing.ok(at.x, at.z, 3.2)) continue;
      spacing.add(at.x, at.z, 3.2);
      tallCount++;
      put(r.pick(K.tall), at.x, at.y - 0.15, at.z, -a + r.range(-1.2, 1.2), r.range(0.88, 1.08), r.range(0.88, 1.1));
      continue;
    }
    const grow = 0.68 + 0.42 * smooth(0, 20, inland);
    const rad = 3.0 * grow;
    if (!spacing.ok(at.x, at.z, rad)) continue;
    spacing.add(at.x, at.z, rad);
    put(r.pick(K.trees), at.x, at.y - 0.1, at.z, r() * 7, grow * r.range(0.88, 1.1), r.range(0.85, 1.12), r.range(0.86, 1.08), 0.06);
  }

  // Sun exposure: crowns with taller crowns between them and the sun, or crowded by taller neighbours, are
  // darker. Each item gets a world crown sphere for this and for the beach shadows.
  const spheres = items.map((it) => {
    const meta = it.shape.meta;
    const c = (meta.kind === 'palm' ? meta.crown : meta.centre).clone().applyMatrix4(it.matrix);
    return { c, R: meta.radius * it.scale, palm: meta.kind === 'palm' };
  });
  const sun = SUN_DIR.clone().normalize();
  const tmp = V();
  spheres.forEach((s, i) => {
    const o = s.c.clone().addScaledVector(UP, s.R * 0.4);
    let occ = 0, crowd = 0;
    spheres.forEach((t, j) => {
      if (i === j) return;
      tmp.copy(t.c).sub(o);
      const along = tmp.dot(sun);
      if (along > 0) {
        const perp = tmp.addScaledVector(sun, -along).length();
        if (perp < t.R) occ += (t.palm ? 0.18 : 0.42) * (1 - perp / t.R);
      }
      const flat = Math.hypot(t.c.x - s.c.x, t.c.z - s.c.z);
      if (flat < (s.R + t.R) * 0.9 && t.c.y > s.c.y + 0.5 && !t.palm) crowd += 0.12 * smooth(0.5, 4, t.c.y - s.c.y);
    });
    const exposure = Math.max(0.5, 1 - Math.min(0.5, occ) - Math.min(0.25, crowd));
    if (!s.palm) items[i].tint.multiplyScalar(exposure);
  });

  // shadows on the sand: crowns as soft discs, palm trunks and fronds as strokes
  const casters = { discs: [], lines: [] };
  const groundY = 1.2;
  const proj = (p) => [p.x - SUN_RUN.x * (p.y - groundY), p.z - SUN_RUN.y * (p.y - groundY)];
  if (!lite) items.forEach((it, i) => {
    const meta = it.shape.meta;
    if (meta.kind === 'palm') {
      const pts = meta.trunk.map((p) => proj(p.clone().applyMatrix4(it.matrix)));
      for (let k = 1; k < pts.length; k++) casters.lines.push([...pts[k - 1], ...pts[k], 0.17 * it.scale, 0.75]);
      const c = proj(meta.crown.clone().applyMatrix4(it.matrix));
      for (const tip of meta.tips) {
        const t = proj(tip.clone().applyMatrix4(it.matrix));
        casters.lines.push([...c, ...t, 0.42 * it.scale, 0.5]);
      }
    } else {
      const s = spheres[i];
      const c = proj(s.c);
      casters.discs.push([c[0], c[1], s.R * 0.92, 0.82]);
    }
  });

  const group = new THREE.Group();
  group.name = lite ? 'islet-plants' : 'island-plants';
  if (!lite) {
    // Nearest the viewer first, so the depth test throws away most of what is hidden behind: the hedge
    // before the trees behind it, and within each mesh the instances on the near side of the island first.
    const from = toward ? V(isle.x + toward.x * 150, 0, isle.z + toward.y * 150) : V(isle.x, 0, isle.z);
    items.forEach((it) => { it.away = V().setFromMatrixPosition(it.matrix).setY(0).distanceTo(from); });
    const byShape = new Map();
    for (const kind of ['lettuce', 'heliotrope', 'pandanus', 'leaning', 'trees', 'tall']) for (const shape of K[kind]) byShape.set(shape, []);
    for (const it of items) byShape.get(it.shape).push(it);
    for (const [shape, list] of byShape) {
      if (!list.length) continue;
      list.sort((a, b) => a.away - b.away);
      const mesh = new THREE.InstancedMesh(shape.geometry, material, list.length);
      list.forEach((it, i) => { mesh.setMatrixAt(i, it.matrix); mesh.setColorAt(i, it.tint); });
      mesh.computeBoundingSphere();
      mesh.name = `plants-${shape.meta.kind}`;
      group.add(mesh);
    }
  } else {
    // far islets: everything in one mesh
    const all = new PlantBuilder();
    for (const it of items) all.append(it.shape.builder, it.matrix, it.tint);
    const mesh = new THREE.Mesh(all.build(), material);
    mesh.name = 'islet-plants';
    group.add(mesh);
  }
  group.userData.counts = { items: items.length, tallPalms: tallCount };
  return { group, casters };
}
