// What you see when you surface: a low island with a white beach sloping into the lagoon, a dense wall of
// sea lettuce, screw pines and broadleaf canopy with coconut palms leaning out over the sand, water villas on
// stilts along a jetty, a dhoni riding at anchor and terns overhead. Far islets on the horizon, cheaper.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, color, attribute, uv, fract, positionWorld, positionLocal, cameraPosition, mix, smoothstep, texture,
  abs, length, sin, cos, select, uniformArray, max,
} from 'three/tsl';
import { rng, smooth } from '../core/noise.js';
import { uniforms } from '../render/optics.js';
import { detailTexture } from '../render/surface-detail.js';
import { ISLAND, HOME } from './layout.js';
import { ISLANDS } from './archipelago.js';
import { waveHeightNode } from './waves.js';
import { beachWidth, groundHeight, placeAt, reefFloor, spoke, openAt, trailAt } from './isle-shape.js';
import { createForest } from './forest.js';
import { createUndergrowth } from './undergrowth.js';
import { PlantBuilder, plantMaterial, lin } from './foliage.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * The ground as rings that follow the coast: fine across the beach and the waterline, a stride or so apart
 * inland, where you walk on it, and coarse down the slope into the channel. aBeach = (metres inland from
 * the waterline, beach width there); aOpen = how open the ground is (paths and glades, see biomeAt).
 */
