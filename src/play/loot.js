// Things to find and pick up: coconuts along the beaches, clams on the shallow sand, bottles on the tide line,
// salvage cases at the wrecks and the deep places and one on every island, and the radio mast at camp. Where
// each one lies comes from the archipelago's seed, so no two worlds hide them in the same places. Each kind is
// one instanced mesh: a few draw calls for all of it.
//   loot.items                 [{ id, kind, x, y, z, taken, site?, isle?, depth }]
//   loot.cases                 the salvage cases among them
//   loot.camp                  { x, y, z, yaw }: where a castaway wakes, by the radio mast
//   loot.nearest(p, reach)     the nearest thing not yet taken within reach of a point (or null)
//   loot.take(item) / loot.restore(ids) / loot.regrow(kind)
import * as THREE from 'three/webgpu';
import { smoothstep, vec3, fract } from 'three/tsl';
import { SEED } from '../core/config.js';
import { rng } from '../core/noise.js';
import { uniforms } from '../render/optics.js';
import { ISLANDS, floorAt } from '../world/archipelago.js';
import { FEATURES } from '../world/features.js';
import { beachWidth, coastline, placeAt, seaCliff } from '../world/isle-shape.js';
import { HOME } from '../world/layout.js';
import { CAVES } from '../world/caves-plan.js';
import { LANDMARKS } from '../world/landmarks-plan.js';

