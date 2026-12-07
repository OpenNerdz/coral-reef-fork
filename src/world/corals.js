// The coral kit. Each generator grows one colony; `lod` 0 is close up, 1 mid-distance, 2 far away.
// Sizes are metres at scale 1, with the foot of the colony at the origin.
import * as THREE from 'three/webgpu';
import { Mesher } from './mesher.js';
import { rng, fbm3, noise3 } from '../core/noise.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

/** A direction near `dir`, turned by `angle` at a random heading. */
function swerve(r, dir, angle) {
  const side = V(r() - 0.5, r() - 0.5, r() - 0.5).addScaledVector(dir, 0);
  side.addScaledVector(dir, -side.dot(dir)).normalize();
  return dir.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle)).normalize();
}

/** Staghorn: forking antlers with pale growing tips. */
export function staghorn(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const sides = [6, 3, 3][lod];
  const maxDepth = [3, 2, 1][lod];
  const grow = (start, dir, radius, depth) => {
    const length = r.range(0.13, 0.25) * (depth === 0 ? 1.15 : 1);
    const mid = start.clone().addScaledVector(swerve(r, dir, 0.22), length * 0.5);
    const lift = dir.clone().lerp(UP, 0.18).normalize();
    const end = mid.clone().addScaledVector(swerve(r, lift, 0.2), length * 0.55);
    const leaf = depth >= maxDepth;
    const endRadius = radius * (leaf ? 0.55 : 0.78);
    if (lod === 2) radius *= 1.25;
    const h = (p) => Math.min(1, 0.35 + p.y * 1.5);
    m.tube([start, mid, end], (i, t) => radius + (endRadius - radius) * t, sides,
      (t) => [leaf ? t * t : 0, h(start.clone().lerp(end, t))], { cap: true, bump: lod ? 0 : 0.18, bumpScale: 55 });
    // side nubs make the branch look crusted with polyps rather than turned on a lathe
    if (!lod && depth > 0 && r() < 0.7) {
      const from = start.clone().lerp(mid, r());
      const out = swerve(r, dir, r.range(0.8, 1.2));
      m.tube([from, from.clone().addScaledVector(out, r.range(0.03, 0.065))], () => radius * 0.5, 4, (t) => [t * 0.8, h(from)]);
    }
    if (leaf) return;
    const forks = r() < 0.72 ? 2 : 3;
    for (let k = 0; k < forks; k++) grow(end, swerve(r, lift, r.range(0.45, 0.9)), endRadius * r.range(0.82, 0.95), depth + 1);
  };
  const trunks = r.int(6, 8);
  for (let i = 0; i < trunks; i++) {
    const a = (i / trunks) * Math.PI * 2 + r.range(-0.3, 0.3);
    const dir = V(Math.cos(a), r.range(0.35, 1.6), Math.sin(a)).normalize();
    grow(V(Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07), dir, r.range(0.028, 0.038), 0);
  }
  return m.build();
}

