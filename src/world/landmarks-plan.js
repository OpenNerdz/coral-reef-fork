// Things to find inland: ruins, lookouts, what was left behind. (Planned here; drawn by landmarks.js.)
//
// Each stands on its own bit of ground: levelled (carve.js), claimed, and kept clear of the streams, the caves and
// whatever grows (keepClear), the forest closing round it.
//   lookout   on the top of every high island: a cairn by a survey pillar, or a rough timber platform
//   terrace   a walled terrace, steps up its front, half fallen         (ruins: two to four in a world, mostly
//   tower     the stump of a round tower, its fallen stones round it     on the low jungle islands, each kind
//   stones    a row of standing stones, two of them down                 at most once)
//   hut       a stone hut fallen in, its hearth still in the corner
//   camp      an old survey camp: a tent's frame down, crates, a tripod (left behind: one or two in a world)
//   hull      a boat's hull thrown up on a cay
//   shelter, post, dinghy: on the cays and sandbanks, a driftwood shelter, a marker post, a wrecked dinghy
import { rng, smooth } from '../core/noise.js';
import { SEED } from '../core/config.js';
import { ISLANDS } from './archipelago.js';
import { heightAt, biomeAt, coastline, beachWidth, placeAt, trailAt } from './isle-shape.js';
import { registerCarve, natural, claim, claimed } from './carve.js';
import { caveClear } from './caves-plan.js';
import { wetAt } from './streams-plan.js';

const TAU = Math.PI * 2;
const r = rng(SEED * 389 + 71);
const PLANS = [];

/** Levels a pad of radius `pad` at (x, z) to height y, the ground easing back to its own over `ease` metres round it. */
function level(isle, x, z, pad, y, ease = 5) {
  registerCarve(isle, {
    x, z, r: pad + ease + 1,
    apply(px, pz, gy) {
      const d = Math.hypot(px - x, pz - z);
      return y + (gy - y) * smooth(pad, pad + ease, d);
    },
  });
}

/** The ground's height round (x, z) within r, as it was: its mean, lowest and highest. */
function survey(isle, x, z, rad) {
  let sum = 0, lo = Infinity, hi = -Infinity, n = 0;
  for (let k = 0; k < 13; k++) {
    const a = k * 2.39996, d = rad * Math.sqrt(k / 12);
    const y = heightAt(x + Math.cos(a) * d, z + Math.sin(a) * d, isle);
    sum += y; lo = Math.min(lo, y); hi = Math.max(hi, y); n++;
  }
  return { mean: sum / n, lo, hi };
}

/** Whether a pad of radius rad at (x, z) is free: nobody's claim, no cave, no water, nothing of ours near. */
const free = (isle, x, z, rad) => !claimed(isle, x, z, rad + 3) && !caveClear(isle, x, z, rad + 3) && wetAt(x, z) < 0.05
  && PLANS.every((p) => p.isle !== isle || Math.hypot(p.x - x, p.z - z) > p.r + rad + 25);

/** Settles a landmark: levelled (when it stands inland), claimed, listed. */
function place(isle, kind, x, z, pad, { y = null, carve = true, yaw = r() * TAU, ...more } = {}) {
  const ground = natural(() => survey(isle, x, z, pad));
  const at = y ?? ground.mean;
  if (carve) level(isle, x, z, pad, at, Math.max(4, Math.min(9, Math.abs(ground.hi - ground.lo) * 1.5)));
  claim(isle, x, z, pad + 2, kind);
  const p = { kind, isle, x, z, y: at, r: pad, yaw, seed: r() * 1000, ...more };
  PLANS.push(p);
  return p;
}

/**
 * Looks over an island for ground for a pad of radius rad: inland, gently sloping, free; nearer a path if it can be
 * (where you would come on it). Returns { x, z } or null.
 */
function findSite(isle, rad, { slope = 0.22, inland = 22, path = 0.6, tries = 500, minY = 2 } = {}) {
  let best = null, bestScore = -Infinity;
  for (let i = 0; i < tries; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * isle.r * 0.95;
    const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
    const b = biomeAt(x, z, isle);
    if (b.inland < inland || b.y < minY) continue;
    const s = natural(() => survey(isle, x, z, rad));
    if (s.hi - s.lo > slope * rad * 2) continue;
    if (!free(isle, x, z, rad)) continue;
    // in sight of a path: the strongest path within 15 m
    let near = b.trail;
    for (let k = 0; k < 6 && near < 0.9; k++) near = Math.max(near, trailAt(x + Math.cos(k) * 12, z + Math.sin(k) * 12, isle));
    const score = (near > path ? 1 : 0) + near * 0.5 - (s.hi - s.lo) * 0.3 + r() * 0.4;
    if (score > bestScore) { bestScore = score; best = { x, z }; }
  }
  return best;
}

