// The 60 second film, run inside the page (served by the dev server, never shipped). Seven shots: the turtle,
// the clownfish, into the snapper school, beside the turtle, the sea-fan wall, a parrotfish at lunch, and
// up through the surface. record.mjs steps it one frame at a time; the sound is rendered afterwards from the
// same moments.
export const DURATION = 60;
const FPS = 60;

const ease = (k) => { const x = Math.min(1, Math.max(0, k)); return x * x * (3 - 2 * x); };
const glide = (k) => { const x = Math.min(1, Math.max(0, k)); return x * 0.55 + ease(x) * 0.45; };

export function createTour(reef) {
  // the splash and breathing use Math.random: seed it so the preview matches the film
  let seed = 20261207;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const { swimmer, turtle, fishes, schools, particles, camera, world, renderer } = reef;
  // the page's own vector class, so no second copy of three.js is loaded
  const Vector3 = camera.position.constructor;
  const V = (...a) => new Vector3(...a);
  const events = [];
  const states = [];
  let clip = 0;
  let kick = 0;
  const lastCamera = V();

  swimmer.on((type, data) => {
    if (['breach', 'surface', 'splashdown', 'dive', 'breath'].includes(type)) events.push({ t: clip, type, speed: data.speed ?? 1 });
  });
  fishes.onBite((at) => {
    const d = at.distanceTo(camera.position);
    if (d < 9 && camera.position.y < 0) events.push({ t: clip, type: 'crunch', strength: 1 / (1 + d * d * 0.12) });
  });

  const breathe = () => {
    const ahead = camera.getWorldDirection(V());
    const at = camera.position.clone().addScaledVector(ahead, 0.55);
    at.y -= 0.4;
    particles.bubbles(at, 18, { spread: 0.08, size: [0.0025, 0.009], life: [2.5, 4.5] });
    events.push({ t: clip, type: 'breath' });
  };

  // where the snapper school really is right now: its positions live on the GPU
  const snappers = schools.flocks.find((f) => f.def.name === 'snappers');
  const school = V(), seen = V();
  const findSchool = async (blend) => {
    const data = new Float32Array(await renderer.getArrayBufferAsync(snappers.positions.value));
    seen.set(0, 0, 0);
    const n = data.length / 4;
    for (let i = 0; i < n; i++) seen.x += data[i * 4], seen.y += data[i * 4 + 1], seen.z += data[i * 4 + 2];
    school.lerp(seen.divideScalar(n), blend);
  };

  // ---------- the shots: setup() once, then pose(seconds into the shot) ----------
  const turtleFrame = () => {
    const h = turtle.heading;
    return { at: turtle.root.position.clone(), fwd: V(Math.cos(h), 0, -Math.sin(h)), side: V(Math.sin(h), 0, Math.cos(h)) };
  };

  const shots = [
    { // 1. the turtle takes you into the reef
      start: 0,
      pose(s) {
        if (s > 2.2) turtle.go();
        const k = glide(s / 9.5);
        const p = V(0.4, -3.15, 9).lerp(V(0.1, -3.2, 5.9), ease((s - 1.5) / 8) * 0.5 + k * 0.5);
        const t = V(0.3, -3.75, -1).lerp(turtle.root.position, ease((s - 2) / 4) * 0.55);
        return { p, t };
      },
    },
    { // 2. clownfish
      start: 9.5,
      pose(s) {
        const home = reef.anemones.homes[0].position;
        const k = glide(s / 7.6);
        const p = home.clone().add(V(1.15, 0.95, 1.45).lerp(V(0.22, 0.3, 0.56), k));
        const t = home.clone().add(V(0.05, 0.05, 0).lerp(V(0, 0.03, 0), k));
        return { p, t };
      },
    },
    { // 3. into the school
      start: 17.5,
      preroll: 3,
      setup() {
        this.dir = V(-0.42, 0, -0.9).normalize();
        school.set(...snappers.anchor.value.toArray());
      },
      follows: true,
      pose(s) {
        const k = glide(s / 9.5);
        // drift up to the wall of fish and on into the middle of it, so it opens round you
        const p = school.clone().addScaledVector(this.dir, -4.4 + 3.9 * k);
        p.y = school.y + 0.35 - 0.3 * k;
        return { p, t: school.clone() };
      },
    },
    { // 4. beside the turtle
      start: 27,
      preroll: 2.5,
      setup() {
        turtle.place(V(0.5, -3.5, -4));
        const f = turtleFrame();
        swimmer.drive(f.at.clone().addScaledVector(f.fwd, -1.4).addScaledVector(f.side, 1.4).add(V(0, 0.4, 0)).toArray(), f.at.toArray());
      },
      pose(s) {
        const f = turtleFrame();
        const a = -0.85 + 1.75 * glide(s / 9); // from its rear quarter round to its front quarter
        const p = f.at.clone().addScaledVector(f.fwd, Math.sin(a) * 1.55).addScaledVector(f.side, Math.cos(a) * 1.42);
        p.y += 0.34 - 0.16 * glide(s / 9);
        return { p, t: f.at.clone().addScaledVector(f.fwd, 0.12) };
      },
    },
    { // 5. the sea fans at the drop-off
      start: 36,
      preroll: 2.5,
      pose(s) {
        const k = glide(s / 7.2);
        return { p: V(-24.2, -2.7, -36.2).lerp(V(-25.3, -3.2, -31.4), k), t: V(-31.2, -3.2, -30.8).lerp(V(-31.6, -3.45, -29.6), k) };
      },
    },
    { // 6. a parrotfish at lunch
      start: 43,
      preroll: 1,
      setup() {
        // the one on the sunny bommie near the start, sent to a coral with open water behind it
        const fish = fishes.fishes.filter((f) => f.species === 'parrot')[2];
        const meal = V(3.02, -4.06, 0.59);
        const from = V(-0.41, 0, 0.91).normalize();
        const side = V(0.91, 0, 0.41).normalize(); // film it from the sunlit side
        Object.assign(fish.state, { meal: meal.clone(), from: from.clone(), mode: 'approach', bites: 20 });
        fish.mesh.position.copy(meal).addScaledVector(from, 0.9).add(V(0, 0.35, 0));
        for (let i = 0; i < 60 * 12 && fish.state.mode !== 'eat'; i++) {
          swimmer.drive([meal.x + 3, -2.8, meal.z + 3], meal.toArray());
          reef.advance(1 / FPS);
        }
        if (fish.state.mode !== 'eat') console.error('the parrotfish never reached its coral');
        this.fish = fish;
        this.meal = meal;
        this.eye = meal.clone().addScaledVector(side, 1.12).addScaledVector(from, 0.4).add(V(0, 0.52, 0));
      },
      pose(s) {
        const k = glide(s / 5.5);
        const p = this.eye.clone().lerp(this.meal, 0.07 * k);
        const t = this.meal.clone().lerp(this.fish.mesh.position, 0.75);
        return { p, t };
      },
    },
    { // 7. up, and through
      start: 48.5,
      preroll: 1.5,
      yaw: -1.3, // up towards the sun's side, then round to the island as you surface
      island: -0.626,
      pose(s) {
        const fwd = V(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        const p = V(-5.2, -4.0, 10.6).addScaledVector(fwd, s * 0.6);
        p.y += ease((s - 1.2) / 1.6) * 0.25;
        const lift = ease((s - 0.6) / 2) * 0.72;
        const t = p.clone().addScaledVector(fwd, Math.cos(lift) * 6);
        t.y += Math.sin(lift - 0.06) * 6;
        return { p, t };
      },
    },
  ];

  let index = -1;
  const sp = V(), st = V();
  let swimming = false;

  async function enter(i) {
    index = i;
    const shot = shots[i];
    swimmer.script = null;
    shot.setup?.();
    if (shot.follows) await findSchool(1);
    const first = shot.pose(0);
    swimmer.setPose(first.p.toArray(), first.t.toArray());
    // let the fish and the water settle before the cut
    const n = Math.round((shot.preroll ?? 0) * FPS);
    for (let k = 0; k < n; k++) {
      const q = shot.pose(0);
      swimmer.drive(q.p.toArray(), q.t.toArray());
      reef.advance(1 / FPS);
      if (shot.follows && k % 6 === 5) await findSchool(0.5);
    }
    const start = shot.pose(0);
    sp.copy(start.p);
    st.copy(start.t);
    lastCamera.copy(sp);
    // three draws the scene once per animation frame: start a new one, or the first
    // frame after the cut would still show the warm-up view
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  return {
    duration: DURATION,
    frames: DURATION * FPS,
    /** Advance the world and the camera to frame i. */
    async frame(i) {
      clip = i / FPS;
      let next = index;
      while (next + 1 < shots.length && clip >= shots[next + 1].start - 1e-6) next++;
      if (next !== index) await enter(next);
      const shot = shots[index];
      if (shot.follows && i % 4 === 0) await findSchool(0.18);
      const s = clip - shot.start;
      const dt = 1 / FPS;

      if (index === 6 && s >= 3) {
        // from here you swim for yourself
        if (!swimming) {
          swimming = true;
          const fwd = V(-Math.sin(shot.yaw), 0, -Math.cos(shot.yaw));
          swimmer.handover([fwd.x * 0.9, 0.55, fwd.z * 0.9]);
          swimmer.steer(shot.yaw, 0.7);
        }
        const up = swimmer.state === 'under';
        const turn = shot.yaw + (shot.island - shot.yaw) * ease((s - 3) / 2.2);
        if (up) swimmer.steer(turn, 0.7);
        swimmer.script = { forward: up ? 1 : s < 7 ? 0.25 : 0.1, strafe: 0, rise: up ? 1 : 0, turn: 0, boost: up };
        // once out, ease round to the island
        if (!up && swimmer.state !== 'air') swimmer.steer(turn + 0.05 - ease((s - 6) / 5) * 0.1, 0.045);
      } else {
        const q = shot.pose(s);
        const k = 1 - Math.exp(-dt * 6);
        sp.lerp(q.p, s < dt ? 1 : k);
        st.lerp(q.t, s < dt ? 1 : k);
        const bob = Math.sin(clip * 1.25) * 0.012;
        const bank = Math.sin(clip * 0.53) * 0.007;
        swimmer.drive([sp.x, sp.y + bob, sp.z], [st.x, st.y + bob, st.z], bank);
      }
      if (i === Math.round(12.6 * FPS) || i === Math.round(31 * FPS) || i === Math.round(50 * FPS)) breathe();
      reef.advance(dt);

      const under = camera.position.y < 0 ? 1 : 0;
      const speed = camera.position.distanceTo(lastCamera) / dt;
      lastCamera.copy(camera.position);
      if (i % 6 === 0) states.push({ t: clip, under, speed: Math.min(speed, 4) });
      if (under && speed > 0.45) {
        kick -= dt;
        if (kick <= 0) {
          kick = 1.25 - Math.min(1, speed / 4) * 0.55;
          events.push({ t: clip, type: 'stroke', strength: Math.min(1, speed / 1.6) });
        }
      }
      return { shot: index + 1, state: swimmer.state, y: +camera.position.y.toFixed(2) };
    },

    /** Render the film's sound from what happened, as a 16-bit stereo WAV in base64. */
    async soundtrack() {
      const { createSoundscape } = await import('/src/audio/soundscape.js');
      const rate = 48000;
      const ctx = new OfflineAudioContext(2, rate * DURATION, rate);
      const sound = createSoundscape(ctx);
      sound.setState(0, 1, 0.5, 0.001);
      for (const s of states) sound.setState(s.t, s.under, s.speed, 0.05);
      let n = 0;
      for (const e of events) {
        const t = e.t + 0.005;
        if (e.type === 'breach') sound.events.breach(t, Math.min(1, e.speed / 3));
        else if (e.type === 'surface') sound.events.surface(t);
        else if (e.type === 'splashdown') sound.events.splashdown(t, e.speed / 2.5);
        else if (e.type === 'dive') sound.events.dive(t);
        else if (e.type === 'breath') sound.events.breath(t);
        else if (e.type === 'stroke') sound.events.stroke(t, e.strength);
        else if (e.type === 'crunch') sound.events.crunch(t, e.strength, (n++ % 3 - 1) * 0.3);
      }
      sound.schedule(DURATION);
      const audio = await ctx.startRendering();
      const frames = audio.length;
      const bytes = new DataView(new ArrayBuffer(44 + frames * 4));
      const text = (at, s) => { for (let i = 0; i < s.length; i++) bytes.setUint8(at + i, s.charCodeAt(i)); };
      text(0, 'RIFF'); bytes.setUint32(4, 36 + frames * 4, true); text(8, 'WAVE'); text(12, 'fmt ');
      bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 2, true);
      bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 4, true); bytes.setUint16(32, 4, true); bytes.setUint16(34, 16, true);
      text(36, 'data'); bytes.setUint32(40, frames * 4, true);
      const L = audio.getChannelData(0), R = audio.getChannelData(1);
      let peak = 0;
      for (let i = 0; i < frames; i++) {
        peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
        bytes.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
        bytes.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
      }
      const raw = new Uint8Array(bytes.buffer);
      let bin = '';
      for (let i = 0; i < raw.length; i += 32768) bin += String.fromCharCode.apply(null, raw.subarray(i, i + 32768));
      return { wav: btoa(bin), peak, events: events.length };
    },
  };
}
