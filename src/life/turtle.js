// The turtle is your guide. It greets you in the first frame, then follows the gentle loop through the reef:
// it waits if you fall behind, keeps pace when you swim beside it, glances at you, and now and then goes up
// to breathe.
import * as THREE from 'three/webgpu';
import { createTurtleModel } from './turtle-model.js';
import { PATH, seabed, reefness } from '../world/layout.js';
import { clamp, mix } from '../core/noise.js';

export const GREET = { position: new THREE.Vector3(0.98, -3.12, 6.15), heading: new THREE.Vector3(-0.6, -0.04, 0.8).normalize(), roll: -0.4 };

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

export function createTurtle({ portrait = false } = {}) {
  const model = createTurtleModel();
  const { root, body, neck, head, flippers } = model;
  root.rotation.order = 'YZX';
  root.scale.setScalar(1.05);
  root.rotation.set(GREET.roll, Math.atan2(-GREET.heading.z, GREET.heading.x), 0.02);

  const position = root.position.copy(GREET.position);
  if (portrait) position.x -= 0.5; // keep the greeting inside a narrow frame
  let yaw = Math.atan2(-GREET.heading.z, GREET.heading.x);
  let pitch = 0.02;
  let roll = GREET.roll;
  let speed = 0.16;
  let phase = 0.88;
  let effort = 0.35;
  let age = 0;
  let following = false;
  let breathClock = 55;
  let breathing = 0;
  let u = 0.03;
  let headYaw = 0, headPitch = 0;

  const samples = 600;
  const route = PATH.getSpacedPoints(samples).slice(0, samples);
  const routeLength = PATH.getLength();
  const target = new THREE.Vector3(), toPlayer = new THREE.Vector3(), forward = new THREE.Vector3(), playerLocal = new THREE.Vector3();
  const lastPlayer = new THREE.Vector3(), playerVelocity = new THREE.Vector3();
  let havePlayer = false;

  const pointAt = (t, out) => {
    const f = (((t % 1) + 1) % 1) * samples;
    const i = Math.floor(f);
    return out.copy(route[i % samples]).lerp(route[(i + 1) % samples], f - i);
  };

  function flippersPose(dt) {
    // the down-stroke takes longer than the recovery
    const p = ((phase % 1) + 1) % 1;
    const theta = p < 0.58 ? (p / 0.58) * Math.PI : Math.PI + ((p - 0.58) / 0.42) * Math.PI;
    const c = Math.cos(theta), s = Math.sin(theta);
    for (const f of flippers) {
      if (f.isFront) {
        // gliding, the long blades hang swept back and low with their faces tipped forward
        const flap = -0.08 + 0.56 * effort * c;
        const sweep = -0.38 + 0.34 * effort * c;
        f.pivot.rotation.y = f.side * sweep;
        f.pivot.rotation.x = -f.side * flap;
        f.pivot.rotation.z = -0.34 * effort * s - 0.34;
        f.mesh.userData.bend = 0.085 * effort * s - 0.055;
      } else {
        const wag = Math.sin(age * 1.1 + f.side) * 0.1 + 0.08 * effort * Math.sin(theta - 1.2);
        f.pivot.rotation.y = f.side * (-1.02 + wag);
        f.pivot.rotation.x = -f.side * (-0.18 + wag * 0.5);
        f.pivot.rotation.z = wag * 0.6;
        f.mesh.userData.bend = wag * 0.12;
      }
    }
    body.position.y = -0.022 * effort * s;
    body.rotation.z = 0.045 * effort * s;
  }

  return {
    root,
    position,
    get speed() { return speed; },
    get stroke() { return { phase, effort }; },
    get heading() { return yaw; },
    /** End the greeting now and set off along the route (the recorder). */
    go() {
      if (following) return;
      following = true;
      let best = 1e9;
      for (let i = 0; i < samples; i++) {
        const d = route[i].distanceToSquared(position);
        if (d < best) { best = d; u = i / samples; }
      }
      u += 2.5 / routeLength;
    },
    /** Start the turtle somewhere along its route (the recorder). `at` is a point near the path. */
    place(at) {
      let best = 1e9;
      for (let i = 0; i < samples; i++) {
        const d = route[i].distanceToSquared(at);
        if (d < best) { best = d; u = i / samples; }
      }
      pointAt(u, position);
      pointAt(u + 2 / routeLength, target);
      yaw = Math.atan2(-(target.z - position.z), target.x - position.x);
      pitch = 0;
      roll = 0;
      speed = 0.55;
      following = true;
      breathClock = 70;
      breathing = 0;
    },
    update(dt, time, camera) {
      age += dt;
      if (!havePlayer) { lastPlayer.copy(camera.position); havePlayer = true; }
      if (dt > 0) playerVelocity.copy(camera.position).sub(lastPlayer).divideScalar(dt);
      lastPlayer.copy(camera.position);
      if (playerVelocity.length() > 8) playerVelocity.set(0, 0, 0); // the camera jumped

      toPlayer.copy(camera.position).sub(position);
      const distance = toPlayer.length();
      forward.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.sin(yaw) * Math.cos(pitch));

      if (!following && (age > 16 || (age > 1.5 && (distance > 5 || playerVelocity.length() > 0.5)))) {
        following = true;
        let best = 1e9;
        for (let i = 0; i < samples; i++) {
          const d = route[i].distanceToSquared(position);
          if (d < best) { best = d; u = i / samples; }
        }
        u += 2.5 / routeLength;
      }

      let wantYaw = yaw, wantPitch = 0.02, wantSpeed = 0.17;
      if (following) {
        pointAt(u, target);
        // move the carrot along once the turtle gets close to it
        let guard = 0;
        while (Math.hypot(target.x - position.x, target.z - position.z) < 2.4 && guard++ < 40) {
          u += 0.25 / routeLength;
          pointAt(u, target);
        }
        const floor = seabed(target.x, target.z) + 1.15 + reefness(target.x, target.z) * 0.5;
        let cruise = target.y + Math.sin(time * 0.17) * 0.35;
        // alongside a swimmer it rides a little below the eye, where its shell catches the light
        if (distance < 6 && camera.position.y < -0.6) cruise = camera.position.y - 0.55;
        target.y = Math.max(cruise, floor);

        breathClock -= dt;
        if (breathClock <= 0 && distance > 2) {
          breathing = 11;
          breathClock = 70;
        }
        if (breathing > 0) {
          breathing -= dt;
          if (breathing > 4) target.y = -0.12;
        }
        const dx = target.x - position.x, dy = target.y - position.y, dz = target.z - position.z;
        wantYaw = Math.atan2(-dz, dx);
        wantPitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.45, breathing > 4 ? 0.75 : 0.4);

        // pace: wait for a swimmer left behind, keep station with one alongside
        const ahead = -(toPlayer.x * forward.x + toPlayer.z * forward.z); // positive: player is behind
        const along = playerVelocity.dot(forward);
        if (distance < 5.5) wantSpeed = clamp(Math.max(0.42, along * (ahead > 1 ? 0.86 : 1.05)), 0.3, 2.4);
        else if (ahead > 0) wantSpeed = mix(0.55, 0.16, clamp((distance - 6) / 7));
        else wantSpeed = 0.85;
        if (breathing > 4) wantSpeed = Math.max(wantSpeed, 0.6);
      }

      // never swim into the swimmer
      if (distance < 1.35) {
        const side = Math.sign(toPlayer.x * forward.z - toPlayer.z * forward.x) || 1;
        wantYaw = yaw + side * 0.7;
        position.addScaledVector(toPlayer, -(1.35 - distance) / Math.max(distance, 0.1) * Math.min(1, dt * 2.5));
      }

      const turn = clamp(wrap(wantYaw - yaw), -0.55, 0.55);
      yaw += turn * Math.min(1, dt * 1.5);
      pitch = damp(pitch, wantPitch, 1.1, dt);
      roll = damp(roll, following ? -turn * 0.55 : GREET.roll, following ? 1.2 : 2, dt);
      const accelerating = clamp((wantSpeed - speed) * 2, 0, 1);
      speed = damp(speed, wantSpeed, 0.7, dt);

      // stroke in bursts, glide in between
      const burst = 0.5 + 0.5 * Math.sin(time * 0.52 + Math.sin(time * 0.13) * 2);
      const wantEffort = clamp(0.28 + burst * 0.55 + accelerating * 0.5 + Math.abs(turn) * 0.4, 0.25, 1);
      effort = damp(effort, following ? wantEffort : 0.62, 0.9, dt);
      phase += dt * (0.24 + speed * 0.16 + accelerating * 0.12);

      forward.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.sin(yaw) * Math.cos(pitch));
      position.addScaledVector(forward, speed * dt);
      const floor = seabed(position.x, position.z) + 0.75;
      if (position.y < floor) position.y = damp(position.y, floor, 2, dt);
      if (position.y > -0.1) position.y = -0.1;
      root.rotation.set(roll, yaw, pitch);
      flippersPose(dt);

      // a glance toward the swimmer
      root.updateMatrixWorld();
      playerLocal.copy(camera.position);
      root.worldToLocal(playerLocal);
      const near = distance < 6 && playerLocal.x > -0.3;
      const lookYaw = near ? clamp(Math.atan2(-playerLocal.z, Math.max(0.2, playerLocal.x - 0.4)), -0.7, 0.7) : Math.sin(time * 0.31) * 0.14;
      const lookPitch = near ? clamp(Math.atan2(playerLocal.y, Math.hypot(playerLocal.x, playerLocal.z)), -0.4, 0.45) : Math.sin(time * 0.23) * 0.07 - 0.04;
      headYaw = damp(headYaw, lookYaw, 1.5, dt);
      headPitch = damp(headPitch, lookPitch, 1.5, dt);
      neck.rotation.set(0, headYaw * 0.45, headPitch * 0.45);
      head.rotation.set(0, headYaw * 0.55, headPitch * 0.55);
    },
  };
}