/** Table coral: a short foot and a wide flat plate bristling with little upright twigs. */
export function table(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const height = r.range(0.28, 0.46);
  const R = r.range(0.72, 0.92);
  const lean = V(r.range(-0.12, 0.12), 0, r.range(-0.12, 0.12));
  const centre = V(lean.x, height, lean.z);
  m.tube([V(0, -0.1, 0), V(lean.x * 0.3, height * 0.5, lean.z * 0.3), centre], (i) => [0.17, 0.12, 0.2][i], lod ? 5 : 8,
    () => [0, 0.45], { cap: false, bump: 0.35, bumpScale: 9 });

  const segments = [40, 18, 10][lod];
  const rim = [];
  for (let s = 0; s < segments; s++) {
    const a = (s / segments) * Math.PI * 2;
    rim.push(R * (1 + fbm3(Math.cos(a) * 2.1 + seed, Math.sin(a) * 2.1, 0, 3) * 0.55));
  }
  // the plate: a thin dished sheet, top and underside
  const rings = [6, 2, 1][lod];
  const at = (ring, s, off) => {
    const a = ((s % segments) / segments) * Math.PI * 2;
    const t = ring / rings;
    const rr = rim[s % segments] * t;
    return V(centre.x + Math.cos(a) * rr, height + 0.07 * t * t + fbm3(Math.cos(a) * rr * 4, seed, Math.sin(a) * rr * 4, 2) * 0.07 + off, centre.z + Math.sin(a) * rr);
  };
  for (const [off, flip, occ] of [[0.022, false, 0.5], [-0.03, true, 0.32]]) {
    for (let ring = 0; ring < rings; ring++) {
      for (let s = 0; s < segments; s++) {
        const a = at(ring, s, off), b = at(ring, s + 1, off), c = at(ring + 1, s, off), d = at(ring + 1, s + 1, off);
        const ta = [ring / rings > 0.8 ? 0.4 : 0, occ], tb = [(ring + 1) / rings > 0.8 ? 0.8 : 0, occ];
        if (flip) { m.triangle(a, c, b, ta, tb, ta); m.triangle(b, c, d, ta, tb, tb); }
        else { m.triangle(a, b, c, ta, ta, tb); m.triangle(b, d, c, ta, tb, tb); }
      }
    }
  }
  const twigs = [1500, 240, 48][lod];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < twigs; i++) {
    const t = Math.sqrt((i + 0.5) / twigs);
    const a = i * golden;
    const s = Math.floor((((a / (Math.PI * 2)) % 1) + 1) % 1 * segments);
    const rr = rim[s] * t * 1.02;
    const base = V(centre.x + Math.cos(a) * rr, height + 0.07 * t * t + fbm3(Math.cos(a) * rr * 4, seed, Math.sin(a) * rr * 4, 2) * 0.07, centre.z + Math.sin(a) * rr);
    const out = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(t * t * 0.9);
    const dir = V(out.x + r.range(-0.3, 0.3), 1, out.z + r.range(-0.3, 0.3)).normalize();
    const len = r.range(0.045, 0.095) * [1, 1.15, 1.4][lod];
    const edge = t > 0.82 ? 1 : 0.65;
    const end = base.clone().addScaledVector(dir, len);
    m.tube([base, end], (k) => (k ? 0.0055 : 0.0115) * [1, 2.3, 4.6][lod], 3, (u) => [u * edge * 1.25, 0.7 + u * 0.3]);
  }
  return m.build();
}

/** Corymbose / digitate Acropora: a dome of short fingers. */
export function digitate(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const R = 0.27;
  m.blob(V(0, 0, 0), () => R * [0.5, 0.55, 0.68][lod], [10, 6, 6][lod], [5, 3, 3][lod], () => [0, 0.4], -0.1);
  const fingers = [120, 46, 18][lod];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < fingers; i++) {
    const y = 1 - ((i + 0.5) / fingers) * 0.93;
    const rad = Math.sqrt(1 - y * y);
    const a = i * golden;
    const dir = V(Math.cos(a) * rad, y * 0.9 + 0.35, Math.sin(a) * rad).normalize();
    const from = V(Math.cos(a) * rad * R * 0.42, y * R * 0.3, Math.sin(a) * rad * R * 0.42);
    const len = r.range(0.1, 0.17);
    const bent = dir.clone().lerp(UP, 0.3).normalize();
    const mid = from.clone().addScaledVector(dir, len * 0.6);
    const end = mid.clone().addScaledVector(bent, len * 0.55);
    const radius = r.range(0.014, 0.021) * [1, 1.5, 2.3][lod];
    m.tube([from, mid, end], (k) => radius * [1.1, 0.95, 0.7][k], [6, 3, 3][lod], (t) => [Math.max(0, t * 1.4 - 0.4), 0.4 + t * 0.6],
      { bump: lod ? 0 : 0.4, bumpScale: 70 });
  }
  return m.build();
}