function islandGround(isle, { shadow = null }) {
  const home = isle.kind === 'home';
  const floor = home ? reefFloor : null;
  const span = isle.r * 2 * Math.PI;
  const segments = Math.min(1024, Math.max(160, Math.round(span / (home ? 1.0 : 1.5) / 16) * 16));
  const under = home
    ? [-34, -26, -20, -16, -13, -10.5, -8.4, -6.6, -5.1, -3.9, -2.9, -2.1, -1.45, -0.9, -0.42]
    : [-205, -170, -140, -116, -96, -80, -66, -54, -44, -35, -28, -22, -17.5, -14, -11, -8.6, -6.6, -5.1, -3.9, -2.9, -2.1, -1.45, -0.9, -0.42];
  const beach = [0, 0.035, 0.075, 0.12, 0.17, 0.23, 0.3, 0.38, 0.47, 0.56, 0.66, 0.76, 0.86, 0.94, 1];
  const inland = [0.9, 2, 3.4, 5.2, 7.6];
  // the same number of rings on every spoke, so where the coast runs further out they are a little wider apart
  const deepest = isle.r * (1 + (isle.ragged ?? 0.42) * 0.9);
  const core = Math.max(4, Math.ceil(deepest / 2));
  const rings = under.length + beach.length + inland.length + core;
  const position = new Float32Array(segments * rings * 3);
  const info = new Float32Array(segments * rings * 2);
  const open = new Float32Array(segments * rings * 2);
  let k = 0;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const line = spoke(a, isle);
    const { edge, w } = line;
    const ss = [...under, ...beach.map((f) => f * w), ...inland.map((x) => w + x)];
    const last = Math.max(0, edge - w - inland[inland.length - 1]);
    const ds = ss.map((v) => edge - v);
    for (let c = 1; c <= core; c++) ds.push(last * (1 - c / core));
    for (const d of ds) {
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
      position[k * 3] = x;
      position[k * 3 + 1] = line.height(d, floor ? floor(x, z) : null);
      position[k * 3 + 2] = z;
      info[k * 2] = edge - d;
      info[k * 2 + 1] = w;
      const trail = edge - d > w ? trailAt(x, z, isle) : 0;
      open[k * 2] = edge - d > w ? openAt(x, z, isle, trail) : 1;
      open[k * 2 + 1] = trail;
      k++;
    }
  }
  const index = new Uint32Array(segments * (rings - 1) * 6);
  let t = 0;
  for (let i = 0; i < segments; i++) {
    const i2 = (i + 1) % segments;
    for (let j = 0; j < rings - 1; j++) {
      const a = i * rings + j, b = i2 * rings + j;
      index.set([a, a + 1, b, b, a + 1, b + 1], t);
      t += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aBeach', new THREE.BufferAttribute(info, 2));
  g.setAttribute('aOpen', new THREE.BufferAttribute(open, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, shadow ? groundMaterial(shadow) : (isletGround ??= groundMaterial(null)));
  mesh.name = 'island-ground';
  return mesh;
}

let isletGround = null;
function groundMaterial(shadow) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const wp = positionWorld;
  const beach = attribute('aBeach', 'vec2');
  const detail = detailTexture();
  // the swash rides the same waves as the sea surface, damped with distance from the eye just as it is
  const calm = float(1).sub(smoothstep(60, 220, length(wp.xz.sub(cameraPosition.xz))));
  const edge = wp.y.sub(waveHeightNode(wp.xz, uniforms.time).mul(calm));
  m.colorNode = Fn(() => {
    const grain = texture(detail, wp.xz.mul(0.35)).a;
    const fine = texture(detail, wp.xz.mul(1.3)).a;
    const patch = texture(detail, wp.xz.mul(0.05)).b;
    const s = beach.x, w = beach.y;
    const dry = mix(color('#efe8d6'), color('#fcfaf2'), smoothstep(0.3, 0.75, patch)).mul(grain.mul(0.1).add(fine.mul(0.06)).add(0.9));
    // the wet band the swash keeps dark, with a ragged top
    const wetTop = float(0.27).add(texture(detail, wp.xz.mul(0.09)).b.sub(0.5).mul(0.24));
    const wet = mix(color('#c3b28b'), color('#d2c3a0'), patch);
    const c = mix(wet, dry, smoothstep(wetTop.sub(0.12), wetTop.add(0.03), wp.y)).toVar();
    // the high-tide wrack line: a broken band of dry weed, twigs and shell grit
    const wrackY = float(0.68).add(texture(detail, wp.xz.mul(0.04).add(0.3)).b.sub(0.5).mul(0.4));
    const wrack = smoothstep(0.14, 0.0, abs(wp.y.sub(wrackY))).mul(smoothstep(0.42, 0.66, texture(detail, wp.xz.mul(0.11)).b));
    c.assign(mix(c, color('#b3a387'), wrack.mul(0.35)));
    // leaf litter and husks toward the vegetation, dark soil under it
    const toVeg = s.sub(w);
    const spots = smoothstep(0.58, 0.76, texture(detail, wp.xz.mul(0.7)).b).mul(smoothstep(-5, -0.5, toVeg));
    c.assign(mix(c, color('#86704e'), spots.mul(0.55)));
    // Under the trees: dark soil showing through a mat of fallen leaves, greener where the canopy opens,
    // mossy on the hills, and worn pale along the footpaths.
    const openTrail = attribute('aOpen', 'vec2');
    const open = openTrail.x;
    const litter = texture(detail, wp.xz.mul(0.55));
    const soil = mix(color('#3a3122'), color('#5a4c33'), patch);
    const leaves = mix(mix(color('#6b5230'), color('#8a6c3a'), litter.a), color('#4f4a26'), smoothstep(0.45, 0.7, litter.b));
    const floor = mix(soil, leaves, smoothstep(0.3, 0.62, texture(detail, wp.xz.mul(1.9)).g.add(litter.b.mul(0.5)))).toVar();
    const ragged = texture(detail, wp.xz.mul(0.16)).b.sub(0.5);
    const moss = smoothstep(4, 11, wp.y.add(ragged.mul(6))).mul(smoothstep(0.42, 0.6, texture(detail, wp.xz.mul(0.07).add(0.4)).b));
    floor.assign(mix(floor, mix(color('#3f5a24'), color('#587630'), fine), moss.mul(0.7)));
    // glades and the verges of paths are grass; the middle of a path is trodden earth and sand
    const grassy = smoothstep(0.25, 0.7, open.add(ragged.mul(0.5)));
    floor.assign(mix(floor, mix(color('#3f5a20'), color('#5f7a2e'), grain), grassy.mul(0.85)));
    const trod = smoothstep(0.78, 0.97, openTrail.y.add(ragged.mul(0.16))).mul(smoothstep(0.2, 0.45, texture(detail, wp.xz.mul(0.33)).a.add(0.2)));
    floor.assign(mix(floor, mix(color('#a08a62'), color('#c4b48e'), fine), trod.mul(0.8)));
    floor.mulAssign(fine.mul(0.3).add(0.82));
    c.assign(mix(c, floor, smoothstep(-0.8, 1.4, toVeg.add(texture(detail, wp.xz.mul(0.21)).b.sub(0.5).mul(2.6)))));
    // Shade: what the trees cast on the sand (painted once, see shadowMap), and under the canopy a general
    // gloom broken by flecks of sun that drift as the leaves move.
    const fleck = smoothstep(0.56, 0.72, texture(detail, wp.xz.mul(0.19).add(vec2(uniforms.time.mul(0.003), uniforms.time.mul(-0.002)))).b);
    const gloom = smoothstep(1, 9, toVeg).mul(float(1).sub(grassy.mul(0.8))).mul(float(1).sub(fleck.mul(0.85))).mul(0.62);
    const cast = shadow ? texture(shadow.texture, wp.xz.sub(vec2(shadow.min[0], shadow.min[1])).div(shadow.size)).r : float(0);
    c.assign(c.mul(mix(vec3(1), vec3(0.4, 0.45, 0.55), max(cast, gloom))));
    // under water it settles to the colour of the reef flat's sand
    c.assign(mix(c, color('#d8cfb2'), smoothstep(-0.12, -0.9, wp.y)));
    // out on the reef flat: weed beds and low coral heads as dark mottled patches, rubble between them
    const bed = smoothstep(0.52, 0.66, texture(detail, wp.xz.mul(0.031).add(0.27)).b.add(texture(detail, wp.xz.mul(0.11)).b.mul(0.35)).sub(0.12));
    const heads = smoothstep(0.5, 0.75, texture(detail, wp.xz.mul(0.6)).g);
    const reefy = mix(mix(color('#6f7552'), color('#8a7a52'), heads), color('#5c6d4c'), smoothstep(0.4, 0.7, texture(detail, wp.xz.mul(0.23)).a));
    c.assign(mix(c, reefy.mul(fine.mul(0.5).add(0.7)), bed.mul(smoothstep(-0.9, -1.5, wp.y)).mul(0.85)));
    // foam lace riding the edge of each wave
    const lace = smoothstep(0.38, 0.64, texture(detail, wp.xz.mul(0.85).add(vec2(uniforms.time.mul(0.011), 0))).b);
    const foam = smoothstep(-0.06, -0.01, edge).mul(smoothstep(0.075, 0.012, edge)).mul(lace.mul(0.65).add(0.35));
    c.assign(mix(c, vec3(1.0, 1.0, 0.97), foam.mul(0.9)));
    return c;
  })();
  m.roughnessNode = mix(float(0.4), float(0.96), smoothstep(0.08, 0.32, edge));
  return m;
}

/** Ground shade under the trees, from the casters forest.js lists, rasterised once into a small texture. */
function shadowMap(casters, isle, res = isle.r > 110 ? 1024 : 640) {
  const size = (isle.r * 1.5 + 12) * 2;
  const min = [isle.x - size / 2, isle.z - size / 2];
  const px = size / res;
  const light = new Float32Array(res * res).fill(1);
  const stamp = (x0, z0, x1, z1, reach, cov) => {
    const i0 = Math.max(0, Math.floor((Math.min(x0, x1) - reach - min[0]) / px)), i1 = Math.min(res - 1, Math.ceil((Math.max(x0, x1) + reach - min[0]) / px));
    const j0 = Math.max(0, Math.floor((Math.min(z0, z1) - reach - min[1]) / px)), j1 = Math.min(res - 1, Math.ceil((Math.max(z0, z1) + reach - min[1]) / px));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const v = cov(min[0] + (i + 0.5) * px, min[1] + (j + 0.5) * px);
      if (v > 0) light[j * res + i] *= 1 - v;
    }
  };
  for (const [x, z, R, k] of casters.discs) stamp(x, z, x, z, R, (u, w) => k * smooth(R, R * 0.5, Math.hypot(u - x, w - z)));
  for (const [x0, z0, x1, z1, half, k] of casters.lines) {
    const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
    stamp(x0, z0, x1, z1, half, (u, w) => {
      const t = Math.min(1, Math.max(0, ((u - x0) * dx + (w - z0) * dz) / L2));
      return k * smooth(half, half * 0.35, Math.hypot(u - x0 - dx * t, w - z0 - dz * t));
    });
  }
  const data = new Uint8Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    let sum = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= res || jj >= res) continue;
      sum += light[jj * res + ii]; n++;
    }
    data[j * res + i] = Math.round((1 - sum / n) * 255);
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return { texture: t, min, size };
}

