// The shape of an island: its coastline, how wide its beach is, and the height of the ground, from the reef
// flat up the beach face to the berm and the low wooded interior. The ground mesh and the planting share it.
import { fbm2, smooth } from '../core/noise.js';
import { seabed } from './layout.js';

/** Distance from the centre to the waterline along angle a (x = cos a, z = sin a). */
export function coastline(a, isle) {
  return isle.r * (1 + fbm2(Math.cos(a) * 1.7 + 5 + (isle.seed ?? 0), Math.sin(a) * 1.7, 3) * 0.42);
}

/** Width of dry beach from the waterline to the foot of the vegetation. */
export function beachWidth(a, isle) {
  const n = fbm2(Math.cos(a) * 2.2 + 31 + (isle.seed ?? 0), Math.sin(a) * 2.2 - 7, 3);
  // sand piles up where the coast bulges out
  const bulge = (coastline(a, isle) / isle.r - 1) * 1.6;
  return (isle.beach ?? 11) * Math.min(1.6, Math.max(0.62, 1 + n * 0.9 + bulge));
}

/** Height of the berm at the top of the beach. */
const berm = (a, isle) => 1.3 + fbm2(Math.cos(a) * 3 + 2, Math.sin(a) * 3 + (isle.seed ?? 0), 2) * 0.35;

/**
 * Ground height at distance d from the centre along angle a. `floor` (optional) is the sea floor height
 * there: underwater the beach runs down until it meets it, then tucks just below it.
 */
export function groundHeight(a, d, isle, floor = null) {
  const edge = coastline(a, isle);
  const w = beachWidth(a, isle);
  const s = edge - d;
  if (s < 0) {
    const u = -s;
    // a steep step at the waterline, a gentle run out onto the reef flat, then down under the lagoon floor
    const y = u < 16 ? -(0.19 * u - 0.0058 * u * u) : -1.556 - 0.3 * (u - 16);
    return floor === null ? y : Math.max(y, floor - 0.32);
  }
  const H = berm(a, isle);
  const x = Math.min(1, s / w);
  // beach cusps: a soft scallop every nine metres or so along the shore
  const cusp = Math.sin(a * edge / 9.2 + (isle.seed ?? 0)) * 0.07 * Math.sin(Math.PI * x);
  let y = H * (1 - Math.pow(1 - x, 1.75)) + cusp;
  if (s > w) {
    const k = s - w;
    y = H + 0.55 * smooth(0, 16, k) + fbm2(d * 0.09 + (isle.seed ?? 0), a * 5, 3) * 0.5 * smooth(0, 8, k);
  }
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

/** World position at angle a, s metres inland from the waterline. */
export function placeAt(a, s, isle) {
  const edge = coastline(a, isle);
  const d = Math.max(0, edge - s);
  return { x: isle.x + Math.cos(a) * d, y: groundHeight(a, d, isle), z: isle.z + Math.sin(a) * d, d, edge };
}

/** Sea floor under the main island's shore, from the reef map (other islets have none: they sit far out). */
export const reefFloor = (x, z) => seabed(x, z);
