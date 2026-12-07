// Magnificent sea anemones: a coloured column and a crowd of soft fingers with swollen pale tips, rolling
// with the surge. Neighbouring fingers share a phase, so waves travel across each disc.
import * as THREE from 'three/webgpu';
import {
  Fn, vec3, attribute, positionLocal, positionGeometry, normalView, positionViewDirection,
  mix, smoothstep, sin, cos, dot, abs, float, pow, atan,
} from 'three/tsl';
import { Mesher } from './mesher.js';
import { rng, fbm3 } from '../core/noise.js';
import { uniforms } from '../render/optics.js';
import { seabed } from './layout.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function anemoneGeometry(seed, { tentacles = 420, radius = 0.34 } = {}) {
  const r = rng(seed);
  const m = new Mesher();
  // column: pushes up from the rock and flares into the disc (aShade.x < 0 marks it)
  m.tube([V(0, -0.16, 0), V(0, -0.02, 0), V(0, 0.07, 0), V(0, 0.11, 0)], (i) => radius * [0.86, 0.62, 0.72, 0.86][i], 64,
    () => [-1, 0.75], { cap: false, bump: 0.2, bumpScale: 11 });
  // deep irregular folds, so the column reads as muscle and not as a pot
  for (let i = 0; i < m.position.length; i += 3) {
    const x = m.position[i], y = m.position[i + 1], z = m.position[i + 2];
    const a = Math.atan2(z, x);
    const fold = 1 + 0.13 * Math.sin(a * 11 + y * 31 + seed) + 0.08 * Math.sin(a * 5 - y * 17);
    m.position[i] = x * fold;
    m.position[i + 2] = z * fold;
  }
  m.blob(V(0, 0.095, 0), () => radius * 0.9, 24, 6, (d) => [d.y > 0.02 ? 0 : -1, 0.5], 0.0);
  // flatten that dome into the oral disc
  for (let i = 1; i < m.position.length; i += 3) if (m.position[i] > 0.095) m.position[i] = 0.095 + (m.position[i] - 0.095) * 0.22;

  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < tentacles; i++) {
    const t = Math.sqrt((i + 0.5) / tentacles);
    const a = i * golden;
    const base = V(Math.cos(a) * t * radius * 0.93, 0.1 + (1 - t * t) * radius * 0.2, Math.sin(a) * t * radius * 0.93);
    const out = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(t * t * 1.5);
    // the outer ring spills over the rim and hides most of the column
    let dir = V(out.x + r.range(-0.45, 0.45), 1 - 1.5 * t ** 6, out.z + r.range(-0.45, 0.45)).normalize();
    const len = r.range(0.095, 0.165);
    const curl = V(r.range(-1, 1), r.range(-0.2, 0.7), r.range(-1, 1)).multiplyScalar(0.42);
    const pts = [base];
    let p = base.clone();
    for (let k = 1; k <= 5; k++) {
      dir = dir.addScaledVector(curl, 0.26).normalize();
      p = p.clone().addScaledVector(dir, len / 5);
      pts.push(p);
    }
    const w = r.range(0.0088, 0.0112);
    m.tube(pts, (k) => w * [1.15, 1.0, 0.9, 0.88, 1.12, 0.92][k], 6, (u) => [u, 0.34 + 0.66 * Math.min(1, u * 1.1 + t * t * 0.35)]);
  }
  return m.build();
}

const SPOTS = [
  // x, z, scale, body, tip, column
  { x: -1.9, z: 5.05, s: 1.3, body: '#9c7434', tip: '#e6d29c', col: '#a25ca6', lift: 0.02 },
  { x: 11.4, z: -18.2, s: 1.55, body: '#847c3a', tip: '#dcd694', col: '#b04a58', lift: 0.0 },
  { x: -19.2, z: -19.2, s: 0.9, body: '#8fa860', tip: '#d9efae', col: '#5c6aa8', lift: 0.0 },
  { x: -28.6, z: -29.0, s: 1.1, body: '#c79a62', tip: '#e5a9d8', col: '#7a3d7c', lift: 0.0 },
  { x: -12.4, z: -2.4, s: 0.75, body: '#b7a47c', tip: '#c89ae0', col: '#46788a', lift: 0.0 },
  { x: 6.7, z: 10.1, s: 0.8, body: '#bf8a54', tip: '#f2ddb2', col: '#9a4466', lift: 0.0 },
];

export function createAnemones() {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0 });
  const shade = attribute('aShade', 'vec2');
  const body = attribute('aTint', 'vec3');
  const tip = attribute('aTip', 'vec3');
  const column = attribute('aColumn', 'vec3');
  const seed = attribute('aSeed', 'float');

  const surface = Fn(() => {
    const u = shade.x;
    const along = mix(body.mul(0.75), body, smoothstep(0.0, 0.55, u));
    const c = mix(along, tip, smoothstep(0.72, 0.93, u));
    const around = atan(positionGeometry.z, positionGeometry.x);
    const pleat = sin(around.mul(11).add(positionGeometry.y.mul(31))).mul(0.2).add(0.8);
    const depth = smoothstep(-0.13, 0.1, positionGeometry.y).mul(0.45).add(0.55);
    return mix(c, column.mul(pleat).mul(depth), smoothstep(-0.2, -0.8, u)).mul(shade.y);
  });
  material.colorNode = surface();
  // soft tissue: light bleeds through, most at the silhouette
  const rim = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 2);
  material.emissiveNode = surface().mul(rim.mul(0.16).add(0.035));

  material.positionNode = Fn(() => {
    const u = shade.x.max(0);
    const bend = u.mul(u);
    const phase = positionGeometry.x.mul(7).add(positionGeometry.z.mul(9)).add(seed);
    const t = uniforms.time;
    const x = sin(t.mul(1.25).add(phase)).mul(0.03).add(sin(t.mul(2.7).add(phase.mul(2.3)).add(u.mul(3))).mul(0.008));
    const z = cos(t.mul(1.02).add(phase.mul(0.8))).mul(0.026);
    // the whole disc leans with the same slow surge the sea fans feel
    const surge = sin(t.mul(1.05).add(seed)).mul(0.018);
    return positionLocal.add(vec3(x.add(surge), x.abs().mul(-0.25), z).mul(bend));
  })();

  const geometry = anemoneGeometry(77);
  const n = SPOTS.length;
  const attr = (name, size) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
    geometry.setAttribute(name, a);
    return a;
  };
  const aTint = attr('aTint', 3), aTip = attr('aTip', 3), aColumn = attr('aColumn', 3), aSeed = attr('aSeed', 1);
  // Seven vertex buffers (three of our own colours plus position, normal, shade and seed) leave one for matrices.
  const mesh = new THREE.InstancedMesh(geometry, material, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  const homes = [];
  SPOTS.forEach((s, i) => {
    const y = seabed(s.x, s.z) + s.lift + 0.1 * s.s;
    q.setFromAxisAngle(V(0, 1, 0), i * 2.1);
    m.compose(V(s.x, y, s.z), q, V(s.s, s.s, s.s));
    mesh.setMatrixAt(i, m);
    c.set(s.body).toArray(aTint.array, i * 3);
    c.set(s.tip).toArray(aTip.array, i * 3);
    c.set(s.col).toArray(aColumn.array, i * 3);
    aSeed.array[i] = i * 1.7;
    homes.push({ position: V(s.x, y + 0.3 * s.s, s.z), radius: 0.34 * s.s });
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.name = 'anemones';
  return { mesh, homes };
}