/** Bleached driftwood and fallen coconuts along the top of the beach, as one mesh. */
function beachLitter(isle, toward) {
  const r = rng(808);
  const B = new PlantBuilder();
  const wood = [lin('#b9ae9c'), lin('#a29684'), lin('#8d806c')];
  for (let i = 0; i < 16; i++) {
    let a = r() * Math.PI * 2;
    if (Math.cos(a) * toward.x + Math.sin(a) * toward.y < -0.2 && r() < 0.7) a += Math.PI;
    const w = beachWidth(a, isle);
    const at = placeAt(a, w * r.range(0.42, 0.85), isle);
    const len = r.range(1.2, 3.8), rad = r.range(0.05, 0.13), yaw = r() * Math.PI;
    const dir = V(Math.cos(yaw), 0, Math.sin(yaw));
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4 - 0.5;
      const p = V(at.x, 0, at.z).addScaledVector(dir, t * len).add(V(0, 0, Math.sin(t * 3 + i) * 0.12));
      p.y = groundHeight(Math.atan2(p.z - isle.z, p.x - isle.x), Math.hypot(p.x - isle.x, p.z - isle.z), isle) + rad * 0.55;
      pts.push(p);
    }
    B.tube(pts, (t) => rad * (1.15 - 0.5 * t), 5, r.pick(wood), () => [0, 0.85]);
    if (r() < 0.5) {
      const from = pts[2], branch = from.clone().add(V(Math.cos(yaw + 0.9) * len * 0.3, 0.05, Math.sin(yaw + 0.9) * len * 0.3));
      B.tube([from, from.clone().lerp(branch, 0.5).add(V(0, 0.08, 0)), branch], () => rad * 0.45, 4, r.pick(wood), () => [0, 0.85]);
    }
  }
  const husks = [lin('#6b4a2c'), lin('#8a6a3c'), lin('#5d6a2a')];
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2;
    if (Math.cos(a) * toward.x + Math.sin(a) * toward.y < -0.3) continue;
    const at = placeAt(a, beachWidth(a, isle) * r.range(0.6, 1.05), isle);
    const s = r.range(0.1, 0.15);
    B.lump(V(at.x, at.y + s * 0.6, at.z), V(s, s * 0.9, s * 1.1), r.pick(husks), 0.8, { detail: 0, aoBottom: 0.5 });
  }
  const mesh = new THREE.Mesh(B.build(), plantMaterial());
  mesh.name = 'beach-litter';
  return mesh;
}

