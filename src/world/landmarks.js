// Things to find inland (planned by landmarks-plan.js): the summit lookouts, the ruins, what was left behind and
// the small things on the cays. The stone is the islands' own, the grey lava mostly and the buff ash, laid dry in
// courses of blocks of uneven length, each knocked out of square in facets, two faces to a wall with rubble
// between; years of forest on it: dark lichen, moss on every top, roots down over it, the fallen lying round.
// Timber, canvas, paint and metal are built-kit.js's, so all of it lights as the jetty and the boat do by day, at
// dusk and at night. Each is built the first time you come within reach of it.
import * as THREE from 'three/webgpu';
import { Fn, attribute, positionWorld, normalWorld, float, vec2, vec3, color, mix, smoothstep, texture, pow, abs, dot } from 'three/tsl';
import { LANDMARK_PLANS, LANDMARKS, keepClear } from './landmarks-plan.js';
import { heightAt } from './isle-shape.js';
import { rockNormal } from './cliffs.js';
import { W as weather } from './weather-uniforms.js';
import { detailTexture, toViewNormal } from '../render/surface-detail.js';
import { uniforms } from '../render/optics.js';
import { BuiltBuilder, KIND, builtMaterial } from './built-kit.js';
import { rng, noise3 } from '../core/noise.js';
import { TIER } from '../core/config.js';
import { warm } from '../core/warm.js';

export { LANDMARKS, keepClear };

const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** Built within this of you, shown within SHOW. */
const NEAR = 420, SHOW = 1100;

// ------------------------------------------------------------------------------------------------- stone

let stoneMat = null;
/**
 * Worked stone of the islands' own rock, years in the forest: per vertex aStone = (tone, stone, moss, occlusion),
 * stone 1 the grey lava, 0 the buff ash, 2 cast and whitewashed (the survey pillar). Lichen dark and pale, moss
 * on the tops and creeping down.
 */
function stoneMaterial() {
  if (stoneMat) return stoneMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.name = 'landmark-stone';
  const st = attribute('aStone', 'vec4'), n0 = normalWorld;
  const albedo = Fn(() => {
    const wp = positionWorld, tex = detailTexture();
    const w0 = pow(abs(n0), vec3(4));
    const w = w0.div(dot(w0, vec3(1)));
    const tri = (s) => texture(tex, wp.zy.mul(s)).mul(w.x).add(texture(tex, wp.xz.mul(s)).mul(w.y)).add(texture(tex, wp.xy.mul(s)).mul(w.z));
    const big = tri(0.09), mid = tri(0.45), fine = tri(1.7);
    const tone = st.x, kind = st.y, mossy = st.z;
    const lava = mix(color('#77736a'), color('#948e83'), mid.b);
    const ash = mix(color('#8c8473'), color('#a39883'), mid.b);
    const cast = mix(color('#c9c5b8'), color('#d8d4c6'), fine.b);
    const c = mix(ash, lava, kind.min(1)).mul(tone.mul(0.3).add(0.8)).toVar();
    // the pillar: whitewash streaked grey where the rain runs off its top
    const streak = texture(tex, vec2(wp.x.add(wp.z).mul(1.3), wp.y.mul(0.08))).b;
    const washed = mix(cast, color('#77746b'), smoothstep(0.55, 0.8, streak).mul(0.55));
    c.assign(mix(c, washed, smoothstep(1.5, 1.6, kind)));
    c.mulAssign(fine.b.mul(0.26).add(0.84));
    // cracks
    c.mulAssign(float(1).sub(smoothstep(0.03, 0.008, tri(0.3).r).mul(0.45)));
    // lichen: dark blotches over most of it, pale rosettes here and there
    c.assign(mix(c, color('#3c3d36'), smoothstep(0.58, 0.74, mid.a.add(big.g.sub(0.5).mul(0.4))).mul(0.45)));
    c.assign(mix(c, color('#c4c4b0'), smoothstep(0.78, 0.86, fine.g.add(mid.a.mul(0.15))).mul(0.5)));
    // moss: thick on what faces up, creeping down the sides in tongues; bright and green where it is thick, so it
    // stands off the grey of the stone
    const up = smoothstep(0.2, 0.75, n0.y.add(mid.g.sub(0.5).mul(0.7)));
    const tongue = smoothstep(0.5, 0.68, big.b.add(mid.g.mul(0.3)).add(mossy.mul(0.25)).sub(0.2));
    const moss = mossy.mul(up.add(tongue.mul(0.6)).min(1));
    const thick = smoothstep(0.45, 0.9, moss.add(fine.a.sub(0.5).mul(0.3)));
    c.assign(mix(c, mix(mix(color('#2f4318'), color('#566b28'), fine.a), color('#67802e'), thick.mul(mid.b)), moss.mul(0.94)));
    c.mulAssign(mix(float(0.6), float(1), st.w));
    c.mulAssign(float(1).sub(weather.wet.mul(0.3)));
    return c;
  })();
  m.colorNode = albedo;
  m.normalNode = Fn(() => toViewNormal(rockNormal(positionWorld, n0)))();
  m.aoNode = mix(float(0.5), float(1), st.w);
  // (the sky's bounce, which is most of the light a stone in the forest's shade gets: as the cliffs have it)
  m.emissiveNode = albedo.mul(mix(uniforms.airGroundFill.mul(0.6), uniforms.airSkyFill, n0.y.mul(0.5).add(0.5))).mul(st.w.mul(0.6).add(0.15)).mul(0.9);
  stoneMat = m;
  return m;
}

/** A cube's faces, three by three each, as separate triangles: each facet its own flat normal. */
const CUBE = new THREE.BoxGeometry(2, 2, 2, 3, 3, 3).toNonIndexed().attributes.position.array;

/** Stone, as worked blocks and rough stones, for one landmark. */
class Stone {
  constructor() { this.position = []; this.normal = []; this.stone = []; }

