// Leaves for the island, made in code: one texture atlas of leaf clumps and palm leaflets (drawn leaf by leaf
// into a buffer, with mip levels that keep their coverage so distant crowns stay solid), one material that
// every plant shares, and a small builder for plant geometry.
//
// Leaf clumps are cards that turn to face the eye, set on the surface of a crown's lobes. Their normals point
// out of the lobe, bent a little across each card, so a crown shades as one rounded mass: sunlit on top and
// toward the sun, dark inside and underneath. Nothing on the island casts into the sun's shadow map (it only
// covers the reef around the swimmer), so self-shadowing is baked into an occlusion value per vertex.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, texture, uv, vec3, vec4, float, mix, smoothstep, sin, fract, normalize, select, varying, fwidth,
  positionLocal, normalLocal, positionWorld, cameraPosition, cameraWorldMatrix, cameraViewMatrix, output,
} from 'three/tsl';
import { rng } from '../core/noise.js';
import { uniforms } from '../render/optics.js';

const SIZE = 1024;

/** Atlas regions in pixels [x, y, w, h]. uv = (x + u * w) / SIZE. */
const PX = {
  frond: [0, 0, 1024, 256],
  broad: [0, 256, 512, 512],
  small: [512, 256, 512, 512],
  rosette: [0, 768, 256, 256],
  strap: [256, 768, 768, 64],
  dead: [256, 832, 768, 128],
};

/** The same regions in uv units: [u0, v0, du, dv]. */
export const REGION = Object.fromEntries(Object.entries(PX).map(([k, [x, y, w, h]]) => [k, [x / SIZE, y / SIZE, w / SIZE, h / SIZE]]));

/** Paints leaves into value / hue / alpha buffers. */
class Painter {
  constructor(size) {
    this.size = size;
    this.val = new Float32Array(size * size);
    this.hue = new Float32Array(size * size);
    this.alpha = new Float32Array(size * size);
  }

