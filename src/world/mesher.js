// A small geometry builder for organic shapes: tapered tubes, displaced blobs and thin sheets.
// Every vertex carries `aShade` = (tip, occlusion): how close to a growing tip, and how buried it is.
import * as THREE from 'three/webgpu';
import { fbm3 } from '../core/noise.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class Mesher {
  constructor() {
    this.position = [];
    this.normal = [];
    this.shade = [];
    this.index = [];
  }

  get count() { return this.position.length / 3; }

  vertex(p, n, tip = 0, occ = 1) {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.shade.push(tip, occ);
    return this.count - 1;
  }

  /**
   * A tube through `points` (Vector3[]) with radius(i), `sides` around, closed by a rounded tip.
   * shade(t) returns [tip, occlusion] for t = 0 (base) .. 1 (end).
   */
  tube(points, radius, sides, shade = (t) => [t, 1], { cap = true, bump = 0, bumpScale = 30 } = {}) {
    const n = points.length;
    const rings = [];
    const tangent = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), nrm = new THREE.Vector3(), p = new THREE.Vector3();
    side.set(1, 0, 0);
    for (let i = 0; i < n; i++) {
      tangent.copy(points[Math.min(n - 1, i + 1)]).sub(points[Math.max(0, i - 1)]).normalize();
      // carry the frame along so rings don't twist
      side.addScaledVector(tangent, -side.dot(tangent));
      if (side.lengthSq() < 1e-4) side.set(0, 0, 1).addScaledVector(tangent, -tangent.z);
      side.normalize();
      up.crossVectors(tangent, side);
      const t = n > 1 ? i / (n - 1) : 0;
      const r = radius(i, t);
      const [tip, occ] = shade(t);
      const ring = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        nrm.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
        p.copy(points[i]).addScaledVector(nrm, r);
        if (bump) p.addScaledVector(nrm, r * bump * fbm3(p.x * bumpScale, p.y * bumpScale, p.z * bumpScale, 2));
        ring.push(this.vertex(p, nrm, tip, occ));
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = rings[i][s], b = rings[i][(s + 1) % sides], c = rings[i + 1][s], d = rings[i + 1][(s + 1) % sides];
        this.index.push(a, b, c, b, d, c);
      }
    }
    if (cap) {
      tangent.copy(points[n - 1]).sub(points[n - 2]).normalize();
      const r = radius(n - 1, 1);
      p.copy(points[n - 1]).addScaledVector(tangent, r * 0.9);
      const [tip, occ] = shade(1);
      const end = this.vertex(p, tangent, tip, occ);
      for (let s = 0; s < sides; s++) this.index.push(rings[n - 1][s], rings[n - 1][(s + 1) % sides], end);
    }
    return this;
  }

  /**
   * A lumpy dome or ball: `radius(dir)` gives the distance from `centre` along each direction.
   * `floor` cuts it off below (-1 keeps the whole ball).
   */
  blob(centre, radius, widthSegments, heightSegments, shade = () => [0, 1], floor = -1) {
    const start = this.count;
    const dir = new THREE.Vector3(), p = new THREE.Vector3();
    const maxPolar = Math.acos(Math.max(-1, floor));
    for (let j = 0; j <= heightSegments; j++) {
      const polar = (j / heightSegments) * maxPolar;
      for (let i = 0; i <= widthSegments; i++) {
        const a = (i / widthSegments) * Math.PI * 2;
        dir.set(Math.sin(polar) * Math.cos(a), Math.cos(polar), Math.sin(polar) * Math.sin(a));
        const r = radius(dir);
        p.copy(centre).addScaledVector(dir, r);
        const [tip, occ] = shade(dir, p, j / heightSegments);
        this.vertex(p, dir, tip, occ);
      }
    }
    const w = widthSegments + 1;
    const first = this.index.length;
    for (let j = 0; j < heightSegments; j++) {
      for (let i = 0; i < widthSegments; i++) {
        const a = start + j * w + i, b = a + 1, c = a + w, d = c + 1;
        if (j > 0) this.index.push(a, b, c);
        this.index.push(b, d, c);
      }
    }
    this.smoothNormals(start, first);
    // weld the normal seam
    for (let j = 0; j <= heightSegments; j++) {
      const a = (start + j * w) * 3, b = (start + j * w + widthSegments) * 3;
      for (let k = 0; k < 3; k++) {
        const m = (this.normal[a + k] + this.normal[b + k]) / 2;
        this.normal[a + k] = this.normal[b + k] = m;
      }
    }
    return this;
  }

  /** Recomputes normals for vertices from `vStart` using triangles from `iStart`. */
  smoothNormals(vStart, iStart) {
    const acc = new Float32Array((this.count - vStart) * 3);
    const P = this.position;
    for (let t = iStart; t < this.index.length; t += 3) {
      const ids = [this.index[t], this.index[t + 1], this.index[t + 2]];
      _a.fromArray(P, ids[0] * 3);
      _b.fromArray(P, ids[1] * 3).sub(_a);
      _c.fromArray(P, ids[2] * 3).sub(_a);
      _b.cross(_c);
      for (const id of ids) {
        if (id < vStart) continue;
        const k = (id - vStart) * 3;
        acc[k] += _b.x; acc[k + 1] += _b.y; acc[k + 2] += _b.z;
      }
    }
    for (let v = vStart; v < this.count; v++) {
      const k = (v - vStart) * 3;
      _a.set(acc[k], acc[k + 1], acc[k + 2]);
      if (_a.lengthSq() < 1e-20) continue;
      _a.normalize();
      this.normal[v * 3] = _a.x; this.normal[v * 3 + 1] = _a.y; this.normal[v * 3 + 2] = _a.z;
    }
  }

  /** A single triangle with its own flat normal. */
  triangle(a, b, c, shadeA, shadeB, shadeC) {
    _b.copy(b).sub(a);
    _c.copy(c).sub(a);
    const n = new THREE.Vector3().crossVectors(_b, _c).normalize();
    const i = this.vertex(a, n, ...shadeA);
    this.vertex(b, n, ...shadeB);
    this.vertex(c, n, ...shadeC);
    this.index.push(i, i + 1, i + 2);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(this.shade, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