  /**
   * A block centred at c, half sizes (sx, sy, sz), turned by `yaw`, tipped by `tip` and `roll`: dressed square
   * once, now its edges knocked off, its faces out of true in facets; `rough` 0 a dressed block .. 1 a field
   * stone; `taper` narrows it upward. look = { tone, hard, moss, ao }.
   */
  block(c, sx, sy, sz, yaw, look, R, { tip = 0, roll = 0, rough = 0.25, taper = 0 } = {}) {
    const ph = R() * 100;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tip, yaw, roll, 'YXZ'));
    // (the edges worn round: the lower e, the rounder)
    const e = 9.5 - rough * 5, j = 0.05 + rough * 0.2;
    const v = new THREE.Vector3(), tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const ab = new THREE.Vector3(), ac = new THREE.Vector3();
    for (let i = 0; i < CUBE.length; i += 9) {
      for (let t = 0; t < 3; t++) {
        const x = CUBE[i + t * 3], y = CUBE[i + t * 3 + 1], z = CUBE[i + t * 3 + 2];
        // (the jitter keyed on the corner, so every facet that shares it moves it the same)
        const k = (Math.abs(x) ** e + Math.abs(y) ** e + Math.abs(z) ** e) ** (1 / e);
        const chip = 1 + j * noise3(x * 0.8 + ph, y * 0.8, z * 0.8 - ph) - (Math.abs(x) + Math.abs(y) + Math.abs(z) > 2.9 ? j * 0.6 * (0.5 + 0.5 * noise3(x + ph, y - ph, z)) : 0);
        const narrow = 1 - taper * (y + 1) * 0.5;
        v.set((x / k) * sx * chip * narrow, (y / k) * sy * chip, (z / k) * sz * chip * narrow).applyQuaternion(q).add(c);
        tri[t].copy(v);
      }
      ab.subVectors(tri[1], tri[0]); ac.subVectors(tri[2], tri[0]);
      const n = ab.cross(ac).normalize();
      for (let t = 0; t < 3; t++) {
        this.position.push(tri[t].x, tri[t].y, tri[t].z);
        this.normal.push(n.x, n.y, n.z);
        // (what faces down is in the dark of the ground or the block under it)
        this.stone.push(look.tone, look.hard, look.moss, look.ao * (n.y < -0.5 ? 0.45 : 1));
      }
    }
  }

  /** A rough stone lying on the ground or on others: a field stone, flatter than it is wide. */
  lump(c, rx, ry, rz, look, R, { floor = -Infinity, rough = 0.8 } = {}) {
    const y = Math.max(c.y, floor + ry * 0.6);
    this.block(V(c.x, y, c.z), rx, ry, rz, R() * TAU, look, R, { rough, tip: (R() - 0.5) * 0.3, roll: (R() - 0.5) * 0.3 });
  }

  build() {
    if (!this.position.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aStone', new THREE.Float32BufferAttribute(this.stone, 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** A block's look: one of the island's two stones (mostly the grey), its own shade, mossed as much as `moss`. */
const lookOf = (R, moss = 0.6) => ({ tone: R(), hard: R() < 0.7 ? 1 : 0, moss: moss * (0.6 + 0.8 * R()), ao: 1 });

const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ------------------------------------------------------------------------------------------------- the pieces

/**
 * Everything one landmark is made of, in the landmark's own frame turned to world (its middle at (p.x, y, p.z),
 * u across and w forward, turned by `yaw`): stone S, built things B, the solids you walk into (circles with the
 * height of their tops) and what you can stand on (`decks`: rectangles in the landmark's frame and their heights).
 */
function make(p) {
  const R = rng(p.seed * 7 + 13);
  const S = new Stone(), B = new BuiltBuilder();
  const solids = [], decks = [];
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  /** World point from the landmark's frame, h above the ground there (or above the pad's level). */
  const W = (u, w, h = 0, onGround = true) => {
    const x = p.x + u * cy - w * sy, z = p.z + u * sy + w * cy;
    return V(x, (onGround ? heightAt(x, z, p.isle) : p.y) + h, z);
  };
  /** The yaw that lays a block's length along the frame's direction phi (0 along u, pi/2 along w). */
  const along = (phi) => -(p.yaw + phi);
  const solid = (u, w, r, top) => { const q = W(u, w); solids.push({ x: q.x, z: q.z, r, top: q.y + top }); };
  const root = (pts, r) => B.tube(pts, (t) => r * (1 - t * 0.7), KIND.DARK, { sides: 5, seed: R() * 9 });
  const y0 = p.y;

  /**
   * One course-laid face of blocks centred at (u, w) along direction phi, `len` long: lengths uneven, joints
   * broken from the course below. top(t) the height the wall stands to at t (0..1 along it), skip(t, k) leaves
   * a block out (a doorway). Two faces make a wall; the rubble between them shows along the broken top.
   */
  // (one course of a wall's face from yb up, ch high: stones of all lengths, each a little more or less than the
  // course's height, set a little in or out; the top course broken, stones gone from it or knocked askew)
  const course = (u0, w0, phi, len, k, yb, ch, top, skip, depth, core) => {
    const du = Math.cos(phi), dw = Math.sin(phi);
    let s = k % 2 ? 0 : -0.25 - R() * 0.15;
    while (s < len - 0.04) {
      const bl = Math.min(len - Math.max(s, 0), 0.26 + R() ** 1.4 * 0.85 - (s < 0 ? -s : 0));
      const a = Math.max(s, 0), mid = a + bl / 2, t = mid / len, tp = top(t);
      s = a + bl;
      if (bl < 0.12 || yb + ch * 0.5 > tp || skip(t, k)) continue;
      const last = yb + ch * 1.5 > tp;
      if (last && R() < 0.22) continue;
      const hy = ch * (0.5 - 0.01) * (0.86 + R() * 0.2), dd = depth * (0.85 + R() * 0.35);
      const c = W(u0 + du * mid, w0 + dw * mid, 0, false);
      c.y = y0 + yb + hy - 0.03;
      const askew = last ? 0.18 : 0.05;
      S.block(c, bl * 0.5 - 0.012, hy, dd, along(phi) + (R() - 0.5) * askew, lookOf(R, last ? 0.95 : 0.22), R, { rough: 0.25 + R() * 0.25, roll: (R() - 0.5) * askew, tip: (R() - 0.5) * askew * 0.8 });
      if (last && core) {
        // the rubble core showing along the broken top, mossed over
        const cc = W(u0 + du * mid + core.u, w0 + dw * mid + core.w, 0, false);
        cc.y = y0 + yb + ch * 0.95;
        S.lump(cc, bl * 0.35, 0.09, core.d, lookOf(R, 1), R);
      }
    }
  };
  /** A straight dry-stone wall, th thick, from (u0, w0) to (u1, w1). */
  const wall = (u0, w0, u1, w1, { th = 0.6, ch = 0.36, top, skip = () => false }) => {
    const len = Math.hypot(u1 - u0, w1 - w0), phi = Math.atan2(w1 - w0, u1 - u0);
    const nu = -Math.sin(phi), nw = Math.cos(phi);
    let hi = 0;
    for (let t = 0; t <= 1.001; t += 0.05) hi = Math.max(hi, top(t));
    const off = th / 2 - 0.17;
    // courses of differing heights, thick at the foot
    for (let k = 0, yb = 0; yb < hi; k++) {
      const chk = ch * (k === 0 ? 1.15 : 0.7 + R() * 0.55);
      course(u0 + nu * off, w0 + nw * off, phi, len, k, yb, chk, top, skip, 0.17, { u: -nu * off, w: -nw * off, d: off * 0.9 });
      course(u0 - nu * off, w0 - nw * off, phi, len, k, yb, chk, top, skip, 0.17, null);
      yb += chk;
    }
    const n = Math.ceil(len / 0.5);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (skip(t, 0)) continue;
      solid(u0 + (u1 - u0) * t, w0 + (w1 - w0) * t, th / 2 + 0.1, top(t));
    }
  };
  /** Blocks fallen from a wall: tumbled about (u, w) within `spread`, bedded in the soil. */
  const fallen = (u, w, spread, n, ch = 0.36) => {
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, d = Math.sqrt(R()) * spread;
      const sx = 0.22 + R() * 0.22, sz = 0.16 + R() * 0.04;
      const c = W(u + Math.cos(a) * d, w + Math.sin(a) * d, ch * 0.32 - R() * 0.08);
      S.block(c, sx, ch * 0.48, sz, R() * TAU, lookOf(R, 0.9), R, { rough: 0.4, tip: (R() - 0.5) * 0.9, roll: (R() - 0.5) * 0.7 });
    }
  };

  switch (p.kind) {
    case 'tower': {
      // a round tower's stump: high on one side, down to its lowest courses on the other, a doorway with its
      // lintel in the high side; its stones tumbled out on the low side; roots down over the wall
      const rad = 2.3 + R() * 0.4, th = 0.62, ch = 0.36, brk = R() * TAU, H = 3.2 + R() * 1.2;
      const top = (a) => H * (0.12 + 0.88 * (0.5 + 0.5 * Math.cos(a - brk)) ** 1.6) + 0.4 * noise3(a * 2.2, p.seed, 1.7);
      const door = brk + (R() - 0.5) * 0.6, doorRows = 5;
      let hi = 0;
      for (let i = 0; i < 64; i++) hi = Math.max(hi, top((i / 64) * TAU));
      for (let k = 0; k * ch < hi; k++) {
        for (const [r, depth] of [[rad - 0.17, 0.17], [rad - th + 0.17, 0.17]]) {
          let a = (k % 2) * 0.2 + R() * 0.1;
          const end = a + TAU;
          while (a < end - 0.02) {
            const da = Math.min((0.3 + R() ** 1.4 * 0.75) / rad, end - a), am = a + da / 2, yb = k * ch, tp = top(am);
            a += da;
            if (yb + ch * 0.5 > tp) continue;
            if (k < doorRows && Math.abs(angle(am - door)) < 0.5 / rad) continue;
            const last = yb + ch * 1.5 > tp;
            // (the top course broken: stones gone from it, the rest knocked askew)
            if (last && R() < 0.22) continue;
            const hy = (ch * 0.5 - 0.01) * (0.86 + R() * 0.16), askew = last ? 0.16 : 0.05;
            const c = W(Math.cos(am) * r, Math.sin(am) * r, 0, false);
            c.y = y0 + yb + hy - 0.03;
            S.block(c, (da * r) * 0.5 - 0.012, hy, depth * (0.85 + R() * 0.35), along(am + Math.PI / 2) + (R() - 0.5) * askew, lookOf(R, last ? 0.95 : 0.22), R, { rough: 0.25 + R() * 0.25, roll: (R() - 0.5) * askew, tip: (R() - 0.5) * askew * 0.8 });
            if (last && r > rad - 0.3) {
              const cc = W(Math.cos(am) * (rad - th / 2), Math.sin(am) * (rad - th / 2), 0, false);
              cc.y = y0 + yb + ch * 0.95;
              S.lump(cc, da * rad * 0.35, 0.09, 0.12, lookOf(R, 1), R);
            }
          }
        }
      }
      // the lintel over the doorway
      if (top(door) > (doorRows + 1) * ch) {
        const c = W(Math.cos(door) * (rad - th / 2), Math.sin(door) * (rad - th / 2), 0, false);
        c.y = y0 + doorRows * ch + ch * 0.5;
        S.block(c, 0.75, ch * 0.5, th * 0.5, along(door + Math.PI / 2), lookOf(R, 0.6), R, { rough: 0.2 });
      }
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * TAU;
        if (Math.abs(angle(a - door)) < 0.5 / rad) continue;
        solid(Math.cos(a) * (rad - th / 2), Math.sin(a) * (rad - th / 2), th / 2 + 0.12, top(a));
      }
      // the fallen, out on the low side and inside
      const low = brk + Math.PI;
      fallen(Math.cos(low) * (rad + 1.4), Math.sin(low) * (rad + 1.4), 1.8, 16, ch);
      fallen(Math.cos(low) * (rad - 1.2), Math.sin(low) * (rad - 1.2), 0.8, 5, ch);
      for (let i = 0; i < 4; i++) {
        const a = brk + (R() - 0.5) * 2.2, t = Math.max(0.6, top(a) - 0.1), pts = [];
        for (let k = 0; k <= 12; k++) {
          const f = k / 12, down = Math.min(1, f / 0.7), out = Math.max(0, (f - 0.7) / 0.3);
          const r = rad + 0.04 + 0.05 * Math.sin(f * 11 + i) + out * 1.4;
          const q = W(Math.cos(a + f * 0.25) * r, Math.sin(a + f * 0.25) * r, 0, false);
          q.y = y0 + Math.max(0.03, t * (1 - down)) + 0.05;
          pts.push(q);
        }
        root(pts, 0.05 + R() * 0.03);
      }
      break;
    }
    case 'stones': {
      // a row of standing stones down the long axis, rough slabs set on end and leaning; two of them down
      const n = 5 + Math.floor(R() * 3), step = 1.9, down = new Set([Math.floor(R() * n), Math.floor(R() * n)]);
      for (let i = 0; i < n; i++) {
        const w = (i - (n - 1) / 2) * step + (R() - 0.5) * 0.4, h = 1.4 + R() * 1.2, wid = 0.38 + R() * 0.22, th = 0.2 + R() * 0.08;
        const look = lookOf(R, 0.45);
        if (down.has(i)) {
          // fallen across the row, half sunk; the hollow of its socket left
          const c = W(h * 0.45, w, th * 0.5);
          S.block(c, wid, h * 0.5, th, along(Math.PI / 2), look, R, { tip: Math.PI / 2 + (R() - 0.5) * 0.12, rough: 0.5, taper: 0.2 });
          solid(h * 0.2, w, 0.45, 0.5); solid(h * 0.7, w, 0.45, 0.5);
          continue;
        }
        const c = W((R() - 0.5) * 0.3, w, h * 0.5 - 0.3);
        S.block(c, wid, h * 0.5, th, along(Math.PI / 2) + (R() - 0.5) * 0.3, look, R, { tip: (R() - 0.5) * 0.14, roll: (R() - 0.5) * 0.14, rough: 0.5, taper: 0.22 });
        solid(0, w, wid + 0.1, h);
        // packing stones round its foot
        for (let k = 0; k < 4; k++) S.lump(W((R() - 0.5) * 1.1, w + (R() - 0.5) * 0.8, 0.04), 0.16 + R() * 0.08, 0.09, 0.13, lookOf(R, 0.8), R);
      }
      break;
    }
    case 'terrace': {
      // a walled terrace: a platform held up by dry-stone walls, flagged on top, steps up the middle of its front;
      // one front corner has given way and spilled its blocks and its earth
      const L = 4, D = 2.8, H = 1.08, th = 0.6, gap = R() < 0.5 ? -1 : 1;
      const broken = (t) => H * (1 - 0.8 * Math.min(1, Math.max(0, (t - 0.62) / 0.3))) + 0.05;
      const flat = () => H;
      const E = L + th / 2;
      wall(-E * gap, -D, E * gap, -D, { th, top: broken });
      wall(E, D, -E, D, { th, top: flat });
      wall(gap * L, D - th / 2, gap * L, -D + th / 2, { th, top: (t) => broken(0.55 + t * 0.4) });
      wall(-gap * L, -D + th / 2, -gap * L, D - th / 2, { th, top: flat });
      // the earth inside, turfed and mossed, and its flags, some lifted, some gone
      S.block(W(0, 0, 0, false).setY(y0 + H * 0.5 - 0.05), L - 0.1, H * 0.5, D - 0.1, along(0), { tone: 0.15, hard: 0, moss: 1, ao: 0.75 }, R, { rough: 0.05 });
      for (let u = -L + 0.75; u < L - 0.5; u += 0.95) for (let w = -D + 0.75; w < D - 0.5; w += 0.9) {
        if (R() < 0.25 || (gap * u > L * 0.55 && w < -D * 0.3)) continue;
        const lifted = R() < 0.15;
        S.block(W(u + (R() - 0.5) * 0.12, w + (R() - 0.5) * 0.12, 0, false).setY(y0 + H - 0.01 + (lifted ? 0.05 : 0)), 0.42 + R() * 0.06, 0.05, 0.39 + R() * 0.05, along((R() - 0.5) * 0.08), lookOf(R, 0.75), R, { tip: lifted ? (R() - 0.5) * 0.3 : (R() - 0.5) * 0.04, roll: lifted ? (R() - 0.5) * 0.3 : (R() - 0.5) * 0.04, rough: 0.2 });
      }
      decks.push({ u0: -L + 0.1, u1: L - 0.1, w0: -D + 0.1, w1: D - 0.1, y: y0 + H + 0.04 });
      // the steps: three, worn hollow, up to the top of the front wall
      for (let k = 0; k < 3; k++) {
        const deep = (3 - k) * 0.42, top = (k + 1) * (H / 3);
        S.block(W(0, -D - th / 2 - deep / 2, 0, false).setY(y0 + top / 2 - 0.02), 0.85, top / 2, deep / 2, along(0), lookOf(R, k === 2 ? 0.6 : 0.4), R, { rough: 0.22 });
        decks.push({ u0: -0.85, u1: 0.85, w0: -D - th / 2 - deep, w1: -D - th / 2 - deep + 0.42, y: y0 + top });
      }
      decks.push({ u0: -0.85, u1: 0.85, w0: -D - th / 2, w1: -D + 0.2, y: y0 + H });
      // what spilled from the broken corner
      fallen(gap * (L - 0.4), -D - 1.2, 1.6, 14);
      for (let i = 0; i < 6; i++) S.lump(W(gap * (L - 0.6 - R() * 1.2), -D - 0.2 - R() * 1.4, 0.06), 0.3 + R() * 0.2, 0.14, 0.25, { tone: 0.1, hard: 0, moss: 1, ao: 0.8 }, R, { rough: 0.9 });
      // roots: across the top, over the back wall's edge, down its face and away over the ground
      for (let i = 0; i < 4; i++) {
        const u = (R() - 0.5) * 1.6 * L, pts = [];
        for (let k = 0; k <= 14; k++) {
          const f = k / 14, u1 = u + f * 0.6 + Math.sin(f * 7 + i) * 0.1;
          let w, h;
          if (f < 0.35) { w = D - 1.8 + (f / 0.35) * (1.8 + th / 2 + 0.05); h = H + 0.08; }
          else if (f < 0.7) { w = D + th / 2 + 0.06; h = (H + 0.08) * (1 - (f - 0.35) / 0.35) + 0.04; }
          else { w = D + th / 2 + 0.06 + ((f - 0.7) / 0.3) * 1.6; h = 0.04; }
          pts.push(W(u1, w, 0, false).setY(y0 + h));
        }
        root(pts, 0.06 + R() * 0.03);
      }
      break;
    }
    case 'hut': {
      // a small house of stone, the roof long gone: walls down to knee or chest height, a doorway in front, the
      // hearth in the back corner and the roof's timbers fallen in across the floor
      const L = 1.9, D = 1.5, th = 0.5, ch = 0.3;
      const height = (u, w) => 0.7 + 0.95 * (0.5 + 0.5 * noise3(u * 0.55, w * 0.55, p.seed * 0.013 + 3));
      const line = (u0, w0, u1, w1, door = false) => wall(u0, w0, u1, w1, {
        th, ch,
        top: (t) => height(u0 + (u1 - u0) * t, w0 + (w1 - w0) * t),
        skip: door ? (t) => Math.abs(t - 0.5) < 0.12 : () => false,
      });
      const E = L + th / 2;
      line(-E, -D, E, -D, true);
      line(E, D, -E, D);
      line(L, -D + th / 2, L, D - th / 2);
      line(-L, D - th / 2, -L, -D + th / 2);
      // the hearth: a flat stone, a curb, the charcoal of the last fire
      const h = W(L - 0.7, D - 0.65, 0);
      S.block(h.clone().setY(h.y + 0.03), 0.42, 0.04, 0.38, along(0.2), { tone: 0.1, hard: 1, moss: 0.05, ao: 0.6 }, R, { rough: 0.3 });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI + Math.PI;
        S.lump(W(L - 0.7 + Math.cos(a) * 0.5, D - 0.65 + Math.sin(a) * 0.5, 0.06), 0.13, 0.09, 0.1, { tone: 0.1, hard: 1, moss: 0.15, ao: 0.8 }, R, { floor: h.y });
      }
      for (let i = 0; i < 5; i++) B.pole(h.clone().add(V((R() - 0.5) * 0.4, 0.08, (R() - 0.5) * 0.4)), h.clone().add(V((R() - 0.5) * 0.6, 0.1, (R() - 0.5) * 0.6)), 0.035, 0.03, KIND.DARK, { tone: -1, sides: 5, cap: false, seed: i });
      // the roof's timbers: fallen in across the floor, one still up on a wall top
      for (let i = 0; i < 3; i++) {
        const u = -L + 0.6 + i * 1.2;
        B.pole(W(u - 0.4, -D + 0.4, 0.1), W(u + 0.3, D - 0.1, 0.45 + i * 0.3), 0.08, 0.07, KIND.DARK, { tone: 0.4, sides: 6, seed: i * 3 });
      }
      B.pole(W(-L - 1.2, 0.2, 0.1), W(-L + 0.3, 0.1, height(-L, 0.1) + 0.12), 0.09, 0.08, KIND.DARK, { tone: 0.6, sides: 6, seed: 9 });
      fallen(0, 0, 1.2, 5, ch);
      fallen(-L - 0.9, D * 0.3, 1.0, 5, ch);
      break;
    }
    case 'lookout': {
      if (p.style === 'cairn') {
        // a cairn of the summit's own stones, and beside it a survey pillar: cast, whitewashed, rain-streaked, a
        // bronze mark set in its top
        const cu = 1.4, cw = 0;
        for (let k = 0; k < 6; k++) {
          const rad = 1.05 * (1 - k / 6.2), n = Math.max(1, Math.round((TAU * rad) / 0.42));
          for (let i = 0; i < n; i++) {
            const a = (i / n) * TAU + k * 0.7 + R() * 0.3;
            const q = W(cu + Math.cos(a) * rad, cw + Math.sin(a) * rad, 0, false);
            q.y = y0 + 0.1 + k * 0.2;
            S.block(q, 0.2 + R() * 0.1, 0.09 + R() * 0.04, 0.16 + R() * 0.07, R() * TAU, lookOf(R, 0.25), R, { rough: 0.85, tip: (R() - 0.5) * 0.35 + Math.cos(a) * 0.2, roll: (R() - 0.5) * 0.35 });
          }
        }
        S.block(W(cu, cw, 0, false).setY(y0 + 0.5), 0.7, 0.5, 0.7, R() * TAU, lookOf(R, 0.2), R, { rough: 0.9, taper: 0.7 });
        S.block(W(cu, cw, 0, false).setY(y0 + 1.36), 0.14, 0.2, 0.12, R() * TAU, lookOf(R, 0.1), R, { rough: 0.6, tip: 0.15 });
        solid(cu, cw, 1.15, 1.4);
        const pu = -1.1, pw = 0.5, base = W(pu, pw, 0, false);
        S.block(base.clone().setY(y0 + 0.04), 0.48, 0.08, 0.48, along(0), { tone: 0.5, hard: 2, moss: 0.35, ao: 0.8 }, R, { rough: 0.15 });
        S.block(base.clone().setY(y0 + 0.66), 0.27, 0.56, 0.27, along(0), { tone: 0.5, hard: 2, moss: 0.08, ao: 1 }, R, { rough: 0.1, taper: 0.32 });
        B.pole(base.clone().setY(y0 + 1.2), base.clone().setY(y0 + 1.24), 0.06, 0.055, KIND.METAL, { sides: 10, tone: -0.5 });
        solid(pu, pw, 0.4, 1.25);
      } else {
        // a rough platform of poles, its deck at head height, steps up one side, a rail round the rest
        const s = 1.4, H = 1.5;
        for (const [u, w] of [[-s, -s], [s, -s], [s, s], [-s, s]]) {
          B.pole(W(u, w, -0.4, false), W(u, w, H + 1.1, false), 0.1, 0.085, KIND.WEATHERED, { sides: 7, tone: 0.6, seed: u + w * 3 });
          solid(u, w, 0.15, H + 1.1);
        }
        for (const w of [-s, s]) B.beam(W(-s - 0.2, w, H - 0.14, false), W(s + 0.2, w, H - 0.14, false), 0.12, 0.16, KIND.WEATHERED, { tone: 0.7, seed: w });
        for (let i = 0; i < 9; i++) {
          const u = -s + 0.15 + i * ((2 * s - 0.3) / 8);
          B.beam(W(u, -s - 0.15, H - 0.02, false), W(u, s + 0.15, H - 0.02, false), 0.3, 0.06, KIND.WEATHERED, { tone: 0.5 + R() * 0.5, seed: i * 1.7, roll: (R() - 0.5) * 0.05 });
        }
        decks.push({ u0: -s - 0.15, u1: s + 0.15, w0: -s - 0.15, w1: s + 0.15, y: y0 + H + 0.01 });
        // rails on three sides, lashed
        for (const [a, b] of [[[-s, s], [s, s]], [[s, -s], [s, s]], [[-s, -s], [-s, s]]]) {
          B.pole(W(a[0], a[1], H + 1.0, false), W(b[0], b[1], H + 1.0, false), 0.05, 0.05, KIND.WEATHERED, { sides: 6, tone: 0.8 });
          B.lashing(W(a[0], a[1], H + 1.0, false), V(0, 1, 0), 0.09, 0.12, 3, 0.012, { seed: a[0] });
        }
        // steps: rough stones piled up the open side, from the ground
        for (let k = 0; k < 3; k++) {
          const w = -s - 0.55 - (2 - k) * 0.5, top = y0 + (k + 1) * (H / 4), g = W(0, w).y - 0.1;
          S.block(W(0, w, 0, false).setY((top + g) / 2), 0.7, (top - g) / 2, 0.27, along(0) + (R() - 0.5) * 0.1, lookOf(R, 0.4), R, { rough: 0.55 });
          decks.push({ u0: -0.7, u1: 0.7, w0: w - 0.25, w1: w + 0.25, y: top });
        }
        decks.push({ u0: -0.75, u1: 0.75, w0: -s - 0.3, w1: -s - 0.05, y: y0 + H });
      }
      break;
    }
    case 'camp': {
      // a survey party's camp, years gone: the tent's frame fallen and its canvas rotted over it, crates, a drum, a
      // tripod still standing by the fire ring
      const yaw = p.yaw, ax = V(Math.cos(yaw), 0, Math.sin(yaw)), az = V(-Math.sin(yaw), 0, Math.cos(yaw));
      const box = (u, w, hx, hy, hz, kind, o = {}) => {
        const c = W(u, w, hy);
        const t = (o.turn ?? 0);
        const ex = ax.clone().applyAxisAngle(V(0, 1, 0), t).multiplyScalar(hx), ez = az.clone().applyAxisAngle(V(0, 1, 0), t).multiplyScalar(hz);
        B.box(c, ex, V(0, hy, 0), ez, kind, o);
        solid(u, w, Math.max(hx, hz) + 0.05, hy * 2);
      };
      // the tent: an A-frame at one end still up, the other end down; the ridge pole between
      const a0 = W(-1.4, 0, 1.6), a1 = W(1.4, 0, 0.25);
      for (const side of [-1, 1]) {
        B.pole(W(-1.4, side * 1.1, 0), a0, 0.03, 0.03, KIND.METAL, { sides: 6, tone: 0.3 });
        B.pole(W(1.4, side * 1.2, 0), a1, 0.03, 0.03, KIND.METAL, { sides: 6, tone: 0.3 });
      }
      B.pole(a0, a1, 0.03, 0.03, KIND.METAL, { sides: 6 });
      // the canvas: draped from the ridge to the ground either side, sagging, torn short on one side
      for (const side of [-1, 1]) {
        const n = 10, m = 6, grid = [];
        for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
          const t = i / n, f = j / m;
          const ridge = a0.clone().lerp(a1, t);
          const foot = W(-1.4 + 2.8 * t, side * (1.25 + f * 0.1), 0.03);
          const q = ridge.clone().lerp(foot, f);
          // sagging between the poles, rucked, slumped onto the ground at its foot
          q.y -= Math.sin(f * Math.PI) * 0.32 + Math.sin(t * Math.PI) * 0.15 * f + 0.06 * noise3(t * 5, f * 5, side + p.seed * 0.01);
          q.y = Math.max(q.y, heightAt(q.x, q.z, p.isle) + 0.03);
          grid.push(q);
        }
        for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
          // rotted through in places, torn away low on one side
          if ((side > 0 && i > 5 && j > 2) || noise3(i * 0.55, j * 0.55, side * 3 + p.seed * 0.01) > 0.32) continue;
          const g = (a, b) => grid[a * (m + 1) + b];
          const quad = side > 0 ? [g(i, j), g(i + 1, j), g(i + 1, j + 1), g(i, j + 1)] : [g(i, j), g(i, j + 1), g(i + 1, j + 1), g(i + 1, j)];
          B.quad(...quad, [0, 0, 1, 0, 1, 1, 0, 1], ax, KIND.CANVAS, { tone: 0.5, seed: i + j });
          B.quad(quad[0], quad[3], quad[2], quad[1], [0, 0, 1, 0, 1, 1, 0, 1], ax, KIND.CANVAS, { tone: 0.3, seed: i + j, ao: 0.5 });
        }
      }
      solid(0, 0, 1.4, 1.4); solid(-1.2, 0, 1.2, 1.6); solid(1.2, 0, 1.2, 0.5);
      box(2.6, 1.6, 0.4, 0.25, 0.3, KIND.WEATHERED, { tone: 0.7, seed: 1, turn: 0.2 });
      box(2.5, 2.3, 0.35, 0.22, 0.28, KIND.WEATHERED, { tone: 0.9, seed: 2, turn: -0.3 });
      box(3.1, 1.9, 0.3, 0.22, 0.25, KIND.WEATHERED, { tone: 0.5, seed: 3, turn: 0.7 });
      // the drum, rusted through, on its side
      B.pole(W(-2.6, 1.8, 0.3), W(-2.0, 2.3, 0.3), 0.3, 0.3, KIND.METAL, { sides: 12, tone: 0.9 });
      solid(-2.3, 2.05, 0.45, 0.6);
      // the tripod: three legs and the head where the instrument sat
      const head = W(-2.2, -1.8, 1.45);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.4; B.pole(W(-2.2 + Math.cos(a) * 0.55, -1.8 + Math.sin(a) * 0.55, 0), head, 0.022, 0.018, KIND.WEATHERED, { sides: 5, tone: -0.3 }); }
      B.pole(head, head.clone().add(V(0, 0.08, 0)), 0.09, 0.08, KIND.METAL, { sides: 8 });
      solid(-2.2, -1.8, 0.5, 1.5);
      // the fire ring
      const f = W(0.5, -2.6, 0);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; S.lump(V(f.x + Math.cos(a) * 0.45, f.y + 0.06, f.z + Math.sin(a) * 0.45), 0.13, 0.08, 0.11, lookOf(R, 0.4), R, { floor: f.y - 0.02 }); }
      break;
    }
    case 'hull': {
      // a boat's hull thrown up the sand on its side: ribs, the planking gone from the top side
      const len = 6.5, beam = 1.3, depth = 0.9, tilt = 0.5;
      const at = (t, a) => {
        // t along the keel -1..1, a round the hull's section from keel (0) to gunwale (+-1)
        const w = beam * Math.sqrt(Math.max(0, 1 - t * t)) * 0.9 + 0.08;
        const s = Math.sin(a * Math.PI / 2) * w, d = depth * (1 - Math.cos(a * Math.PI / 2)) * (0.85 + 0.15 * Math.abs(t));
        // turned on its side by `tilt`
        const u = s * Math.cos(tilt) - (d - depth * 0.3) * Math.sin(tilt), h = s * Math.sin(tilt) + (d - depth * 0.3) * Math.cos(tilt);
        return W(u, t * len * 0.5, 0, true).setY(y0 + h + 0.15 - 0.25);
      };
      for (let i = -5; i <= 5; i++) {
        const t = i / 5.6, pts = [];
        for (let k = -6; k <= 6; k++) pts.push(at(t, k / 6));
        B.tube(pts, 0.05, KIND.DARK, { sides: 4, tone: 0.3, seed: i });
      }
      B.tube(Array.from({ length: 13 }, (_, k) => at(-1 + k / 6, 0)), 0.08, KIND.DARK, { sides: 5, tone: 0.2 });
      // planks on the side in the sand, a few still on the upper side
      for (let j = -6; j <= 6; j++) {
        if (j > 1 && (j + 7) % 3) continue;
        const pts = [];
        for (let k = -7; k <= 7; k++) pts.push(at(k / 7.6, j / 6.2));
        B.tube(pts, 0.04, KIND.WEATHERED, { sides: 4, tone: 0.8, seed: j });
      }
      for (let t = -1; t <= 1.001; t += 0.25) { const q = at(t * 0.9, 0); solids.push({ x: q.x, z: q.z, r: 0.9, top: q.y + 0.8 }); }
      break;
    }
    case 'dinghy': {
      // a small boat, upside down and half buried in the sand, its stern stove in
      const len = 3.1, beam = 0.65;
      for (let i = -4; i <= 4; i++) {
        const t = i / 4.4, w = beam * Math.sqrt(1 - t * t) + 0.05, pts = [];
        for (let k = -5; k <= 5; k++) { const a = (k / 5) * Math.PI * 0.5; pts.push(W(Math.sin(a) * w, t * len * 0.5, 0.35 - (1 - Math.cos(a)) * 0.55 + 0.05)); }
        if (i > 2) pts.splice(0, 4);
        B.tube(pts, 0.03, KIND.WEATHERED, { sides: 4, tone: 0.9, seed: i });
      }
      for (let j = -4; j <= 4; j++) {
        const pts = [];
        for (let k = -6; k <= 5; k++) { const t = k / 6.6, w = beam * Math.sqrt(1 - t * t) + 0.05, a = (j / 4) * Math.PI * 0.5; pts.push(W(Math.sin(a) * w, t * len * 0.5, 0.35 - (1 - Math.cos(a)) * 0.55 + 0.04)); }
        B.tube(pts, 0.025, j % 2 ? KIND.PAINT : KIND.WEATHERED, { sides: 4, tone: 0.5, seed: j });
      }
      solid(0, 0.6, 0.7, 0.4); solid(0, -0.6, 0.7, 0.4);
      break;
    }
    case 'post': {
      // a marker post: a tall weathered pole, its top banded with paint, a cross-board, guyed with rope, stones
      // piled round its foot
      const foot = W(0, 0, -0.5), top = W(0.05, 0.03, 3.4);
      B.pole(foot, top, 0.12, 0.09, KIND.WEATHERED, { sides: 8, rings: 3, tone: 0.9 });
      B.pole(W(0.05, 0.03, 2.7), W(0.05, 0.03, 3.3), 0.1, 0.095, KIND.PAINT, { sides: 8, tone: 0.5, cap: false });
      B.box(W(0.05, 0.03, 2.4), V(Math.cos(p.yaw) * 0.45, 0, Math.sin(p.yaw) * 0.45), V(0, 0.07, 0), V(-Math.sin(p.yaw) * 0.03, 0, Math.cos(p.yaw) * 0.03), KIND.WEATHERED, { tone: 0.7 });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + 0.3, end = W(Math.cos(a) * 1.8, Math.sin(a) * 1.8, 0.05);
        B.tube([W(0.04, 0.02, 2.2), W(Math.cos(a) * 0.9, Math.sin(a) * 0.9, 1.0), end], 0.012, KIND.ROPE, { sides: 4 });
        S.lump(end, 0.18, 0.1, 0.15, lookOf(R, 0.05), R);
      }
      for (let i = 0; i < 8; i++) S.lump(W(Math.cos(i * 0.8) * 0.38, Math.sin(i * 0.8) * 0.38, 0.08 + (i > 5 ? 0.15 : 0)), 0.17, 0.1, 0.14, lookOf(R, 0.05), R);
      solid(0, 0, 0.45, 3.4);
      break;
    }
    case 'shelter': {
      // a lean-to of driftwood: two forked uprights, a ridge, poles leaning on it, a scrap of tarpaulin lashed on
      const H = 1.5, half = 1.3;
      const lu = W(-half, 0.6, H), ru = W(half, 0.6, H);
      B.pole(W(-half, 0.6, -0.3), lu, 0.08, 0.06, KIND.WEATHERED, { sides: 6, tone: 1 });
      B.pole(W(half, 0.6, -0.3), ru, 0.08, 0.06, KIND.WEATHERED, { sides: 6, tone: 1, seed: 2 });
      B.pole(lu.clone().add(V(-0.2, 0.02, 0)), ru.clone().add(V(0.2, 0.02, 0)), 0.06, 0.05, KIND.WEATHERED, { sides: 6, tone: 1, seed: 3 });
      for (let i = 0; i < 9; i++) {
        const u = -half + 0.1 + i * ((2 * half - 0.2) / 8);
        B.pole(W(u + (R() - 0.5) * 0.15, -1.1 - R() * 0.3, -0.1), W(u, 0.75, H + 0.1), 0.045 + R() * 0.02, 0.035, KIND.WEATHERED, { sides: 5, tone: 0.8 + R() * 0.2, seed: i });
      }
      const t0 = W(-0.6, 0.55, H - 0.05), t1 = W(0.7, 0.55, H - 0.05), t2 = W(0.8, -0.9, 0.35), t3 = W(-0.5, -0.8, 0.4);
      B.quad(t0, t1, t2, t3, [0, 0, 1, 0, 1, 1, 0, 1], V(1, 0, 0), KIND.CANVAS, { tone: 0.8 });
      B.quad(t0, t3, t2, t1, [0, 0, 1, 0, 1, 1, 0, 1], V(1, 0, 0), KIND.CANVAS, { tone: 0.6, ao: 0.5 });
      B.lashing(lu, V(0, 1, 0), 0.07, 0.1, 3, 0.012, { seed: 1 });
      B.lashing(ru, V(0, 1, 0), 0.07, 0.1, 3, 0.012, { seed: 2 });
      for (const u of [-half, half]) solid(u, 0.6, 0.25, H);
      for (let i = 0; i < 5; i++) solid(-1.2 + i * 0.6, -0.4, 0.35, 0.8);
      break;
    }
  }
  return { S, B, solids, decks };
}

