// The materials of the island floor: one for everything that grows (wind, leaf veins, light through leaves,
// flowers in the instance's colour), one for wood, stone, nuts and shells (grain and moss). Both place their
// instances in the vertex shader from three small per-instance vectors instead of a matrix:
//
//   iA = (x, y, z, yaw)                    where it stands; yaw turns local +x toward (cos yaw, sin yaw)
//   iB = (scale, yScale, slope x, slope z)  size, extra height (plants) or girth (solids), ground gradient
//   iC = (hue, accent, light, fade)         hue: -1 lush .. 1 dry; accent: flower colour (0..1, < 0 none) or,
//                                           on solids, moss; light: 0 deep shade .. 1 full sun; fade: the
//                                           distance at which the instance has shrunk away
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, vec4, float, sin, cos, mix, smoothstep, normalize, varying, select, fract, abs, max, dot, length,
  positionLocal, normalLocal, positionWorld, cameraPosition, cameraViewMatrix, output, texture, uniformArray, uniform,
} from 'three/tsl';
import { LAND_SHADOW } from './jungle-shadow.js';
import { uniforms, airHaze } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { windHere, pushOf } from './weather-wind.js';
import { detailTexture } from '../render/surface-detail.js';

/** The trade wind's quarter (the weather turns the real wind about it: weather-uniforms.js). */
export const WIND = new THREE.Vector2(0.9, 0.42).normalize();

/** Flower colours, picked by the instance's accent: index = floor(accent * 16). */
export const FLOWER = {
  pink: 0, red: 1, scarlet: 2, yellow: 3, white: 4, purple: 5, orange: 6, blush: 7, lilac: 8, crimson: 9, gold: 10, cream: 11,
};
export const FLOWER_COLOURS = ['#d2479e', '#c81f1b', '#e2532a', '#f2c418', '#f4f1e8', '#8a4fc2', '#f28a22', '#f2a2bc', '#b890e2', '#a8123a', '#f6d640', '#f4e8c2',
  '#d2479e', '#d2479e', '#d2479e', '#d2479e'].map((h) => new THREE.Color(h));
export const accentOf = (name) => (FLOWER[name] + 0.5) / 16;

/**
 * The dark-adapted eye at night: on a clear night with a good moon you can see your way across the forest
 * floor though the canopy hides most of the sky. A fill in proportion to the sky's own light, so cloud and a
 * thin moon take it away again; exactly nothing by day.
 */
export const nightEye = (albedo) => albedo.mul(uniforms.airSkyFill).mul(W.night.mul(4.5));

const iA = attribute('iA', 'vec4');
const iB = attribute('iB', 'vec4');
const iC = attribute('iC', 'vec4');
const aCol = attribute('aCol', 'vec4');
const aExt = attribute('aExt', 'vec4');

const yawC = cos(iA.w), yawS = sin(iA.w);
const turn = (v) => vec3(v.x.mul(yawC).sub(v.z.mul(yawS)), v.y, v.x.mul(yawS).add(v.z.mul(yawC)));
const flatDistance = length(iA.xz.sub(cameraPosition.xz));
const fadeScale = smoothstep(iC.w, iC.w.mul(0.8), flatDistance);
const hash = fract(sin(iA.x.mul(12.9898).add(iA.z.mul(78.233))).mul(43758.5453));

