// How each island's biome (biome.js) plants it: the trees (trees-place.js asks plantRules) and the floor
// (ground-plan.js asks floraOf, groundEnv and refuse). A rainforest on a low island has no rules: it is planted
// exactly as it always was.
import { smooth, clamp } from '../core/noise.js';
import { biomeOf, zoneAt, mangroveAt, TRADE, BIOMES_ON } from './biome.js';
import { beachWidth, placeAt } from './isle-shape.js';
import { wetAt } from './streams-plan.js';

/** The yaw that turns a shape's local +x downwind (jungle-material.js: local +x goes to (cos yaw, -sin yaw)). */
const DOWNWIND = Math.atan2(-TRADE.z, TRADE.x);
/** A cheap patchwork 0..1 (no noise tables: it is asked for every metre of the floor). */
const quilt = (x, z, f, o) => 0.5 + 0.25 * Math.sin(x * f + o) * Math.sin(z * f * 1.31 - o * 0.7) + 0.25 * Math.sin((x * 0.6 - z * 0.8) * f * 2.1 + o * 1.9);

// ---------------------------------------------------------------- trees

/** Trees that stand on the open mountain, or in the cloud forest's band. */
const HARDY = new Set(['casuarina', 'pandanus', 'treefern', 'windtree', 'scaevola', 'fanpalm', 'cloudtree']);

/**
 * The tree planting's rules for an island, or null for today's forest. Each rule is asked at one place in
 * trees-place.js (see there):
 *   palms [min, max] step round the shore; palmSkip; hedgeSkip; helio(r) and belt(r, ironwood) pick the shore's
 *   trees; mangroves(a) whether bearing a is mangrove shore, mangroveRow(a, r, put) plants a row out into the
 *   shallows there; giants: share of the emergent giants kept; canopyCell; canopy(...) and under(...) reweigh a
 *   cell's pick (null: leave it empty); scale(sp, r); yaw(sp, r); keep(sp, x, z, y) -> [chance, scale] on a mountain.
 */