  /**
   * One leaf from (x, y) along angle `ang`: `len` long, `wid` half-width at its widest.
   * `shape` = 0 lance (widest mid-way), 1 spoon (widest near the tip), 2 strap (even, pointed), 3 leaflet.
   */
  leaf(x, y, ang, len, wid, val, hue, shape = 0, clip = null) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const reach = len + wid + 2;
    const x0 = Math.max(clip?.[0] ?? 0, Math.floor(x - reach)), x1 = Math.min((clip ? clip[0] + clip[2] : this.size) - 1, Math.ceil(x + reach));
    const y0 = Math.max(clip?.[1] ?? 0, Math.floor(y - reach)), y1 = Math.min((clip ? clip[1] + clip[3] : this.size) - 1, Math.ceil(y + reach));
    const bend = (shape === 3 ? 0.08 : 0.12) * len;
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - x, dy = py + 0.5 - y;
        const u = dx * c + dy * s;
        const t = u / len;
        if (t < -0.02 || t > 1.02) continue;
        const tc = Math.min(1, Math.max(0, t));
        // leaves curve a little to one side
        const v = -dx * s + dy * c - bend * Math.sin(tc * Math.PI) * (shape === 3 ? 1 : 0.6);
        let w;
        if (shape === 1) w = wid * Math.pow(Math.sin(Math.PI * Math.pow(tc, 0.62)), 0.7);
        else if (shape === 2) w = wid * Math.min(1, tc * 8) * Math.pow(1 - tc, 0.55);
        else if (shape === 3) w = wid * Math.min(1, tc * 14 + 0.25) * Math.pow(1 - tc, 0.8);
        else w = wid * Math.pow(Math.sin(Math.PI * tc), 0.8);
        const d = Math.abs(v) - w;
        const cov = Math.min(1, Math.max(0, 0.5 - d));
        if (cov <= 0) continue;
        // lighter toward the tip, one half folded away from the light, a pale midrib
        let lv = val * (0.84 + 0.2 * tc) * (v > 0 ? 1 : 0.86);
        if (Math.abs(v) < 0.7 + wid * 0.06 && shape !== 3) lv *= 1.1;
        const k = py * this.size + px;
        const a = this.alpha[k];
        const out = cov + a * (1 - cov);
        this.val[k] = (lv * cov + this.val[k] * a * (1 - cov)) / out;
        this.hue[k] = (hue * cov + this.hue[k] * a * (1 - cov)) / out;
        this.alpha[k] = out;
      }
    }
  }

  /** A clump of leaves on twigs radiating from the middle of a square region. */
  clump(region, r, { twigs, perTwig, len, wid, shape, spread = 0.86, scatter = 0 }) {
    const [rx, ry, rw] = region;
    const cx = rx + rw / 2, cy = ry + rw / 2, R = rw / 2;
    const leaves = [];
    for (let i = 0; i < twigs; i++) {
      const a = (i / twigs) * Math.PI * 2 + r.range(-0.3, 0.3);
      const reach = R * spread * r.range(0.55, 1);
      for (let j = 0; j < perTwig; j++) {
        const f = (j + 0.6) / perTwig;
        const tx = cx + Math.cos(a) * reach * f * 0.62, ty = cy + Math.sin(a) * reach * f * 0.62;
        const side = j % 2 ? 1 : -1;
        const la = a + side * r.range(0.35, 0.95);
        const l = len * r.range(0.75, 1.1) * (0.75 + 0.35 * f);
        leaves.push({ x: tx, y: ty, a: la, l, depth: r() });
      }
    }
    for (let i = 0; i < scatter; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.62;
      leaves.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, a: a + r.range(-0.8, 0.8), l: len * r.range(0.7, 1.05), depth: r() });
    }
    // back leaves first and darker, so the clump has depth
    leaves.sort((p, q) => p.depth - q.depth);
    for (const p of leaves) {
      const l = Math.min(p.l, R * 0.97 - Math.hypot(p.x - cx, p.y - cy));
      if (l < len * 0.3) continue;
      this.leaf(p.x, p.y, p.a, l, wid * r.range(0.8, 1.15) * (l / len), 0.5 + 0.5 * p.depth + r.range(-0.06, 0.06), r() < 0.1 ? r.range(0.4, 0.9) : r() * 0.25, shape, region);
    }
  }
}