/** Shared placement: scale, turn, settle the foot on the slope, then wind and the push of your legs. */
function placement({ solid }) {
  return Fn(() => {
    const s = iB.x;
    const p = positionLocal.mul(solid ? vec3(s, s.mul(iB.y), s.mul(iB.y)) : vec3(s, s.mul(iB.y), s));
    const q = turn(p);
    // the foot follows the ground's slope; a plant's upper parts grow straight up
    const follow = solid ? float(1) : float(1).sub(smoothstep(0.02, 0.9, p.y));
    const onSlope = vec3(q.x, q.y.add(iB.z.mul(q.x).add(iB.w.mul(q.z)).mul(follow)), q.z);
    if (solid) return iA.xyz.add(onSlope.mul(fadeScale));
    const w = iA.xyz.add(onSlope);
    // the weather's wind: gusts are patches of stronger air carried across the island (weather-wind.js), so
    // you can watch one come through the grass; a quicker flutter on top
    const air = windHere(w.xz);
    const speed = length(air.xy);
    const push = pushOf(speed);
    const gust = push.mul(air.z.mul(air.z).mul(1.1).add(0.15));
    const flutter = sin(W.flutter.add(w.x.mul(2.1)).add(w.z.mul(1.7)).add(positionLocal.y.mul(8.0))).mul(push.mul(0.6).add(0.5));
    const sway = aExt.x.mul(s);
    const blow = air.xy.div(speed.max(0.05)).mul(gust.add(flutter.mul(0.2)).mul(sway));
    // plants part around your legs
    const away = w.xz.sub(cameraPosition.xz);
    const dc = length(away).max(0.05);
    const near = smoothstep(0.95, 0.2, dc).mul(smoothstep(2.6, 1.9, cameraPosition.y.sub(iA.y)));
    const legs = away.div(dc).mul(near.mul(sway).mul(3.0));
    // a stem bends, it does not stretch: however hard it blows, the tip stays within reach of its height
    const reach = p.y.max(0).mul(0.85).add(0.02);
    const off0 = blow.add(legs);
    const off = off0.div(length(off0).div(reach).add(1));
    const bent = vec3(onSlope.x.add(off.x), onSlope.y.sub(length(off).mul(0.35)), onSlope.z.add(off.y));
    // flower parts vanish on plants that are not in flower
    const flowerPart = aCol.w.greaterThan(0.5).and(aCol.w.lessThan(1.5));
    const shown = select(flowerPart.and(iC.y.lessThan(0)), float(0), fadeScale);
    return iA.xyz.add(bent.mul(shown));
  })();
}

const worldNormal = varying(normalize(turn(normalLocal)), 'vGroundNormal');
const viewNormal = normalize(cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz);

/** Light under the canopy: shade is cooler and dimmer, and full sun is left as it is. */
export const canopy = (light) => mix(vec3(0.3, 0.36, 0.37), vec3(1), light);

/**
 * Where the sun's real shadows reach round the eye (jungle-shadow.js; island.js keeps these up to date). Inside it
 * the ground and what lies on it are shaded by those, and the painted canopy gloom mostly steps aside.
 */
export const LAND_REAL = { on: uniform(0), box: uniform(Math.max(1, LAND_SHADOW.box)), centre: uniform(new THREE.Vector2()) };
const realHere = () => LAND_REAL.on.mul(float(1).sub(smoothstep(LAND_REAL.box.mul(0.75), LAND_REAL.box.mul(0.97), length(positionWorld.xz.sub(LAND_REAL.centre)))));
/**
 * Where a thing lying on the ground looks up the sun's shadow from: a hand's breadth higher, or the ground (which
 * casts too) shadows the leaves lying a few millimetres over it.
 */
const clearOfGround = () => positionWorld.add(vec3(0, 0.12, 0));
/** canopy() for things lying on the ground that take the real shadows too (as the ground does: island.js). */
const lyingCanopy = (light) => mix(canopy(light), mix(vec3(1), canopy(light), 0.25), realHere());

/** The same blue aerial haze the other island plants use (their fog is off). */
export const haze = () => {
  const dist = positionWorld.sub(cameraPosition).length();
  return vec4(airHaze(output.rgb, dist), output.a);
};

const plants = {};
/** lying: for leaves and fronds on the ground, which take the real shadows (undergrowth.js). */
export function plantMaterial(lying = false) {
  if (plants[lying]) return plants[lying];
  // (what lies on the ground is lit as the ground is, sky and all, so it sits in the same shade)
  const m = lying ? new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.9 }) : new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  m.fog = false;
  m.positionNode = placement({ solid: false });
  if (lying) m.receivedShadowPositionNode = clearOfGround();
  m.normalNode = viewNormal;
  const pal = uniformArray(FLOWER_COLOURS, 'color');
  const accentPart = aCol.w.greaterThan(0.5).and(aCol.w.lessThan(1.5));
  const v = aExt.w;
  const leafy = v.lessThan(1.3);
  const albedo = Fn(() => {
    const flower = pal.element(iC.y.mul(16).floor().clamp(0, 15).toInt()).mul(aCol.rgb);
    const base = aCol.rgb;
    // dry ground yellows the grass, damp shade deepens it
    const hue = iC.x;
    const dried = mix(base, base.mul(vec3(1.32, 1.07, 0.52)), hue.max(0));
    const tinted = mix(dried, base.mul(vec3(0.66, 0.84, 0.9)), hue.negate().max(0));
    const c = select(accentPart, flower, tinted).mul(hash.mul(0.24).add(0.88)).toVar();
    // a paler midrib and darker margins on leaves
    const av = abs(v);
    const veined = av.lessThan(1.01);
    const midrib = smoothstep(0.14, 0.0, av).mul(0.16);
    const margin = smoothstep(0.62, 1.0, av).mul(0.1);
    c.assign(select(veined, c.mul(float(1).add(midrib).sub(margin)), c));
    // wet leaves are a shade darker
    return c.mul(aExt.y).mul(lying ? lyingCanopy(iC.z) : canopy(iC.z)).mul(float(1).sub(W.wet.mul(0.12)));
  })();
  m.colorNode = albedo;
  // sunlight through the leaves when you look toward the sun
  const view = normalize(positionWorld.sub(cameraPosition));
  const through = max(dot(view, uniforms.sunDir), 0).pow(4);
  m.emissiveNode = select(leafy, albedo.mul(uniforms.sunLight).mul(through.mul(0.1).add(0.012)).mul(iC.z.mul(0.8).add(0.2)), vec3(0)).add(nightEye(albedo));
  m.outputNode = haze();
  plants[lying] = m;
  return m;
}

