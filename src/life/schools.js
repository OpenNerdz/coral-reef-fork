// Schooling fish, flocking on the GPU: they keep their distance, match their neighbours, stay by their
// patch of reef, keep off the floor and the surface, and split around a swimmer then close up again.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, instancedArray, instanceIndex, texture, normalGeometry,
  normalLocal, positionGeometry, dot, cross, normalize, length, max, min, clamp, sin, cos, mix, hash,
} from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { rng } from '../core/noise.js';
import { seabed, reefness } from '../world/layout.js';

const MAP = { x0: -64, z0: -84, size: 128, res: 192 };

function makeFloorMap() {
  const { x0, z0, size, res } = MAP;
  const data = new Uint16Array(res * res);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = x0 + ((i + 0.5) / res) * size, z = z0 + ((j + 0.5) / res) * size;
      // the canopy of coral counts as floor
      data[j * res + i] = THREE.DataUtils.toHalfFloat(seabed(x, z) + reefness(x, z) * 0.55);
    }
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// anchor(t) -> [x, y, z]
const FLOCKS = [
  { name: 'anthias-a', species: 'anthias', count: 110, size: 0.105, spread: 1.7, speed: [0.12, 0.65], near: 0.55, gap: 0.2, orbit: 0.1, wander: 0.55, flee: [1.5, 9],
    anchor: (t) => [3.6 + Math.sin(t * 0.09) * 0.7, -3.35 + Math.sin(t * 0.13) * 0.2, 0.7 + Math.cos(t * 0.07) * 0.9] },
  { name: 'anthias-b', species: 'anthias', count: 90, size: 0.1, spread: 1.4, speed: [0.12, 0.65], near: 0.55, gap: 0.2, orbit: 0.1, wander: 0.55, flee: [1.5, 9],
    anchor: (t) => [-4.4 + Math.sin(t * 0.11) * 0.6, -3.7 + Math.sin(t * 0.17) * 0.2, 1.2 + Math.cos(t * 0.08) * 0.8] },
  { name: 'anthias-c', species: 'anthias', count: 130, size: 0.11, spread: 2.2, speed: [0.12, 0.7], near: 0.6, gap: 0.22, orbit: 0.1, wander: 0.55, flee: [1.8, 9],
    anchor: (t) => [12.6 + Math.sin(t * 0.08) * 0.8, -2.9, -20.5 + Math.cos(t * 0.1) * 1.2] },
  // over the sea-fan wall by the drop-off
  { name: 'anthias-d', species: 'anthias', count: 150, size: 0.11, spread: 2.0, speed: [0.12, 0.7], near: 0.6, gap: 0.22, orbit: 0.1, wander: 0.55, flee: [1.6, 9],
    anchor: (t) => [-29.4 + Math.sin(t * 0.09) * 0.8, -2.55 + Math.sin(t * 0.15) * 0.25, -30.6 + Math.cos(t * 0.11) * 1.1] },
  { name: 'chromis', species: 'chromis', count: 150, size: 0.075, spread: 1.5, speed: [0.1, 0.55], near: 0.45, gap: 0.14, orbit: 0.12, wander: 0.5, flee: [1.6, 10],
    anchor: (t) => [-6.6 + Math.sin(t * 0.1) * 0.9, -2.9 + Math.sin(t * 0.2) * 0.2, -8.2 + Math.cos(t * 0.12) * 0.9] },
  { name: 'snappers', species: 'snapper', count: 190, size: 0.24, spread: 2.1, speed: [0.35, 1.5], near: 0.95, gap: 0.36, orbit: 0.5, wander: 0.18, flee: [1.8, 12],
    anchor: (t) => [3.4 + Math.sin(t * 0.055) * 3.4, -3.8 + Math.sin(t * 0.09) * 0.35, -24 + Math.cos(t * 0.055) * 4.5] },
  { name: 'fusiliers', species: 'fusilier', count: 240, size: 0.26, spread: 2.8, speed: [0.8, 2.3], near: 1.2, gap: 0.42, orbit: 0.35, wander: 0.15, flee: [2.0, 12],
    anchor: (t) => [-24 + Math.sin(t * 0.085) * 7, -2.9 + Math.sin(t * 0.12) * 0.6, -26 + Math.cos(t * 0.085) * 13] },
  { name: 'sergeants', species: 'sergeant', count: 46, size: 0.13, spread: 2.4, speed: [0.12, 0.7], near: 0.8, gap: 0.3, orbit: 0.12, wander: 0.5, flee: [1.8, 8],
    anchor: (t) => [-9.5 + Math.sin(t * 0.07) * 1.5, -2.1, -2.4 + Math.cos(t * 0.09) * 1.5] },
];