function paintAtlas() {
  const r = rng(4242);
  const P = new Painter(SIZE);

  // Palm leaflets: a comb of long narrow leaflets off the midrib (v = 0), slanting toward the frond's tip.
  for (const [name, dead] of [['frond', false], ['dead', true]]) {
    const [fx, fy, fw, fh] = PX[name];
    const n = dead ? 70 : 112;
    for (let i = 0; i < n; i++) {
      const x = fx + ((i + r.range(-0.3, 0.3)) / n) * fw * 0.97 + 6;
      const torn = r() < (dead ? 0.35 : 0.08);
      const reach = (fh - 8) * (torn ? r.range(0.35, 0.7) : r.range(0.84, 1.0));
      const ang = Math.PI / 2 - r.range(0.32, 0.5) * (dead ? 0.6 : 1);
      const len = reach / Math.sin(ang);
      P.leaf(x, fy + 3, ang, len, dead ? 2.8 : 4.4, dead ? r.range(0.55, 0.9) : r.range(0.6, 0.92), dead ? r() : (r() < 0.1 ? r.range(0.3, 0.6) : r() * 0.12), 3, PX[name]);
    }
    // the midrib
    for (let x = fx; x < fx + fw; x++) {
      for (let y = fy; y < fy + 4; y++) {
        const k = y * SIZE + x;
        P.val[k] = 0.95; P.hue[k] = dead ? 0.8 : 0.55; P.alpha[k] = 1;
      }
    }
  }

  // Broad leaves (Indian almond, sea hibiscus, cordia): big, on a few twigs.
  P.clump(PX.broad, r, { twigs: 7, perTwig: 6, len: 92, wid: 30, shape: 0, scatter: 14 });
  // Small leaves (banyan, beach heliotrope): many, close together.
  P.clump(PX.small, r, { twigs: 11, perTwig: 9, len: 50, wid: 15, shape: 0, scatter: 70 });
  // Sea lettuce: rosettes of spoon-shaped leaves at the branch tips.
  {
    const [rx, ry, rw] = PX.rosette;
    const rosettes = [];
    for (let i = 0; i < 9; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * rw * 0.28;
      rosettes.push({ x: rx + rw / 2 + Math.cos(a) * d, y: ry + rw / 2 + Math.sin(a) * d, depth: r() });
    }
    rosettes.sort((p, q) => p.depth - q.depth);
    for (const ro of rosettes) {
      const n = 9 + Math.floor(r() * 4);
      const turn = r() * Math.PI * 2;
      for (let j = 0; j < n; j++) {
        const a = turn + (j / n) * Math.PI * 2 + r.range(-0.2, 0.2);
        const room = rw * 0.48 - Math.hypot(ro.x - rx - rw / 2, ro.y - ry - rw / 2);
        const l = Math.min(r.range(40, 56), room);
        if (l < 16) continue;
        P.leaf(ro.x, ro.y, a, l, r.range(13, 17) * (l / 50), 0.55 + 0.45 * ro.depth + r.range(-0.05, 0.08), r() * 0.2, 1, PX.rosette);
      }
    }
  }
  // Screw pine: one long strap with a keel, drawn along u.
  {
    const [sx, sy, sw, sh] = PX.strap;
    P.leaf(sx + 2, sy + sh / 2, 0, sw - 6, sh * 0.42, 0.85, 0.1, 2, PX.strap);
  }
  return P;
}

/** Coverage-keeping mips: each level's alpha is scaled so the same share of a region passes the 0.5 cut. */
function buildMips(P) {
  const levels = [];
  const regions = Object.values(PX);
  let w = SIZE;
  // level 0: fill transparent texels with the region's mean leaf colour, so filtering never pulls in black
  const val = P.val.slice(), hue = P.hue.slice(), alpha = P.alpha.slice();
  for (const [x0, y0, rw, rh] of regions) {
    let sv = 0, sh = 0, sa = 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
      const k = y * SIZE + x;
      sv += val[k] * alpha[k]; sh += hue[k] * alpha[k]; sa += alpha[k];
    }
    const mv = sa ? sv / sa : 0.7, mh = sa ? sh / sa : 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
      const k = y * SIZE + x;
      const a = alpha[k];
      val[k] = val[k] * a + mv * (1 - a);
      hue[k] = hue[k] * a + mh * (1 - a);
    }
  }
  const coverage = (a, size, [x0, y0, rw, rh], scale) => {
    let n = 0, pass = 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
      n++;
      if (a[y * size + x] * scale > 0.5) pass++;
    }
    return pass / Math.max(1, n);
  };
  const target = regions.map((reg) => coverage(alpha, SIZE, reg, 1));
  let cur = { val, hue, alpha };
  const pack = (c, size) => {
    const data = new Uint8Array(size * size * 4);
    for (let k = 0; k < size * size; k++) {
      data[k * 4] = Math.round(Math.min(1, c.val[k]) * 255);
      data[k * 4 + 1] = Math.round(Math.min(1, c.hue[k]) * 255);
      data[k * 4 + 2] = 255;
      data[k * 4 + 3] = Math.round(Math.min(1, c.alpha[k]) * 255);
    }
    return { data, width: size, height: size };
  };
  levels.push(pack(cur, w));
  let level = 0;
  while (w > 8) {
    const n = w / 2;
    const next = { val: new Float32Array(n * n), hue: new Float32Array(n * n), alpha: new Float32Array(n * n) };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let sv = 0, sh = 0, sa = 0, pv = 0, ph = 0;
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const k = (y * 2 + oy) * w + x * 2 + ox;
          const a = cur.alpha[k];
          sv += cur.val[k] * a; sh += cur.hue[k] * a; sa += a;
          pv += cur.val[k]; ph += cur.hue[k];
        }
        const k = y * n + x;
        next.val[k] = sa > 1e-4 ? sv / sa : pv / 4;
        next.hue[k] = sa > 1e-4 ? sh / sa : ph / 4;
        next.alpha[k] = sa / 4;
      }
    }
    level++;
    const div = 1 << level;
    // keep coverage per region; the scaled alpha feeds the next level too (as Castaño does)
    regions.forEach((reg, i) => {
      const sreg = reg.map((v) => Math.max(1, Math.round(v / div)));
      if (sreg[2] < 2 || sreg[3] < 2) return;
      let lo = 0.5, hi = 6;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(next.alpha, n, sreg, mid) < target[i]) lo = mid; else hi = mid;
      }
      const s = (lo + hi) / 2;
      for (let y = sreg[1]; y < sreg[1] + sreg[3]; y++) for (let x = sreg[0]; x < sreg[0] + sreg[2]; x++) {
        const k = y * n + x;
        next.alpha[k] = Math.min(1, next.alpha[k] * s);
      }
    });
    cur = next;
    w = n;
    levels.push(pack(cur, w));
  }
  return levels;
}

