// What you see when you surface: a low island with a white beach and a dark band of palms, water villas
// on stilts along a jetty, a dhoni riding at anchor and terns overhead.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, color, attribute, uv, fract, positionWorld, positionLocal, mix, smoothstep, sin, texture,
} from 'three/tsl';
import { Mesher } from './mesher.js';
import { rng, fbm2, fbm3, smooth } from '../core/noise.js';
import { uniforms } from '../render/optics.js';
import { detailTexture } from '../render/surface-detail.js';
import { ISLAND } from './layout.js';
import { waveHeight } from './waves.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Far islets that give the horizon something in every direction. */
const ISLETS = [
  { x: -270, z: -190, r: 34, seed: 9 },
  { x: -150, z: 260, r: 46, seed: 23 },
  { x: 285, z: 120, r: 30, seed: 41 },
];

function coastline(a, isle = ISLAND) {
  return isle.r * (1 + fbm2(Math.cos(a) * 1.7 + 5 + (isle.seed ?? 0), Math.sin(a) * 1.7, 3) * 0.42);
}

/** Ground height of the island at distance d from its centre, along angle a. */
function ground(d, a, isle = ISLAND) {
  const edge = coastline(a, isle);
  const t = (edge - d) / edge; // 0 at the waterline, 1 in the middle
  if (t < 0) return t * 14;
  return Math.min(1.9, t * 14) + smooth(0.15, 0.6, t) * fbm2(d * 0.07, a * 6, 3) * 1.2;
}

function islandGround(isle = ISLAND) {
  const rings = 40, segments = 128;
  const position = [], index = [], inland = [];
  for (let j = 0; j <= rings; j++) {
    const k = j / rings;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const d = coastline(a, isle) * 1.12 * k;
      position.push(isle.x + Math.cos(a) * d, ground(d, a, isle), isle.z + Math.sin(a) * d);
      inland.push(1 - d / coastline(a, isle));
    }
  }
  const w = segments + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * w + i, b = a + 1, c = a + w, e = c + 1;
      index.push(a, b, c, b, e, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aInland', new THREE.Float32BufferAttribute(inland, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, side: THREE.DoubleSide });
  m.colorNode = Fn(() => {
    const wp = positionWorld;
    const grain = texture(detailTexture(), wp.xz.mul(0.35)).a;
    const patch = texture(detailTexture(), wp.xz.mul(0.06)).b;
    const sand = mix(color('#e9ddbd'), color('#fbf3dc'), patch).mul(grain.mul(0.14).add(0.93));
    const wet = mix(color('#c8b48c'), sand, smoothstep(0.05, 0.55, wp.y));
    const soil = mix(color('#3e5a26'), color('#6d7a35'), patch);
    return mix(wet, soil, smoothstep(0.13, 0.2, attribute('aInland', 'float').add(patch.sub(0.5).mul(0.1))));
  })();
  return new THREE.Mesh(g, m);
}

/** A coconut palm: leaning ringed trunk and a crown of arching, slit fronds. */
function palmGeometry(seed) {
  const r = rng(seed);
  const trunk = new Mesher();
  const H = r.range(6.5, 9.5);
  const lean = r.range(0.5, 2.2), la = r() * Math.PI * 2;
  const pts = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    pts.push(V(Math.cos(la) * lean * t * t, H * t, Math.sin(la) * lean * t * t));
  }
  trunk.tube(pts, (i, t) => (0.2 - t * 0.09) * (1 + (i % 2) * 0.08), 6, (t) => [0, 0.6 + t * 0.4], { cap: false });
  const crown = pts[pts.length - 1];
  const leaves = new Mesher();
  const fronds = 13;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + r.range(-0.25, 0.25);
    const rise = r.range(-0.15, 1.0);
    const len = r.range(2.8, 3.9);
    const out = V(Math.cos(a), 0, Math.sin(a));
    const side = V(-out.z, 0, out.x);
    const at = (t) => crown.clone().addScaledVector(out, len * t * (1 - t * 0.12)).add(V(0, len * (rise * t * 0.75 - t * t * 0.78), 0));
    const n = 16;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 0.8) / n;
      const p0 = at(t0), p1 = at(t1);
      const w = len * 0.22 * Math.sin(Math.min(1, t0 * 1.1 + 0.08) * Math.PI) + 0.1;
      for (const s of [-1, 1]) {
        const tipPoint = at(Math.min(1.08, t0 + 0.16)).addScaledVector(side, s * w).add(V(0, -w * 0.38, 0));
        const shade = [t0, 0.65 + r() * 0.35];
        if (s > 0) leaves.triangle(p0, tipPoint, p1, shade, [1, shade[1]], shade);
        else leaves.triangle(p0, p1, tipPoint, shade, shade, [1, shade[1]]);
      }
    }
  }
  return { trunk: trunk.build(), leaves: leaves.build() };
}

