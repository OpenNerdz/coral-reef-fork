// A calm tropical noon: pale horizon, deepening blue overhead, a few fair-weather cumulus and one sun.
// The same function is the sky you see after surfacing and the sky seen through the surface from below.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, texture, color, positionWorldDirection, cameraPosition,
  dot, max, mix, smoothstep, pow, normalize, select, exp,
} from 'three/tsl';
import { uniforms, waterColor } from '../render/optics.js';
import { detailTexture } from '../render/surface-detail.js';
import { waveHeightNode } from './waves.js';

const cloudDensity = Fn(([p]) => {
  const tex = detailTexture();
  const t = uniforms.time.mul(0.0009);
  const base = texture(tex, p.mul(0.055).add(vec2(t, 0.31))).b;
  const mid = texture(tex, p.mul(0.19).add(vec2(0.47, t.mul(2)))).b;
  const fine = texture(tex, p.mul(0.67).add(vec2(t.mul(3), 0.11))).b;
  return base.mul(0.62).add(mid.mul(0.27)).add(fine.mul(0.11));
});

export const skyColor = Fn(([dirIn]) => {
  const dir = normalize(dirIn);
  const h = max(dir.y, 0);
  let col = mix(color('#b4d3ee'), color('#6fadf0'), smoothstep(0.0, 0.2, h));
  col = mix(col, color('#2f7ce6'), smoothstep(0.14, 0.62, h));
  col = mix(col, color('#1f63d4'), smoothstep(0.6, 1.0, h));

  // cumulus on a layer overhead, thinning out toward the zenith so the sky stays clear and sunny
  const plane = dir.xz.div(h.add(0.12)).mul(1.9);
  const d = cloudDensity(plane);
  const cover = smoothstep(0.585, 0.665, d).mul(smoothstep(0.015, 0.1, dir.y)).mul(float(1).sub(smoothstep(0.55, 0.95, dir.y).mul(0.8)));
  const toward = cloudDensity(plane.add(uniforms.sunDir.xz.mul(0.22)));
  const lit = float(1).sub(smoothstep(0.56, 0.72, toward).mul(0.75));
  const cloud = mix(color('#a8bdd8'), vec3(1.06, 1.05, 1.03), lit);
  col = mix(col, cloud, cover.mul(0.96));

  // distant towers sitting on the horizon
  const around = dir.xz.div(max(dot(dir.xz, dir.xz).sqrt(), 1e-4));
  const bank = texture(detailTexture(), around.mul(0.43).add(vec2(0.2, 0.7))).b;
  const bankFine = texture(detailTexture(), vec2(around.x.mul(2.1).add(dir.y.mul(9)), around.y.mul(2.1).sub(dir.y.mul(7)))).b;
  const top = smoothstep(0.42, 0.75, bank).mul(0.085).add(bankFine.sub(0.5).mul(0.06));
  const tower = smoothstep(0.0, 0.012, top.sub(dir.y)).mul(smoothstep(-0.005, 0.02, dir.y));
  col = mix(col, mix(color('#c3d5ea'), color('#f4f6f8'), smoothstep(0.0, 0.07, dir.y)), tower.mul(0.9));

  // haze at the very horizon
  col = mix(col, color('#c3dcef'), exp(max(dir.y, 0).mul(-34)).mul(0.75));

  const mu = max(dot(dir, uniforms.sunDir), 0);
  const disc = smoothstep(0.99996, 0.999985, mu).mul(45);
  const halo = pow(mu, 900).mul(2.2).add(pow(mu, 40).mul(0.22)).add(pow(mu, 6).mul(0.07));
  return col.add(uniforms.sunDisc.mul(disc.add(halo).mul(float(1).sub(cover.mul(0.92)))));
});

/** Behind everything: sky above the waterline, endless water below it, split per pixel at the lens. */
export const backgroundNode = Fn(() => {
  const dir = positionWorldDirection;
  const near = cameraPosition.add(dir.mul(0.22));
  const below = near.y.lessThan(waveHeightNode(near.xz, uniforms.time));
  return vec4(select(below, waterColor(dir), skyColor(dir)), 1);
})();

export const SKY_FALLBACK = new THREE.Color('#9cc4ee');
