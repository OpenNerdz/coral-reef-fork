// Landforms cut into (or built up on) an island's ground after its broad shape is known: stream beds and
// plunge pools, the notch a cave runs into, the level pad a ruin stands on. Each is registered here once, when
// its planner module is first loaded (world/landforms.js loads them all, before anything asks for a height),
// and from then on every height asked of isle-shape.js has them in it: the terrain mesh, where things are
// planted, what you walk on and the chart all see the same ground.
//   registerCarve(isle, { x, z, r, apply(x, z, y) -> y })   r: nothing is changed further than this from (x, z)
//   claim(isle, x, z, r, what) / claimed(isle, x, z, r)      so two landforms are never put on the same ground
// isle-shape.js also exports rawGroundAt-style functions through `natural`: the ground before any carving,
// which is what a planner must read while it is still deciding where things go.

const carves = new Map(); // isle id -> [{ x, z, r, apply }]
const claims = new Map(); // isle id -> [{ x, z, r, what }]
let depth = 0;

export function registerCarve(isle, shape) {
  if (!carves.has(isle.id)) carves.set(isle.id, []);
  carves.get(isle.id).push(shape);
}

/** The height at (x, z) on `isle` with every landform there applied to the natural height `y`. */
export function carveGround(x, z, y, isle) {
  // (a planner reading heights while it registers sees the ground without its own or later carves)
  const list = carves.get(isle.id);
  if (!list || depth > 0) return y;
  for (let i = 0; i < list.length; i++) {
    const c = list[i], dx = x - c.x, dz = z - c.z;
    if (dx * dx + dz * dz < c.r * c.r) y = c.apply(x, z, y);
  }
  return y;
}

/** Runs `fn` with carving switched off: heights read inside it are the natural ground. */
export function natural(fn) {
  depth++;
  try { return fn(); } finally { depth--; }
}

export function claim(isle, x, z, r, what = '') {
  if (!claims.has(isle.id)) claims.set(isle.id, []);
  claims.get(isle.id).push({ x, z, r, what });
}

/** What already stands within r of (x, z) on this island (the first claim found), or null. */
export function claimed(isle, x, z, r = 0) {
  for (const c of claims.get(isle.id) ?? []) if (Math.hypot(x - c.x, z - c.z) < r + c.r) return c;
  return null;
}

/** Every carve on an island (tools and tests). */
export const carvesOf = (isle) => carves.get(isle.id) ?? [];