// ---------- small geometry kit: coloured parts merged into one geometry ----------
function part(geometry, colour, matrix = null, shade = null) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (matrix) g.applyMatrix4(matrix);
  const n = g.attributes.position.count, c = new Float32Array(n * 3), col = new THREE.Color(colour);
  for (let i = 0; i < n; i++) {
    const k = shade ? shade(g.attributes.position.getX(i), g.attributes.position.getY(i), g.attributes.position.getZ(i)) : 1;
    c[i * 3] = col.r * k; c[i * 3 + 1] = col.g * k; c[i * 3 + 2] = col.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function merge(parts) {
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    p.computeVertexNormals();
    pos.set(p.attributes.position.array, o); nor.set(p.attributes.normal.array, o); col.set(p.attributes.color.array, o);
    o += p.attributes.position.count * 3;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

function coconut() {
  // a fallen nut in its husk: three-sided, a little pointed, fibrous brown going green-grey
  const g = new THREE.IcosahedronGeometry(0.15, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
    const k = 1 + 0.07 * Math.cos(a * 3) + (y > 0 ? 0.22 * (y / 0.15) ** 2 : 0.05 * (y / 0.15));
    p.setXYZ(i, x * k * 0.92, y * (1.18 + 0.1 * (y > 0 ? 1 : 0)) + 0.15, z * k * 0.92);
  }
  return merge([part(g, '#7a5a34', M(0, -0.02, 0, 0.5, 0, 1.2), (x, y, z) => 0.7 + 0.5 * hash(Math.round(x * 60), Math.round(y * 18), Math.round(z * 60)) + (y > 0.2 ? 0.15 : 0))]);
}

function clam() {
  // a fluted clam, gaping a little, the mantle between the valves bright enough to catch the eye
  const valve = (open, colour) => {
    const U = 22, V = 7, pos = [];
    const at = (iu, iv) => {
      const u = (iu / U - 0.5) * 2.5, v = iv / V, r = 0.2 * v * (1 - 0.1 * Math.cos(u * 9)) * (1 - 0.18 * Math.abs(u) / 1.25);
      const dome = Math.sin(v * Math.PI * 0.62) * 0.085 * (1 + 0.16 * Math.cos(u * 9) * v);
      return [Math.sin(u) * r, dome, Math.cos(u) * r - 0.06];
    };
    for (let iu = 0; iu < U; iu++) for (let iv = 0; iv < V; iv++) {
      const a = at(iu, iv), b = at(iu + 1, iv), c = at(iu + 1, iv + 1), d = at(iu, iv + 1);
      pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    return part(g, colour, M(0, 0.07, 0, open, 0, 0), (x, y, z) => 0.72 + 0.35 * hash(Math.round(Math.atan2(x, z + 0.06) * 9), 1, Math.round(Math.hypot(x, z) * 30)));
  };
  const mantle = new THREE.TorusGeometry(0.105, 0.026, 6, 20, Math.PI * 1.15);
  return merge([
    valve(-0.42, '#e9dcc6'),
    valve(-0.42, '#cdbfa6').applyMatrix4(M(0, 0.07, 0, Math.PI + 0.42 * 2 + 0.25, 0, 0)).translate(0, 0.02, -0.02),
    part(mantle, '#2f7df0', M(0, 0.095, 0.0, Math.PI / 2, 0, Math.PI * 0.925, 1, 1, 0.9), (x) => 0.8 + 0.5 * hash(Math.round(x * 90), 2, 3)),
  ]);
}

function bottle() {
  // a corked bottle on its side with a roll of paper in it
  const prof = [[0, 0], [0.042, 0], [0.046, 0.01], [0.046, 0.15], [0.04, 0.185], [0.017, 0.225], [0.016, 0.275], [0.02, 0.28], [0.02, 0.29], [0, 0.29]];
  const glass = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 14);
  const cork = new THREE.CylinderGeometry(0.014, 0.016, 0.035, 8);
  const note = new THREE.CylinderGeometry(0.022, 0.022, 0.12, 8);
  const lay = M(0, 0.046, 0, 0, 0, Math.PI / 2 - 0.12);
  return merge([
    part(glass, '#3f8f6c', lay, (x, y) => 0.75 + 0.5 * hash(Math.round(y * 40), 0, 0)),
    part(cork, '#b58a5a', lay.clone().multiply(M(0, 0.295, 0))),
    part(note, '#f2ead2', lay.clone().multiply(M(0, 0.085, 0))),
  ]);
}

function saltCase() {
  // a salvage case: a banded yellow box with rope handles and a strobe on the lid (the strobe is its own mesh)
  const box = new THREE.BoxGeometry(0.72, 0.4, 0.46, 4, 3, 3);
  const lid = new THREE.BoxGeometry(0.75, 0.07, 0.49, 2, 1, 2);
  const band = () => new THREE.BoxGeometry(0.06, 0.5, 0.5);
  const handle = () => new THREE.TorusGeometry(0.07, 0.014, 5, 10, Math.PI);
  const clasp = () => new THREE.BoxGeometry(0.07, 0.09, 0.02);
  const worn = (x, y, z) => 0.74 + 0.4 * hash(Math.round(x * 14), Math.round(y * 22), Math.round(z * 14)) - (y < 0.1 ? 0.18 : 0);
  return merge([
    part(box, '#e2a21c', M(0, 0.2, 0), worn),
    part(lid, '#efb528', M(0, 0.43, 0), worn),
    part(band(), '#2a2f35', M(-0.22, 0.235, 0)), part(band(), '#2a2f35', M(0.22, 0.235, 0)),
    part(handle(), '#d9d3c2', M(-0.37, 0.24, 0, 0, Math.PI / 2, 0)), part(handle(), '#d9d3c2', M(0.37, 0.24, 0, 0, -Math.PI / 2, 0)),
    part(clasp(), '#8a8f96', M(-0.22, 0.38, 0.245)), part(clasp(), '#8a8f96', M(0.22, 0.38, 0.245)),
    part(new THREE.CylinderGeometry(0.035, 0.045, 0.05, 8), '#2a2f35', M(0, 0.49, 0)),
  ]);
}

function radioMast() {
  // camp: a driftwood mast guyed with rope, a set in a case at its foot and a lamp at its head
  const wood = '#9c8566';
  const pole = new THREE.CylinderGeometry(0.035, 0.06, 4.2, 7, 5);
  const grain = (x, y, z) => 0.7 + 0.45 * hash(Math.round(x * 50), Math.round(y * 5), Math.round(z * 50));
  const parts = [
    part(pole, wood, M(0, 2.1, 0, 0, 0, 0.02), grain),
    part(new THREE.CylinderGeometry(0.02, 0.025, 1.3, 5), wood, M(0, 3.7, 0, 0, 0, Math.PI / 2), grain),
    part(new THREE.CylinderGeometry(0.008, 0.008, 2.4, 4), '#d8d2c0', M(0, 2.9, 0, 0, 0, 0)),
    part(new THREE.BoxGeometry(0.62, 0.36, 0.4, 3, 2, 2), '#4c5a4a', M(0.42, 0.18, 0.1, 0, 0.3, 0), grain),
    part(new THREE.BoxGeometry(0.5, 0.02, 0.3), '#1d2228', M(0.42, 0.37, 0.1, 0, 0.3, 0)),
    part(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 10), '#c8ccd0', M(0.3, 0.39, 0.06, 0, 0.3, 0)),
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 10), '#c8ccd0', M(0.52, 0.39, 0.15, 0, 0.3, 0)),
    part(new THREE.BoxGeometry(0.7, 0.03, 0.5), '#1e3a5c', M(-0.5, 0.42, 0.2, 0.5, 0.2, 0)),
    part(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 4), wood, M(-0.5, 0.2, 0.3)),
  ];
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.4, len = 4.1;
    parts.push(part(new THREE.CylinderGeometry(0.006, 0.006, len, 3), '#cfc8b4', M(Math.cos(a) * 1.0, 1.9, Math.sin(a) * 1.0, 0, -a, 0.52)));
    parts.push(part(new THREE.CylinderGeometry(0.02, 0.012, 0.3, 4), wood, M(Math.cos(a) * 2.02, 0.08, Math.sin(a) * 2.02, 0, -a, -0.5)));
  }
  // a ring of stones and charred wood: the fire the castaway kept
  for (let i = 0; i < 9; i++) {
    const a = i * 0.698, r = 0.34;
    parts.push(part(new THREE.IcosahedronGeometry(0.085 + 0.03 * hash(i, 1, 1), 1), '#8c8a84', M(1.6 + Math.cos(a) * r, 0.03, 1.1 + Math.sin(a) * r, i, i * 2, 0, 1, 0.7, 1), (x, y, z) => 0.7 + 0.4 * hash(Math.round(x * 30), Math.round(y * 30), Math.round(z * 30))));
  }
  for (let i = 0; i < 4; i++) parts.push(part(new THREE.CylinderGeometry(0.025, 0.03, 0.42, 5), '#221d19', M(1.6, 0.08, 1.1, 1.25, i * 0.8, 0)));
  return merge(parts);
}

