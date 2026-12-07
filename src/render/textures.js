// Tileable data textures made once at start-up: surface detail for coral, rock and sand, and the ripple
// normals of the sea. Small enough (512²) that building them on the CPU takes well under a second.
import * as THREE from 'three/webgpu';
import { rng } from '../core/noise.js';

function dataTexture(data, size, { srgb = false } = {}) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Tileable value noise on an n x n lattice, sampled at (u, v) in 0..1. */
function latticeNoise(seed, n) {
  const r = rng(seed);
  const g = Float32Array.from({ length: n * n }, () => r());
  return (u, v) => {
    const x = u * n, y = v * n;
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const a = xf * xf * (3 - 2 * xf), b = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % n) + n) % n, y0 = ((yi % n) + n) % n;
    const x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    const top = g[y0 * n + x0] + (g[y0 * n + x1] - g[y0 * n + x0]) * a;
    const bot = g[y1 * n + x0] + (g[y1 * n + x1] - g[y1 * n + x0]) * a;
    return top + (bot - top) * b;
  };
}

/** Tileable Worley: distance to the nearest of one jittered point per cell. */
function worley(seed, n) {
  const r = rng(seed);
  const pts = Float32Array.from({ length: n * n * 2 }, () => r());
  return (u, v) => {
    const x = u * n, y = v * n;
    const xi = Math.floor(x), yi = Math.floor(y);
    let f1 = 9, f2 = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const cx = xi + i, cy = yi + j;
        const k = (((cy % n) + n) % n) * n + (((cx % n) + n) % n);
        const dx = cx + pts[k * 2] - x, dy = cy + pts[k * 2 + 1] - y;
        const d = dx * dx + dy * dy;
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
      }
    }
    return [Math.sqrt(f1), Math.sqrt(f2)];
  };
}

/**
 * R: labyrinth (zero crossings of band-limited noise: the winding ridges of brain coral)
 * G: cell distance (polyps and corallites, 0 at a cell centre)
 * B: soft fbm (patchiness)
 * A: fine grain
 */
export function makeDetailTexture(size = 512) {
  const r = rng(7);
  // Waves of nearly the same wavelength in random directions: their level sets meander and never cross.
  const waves = [];
  const K = 11;
  for (let i = 0; i < 18; i++) {
    const a = r() * Math.PI * 2;
    const k = K + r() * 1.6 - 0.8;
    waves.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), r() * Math.PI * 2]);
  }
  const warpA = latticeNoise(11, 8), warpB = latticeNoise(12, 8);
  const cells = worley(23, 24);
  const f1 = latticeNoise(31, 4), f2 = latticeNoise(32, 8), f3 = latticeNoise(33, 16), f4 = latticeNoise(34, 32), f5 = latticeNoise(35, 64);
  const g1 = latticeNoise(41, 128), g2 = latticeNoise(42, 256);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wu = u + (warpA(u, v) - 0.5) * 0.05, wv = v + (warpB(u, v) - 0.5) * 0.05;
      let s = 0;
      for (const [kx, ky, p] of waves) s += Math.cos((kx * wu + ky * wv) * Math.PI * 2 + p);
      const maze = Math.min(1, Math.abs(s) / 4.2);
      const [d1] = cells(u, v);
      const fbm = f1(u, v) * 0.42 + f2(u, v) * 0.26 + f3(u, v) * 0.16 + f4(u, v) * 0.1 + f5(u, v) * 0.06;
      const grain = g1(u, v) * 0.55 + g2(u, v) * 0.45;
      const i = (y * size + x) * 4;
      data[i] = maze * 255;
      data[i + 1] = Math.min(1, d1) * 255;
      data[i + 2] = Math.min(1, Math.max(0, (fbm - 0.5) * 1.5 + 0.5)) * 255;
      data[i + 3] = grain * 255;
    }
  }
  return dataTexture(data, size);
}

/**
 * Slopes of the detail texture's fbm (RG) and cell (BA) channels, for normal mapping without screen derivatives.
 */