export function plantRules(isle) {
  if (!BIOMES_ON) return null;
  const b = biomeOf(isle);
  if (b === 'home' || b === 'sandbank' || (b === 'rainforest' && !isle.high)) return null;
  const R = {
    palms: isle.kind === 'jungle' ? [5, 11] : [3.4, 7.5], palmSkip: 0.15, hedgeSkip: 0.18,
    helio: null, belt: null, giants: 1, canopyCell: null,
    mangroves: (a) => mangroveAt(a, isle) > 0.3,
    mangroveRow: null,
    canopy: (x, z, g, w) => w, under: (x, z, g, w) => w,
    scale: () => 1,
    yaw: (sp, r) => (sp === 'windtree' ? DOWNWIND + r.range(-0.4, 0.4) : undefined),
    keep: null,
  };
  if (isle.high) R.keep = mountain(isle, b);
  if (b === 'palm') {
    // a coconut grove over grass: palms thick round the shore and through the middle, a few fruit trees
    R.palms = [2.6, 5.2]; R.palmSkip = 0.08;
    R.giants = 0;
    R.canopy = (x, z, g, w, coast) => (g.open > 0.2 ? w : { coconut: 9, breadfruit: 0.5 * coast, almond: 0.4, pandanus: 0.5, papaya: 0.25, banana: 0.3, hibiscus: 0.3 });
    R.under = (x, z, g, w, edge) => ({ banana: 0.3 + edge, papaya: 0.3, scaevola: 0.4, hibiscus: 0.2 });
    R.scale = (sp, r) => (sp === 'coconut' ? r.range(0.95, 1.12) : 1);
  } else if (b === 'bamboo') {
    // bamboo, clump after clump, a giant standing through it here and there; little under it but its litter
    R.giants = 0.25;
    R.canopy = (x, z, g, w, coast) => {
      if (quilt(x, z, 0.035, isle.seed) < 0.24) return null; // a clearing
      return { bamboo: 12 * coast + 1.5, canopy: 0.5 * coast, breadfruit: 0.2, areca: 0.25, snag: 0.1, coconut: 1.2 * (1 - coast) };
    };
    R.under = (x, z, g, w, edge) => (quilt(x, z, 0.11, isle.seed + 3) < 0.7 ? null : { treefern: 0.5, sapling: 0.3, banana: 0.4 * edge + 0.1, areca: 0.3 });
    R.scale = (sp, r) => (sp === 'bamboo' ? r.range(1.25, 1.6) : 1);
  } else if (b === 'scrub') {
    // dry grassland: few palms, the shore held by screw pine and ironwood, and inland only thickets and lone
    // wind-bent trees in the grass
    R.palms = [9, 22]; R.palmSkip = 0.45; R.hedgeSkip = 0.55;
    R.giants = 0;
    R.helio = (r) => (r() < 0.75 ? 'pandanus' : 'heliotrope');
    R.belt = (r, iron) => (iron ? 'casuarina' : r() < 0.55 ? 'windtree' : 'pandanus');
    R.canopyCell = 7.5;
    R.canopy = (x, z, g, w, coast) => {
      const thicket = quilt(x, z, 0.03, isle.seed + 7);
      if (thicket < 0.62 && quilt(x * 3.1, z * 3.1, 0.05, isle.seed) > 0.12) return null;
      return thicket >= 0.62 ? { windtree: 3, pandanus: 1.5, scaevola: 2.5, casuarina: 0.6 } : { windtree: 1 };
    };
    R.under = (x, z, g, w) => (quilt(x, z, 0.03, isle.seed + 7) < 0.66 ? null : { scaevola: 1 });
    R.scale = (sp, r) => (sp === 'windtree' ? r.range(0.75, 1.15) : sp === 'scaevola' ? r.range(1.0, 1.5) : 1);
  } else if (b === 'mangrove') {
    // the sheltered side all mangrove, out over the flat; behind it a low, wet wood of sea hibiscus and screw pine
    R.mangroveRow = (a, r, put) => {
      const k = mangroveAt(a, isle);
      if (k <= 0) return;
      const w = beachWidth(a, isle), rows = Math.round(2 + 4 * k);
      for (let row = 0; row < rows; row++) {
        const s = -15 * k + (row + r.range(-0.4, 0.4)) * (w * 0.55 + 15 * k) / rows;
        const at = placeAt(a, s, isle);
        if (at.y < -1.75) continue;
        put('mangrove', at.x, at.z, { scale: r.range(0.85, 1.2), y: Math.max(at.y, 0.05), sink: 0, space: 2.8 });
      }
    };
    R.canopy = (x, z, g, w, coast) => {
      const swamp = mangroveAt(Math.atan2(z - isle.z, x - isle.x), isle) * (1 - smooth(10, 40, g.inland));
      if (swamp > 0.3) return { mangrove: 5, hibiscus: 2, pandanus: 1 };
      // inland a low, wet wood: sea hibiscus and screw pine, a few big trees standing over it
      return { canopy: 1.4 * coast, pisonia: 1.2, hibiscus: 3 * (1 - coast * 0.4), pandanus: 2.2, coconut: 0.8 * (1 - coast) + 0.2, breadfruit: 0.4, areca: 0.8, almond: 0.5 * (1 - coast), fanpalm: 0.6 };
    };
    R.giants = 0.15;
  } else if (b === 'volcanic') {
    // black sand under ironwood; inland a thin, hardy wood of ironwood, screw pine, tree fern and wind-bent
    // trees; above it fern and grass slopes; above that bare cinders
    R.palms = [8, 18]; R.palmSkip = 0.3; R.hedgeSkip = 0.45;
    R.giants = 0;
    R.helio = (r) => (r() < 0.5 ? 'pandanus' : 'heliotrope');
    R.belt = (r, iron) => (iron || r() < 0.4 ? 'casuarina' : r() < 0.5 ? 'pandanus' : 'windtree');
    R.canopy = (x, z, g, w, coast) => {
      const q = zoneAt(x, z, isle, g.y);
      if (q.bare > 0.5) return null;
      if (q.open > 0.5) return quilt(x, z, 0.04, isle.seed) > 0.55 ? { treefern: 2, windtree: 1.2, pandanus: 0.4 } : null;
      if (quilt(x, z, 0.03, isle.seed + 1) < 0.3) return null;
      const valley = q.valley;
      return {
        casuarina: 3 * (1.2 - valley), pandanus: 1.6, treefern: 1.1 * valley, windtree: 1.1 * (1 - valley), hibiscus: 0.9 * valley,
        canopy: 1.4 * coast * valley, fanpalm: 0.6, snag: 0.35, almond: 0.4 * (1 - coast),
      };
    };
    // under it, between the grass and the fern, low thickets; tree ferns only in the wet gullies
    R.under = (x, z, g, w) => {
      const q = zoneAt(x, z, isle, g.y);
      if (q.bare > 0.3 || q.open > 0.6) return null;
      if (quilt(x, z, 0.09, isle.seed + 5) < 0.52 - 0.3 * q.valley) return null;
      return { treefern: 0.3 + 1.4 * q.valley * q.valley, scaevola: 1.2 * (1.2 - q.valley), hibiscus: 0.7, sapling: 0.4, pandanus: 0.35, banana: 0.3 * q.valley, pisonia: 0.3 };
    };
    R.scale = (sp, r) => (sp === 'canopy' ? r.range(0.6, 0.8) : 1);
  } else if (b === 'rainforest') {
    // a high rainforest: the lowland forest as ever, then the cloud forest's band, then open grass to the top
    R.canopy = (x, z, g, w, coast) => {
      const q = zoneAt(x, z, isle, g.y);
      if (q.bare > 0.5) return null;
      if (q.open > 0.5) return quilt(x, z, 0.05, isle.seed) > 0.68 ? { cloudtree: 1, scaevola: 1.2, treefern: 0.6 } : null;
      if (q.cloud > 0.5) return { cloudtree: 6, treefern: 2.5, canopy: 0.5 * q.valley, fanpalm: 0.4 };
      // the valleys lusher, the ridges thinner and lower
      const wet = clamp(wetAt(x, z) * 2);
      return { ...w, treefern: (w.treefern ?? 0) + 1.5 * q.valley + 2 * wet, banana: (w.banana ?? 0) + wet, casuarina: (w.casuarina ?? 0) * (1.5 - q.valley), canopy: (w.canopy ?? 0) * (0.6 + 0.8 * q.valley) };
    };
    R.under = (x, z, g, w) => {
      const q = zoneAt(x, z, isle, g.y);
      if (q.bare > 0.3 || q.open > 0.6) return null;
      return q.cloud > 0.5 ? { treefern: 3, cloudtree: 0.6 } : w;
    };
    R.scale = (sp, r) => (sp === 'cloudtree' ? r.range(0.75, 1.15) : 1);
  }
  return R;
}