// ---------- where everything lies ----------
function plan() {
  const r = rng((SEED ^ 0x51ab7) >>> 0);
  const items = [];
  const add = (kind, x, y, z, more = {}) => { items.push({ id: `${kind[0]}${items.length}`, kind, x, y, z, yaw: r() * 6.283, scale: 0.9 + r() * 0.25, taken: false, depth: Math.max(0, -y), ...more }); };
  const home = ISLANDS[0];
  for (const isle of ISLANDS) {
    const bank = isle.kind === 'sandbank';
    // coconuts: washed up along the top of the beach (a sandbank has only what the sea brought)
    const nuts = bank ? 2 : Math.round(5 + isle.r / 22);
    for (let i = 0, tries = 0; i < nuts && tries < 80; tries++) {
      const a = r() * 6.283;
      if (seaCliff(a, isle) > 0.3) continue;
      const w = beachWidth(a, isle), p = placeAt(a, w * (0.55 + r() * 0.5), isle);
      if (p.y < 0.35) continue;
      add('coconut', p.x, p.y, p.z, { isle: isle.id }); i++;
    }
    // bottles on the tide line: one or two an island, none at home (it has the camp)
    for (let i = 0, tries = 0; i < (isle === home ? 0 : bank ? 1 : 2) && tries < 40; tries++) {
      const a = r() * 6.283;
      if (seaCliff(a, isle) > 0.2) continue;
      const p = placeAt(a, 1.2 + r() * 2.2, isle);
      if (p.y < 0.12) continue;
      add('bottle', p.x, p.y, p.z, { isle: isle.id }); i++;
    }
    // clams on the shallow sand all round
    const clams = Math.round(6 + isle.r / 14);
    for (let i = 0, tries = 0; i < clams && tries < 200; tries++) {
      const a = r() * 6.283, d = coastline(a, isle) + 6 + r() * 70;
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d, y = floorAt(x, z);
      if (y > -1.4 || y < -11) continue;
      add('clam', x, y, z, { isle: isle.id }); i++;
    }
    // a case someone left above the tide on every island but home
    if (isle !== home) {
      for (let tries = 0; tries < 60; tries++) {
        const a = r() * 6.283;
        if (seaCliff(a, isle) > 0.2) continue;
        const p = placeAt(a, beachWidth(a, isle) * 0.8, isle);
        if (p.y < 0.5) continue;
        add('case', p.x, p.y, p.z, { isle: isle.id, site: null, land: true });
        break;
      }
    }
  }
  // a case at every wreck and deep place worth the dive: beside it, on the floor, where its strobe shows
  for (const f of FEATURES) {
    if (f.kind === 'boulders') continue;
    let best = null;
    for (let i = 0; i < 10; i++) {
      const a = r() * 6.283, d = f.r * (f.kind === 'wreck' ? 0.62 : 0.5) + 1.5;
      const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d, y = floorAt(x, z);
      // the flattest of a few tries, and not up on top of the thing itself
      const slope = Math.abs(floorAt(x + 1, z) - y) + Math.abs(floorAt(x, z + 1) - y) + Math.max(0, y - f.y - 3) * 0.5;
      if (!best || slope < best.slope) best = { x, y, z, slope };
    }
    add('case', best.x, best.y, best.z, { site: f.id, name: f.name, land: false });
  }
  // and one at the end of every cave and beside whatever stands inland: a reason to go all the way in, or up
  for (const c of CAVES) {
    const e = c.end ?? c;
    add('case', e.x, e.y, e.z, { site: null, cave: c.id, name: c.name, land: c.kind !== 'grotto', isle: c.isle ?? null });
  }
  for (const l of LANDMARKS) {
    const a = r() * 6.283, d = Math.min(3, (l.r ?? 4) * 0.5);
    add('case', l.x + Math.cos(a) * d, l.y, l.z + Math.sin(a) * d, { site: null, mark: l.id, name: l.name, land: true, isle: l.isle ?? null });
  }
  // camp: on the home beach, facing the lagoon and the home reef
  let camp = null;
  const toReef = Math.atan2(HOME.z - home.z, HOME.x - home.x);
  for (const off of [0.42, -0.42, 0.7, -0.7, 1, -1, 0.2, 0]) {
    const a = toReef + off, w = beachWidth(a, home), p = placeAt(a, w * 0.72, home);
    if (p.y > 0.6) { camp = { x: p.x, y: p.y, z: p.z, yaw: a, a }; break; }
  }
  camp ??= { ...placeAt(toReef, 6, home), yaw: toReef, a: toReef };
  return { items, camp };
}