/** A hip roof: broad eaves, short ridge, a gentle sag, and a ragged fringe of thatch hanging off the edge. */
function roofGeometry(hx, hz, ridge, rise, seed) {
  const r = rng(seed);
  const position = [], uvs = [], index = [];
  const sides = [
    [[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]],
  ];
  const rows = 6, cols = 12;
  const at = (sx, sz, t) => [sx * (hx + (ridge - hx) * t), rise * Math.pow(t, 1.18), sz * (hz + (0.02 - hz) * t)];
  const push = (p, u, v) => { position.push(...p); uvs.push(u, v); return position.length / 3 - 1; };
  for (const [[ax, az], [bx, bz]] of sides) {
    const base = position.length / 3;
    const width = Math.hypot((bx - ax) * hx, (bz - az) * hz);
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      const p0 = at(ax, az, t), p1 = at(bx, bz, t);
      for (let i = 0; i <= cols; i++) {
        const k = i / cols;
        push([p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k, p0[2] + (p1[2] - p0[2]) * k], k * width, t * 3);
      }
    }
    const w = cols + 1;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const q = base + j * w + i;
      index.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
    }
    // fringe
    const n = Math.round(width * 7);
    const e0 = at(ax, az, 0), e1 = at(bx, bz, 0);
    const lerp = (k, drop) => [e0[0] + (e1[0] - e0[0]) * k, -drop, e0[2] + (e1[2] - e0[2]) * k];
    for (let i = 0; i < n; i++) {
      const k0 = i / n, k1 = (i + 1) / n;
      const q0 = push(lerp(k0, 0), k0 * width, 0.1), q1 = push(lerp(k1, 0), k1 * width, 0.1);
      const q2 = push(lerp((k0 + k1) / 2, 0.14 + r() * 0.24), ((k0 + k1) / 2) * width, -0.2);
      index.push(q0, q2, q1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Join indexed position/normal/uv geometries. (Three's helper imports a second copy of the library.) */
function mergeGeometries(list) {
  const names = ['position', 'normal', 'uv'];
  const parts = { position: [], normal: [], uv: [] };
  const index = [];
  let base = 0;
  for (const g of list) {
    for (const name of names) for (const v of g.attributes[name].array) parts[name].push(v);
    for (const i of g.index.array) index.push(i + base);
    base += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) out.setAttribute(name, new THREE.Float32BufferAttribute(parts[name], name === 'uv' ? 2 : 3));
  out.setIndex(index);
  return out;
}

/** Water villas on a curving jetty, with one larger pavilion at the end. Merged into one mesh per material. */
function villas() {
  const grain = texture(detailTexture(), positionWorld.xz.mul(0.9).add(positionWorld.y.mul(0.6))).a;
  const mat = (hex, rough = 0.85, lift = 0.1) => {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: rough });
    m.colorNode = color(hex).mul(grain.mul(0.4).add(0.8));
    m.emissiveNode = color(hex).mul(lift);
    return m;
  };
  const thatch = new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide });
  const straw = texture(detailTexture(), uv().mul(vec2(2.4, 0.16))).a;
  const courses = fract(uv().y.mul(2.6).add(straw.mul(0.5)));
  const weather = texture(detailTexture(), uv().mul(vec2(0.09, 0.13))).b;
  thatch.colorNode = mix(color('#4c3222'), color('#a8805a'), smoothstep(0.25, 0.8, straw))
    .mul(courses.mul(0.34).add(0.78)).mul(weather.mul(0.5).add(0.74));
  thatch.emissiveNode = color('#3a2415').mul(0.12);
  const timber = mat('#b8916a', 0.8, 0.16);
  const deck = mat('#9c7a58');
  const post = mat('#5f4a38');
  const white = mat('#efe7d6', 0.7, 0.14);
  const glass = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0.35 });
  glass.colorNode = color('#2b4c5c');
  glass.emissiveNode = color('#6fa8c8').mul(0.22);

  const bins = new Map();
  const frame = new THREE.Matrix4();
  const local = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const put = (material, geometry, x, y, z, { sx = 1, sy = 1, sz = 1, ry = 0, rx = 0 } = {}) => {
    local.compose(V(x, y, z), q.setFromEuler(e.set(rx, ry, 0)), V(sx, sy, sz));
    const g = geometry.clone().applyMatrix4(local).applyMatrix4(frame);
    if (!bins.has(material)) bins.set(material, []);
    bins.get(material).push(g);
  };
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const box = (material, x, y, z, sx, sy, sz, ry = 0, rx = 0) => put(material, cube, x, y, z, { sx, sy, sz, ry, rx });

  // the jetty leaves from the top of the beach, wherever this island's coast has put it
  const a0 = Math.atan2(0.78, 0.4);
  const foot = placeAt(a0, beachWidth(a0, ISLAND) * 0.82, ISLAND);
  const start = V(foot.x, 0, foot.z);
  const out = V(Math.cos(a0), 0, Math.sin(a0));
  const along = V(-out.z, 0, out.x);
  const reach = foot.edge - foot.d + 24;
  const curve = new THREE.QuadraticBezierCurve3(start, start.clone().addScaledVector(out, reach), start.clone().addScaledVector(out, reach + 22).addScaledVector(along, -30));
  // what of this can be walked on, and what is in the way: the walkway, each villa's deck, each hut
  const decks = { path: [], half: 0.9, y: 1.23, pads: [], walls: [] };
  const steps = 34;
  for (let i = 0; i <= steps; i++) { const p = curve.getPoint(i / steps); decks.path.push(p.x, p.z); }
  for (let i = 0; i < steps; i++) {
    const a = curve.getPoint(i / steps), b = curve.getPoint((i + 1) / steps);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const ry = Math.atan2(b.x - a.x, b.z - a.z);
    box(deck, mid.x, 1.15, mid.z, 1.8, 0.16, a.distanceTo(b) * 1.08, ry);
    if (i % 2 === 0) for (const s of [-0.75, 0.75]) box(post, mid.x + Math.cos(ry) * s, -0.2, mid.z - Math.sin(ry) * s, 0.17, 2.7, 0.17, ry);
  }

  const roof = roofGeometry(3.5, 3.4, 1.05, 2.5, 5);
  const villa = (at, ry, size = 1) => {
    frame.compose(at, new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry), V(size, size, size));
    for (const x of [-2.5, 0, 2.5]) for (const z of [-2.2, 0.4, 3.1]) box(post, x, -0.3, z, 0.2, 3.2, 0.2);
    box(deck, 0, 1.34, 0.45, 5.8, 0.18, 6.3);
    box(white, 0, 1.2, 0.45, 5.86, 0.12, 6.36);
    box(timber, 0, 2.52, -0.75, 4.5, 2.2, 3.4);
    // sliding glass doors looking out to sea, with pale frames
    box(glass, 0, 2.4, 0.97, 3.5, 1.85, 0.05);
    for (const x of [-1.75, -0.875, 0, 0.875, 1.75]) box(white, x, 2.4, 1.0, 0.07, 1.95, 0.05);
    box(white, 0, 3.36, 1.0, 3.6, 0.1, 0.06);
    for (const side of [-1, 1]) {
      for (const z of [-1.6, -0.2]) {
        box(glass, side * 2.265, 2.55, z, 0.04, 1.0, 0.75);
        box(white, side * 2.28, 3.09, z, 0.04, 0.09, 0.9);
        box(white, side * 2.28, 2.01, z, 0.04, 0.09, 0.9);
      }
    }
    // veranda posts carry the deep eaves
    for (const x of [-2.7, -0.95, 0.95, 2.7]) box(post, x, 2.55, 2.95, 0.12, 2.3, 0.12);
    for (const x of [-2.7, 2.7]) for (const z of [0.6, -2.3]) box(post, x, 2.55, z, 0.12, 2.3, 0.12);
    box(post, 0, 3.66, 2.95, 5.6, 0.12, 0.14);
    put(thatch, roof, 0, 3.62, 0.05);
    box(post, 0, 6.12, 0.05, 2.3, 0.14, 0.16);
    // rail and a ladder down into the lagoon
    for (let x = -2.7; x <= 2.71; x += 0.45) if (Math.abs(x) > 0.5) box(post, x, 1.8, 3.5, 0.05, 0.75, 0.05);
    for (const x of [-1.65, 1.65]) box(deck, x, 2.18, 3.5, 2.2, 0.08, 0.1);
    for (const x of [-0.32, 0.32]) box(post, x, 0.55, 3.75, 0.06, 2.0, 0.06, 0, -0.18);
    for (let y = 0.2; y < 1.3; y += 0.27) box(deck, 0, y, 3.75 - (y - 0.55) * 0.18, 0.62, 0.05, 0.12);
  };

  const up = V(0, 1, 0);
  for (let i = 0; i < 8; i++) {
    const t = 0.1 + i * 0.1;
    const p = curve.getPoint(t), tan = curve.getTangent(t);
    const s = i % 2 ? 1 : -1;
    const side = V().crossVectors(up, tan).multiplyScalar(s * 5.6);
    const ry = Math.atan2(side.x, side.z);
    frame.identity();
    box(deck, p.x + side.x * 0.42, 1.15, p.z + side.z * 0.42, 1.1, 0.14, 3.6, ry);
    villa(p.clone().add(side), ry);
    const dir = side.clone().normalize(), across = V(dir.z, 0, -dir.x);
    decks.pads.push({ x: p.x + side.x * 0.42, z: p.z + side.z * 0.42, ux: dir.x, uz: dir.z, hu: 1.8, hv: 0.55, y: 1.22 });
    decks.pads.push({ x: p.x + side.x + dir.x * 0.45, z: p.z + side.z + dir.z * 0.45, ux: dir.x, uz: dir.z, hu: 3.15, hv: 2.9, y: 1.43 });
    for (const u of [-1.45, -0.05]) for (const v of [-1.25, 1.25]) {
      decks.walls.push({ x: p.x + side.x + dir.x * u + across.x * v, z: p.z + side.z + dir.z * u + across.z * v, r: 1.0 });
    }
  }
  const end = curve.getPoint(1), tan = curve.getTangent(1);
  villa(end.clone().addScaledVector(tan, 5), Math.atan2(tan.x, tan.z), 1.65);

  const group = new THREE.Group();
  group.name = 'villas';
  for (const [material, list] of bins) {
    const mesh = new THREE.Mesh(mergeGeometries(list), material);
    group.add(mesh);
    list.forEach((g) => g.dispose());
  }
  group.userData.decks = decks;
  return group;
}