function shrubGeometry(seed) {
  const m = new Mesher();
  m.blob(V(0, 0, 0), (d) => 1 + fbm3(d.x * 2.6 + seed, d.y * 2.6, d.z * 2.6, 4) * 1.1, 28, 14, (d) => [0, 0.45 + 0.55 * Math.max(0, d.y)], -0.25);
  return m.build();
}

let plantKit = null;
function plants() {
  if (plantKit) return plantKit;
  const wp = positionWorld;
  const leafMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
  const shade = attribute('aShade', 'vec2');
  leafMat.colorNode = mix(color('#24501c'), color('#7fa238'), shade.x.mul(0.5).add(texture(detailTexture(), wp.xz.mul(0.11)).b.mul(0.5))).mul(shade.y);
  leafMat.emissiveNode = color('#2c4a12').mul(0.12);
  leafMat.positionNode = Fn(() => {
    const t = uniforms.time;
    const sway = sin(t.mul(1.3).add(positionLocal.x.mul(0.31)).add(positionLocal.z.mul(0.23)));
    const flutter = sin(t.mul(3.7).add(positionLocal.x.mul(2.1)));
    return positionLocal.add(vec3(sway.mul(0.14), flutter.mul(0.05), sway.mul(0.09)).mul(shade.x));
  })();
  const trunkMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  trunkMat.colorNode = mix(color('#6d5a44'), color('#a08c6c'), shade.y);
  const bushMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  bushMat.colorNode = Fn(() => {
    const a = texture(detailTexture(), wp.xz.mul(0.4).add(wp.y.mul(0.3)));
    const b = texture(detailTexture(), wp.zx.mul(0.13).add(wp.y.mul(0.21)));
    const c = mix(color('#1f4419'), color('#628a30'), smoothstep(0.35, 0.75, a.g));
    return mix(c, color('#8aa545'), smoothstep(0.6, 0.8, b.b).mul(0.6)).mul(shade.y).mul(a.a.mul(0.5).add(0.72));
  })();

  plantKit = {
    leafMat, trunkMat, bushMat,
    palms: [palmGeometry(1), palmGeometry(2), palmGeometry(3)],
    shrubs: [shrubGeometry(0), shrubGeometry(11), shrubGeometry(22)],
  };
  return plantKit;
}

function vegetation(isle = ISLAND, { palmCount = 120, shrubCount = 340 } = {}) {
  const group = new THREE.Group();
  const r = rng(2024 + (isle.seed ?? 0));
  const { leafMat, trunkMat, bushMat, palms, shrubs } = plants();
  const spot = (minIn, maxIn) => {
    const a = r() * Math.PI * 2;
    const edge = coastline(a, isle);
    const d = edge * (1 - (minIn + (maxIn - minIn) * Math.sqrt(r())));
    return [isle.x + Math.cos(a) * d, ground(d, a, isle), isle.z + Math.sin(a) * d, a];
  };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();

  for (const [v, p] of palms.entries()) {
    const n = palmCount;
    const trunk = new THREE.InstancedMesh(p.trunk, trunkMat, n);
    const leaves = new THREE.InstancedMesh(p.leaves, leafMat, n);
    for (let i = 0; i < n; i++) {
      const edge = i < n * 0.28;
      const [x, y, z] = spot(edge ? 0.12 : 0.18, edge ? 0.2 : 0.95);
      q.setFromEuler(e.set(0, r() * 7, 0));
      const s = r.range(0.65, 1.25);
      m.compose(V(x, y - 0.2, z), q, V(s, s * r.range(0.9, 1.2), s));
      trunk.setMatrixAt(i, m);
      leaves.setMatrixAt(i, m);
    }
    trunk.name = `palm-trunks-${v}`;
    group.add(trunk, leaves);
  }
  for (let v = 0; v < 3; v++) {
    const n = shrubCount;
    const mesh = new THREE.InstancedMesh(shrubs[v], bushMat, n);
    for (let i = 0; i < n; i++) {
      // a taller, thicker band toward the beach hides the bare trunks, as broadleaf scrub does
      const rim = i < n * 0.45;
      const [x, y, z] = spot(rim ? 0.15 : 0.2, rim ? 0.27 : 0.98);
      q.setFromEuler(e.set(r.range(-0.2, 0.2), r() * 7, r.range(-0.2, 0.2)));
      const s = rim ? r.range(1.3, 3.2) : r.range(0.9, 2.8);
      m.compose(V(x, y + s * 0.25, z), q, V(s, s * r.range(0.75, 1.35), s));
      mesh.setMatrixAt(i, m);
    }
    group.add(mesh);
  }
  return group;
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

  const start = V(ISLAND.x + ISLAND.r * 0.4, 0, ISLAND.z + ISLAND.r * 0.78);
  const curve = new THREE.QuadraticBezierCurve3(start, start.clone().add(V(4, 0, 30)), start.clone().add(V(34, 0, 44)));
  const steps = 34;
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
  return group;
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
  const box = new THREE.BoxGeometry(1, 1, 1);
  const add = (material, x, y, z, sx, sy, sz, rz = 0) => {
    const mesh = new THREE.Mesh(box, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.rotation.z = rz;
    group.add(mesh);
  };
  add(wood, -0.2, 0.46, 0, 4.6, 0.07, 1.4);
  for (const x of [-1.7, 0.7]) for (const z of [-0.7, 0.7]) add(wood, x, 1.05, z, 0.07, 1.25, 0.07);
  add(canvas, -0.5, 1.72, 0, 2.8, 0.08, 1.75);
  // the high curved stem
  const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(V(2.75, 0.4, 0), V(3.55, 0.9, 0), V(3.15, 2.0, 0)), 14, 0.08, 7), wood);
  group.add(stem);
  return group;
}

