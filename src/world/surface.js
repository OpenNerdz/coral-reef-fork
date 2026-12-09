// The sea surface, one mesh for both sides.
//  From below: Snell's window onto the sky, and outside it a wavy mirror that reflects the reef.
//  From above: sky reflection by Fresnel over the refracted reef, sun glitter, turquoise lagoon, deep blue off
//  the drop.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, texture, uniform, positionLocal, positionWorld, cameraPosition, screenUV,
  viewportSharedTexture, viewportDepthTexture, perspectiveDepthToViewZ, positionView, cameraNear, cameraFar,
  normalize, dot, max, min, mix, smoothstep, pow, reflect, refract, length, exp, select, color, clamp,
} from 'three/tsl';
import { uniforms, waterColor } from '../render/optics.js';
import { makeRippleTexture } from '../render/textures.js';
import { waveNode, waveHeightNode } from './waves.js';
import { skyColor } from './sky.js';
import { seabed, reefness, HOME, DEEP } from './layout.js';
import { ISLANDS, floorAt, WORLD_RADIUS } from './archipelago.js';

const MAP = { x0: -150, z0: -180, size: 290, res: 448 };

/** A top-down painting of the floor: colour in RGB, depth in A. The mirror under the surface reads it. */
export function makeReefMap() {
  const { x0, z0, size, res } = MAP;
  const data = new Uint8Array(res * res * 4);
  const sand = new THREE.Color('#d8d2ba');
  const reef = [new THREE.Color('#6f7552'), new THREE.Color('#9a8754'), new THREE.Color('#7d6a68'), new THREE.Color('#5c6d4c'), new THREE.Color('#a59a76')];
  const c = new THREE.Color();
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = x0 + (i / res) * size, z = z0 + (j / res) * size;
      const y = seabed(x, z);
      const r = reefness(x, z);
      const k = Math.abs(Math.floor(Math.sin(Math.floor(x * 1.3) * 12.9 + Math.floor(z * 1.3) * 78.2) * 4375.8)) % reef.length;
      c.copy(sand).lerp(reef[k], THREE.MathUtils.smoothstep(r, 0.3, 0.65));
      c.convertLinearToSRGB();
      data.set([c.r * 255, c.g * 255, c.b * 255, THREE.MathUtils.clamp(-y / 30, 0, 1) * 255], (j * res + i) * 4);
    }
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const SEA = { half: WORLD_RADIUS + 60, res: 512 };

/**
 * How deep the water is over the whole archipelago, coarsely: the reef map above only reaches the home reef,
 * and the pale shallows round every other island have to show from a long way off.
 */
export function makeSeaMap() {
  const { half, res } = SEA;
  const data = new Uint8Array(res * res).fill(255);
  const px = (half * 2) / res;
  const fill = (cx, cz, reach) => {
    const i0 = Math.max(0, Math.floor((cx - reach - (HOME.x - half)) / px)), i1 = Math.min(res - 1, Math.ceil((cx + reach - (HOME.x - half)) / px));
    const j0 = Math.max(0, Math.floor((cz - reach - (HOME.z - half)) / px)), j1 = Math.min(res - 1, Math.ceil((cz + reach - (HOME.z - half)) / px));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const y = floorAt(HOME.x - half + (i + 0.5) * px, HOME.z - half + (j + 0.5) * px);
      data[j * res + i] = Math.min(data[j * res + i], THREE.MathUtils.clamp(y / DEEP, 0, 1) * 255);
    }
  };
  fill(HOME.x, HOME.z, 340);
  for (const isle of ISLANDS) fill(isle.x, isle.z, isle.reach + 40);
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function polarGrid(rings = 150, segments = 220, inner = 0.04, outer = 2600) {
  const position = new Float32Array((rings + 1) * segments * 3 + 3);
  const index = [];
  for (let r = 0; r <= rings; r++) {
    const radius = inner * Math.pow(outer / inner, r / rings);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      position.set([Math.cos(a) * radius, 0, Math.sin(a) * radius], (r * segments + s) * 3);
    }
  }
  const centre = (rings + 1) * segments;
  for (let s = 0; s < segments; s++) index.push(centre, (s + 1) % segments, s);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s, b = r * segments + ((s + 1) % segments);
      const c = a + segments, d = b + segments;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setIndex(index);
  return g;
}

