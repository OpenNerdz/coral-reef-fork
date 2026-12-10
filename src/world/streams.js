// Fresh water on the islands, drawn: the streams running down their valleys, the falls, the pools under them and
// the still pools of the low islands, the rock the falls come over and the stones along the beds. Where it all
// is comes from streams-plan.js; the ground under it was cut to fit there.
//
//  The water is a sheet laid along each run of a stream, a little wider than the water itself (it tucks in under
//  the banks), and a fan over each pool. It is drawn after everything solid and finds its own edge in the depth
//  that is already there: where the ground comes up to its surface it thins to nothing, so there is no line
//  where water meets ground. How deep it looks (clear over the shallows, green-blue over a deep pool) comes from
//  the same depth. Its ripples are carried along by the water, as long as the water takes to get there: quick
//  water drags them into streaks, slack water barely moves them. White water where a steep run comes down to a
//  slower one; foam and rings where a fall comes down into its pool.
//  A fall is a sheet thrown off its lip and falling as anything thrown does, in two layers (a glassy core and a
//  torn veil), white and broken as it goes, its edges ragged; mist rises at its foot. Behind it stands rock: a
//  face round the head of the pool and a ledge the stream crosses to its lip, wet and dark where the spray
//  reaches, its beds the same beds as the crags of the island (cliffs.js).
//
//   const streams = createStreams({ renderer, scene, quality });
//   scene.add(streams.group); streams.update(dt, time, camera) each frame
//   streams.blockersNear(x, z, r, out)   the big stones, for what you cannot walk through
//   streams.groundOf(isle)              the wet and the bed of the ground, for the island's ground (island.js)
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, attribute, property, texture, positionWorld, positionView, cameraPosition, screenUV,
  viewportDepthTexture, perspectiveDepthToViewZ, cameraNear, cameraFar, normalize, dot, max, min, mix, smoothstep,
  pow, reflect, length, exp, abs, sin, color, clamp, normalWorldGeometry, output, cross, fract, uniform, positionLocal,
  sqrt, step,
} from 'three/tsl';
import { uniforms, airHaze } from '../render/optics.js';
import { detailTexture, detailSlopeTexture, toViewNormal } from '../render/surface-detail.js';
import { skyColorLevel } from './sky.js';
import { W } from './weather-uniforms.js';
import { nightEye } from './ground-material.js';
import { rockLook } from './cliffs.js';
import { ISLANDS } from './archipelago.js';
import { heightAt, openAt } from './isle-shape.js';
import { planOf, faceRadius, faceWob, rockTopAt } from './streams-plan.js';
import { LAND_SHADOW } from './jungle-shadow.js';
import { warm } from '../core/warm.js';
import { TIER } from '../core/config.js';
import { rng, smooth } from '../core/noise.js';

const GRAV = 9.81;
const TUCK = 0.55; // metres the water's sheet runs on in under the bank
const ACROSS = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1];
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------------------------------------ shapes

/** A growing set of vertex attributes and triangles. */
function builder(layout) {
  const B = { n: 0, index: [] };
  for (const [name, size] of Object.entries(layout)) B[name] = { size, data: [] };
  B.vert = (values) => {
    for (const [name, v] of Object.entries(values)) {
      const a = B[name];
      if (a.size === 1) a.data.push(v); else for (let k = 0; k < a.size; k++) a.data.push(v[k]);
    }
    return B.n++;
  };
  B.geometry = () => {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of Object.entries(layout)) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(B[name].data), size));
    g.setIndex(B.n > 65535 ? new THREE.Uint32BufferAttribute(B.index, 1) : new THREE.Uint16BufferAttribute(B.index, 1));
    g.computeBoundingSphere();
    return g;
  };
  return B;
}

/** How much of the sky a point sees: the hills round it (sampled), and the canopy (the island's own openness). */
function openness(isle, x, y, z) {
  let rise = 0;
  for (let k = 0; k < 6; k++) {
    const a = k * (Math.PI / 3) + 0.4, c = Math.cos(a), s = Math.sin(a);
    let e = 0;
    for (const d of [3, 8, 18, 36]) e = Math.max(e, (heightAt(x + c * d, z + s * d, isle) - y) / d);
    rise += e / Math.sqrt(1 + e * e);
  }
  // [how much of the sky the canopy leaves, the sine of the banks' and hills' skyline over the water]
  return [1 - 0.6 * (1 - openAt(x, z, isle)), rise / 6];
}

/**
 * One island's water: a sheet along every run of every stream, broken where it comes into a pool, and a fan over
 * each pool that takes the run's end as part of its own rim (so the two never overlap: what is drawn twice over
 * a blended surface shows).
 */
function waterShape(plan) {
  const { isle } = plan;
  const B = builder({ position: 3, aFlow: 4, aRun: 4, aBed: 4, aLand: 4 });
  const ponds = [];
  for (const s of plan.streams) {
    const P = s.pts;
    // the sky over the stream, every other point
    for (let i = 0; i < P.length; i += 2) P[i].open = openness(isle, P[i].x, P[i].y + 0.3, P[i].z);
    for (let i = 1; i < P.length; i += 2) P[i].open = i + 1 < P.length ? P[i - 1].open.map((v, k) => (v + P[i + 1].open[k]) / 2) : P[i - 1].open;
    const pools = s.falls.map((f) => ({ b: f.pool, f, seams: [], open: openness(isle, f.pool.x, f.pool.y + 0.3, f.pool.z) }));
    const landOf = (x, y, z) => {
      for (const q of pools) if (Math.abs(q.b.y - y) < 0.4 && Math.hypot(x - q.f.foot.x, z - q.f.foot.z) < q.b.r + 4) return [q.f.foot.x, q.f.foot.z, q.f.h, q.f.width];
      return [0, 0, 0, 0];
    };
    for (const rb of plan.ribbons) {
      if (rb.stream !== s) continue;
      const pts = rb.pts;
      // (the lip and the start under the rock are copies made by the plan: they take their neighbours' sky)
      for (let i = 0; i < pts.length; i++) pts[i].open ??= pts[i + 1]?.open ?? pts[i - 1]?.open;
      const inPool = pts.map((p) => pools.find((q) => Math.abs(p.y - q.b.y) < 0.35 && Math.hypot(p.x - q.b.x, p.z - q.b.z) < q.b.r + TUCK) ?? null);
      for (let i = 0; i < pts.length;) {
        if (inPool[i]) { i++; continue; }
        let j = i;
        while (j + 1 < pts.length && !inPool[j + 1]) j++;
        if (j > i) {
          const run = ribbon(isle, B, pts.slice(i, j + 1), landOf);
          if (i > 0 && inPool[i - 1]) inPool[i - 1].seams.push(run.first);
          if (j + 1 < pts.length && inPool[j + 1]) inPool[j + 1].seams.push(run.last);
        }
        i = j + 1;
      }
    }
    for (const q of pools) {
      const p = P[Math.min(P.length - 1, q.f.b)];
      fan(isle, B, { x: q.b.x, y: q.b.y, z: q.b.z, r: q.b.r, tau: p.tau, dx: p.dx, dz: p.dz, open: q.open, land: [q.f.foot.x, q.f.foot.z, q.f.h, q.f.width] }, q.seams);
    }
  }
  for (const p of plan.ponds) {
    ponds.push(p);
    fan(isle, B, { x: p.x, y: p.y, z: p.z, r: p.r, tau: 0, dx: 1, dz: 0, open: openness(isle, p.x, p.y + 0.3, p.z), land: [0, 0, 0, 0], still: true }, []);
  }
  return B.n ? B.geometry() : null;
}