function terns(count = 7) {
  const r = rng(77);
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([
    0.12, 0, 0, -0.1, 0, 0, 0.04, 0, 0.3, -0.07, 0, 0.3, -0.12, 0, 0.62,
  ], 3));
  wing.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3]);
  wing.computeVertexNormals();
  const white = new THREE.MeshStandardNodeMaterial({ color: '#f4f6f8', roughness: 0.7, side: THREE.DoubleSide });
  white.emissiveNode = color('#8fa4bc').mul(0.35);
  const body = new THREE.SphereGeometry(1, 10, 8);
  body.scale(0.2, 0.05, 0.055);
  const flock = new THREE.Group();
  const birds = Array.from({ length: count }, (_, i) => {
    const bird = new THREE.Group();
    bird.add(new THREE.Mesh(body, white));
    const left = new THREE.Mesh(wing, white), right = new THREE.Mesh(wing, white);
    right.scale.z = -1;
    bird.add(left, right);
    flock.add(bird);
    return {
      bird, left, right,
      centre: i < 3 ? V(r.range(-14, 10), 0, r.range(-26, 4)) : V(ISLAND.x + r.range(-40, 10), 0, ISLAND.z + r.range(10, 55)),
      radius: r.range(7, 20), height: r.range(7, 17), speed: r.range(3.5, 6) * r.sign(), phase: r() * 6,
    };
  });
  return {
    group: flock,
    update(time) {
      for (const b of birds) {
        const a = b.phase + (time * b.speed) / b.radius;
        b.bird.position.set(b.centre.x + Math.cos(a) * b.radius, b.height + Math.sin(a * 2.3) * 1.2, b.centre.z + Math.sin(a) * b.radius);
        b.bird.rotation.set(-0.25 * Math.sign(b.speed), -a - (b.speed > 0 ? Math.PI / 2 : -Math.PI / 2), 0, 'YXZ');
        const beat = Math.sin(time * 7 + b.phase * 3);
        const gliding = Math.sin(time * 0.6 + b.phase) > 0.2;
        const lift = gliding ? 0.14 : beat * 0.65;
        b.left.rotation.x = -lift;
        b.right.rotation.x = lift;
      }
    },
  };
}

export function createIsland() {
  const group = new THREE.Group();
  group.name = 'island';
  group.add(islandGround(), vegetation(), villas());
  for (const isle of ISLETS) group.add(islandGround(isle), vegetation(isle, { palmCount: Math.round(isle.r * 1.1), shrubCount: Math.round(isle.r * 3.4) }));

  const boat = dhoni();
  const mooring = V(19, 0, -25);
  group.add(boat);
  const birds = terns();
  group.add(birds.group);
  group.traverse((o) => { o.matrixAutoUpdate = true; });

  return {
    group,
    boat,
    update(dt, time, camera) {
      const t = time;
      group.visible = camera.position.y > -1.6;
      if (!group.visible) return;
      const x = mooring.x + Math.sin(t * 0.05) * 0.8, z = mooring.z + Math.cos(t * 0.043) * 0.8;
      const h = waveHeight(x, z, t);
      boat.position.set(x, h + 0.02, z);
      boat.rotation.set(
        (waveHeight(x, z + 0.8, t) - waveHeight(x, z - 0.8, t)) * 0.45,
        2.4 + Math.sin(t * 0.07) * 0.2,
        (waveHeight(x + 2, z, t) - waveHeight(x - 2, z, t)) * 0.22,
      );
      birds.update(t);
    },
  };
}
