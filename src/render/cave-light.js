// How much daylight gets into a cave. It comes in at the mouth (and down any hole in the roof) and is gone a dozen
// metres in. The caves nearest the eye are handed over here (world/caves.js) as their passages: a line of points
// along the floor from just outside the mouth to the far end of the chamber, each with the half width and height of
// the passage there and the share of the daylight that reaches it. Every fogged material takes that share of its
// light at the point it draws (depth-light.js deepLit), so whatever lies in a cave goes dark with it, rock or not,
// and the torch still lights it; the eye asks too, for the torch and its own opening up in the dark.
import * as THREE from 'three/webgpu';
import { Fn, If, Loop, uniform, uniformArray, float, int, dot, max, min, clamp, mix, smoothstep, exp, length, select } from 'three/tsl';

/** How many caves at once (the nearest), and points along each one's passage. */
export const CAVE_SLOTS = 4, CAVE_POINTS = 8;

const fill = (n, f) => Array.from({ length: n }, f);
const A = fill(CAVE_SLOTS * CAVE_POINTS, () => new THREE.Vector4()); // x, floor y, z, daylight
const B = fill(CAVE_SLOTS * CAVE_POINTS, () => new THREE.Vector4()); // half width, height
const SPHERE = fill(CAVE_SLOTS, () => new THREE.Vector4(0, -1e5, 0, 0)); // round the whole cave: x, y, z, r
const HOLE = fill(CAVE_SLOTS, () => new THREE.Vector4(0, -1e5, 0, 0)); // a hole in the roof: x, (0 if any), z, r

export const CAVE = {
  /** How many caves are handed over (0: nothing is worked out at all). */
  on: uniform(0),
  a: uniformArray(A, 'vec4'),
  b: uniformArray(B, 'vec4'),
  sphere: uniformArray(SPHERE, 'vec4'),
  hole: uniformArray(HOLE, 'vec4'),
};

const slots = fill(CAVE_SLOTS, () => null);
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * Hands over the caves to light, nearest first (at most CAVE_SLOTS): each { pts: [{ x, y, z, L, hw, ht }] (at most
 * CAVE_POINTS), sphere: { x, y, z, r }, hole: { x, z, r } or null }.
 */
export function setCaves(list) {
  const n = Math.min(list.length, CAVE_SLOTS);
  for (let c = 0; c < CAVE_SLOTS; c++) {
    const cave = c < n ? list[c] : null;
    slots[c] = cave;
    if (!cave) { SPHERE[c].set(0, -1e5, 0, 0); HOLE[c].set(0, -1e5, 0, 0); continue; }
    for (let i = 0; i < CAVE_POINTS; i++) {
      const p = cave.pts[Math.min(i, cave.pts.length - 1)];
      A[c * CAVE_POINTS + i].set(p.x, p.y, p.z, p.L);
      B[c * CAVE_POINTS + i].set(p.hw, p.ht, 0, 0);
    }
    SPHERE[c].set(cave.sphere.x, cave.sphere.y, cave.sphere.z, cave.sphere.r);
    if (cave.hole) HOLE[c].set(cave.hole.x, 0, cave.hole.z, cave.hole.r);
    else HOLE[c].set(0, -1e5, 0, 0);
  }
  CAVE.on.value = n;
}

/**
 * How inside a passage piece a point is: 0 out in the open or in the rock round it, 1 well within, with a metre of
 * softness round the walls and roof so nothing shows a line.
 */
const inside = (lat, y, yf, hw, ht) => smooth(hw + 1.7, hw + 0.8, lat) * smooth(yf + ht + 2, yf + ht + 0.9, y) * smooth(yf - 2.5, yf - 1.2, y);

/** The share of daylight reaching (x, y, z) in one cave ({ pts, hole }): 1 outside it. */
export function lightIn(cave, x, y, z) {
  const P = cave.pts;
  let out = 1;
  const lift = cave.hole ? 0.75 * Math.exp(-((x - cave.hole.x) ** 2 + (z - cave.hole.z) ** 2) / (2.2 * cave.hole.r) ** 2) : 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / Math.max(1e-4, dx * dx + dz * dz)));
    const lat = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    const k = inside(lat, y, a.y + (b.y - a.y) * t, a.hw + (b.hw - a.hw) * t, a.ht + (b.ht - a.ht) * t);
    const L = Math.min(1, a.L + (b.L - a.L) * t + lift);
    out = Math.min(out, 1 + (L - 1) * k);
  }
  return out;
}

/** The share of daylight at world point (x, y, z), 0..1 (the eye's: the torch and adaptation ask). */
export function caveLightAt(x, y, z) {
  let out = 1;
  for (const cave of slots) {
    if (!cave) continue;
    const s = cave.sphere;
    if ((x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2 > s.r * s.r) continue;
    out = Math.min(out, lightIn(cave, x, y, z));
  }
  return out;
}

const insideNode = (lat, y, yf, hw, ht) => smoothstep(hw.add(1.7), hw.add(0.8), lat).mul(smoothstep(yf.add(ht).add(2), yf.add(ht).add(0.9), y)).mul(smoothstep(yf.sub(2.5), yf.sub(1.2), y));

/** The same on the GPU: the share of daylight at world point p (a vec3 node). */
export const caveLight = Fn(([p]) => {
  const out = float(1).toVar();
  Loop({ start: int(0), end: int(CAVE.on), type: 'int', condition: '<', name: 'c' }, ({ c }) => {
    const sp = CAVE.sphere.element(c);
    const d = p.sub(sp.xyz);
    If(dot(d, d).lessThan(sp.w.mul(sp.w)), () => {
      const hole = CAVE.hole.element(c);
      const hd = p.xz.sub(hole.xz), hr = hole.w.mul(2.2);
      const lift = select(hole.y.greaterThan(-1e4), exp(dot(hd, hd).negate().div(hr.mul(hr).max(1e-3))).mul(0.75), float(0));
      Loop({ start: int(0), end: int(CAVE_POINTS - 1), type: 'int', condition: '<', name: 'i' }, ({ i }) => {
        const k0 = c.mul(CAVE_POINTS).add(i);
        const a = CAVE.a.element(k0), b = CAVE.a.element(k0.add(1));
        const sa = CAVE.b.element(k0), sb = CAVE.b.element(k0.add(1));
        const ab = b.xz.sub(a.xz);
        const t = clamp(dot(p.xz.sub(a.xz), ab).div(max(dot(ab, ab), 1e-4)), 0, 1);
        const lat = length(p.xz.sub(a.xz.add(ab.mul(t))));
        const k = insideNode(lat, p.y, mix(a.y, b.y, t), mix(sa.x, sb.x, t), mix(sa.y, sb.y, t));
        const L = min(mix(a.w, b.w, t).add(lift), 1);
        out.assign(min(out, mix(float(1), L, k)));
      });
    });
  });
  return out;
});