/** Pocillopora: crowded stubby, knobbly branches, often pink. */
export function cauliflower(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const R = 0.24;
  m.blob(V(0, 0.02, 0), () => R * [0.55, 0.62, 0.75][lod], [10, 6, 6][lod], [5, 3, 3][lod], () => [0, 0.35], -0.2);
  const heads = [48, 22, 10][lod];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < heads; i++) {
    const y = 1 - ((i + 0.5) / heads) * 0.9;
    const rad = Math.sqrt(1 - y * y);
    const a = i * golden + r.range(-0.25, 0.25);
    const dir = V(Math.cos(a) * rad, y + 0.2, Math.sin(a) * rad).normalize();
    const end = dir.clone().multiplyScalar(R * r.range(0.8, 1.12));
    end.y = Math.max(0.02, end.y * 0.9 + 0.03);
    const size = r.range(0.021, 0.031) * [1, 1.4, 2.0][lod];
    const from = end.clone().multiplyScalar(0.4);
    const mid = from.clone().lerp(end, 0.6).addScaledVector(V(r() - 0.5, r() - 0.5, r() - 0.5), 0.03);
    m.tube([from, mid, end], (k) => size * [0.75, 1.05, 1.2][k], [8, 5, 4][lod], (t) => [t * t * 0.7, 0.3 + t * 0.7],
      { bump: lod ? 0 : 0.85, bumpScale: 62 });
    if (lod === 0) {
      // warty verrucae crowding the end of each branch
      for (let k = 0; k < 5; k++) {
        const d = swerve(r, dir, r.range(0.3, 1.25));
        const p = end.clone().addScaledVector(d, size * 0.85);
        m.tube([p, p.clone().addScaledVector(d, size * 0.75)], (n) => size * (n ? 0.34 : 0.5), 5, (t) => [0.35 + t * 0.65, 0.75 + t * 0.25]);
      }
    }
  }
  return m.build();
}

/** Brain coral: a rounded dome; the winding ridges are drawn by its material. */
export function brain(seed, lod) {
  const m = new Mesher();
  const R = 0.5;
  m.blob(V(0, 0.04, 0), (d) => {
    const lump = fbm3(d.x * 1.6 + seed, d.y * 1.6, d.z * 1.6, 3) * 0.34;
    const flat = 1 - 0.28 * d.y * d.y;
    return R * flat * (1 + lump);
  }, [56, 16, 10][lod], [30, 8, 5][lod], (d) => [0, 0.45 + 0.55 * Math.min(1, Math.max(0, d.y + 0.3))], -0.28);
  return m.build();
}

/** Porites: a boulder of rounded knobs and columns. */
export function boulder(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const knobs = Array.from({ length: r.int(11, 17) }, () => {
    const d = V(r.gauss(), r.range(0.1, 1.6), r.gauss()).normalize();
    return { d, h: r.range(0.18, 0.5), w: r.range(0.86, 0.965) };
  });
  m.blob(V(0, 0.02, 0), (d) => {
    let k = 0;
    for (const n of knobs) {
      const c = d.dot(n.d);
      if (c > n.w) k = Math.max(k, n.h * Math.sqrt((c - n.w) / (1 - n.w)));
    }
    return 0.4 * (0.82 + k + fbm3(d.x * 3 + seed, d.y * 3, d.z * 3, 3) * 0.22);
  }, [52, 18, 10][lod], [28, 9, 5][lod], (d, p) => {
    const rr = p.length() / 0.4;
    return [Math.max(0, rr - 1.05) * 1.2, Math.min(1, 0.25 + Math.max(0, rr - 0.8) * 1.8 + d.y * 0.25)];
  }, -0.25);
  return m.build();
}