/** A run of a stream as a strip of cross-sections; returns the vertices of its first and last ones. */
function ribbon(isle, B, pts, landOf) {
  const n = pts.length;
  const wl = pts.map((p) => p.extL + TUCK), wr = pts.map((p) => p.extR + TUCK);
  const sv = (p) => [p.dz, -p.dx];
  // on the inside of a bend the cross-sections would cross: narrowed there until they do not
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i + 1 < n; i++) {
      const a = pts[i], b = pts[i + 1], sa = sv(a), sb = sv(b);
      for (const [w, sign] of [[wl, -1], [wr, 1]]) {
        const ax = a.x + sa[0] * w[i] * sign, az = a.z + sa[1] * w[i] * sign, bx = b.x + sb[0] * w[i + 1] * sign, bz = b.z + sb[1] * w[i + 1] * sign;
        if ((bx - ax) * a.dx + (bz - az) * a.dz < 0.35) { w[i] *= 0.85; w[i + 1] *= 0.85; }
      }
    }
  }
  const rows = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], [sx, sz] = sv(p);
    const film = 1 - smooth(0, 2.5, p.k);
    const land = landOf(p.x, p.y, p.z);
    const row = [];
    for (const a of ACROSS) {
      const u = a < 0 ? a * wl[i] : a * wr[i];
      const x = p.x + sx * u, z = p.z + sz * u;
      const g = heightAt(x, z, isle);
      // on the sand it lies on the sand, a film
      const y = film > 0 ? Math.max(p.y, g + 0.06 * (1 - a * a) + 0.04) : p.y;
      row.push(B.vert({
        position: [x, y, z],
        aFlow: [p.dx, p.dz, p.speed, p.white],
        aRun: [p.tau, u, a, film],
        aBed: [y - g, p.open?.[0] ?? 1, p.pool, p.open?.[1] ?? 0],
        aLand: land,
      }));
    }
    rows.push(row);
  }
  for (let i = 0; i + 1 < n; i++) {
    const r0 = rows[i], r1 = rows[i + 1];
    for (let c = 0; c + 1 < ACROSS.length; c++) B.index.push(r0[c], r1[c], r0[c + 1], r0[c + 1], r1[c], r1[c + 1]);
  }
  return { first: rows[0], last: rows[n - 1] };
}

/**
 * A pool as a fan from its middle out to a rim a little wider than the water; where a run of the stream comes
 * into it, the run's end cross-section is that stretch of the rim, its very vertices.
 */
function fan(isle, B, q, seams) {
  const R = q.r + TUCK;
  const vx = (v) => B.position.data[v * 3], vz = (v) => B.position.data[v * 3 + 2];
  const ang = (x, z) => Math.atan2(z - q.z, x - q.x);
  const rim = [];
  // the seams' own vertices, and the stretch of circle each one replaces
  const cut = [];
  for (const seam of seams) {
    const a0 = ang(vx(seam[0]), vz(seam[0])), a1 = ang(vx(seam[seam.length - 1]), vz(seam[seam.length - 1]));
    let lo = a0, span = a1 - a0;
    if (span > Math.PI) span -= Math.PI * 2;
    if (span < -Math.PI) span += Math.PI * 2;
    if (span < 0) { lo = a1; span = -span; }
    cut.push({ lo, span });
    for (const v of seam) rim.push({ a: ang(vx(v), vz(v)), v, seam: true });
  }
  const inCut = (a) => cut.some((c) => { let d = a - c.lo; d -= Math.floor(d / (Math.PI * 2)) * Math.PI * 2; return d > -0.02 && d < c.span + 0.02; });
  const K = Math.max(24, Math.round(R * 6));
  const baseOf = (x, z, y, pool) => {
    const g = heightAt(x, z, isle);
    return { position: [x, y, z], aFlow: [q.dx, q.dz, q.still ? 0 : 0.4, 0], aRun: [q.tau, 0, 0, 0], aBed: [y - g, q.open[0], pool, q.open[1]], aLand: q.land };
  };
  for (let k = 0; k < K; k++) {
    const a = (k / K) * Math.PI * 2 - Math.PI;
    if (inCut(a)) continue;
    const x = q.x + Math.cos(a) * R, z = q.z + Math.sin(a) * R;
    rim.push({ a, v: B.vert(baseOf(x, z, q.y, 1)), seam: false });
  }
  rim.sort((p, s) => p.a - s.a);
  const centre = B.vert(baseOf(q.x, q.z, q.y, 1));
  // rings between the middle and the rim: each a share of the way out along its spoke, the seams' attributes
  // (where the stream's ripples are) eased into the pool's as they go in
  const F = [0.35, 0.68, 0.9];
  const att = (v, name, k) => B[name].data[v * B[name].size + k];
  const rings = F.map((f) => rim.map(({ v }) => {
    const x = lerp(q.x, vx(v), f), z = lerp(q.z, vz(v), f);
    const g = heightAt(x, z, isle);
    const pool = lerp(1, att(v, 'aBed', 2), f * f);
    return B.vert({
      position: [x, q.y, z],
      aFlow: [lerp(q.dx, att(v, 'aFlow', 0), f), lerp(q.dz, att(v, 'aFlow', 1), f), lerp(q.still ? 0 : 0.4, att(v, 'aFlow', 2), f), att(v, 'aFlow', 3) * f],
      aRun: [lerp(q.tau, att(v, 'aRun', 0), f), att(v, 'aRun', 1) * f, att(v, 'aRun', 2) * f, 0],
      aBed: [q.y - g, q.open[0], pool, q.open[1]],
      aLand: q.land,
    });
  }));
  const m = rim.length;
  for (let k = 0; k < m; k++) {
    const k1 = (k + 1) % m;
    B.index.push(centre, rings[0][k1], rings[0][k]);
    for (let r = 0; r + 1 < rings.length; r++) B.index.push(rings[r][k], rings[r][k1], rings[r + 1][k], rings[r + 1][k], rings[r][k1], rings[r + 1][k1]);
    const L = rings[rings.length - 1];
    B.index.push(L[k], L[k1], rim[k].v, rim[k].v, L[k1], rim[k1].v);
  }
}

/** Where a fall's water is a moment after it leaves the lip: [along, down] from the lip. */
const thrown = (v0, t) => [v0 * t, 0.5 * GRAV * t * t];

/**
 * Each fall as a sheet thrown off its lip: two layers (the core and, a little outside it, a torn veil), widening
 * as it drops, ending just under its pool's surface.
 */