export function createLoot({ scene }) {
  const { items, camp } = plan();
  const group = new THREE.Group();
  group.name = 'loot';
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  material.fog = true;
  const KINDS = { coconut: coconut(), clam: clam(), bottle: bottle(), case: saltCase() };
  const meshes = {}, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const place = (mesh, i, it, gone = false) => {
    e.set(0, it.yaw, 0); q.setFromEuler(e);
    mesh.setMatrixAt(i, m4.compose(v.set(it.x, it.y - (it.kind === 'clam' ? 0.03 : it.kind === 'case' ? 0.04 : 0.02), it.z), q, s.setScalar(gone ? 0 : it.scale * (it.kind === 'case' ? 1 : it.kind === 'clam' ? 1.5 : 1.15))));
    mesh.instanceMatrix.needsUpdate = true;
  };
  for (const kind of Object.keys(KINDS)) {
    const list = items.filter((it) => it.kind === kind);
    const mesh = new THREE.InstancedMesh(KINDS[kind], material, list.length);
    mesh.name = `loot-${kind}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false; mesh.receiveShadow = true;
    list.forEach((it, i) => { it.slot = i; place(mesh, i, it); });
    meshes[kind] = mesh;
    group.add(mesh);
  }
  // the strobes on the cases: one small unlit instanced bulb each, flashing out of step with the others
  const cases = items.filter((it) => it.kind === 'case');
  const glow = new THREE.MeshBasicNodeMaterial();
  glow.userData.glows = true; glow.userData.ambient = true;
  glow.fog = true;
  {
    const t = fract(uniforms.time.mul(0.55));
    const flash = smoothstep(0.0, 0.03, t).mul(smoothstep(0.16, 0.05, t)).add(smoothstep(0.24, 0.27, t).mul(smoothstep(0.4, 0.29, t)));
    glow.colorNode = vec3(1.0, 0.72, 0.28).mul(flash.mul(5).add(0.12));
  }
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 8, 6), glow, cases.length);
  bulbs.name = 'loot-strobe';
  bulbs.frustumCulled = false;
  const bulb = (it, gone = false) => { bulbs.setMatrixAt(it.slot, m4.compose(v.set(it.x, it.y + 0.52 * it.scale, it.z), q.identity(), s.setScalar(gone ? 0 : 1))); bulbs.instanceMatrix.needsUpdate = true; };
  cases.forEach((it) => bulb(it));
  group.add(bulbs);

  // camp
  const mast = new THREE.Mesh(radioMast(), material);
  mast.name = 'camp';
  mast.position.set(camp.x, camp.y - 0.02, camp.z);
  mast.rotation.y = -camp.yaw;
  mast.castShadow = true; mast.receiveShadow = true;
  const lampMat = new THREE.MeshBasicNodeMaterial();
  lampMat.userData.glows = true; lampMat.userData.ambient = true;
  const lampCol = new THREE.Color(0.08, 0.02, 0.02);
  lampMat.color = lampCol;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lampMat);
  lamp.position.set(camp.x, camp.y + 4.22, camp.z);
  group.add(mast, lamp);
  scene.add(group);

  let lit = false;
  return {
    group, items, cases, camp,
    /** The nearest thing not taken within `reach` of p (a Vector3), judged a little kinder across than up and down. */
    nearest(p, reach, kinds = null) {
      let best = null, bd = reach * reach;
      for (const it of items) {
        if (it.taken || (kinds && !kinds.includes(it.kind))) continue;
        const dx = it.x - p.x, dz = it.z - p.z;
        if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
        const dy = (it.y + 0.2 - p.y) * 0.6, d = dx * dx + dz * dz + dy * dy;
        if (d < bd) { bd = d; best = it; }
      }
      return best;
    },
    take(it) {
      if (it.taken) return;
      it.taken = true;
      place(meshes[it.kind], it.slot, it, true);
      if (it.kind === 'case') bulb(it, true);
    },
    /** Put everything back, then take what `ids` lists (a saved run, or a new one with none). */
    restore(ids = []) {
      const gone = new Set(ids);
      for (const it of items) {
        const t = gone.has(it.id);
        if (t === it.taken) continue;
        it.taken = t;
        place(meshes[it.kind], it.slot, it, t);
        if (it.kind === 'case') bulb(it, t);
      }
    },
    /** What grows back comes back (coconuts fall, clams settle): every taken one of a kind, away from the player. */
    regrow(kind, p, share = 1) {
      let n = 0;
      for (const it of items) {
        if (it.kind !== kind || !it.taken || Math.hypot(it.x - p.x, it.z - p.z) < 60 || Math.random() > share) continue;
        it.taken = false; place(meshes[kind], it.slot, it); n++;
      }
      return n;
    },
    /** The lamp at the head of the mast: dark, or flashing once the signal is going out. */
    signal(on) { lit = on; },
    update(dt, time) {
      const k = lit ? (Math.sin(time * 5) > 0.2 ? 6 : 0.4) : 0.25;
      lampCol.setRGB(0.3 * k, 0.05 * k, 0.04 * k);
    },
  };
}