/** Leather coral: a thick stalk under a broad, folded, ruffled cap. */
export function leather(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const folds = r.int(9, 13);
  const R = 0.4, H = 0.27;
  m.tube([V(0, -0.05, 0), V(0, H * 0.45, 0), V(0, H * 0.82, 0)], (i) => [0.15, 0.12, 0.2][i], [14, 7, 5][lod], () => [0, 0.55], { cap: false });
  const segments = [96, 36, 16][lod], rings = [14, 5, 2][lod];
  const phase = r() * 6;
  const point = (ring, s, under) => {
    const t = ring / rings;
    const a = (s / segments) * Math.PI * 2;
    const ruffle = Math.sin(a * folds + phase) + 0.5 * Math.sin(a * (folds * 2 + 1) - phase * 2);
    const rr = R * t * (1 + 0.07 * ruffle * t * t);
    const y = H + 0.09 * Math.sin(t * Math.PI * 0.85) + ruffle * 0.05 * t * t * t - 0.07 * t * t + (under ? -0.085 * (1 - t * t * 0.65) : 0);
    return V(Math.cos(a) * rr, y, Math.sin(a) * rr);
  };
  for (const under of [false, true]) {
    const start = m.count, first = m.index.length;
    for (let ring = 0; ring <= rings; ring++) {
      for (let s = 0; s < segments; s++) m.vertex(point(ring, s, under), UP, ring / rings > 0.9 ? 0.7 : 0, under ? 0.45 : 0.75 + 0.25 * (ring / rings));
    }
    for (let ring = 0; ring < rings; ring++) {
      for (let s = 0; s < segments; s++) {
        const a = start + ring * segments + s, b = start + ring * segments + ((s + 1) % segments), c = a + segments, d = b + segments;
        if (under) m.index.push(a, c, b, b, c, d);
        else m.index.push(a, b, c, b, d, c);
      }
    }
    m.smoothNormals(start, first);
  }
  // open polyps: a short pale fur over the cap
  const polyps = [420, 60, 0][lod];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < polyps; i++) {
    const t = Math.sqrt((i + 0.5) / polyps);
    const a = i * golden;
    const p = point(t * rings, ((a / (Math.PI * 2)) % 1) * segments, false);
    const d = V(Math.cos(a) * t * 0.5 + r.range(-0.3, 0.3), 1, Math.sin(a) * t * 0.5 + r.range(-0.3, 0.3)).normalize();
    m.tube([p, p.clone().addScaledVector(d, r.range(0.014, 0.03))], (k) => (k ? 0.0045 : 0.0035) * (lod ? 2.2 : 1), 3, (u) => [0.55 + u * 0.45, 0.8 + u * 0.2]);
  }
  return m.build();
}

/** Sea fan: a flat, many-forked lattice standing across the current. Lies in the XY plane. */
export function seaFan(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const sides = 3;
  const H = 1.1;
  const sway = (y) => Math.max(0, y / H);
  const stem = (from, angle, length, radius, depth) => {
    const steps = 3;
    const pts = [from];
    let a = angle, p = from.clone();
    for (let i = 0; i < steps; i++) {
      a += r.range(-0.17, 0.17);
      a *= 0.94; // curls back toward vertical
      p = p.clone().add(V(Math.sin(a) * length / steps, Math.cos(a) * length / steps, r.range(-0.012, 0.012)));
      pts.push(p);
    }
    m.tube(pts, (i, t) => radius * (1 - t * 0.35), sides, (t) => [sway(from.y + (p.y - from.y) * t), 0.8 + 0.2 * sway(p.y)], { cap: false });
    // the fine mesh: short rungs either side, which is what reads as lace from a distance
    const rungs = lod === 0 ? Math.round(length * 52) : lod === 1 ? 4 : 2;
    for (let i = 0; i < rungs; i++) {
      const t = (i + 0.5) / rungs * steps;
      const k = Math.min(steps - 1, Math.floor(t));
      const q = pts[k].clone().lerp(pts[k + 1], t - k);
      for (const side of [-1, 1]) {
        const ra = a + side * r.range(0.75, 1.25);
        const len = r.range(0.035, 0.085) * [1, 1.6, 2.2][lod];
        const e = q.clone().add(V(Math.sin(ra) * len, Math.cos(ra) * len, r.range(-0.008, 0.008)));
        const w = [0.0032, 0.01, 0.022][lod];
        const n = V(Math.cos(ra), -Math.sin(ra), 0).multiplyScalar(w);
        const s = [sway(q.y), 0.9];
        m.triangle(q.clone().add(n), q.clone().sub(n), e, s, s, [sway(e.y), 1]);
      }
    }
    if (depth <= 0 || p.y > H) return;
    const forks = depth > 2 ? 3 : 2;
    for (let f = 0; f < forks; f++) {
      const spread = (f - (forks - 1) / 2) * r.range(0.42, 0.7) + r.range(-0.18, 0.18);
      const start = pts[1 + (f % steps)];
      stem(start, a + spread, length * r.range(0.72, 0.9), radius * 0.66, depth - 1);
    }
  };
  m.tube([V(0, -0.08, 0), V(0, 0.1, 0)], () => 0.035, 5, () => [0, 0.7], { cap: false });
  for (const a of [-0.65, 0, 0.62]) stem(V(0, 0.07, 0), a + r.range(-0.15, 0.15), r.range(0.3, 0.38), 0.017, [3, 2, 1][lod]);
  return m.build();
}

