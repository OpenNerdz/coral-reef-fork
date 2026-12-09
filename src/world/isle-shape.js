// The shape of an island: its coastline, how wide its beach is, and the height of the ground, from the reef
// flat up the beach face to the berm, the wooded interior and, on the bigger islands, the hills behind.
// The ground mesh, the planting, the sea's colour and your feet all read it from here.
import { fbm2, smooth } from '../core/noise.js';
import { seabed, coastline, DEEP } from './layout.js';

export { coastline };

/** Width of dry beach from the waterline to the foot of the vegetation. */
export function beachWidth(a, isle) {
  const n = fbm2(Math.cos(a) * 2.2 + 31 + (isle.seed ?? 0), Math.sin(a) * 2.2 - 7, 3);
  // sand piles up where the coast bulges out
  const bulge = (coastline(a, isle) / isle.r - 1) * 1.6;
  return (isle.beach ?? 11) * Math.min(1.6, Math.max(0.62, 1 + n * 0.9 + bulge));
}

/** Height of the berm at the top of the beach. */
const berm = (a, isle) => 1.3 + fbm2(Math.cos(a) * 3 + 2, Math.sin(a) * 3 + (isle.seed ?? 0), 2) * 0.35;

/** How far the shallow reef flat runs out from the beach before the floor falls away. */
const shelf = (a, isle) => (isle.flat ?? 0) * (0.75 + 0.6 * fbm2(Math.cos(a) * 1.3 - 9, Math.sin(a) * 1.3 + (isle.seed ?? 0) * 0.7, 2));

/**
 * The land behind the beach, k metres in from the top of it: a rise into the trees, rolling ground, and on
 * islands that have them, hills.
 */
function interior(x, z, k, isle) {
  const seed = isle.seed ?? 0;
  let y = 0.55 * smooth(0, 16, k) + fbm2(x * 0.09 + seed, z * 0.09 - seed, 3) * 0.5 * smooth(0, 8, k);
  const hill = isle.hill ?? 0;
  if (hill > 0) {
    // hills keep back from the shore, more so on a big island, and each has its own lumps and saddles
    const back = smooth(5, Math.max(22, isle.r * 0.55), k);
    const lumps = 0.62 + 0.9 * fbm2(x * 0.011 + seed * 1.7, z * 0.011 + 40, 3) + 0.22 * fbm2(x * 0.045 - 7, z * 0.045 + seed, 2);
    y += hill * back * Math.max(0.08, lumps);
    // hollows and rises a few strides across, so no ground is quite level under the trees
    y += fbm2(x * 0.31 + 3, z * 0.31 - seed, 2) * 0.22 * smooth(2, 12, k);
  }
  return y;
}

/**
 * Ground height at distance d from the centre along angle a. `floor` (optional) is the sea floor height
 * there: underwater the beach runs down until it meets it, then tucks just below it.
 */
export function groundHeight(a, d, isle, floor = null) {
  return spokeHeight(a, d, isle, floor, coastline(a, isle), beachWidth(a, isle), berm(a, isle), shelf(a, isle));
}

/**
 * Heights along one spoke of an island, for building a mesh: the coast, the beach and the berm are the same
 * all the way along it, so they are worked out once.
 */
export function spoke(a, isle) {
  const edge = coastline(a, isle), w = beachWidth(a, isle), H = berm(a, isle), f = shelf(a, isle);
  return { edge, w, height: (d, floor = null) => spokeHeight(a, d, isle, floor, edge, w, H, f) };
}

/** How open the ground is at a point inland (see biomeAt): 1 on a path or in a glade, 0 in thick forest. */
export function trailAt(x, z, isle) {
  const seed = isle.seed ?? 0;
  return 1 - smooth(0.014, 0.05, Math.abs(fbm2(x * 0.017 + seed * 3.1, z * 0.017 - seed * 1.3, 2)));
}

export function openAt(x, z, isle, trail = trailAt(x, z, isle)) {
  const seed = isle.seed ?? 0;
  if (trail >= 1) return 1;
  return Math.max(trail, smooth(0.2, 0.3, fbm2(x * 0.012 + 50 + seed, z * 0.012 - 20, 2)));
}

function spokeHeight(a, d, isle, floor, edge, w, H, f) {
  const s = edge - d;
  if (s < 0) {
    const u = -s;
    // a steep step at the waterline, a gentle run out onto the reef flat, then down under the lagoon floor
    let y;
    if (u < 16) y = -(0.19 * u - 0.0058 * u * u);
    else if (floor !== null) y = -1.556 - 0.3 * (u - 16);
    else {
      // an island out on its own: a shallow flat around it, then the slope into the channel
      const v = u - 16;
      y = v < f ? -1.556 - 0.022 * v - 0.5 * smooth(0, f, v) : Math.max(DEEP - 2, -1.556 - 0.022 * f - 0.5 - 0.42 * (v - f));
    }
    return floor === null ? y : Math.max(y, floor - 0.32);
  }
  const x = Math.min(1, s / w);
  // beach cusps: a soft scallop every nine metres or so along the shore
  const cusp = Math.sin(a * edge / 9.2 + (isle.seed ?? 0)) * 0.07 * Math.sin(Math.PI * x);
  let y = H * (1 - Math.pow(1 - x, 1.75)) + cusp;
  if (s > w) y = H + interior(isle.x + Math.cos(a) * d, isle.z + Math.sin(a) * d, s - w, isle);
  return y;
}

/** Everything about the ground at a world point. */
export function groundAt(x, z, isle) {
  const dx = x - isle.x, dz = z - isle.z;
  const d = Math.hypot(dx, dz);
  const a = Math.atan2(dz, dx);
  const edge = coastline(a, isle);
  const w = beachWidth(a, isle);
  return { y: groundHeight(a, d, isle), a, d, s: edge - d, w, edge };
}

/** Just the height of the ground at a world point (sea floor around the island included). */
export function heightAt(x, z, isle) {
  const dx = x - isle.x, dz = z - isle.z;
  return groundHeight(Math.atan2(dz, dx), Math.hypot(dx, dz), isle, isle.kind === 'home' ? seabed(x, z) : null);
}

/**
 * What grows at a world point: how far in from the top of the beach it is (`inland`, negative on the sand),
 * and how open the ground is there. Footpaths wind through every wood and there is the odd glade: `open` is 1
 * in the middle of one, 0 in thick forest. Planting thins out where it is high; the ground shows it too.
 */
export function biomeAt(x, z, isle) {
  const g = groundAt(x, z, isle);
  const seed = isle.seed ?? 0;
  const inland = g.s - g.w;
  const trail = 1 - smooth(0.014, 0.05, Math.abs(fbm2(x * 0.017 + seed * 3.1, z * 0.017 - seed * 1.3, 2)));
  g.inland = inland;
  g.open = inland > 0 ? openAt(x, z, isle) : 1;
  g.trail = inland > 0 ? trail : 0;
  return g;
}

/** World position at angle a, s metres inland from the waterline. */
export function placeAt(a, s, isle) {
  const edge = coastline(a, isle);
  const d = Math.max(0, edge - s);
  return { x: isle.x + Math.cos(a) * d, y: groundHeight(a, d, isle), z: isle.z + Math.sin(a) * d, d, edge };
}

/** Sea floor under the main island's shore, from the reef map (other islets have none: they sit far out). */
export const reefFloor = (x, z) => seabed(x, z);