function fallShape(plan) {
  const B = builder({ position: 3, aFall: 4, aFall2: 4 });
  let id = 0;
  for (const s of plan.streams) {
    for (const f of s.falls) {
      id++;
      const L = s.pts[f.a], H = f.h + 0.25, v0 = f.speed, w0 = Math.max(0.9, L.hw * 1.05);
      const ux = f.dx, uz = f.dz, sx = uz, sz = -ux;
      const tEnd = Math.sqrt((2 * H) / GRAV);
      const rows = Math.round(Math.min(40, 12 + H * 0.8));
      for (let layer = 0; layer < 2; layer++) {
        const grid = [];
        for (let r = 0; r <= rows; r++) {
          const fr = Math.pow(r / rows, 1.35), t = fr * tEnd;
          const [al, dn] = thrown(v0, t);
          // the outward normal of the arc, for the veil's offset
          const nx = GRAV * t, ny = v0, nl = Math.hypot(nx, ny);
          const off = layer ? 0.12 + 0.4 * fr : 0;
          const cx = L.x + ux * (al + (nx / nl) * off), cz = L.z + uz * (al + (nx / nl) * off), cy = L.y - dn + (ny / nl) * off;
          const spread = 1 + 0.3 * fr + (layer ? 0.12 + 0.25 * fr : 0);
          const row = [];
          for (let c = 0; c <= 8; c++) {
            const a = c / 4 - 1, half = w0 * spread;
            row.push(B.vert({
              position: [cx + sx * a * half, cy, cz + sz * a * half],
              aFall: [a, fr, layer, f.h],
              aFall2: [id * 7.31, half, v0, f.pool.y],
            }));
          }
          grid.push(row);
        }
        for (let r = 0; r < rows; r++) for (let c = 0; c < 8; c++) {
          const a = grid[r][c], b = grid[r][c + 1], d = grid[r + 1][c], e = grid[r + 1][c + 1];
          B.index.push(a, d, b, b, d, e);
        }
      }
    }
  }
  if (!B.n) return null;
  const g = B.geometry();
  g.computeVertexNormals();
  return g;
}

/** Puffs of spray rising off the foot of each fall: a quad each, turned to the eye in the shader. */
function mistShape(plan) {
  const B = builder({ position: 3, aPuff: 4, aPuff2: 4 });
  const r = rng(Math.round(plan.isle.x * 13 + plan.isle.z));
  for (const s of plan.streams) {
    for (const f of s.falls) {
      const n = Math.round(2 + Math.min(f.h, 40) / 6);
      for (let k = 0; k < n; k++) {
        const ang = r() * Math.PI * 2, d = r() * Math.min(f.pool.r * 0.8, 0.8 + f.h * 0.1);
        const x = f.foot.x + Math.cos(ang) * d, z = f.foot.z + Math.sin(ang) * d;
        const size = 1.1 + r() * (0.8 + f.h * 0.07);
        const rise = 1 + f.h * (0.12 + r() * 0.22), phase = (k + r() * 0.5) / n, period = 6 + r() * 4;
        for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          B.vert({ position: [x, f.pool.y + 0.2, z], aPuff: [size, rise, phase, period], aPuff2: [cx, cy, f.dx, f.dz] });
        }
        const b = B.n - 4;
        B.index.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      // and the splash itself: water thrown up where the fall lands, all along the line it lands on, up and
      // out and down again in under a second (a rise below zero marks these for the shader: thrown, not drifting)
      const sx = f.dz, sz = -f.dx, wide = f.width * 0.5, m = Math.round(Math.min(26, 8 + f.width * 2.5 + f.h * 0.25));
      for (let k = 0; k < m; k++) {
        const a = (r() * 2 - 1) * wide * 0.95, back = (r() - 0.5) * 0.7;
        const x = f.foot.x + sx * a + f.dx * back, z = f.foot.z + sz * a + f.dz * back;
        const size = 0.45 + r() * (0.5 + Math.min(f.h, 30) * 0.03);
        const up = 0.5 + r() * (0.7 + Math.min(f.h, 30) * 0.07), period = 0.65 + r() * 0.6;
        const oa = r() * Math.PI * 2, out = 0.3 + r() * 0.9;
        for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          B.vert({ position: [x, f.pool.y + 0.05, z], aPuff: [size, -up, r(), period], aPuff2: [cx, cy, Math.cos(oa) * out + f.dx * 0.5, Math.sin(oa) * out + f.dz * 0.5] });
        }
        const b = B.n - 4;
        B.index.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    }
  }
  if (!B.n) return null;
  const g = B.geometry();
  // (the quads are opened out in the shader: bounds big enough for that)
  g.boundingSphere.radius += 30;
  return g;
}

/**
 * The rock behind each fall: a face round the head of its pool, up to the ledge the stream crosses to the lip,
 * with a notch the water runs in; at its ends and at its back it sinks under the island's own ground. Made as a
 * field of heights over (angle round the pool, distance out from its middle), so it cannot fold.
 */
function rockShape(plan) {
  const { isle } = plan;
  const B = builder({ position: 3, aWet: 2 });
  for (const s of plan.streams) {
    for (const f of s.falls) {
      const b = f.pool, L = s.pts[f.a];
      const ux = b.ux, uz = b.uz, vx = -uz, vz = ux;
      const rw = b.rw, bed = b.bed, P0 = -(b.tN + 0.55), P1 = b.tP + 0.55;
      const lift = b.top - b.bed;
      // the stream's path over the ledge, for the notch
      const path = b.path;
      const lat = (x, z) => {
        let best = Infinity;
        for (let i = 0; i + 1 < path.length; i++) {
          const A = path[i], C = path[i + 1], dx = C.x - A.x, dz = C.z - A.z, l2 = dx * dx + dz * dz || 1;
          const t = Math.min(1, Math.max(0, ((x - A.x) * dx + (z - A.z) * dz) / l2));
          best = Math.min(best, Math.hypot(x - A.x - dx * t, z - A.z - dz * t));
        }
        return best;
      };
      const nf = Math.max(3, Math.min(18, Math.round(lift / 1.4)));
      const rr = rng(Math.round(b.x * 7 + b.z * 3));
      const jit = Array.from({ length: nf + 2 }, () => rr());
      // rings: [distance out from the face line, what decides its height]
      const rings = [[-1.1, 'under'], [-0.5, 'toe']];
      for (let j = 1; j <= nf; j++) rings.push([-0.45 + 0.5 * (j / (nf + 1)) + (jit[j] - 0.5) * 0.12, 'face', j / (nf + 1)]);
      rings.push([0.12, 'top'], [0.8, 'top'], [2.0, 'top'], [3.6, 'top'], [b.back - 0.4, 'top'], [b.back + 1.2, 'sink'], [b.back + 2.8, 'sink']);
      const brink = rings.findIndex((q) => q[1] === 'top');
      const cols = Math.max(20, Math.round((P1 - P0) * (rw + b.r) * 0.75));
      // the rock's top (streams-plan.js rockTopAt: the swimmer stands on the same)
      const topAt = (x, z, g) => rockTopAt(isle, b, x, z, g);
      const grid = [];
      for (let c = 0; c <= cols; c++) {
        const phi = P0 + ((P1 - P0) * c) / cols, cp = Math.cos(phi), sp = Math.sin(phi);
        const wob = faceWob(b, phi);
        const end = phi >= 0 ? smooth(b.tP - 0.12, P1, phi) : smooth(b.tN - 0.12, -P0, -phi);
        const rf = faceRadius(b, phi);
        const at = (rho) => [b.x + (ux * cp + vx * sp) * rho, b.z + (uz * cp + vz * sp) * rho];
        // how high the face stands here: up to the rock's top just behind it
        const [bx0, bz0] = at(rf + rings[brink][0] + wob);
        const faceTop = Math.max(bed + 0.3, topAt(bx0, bz0, heightAt(bx0, bz0, isle)));
        const row = [];
        let lastRho = -Infinity;
        for (const [dr, kind, fr] of rings) {
          let rho = rf + dr + (kind === 'top' || kind === 'sink' ? wob * 0.5 : wob);
          if (kind === 'top' && dr < 0.5) rho = rf + dr + wob;
          rho = Math.max(rho, lastRho + 0.03);
          lastRho = rho;
          const [x, z] = at(rho);
          const g = heightAt(x, z, isle);
          let y;
          if (kind === 'under') y = bed - 0.8;
          else if (kind === 'toe') y = bed + 0.1;
          else if (kind === 'face') y = bed + 0.1 + (faceTop - 0.1 - bed) * fr;
          else if (kind === 'top') y = topAt(x, z, g);
          else y = g - (dr > b.back + 2 ? 0.9 : 0.45);
          // at its ends it sinks under the ground
          y = lerp(y, Math.min(y, g - 0.6), end);
          const notch = smooth(L.hw * 0.7, L.hw + 1.3, lat(x, z));
          const spray = Math.max(1 - smooth(0.5, 2.5, Math.abs(phi) * rw - L.hw), 1 - smooth(b.y + 0.5, b.y + 2 + f.h * 0.25, y));
          const wet = Math.max(spray, 1 - notch, 0.15);
          row.push(B.vert({ position: [x, y, z], aWet: [wet, Math.max(0, y - b.y)] }));
        }
        grid.push(row);
      }
      // (angle up across the columns, distance out along the rings: the top faces up, the face the pool)
      for (let c = 0; c < cols; c++) for (let k = 0; k + 1 < rings.length; k++) {
        const a = grid[c][k], d = grid[c + 1][k], e = grid[c][k + 1], g2 = grid[c + 1][k + 1];
        B.index.push(a, d, e, e, d, g2);
      }
    }
  }
  if (!B.n) return null;
  const g = B.geometry();
  g.computeVertexNormals();
  return g;
}

