// How light behaves in this water. Every material goes through the same three things, so the whole reef
// agrees: sunlight filtered by depth and focused into caustics, a fill from the water around it, and the
// view path (red goes first, then everything melts into water colour that depends on where you look).
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, vec2, vec3, vec4, float, texture, positionWorld, cameraPosition, output,
  exp, mix, smoothstep, clamp, max, dot, length, pow, select,
} from 'three/tsl';
import { SUN_DIR, WATER_LEVEL } from '../core/config.js';
import { waveHeightNode } from '../world/waves.js';

/** The sun's direction under water (Snell: rays bend toward vertical). */
export const SUN_DIR_WATER = (() => {
  const h = new THREE.Vector2(SUN_DIR.x, SUN_DIR.z);
  const sinAir = h.length();
  const sinWater = sinAir / 1.333;
  h.setLength(sinWater);
  return new THREE.Vector3(h.x, Math.sqrt(1 - sinWater * sinWater), h.y).normalize();
})();

const lin = (hex) => new THREE.Color(hex); // Color() converts sRGB hex to linear working space

export const uniforms = {
  time: uniform(0),
  sunDir: uniform(SUN_DIR.clone()),
  sunDirWater: uniform(SUN_DIR_WATER.clone()),
  // linear, intensity included
  sunLight: uniform(new THREE.Color(1.0, 0.955, 0.88).multiplyScalar(3.5)),
  sunDisc: uniform(new THREE.Color(1.0, 0.95, 0.86)),
  // water colours at an endless distance, sampled from the reference photos
  waterLagoon: uniform(lin('#17aec6')),
  waterOpen: uniform(lin('#0566c6')),
  waterUp: uniform(lin('#58d2ee')),
  waterDown: uniform(lin('#0b6d86')),
  absorb: uniform(new THREE.Vector3(0.052, 0.013, 0.009)), // per metre of view path
  haze: uniform(0.027),                                     // how fast the water colour takes over
  causticStrength: uniform(1.0),
  causticTile: uniform(4.6),
  openDir: uniform(new THREE.Vector2(-0.85, -0.53).normalize()), // toward the drop-off
};

let causticTexture = null;
export function setCausticTexture(t) { causticTexture = t; }

/** Caustic brightness at a world point (mean about 1), with a little colour fringing. */
export const causticAt = Fn(([p]) => {
  const depth = max(float(WATER_LEVEL).sub(p.y), 0);
  // follow the sun ray back up to where it entered the water
  const entry = p.xz.add(uniforms.sunDirWater.xz.div(uniforms.sunDirWater.y).mul(depth));
  const t = uniforms.time;
  const uvA = entry.div(uniforms.causticTile).add(vec2(t.mul(0.006), t.mul(0.004)));
  const fringe = vec2(0.0022, 0.0011);
  const r = texture(causticTexture, uvA.add(fringe)).r;
  const g = texture(causticTexture, uvA).r;
  const b = texture(causticTexture, uvA.sub(fringe)).r;
  // a second, larger, turned copy breaks the repetition of the tile
  const turned = vec2(entry.x.mul(0.8).sub(entry.y.mul(0.6)), entry.x.mul(0.6).add(entry.y.mul(0.8)));
  const wide = texture(causticTexture, turned.div(uniforms.causticTile.mul(2.31)).sub(vec2(t.mul(0.003), 0))).r;
  const c = vec3(r, g, b).mul(wide.mul(0.45).add(0.6));
  const fade = smoothstep(0.15, 1.4, depth).mul(float(1).sub(smoothstep(7, 22, depth).mul(0.75)));
  return mix(vec3(1), c.mul(1.04).add(0.04), fade.mul(uniforms.causticStrength));
});

/** The sun as every lit surface sees it. */
export const sunColorNode = Fn(() => {
  const p = positionWorld;
  const depth = max(float(WATER_LEVEL).sub(p.y), 0);
  const filtered = exp(depth.mul(vec3(-0.058, -0.017, -0.012)));
  const under = uniforms.sunLight.mul(filtered).mul(causticAt(p));
  return select(p.y.lessThan(0.03), under, uniforms.sunLight);
})();

/** Water colour seen along a direction. */
export const waterColor = Fn(([dir]) => {
  const flat = dir.xz.div(max(length(dir.xz), 1e-4));
  const open = smoothstep(-0.15, 0.95, dot(flat, uniforms.openDir));
  const horizontal = mix(uniforms.waterLagoon, uniforms.waterOpen, open);
  const up = smoothstep(0.02, 0.75, dir.y);
  const down = smoothstep(0.03, 0.55, dir.y.negate());
  const col = mix(mix(horizontal, uniforms.waterUp, up), uniforms.waterDown, down);
  // forward scattering: the water glows toward the sun
  const toSun = pow(max(dot(dir, uniforms.sunDirWater), 0), 5);
  return col.add(vec3(0.08, 0.2, 0.2).mul(toSun));
});

/** Applies the water between the eye and a point. Handles the eye or the point being above the surface. */
export const viewThroughWater = Fn(([color, worldPos]) => {
  const toP = worldPos.sub(cameraPosition);
  const dist = length(toP).max(1e-3);
  const dir = toP.div(dist);
  // The lens sits a little in front of the eye; per pixel it is above or below, which draws the waterline.
  const near = cameraPosition.add(dir.mul(0.22));
  const level = waveHeightNode(near.xz, uniforms.time);
  const eyeBelow = near.y.lessThan(level);
  const pointBelow = worldPos.y.lessThan(0.06);
  const eyeY = near.y;
  const fracUp = clamp(level.sub(eyeY).div(max(worldPos.y.sub(eyeY), 1e-3)), 0, 1);
  const fracDown = clamp(level.sub(worldPos.y).div(max(eyeY.sub(worldPos.y), 1e-3)), 0, 1);
  const path = select(
    eyeBelow,
    select(pointBelow, dist, dist.mul(fracUp)),
    select(pointBelow, dist.mul(fracDown), float(0)),
  );
  const transmit = exp(uniforms.absorb.mul(path).negate());
  const veil = float(1).sub(exp(path.mul(uniforms.haze).negate()));
  const under = color.mul(transmit).mul(float(1).sub(veil)).add(waterColor(dir).mul(veil));
  // above water: a light blue aerial haze toward the horizon
  const air = float(1).sub(exp(dist.mul(-0.00055)));
  const aboveAir = mix(under, vec3(0.5, 0.68, 0.86), air.mul(select(eyeBelow, float(0), float(1))).mul(select(pointBelow, float(0), float(1))));
  return aboveAir;
});

/** For scene.fogNode: every material with fog = true is seen through the water. */
export const waterFogNode = Fn(() => vec4(viewThroughWater(output.rgb, positionWorld), output.a))();