let solid = null;
export function solidMaterial() {
  if (solid) return solid;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.roughnessNode = mix(float(0.9), float(0.5), W.wet);
  m.fog = false;
  m.positionNode = placement({ solid: true });
  m.receivedShadowPositionNode = clearOfGround();
  m.normalNode = viewNormal;
  const detail = detailTexture();
  const wp = positionWorld;
  m.colorNode = Fn(() => {
    const grain = texture(detail, wp.xz.mul(1.9).add(wp.y.mul(1.3))).a;
    const fine = texture(detail, vec2(wp.x.add(wp.z), wp.y).mul(4.1)).a;
    const blotch = texture(detail, wp.xz.mul(0.37).add(wp.y.mul(0.2))).b;
    // hue: > 0 pales and warms (coral limestone, weathered wood), < 0 darkens
    const tint = mix(vec3(1), vec3(1.55, 1.5, 1.36), iC.x.max(0)).mul(float(1).add(iC.x.min(0).mul(0.35)));
    const c = aCol.rgb.mul(grain.mul(0.3).add(fine.mul(0.16)).add(0.77)).mul(tint).mul(hash.mul(0.16).add(0.92)).toVar();
    // bark and weathered wood: ridges and cracks running along the trunk (logs lie along their local x)
    const tag = aCol.w;
    const woody = tag.greaterThan(2.5);
    const along = wp.x.mul(yawC).add(wp.z.mul(yawS));
    const around = wp.z.mul(yawC).sub(wp.x.mul(yawS)).add(wp.y);
    const ridges = texture(detail, vec2(along.mul(0.22), around.mul(3.1))).r;
    const cracks = texture(detail, vec2(along.mul(0.6), around.mul(7.0))).a;
    c.assign(select(woody, c.mul(smoothstep(0.15, 0.85, ridges).mul(0.45).add(0.62)).mul(cracks.mul(0.35).add(0.8)), c));
    // moss on what faces up (stone and bark only), in patches, as much as the instance asks for
    const mossy = tag.greaterThan(1.5).and(tag.lessThan(3.5));
    const cover = smoothstep(0.3, 0.7, worldNormal.y.mul(0.8).add(blotch.sub(0.5).mul(1.4)).add(iC.y.mul(0.35))).mul(iC.y.max(0).mul(1.4).min(1));
    const moss = mix(vec3(0.045, 0.075, 0.02), vec3(0.11, 0.155, 0.035), grain.mul(fine));
    c.assign(select(mossy, mix(c, moss, cover), c));
    // stone and wood darken when wet
    return c.mul(aExt.y).mul(lyingCanopy(iC.z)).mul(float(1).sub(W.wet.mul(0.34)));
  })();
  m.outputNode = haze();
  solid = m;
  return m;
}

/** Interleaved per-instance data: 12 floats each. */
export const STRIDE = 12;

/** A geometry that draws `shape` once per instance from an interleaved buffer of the layout above. */
export function instancedGeometry(shape, capacity) {
  const g = new THREE.InstancedBufferGeometry();
  for (const name of ['position', 'normal', 'aCol', 'aExt']) g.setAttribute(name, shape.getAttribute(name));
  g.setIndex(shape.getIndex());
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1);
  g.setAttribute('iA', new THREE.InterleavedBufferAttribute(data, 4, 0));
  g.setAttribute('iB', new THREE.InterleavedBufferAttribute(data, 4, 4));
  g.setAttribute('iC', new THREE.InterleavedBufferAttribute(data, 4, 8));
  g.instanceCount = 0;
  g.userData.data = data;
  return g;
}