export function createSurface() {
  const ripples = makeRippleTexture(512);
  const reefMap = makeReefMap();
  const seaMap = makeSeaMap();
  const offset = uniform(new THREE.Vector2());
  const t = uniforms.time;

  const worldXZ = positionLocal.xz.add(offset);
  const calm = float(1).sub(smoothstep(60, 220, length(positionLocal.xz)));
  const displaced = vec3(positionLocal.x, waveHeightNode(worldXZ, t).mul(calm), positionLocal.z);

  // Slopes: the swell plus three layers of wind ripples moving their own ways.
  const slopes = Fn(([p, dist]) => {
    const w = waveNode(p, t);
    const layer = (scale, vx, vy, strength) => {
      const uvw = p.div(scale).add(vec2(t.mul(vx), t.mul(vy)));
      return texture(ripples, uvw).rg.mul(2).sub(1).mul(strength);
    };
    const fadeFine = float(1).sub(smoothstep(12, 60, dist));
    const s = layer(9.5, 0.011, 0.007, 0.2)
      .add(layer(3.7, -0.019, 0.016, 0.17))
      .add(layer(1.25, 0.043, -0.028, 0.12).mul(fadeFine));
    return w.yz.add(s.mul(mix(float(1), float(0.45), smoothstep(80, 600, dist))));
  });

  const mapUV = (xz) => xz.sub(vec2(MAP.x0, MAP.z0)).div(MAP.size);

  const surfaceColor = (bothSides) => Fn(() => {
    const P = positionWorld;
    const toP = P.sub(cameraPosition);
    const dist = length(toP);
    const I = toP.div(max(dist, 1e-3));
    const s = slopes(P.xz, dist);
    const n = normalize(vec3(s.x.negate(), 1, s.y.negate()));
    const near = cameraPosition.add(I.mul(0.22));
    const below = near.y.lessThan(waveHeightNode(near.xz, t));

    // from underneath, the smallest ripples break the window's rim and the mirror into glitter
    const chop = texture(ripples, P.xz.div(0.62).add(vec2(t.mul(-0.07), t.mul(0.055)))).rg.mul(2).sub(1)
      .mul(0.1).mul(float(1).sub(smoothstep(4, 15, dist)));
    const sd = s.add(chop);
    const nBelow = normalize(vec3(sd.x.negate(), 1, sd.y.negate()));

    // ---------- seen from below ----------
    const nDown = nBelow.negate();
    const cosI = max(dot(I.negate(), nDown), 0);
    const T = refract(I, nDown, float(1.333));
    const tir = float(1).sub(float(1.777).mul(float(1).sub(cosI.mul(cosI))));
    // Fresnel from the water side, reaching total reflection at the critical angle
    const cosT = max(tir, 0).sqrt();
    const fres = select(tir.lessThanEqual(0), float(1), float(0.02).add(pow(float(1).sub(cosT), 5).mul(0.98)));
    const sky = skyColor(normalize(select(tir.lessThanEqual(0), vec3(0, 1, 0), T)));
    // the window is bright: the whole sky squeezed into a cone, tinted by the water it passes
    const window = sky.mul(vec3(0.8, 0.9, 0.96));

    // the mirror: follow the reflected ray down to the floor
    const R = reflect(I, nDown);
    const run = float(-5.1).sub(P.y).div(min(R.y, -0.03));
    const hit = P.xz.add(R.xz.mul(run));
    const floor = texture(reefMap, mapUV(hit)).level(clamp(run.mul(0.12), 0, 6));
    const lit = floor.rgb.mul(vec3(0.34, 0.74, 0.86)).mul(0.7);
    const veil = float(1).sub(exp(run.mul(-0.12)));
    const mirror = mix(lit, waterColor(vec3(R.x, R.y.negate().mul(0.35), R.z)), veil);

    // facets tipped one way mirror bright sand, the other way open water: the waves show in the mirror
    const band = clamp(dot(sd, vec2(0.62, 0.78)).mul(1.15), -0.24, 0.34).mul(float(1).sub(smoothstep(7, 22, dist).mul(0.85)));
    const under = mix(window, mirror.mul(band.add(0.82)), fres).toVar();
    // glints: facets that happen to throw the sun straight at the eye
    const mu = max(dot(normalize(T), uniforms.sunDir), 0);
    const glint = pow(mu, 320).mul(14).add(pow(mu, 40).mul(0.5)).mul(float(1).sub(fres));
    under.addAssign(uniforms.sunDisc.mul(glint));
    // water between the eye and the surface
    const transmit = exp(uniforms.absorb.mul(dist).negate());
    const haze = float(1).sub(exp(dist.mul(uniforms.haze).negate()));
    const fromBelow = mix(under.mul(transmit), waterColor(I), haze);

    // deep under, the view from above can never be asked for: skip it, and the framebuffer copy it needs
    if (!bothSides) return vec4(fromBelow, 1);

    // ---------- seen from above ----------
    const V = I.negate();
    const nUp = n;
    const cosV = max(dot(V, nUp), 0.001);
    // far off, the waves turn their faces to the eye: less mirror, and what they mirror is higher, bluer sky
    const rough = smoothstep(18, 320, dist);
    const F = min(float(0.02).add(pow(float(1).sub(cosV), 5).mul(0.98)), mix(float(1), float(0.42), rough));
    const refl = reflect(I, nUp).toVar();
    const reflected = skyColor(normalize(vec3(refl.x, refl.y.abs().add(rough.mul(0.16)), refl.z)));

    // the reef through the surface, wobbling with the ripples
    const wobble = s.mul(0.028).div(dist.mul(0.12).add(1));
    const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(screenUV.add(wobble)).x, cameraNear, cameraFar);
    const valid = sceneZ.lessThan(positionView.z); // something really lies behind the surface
    const st = screenUV.add(select(valid, wobble, vec2(0)));
    const behindZ = perspectiveDepthToViewZ(viewportDepthTexture(st).x, cameraNear, cameraFar);
    const through = positionView.z.sub(behindZ).max(0).mul(dist.div(positionView.z.negate().max(0.05)));
    const seen = viewportSharedTexture(st).rgb;

    // column colour: what the water itself sends up, deeper and bluer off the reef
    // inside the reef map, its finer depth; everywhere else the chart of the whole archipelago
    const muv = mapUV(P.xz);
    const edgeIn = min(min(muv.x, muv.y), min(float(1).sub(muv.x), float(1).sub(muv.y)));
    const onReefMap = smoothstep(0.0, 0.05, edgeIn);
    const seaDepth = texture(seaMap, P.xz.sub(vec2(HOME.x - SEA.half, HOME.z - SEA.half)).div(SEA.half * 2)).r.mul(-DEEP);
    const depthHere = mix(seaDepth, texture(reefMap, muv).a.mul(30), onReefMap);
    const lagoon = mix(color('#35d6d2'), color('#13a8c9'), smoothstep(2.5, 7, depthHere));
    const patches = texture(reefMap, mapUV(P.xz)).rgb;
    const reefShade = smoothstep(0.62, 0.3, dot(patches, vec3(0.33))).mul(smoothstep(9, 6, depthHere)).mul(onReefMap);
    const tinted = mix(lagoon, color('#157f86'), reefShade.mul(0.75));
    // past the reef flat the floor falls away and the sea turns navy
    // (the shallows keep their colour however far off: that pale ring is how you find an island)
    const offshore = max(smoothstep(8, 19, depthHere), smoothstep(110, 330, dist).mul(smoothstep(2.2, 6.5, depthHere)));
    const body = mix(tinted, color('#06439b'), offshore);
    const clear = exp(through.mul(-0.07));
    const refracted = mix(body, seen, clear.mul(float(1).sub(smoothstep(9, 18, depthHere))).mul(float(1).sub(smoothstep(25, 90, dist))));

    const H = normalize(uniforms.sunDir.add(V));
    const sparkle = pow(max(dot(nUp, H), 0), 900).mul(60).add(pow(max(dot(nUp, H), 0), 120).mul(0.5));
    const over = mix(refracted, reflected, F).add(uniforms.sunDisc.mul(sparkle));
    const aerial = float(1).sub(exp(dist.mul(-0.00048)));
    const fromAbove = mix(over, color('#b9d6ee'), aerial);

    return vec4(select(below, fromBelow, fromAbove), 1);
  })();

  const make = (bothSides) => {
    const m = new THREE.MeshBasicNodeMaterial();
    m.side = THREE.DoubleSide;
    m.transparent = bothSides; // drawn after the reef so it can look through itself
    m.depthWrite = true;
    m.fog = false;
    m.positionNode = displaced;
    m.colorNode = surfaceColor(bothSides);
    return m;
  };
  const full = make(true), deep = make(false);

  const mesh = new THREE.Mesh(polarGrid(), full);
  mesh.name = 'surface';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;

  return {
    mesh,
    reefMap,
    materials: [full, deep],
    update(dt, time, camera) {
      offset.value.set(camera.position.x, camera.position.z);
      mesh.position.set(camera.position.x, 0, camera.position.z);
      // swap well below any wave trough, so the two never disagree on screen
      mesh.material = camera.position.y < -0.9 ? deep : full;
    },
  };
}