/** A stone: a ball, knocked about. */
function stoneGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + 0.16 * Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.3 - v.x) + 0.07 * Math.sin(v.y * 7.3 + v.z * 5.1);
    v.multiplyScalar(n);
    // flatter underneath, as stones lie
    if (v.y < 0) v.y *= 0.7;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // (welded, so its normals are smooth: the faces of the ball share their corners)
  const key = new Map(), pos = [], index = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    let v = key.get(k);
    if (v === undefined) { v = pos.length / 3; key.set(k, v); pos.push(p.getX(i), p.getY(i), p.getZ(i)); }
    index.push(v);
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  m.setIndex(index);
  m.computeVertexNormals();
  return m;
}

/**
 * The stones of an island's streams: along the edges and in the beds, thicker in the rapids, round the rims of
 * the pools and fallen from the faces into them. Each as [x, y, z, sx, sy, sz, yaw, water level, spray].
 */
function stonesOf(plan) {
  const { isle } = plan;
  const r = rng(Math.round(isle.x * 31 + isle.z * 17 + 5));
  const out = [];
  const feet = [];
  for (const s of plan.streams) for (const f of s.falls) feet.push({ x: f.foot.x, z: f.foot.z, w: f.width * 0.6 + 0.8, y: f.pool.y, h: f.h, b: f.pool, f });
  const clearOfFalls = (x, z) => feet.every((q) => Math.hypot(x - q.x, z - q.z) > q.w + 0.6);
  const put = (x, z, s, water, spray, sink = 0.4) => {
    if (!clearOfFalls(x, z)) return;
    const g = heightAt(x, z, isle);
    out.push([x, g + s * (0.55 - sink), z, s * (0.8 + r() * 0.5), s * (0.55 + r() * 0.35), s * (0.8 + r() * 0.5), r() * 6.28, water, spray]);
  };
  for (const s of plan.streams) {
    const P = s.pts;
    for (let i = 2; i < P.length - 1; i++) {
      const p = P[i];
      if (p.k < 4 || p.pool > 0.05) continue;
      const rapids = smooth(0.08, 0.45, p.slope);
      const want = 0.12 + 0.9 * rapids;
      if (r() > want) continue;
      const ext = (p.extL + p.extR) / 2;
      const side = r() < 0.5 ? -1 : 1;
      // mostly at the edges, half in the water; in rapids, out in the run too
      const midstream = r() < 0.25 + 0.4 * rapids;
      const u = midstream ? (r() - 0.5) * ext * 1.2 : side * ext * (0.75 + r() * 0.55);
      const x = p.x + p.dz * u, z = p.z - p.dx * u;
      const size = (0.18 + r() * r() * 0.55) * (1 + rapids * 0.8) * (midstream ? 0.9 : 1.1);
      put(x, z, size, p.y, 0);
    }
    // round the pools: the rim, and blocks fallen from the face
    for (const f of s.falls) {
      const b = f.pool;
      const n = Math.round(4 + b.r * 1.1);
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2, d = b.r * (0.85 + r() * 0.35);
        const x = b.x + Math.cos(a) * d, z = b.z + Math.sin(a) * d;
        // (not where the face stands round the head of the pool)
        const th = Math.atan2(Math.sin(a) * b.ux - Math.cos(a) * b.uz, Math.cos(a) * b.ux + Math.sin(a) * b.uz);
        if (Math.abs(th) < (th >= 0 ? b.tP : b.tN) + 0.3 && d > faceRadius(b, th) - 1) continue;
        put(x, z, 0.3 + r() * r() * (0.5 + f.h * 0.03), b.y, 0.5);
      }
      const big = Math.round(1 + Math.min(4, f.h / 8));
      for (let k = 0; k < big; k++) {
        const a = (r() - 0.5) * 2.2, d = faceRadius(b, a) - 1.2 - r() * 1.5;
        const ca = Math.cos(a), sa = Math.sin(a);
        const x = b.x + (b.ux * ca - b.uz * sa) * d, z = b.z + (b.uz * ca + b.ux * sa) * d;
        put(x, z, 0.6 + r() * (0.4 + f.h * 0.025), b.y, 1, 0.45);
      }
    }
  }
  for (const p of plan.ponds) {
    const n = Math.round(3 + p.r);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, d = p.r * (0.9 + r() * 0.4);
      put(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, 0.2 + r() * 0.35, p.y, 0);
    }
  }
  return out;
}

// --------------------------------------------------------------------------------------------- materials

const flowTex = (q) => texture(detailSlopeTexture(), q).rg.mul(2).sub(1);

/**
 * The water's surface. `depth` (quality.water >= 1): its edge and how deep it looks from the depth already drawn;
 * otherwise from the depth worked out where each vertex was made.
 */