natural(() => {
  const high = ISLANDS.filter((i) => i.high);
  const jungle = ISLANDS.filter((i) => i.kind === 'jungle' && !i.high);
  const cays = ISLANDS.filter((i) => i.kind === 'cay');
  const banks = ISLANDS.filter((i) => i.kind === 'sandbank');

  // ---- the tops of the high islands
  for (const isle of high) {
    heightAt(isle.x, isle.z, isle);
    const g = isle.chart;
    let best = -Infinity, bx = isle.x, bz = isle.z;
    for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
      const y = g.data[j * g.n + i];
      if (y > best) { best = y; bx = g.x0 + i * 3.5; bz = g.z0 + j * 3.5; }
    }
    // (the highest point from the chart, then the true top near it)
    let tx = bx, tz = bz, ty = heightAt(bx, bz, isle);
    for (let k = 0; k < 60; k++) {
      const a = k * 2.39996, d = 4 * Math.sqrt(k / 59);
      const y = heightAt(bx + Math.cos(a) * d, bz + Math.sin(a) * d, isle);
      if (y > ty) { ty = y; tx = bx + Math.cos(a) * d; tz = bz + Math.sin(a) * d; }
    }
    const style = r() < 0.55 ? 'cairn' : 'platform';
    // the top shaved off to a small level crown, a little under the true top
    const s = survey(isle, tx, tz, 4.5);
    place(isle, 'lookout', tx, tz, 4.5, { y: Math.max(s.mean, ty - 1.2), style, name: style === 'cairn' ? 'a cairn on the summit' : 'a lookout on the summit' });
  }

  // ---- ruins: two to four, mostly on the low jungle islands, each kind once
  const kinds = ['terrace', 'tower', 'stones', 'hut'];
  for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
  const ruins = 2 + Math.floor(r() * 3);
  const pads = { terrace: 6.5, tower: 6, stones: 6.5, hut: 4.5 };
  const names = { terrace: 'a ruined terrace', tower: 'a ruined tower', stones: 'a row of standing stones', hut: 'a fallen stone hut' };
  for (let k = 0; k < ruins; k++) {
    const kind = kinds[k];
    const order = [...jungle, ...(r() < 0.35 ? high : [])].sort(() => r() - 0.5);
    // (a low island first, then any)
    const pool = k < jungle.length ? [jungle[k % jungle.length], ...order] : order;
    for (const isle of pool) {
      const site = findSite(isle, pads[kind], { minY: isle.high ? 8 : 2 });
      if (site) { place(isle, kind, site.x, site.z, pads[kind], { name: names[kind] }); break; }
    }
  }

  // ---- left behind: one or two of an old survey camp in the forest and a boat's hull up on a cay's sand
  const left = (cays.length && r() < 0.5 ? ['camp', 'hull'] : ['camp']).sort(() => r() - 0.5);
  for (const kind of left) {
    if (kind === 'hull') {
      // up on the sand of a cay, beyond the reach of the waves, its keel to the sea
      const isle = r.pick(cays), a = r() * TAU, w = beachWidth(a, isle);
      const p = placeAt(a, w * 0.62, isle);
      if (!caveClear(isle, p.x, p.z, 4)) place(isle, 'hull', p.x, p.z, 4, { carve: false, y: p.y, yaw: a + Math.PI / 2 + (r() - 0.5) * 0.5, name: 'a boat thrown up on the sand' });
      continue;
    }
    for (const isle of [...high, ...jungle].sort(() => r() - 0.5)) {
      const site = findSite(isle, 6, { slope: 0.18, minY: isle.high ? 20 : 2 });
      if (site) { place(isle, kind, site.x, site.z, 6, { name: 'an old survey camp' }); break; }
    }
  }

  // ---- the cays and sandbanks: a small thing on each, up the sand
  const small = ['shelter', 'post', 'dinghy'];
  const smallNames = { shelter: 'a driftwood shelter', post: 'a marker post', dinghy: 'a wrecked dinghy' };
  for (const isle of [...cays, ...banks]) {
    if (PLANS.some((p) => p.isle === isle)) continue;
    const kind = isle.kind === 'sandbank' ? r.pick(['post', 'dinghy']) : r.pick(small);
    for (let t = 0; t < 12; t++) {
      const a = r() * TAU, w = beachWidth(a, isle), edge = coastline(a, isle);
      // a cay: just in from the top of the sand, where there is any; a sandbank: its crest
      const s = isle.kind === 'cay' && edge > w + 8 ? w + 2.5 : Math.min(edge * 0.6, w * 0.75);
      const p = placeAt(a, s, isle);
      if (p.y < 0.6) continue;
      place(isle, kind, p.x, p.z, 2.2, { carve: isle.kind === 'cay' && s > w, y: isle.kind === 'cay' && s > w ? undefined : p.y, yaw: a + (r() - 0.5) * 1.2, name: smallNames[kind] });
      break;
    }
  }
});
PLANS.forEach((p, i) => { p.id = i; });

/** For landmarks.js: every landmark as planned. */
export const LANDMARK_PLANS = PLANS;

/** Every landmark: { id, kind, name (as the chart has it), isle (id), x, y, z (its middle, on its ground), r }. */
export const LANDMARKS = PLANS.map((p) => ({ id: p.id, kind: p.kind, name: p.name, isle: p.isle.id, x: p.x, y: heightAt(p.x, p.z, p.isle), z: p.z, r: p.r }));

/** Whether (x, z) on `isle` is on a landmark's ground (its pad, with `pad` to spare). */
function landmarkClear(isle, x, z, pad) {
  for (const p of PLANS) if (p.isle === isle && Math.hypot(x - p.x, z - p.z) < p.r + pad + 0.5) return true;
  return false;
}

/** Whether nothing should grow or lie at (x, z) on `isle`: a cave's rock and mouth, a landmark's ground. */
export function keepClear(isle, x, z, pad = 0) {
  return caveClear(isle, x, z, pad) || landmarkClear(isle, x, z, pad);
}