/**
 * On a mountain: the chance a tree is kept where it would stand, and how it is scaled. The lowland's trees give
 * out up the bands; the hardy ones go higher; nothing grows on the bare top; everything is lower on a ridge.
 */
function mountain(isle, b) {
  return (sp, x, z, y) => {
    const q = zoneAt(x, z, isle, y);
    const hardy = HARDY.has(sp);
    let k = 1 - q.bare;
    if (b === 'volcanic') k *= hardy ? 1 : q.forest;
    else if (!hardy) k *= (1 - q.open) * (1 - 0.85 * q.cloud);
    else if (sp !== 'cloudtree' && sp !== 'treefern') k *= 1 - 0.6 * q.cloud;
    const s = (1 - 0.35 * q.up) * (0.82 + 0.18 * smooth(0.2, 0.55, q.valley));
    return [k, s];
  };
}

// ---------------------------------------------------------------- the floor (ground-plan.js)

/** How much more or less of each ground plant a biome has (ground-plan.js flora: species and rule names). */
const FLORA = {
  palm: { turf: 1.6, tallGrass: 1.2, beachGrass: 1.2, flowers: 1.3, swordFern: 0.35, nestFern: 0.2, taro: 0.3, heliconia: 0.4, ginger: 0.4, shrubForest: 0.45, sapling: 0.4, palmling: 2, coconuts: 2, frond: 2, litter: 0.5, log: 0.3, herbs: 0.6, rockGrey: 0.3 },
  bamboo: { litter: 1.7, swordFern: 0.3, nestFern: 0.15, taro: 0.15, heliconia: 0.15, ginger: 0.35, herbs: 0.3, seedlings: 0.4, shrubForest: 0.2, shrubBright: 0.4, sapling: 0.25, turf: 0.5, tallGrass: 0.5, branch: 1.6, log: 0.6 },
  scrub: { tallGrass: 1.8, turf: 1.4, sedge: 0.7, swordFern: 0.05, nestFern: 0, taro: 0, heliconia: 0, ginger: 0.05, herbs: 0.3, seedlings: 0.15, sapling: 0, shrubForest: 0.15, shrubBright: 0.25, litter: 0.35, flowers: 0.7, rockGrey: 1.5, outcrop: 1.4, log: 0.25, palmling: 0.2, coconuts: 0.3, frond: 0.4, bank: 0.4, bankFern: 0.5 },
  mangrove: { sedge: 1.4, swordFern: 1.25, taro: 1.4, turf: 0.7, coconuts: 0.7, flowers: 0.7 },
  volcanic: { rockGrey: 2.2, outcrop: 2.2, rockCoral: 0, swordFern: 1.6, nestFern: 0.9, tallGrass: 1.5, turf: 0.9, taro: 0.4, heliconia: 0.3, ginger: 0.35, shrubForest: 0.6, flowers: 0.5, litter: 0.6, coconuts: 0.35, frond: 0.5, palmling: 0.4 },
  rainforest: {},
};
/** The grass's colour: added to an island's dryness (-1 lush .. 1 parched). */
const DRY = { palm: 0.1, bamboo: 0, scrub: 0.85, mangrove: -0.15, volcanic: 0.25, rainforest: 0 };