function waterMaterial(depth) {
  const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.06, metalness: 0 });
  m.name = 'stream-water';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  m.ior = 1.333;
  const aFlow = attribute('aFlow', 'vec4'), aRun = attribute('aRun', 'vec4'), aBed = attribute('aBed', 'vec4'), aLand = attribute('aLand', 'vec4');
  const detail = detailTexture();
  const wN = property('vec3', 'wN'), wA = property('float', 'wA'), wE = property('vec3', 'wE'), wS = property('float', 'wS'), wR = property('float', 'wR');
  m.colorNode = Fn(() => {
    const P = positionWorld;
    const toP = P.sub(cameraPosition), dist = length(toP), I = toP.div(max(dist, 1e-3)), V = I.negate();
    const t = uniforms.time;
    const dir = normalize(aFlow.xy.add(vec2(1e-4, 0))), side = vec2(dir.y, dir.x.negate());
    const speed = aFlow.z, white = aFlow.w, pool = clamp(aBed.z, 0, 1), film = aRun.w;
    // carried along: the ripples are where the water that made them has got to
    const along = aRun.x.sub(t).mul(0.9), u = aRun.y;
    const fade = float(1).sub(smoothstep(25, 110, dist));
    const s1 = flowTex(vec2(along.div(4.2), u.div(3.1))), s2 = flowTex(vec2(along.div(1.35).add(0.31), u.div(1.05).add(0.17)));
    const loc = s1.mul(0.55).add(s2.mul(0.45));
    // (a run spread thin over the sand is all ripple)
    const chop = float(0.1).add(smoothstep(0.5, 2.8, speed).mul(0.42)).add(white.mul(0.3)).add(film.mul(0.25));
    const flowS = dir.mul(loc.x).add(side.mul(loc.y)).mul(chop);
    // slack water: the wind's ripples, slow
    const calm = flowTex(P.xz.div(3.3).add(vec2(t.mul(0.011), t.mul(0.008)))).mul(0.6).add(flowTex(P.xz.div(0.95).add(vec2(t.mul(-0.019), t.mul(0.014)))).mul(0.4))
      .mul(float(0.045).add(min(W.windSpeed.div(9), 1).mul(0.03)));
    const s = mix(flowS, calm, pool).add(flowTex(P.xz.div(0.32).add(vec2(t.mul(0.35), t.mul(-0.27)))).mul(W.rain.mul(0.13))).toVar();
    // rings running out from where a fall comes down
    const toL = P.xz.sub(aLand.xy), dL = length(toL).max(0.05), Hf = aLand.z;
    const onFoot = smoothstep(0.5, 2, Hf);
    // (no neat rings: the water is beaten up where it lands, and what gets away is broken swell, pushed outward)
    const outL = toL.div(dL), reachL = aLand.w.mul(0.5).add(Hf.mul(0.1)).add(1.2);
    const wob = flowTex(P.xz.div(2.3).sub(outL.mul(t.mul(0.16)))).x;
    const ring = sin(dL.mul(3.6).sub(t.mul(6.2)).add(wob.mul(5.5))).mul(exp(dL.div(reachL).negate())).mul(onFoot).mul(0.2);
    const beat = flowTex(P.xz.div(0.55).sub(outL.mul(t.mul(0.5)))).add(flowTex(P.xz.div(1.4).add(vec2(t.mul(0.21), t.mul(-0.17)))))
      .mul(exp(dL.div(reachL.mul(0.6)).negate())).mul(onFoot).mul(0.55);
    s.addAssign(outL.mul(ring).add(beat));
    const n = normalize(vec3(s.x.mul(fade).negate(), 1, s.y.mul(fade).negate()));
    wN.assign(n);

    // how much water the eye looks through, and how deep it is under this point
    let through, deepHere;
    if (depth) {
      const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(screenUV).x, cameraNear, cameraFar);
      through = positionView.z.sub(sceneZ).max(0).mul(dist.div(positionView.z.negate().max(0.05)));
      deepHere = through.mul(max(I.y.negate(), 0.03));
    } else {
      deepHere = aBed.x.max(0);
      through = deepHere.div(max(I.y.negate(), 0.08));
    }
    // (a film over the sand is thinner than the depth drawn can tell at any distance: there, what was measured
    // where it was laid)
    if (depth) {
      // (and so wherever the water lies within a hand's breadth of the ground: a backwater level with the sand)
      const laid = aBed.x.max(0), thin = max(film, float(1).sub(smoothstep(0.04, 0.14, aBed.x)));
      deepHere = mix(deepHere, laid, thin);
      through = mix(through, laid.div(max(I.y.negate(), 0.08)), thin);
    }
    const cosV = max(dot(V, n), 0.02);
    const F = float(0.02).add(pow(float(1).sub(cosV), 5).mul(0.98));
    const murk = float(0.3).add(W.rain.mul(0.45)).add(white.mul(0.9)).mul(float(1).sub(film.mul(0.6)));
    const T = exp(through.add(deepHere).mul(murk).negate());
    const deep = smoothstep(0.5, 2.8, deepHere);
    const body = mix(color('#2e6e58'), color('#0d4a55'), deep).mul(0.42);

    // white water: patches carried down the rapids, streaks in the quick water, a boil where a fall comes in
    // (the streaks wander across the run as the boils push them about: never ruled straight)
    const a2 = along.div(2.1), patch = texture(detail, vec2(a2, u.div(1.6))).b, streak = texture(detail, vec2(along.div(7), u.add(patch.sub(0.5).mul(0.9)).div(0.33))).b;
    // (never a sheet: foam is drawn out along the flow, bubbles and holes and all, and thins at its edges)
    const bubbles = texture(detail, vec2(a2.mul(3.1), u.div(0.5))).a, drawn = texture(detail, vec2(along.div(4.5), u.div(0.55)).add(0.37)).b;
    // where it is not solid white, foam lies in a lace: bubbles gathered along the edges of the boils
    const lace = smoothstep(0.3, 0.52, texture(detail, vec2(along.div(1.15), u.div(0.75)).add(0.21)).g);
    const cover = white.mul(0.95).sub(0.42).add(patch.sub(0.5).mul(1.1)).add(drawn.sub(0.5).mul(0.8));
    const heavy = smoothstep(0.0, 0.42, cover);
    const rough = heavy.mul(mix(lace, float(1), heavy.mul(heavy).mul(0.75))).mul(bubbles.mul(0.4).add(0.6)).mul(0.9).mul(smoothstep(0.02, 0.15, white));
    const lines = smoothstep(0.66, 0.8, streak).mul(smoothstep(0.9, 2.6, speed)).mul(lace.mul(0.5).add(0.5)).mul(0.22).mul(float(1).sub(pool));
    // Where the fall lands: a white boil, solid at the middle; round it foam thrown outward in rafts that break
    // into lace as they go and are gone a few metres on. (Carried outward in two takes that hand over to one
    // another, so it travels for ever without the pattern ever being drawn out.)
    const boilR = aLand.w.mul(0.42).add(Hf.mul(0.045)).add(0.7);
    const core = exp(dL.div(boilR).negate()).mul(onFoot);
    const ph = t.mul(0.3), p1 = fract(ph), p2 = fract(ph.add(0.5));
    const raft = (p, o) => texture(detail, P.xz.div(5.5).sub(outL.mul(p.mul(0.5))).add(o));
    const r1 = raft(p1, 0), r2 = raft(p2, 0.43), wgt = abs(p1.mul(2).sub(1));
    const rafts = mix(r1.b, r2.b, wgt), froth = mix(r1.a, r2.a, wgt);
    const thrown = smoothstep(float(0.78).sub(core.mul(1.25)), float(0.98).sub(core.mul(1.1)), rafts.add(froth.sub(0.5).mul(0.35)));
    const boil = max(smoothstep(0.42, 0.75, core.add(froth.sub(0.5).mul(0.25))), thrown.mul(smoothstep(0.02, 0.12, core)));
    // (a film over the sand only frets into a line of froth along its edges)
    const fret = smoothstep(0.5, 0.85, abs(aRun.z)).mul(lace).mul(film).mul(0.12);
    const foam = clamp(max(max(rough, lines), boil).mul(float(1).sub(film.mul(0.6))).max(fret).mul(fade.mul(0.6).add(0.4)), 0, 1);

    // what the surface mirrors: the sky where it is open, the green of the banks and the trees where it is not
    const R = reflect(I, n);
    const sky = skyColorLevel(normalize(vec3(R.x, R.y.abs().max(0.02), R.z)));
    // (out in the open the trees it mirrors stand in the sun)
    const trees = float(1).sub(aBed.y).div(0.6).clamp(0, 1);
    const banks = mix(vec3(0.075, 0.1, 0.05), vec3(0.032, 0.048, 0.024), trees).mul(W.skyLight.mul(0.8).add(0.2)).mul(float(1).sub(W.night.mul(0.9)));
    // the sky over the skyline of the banks, the hills and the trees; and straight up, even in the woods, the gap
    // the stream keeps open in the canopy
    const skyline = max(aBed.w, trees.mul(0.7));
    // (and looking along the stream the eye meets the sky down the lane it keeps open: the silver of a stream seen
    // ahead through the trees)
    const lane = pow(abs(dot(normalize(R.xz.add(vec2(1e-4, 0))), dir)), 3).mul(float(1).sub(pool));
    const laneLine = skyline.mul(0.3);
    const seen = max(max(smoothstep(skyline.sub(0.1), skyline.add(0.15), R.y), smoothstep(0.7, 0.98, R.y).mul(0.55)),
      smoothstep(laneLine.sub(0.04), laneLine.add(0.14), R.y).mul(lane).mul(0.8));
    const refl = mix(banks, sky, seen.add(0.04).min(1));

    const a0 = float(1).sub(T.mul(float(1).sub(F)));
    const A0 = a0.mul(float(1).sub(foam)).add(foam).max(1e-3);
    // over the sand: water too thin to have a colour of its own, but the sand under it and beside it is wet and
    // dark, in a band that frays at its edges; and it runs in braids drawn out along the flow, wet sand between
    const ragged = texture(detail, P.xz.mul(0.7)).b.sub(0.5), ragged2 = texture(detail, P.xz.mul(0.13).add(0.3)).b.sub(0.5);
    const band = float(1).sub(smoothstep(0.3, 1.0, abs(aRun.z).add(ragged.mul(0.3)).add(ragged2.mul(0.55))));
    const braid = smoothstep(0.38, 0.6, texture(detail, vec2(aRun.x.div(11), u.div(2.6)).add(0.6)).b.add(float(1).sub(abs(aRun.z)).mul(0.22)));
    const damp = film.mul(band).mul(braid.mul(0.22).add(0.46));
    const A = A0.add(damp.mul(float(1).sub(A0)));
    const foamAlb = vec3(0.74, 0.78, 0.78), wetSand = vec3(0.3, 0.245, 0.17);
    const albedo = body.mul(float(1).sub(F)).mul(float(1).sub(T)).mul(float(1).sub(foam)).add(foamAlb.mul(foam)).add(wetSand.mul(damp).mul(float(1).sub(A0))).div(A);
    // (between the braids the wet sand only shines dully)
    const run = mix(float(1), braid.mul(0.6).add(0.06), max(film, float(1).sub(smoothstep(0.02, 0.1, deepHere))));
    wE.assign(refl.mul(F).mul(float(1).sub(foam)).mul(run).div(A));
    wS.assign(float(1).sub(foam).mul(run).div(A).min(14));
    wR.assign(mix(mix(float(0.05).add(W.rain.mul(0.12)), float(0.3), film.mul(float(1).sub(braid))), float(0.85), foam));
    // the edge: thin to nothing where the ground comes up to the surface (on the sand, at the band's own edge)
    const edge = mix(smoothstep(0.0, 0.05, deepHere), smoothstep(0.0, 0.25, band), film);
    wA.assign(A.mul(edge));
    return albedo;
  })();
  m.opacityNode = wA;
  m.emissiveNode = Fn(() => wE.add(nightEye(vec3(0.05, 0.08, 0.07)).mul(wA.min(1))))();
  m.specularIntensityNode = wS;
  m.roughnessNode = wR;
  m.normalNode = toViewNormal(wN);
  m.outputNode = Fn(() => vec4(airHaze(output.rgb, length(positionWorld.sub(cameraPosition))), output.a))();
  return m;
}

