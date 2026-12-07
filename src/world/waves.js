// The calm lagoon swell, once for the GPU and once for the CPU (buoyancy, the waterline, splashes).
import { Fn, float, vec2, vec3, sin, cos, dot } from 'three/tsl';

const G = 9.81;
const W = [
  // dirX, dirZ, wavelength m, amplitude m, phase
  [0.96, 0.28, 13.0, 0.055, 0.0],
  [0.2, 0.98, 7.1, 0.036, 1.7],
  [-0.72, 0.69, 3.7, 0.018, 4.2],
  [0.86, -0.51, 2.15, 0.009, 2.6],
].map(([x, z, len, amp, p]) => {
  const l = Math.hypot(x, z);
  const k = (Math.PI * 2) / len;
  return { x: x / l, z: z / l, k, amp, w: Math.sqrt(G * k), p };
});

export function waveHeight(x, z, t) {
  let h = 0;
  for (const w of W) h += w.amp * Math.sin((x * w.x + z * w.z) * w.k + t * w.w + w.p);
  return h;
}

/** Height only. xz: vec2, t: float. */
export const waveHeightNode = Fn(([xz, t]) => {
  let h = float(0);
  for (const w of W) {
    h = h.add(sin(dot(xz, vec2(w.x, w.z)).mul(w.k).add(t.mul(w.w)).add(w.p)).mul(w.amp));
  }
  return h;
});

/** vec3(height, dh/dx, dh/dz). */
export const waveNode = Fn(([xz, t]) => {
  let h = float(0), dx = float(0), dz = float(0);
  for (const w of W) {
    const ph = dot(xz, vec2(w.x, w.z)).mul(w.k).add(t.mul(w.w)).add(w.p);
    h = h.add(sin(ph).mul(w.amp));
    const c = cos(ph).mul(w.amp * w.k);
    dx = dx.add(c.mul(w.x));
    dz = dz.add(c.mul(w.z));
  }
  return vec3(h, dx, dz);
});