let atlas = null;
export function leafAtlas() {
  if (atlas) return atlas;
  const mips = buildMips(paintAtlas());
  const t = new THREE.DataTexture(mips[0].data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.mipmaps = mips;
  t.generateMipmaps = false;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  atlas = t;
  return t;
}

let material = null;
/**
 * The one material every plant uses. Per vertex: albedo (linear), shade = (sway, occlusion),
 * card = (corner offset across and up in metres for leaf cards that face the eye, normal bend per metre).
 * uv.x < 0 marks solid parts (wood, nuts, cores): -1 plain, -2 ringed palm trunk (uv.y = metres up it).
 */
export function plantMaterial() {
  if (material) return material;
  // Diffuse only: leaves seen from tens of metres have no highlight worth a GGX lobe per layer of cards.
  const m = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  // Alpha to coverage with the 4x MSAA: edges and thin leaflets resolve to partial coverage instead of
  // crawling. The alpha is sharpened to about a pixel wide here, so nothing needs blending or sorting.
  m.alphaToCoverage = true;
  const albedo = attribute('aAlbedo', 'vec3');
  const shade = attribute('aShade', 'vec2');
  const card = attribute('aCard', 'vec3');
  const right = cameraWorldMatrix.element(0).xyz;
  const up = cameraWorldMatrix.element(1).xyz;
  const t = uniforms.time;

  // The island group sits at the origin, so after instancing positionLocal is a world position.
  m.positionNode = Fn(() => {
    const p = positionLocal.add(right.mul(card.x)).add(up.mul(card.y)).toVar();
    const ph = p.x.mul(0.11).add(p.z.mul(0.08));
    const gust = sin(t.mul(0.83).add(ph)).mul(0.62).add(sin(t.mul(1.91).add(ph.mul(2.3))).mul(0.38));
    const flutter = sin(t.mul(5.3).add(p.x.mul(1.7)).add(p.y.mul(2.9)).add(p.z.mul(1.3)));
    p.addAssign(vec3(gust.mul(0.2).add(0.06), flutter.mul(0.045), gust.mul(0.08)).mul(shade.x));
    return p;
  })();

  // a crown's normal, bent across each card; never flipped on back faces (fronds are seen from both sides)
  const bent = varying(normalize(normalLocal.add(right.mul(card.x).add(up.mul(card.y)).mul(card.z))), 'vPlantNormal');
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(bent, 0)).xyz);

  const st = uv();
  const tex = texture(leafAtlas(), st);
  const solid = st.x.lessThan(0);
  const ringed = st.x.lessThan(-1.5);
  // leafy lumps (crown cores) read the atlas for their colour but are never cut out
  const opaque = solid.or(card.z.lessThan(0));
  m.colorNode = Fn(() => {
    const value = select(solid, float(0.82), tex.r);
    const hue = select(solid, float(0), tex.g);
    let c = albedo.mul(value.mul(0.8).add(0.38));
    c = mix(c, c.mul(vec3(1.45, 1.12, 0.5)), hue.mul(0.75));
    // leaf scars ring a coconut trunk every few centimetres, darker toward the foot
    const ring = smoothstep(0.62, 0.9, fract(st.y.mul(7.3))).mul(0.32).add(smoothstep(0.0, 0.08, fract(st.y.mul(1.9))).oneMinus().mul(0.12));
    c = c.mul(select(ringed, float(1).sub(ring), float(1)));
    return c.mul(shade.y);
  })();
  const a = tex.a;
  m.opacityNode = select(opaque, float(1), a.sub(0.5).div(fwidth(a).max(1e-3)).add(0.5).clamp(0, 1));
  // Plants are always above the water, and the sea surface hides them from below, so the full water fog
  // (with its wave evaluation per pixel, paid again for every layer of leaves) reduces to the aerial haze.
  m.fog = false;
  const dist = positionWorld.sub(cameraPosition).length();
  m.outputNode = vec4(mix(output.rgb, vec3(0.5, 0.68, 0.86), float(1).sub(dist.mul(-0.00055).exp())), output.a);
  material = m;
  return m;
}