/** The falling sheets: glassy and green at the lip, then white, streaked, torn at the edges and further down. */
function fallMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, side: THREE.DoubleSide });
  m.name = 'stream-fall';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  const aFall = attribute('aFall', 'vec4'), aFall2 = attribute('aFall2', 'vec4');
  const detail = detailTexture();
  const fA = property('float', 'fA'), fR = property('float', 'fR');
  m.colorNode = Fn(() => {
    const P = positionWorld, t = uniforms.time;
    const across = aFall.x, fr = aFall.y, layer = aFall.z, H = aFall.w, seed = aFall2.x, half = aFall2.y;
    const x = across.mul(half).add(seed);
    // The pattern is carried by the water itself: laid out over (metres across, seconds since the water left the
    // lip), so it moves as the water does, slowly off the lip and drawn out long as it gathers speed. Falling
    // water is masses, not lines: heavy clumps that come down with torn tails, thinner water between them, and
    // only then the fine grain of the spray.
    const tau = fr.mul(sqrt(H.add(0.25).mul(2 / GRAV))), tt = tau.sub(t).sub(layer.mul(0.23));
    const clump = texture(detail, vec2(x.div(2.4), tt.mul(0.95))).b;
    const mass = texture(detail, vec2(x.div(6).add(0.37), tt.mul(0.4).add(0.5))).b;
    const strand = texture(detail, vec2(x.div(0.85).add(layer.mul(0.37)), tt.mul(0.5).add(0.21))).b;
    const grain = texture(detail, vec2(x.div(0.7), tt.mul(1.7))).a;
    // glassy and whole over the lip, then breaking up
    const glassy = float(1).sub(smoothstep(0.0, mix(float(0.3), float(0.1), smoothstep(5, 25, H)), fr));
    const broken = float(1).sub(glassy);
    const body = clump.mul(0.46).add(mass.mul(0.3)).add(strand.mul(0.24));
    // (lower down more of it is spray: softer, wider, less of it solid)
    const dense = smoothstep(mix(float(0.4), float(0.45), fr), mix(float(0.55), float(0.62), fr), body.add(grain.sub(0.5).mul(0.1)));
    // thick in the middle, feathering to a ragged edge that wanders as the clumps go by
    const edge = float(1).sub(smoothstep(mix(float(0.55), float(0.3), fr).add(body.sub(0.5).mul(0.9)), 1.0, abs(across)));
    const core = mix(float(0.5).add(strand.mul(0.3)), dense.mul(0.74).add(0.2), broken);
    const veil = dense.mul(0.34).mul(smoothstep(0.05, 0.3, fr));
    // (it goes on into the pool: only its last hand's breadth is let go, in the boil)
    const foot = smoothstep(0.0, 0.25, P.y.sub(aFall2.w));
    fA.assign(mix(core, veil, layer).mul(edge).mul(foot).mul(smoothstep(0.0, 0.03, fr.add(0.01))));
    fR.assign(mix(float(0.12), float(0.75), broken));
    // white where it is thick, blue-grey where the light comes through thin water
    const white = mix(vec3(0.5, 0.63, 0.7), vec3(0.93, 0.96, 0.98), dense.mul(0.85).add(grain.mul(0.15)));
    return mix(vec3(0.3, 0.5, 0.46), white, broken);
  })();
  m.opacityNode = fA;
  m.roughnessNode = fR;
  // light coming through the sheet: the sky's, and the sun's when you look toward it through the fall
  m.emissiveNode = Fn(() => {
    const I = normalize(positionWorld.sub(cameraPosition));
    const behind = pow(max(dot(I, uniforms.sunDir), 0), 6).mul(W.sunVis).mul(0.25);
    return vec3(0.85, 0.92, 0.95).mul(uniforms.airSkyFill.mul(Math.PI * 0.16).add(uniforms.sunLight.mul(behind))).add(nightEye(vec3(0.6)));
  })();
  m.outputNode = Fn(() => vec4(airHaze(output.rgb, length(positionWorld.sub(cameraPosition))), output.a))();
  return m;
}