/** A cluster of tube sponges. */
export function tubes(seed, lod) {
  const r = rng(seed);
  const m = new Mesher();
  const sides = [14, 7, 5][lod];
  const count = r.int(4, 7);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + r();
    const base = V(Math.cos(a) * r.range(0.02, 0.11), -0.04, Math.sin(a) * r.range(0.02, 0.11));
    const h = r.range(0.2, 0.62);
    const out = V(base.x, 0, base.z).multiplyScalar(r.range(1.2, 2.6));
    const mid = base.clone().add(V(out.x * 0.4, h * 0.55, out.z * 0.4));
    const top = base.clone().add(V(out.x, h, out.z));
    const rad = r.range(0.038, 0.062);
    const shade = (t) => [t > 0.92 ? 1 : t * 0.25, 0.45 + 0.55 * t];
    const pts = [base, mid, top];
    m.tube(pts, (k) => rad * [0.7, 1.0, 1.12][k], sides, shade, { cap: false, bump: lod ? 0 : 0.28, bumpScale: 22 });
    // rim and the dark inside
    const dir = top.clone().sub(mid).normalize();
    const lip = top.clone().addScaledVector(dir, 0.012);
    m.tube([top, lip], (k) => rad * [1.12, 0.84][k], sides, () => [1, 1], { cap: false });
    const inner = top.clone().addScaledVector(dir, -h * 0.35);
    m.tube([lip, inner], (k) => rad * [0.84, 0.45][k], sides, (t) => [0, 0.35 * (1 - t) + 0.03], { cap: true });
  }
  return m.build();
}

/** Encrusting coral: a low irregular cushion that sheets over bare rock. */
export function crust(seed, lod) {
  const m = new Mesher();
  const a = 0.21, b = 0.065;
  m.blob(V(0, 0.005, 0), (d) => {
    const ellipse = 1 / Math.sqrt((d.x * d.x + d.z * d.z) / (a * a) + (d.y * d.y) / (b * b));
    const lobes = fbm3(d.x * 2.6 + seed, d.y * 1.2, d.z * 2.6, 3) * 0.85;
    const warts = lod ? 0 : Math.max(0, noise3(d.x * 9 + seed, d.y * 9, d.z * 9)) * 0.3;
    return ellipse * (1 + lobes + warts);
  }, [30, 12, 8][lod], [10, 4, 3][lod], (d, p) => [Math.max(0, d.y - 0.75) * 0.8, 0.55 + 0.45 * Math.max(0, d.y)], -0.2);
  return m.build();
}

/** Coral rubble and small rocks. */
export function rubble(seed, lod) {
  const m = new Mesher();
  m.blob(V(0, 0, 0), (d) => 0.12 * (1 + fbm3(d.x * 2.2 + seed, d.y * 2.2, d.z * 2.2, 3) * 0.9) * (1 - 0.35 * Math.abs(d.y)),
    [14, 7, 5][lod], [9, 4, 3][lod], (d) => [0, 0.5 + 0.5 * Math.max(0, d.y + 0.2)]);
  return m.build();
}

/** A blue Linckia starfish. */
export function starfish(seed) {
  const r = rng(seed);
  const m = new Mesher();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + r.range(-0.15, 0.15);
    const len = r.range(0.14, 0.18);
    const bend = r.range(-0.5, 0.5);
    const pts = [V(0, 0.018, 0)];
    for (let k = 1; k <= 4; k++) {
      const t = k / 4;
      const aa = a + bend * t * t;
      pts.push(V(Math.cos(aa) * len * t, 0.018 - 0.008 * t, Math.sin(aa) * len * t));
    }
    m.tube(pts, (k, t) => 0.024 * (1 - t * 0.55), 8, (t) => [t * 0.3, 1]);
  }
  return m.build();
}