const lin = (hex) => new THREE.Color(hex);
export { lin };

const _v = new THREE.Vector3(), _n = new THREE.Vector3();

/** Collects plant geometry with the attributes plantMaterial() reads. */
export class PlantBuilder {
  constructor() {
    this.pos = []; this.nrm = []; this.uvs = []; this.col = []; this.shade = []; this.card = []; this.idx = [];
    this.pad = 0; // how far cards reach past their centres, for the bounds
  }

  get count() { return this.pos.length / 3; }

  vertex(p, n, u, v, col, sway, ao, cx = 0, cy = 0, bend = 0) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
    this.col.push(col.r, col.g, col.b);
    this.shade.push(sway, ao);
    this.card.push(cx, cy, bend);
    return this.count - 1;
  }

  /** A leaf card facing the eye. region = REGION entry; bend = how far the normal tips across the card. */
  leafCard(centre, normal, size, region, roll, col, sway, ao, bend = 0.7) {
    const [u0, v0, du, dv] = region;
    const c = Math.cos(roll), s = Math.sin(roll), h = size / 2;
    const base = this.count;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ox = (x * c - y * s) * h, oy = (x * s + y * c) * h;
      this.vertex(centre, normal, u0 + (x + 1) / 2 * du, v0 + (y + 1) / 2 * dv, col, sway, ao, ox, oy, bend / size);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.pad = Math.max(this.pad, h * 1.42);
  }

  /** A tube along points; radius(t), shade(t) => [sway, ao]. uv = (uvx, metres along). */
  tube(points, radius, sides, col, shade, uvx = -1) {
    const n = points.length;
    const T = new THREE.Vector3(), S = new THREE.Vector3(1, 0, 0), U = new THREE.Vector3();
    const rings = [];
    let along = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) along += points[i].distanceTo(points[i - 1]);
      T.copy(points[Math.min(n - 1, i + 1)]).sub(points[Math.max(0, i - 1)]).normalize();
      S.addScaledVector(T, -S.dot(T));
      if (S.lengthSq() < 1e-4) S.set(0, 0, 1).addScaledVector(T, -T.z);
      S.normalize();
      U.crossVectors(T, S);
      const t = n > 1 ? i / (n - 1) : 0;
      const r = radius(t);
      const [sway, ao] = shade(t);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        _n.copy(S).multiplyScalar(Math.cos(a)).addScaledVector(U, Math.sin(a));
        _v.copy(points[i]).addScaledVector(_n, r);
        ring.push(this.vertex(_v, _n, uvx, along, col, sway, ao));
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k], d = rings[i + 1][k + 1];
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  /** A solid lump: an icosahedron scaled to `radii`, normals from its centre (or `normalFrom`). */
  lump(centre, radii, col, ao, { detail = 1, sway = 0, normalFrom = null, aoBottom = 0.6, leafy = null, rough = 0, seed = 0 } = {}) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.attributes.position;
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const down = Math.max(0, -_v.y);
      // lumpy: the same direction always gets the same bump, so shared corners stay joined
      const bump = rough ? 1 + rough * Math.sin(_v.x * 7.1 + seed) * Math.sin(_v.y * 6.3 + seed * 1.7) * Math.sin(_v.z * 5.7 + seed * 0.6) * 2.2 : 1;
      const q = new THREE.Vector3(centre.x + _v.x * radii.x * bump, centre.y + _v.y * radii.y * bump, centre.z + _v.z * radii.z * bump);
      if (normalFrom) _n.copy(q).sub(normalFrom).normalize(); else _n.set(_v.x / radii.x, _v.y / radii.y, _v.z / radii.z).normalize();
      if (leafy) {
        const [u0, v0, du, dv] = leafy;
        this.vertex(q, _n, u0 + du * (0.2 + 0.3 * (_v.x + 1)), v0 + dv * (0.2 + 0.3 * (_v.z + 1)), col, sway, ao * (1 - down * aoBottom), 0, 0, -1);
      } else this.vertex(q, _n, -1, 0, col, sway, ao * (1 - down * aoBottom));
    }
    for (let i = 0; i < p.count; i += 3) this.idx.push(base + i, base + i + 1, base + i + 2);
    g.dispose();
  }

  /** A quad strip between two rows of points; uvs given per point. */
  strip(inner, outer, uvIn, uvOut, normals, col, sways, aos) {
    const base = this.count;
    const n = inner.length;
    for (let i = 0; i < n; i++) {
      this.vertex(inner[i], normals[i], uvIn[i][0], uvIn[i][1], col, sways[i] * 0.85, aos[i]);
      this.vertex(outer[i], normals[i], uvOut[i][0], uvOut[i][1], col, sways[i], aos[i]);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      this.idx.push(a, c, b, b, c, d);
    }
  }

  /** Appends another builder's geometry moved by `matrix` and tinted. Cards keep facing the eye. */
  append(other, matrix, tint = null) {
    const base = this.count;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < other.count; i++) {
      _v.fromArray(other.pos, i * 3).applyMatrix4(matrix);
      _n.fromArray(other.nrm, i * 3).applyMatrix3(nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.uvs.push(other.uvs[i * 2], other.uvs[i * 2 + 1]);
      if (tint) this.col.push(other.col[i * 3] * tint.r, other.col[i * 3 + 1] * tint.g, other.col[i * 3 + 2] * tint.b);
      else this.col.push(other.col[i * 3], other.col[i * 3 + 1], other.col[i * 3 + 2]);
      this.shade.push(other.shade[i * 2], other.shade[i * 2 + 1]);
      this.card.push(other.card[i * 3], other.card[i * 3 + 1], other.card[i * 3 + 2]);
    }
    for (const i of other.idx) this.idx.push(i + base);
    this.pad = Math.max(this.pad, other.pad);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aAlbedo', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(this.shade, 2));
    g.setAttribute('aCard', new THREE.Float32BufferAttribute(this.card, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    // cards and wind reach past the vertices
    g.boundingSphere.radius += this.pad + 0.5;
    g.boundingBox.expandByScalar(this.pad + 0.5);
    return g;
  }
}
