// Skin for every fish: the species painting, a soft glow from the bright sand below and a wet sheen,
// plus the swimming wave that runs from head to tail.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3, texture, attribute, positionGeometry, normalView, positionViewDirection,
  sin, dot, abs, pow, mix, smoothstep, sign,
} from 'three/tsl';
import { fishTexture } from './fish-textures.js';

export function fishMaterial(species, { roughness = 0.38 } = {}) {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness });
  material.side = THREE.DoubleSide;
  const tex = fishTexture(species);
  const side = attribute('aSide', 'vec2');
  const fin = attribute('aFin', 'float');
  const skin = texture(tex, side);
  material.colorNode = skin;
  const rim = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3);
  const glow = mix(float(0.1), float(0.24), smoothstep(0.5, 1.0, fin));
  material.emissiveNode = skin.rgb.mul(glow).add(vec3(0.06, 0.14, 0.16).mul(rim));
  return material;
}

/** Bends a point of the fish (local space) by the swim cycle. phase in radians, amp ~0.05..0.14. */
export const swimPose = Fn(([p, phase, amp, kind]) => {
  const s = float(0.46).sub(p.x).clamp(0, 1.15);
  const wave = sin(phase.sub(s.mul(5.4)));
  const body = wave.mul(amp).mul(s.mul(s).add(0.05));
  // pectoral fins scull on their own beat
  const paddle = smoothstep(1.5, 2.0, kind);
  const flap = sin(phase.mul(1.35).add(sign(p.z).mul(0.9))).mul(abs(p.z).sub(0.05).max(0)).mul(paddle);
  return vec3(p.x, p.y.add(flap.mul(0.55)), p.z.add(body).add(flap.mul(sign(p.z)).mul(0.45)));
});

export const finKind = () => attribute('aFin', 'float');
export const localPoint = () => positionGeometry;
