// The archipelago: the home island behind the reef and a scatter of others around it, different on every
// visit. Each has its own size, outline, beach, reef flat and hills. Everything that needs to know where
// land is (the ground meshes, the planting, the colour of the sea, where you can stand) asks here.
import { rng } from '../core/noise.js';
import { SEED } from '../core/config.js';
import { ISLAND, HOME, DEEP, seabed } from './layout.js';
import { heightAt, groundAt } from './isle-shape.js';

/** How far out the sea floor of the home reef reaches (the terrain mesh); other islands stand clear of it. */
const HOME_REACH = 225;
/** The edge of the world: a current turns you back before this many metres from the home reef. */
export const WORLD_RADIUS = 1250;

const KINDS = {
  // a big wooded island with hills: the ones worth a long walk
  jungle: { r: [120, 210], hill: [9, 26], beach: [9, 14], flat: [28, 70], ragged: [0.34, 0.46] },
  // a low palm island
  cay: { r: [55, 105], hill: [1.5, 5], beach: [10, 16], flat: [30, 80], ragged: [0.3, 0.44] },
  // a bar of sand a tide away from not being there, with a few palms at most
  sandbank: { r: [22, 40], hill: [0, 0], beach: [16, 26], flat: [40, 90], ragged: [0.25, 0.4] },
};

function scatter() {
  const r = rng(SEED * 97 + 13);
  const list = [ISLAND];
  const want = ['cay', 'jungle', 'sandbank', 'jungle', 'cay', 'cay', 'sandbank'];
  if (r() < 0.6) want.push('jungle');
  if (r() < 0.7) want.push('cay');
  if (r() < 0.5) want.push('sandbank');
  const clear = (isle) => isle.r * (1 + (isle.ragged ?? 0.42) * 0.9) + (isle.flat ?? 0) + 30;
  for (const kind of want) {
    const K = KINDS[kind];
    for (let tries = 0; tries < 400; tries++) {
      const isle = {
        id: list.length, kind, r: Math.round(r.range(...K.r)), seed: Math.floor(r() * 900) + 1,
        hill: r.range(...K.hill), beach: r.range(...K.beach), flat: r.range(...K.flat), ragged: r.range(...K.ragged),
      };
      // nearer ones first: the first island beyond the home one should be a swim, not a voyage
      const reach = HOME_REACH + clear(isle) + (tries / 400) * 600 + r.range(0, 60 + list.length * 45);
      const a = r() * Math.PI * 2;
      isle.x = HOME.x + Math.cos(a) * reach;
      isle.z = HOME.z + Math.sin(a) * reach;
      if (reach + clear(isle) > WORLD_RADIUS - 60) continue;
      if (list.some((o) => o !== ISLAND && Math.hypot(o.x - isle.x, o.z - isle.z) < clear(o) + clear(isle) + 50)) continue;
      // the home island's own skirt is part of the reef's floor
      if (Math.hypot(ISLAND.x - isle.x, ISLAND.z - isle.z) < ISLAND.r * 1.4 + 60 + clear(isle)) continue;
      list.push(isle);
      break;
    }
  }
  return list;
}

export const ISLANDS = scatter();
for (const isle of ISLANDS) isle.reach = isle.r * (1 + (isle.ragged ?? 0.42) * 0.9) + (isle.flat ?? 0) + 120;

/** The island whose ground (beach, reef flat or slope) covers this point, or null in open water. */
export function islandAt(x, z) {
  for (const isle of ISLANDS) {
    const dx = x - isle.x, dz = z - isle.z;
    if (dx * dx + dz * dz < isle.reach * isle.reach) return isle;
  }
  return null;
}

/** Height of the ground or the sea floor anywhere in the world. */
export function floorAt(x, z) {
  const isle = islandAt(x, z);
  if (isle && isle.kind !== 'home') return heightAt(x, z, isle);
  const out = Math.hypot(x - HOME.x, z - HOME.z);
  const base = out < HOME_REACH + 110 ? seabed(x, z) : DEEP;
  return isle ? Math.max(base, heightAt(x, z, isle)) : base;
}

/** Ground details at a point on or near an island (see isle-shape.js), or null out at sea. */
export function landAt(x, z) {
  const isle = islandAt(x, z);
  if (!isle) return null;
  const g = groundAt(x, z, isle);
  g.isle = isle;
  return g;
}