/** Height of the jetty or a villa deck under a point, or -Infinity where there is none. */
function deckAt(decks, x, z) {
  let y = -Infinity;
  for (const p of decks.pads) {
    const dx = x - p.x, dz = z - p.z;
    if (Math.abs(dx * p.ux + dz * p.uz) < p.hu && Math.abs(dx * p.uz - dz * p.ux) < p.hv) y = Math.max(y, p.y);
  }
  if (y > -Infinity) return y;
  const q = decks.path;
  for (let i = 0; i < q.length - 2; i += 2) {
    const ax = q[i], az = q[i + 1], bx = q[i + 2] - ax, bz = q[i + 3] - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz)));
    const dx = x - ax - bx * t, dz = z - az - bz * t;
    if (dx * dx + dz * dz < decks.half * decks.half) return decks.y;
  }
  return y;
}

/** A small Maldivian dhoni: curved stem, white hull, blue stripe, a thatched shade. */
function dhoni() {
  const group = new THREE.Group();
  const hullGeo = (() => {
    const m = new THREE.BufferGeometry();
    const rows = 20, cols = 10;
    const position = [], index = [], band = [];
    for (let i = 0; i <= rows; i++) {
      const t = i / rows, x = -3 + t * 6;
      const beam = 0.95 * Math.pow(Math.sin(Math.min(0.97, t * 0.9 + 0.07) * Math.PI), 0.55);
      const sheer = 0.55 + 0.35 * Math.pow(Math.abs(t - 0.45) * 2, 3);
      for (let j = 0; j <= cols; j++) {
        const a = (j / cols) * Math.PI - Math.PI / 2;
        const z = Math.sin(a) * beam;
        const y = sheer - Math.cos(a) * (sheer + 0.32) * (1 - 0.25 * Math.pow(t - 0.5, 2) * 4);
        position.push(x, y, z);
        band.push((y + 0.32) / (sheer + 0.32));
      }
    }
    const w = cols + 1;
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = i * w + j, b = a + 1, c = a + w, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
    m.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    m.setAttribute('aBand', new THREE.Float32BufferAttribute(band, 1));
    m.setIndex(index);
    m.computeVertexNormals();
    return m;
  })();
  const hull = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, side: THREE.DoubleSide });
  const band = attribute('aBand', 'float');
  hull.colorNode = mix(mix(color('#7a3b28'), color('#f2efe4'), smoothstep(0.32, 0.36, band)), color('#1c6fb8'), smoothstep(0.78, 0.8, band).mul(smoothstep(0.93, 0.91, band)));
  group.add(new THREE.Mesh(hullGeo, hull));
  const wood = new THREE.MeshStandardNodeMaterial({ color: '#a97c4e', roughness: 0.8 });
  const canvas = new THREE.MeshStandardNodeMaterial({ color: '#d8c294', roughness: 0.95, side: THREE.DoubleSide });
  // the planks, posts and stem in one mesh, the shade in another: three draws for the whole boat
  const box = new THREE.BoxGeometry(1, 1, 1);
  const m = new THREE.Matrix4();
  const placed = (x, y, z, sx, sy, sz) => box.clone().applyMatrix4(m.makeScale(sx, sy, sz).setPosition(x, y, z));
  const woodParts = [placed(-0.2, 0.46, 0, 4.6, 0.07, 1.4)];
  for (const x of [-1.7, 0.7]) for (const z of [-0.7, 0.7]) woodParts.push(placed(x, 1.05, z, 0.07, 1.25, 0.07));
  // the high curved stem
  woodParts.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(V(2.75, 0.4, 0), V(3.55, 0.9, 0), V(3.15, 2.0, 0)), 14, 0.08, 7));
  group.add(new THREE.Mesh(mergeGeometries(woodParts), wood), new THREE.Mesh(placed(-0.5, 1.72, 0, 2.8, 0.08, 1.75), canvas));
  return group;
}