/** Reweighs an island's floor (ground-plan.js flora): w is its table of weights, f the flora. */
export function floraOf(isle, w, f) {
  if (!BIOMES_ON) return;
  const b = biomeOf(isle), m = FLORA[b];
  if (!m) return;
  for (const k in m) if (k in w || m[k] > 0) w[k] = (w[k] ?? 1) * m[k];
  // (no further than 0.65: the tall grass's hue is the dryness and up to 0.35 more, and past 1 ground-material.js,
  // which dries the grass by its hue unclamped, turns it orange)
  f.dryness = clamp(f.dryness + (DRY[b] ?? 0), -1, Math.max(f.dryness, 0.65));
}

/**
 * What the biome makes of a point of the floor (ground-plan.js env, E): how closed the forest is over it, how
 * open and grassy, how lit. Asked for every candidate plant, so it is cheap.
 */
export function groundEnv(isle, x, z, E) {
  if (!BIOMES_ON) return E;
  const b = biomeOf(isle);
  E.mud = 0; E.bare = 0; E.dark = 0;
  if (b === 'home' || b === 'sandbank') return E;
  const into = smooth(0.5, 6, E.inland) * (1 - E.trail);
  if (b === 'palm') {
    E.forest *= 0.4;
    E.glade = Math.max(E.glade, 0.7 * into);
    E.light = Math.max(E.light, 0.72);
  } else if (b === 'scrub') {
    // grass everywhere but under the thickets
    const thicket = smooth(0.6, 0.7, quilt(x, z, 0.03, isle.seed + 7));
    E.forest *= 0.15 + 0.6 * thicket;
    E.glade = Math.max(E.glade, 0.95 * into * (1 - 0.7 * thicket));
    E.light = Math.max(E.light, 0.85 - 0.3 * thicket);
  }
  // the mud where mangroves stand (on any island that has them: biome.js groundLook paints it)
  E.mud = E.inland < 5 ? mangroveAt(E.a, isle) * (1 - smooth(2, 5, E.inland)) : 0;
  if (isle.high) {
    const q = zoneAt(x, z, isle, E.y);
    E.bare = q.bare;
    if (b === 'volcanic') {
      // the lowland wood is thin: half grass and fern (and the stones on the lava and cinders are black)
      E.dark = q.bare;
      E.forest *= q.forest * 0.65;
      E.glade = Math.max(E.glade, (0.35 + 0.6 * q.open) * into * (1 - q.bare));
      E.light = Math.max(E.light, 0.5 + 0.5 * q.open);
    } else {
      E.forest = Math.max(E.forest * (1 - q.open), q.cloud);
      E.glade = Math.max(E.glade, q.open * into * (1 - q.bare * 0.7));
      E.light = q.open > 0.5 ? Math.max(E.light, 0.9) : E.light * (1 - 0.35 * q.cloud);
    }
    // (and the lava is strewn with its own rubble: the floor's rocks come with hills)
    E.hill = Math.max(E.hill, q.up, b === 'volcanic' ? 0.7 * q.bare : 0);
  }
  return E;
}

/** What the beach throws up and the grass of the open shore: none of it in the mangroves' mud. */
const NOT_IN_MUD = new Set(['wrack', 'creeper', 'beachGrass', 'driftwood', 'coconuts', 'shrubBeach', 'turf', 'flowers', 'palmling', 'frond', 'rock', 'tallGrass']);
/** On the bare top of a mountain only stone, and a little grass and sedge in the lee of it. */
const ON_BARE = new Set(['rock', 'outcrop', 'tallGrass', 'sedge']);

/** Whether a plant is refused here (ground-plan.js emit), by what the biome made of the point (groundEnv). */
export function refuse(name, E, x, z) {
  if (E.mud > 0.4 && NOT_IN_MUD.has(name)) return true;
  if (E.bare > 0.5 && (!ON_BARE.has(name) || ((name === 'tallGrass' || name === 'sedge') && quilt(x, z, 0.3, 5) > 0.35))) return true;
  return false;
}