/** Spray off the foot of a fall: soft puffs that rise, spread and thin away, turned to the eye. */
function mistMaterial(depth) {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'stream-mist';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  const aPuff = attribute('aPuff', 'vec4'), aPuff2 = attribute('aPuff2', 'vec4');
  const detail = detailTexture();
  const life = fract(uniforms.time.div(aPuff.w).add(aPuff.z));
  const thrownUp = step(aPuff.y, 0);
  m.positionNode = Fn(() => {
    const size = aPuff.x.mul(life.mul(mix(float(0.9), float(1.3), thrownUp)).add(0.5));
    // (spray drifts up and away; a splash goes up and comes down)
    const lift = mix(aPuff.y.mul(life), aPuff.y.negate().mul(4).mul(life).mul(float(1).sub(life)), thrownUp);
    const centre = positionLocal.add(vec3(aPuff2.z.mul(life).mul(1.5), lift, aPuff2.w.mul(life).mul(1.5)));
    const toEye = normalize(cameraPosition.sub(centre));
    const right = normalize(cross(vec3(0, 1, 0), toEye));
    const up = cross(toEye, right);
    return centre.add(right.mul(aPuff2.x.mul(size))).add(up.mul(aPuff2.y.mul(size)));
  })();
  const uv = vec2(aPuff2.x, aPuff2.y);
  m.colorNode = Fn(() => {
    const I = normalize(positionWorld.sub(cameraPosition));
    const toward = pow(max(dot(I, uniforms.sunDir), 0), 3);
    const lit = uniforms.sunLight.mul(W.sunVis).mul(toward.mul(0.35).add(0.08)).add(uniforms.airSkyFill.mul(Math.PI * 1.15));
    return vec3(0.92, 0.95, 0.97).mul(lit).add(nightEye(vec3(0.5)));
  })();
  m.opacityNode = Fn(() => {
    const r = length(uv);
    // (soft: a puff is one or two billows across, never a mottle of smoke)
    const n = texture(detail, uv.mul(0.07).add(aPuff.z.mul(0.37)).add(vec2(uniforms.time.mul(0.004), life.mul(0.03)))).b;
    const wisp = texture(detail, uv.mul(0.16).add(aPuff.z.mul(0.71)).sub(vec2(0, life.mul(0.06)))).b;
    const drift = smoothstep(1.0, 0.1, r.add(n.sub(0.5).mul(0.7))).mul(wisp.mul(0.6).add(0.55).min(1))
      .mul(smoothstep(0, 0.25, life)).mul(smoothstep(1, 0.45, life)).mul(0.17);
    // a splash is drops and torn water: broken, bright, quick
    const drops = texture(detail, uv.mul(0.55).add(aPuff.z.mul(1.7)).add(vec2(0, life.mul(0.25)))).a;
    const torn = smoothstep(1.0, 0.15, r.add(n.sub(0.5).mul(0.8))).mul(smoothstep(float(0.3).add(life.mul(0.35)), float(0.62).add(life.mul(0.3)), drops.mul(0.6).add(wisp.mul(0.4))).mul(0.6).add(0.25))
      .mul(smoothstep(0, 0.08, life)).mul(smoothstep(1, 0.55, life)).mul(0.4);
    let a = mix(drift, torn, thrownUp);
    if (depth) {
      const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(screenUV).x, cameraNear, cameraFar);
      a = a.mul(smoothstep(0, 1.2, positionView.z.sub(sceneZ)));
    }
    return a.mul(smoothstep(0.5, 2.5, length(positionWorld.sub(cameraPosition))));
  })();
  m.outputNode = Fn(() => vec4(airHaze(output.rgb, length(positionWorld.sub(cameraPosition))), output.a))();
  return m;
}

/**
 * The rock of the falls and the stones of the beds: the island's own rock (cliffs.js), dark and glossy where it is
 * wet, slimed green-black just over the water. `wet` gives (wetness, height over the water) for a point.
 */
function wetRockMaterial(wetOf) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  m.name = 'stream-rock';
  m.fog = false;
  const detail = detailTexture();
  const rW = property('float', 'rW');
  m.colorNode = Fn(() => {
    const wp = positionWorld, n0 = normalWorldGeometry;
    const [wet0, over] = wetOf();
    const c = rockLook(wp, n0).toVar();
    const blot = texture(detail, wp.xz.mul(0.6).add(wp.y.mul(0.3))).b;
    // splashed just over the water, and wherever the spray reaches
    const splash = float(1).sub(smoothstep(0.05, 0.45, over.add(blot.sub(0.5).mul(0.3))));
    const wet = clamp(max(wet0, splash).add(W.wet.mul(0.5)), 0, 1);
    rW.assign(wet);
    // slime and moss in a band over the water, and in the wettest of the spray
    const slime = splash.mul(smoothstep(0.35, 0.6, blot)).mul(0.75).add(wet0.mul(smoothstep(0.55, 0.75, blot)).mul(0.4));
    c.assign(mix(c, mix(color('#1d2414'), color('#3c4a1d'), texture(detail, wp.xz.mul(2.1).add(wp.y)).a), slime.min(1)));
    return c.mul(mix(float(1), float(0.5), wet));
  })();
  m.roughnessNode = Fn(() => mix(float(0.88), float(0.32), rW))();
  m.normalNode = toViewNormal(rockLook(positionWorld, normalWorldGeometry, { normal: true }));
  m.emissiveNode = Fn(() => nightEye(vec3(0.3, 0.3, 0.28)))();
  m.outputNode = Fn(() => vec4(airHaze(output.rgb, length(positionWorld.sub(cameraPosition))), output.a))();
  return m;
}

// ---------------------------------------------------------------------------------------- the wet ground

const grounds = new Map();
/**
 * The ground's share of the water (island.js): a texture of how wet the ground is and where the bed is, and
 * what that does to the ground's colour, or null for an island with no fresh water.
 */
