// A fish from a few profile curves. Local +X is the nose, +Y up, total length 1.
// aSide = where each vertex sits in the side view (the species painting is projected from there),
// aFin = 0 body, 1 fin membrane, 2 pectoral fin.
import * as THREE from 'three/webgpu';

/** Smooth interpolation through [t, value] pairs. */
function curve(points) {
  return (t) => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [t1, v1] = points[i];
      if (t > t1) continue;
      const [t0, v0] = points[i - 1];
      const m0 = (v1 - (points[i - 2]?.[1] ?? v0)) / (t1 - (points[i - 2]?.[0] ?? t0) || 1);
      const m1 = ((points[i + 1]?.[1] ?? v1) - v0) / ((points[i + 1]?.[0] ?? t1) - t0 || 1);
      const h = t1 - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * v1 + (u3 - u2) * h * m1;
    }
    return points[points.length - 1][1];
  };
}

const NOSE = 0.5;

/**
 * spec: { top, bottom, width: [[t, v]], tailBase, tail: 'fork'|'lyre'|'round'|'square',
 *         tailSpan, dorsal: [t0, t1, height], anal: [t0, t1, height], pectoral: length }
 */
export function fishGeometry(spec, { rings = 22, segments = 16 } = {}) {
  const top = curve(spec.top), bottom = curve(spec.bottom), width = curve(spec.width);
  const position = [], normal = [], side = [], fin = [], index = [];
  const tailBase = spec.tailBase ?? -0.34; // x where the body ends and the tail fin begins
  const xAt = (t) => NOSE + (tailBase - NOSE) * t;
  const push = (x, y, z, kind = 0, n = [0, 0, 1]) => {
    position.push(x, y, z);
    normal.push(...n);
    side.push(x + 0.5, y + 0.5);
    fin.push(kind);
    return position.length / 3 - 1;
  };

  // body
  const start = [];
  for (let i = 0; i <= rings; i++) {
    // denser rings at the nose, where the outline curves most
    const t = Math.pow(i / rings, 1.25);
    const x = xAt(t);
    const yt = top(t), yb = bottom(t);
    const cy = (yt + yb) / 2, ry = Math.max(0.002, (yt - yb) / 2), rz = Math.max(0.0015, width(t));
    start.push(position.length / 3);
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const c = Math.cos(a), d = Math.sin(a);
      // slightly squared-off flanks
      const zz = Math.sign(d) * Math.pow(Math.abs(d), 0.85);
      const n = new THREE.Vector3(i === 0 ? 0.9 : 0.05, c / ry, d / rz).normalize();
      push(x, cy + c * ry, zz * rz, 0, [n.x, n.y, n.z]);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < segments; s++) {
      const a = start[i] + s, b = a + 1, c = start[i + 1] + s, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }

  // median fins: a strip from the body edge out to a fin margin
  const ridge = ([t0, t1, height], edge, sign, sweep) => {
    const n = 12;
    const base = [], tip = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const t = t0 + (t1 - t0) * u;
      const x = xAt(t);
      const y = edge(t) - sign * 0.012;
      const h = height * Math.min(1, 0.35 + Math.sin(Math.min(1, u * 1.15) * Math.PI) * 0.8) * (u > 0.96 ? 0.55 : 1);
      base.push(push(x, y, 0, 1));
      tip.push(push(x - sweep * h * (0.5 + u), y + sign * h, 0, 1));
    }
    for (let i = 0; i < n; i++) index.push(base[i], tip[i], base[i + 1], base[i + 1], tip[i], tip[i + 1]);
  };
  if (spec.dorsal) ridge(spec.dorsal, top, 1, 0.55);
  if (spec.anal) ridge(spec.anal, bottom, -1, 0.55);

  // tail fin
  const yt = top(1), yb = bottom(1), span = spec.tailSpan ?? 0.13, mid = (yt + yb) / 2;
  const back = -0.5;
  const shapes = {
    fork: [[tailBase, yt], [back, mid + span], [back + 0.045, mid + span * 0.4], [back + 0.085, mid], [back + 0.045, mid - span * 0.4], [back, mid - span], [tailBase, yb]],
    lyre: [[tailBase, yt], [back - 0.07, mid + span * 1.15], [back + 0.05, mid + span * 0.42], [back + 0.075, mid], [back + 0.05, mid - span * 0.42], [back - 0.07, mid - span * 1.15], [tailBase, yb]],
    round: [[tailBase, yt], [back + 0.06, mid + span], [back, mid + span * 0.55], [back - 0.012, mid], [back, mid - span * 0.55], [back + 0.06, mid - span], [tailBase, yb]],
    square: [[tailBase, yt], [back - 0.015, mid + span], [back + 0.03, mid + span * 0.45], [back + 0.035, mid], [back + 0.03, mid - span * 0.45], [back - 0.015, mid - span], [tailBase, yb]],
  };
  const outline = shapes[spec.tail ?? 'fork'];
  const hub = push(tailBase + 0.02, mid, 0, 1);
  // subdivide each edge so the swim wave bends the fin smoothly
  const ids = [];
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const next = outline[i + 1];
    ids.push(push(x0, y0, 0, 1));
    if (!next) break;
    for (let k = 1; k < 3; k++) ids.push(push(x0 + (next[0] - x0) * (k / 3), y0 + (next[1] - y0) * (k / 3), 0, 1));
  }
  for (let i = 0; i < ids.length - 1; i++) index.push(hub, ids[i], ids[i + 1]);

  // paired fins
  const pec = spec.pectoral ?? 0.13;
  const tp = spec.pectoralAt ?? 0.3;
  const px = xAt(tp), pw = width(tp), py = (top(tp) + bottom(tp)) / 2 - (top(tp) - bottom(tp)) * 0.08;
  for (const s of [-1, 1]) {
    const n = [0.3 * s, 0, s];
    const a = push(px, py + 0.022, s * pw * 0.93, 2, n);
    const b = push(px - 0.012, py - 0.03, s * pw * 0.95, 2, n);
    const c = push(px - pec, py + 0.012, s * (pw + pec * 0.42), 2, n);
    const d = push(px - pec * 0.9, py - pec * 0.36, s * (pw + pec * 0.34), 2, n);
    index.push(a, b, c, b, d, c);
    // pelvic fins under the chest
    const ya = bottom(tp + 0.06);
    const e = push(px - 0.02, ya + 0.012, s * 0.012, 1, n);
    const f = push(px - 0.09, ya + 0.016, s * 0.014, 1, n);
    const g = push(px - 0.1, ya - (spec.pelvic ?? 0.06), s * 0.03, 1, n);
    index.push(e, f, g);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2));
  geometry.setAttribute('aFin', new THREE.Float32BufferAttribute(fin, 1));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  // where the eyes go, for the fish that are looked at closely
  const te = spec.eyeAt ?? 0.12;
  geometry.userData.eye = {
    x: xAt(te),
    y: (top(te) + bottom(te)) / 2 + (top(te) - bottom(te)) * (spec.eyeHeight ?? 0.16),
    z: width(te) * 0.84,
    r: spec.eyeSize ?? 0.032,
  };
  return geometry;
}

