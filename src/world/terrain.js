// The sea floor: white coral sand in the channels, crusted reef rock on the bommies, one mesh that is fine
// where you swim and coarse far away.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, color, texture, attribute, positionWorld, normalWorldGeometry, mix, smoothstep, cos, normalize,
} from 'three/tsl';
import { seabed, reefness } from './layout.js';
import { smooth, fbm2 } from '../core/noise.js';
import { detailTexture, triplanarDetail, detailNormal, toViewNormal } from '../render/surface-detail.js';

const CENTER = { x: -6, z: -14 };
const HALF = 190;

/** Non-uniform spacing: about 16 cm in the middle of the reef, about 2 m at the far edge. */
function warp(u) {
  return HALF * (0.17 * u + 0.83 * u * u * u);
}

export function createTerrain({ segments = 440 } = {}) {
  const n = segments + 1;
  const position = new Float32Array(n * n * 3);
  const info = new Float32Array(n * n * 2); // reefness, occlusion
  const heights = new Float32Array(n * n);
  const xs = new Float32Array(n), zs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i / segments) * 2 - 1;
    xs[i] = CENTER.x + warp(u);
    zs[i] = CENTER.z + warp(u);
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const y = seabed(xs[i], zs[j]);
      heights[k] = y;
      position.set([xs[i], y, zs[j]], k * 3);
    }
  }
  // Occlusion: how much lower a point sits than its surroundings (crevices and the feet of bommies).
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = xs[i], z = zs[j];
      let ring = 0;
      for (const [r, w] of [[2, 0.55], [7, 0.45]]) {
        const a = heights[j * n + Math.max(0, i - r)] + heights[j * n + Math.min(segments, i + r)]
          + heights[Math.max(0, j - r) * n + i] + heights[Math.min(segments, j + r) * n + i];
        ring += (a / 4 - heights[k]) * w;
      }
      const near = Math.hypot(x - CENTER.x, z - CENTER.z) < 90;
      info[k * 2] = near ? reefness(x, z) : smooth(0.0, 0.2, fbm2(x * 0.06, z * 0.06, 3));
      info[k * 2 + 1] = 1 - Math.min(0.55, Math.max(0, ring) * 1.1);
    }
  }

  const index = new Uint32Array(segments * segments * 6);
  let t = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      index.set([a, c, b, b, c, d], t);
      t += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aGround', new THREE.BufferAttribute(info, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.96 });
  const detail = detailTexture();
  const ground = attribute('aGround', 'vec2');
  const wp = positionWorld;

  // how rocky this fragment is: placement, plus steep ground, broken up with noise so edges are ragged
  const rockiness = Fn(() => {
    const ragged = texture(detail, wp.xz.mul(0.23)).b.sub(0.5);
    const slope = float(1).sub(normalWorldGeometry.y);
    const r = ground.x.add(ragged.mul(0.85)).add(slope.mul(1.5));
    return smoothstep(0.34, 0.56, r);
  });

  const sandColor = Fn(() => {
    const big = texture(detail, wp.xz.mul(0.037)).b;
    const mid = texture(detail, wp.xz.mul(0.31)).b;
    const grain = texture(detail, wp.xz.mul(0.9)).a;
    let c = mix(color('#d6ccb0'), color('#e6dfca'), smoothstep(0.3, 0.75, big));
    c = mix(c, color('#c3bfa3'), smoothstep(0.55, 0.85, mid).mul(0.45));
    c = c.mul(grain.mul(0.22).add(0.9));
    // individual grains, which only resolve when your mask is right over them (mips average them away)
    c = c.mul(texture(detail, wp.xz.mul(5.7)).a.mul(0.34).add(0.83));
    c = c.mul(mix(float(1), float(0.72), smoothstep(0.76, 0.92, float(1).sub(texture(detail, wp.xz.mul(4.3).add(0.61)).g))));
    // shell fragments and coral rubble
    const flecks = texture(detail, wp.xz.mul(1.7));
    const pale = smoothstep(0.78, 0.9, float(1).sub(flecks.g));
    c = mix(c, color('#f2ecdc'), pale.mul(smoothstep(0.45, 0.6, flecks.b)));
    // rubble gathers in drifts; two mismatched cell sizes keep it from reading as a pattern
    const drift = smoothstep(0.56, 0.74, texture(detail, wp.xz.mul(0.173).add(0.19)).b);
    const turned = vec2(wp.x.mul(0.8).sub(wp.z.mul(0.6)), wp.x.mul(0.6).add(wp.z.mul(0.8)));
    const chipA = smoothstep(0.74, 0.88, float(1).sub(texture(detail, turned.mul(0.71).add(0.37)).g));
    const chipB = smoothstep(0.76, 0.9, float(1).sub(texture(detail, wp.xz.mul(1.37).add(0.11)).g));
    c = mix(c, color('#958d72'), chipA.mul(texture(detail, turned.mul(0.29)).a).mul(drift).mul(0.9));
    c = mix(c, color('#a58c80'), chipB.mul(texture(detail, wp.xz.mul(0.37)).a).mul(drift).mul(0.7));
    return c;
  });

  const rockColor = Fn(() => {
    const n3 = normalWorldGeometry;
    const a = triplanarDetail(wp, n3, float(0.16));
    const b = triplanarDetail(wp, n3, float(0.55));
    const fine = triplanarDetail(wp, n3, float(1.9));
    let c = mix(color('#77765a'), color('#a29a74'), smoothstep(0.35, 0.65, a.b));
    // crusts: coralline mauve, ochre, olive turf, pale dead coral
    c = mix(c, color('#9a6f7e'), smoothstep(0.55, 0.66, b.b).mul(smoothstep(0.45, 0.58, a.a)));
    c = mix(c, color('#b08a45'), smoothstep(0.58, 0.68, triplanarDetail(wp.add(vec3(7.3)), n3, float(0.43)).b).mul(0.85));
    c = mix(c, color('#5d6a43'), smoothstep(0.56, 0.7, triplanarDetail(wp.add(vec3(3.1, 9, 1)), n3, float(0.34)).b).mul(0.8));
    c = mix(c, color('#c9c9ac'), smoothstep(0.6, 0.72, triplanarDetail(wp.add(vec3(11, 2, 5)), n3, float(0.62)).b).mul(0.75));
    // polyp dimples and speckle
    c = c.mul(mix(float(0.72), float(1.14), smoothstep(0.12, 0.7, fine.g)));
    c = c.mul(fine.a.mul(0.35).add(0.83));
    const close = triplanarDetail(wp, n3, float(6.5));
    c = c.mul(mix(float(0.78), float(1.16), smoothstep(0.14, 0.68, close.g))).mul(close.a.mul(0.3).add(0.85));
    // sand settles on flat tops
    const settle = smoothstep(0.9, 0.99, n3.y).mul(smoothstep(0.5, 0.64, b.a));
    return mix(c, color('#cfc6a8'), settle.mul(0.55));
  });

  material.colorNode = Fn(() => {
    const rock = rockiness();
    const c = mix(sandColor(), rockColor().mul(0.84), rock);
    // hollows hold shadow; on rock more than on open sand
    return c.mul(mix(ground.y, ground.y.mul(ground.y), rock).mul(0.88).add(0.12));
  })();

  material.normalNode = Fn(() => {
    const rock = rockiness();
    const n0 = normalWorldGeometry;
    // rock: knobs and pits at two scales
    let rockNormal = detailNormal(wp, n0, float(0.5), float(0.85), float(0));
    rockNormal = detailNormal(wp, rockNormal, float(1.45), float(0.25), float(0.45));
    rockNormal = detailNormal(wp, rockNormal, float(6.5), float(0.2), float(0.55));
    // sand: gentle current ripples, wandering, plus small hummocks
    const wander = texture(detail, wp.xz.mul(0.08)).b.mul(14);
    const phase = wp.x.mul(0.62).add(wp.z.mul(0.78)).mul(24).add(wander);
    const patch = smoothstep(0.35, 0.6, texture(detail, wp.xz.mul(0.045).add(0.5)).b);
    const slope = cos(phase).mul(0.11).mul(patch);
    const rippled = normalize(n0.sub(vec3(slope.mul(0.62), 0, slope.mul(0.78))));
    const hummocks = detailNormal(wp, rippled, float(0.8), float(0.2), float(0));
    const sandNormal = detailNormal(wp, hummocks, float(5.7), float(0.14), float(0.1));
    return toViewNormal(normalize(mix(sandNormal, rockNormal, rock)));
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'seabed';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  material.shadowSide = THREE.FrontSide;
  return mesh;
}