export function groundOf(isle) {
  if (grounds.has(isle.id)) return grounds.get(isle.id);
  const plan = planOf(isle);
  if (!plan) { grounds.set(isle.id, null); return null; }
  const Wg = plan.wet, N = Wg.nx * Wg.nz;
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) { data[i * 4] = Wg.wet[i]; data[i * 4 + 1] = Wg.bed[i]; data[i * 4 + 3] = 255; }
  const tex = new THREE.DataTexture(data, Wg.nx, Wg.nz, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const origin = uniform(new THREE.Vector2(Wg.x0 - 0.5, Wg.z0 - 0.5)), size = uniform(new THREE.Vector2(Wg.nx, Wg.nz));
  const detail = detailTexture();
  const out = {
    /** vec2(wet, bed) at a world point (0 outside). */
    at: (xz) => {
      const uv = xz.sub(origin).div(size);
      const inside = smoothstep(0, 0.002, min(min(uv.x, uv.y), min(float(1).sub(uv.x), float(1).sub(uv.y))));
      return texture(tex, uv).rg.mul(inside);
    },
    /**
     * The ground's colour c at wp made wet: darker banks, and in the bed water-worn stones and gravel. inland:
     * 0 on the sand (where wet only darkens it, warmer), 1 in under the trees.
     */
    shade: (c, wp, wb, inland = float(1)) => {
      // (the detail texture has 23 cells to a repeat: stones of a hand's breadth and a fist's)
      const cells = texture(detail, wp.xz.mul(0.4)).g, cells2 = texture(detail, wp.xz.mul(0.93).add(0.3)).g;
      const tone = texture(detail, wp.xz.mul(0.9)).b, grit = texture(detail, wp.xz.mul(6.1)).a, patch = texture(detail, wp.xz.mul(0.21)).b;
      // water-worn stones, each its own shade, in gravel and silt; a skin of brown and green algae on all of it,
      // and bars of paler gravel
      const stones = mix(mix(color('#776850'), color('#968563'), tone), color('#4f4a3e'), smoothstep(0.55, 0.8, grit));
      const pebble = smoothstep(0.62, 0.28, min(cells, cells2.add(0.12)));
      const gravel = mix(color('#5a4a31'), color('#7b6746'), grit);
      const bedC = mix(mix(gravel, stones, pebble), mix(color('#3c4223'), color('#584c29'), tone), smoothstep(0.4, 0.75, patch).mul(0.5))
        .mul(mix(float(0.4), float(0.6), smoothstep(0.35, 0.7, texture(detail, wp.xz.mul(0.083).add(0.4)).b))).toVar();
      // and the sun's net of light on it, through the moving surface
      const t = uniforms.time;
      const k1 = texture(detail, wp.xz.mul(0.85).add(vec2(t.mul(0.031), t.mul(0.019)))).g, k2 = texture(detail, wp.xz.mul(1.27).add(vec2(t.mul(-0.022), t.mul(0.034)))).g;
      bedC.mulAssign(smoothstep(0.45, 0.7, k1).mul(smoothstep(0.45, 0.7, k2)).mul(W.sunVis).mul(0.9).add(1));
      // the banks: dark, and greener where they stay wet; wet sand only darker, and a little warmer
      const bank = c.mul(mix(float(1), float(0.6), wb.x)).toVar();
      bank.assign(mix(bank, bank.mul(vec3(0.85, 1.05, 0.8)), smoothstep(0.3, 0.8, wb.x).mul(0.5)));
      // (only damp: the dark of the wet sand goes down the beach with the water itself, see waterMaterial)
      const sand = c.mul(mix(vec3(1), vec3(0.9, 0.86, 0.8), wb.x));
      return mix(mix(sand, bank, inland), bedC, smoothstep(0.25, 0.75, wb.y));
    },
  };
  grounds.set(isle.id, out);
  return out;
}

// ------------------------------------------------------------------------------------------- the system

export function createStreams({ renderer, scene, quality = {} }) {
  const group = new THREE.Group();
  group.name = 'streams';
  const depth = (quality.water ?? 2) >= 1;
  const water = waterMaterial(depth);
  const fall = fallMaterial();
  const mist = mistMaterial(depth);
  const rock = wetRockMaterial(() => { const a = attribute('aWet', 'vec2'); return [a.x, a.y]; });
  const stoneMat = wetRockMaterial(() => {
    const a = attribute('iWater', 'vec2');
    return [a.y, positionWorld.y.sub(a.x)];
  });
  const stone = stoneGeometry();
  const shadows = (TIER.landShadow ?? 0) > 0;

  const isles = ISLANDS.map((isle) => ({ isle, plan: planOf(isle), state: 0, group: null, stones: [] })).filter((s) => s.plan);
  let pending = 0;

  function build(s) {
    const { plan, isle } = s;
    const g = new THREE.Group();
    g.name = `streams-${isle.id}`;
    const add = (geometry, material, order, name) => {
      if (!geometry) return null;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.renderOrder = order;
      mesh.matrixAutoUpdate = false;
      g.add(mesh);
      return mesh;
    };
    add(rockShape(plan), rock, 0, 'stream-rock');
    s.water = add(waterShape(plan), water, 6, 'stream-water');
    add(fallShape(plan), fall, 7, 'stream-fall');
    add(mistShape(plan), mist, 8, 'stream-mist');
    const list = stonesOf(plan);
    if (list.length) {
      const geo = stone.clone();
      const iw = new Float32Array(list.length * 2);
      list.forEach((o, i) => { iw[i * 2] = o[7]; iw[i * 2 + 1] = o[8]; });
      geo.setAttribute('iWater', new THREE.InstancedBufferAttribute(iw, 2));
      const mesh = new THREE.InstancedMesh(geo, stoneMat, list.length);
      mesh.name = 'stream-stones';
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
      list.forEach((o, i) => {
        m4.compose(p.set(o[0], o[1], o[2]), q.setFromEuler(e.set((o[6] % 1) * 0.3 - 0.15, o[6], 0)), sc.set(o[3], o[4], o[5]));
        mesh.setMatrixAt(i, m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
      g.add(mesh);
      for (const o of list) if (o[3] > 0.45) s.stones.push({ x: o[0], z: o[2], r: o[3] * 0.85 });
    }
    for (const m of g.children) {
      m.updateMatrix();
      m.castShadow = shadows && (m.name === 'stream-rock' || m.name === 'stream-stones');
      m.receiveShadow = shadows && m.name !== 'stream-mist';
    }
    s.group = g;
    g.visible = false;
    group.add(g);
    s.state = 1;
    pending++;
    return g;
  }

  return {
    group,
    /** How many islands' water is still having its shaders made (tests wait for 0). */
    get pending() { return pending; },
    groundOf,
    /** The big stones of the beds and the pools near a point, added to a list of things in your way. */
    blockersNear(x, z, radius, out) {
      for (const s of isles) {
        if (s.state !== 2 || !s.stones.length) continue;
        if (Math.hypot(x - s.isle.x, z - s.isle.z) > s.isle.reach + radius) continue;
        for (const b of s.stones) if (Math.abs(b.x - x) < radius + b.r && Math.abs(b.z - z) < radius + b.r) out.push(b);
      }
      return out;
    },
    update(dt, time, camera) {
      const cx = camera.position.x, cz = camera.position.z, above = camera.position.y > -1.6;
      // an island's water is made when you come within sight of it, the nearest first, one a frame; and shown
      // once its shaders are ready
      let next = null, best = Infinity;
      for (const s of isles) {
        const away = Math.hypot(cx - s.isle.x, cz - s.isle.z) - s.isle.reach;
        if (s.state === 0 && away < 700 && away < best) { best = away; next = s; }
        if (s.state === 2) s.group.visible = above && away < 380;
      }
      if (next) {
        const g = build(next);
        const saved = [];
        warm(renderer, g, camera, scene, {
          before: () => { saved.push(g.visible); g.visible = true; },
          after: () => { g.visible = saved.pop(); },
        }).then(() => { next.state = 2; pending--; });
      }
      if (shadows) for (const s of isles) if (s.water) s.water.receiveShadow = LAND_SHADOW.on;
    },
  };
}
