// Single fish with habits of their own: clownfish that guard their anemone and duck into it when you come
// close, blue tangs on their rounds, parrotfish crunching coral, butterflyfish that never lose each other.
import * as THREE from 'three/webgpu';
import { Fn, uniform, positionGeometry, normalGeometry } from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { rng, clamp } from '../core/noise.js';
import { BOMMIES, seabed, reefness } from '../world/layout.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1, 0, 0), UP = V(0, 1, 0);

export function createIndividuals({ anemoneHomes, colonies }) {
  const group = new THREE.Group();
  group.name = 'fish';
  const r = rng(808);
  const fishes = [];
  const listeners = [];

  const phaseU = uniform(0).onObjectUpdate(({ object }) => object.userData.phase ?? 0);
  const ampU = uniform(0.1).onObjectUpdate(({ object }) => object.userData.amp ?? 0.1);
  const kinds = new Map();
  const kind = (species, shape = species) => {
    if (!kinds.has(species)) {
      const geometry = fishGeometry(SHAPES[shape], { rings: 30, segments: 22 });
      const material = fishMaterial(species);
      material.positionNode = Fn(() => swimPose(positionGeometry, phaseU, ampU, finKind()))();
      kinds.set(species, { geometry, material });
    }
    return kinds.get(species);
  };

  function spawn(species, size, position, { shape, maxSpeed = 0.5, accel = 1.2, turn = 4, think }) {
    const k = kind(species, shape);
    const mesh = new THREE.Mesh(k.geometry, k.material);
    mesh.scale.setScalar(size);
    mesh.position.copy(position);
    mesh.castShadow = size > 0.15;
    mesh.receiveShadow = true;
    mesh.userData = { phase: r() * 6, amp: 0.1 };
    group.add(mesh);
    const fish = {
      mesh, size, species, maxSpeed, accel, turn, think,
      velocity: V(r.range(-1, 1), 0, r.range(-1, 1)).setLength(maxSpeed * 0.2),
      target: position.clone(), timer: r() * 2, face: null, state: {}, speedScale: 1,
    };
    fishes.push(fish);
    return fish;
  }

  // ---------- clownfish ----------
  const clowns = (home, count, sizes) => {
    for (let i = 0; i < count; i++) {
      const start = home.position.clone().add(V(r.range(-0.2, 0.2), r.range(0.05, 0.18), r.range(-0.2, 0.2)));
      spawn('clownfish', sizes[i], start, {
        maxSpeed: 0.42, accel: 2.6, turn: 7,
        think(f, dt, ctx) {
          const near = ctx.camera.position.distanceTo(home.position);
          f.timer -= dt;
          if (near < 1.15) {
            // defend the doorstep: dash about just over the tentacles, on your side, and stare
            if (f.timer <= 0) {
              f.timer = r.range(0.4, 1.1);
              const out = V().copy(ctx.camera.position).sub(home.position).setY(0).setLength(home.radius * (i ? 0.25 : 0.6));
              f.target.copy(home.position).add(out).add(V(r.range(-0.1, 0.1), r() < 0.22 ? -0.03 : r.range(0.04, 0.15), r.range(-0.1, 0.1)));
            }
            f.face = f.mesh.position.distanceTo(f.target) < 0.09 ? ctx.camera.position : null;
            f.speedScale = 1.4;
          } else {
            if (f.timer <= 0) {
              f.timer = r.range(0.25, 1.4);
              const a = r() * Math.PI * 2, d = r() * home.radius * (i ? 0.7 : 1.05);
              f.target.copy(home.position).add(V(Math.cos(a) * d, r.range(0.04, 0.24), Math.sin(a) * d));
              // now and then it comes out to see who is there
              if (near < 2.8 && r() < 0.4) f.target.lerp(ctx.camera.position, 0.14);
            }
            f.face = near < 2.6 && f.mesh.position.distanceTo(f.target) < 0.07 ? ctx.camera.position : null;
            f.speedScale = 1;
          }
        },
      });
    }
  };
  clowns(anemoneHomes[0], 2, [0.14, 0.1]);
  clowns(anemoneHomes[1], 3, [0.12, 0.095, 0.07]);

  // ---------- cruisers (tangs, butterflyfish) ----------
  const spot = (cx, cz, radius, lift = [0.25, 1.0]) => {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * radius;
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    return V(x, seabed(x, z) + reefness(x, z) * 0.45 + r.range(...lift), z);
  };

  const cruiser = (species, size, [cx, cz], radius, { shape, maxSpeed = 0.55, lead = null, offset = null } = {}) => {
    const start = spot(cx, cz, radius);
    return spawn(species, size, start, {
      shape, maxSpeed, accel: 0.9, turn: 2.4,
      think(f, dt, ctx) {
        f.timer -= dt;
        if (lead) {
          // the partner swims just behind and to one side
          f.target.copy(offset).applyQuaternion(lead.mesh.quaternion).add(lead.mesh.position);
          f.speedScale = clamp(f.mesh.position.distanceTo(f.target) * 3, 0.4, 1.8);
        } else if (f.timer <= 0 || f.mesh.position.distanceTo(f.target) < 0.25) {
          f.timer = r.range(2.5, 6);
          f.target.copy(spot(cx, cz, radius));
          f.state.graze = r() < 0.35;
          if (f.state.graze) f.target.y -= 0.18;
          f.speedScale = r.range(0.55, 1.15);
        }
        const d = ctx.camera.position.distanceTo(f.mesh.position);
        if (d < 0.9) {
          f.target.copy(f.mesh.position).addScaledVector(V().copy(f.mesh.position).sub(ctx.camera.position).normalize(), 1.6);
          f.speedScale = 2.4;
          f.timer = 1.2;
        }
      },
    });
  };

  cruiser('bluetang', 0.24, [4.2, 0.5], 3.0);
  cruiser('bluetang', 0.21, [3.6, 1.4], 2.6);
  cruiser('bluetang', 0.23, [-6.5, -8], 3.4);
  cruiser('bluetang', 0.2, [-19, -20], 3.4);
  cruiser('bluetang', 0.22, [13, -20], 3.0);
  for (const [centre, radius] of [[[-3.2, 3.2], 2.6], [[5, -9], 2.8], [[-12, -31], 3.4], [[-19, 9], 3.6]]) {
    const first = cruiser('butterfly', 0.17, centre, radius, { maxSpeed: 0.4 });
    cruiser('butterfly', 0.155, centre, radius, { maxSpeed: 0.6, lead: first, offset: V(-0.19, -0.03, 0.12) });
  }
  for (const [centre, radius, n] of [[[0.5, -2], 5, 2], [[-10, -3], 4, 3], [[0, -19], 4, 3], [[-31, -17], 4.5, 4]]) {
    for (let i = 0; i < n; i++) cruiser('powderblue', r.range(0.17, 0.23), centre, radius, { shape: 'bluetang', maxSpeed: 0.6 });
  }

  // ---------- parrotfish ----------
  const parrot = ([cx, cz], radius, size) => {
    const near = colonies.filter((c) => (c.x - cx) ** 2 + (c.z - cz) ** 2 < radius * radius
      && ['boulder', 'brain', 'digitate', 'cauliflower', 'staghorn'].includes(c.name) && c.scale > 0.7);
    const start = spot(cx, cz, radius, [0.5, 0.9]);
    return spawn('parrot', size, start, {
      maxSpeed: 0.55, accel: 0.8, turn: 2.1,
      think(f, dt, ctx) {
        const s = f.state;
        f.timer -= dt;
        if (!s.meal || (s.mode === 'leave' && f.timer <= 0)) {
          const c = near.length ? r.pick(near) : { x: cx, y: seabed(cx, cz), z: cz, scale: 1 };
          s.meal = V(c.x, c.y + 0.3 * c.scale, c.z);
          const a = r() * Math.PI * 2;
          s.from = V(Math.cos(a), 0, Math.sin(a));
          s.mode = 'approach';
          s.bites = r.int(3, 6);
        }
        if (s.mode === 'approach') {
          // arrive with the mouth just short of the coral, head down
          f.target.copy(s.meal).addScaledVector(s.from, size * 0.52).add(V(0, size * 0.24, 0));
          f.face = null;
          f.speedScale = 1;
          if (f.mesh.position.distanceTo(f.target) < 0.12) {
            s.mode = 'eat';
            f.timer = 0.5;
            s.bite = 0;
          }
        } else if (s.mode === 'eat') {
          f.face = s.meal;
          s.bite = Math.max(0, s.bite - dt * 3.2);
          f.target.copy(s.meal).addScaledVector(s.from, size * (0.52 - s.bite * 0.14)).add(V(0, size * (0.24 - s.bite * 0.07), 0));
          f.speedScale = 0.7;
          if (f.timer <= 0) {
            if (s.bites-- > 0) {
              s.bite = 1;
              f.timer = r.range(0.55, 1.2);
              for (const cb of listeners) cb(s.meal);
            } else {
              s.mode = 'leave';
              f.timer = r.range(3, 6);
              f.target.copy(spot(cx, cz, radius, [0.6, 1.1]));
              f.face = null;
            }
          }
        }
        // a swimmer too close interrupts lunch
        if (ctx.camera.position.distanceTo(f.mesh.position) < 0.85) {
          s.mode = 'leave';
          f.timer = 4;
          f.face = null;
          f.speedScale = 2;
          f.target.copy(f.mesh.position).addScaledVector(V().copy(f.mesh.position).sub(ctx.camera.position).normalize(), 2.2);
        }
      },
    });
  };
  parrot([-19.5, -21], 3.6, 0.52);
  parrot([-18.5, -22], 3.2, 0.4);
  parrot([4.4, 0.4], 3.2, 0.44);

  // ---------- movement ----------
  const desired = V(), forward = V(), look = V(), side = V(), up = V();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();

  function move(f, dt) {
    const p = f.mesh.position;
    desired.copy(f.target).sub(p);
    const d = desired.length();
    const top = f.maxSpeed * f.speedScale;
    desired.setLength(Math.min(top, d * 2.2));
    desired.sub(f.velocity);
    const limit = f.accel * f.speedScale * dt;
    if (desired.length() > limit) desired.setLength(limit);
    f.velocity.add(desired);
    p.addScaledVector(f.velocity, dt);
    const floor = seabed(p.x, p.z) + f.size * 0.4;
    if (p.y < floor) p.y = floor;
    if (p.y > -0.25) p.y = -0.25;

    const speed = f.velocity.length();
    if (f.face) look.copy(f.face).sub(p);
    else if (speed > 0.04) look.copy(f.velocity);
    else look.copy(X).applyQuaternion(f.mesh.quaternion);
    look.normalize();
    // fish stay level unless they are feeding
    const maxPitch = f.species === 'parrot' && f.face ? 0.8 : 0.38;
    const flat = Math.hypot(look.x, look.z) || 1e-3;
    look.y = clamp(look.y, -flat * Math.tan(maxPitch), flat * Math.tan(maxPitch));
    forward.copy(look).normalize();
    side.crossVectors(forward, UP).normalize();
    up.crossVectors(side, forward);
    m.makeBasis(forward, up, side);
    q.setFromRotationMatrix(m);
    f.mesh.quaternion.rotateTowards(q, f.turn * dt);

    const data = f.mesh.userData;
    data.phase += dt * Math.min(24, 4.5 + (speed / f.size) * 3.4);
    data.amp = 0.06 + clamp(speed / (f.maxSpeed || 1)) * 0.07;
  }

  return {
    group,
    fishes,
    /** cb(position) on every parrotfish bite. */
    onBite(cb) { listeners.push(cb); },
    update(dt, time, camera) {
      if (dt <= 0) return;
      const ctx = { time, camera };
      for (const f of fishes) {
        const far = f.mesh.position.distanceToSquared(camera.position) > 45 * 45;
        f.mesh.visible = !far;
        if (far) continue;
        f.think(f, dt, ctx);
        move(f, dt);
      }
    },
  };
}
