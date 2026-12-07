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
  for (const [off, flip, occ] of [[0.016, false, 0.2], [-0.03, true, 0.3]]) {
    for (let ring = 0; ring < rings; ring++) {
      for (let s = 0; s < segments; s++) {
        const a = at(ring, s, off), b = at(ring, s + 1, off), c = at(ring + 1, s, off), d = at(ring + 1, s + 1, off);
        const ta = [ring / rings > 0.8 ? 0.4 : 0, occ], tb = [(ring + 1) / rings > 0.8 ? 0.8 : 0, occ];
        if (flip) { m.triangle(a, c, b, ta, tb, ta); m.triangle(b, c, d, ta, tb, tb); }
        else { m.triangle(a, b, c, ta, ta, tb); m.triangle(b, d, c, ta, tb, tb); }
      }
    }
  }
  const twigs = [2900, 360, 60][lod];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < twigs; i++) {
    const t = Math.sqrt((i + 0.5) / twigs);
    const a = i * golden;
    const s = Math.floor((((a / (Math.PI * 2)) % 1) + 1) % 1 * segments);
    const rr = rim[s] * t * 1.02;
    const jx = r.range(-0.012, 0.012), jz = r.range(-0.012, 0.012);
    const base = V(centre.x + Math.cos(a) * rr + jx, height + 0.07 * t * t + fbm3(Math.cos(a) * rr * 4, seed, Math.sin(a) * rr * 4, 2) * 0.07, centre.z + Math.sin(a) * rr + jz);
    const out = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(t * t * 1.1);
    const dir = V(out.x + r.range(-0.55, 0.55), 1, out.z + r.range(-0.55, 0.55)).normalize();
    // branchlets grow in tufts: height swells and sinks across the plate
    const tuft = 1 + fbm3(base.x * 11, seed * 3, base.z * 11, 2) * 1.1;
    const len = r.range(0.03, 0.062) * tuft * [1, 1.2, 1.45][lod];
    const edge = t > 0.86 ? 1 : 0.5;
    const end = base.clone().addScaledVector(dir, len);
    m.tube([base, end], (k) => (k ? 0.0072 : 0.0108) * [1, 2.5, 5][lod], 3, (u) => [u * edge * 1.1, 0.42 + u * 0.58], { cap: true });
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

/** Sea fan: a gently rippled sheet; the lace itself is painted (see fanLace). Faces +Z, two designs. */
export function seaFan(seed, lod) {
  const r = rng(seed);
  const cols = [16, 7, 3][lod], rows = [14, 6, 3][lod];
  const W = r.range(1.15, 1.4), H = r.range(1.0, 1.2);
  const design = seed % 2;
  const flip = r() < 0.5;
  const bow = r.range(0.06, 0.14);
  const m = new Mesher();
  const uvs = [];
  const p = V(0, 0, 0), n = V(0, 0, 1);
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const x = (u - 0.5) * W, y = v * H - 0.04;
      const z = bow * (x * x * 2.2) - bow * 0.4 * v * v + fbm3(x * 3 + seed, y * 3, 0, 2) * 0.1 * v;
      p.set(x, y, z);
      n.set(-bow * x * 4.4, bow * 0.8 * v, 1).normalize();
      m.vertex(p, n, v, 0.62 + 0.38 * Math.min(1, v * 1.8));
      uvs.push((design + (flip ? 1 - u : u)) / 2, v);
    }
  }
  const w = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const q = j * w + i;
      m.index.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
    }
  }
  const g = m.build();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

/** The net of a gorgonian painted once: forking ribs, crowded side twigs. Alpha is the lace. */
export function fanLace() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size * 2;
  c.height = size;
  const g = c.getContext('2d');
  g.lineCap = 'round';
  for (let design = 0; design < 2; design++) {
    const r = rng(311 + design * 97);
    const ox = design * size + size / 2, oy = size - 14;
    const reach = (angle) => size * (0.9 - 0.3 * Math.pow(Math.abs(angle) / 1.4, 2) + noise3(angle * 3.1, design * 7, 0) * 0.16);
    const line = (x0, y0, x1, y1, width, tone) => {
      g.strokeStyle = `rgb(${tone},${tone},${tone})`;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    };
    const inside = (x, y) => {
      const dx = x - ox, dy = oy - y;
      const angle = Math.atan2(dx, dy);
      return Math.abs(angle) < 1.45 && Math.hypot(dx, dy) < reach(angle) && Math.abs(dx) < size * 0.48 && y > 12;
    };
    const twig = (x, y, angle, length, width) => {
      const tone = r.int(185, 255);
      let a = angle;
      for (let d = 0; d < length; d += 13) {
        a += r.range(-0.22, 0.22);
        const nx = x + Math.sin(a) * 13, ny = y - Math.cos(a) * 13;
        if (!inside(nx, ny)) return;
        line(x, y, nx, ny, width, tone);
        if (r() < 0.3) {
          const s = a + r.sign() * r.range(0.8, 1.3), len = r.range(8, 17);
          line(nx, ny, nx + Math.sin(s) * len, ny - Math.cos(s) * len, width * 0.8, tone);
        }
        x = nx;
        y = ny;
      }
    };
    const rib = (x, y, angle, width, depth) => {
      let a = angle, side = r.sign(), step = 0;
      while (width > 2.4) {
        const radial = Math.atan2(x - ox, oy - y + 60);
        a += r.range(-0.12, 0.12) + (radial - a) * 0.07;
        const nx = x + Math.sin(a) * 15, ny = y - Math.cos(a) * 15;
        if (!inside(nx, ny)) return;
        line(x, y, nx, ny, width, r.int(160, 215));
        x = nx;
        y = ny;
        step++;
        twig(x, y, a + side * r.range(0.8, 1.15), r.range(30, 84), 3.7);
        if (step % 2) twig(x, y, a - side * r.range(0.8, 1.15), r.range(22, 58), 3.2);
        side = -side;
        if (depth > 0 && step % 7 === 4) rib(x, y, a + side * r.range(0.35, 0.65), width * 0.72, depth - 1);
        width *= 0.972;
      }
    };
    line(ox, size, ox, oy - 30, 28, 140);
    for (const angle of [-1.12, -0.66, -0.22, 0.24, 0.68, 1.12]) rib(ox, oy - 24, angle + r.range(-0.09, 0.09), 11, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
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
    // a waist and a swelling, never a straight pipe
    const low = base.clone().lerp(mid, 0.5).add(V(r.range(-0.03, 0.03), 0, r.range(-0.03, 0.03)));
    const high = mid.clone().lerp(top, 0.5).add(V(r.range(-0.03, 0.03), 0, r.range(-0.03, 0.03)));
    const pts = [base, low, mid, high, top];
    const girth = [0.72, r.range(1.0, 1.25), r.range(0.82, 1.0), r.range(1.0, 1.2), 1.08];
    m.tube(pts, (k) => rad * girth[k], sides, shade, { cap: false, bump: lod ? 0 : 0.55, bumpScale: 19 });
    // rim and the dark inside
    const dir = top.clone().sub(mid).normalize();
    const lip = top.clone().addScaledVector(dir, 0.012);
    m.tube([top, lip], (k) => rad * [1.08, 0.82][k], sides, () => [0.8, 1], { cap: false });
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