export function makeDetailSlopeTexture(detail) {
  const size = detail.image.width;
  const src = detail.image.data;
  const data = new Uint8Array(size * size * 4);
  const at = (x, y, c) => src[((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4 + c] / 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const enc = (v) => Math.max(0, Math.min(255, (v * 0.5 + 0.5) * 255));
      data[i] = enc((at(x + 2, y, 2) - at(x - 2, y, 2)) * 7);
      data[i + 1] = enc((at(x, y + 2, 2) - at(x, y - 2, 2)) * 7);
      data[i + 2] = enc((at(x + 1, y, 1) - at(x - 1, y, 1)) * 3.5);
      data[i + 3] = enc((at(x, y + 1, 1) - at(x, y - 1, 1)) * 3.5);
    }
  }
  return dataTexture(data, size);
}

/** Slopes of the labyrinth channel, for the ridges of brain coral. */
export function makeMazeSlopeTexture(detail) {
  const size = detail.image.width;
  const src = detail.image.data;
  const data = new Uint8Array(size * size * 4);
  const ridge = (x, y) => {
    const v = src[((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4] / 255;
    const t = Math.min(1, Math.max(0, (v - 0.02) / 0.34));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, ((ridge(x + 2, y) - ridge(x - 2, y)) * 0.5 + 0.5) * 255));
      data[i + 1] = Math.max(0, Math.min(255, ((ridge(x, y + 2) - ridge(x, y - 2)) * 0.5 + 0.5) * 255));
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, size);
}

/**
 * Small, dense wind ripples as slopes: R = dh/dx, G = dh/dz (0.5 = flat). Integer wave vectors, so it tiles.
 * B holds the height for foam and sparkle.
 */
export function makeRippleTexture(size = 512) {
  const r = rng(99);
  const waves = [];
  for (let i = 0; i < 64; i++) {
    const band = r();
    const k = 3 + Math.pow(band, 1.6) * 34;
    const a = r() * Math.PI * 2;
    const kx = Math.round(Math.cos(a) * k), kz = Math.round(Math.sin(a) * k);
    const kk = Math.hypot(kx, kz) || 1;
    waves.push([kx, kz, r() * Math.PI * 2, 1 / Math.pow(kk, 1.45)]);
  }
  const sx = new Float32Array(size * size), sz = new Float32Array(size * size), h = new Float32Array(size * size);
  // Precomputing sin/cos per axis keeps this fast: cos(a+b) = cos a cos b - sin a sin b.
  const cx = new Float32Array(size), sxn = new Float32Array(size);
  for (const [kx, kz, p, amp] of waves) {
    for (let x = 0; x < size; x++) {
      const a = (kx * x * Math.PI * 2) / size + p;
      cx[x] = Math.cos(a); sxn[x] = Math.sin(a);
    }
    for (let z = 0; z < size; z++) {
      const b = (kz * z * Math.PI * 2) / size;
      const cb = Math.cos(b), sb = Math.sin(b);
      for (let x = 0; x < size; x++) {
        const i = z * size + x;
        const s = sxn[x] * cb + cx[x] * sb;
        const c = cx[x] * cb - sxn[x] * sb;
        h[i] += amp * s;
        sx[i] += amp * kx * c;
        sz[i] += amp * kz * c;
      }
    }
  }
  let max = 0;
  for (let i = 0; i < size * size; i++) max = Math.max(max, Math.abs(sx[i]), Math.abs(sz[i]));
  let hmax = 0;
  for (let i = 0; i < size * size; i++) hmax = Math.max(hmax, Math.abs(h[i]));
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = (sx[i] / max * 0.5 + 0.5) * 255;
    data[i * 4 + 1] = (sz[i] / max * 0.5 + 0.5) * 255;
    data[i * 4 + 2] = (h[i] / hmax * 0.5 + 0.5) * 255;
    data[i * 4 + 3] = 255;
  }
  return dataTexture(data, size);
}