/**
 * White terns wheeling over the lagoon and the island. One mesh for the whole flock: each vertex knows its
 * bird, and the vertex shader flaps the wings and puts the bird where update() says it is.
 */
function terns(count = 7) {
  const r = rng(77);
  const position = [], normal = [], bird = [], wing = [], index = [];
  const body = new THREE.SphereGeometry(1, 10, 8);
  body.scale(0.2, 0.05, 0.055);
  const wingPts = [0.12, 0, 0, -0.1, 0, 0, 0.04, 0, 0.3, -0.07, 0, 0.3, -0.12, 0, 0.62];
  for (let b = 0; b < count; b++) {
    let base = position.length / 3;
    const bp = body.attributes.position, bn = body.attributes.normal;
    for (let i = 0; i < bp.count; i++) {
      position.push(bp.getX(i), bp.getY(i), bp.getZ(i));
      normal.push(bn.getX(i), bn.getY(i), bn.getZ(i));
      bird.push(b); wing.push(0);
    }
    for (const i of body.index.array) index.push(base + i);
    for (const side of [1, -1]) {
      base = position.length / 3;
      for (let i = 0; i < 5; i++) {
        position.push(wingPts[i * 3], 0, wingPts[i * 3 + 2] * side);
        normal.push(0, 1, 0);
        bird.push(b); wing.push(1);
      }
      const tris = [0, 2, 1, 1, 2, 3, 2, 4, 3];
      for (let k = 0; k < tris.length; k += 3) {
        if (side > 0) index.push(base + tris[k], base + tris[k + 1], base + tris[k + 2]);
        else index.push(base + tris[k], base + tris[k + 2], base + tris[k + 1]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aBird', new THREE.Float32BufferAttribute(bird, 1));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.setIndex(index);

  const poses = Array.from({ length: count }, () => new THREE.Vector4()); // x, y, z, heading
  const moves = Array.from({ length: count }, () => new THREE.Vector4()); // bank, wing lift
  const poseNode = uniformArray(poses, 'vec4'), moveNode = uniformArray(moves, 'vec4');
  const white = new THREE.MeshStandardNodeMaterial({ color: '#f4f6f8', roughness: 0.7, side: THREE.DoubleSide });
  white.emissiveNode = color('#8fa4bc').mul(0.35);
  white.positionNode = Fn(() => {
    const id = attribute('aBird', 'float').toInt();
    const pose = poseNode.element(id), move = moveNode.element(id);
    const p = positionLocal;
    // a wing turns about the body's long axis
    const lift = move.y;
    const flapped = select(attribute('aWing', 'float').greaterThan(0.5), vec3(p.x, p.z.abs().mul(sin(lift)), p.z.mul(cos(lift))), p);
    // bank about the long axis, then turn to the heading (Euler order YXZ, as Object3D would)
    const cb = cos(move.x), sb = sin(move.x);
    const q = vec3(flapped.x, flapped.y.mul(cb).sub(flapped.z.mul(sb)), flapped.y.mul(sb).add(flapped.z.mul(cb)));
    const ch = cos(pose.w), sh = sin(pose.w);
    return vec3(q.x.mul(ch).add(q.z.mul(sh)), q.y, q.z.mul(ch).sub(q.x.mul(sh))).add(pose.xyz);
  })();
  const flock = new THREE.Mesh(g, white);
  flock.name = 'terns';
  flock.frustumCulled = false; // the birds are placed in the shader
  const birds = Array.from({ length: count }, (_, i) => ({
    centre: i < 3 ? V(r.range(-14, 10), 0, r.range(-26, 4)) : V(ISLAND.x + r.range(-40, 10), 0, ISLAND.z + r.range(10, 55)),
    radius: r.range(7, 20), height: r.range(7, 17), speed: r.range(3.5, 6) * r.sign(), phase: r() * 6,
  }));
  return {
    group: flock,
    update(time) {
      birds.forEach((b, i) => {
        const a = b.phase + (time * b.speed) / b.radius;
        poses[i].set(b.centre.x + Math.cos(a) * b.radius, b.height + Math.sin(a * 2.3) * 1.2, b.centre.z + Math.sin(a) * b.radius, -a - (b.speed > 0 ? Math.PI / 2 : -Math.PI / 2));
        const beat = Math.sin(time * 7 + b.phase * 3);
        const gliding = Math.sin(time * 0.6 + b.phase) > 0.2;
        moves[i].set(-0.25 * Math.sign(b.speed), gliding ? 0.14 : beat * 0.65, 0, 0);
      });
    },
  };
}

export function createIsland() {
  const group = new THREE.Group();
  group.name = 'island';
  // the ground is also the sea floor round each island, so it stays when you go under; the rest does not
  const ground = new THREE.Group();
  ground.name = 'island-grounds';
  const above = new THREE.Group();
  above.name = 'island-above';
  group.add(ground, above);

  let decks = null;
  const forest = createForest(ISLANDS, { home: HOME });
  const undergrowth = createUndergrowth(ISLANDS);
  above.add(forest.group, undergrowth.group);
  for (const isle of ISLANDS) {
    const home = isle.kind === 'home';
    const toward = new THREE.Vector2(HOME.x - isle.x, HOME.z - isle.z).normalize();
    const casters = forest.casters(isle);
    const shadow = casters ? shadowMap(casters, isle) : null;
    ground.add(islandGround(isle, { shadow }));
    if (home) {
      const resort = villas();
      decks = resort.userData.decks;
      above.add(beachLitter(isle, toward), resort);
    }
  }

  const boat = dhoni();
  const birds = terns();
  // the ground, the litter and the villas stand still (the forest and the undergrowth look after their own)
  for (const o of [ground, ...above.children.filter((c) => c !== forest.group && c !== undergrowth.group)]) {
    o.traverse((c) => { c.castShadow = false; c.receiveShadow = false; c.updateMatrix(); c.matrixAutoUpdate = false; });
  }
  above.add(boat, birds.group);

  return {
    group,
    boat,
    forest,
    undergrowth,
    /** The jetty's centre line: x, z, x, z ... from the beach outward. */
    get jetty() { return decks.path; },
    /** Height of a deck you could be standing on here (the jetty, a villa's veranda), or -Infinity. */
    deckAt: (x, z) => (Math.hypot(x - ISLAND.x, z - ISLAND.z) < ISLAND.r * 1.5 + 90 ? deckAt(decks, x, z) : -Infinity),
    /** Adds the huts on the jetty near a point to a list of things in your way. */
    wallsNear(x, z, radius, out) {
      for (const w of decks.walls) if (Math.hypot(w.x - x, w.z - z) < radius + w.r) out.push(w);
      return out;
    },
    update(dt, time, camera) {
      const t = time;
      // from under the surface nothing above it can be seen (the surface is opaque from below)
      above.visible = camera.position.y > -1.6;
      if (!above.visible) return;
      forest.update(dt, time, camera);
      undergrowth.update(dt, time, camera);
      birds.update(t);
    },
  };
}