export const SHAPES = {
  anthias: {
    top: [[0, 0.002], [0.08, 0.062], [0.28, 0.122], [0.58, 0.11], [0.86, 0.058], [1, 0.044]],
    bottom: [[0, -0.014], [0.1, -0.058], [0.32, -0.108], [0.6, -0.098], [0.86, -0.052], [1, -0.04]],
    width: [[0, 0.008], [0.12, 0.045], [0.35, 0.062], [0.7, 0.038], [1, 0.012]],
    tail: 'lyre', tailSpan: 0.13, dorsal: [0.22, 0.84, 0.075], anal: [0.62, 0.86, 0.06], eyeAt: 0.11, eyeSize: 0.03,
  },
  chromis: {
    top: [[0, 0.002], [0.08, 0.09], [0.3, 0.17], [0.6, 0.15], [0.88, 0.065], [1, 0.05]],
    bottom: [[0, -0.016], [0.1, -0.085], [0.34, -0.155], [0.62, -0.14], [0.88, -0.062], [1, -0.048]],
    width: [[0, 0.01], [0.14, 0.055], [0.36, 0.072], [0.72, 0.042], [1, 0.014]],
    tail: 'fork', tailSpan: 0.16, dorsal: [0.24, 0.86, 0.075], anal: [0.62, 0.88, 0.07], eyeAt: 0.13, eyeSize: 0.036,
  },
  fusilier: {
    top: [[0, 0.002], [0.1, 0.052], [0.34, 0.096], [0.65, 0.082], [0.9, 0.034], [1, 0.028]],
    bottom: [[0, -0.012], [0.12, -0.048], [0.36, -0.088], [0.66, -0.074], [0.9, -0.032], [1, -0.026]],
    width: [[0, 0.008], [0.14, 0.04], [0.38, 0.056], [0.72, 0.034], [1, 0.01]],
    tailBase: -0.36, tail: 'fork', tailSpan: 0.13, dorsal: [0.28, 0.82, 0.045], anal: [0.62, 0.84, 0.036], pectoral: 0.11, eyeAt: 0.1, eyeSize: 0.026,
  },
  snapper: {
    top: [[0, 0.004], [0.1, 0.07], [0.32, 0.138], [0.62, 0.118], [0.9, 0.05], [1, 0.042]],
    bottom: [[0, -0.018], [0.1, -0.058], [0.34, -0.11], [0.62, -0.1], [0.9, -0.048], [1, -0.04]],
    width: [[0, 0.012], [0.14, 0.05], [0.38, 0.064], [0.72, 0.038], [1, 0.012]],
    tail: 'square', tailSpan: 0.13, dorsal: [0.28, 0.84, 0.07], anal: [0.64, 0.86, 0.06], eyeAt: 0.13, eyeSize: 0.034,
  },
  sergeant: {
    top: [[0, 0.002], [0.08, 0.11], [0.3, 0.215], [0.6, 0.19], [0.9, 0.065], [1, 0.052]],
    bottom: [[0, -0.02], [0.1, -0.11], [0.34, -0.2], [0.62, -0.175], [0.9, -0.062], [1, -0.05]],
    width: [[0, 0.01], [0.14, 0.05], [0.36, 0.062], [0.72, 0.036], [1, 0.012]],
    tail: 'fork', tailSpan: 0.17, dorsal: [0.24, 0.84, 0.09], anal: [0.6, 0.86, 0.085], eyeAt: 0.12, eyeSize: 0.034,
  },
  clownfish: {
    top: [[0, 0.01], [0.06, 0.088], [0.26, 0.168], [0.55, 0.162], [0.86, 0.078], [1, 0.062]],
    bottom: [[0, -0.028], [0.08, -0.095], [0.3, -0.152], [0.58, -0.145], [0.86, -0.074], [1, -0.06]],
    width: [[0, 0.025], [0.12, 0.07], [0.36, 0.086], [0.72, 0.05], [1, 0.018]],
    tailBase: -0.31, tail: 'round', tailSpan: 0.13, dorsal: [0.26, 0.9, 0.082], anal: [0.64, 0.9, 0.082], pectoral: 0.17, pelvic: 0.085, eyeAt: 0.13, eyeSize: 0.04,
  },
  bluetang: {
    top: [[0, -0.01], [0.07, 0.105], [0.26, 0.222], [0.56, 0.218], [0.86, 0.082], [1, 0.034]],
    bottom: [[0, -0.045], [0.09, -0.12], [0.3, -0.208], [0.58, -0.206], [0.86, -0.078], [1, -0.032]],
    width: [[0, 0.012], [0.14, 0.045], [0.38, 0.055], [0.74, 0.032], [1, 0.01]],
    tail: 'square', tailSpan: 0.14, dorsal: [0.16, 0.9, 0.068], anal: [0.45, 0.9, 0.065], pectoral: 0.15, eyeAt: 0.13, eyeHeight: 0.22, eyeSize: 0.033,
  },
  parrot: {
    top: [[0, 0.025], [0.05, 0.105], [0.2, 0.172], [0.5, 0.18], [0.82, 0.095], [1, 0.07]],
    bottom: [[0, -0.045], [0.07, -0.095], [0.26, -0.15], [0.56, -0.155], [0.84, -0.088], [1, -0.066]],
    width: [[0, 0.036], [0.1, 0.082], [0.34, 0.1], [0.7, 0.064], [1, 0.026]],
    tail: 'square', tailSpan: 0.15, dorsal: [0.24, 0.88, 0.056], anal: [0.62, 0.88, 0.052], pectoral: 0.17, eyeAt: 0.14, eyeHeight: 0.24, eyeSize: 0.025,
  },
  butterfly: {
    top: [[0, -0.045], [0.12, 0.0], [0.24, 0.155], [0.52, 0.27], [0.82, 0.14], [1, 0.045]],
    bottom: [[0, -0.07], [0.12, -0.09], [0.28, -0.19], [0.54, -0.255], [0.82, -0.13], [1, -0.04]],
    width: [[0, 0.008], [0.14, 0.022], [0.38, 0.045], [0.72, 0.032], [1, 0.01]],
    tailBase: -0.33, tail: 'square', tailSpan: 0.11, dorsal: [0.34, 0.92, 0.075], anal: [0.55, 0.92, 0.07], pectoral: 0.13, pelvic: 0.08, eyeAt: 0.21, eyeHeight: 0.14, eyeSize: 0.032,
  },
};