export function createSchools({ renderer, scale = 1 }) {
  const floorMap = makeFloorMap();
  const dtU = uniform(1 / 60);
  const timeU = uniform(0);
  const player = uniform(new THREE.Vector3(0, 100, 0));
  const group = new THREE.Group();
  group.name = 'schools';
  const r = rng(555);

  const flocks = FLOCKS.map((def) => {
    const N = Math.max(12, Math.round(def.count * scale));
    const startAt = def.anchor(0);
    const posData = new Float32Array(N * 4), velData = new Float32Array(N * 4);
    const heading = r() * Math.PI * 2;
    for (let i = 0; i < N; i++) {
      posData.set([startAt[0] + r.gauss() * def.spread * 0.5, startAt[1] + r.gauss() * def.spread * 0.2, startAt[2] + r.gauss() * def.spread * 0.5, r() * 6.28], i * 4);
      velData.set([Math.cos(heading) * def.speed[0] * 1.5, 0, Math.sin(heading) * def.speed[0] * 1.5, 0], i * 4);
    }
    const positions = instancedArray(posData, 'vec4');
    const velocities = instancedArray(velData, 'vec4');
    const anchor = uniform(new THREE.Vector3(...startAt));
    const near2 = def.near * def.near, gap2 = def.gap * def.gap;

    const flock = Fn(() => {
      const self = positions.element(instanceIndex);
      const mine = velocities.element(instanceIndex);
      const p = self.xyz.toVar();
      const v = mine.xyz.toVar();
      const apart = vec3(0).toVar();
      const heading = vec3(0).toVar();
      const centre = vec3(0).toVar();
      const count = float(0).toVar();
      Loop(N, ({ i }) => {
        const q = positions.element(i).xyz.toVar();
        const d = p.sub(q).toVar();
        const d2 = dot(d, d);
        If(d2.lessThan(near2).and(d2.greaterThan(1e-6)), () => {
          count.addAssign(1);
          heading.addAssign(velocities.element(i).xyz);
          centre.addAssign(q);
          If(d2.lessThan(gap2), () => {
            apart.addAssign(d.div(d2.sqrt()).mul(float(1).sub(d2.sqrt().div(def.gap))));
          });
        });
      });
      const acc = apart.mul(def.speed[1] * 3.2).toVar();
      If(count.greaterThan(0), () => {
        acc.addAssign(heading.div(count).sub(v).mul(1.6));
        acc.addAssign(centre.div(count).sub(p).mul(0.55));
      });
      // home ground: free within the spread, pulled back beyond it
      const toHome = anchor.sub(p);
      const away = length(toHome).max(1e-3);
      acc.addAssign(toHome.div(away).mul(max(away.sub(def.spread * 0.45), 0).mul(0.9)));
      acc.addAssign(vec3(toHome.z.negate(), 0, toHome.x).div(away).mul(def.orbit));
      const k = float(instanceIndex);
      const t = timeU;
      acc.addAssign(vec3(
        sin(t.mul(0.9).add(k.mul(1.31))),
        sin(t.mul(0.7).add(k.mul(2.17))).mul(0.35),
        cos(t.mul(1.1).add(k.mul(0.73))),
      ).mul(def.wander));
      // the swimmer: the closer, the harder they veer
      const fromPlayer = p.sub(player);
      const range = length(fromPlayer).max(1e-3);
      const fear = clamp(float(1).sub(range.div(def.flee[0])), 0, 1);
      acc.addAssign(fromPlayer.div(range).add(vec3(0, 0.15, 0)).mul(fear.mul(fear.add(0.35)).mul(def.flee[1])));
      // floor and surface
      const floorY = texture(floorMap, p.xz.sub(vec2(MAP.x0, MAP.z0)).div(MAP.size)).level(0).r;
      const clearance = floorY.add(0.35).sub(p.y);
      acc.y.addAssign(max(clearance, 0).mul(14));
      acc.y.subAssign(max(p.y.add(0.7), 0).mul(14));
      acc.y.subAssign(v.y.mul(1.1));

      v.addAssign(acc.mul(dtU));
      const panic = max(mine.w.mul(float(1).sub(dtU.mul(1.2))), fear);
      const speed = length(v).max(1e-4);
      const top = float(def.speed[1]).mul(panic.mul(1.4).add(1));
      v.assign(v.div(speed).mul(clamp(speed, def.speed[0], top)));
      p.addAssign(v.mul(dtU));
      // tail beats faster the harder the fish works, in body lengths per second
      const beat = float(5).add(length(v).div(def.size).mul(1.7)).min(26);
      self.assign(vec4(p, self.w.add(dtU.mul(beat))));
      mine.assign(vec4(v, panic));
    })().compute(N);

    // ---------- drawing ----------
    const geometry = fishGeometry(SHAPES[def.species], { rings: 12, segments: 10 });
    const material = fishMaterial(def.species);
    const P = positions.toAttribute();
    const W = velocities.toAttribute();
    material.positionNode = Fn(() => {
      const forward = normalize(W.xyz.add(vec3(1e-5, 0, 0)));
      const right = normalize(cross(forward, vec3(0, 1, 0)));
      const up = cross(right, forward);
      const size = hash(instanceIndex.add(int(7))).mul(0.36).add(0.82).mul(def.size);
      const amp = mix(float(0.085), float(0.13), W.w);
      const local = swimPose(positionGeometry, P.w, amp, finKind()).mul(size);
      const n = normalGeometry;
      normalLocal.assign(forward.mul(n.x).add(up.mul(n.y)).add(right.mul(n.z)));
      return P.xyz.add(forward.mul(local.x)).add(up.mul(local.y)).add(right.mul(local.z));
    })();
    const mesh = new THREE.InstancedMesh(geometry, material, N);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.name = def.name;
    const identity = new THREE.Matrix4();
    for (let i = 0; i < N; i++) mesh.setMatrixAt(i, identity);
    group.add(mesh);
    return { def, compute: flock, anchor, mesh, positions };
  });

  return {
    group,
    flocks,
    update(dt, time, camera) {
      if (dt <= 0) return;
      dtU.value = Math.min(dt, 1 / 30);
      timeU.value = time;
      player.value.copy(camera.position);
      for (const f of flocks) {
        const [x, y, z] = f.def.anchor(time);
        f.anchor.value.set(x, y, z);
        // schools far away are hidden and left to rest
        const distance = camera.position.distanceTo(f.anchor.value);
        f.mesh.visible = distance < 48;
        if (distance < 60) renderer.compute(f.compute);
      }
    },
  };
}