/**
 * Every landmark. Returns { group, landmarks, settle(camera), update(dt, time, camera), wallsNear(x, z, radius,
 * out, eyeY), deckAt(x, z), stats() }: wallsNear adds circles where a landmark stands higher than your knees,
 * deckAt the height of what you can stand on (a terrace's top, its steps, a platform's deck) or -Infinity.
 */
export function createLandmarks({ renderer = null, scene = null, camera = null } = {}) {
  const group = new THREE.Group();
  group.name = 'landmarks';
  const shadows = TIER.landShadow > 0;
  const list = LANDMARK_PLANS.map((p) => ({ p, built: null, solids: null, decks: null, dist: Infinity }));
  let frames = 0, warmed = false;

  /** Compiles the stone's shader once, on a throwaway out of sight (the built things share the jetty's). */
  function warmUp() {
    if (warmed || !renderer || !scene || !camera) return;
    warmed = true;
    const dummy = new THREE.Group();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    for (const [name, size] of [['aStone', 4], ['uv', 2], ['aGrain', 3], ['aKind', 4]]) g.setAttribute(name, new THREE.Float32BufferAttribute(new Array(3 * size).fill(0.5), size));
    for (const m of landmarkMaterials()) {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.copy(camera.position).add(new THREE.Vector3(0, -2000, 0));
      mesh.frustumCulled = false;
      dummy.add(mesh);
    }
    scene.add(dummy);
    warm(renderer, dummy, camera, scene, { after: () => scene.remove(dummy) });
  }

  function build(e) {
    const { S, B, solids, decks } = make(e.p);
    const g = new THREE.Group();
    g.name = `landmark-${e.p.id}-${e.p.kind}`;
    const sg = S.build();
    if (sg) {
      const m = new THREE.Mesh(sg, stoneMaterial());
      m.castShadow = shadows; m.receiveShadow = shadows;
      g.add(m);
    }
    if (B.count) {
      const m = new THREE.Mesh(B.build(), builtMat());
      m.castShadow = shadows; m.receiveShadow = shadows;
      g.add(m);
    }
    e.built = g; e.solids = solids; e.decks = decks;
    group.add(g);
  }

  return {
    group,
    landmarks: list,
    /** Builds every landmark near `cam` at once (tests, fixed shots). */
    settle(cam = camera) {
      frames = Math.max(frames, 21);
      for (const e of list) {
        e.dist = Math.hypot(cam.position.x - e.p.x, cam.position.z - e.p.z);
        if (!e.built && e.dist < NEAR) build(e);
        if (e.built) e.built.visible = e.dist < SHOW;
      }
    },
    update(dt, time, cam) {
      frames++;
      if (frames > 20) warmUp();
      let made = false;
      for (const e of list) {
        e.dist = Math.hypot(cam.position.x - e.p.x, cam.position.z - e.p.z);
        // one a frame at most, once the world is up
        if (!e.built && !made && frames > 20 && e.dist < NEAR) { build(e); made = true; }
        if (e.built) e.built.visible = e.dist < SHOW;
      }
      void dt; void time;
    },
    wallsNear(x, z, radius, out, eyeY) {
      const feet = eyeY - 1.68;
      for (const e of list) {
        if (!e.solids || Math.hypot(x - e.p.x, z - e.p.z) > e.p.r + 6 + radius) continue;
        for (const s of e.solids) {
          if (s.top < feet + 0.45) continue;
          if (Math.hypot(x - s.x, z - s.z) < s.r + radius) out.push(s);
        }
      }
      return out;
    },
    deckAt(x, z) {
      let y = -Infinity;
      for (const e of list) {
        if (!e.decks || !e.decks.length || Math.hypot(x - e.p.x, z - e.p.z) > e.p.r + 4) continue;
        const cy = Math.cos(e.p.yaw), sy = Math.sin(e.p.yaw), dx = x - e.p.x, dz = z - e.p.z;
        const u = dx * cy + dz * sy, w = -dx * sy + dz * cy;
        for (const d of e.decks) if (u > d.u0 && u < d.u1 && w > d.w0 && w < d.w1) y = Math.max(y, d.y);
      }
      return y;
    },
    stats: () => ({ landmarks: list.length, built: list.filter((e) => e.built).length }),
  };
}

let builtOne = null;
const builtMat = () => (builtOne ??= builtMaterial());

/** The landmarks' materials (warmed once, out of sight, when the world is up). */
export const landmarkMaterials = () => [stoneMaterial(), builtMat()];
