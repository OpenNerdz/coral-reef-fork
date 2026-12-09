// Every sound is synthesized here. The same graph runs live (AudioContext) and for the recorded clip
// (OfflineAudioContext): callers give explicit times, so a flythrough renders the same way twice.
import { rng, clamp } from '../core/noise.js';

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);
// a slow, bright progression in D: Dmaj9, Bm11, Gmaj9(#11), Asus add6
const CHORDS = [
  [50, 57, 61, 64, 66],
  [47, 54, 57, 62, 64],
  [43, 54, 57, 59, 61],
  [45, 52, 59, 62, 66],
];
const CHORD_LENGTH = 9.6;
const MELODY = [74, 76, 78, 81, 83, 86, 88]; // D major pentatonic

export function createSoundscape(ctx, { seed = 4 } = {}) {
  const r = rng(seed);
  const rate = ctx.sampleRate;

  // ---------- buses ----------
  const master = ctx.createGain();
  master.gain.value = 0.9;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.knee.value = 8;
  limiter.ratio.value = 6;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.22;
  master.connect(limiter).connect(ctx.destination);

  const gain = (value, to = master) => {
    const g = ctx.createGain();
    g.gain.value = value;
    g.connect(to);
    return g;
  };
  const filter = (type, frequency, to, q = 0.7) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    f.connect(to);
    return f;
  };

  // a long soft room made of decaying noise
  const reverb = ctx.createConvolver();
  const tail = ctx.createBuffer(2, Math.floor(rate * 3.2), rate);
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c);
    let low = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / d.length;
      low += ((r() * 2 - 1) - low) * (0.55 - 0.4 * t);
      d[i] = low * Math.pow(1 - t, 3.1);
    }
  }
  reverb.buffer = tail;
  reverb.connect(gain(0.55));

  const underBus = gain(1);
  const airBus = gain(0);
  const musicBus = gain(0.8);
  const musicTone = filter('lowpass', 3400, musicBus);
  const musicSend = gain(0.9, reverb);
  musicTone.connect(musicSend);
  const fx = gain(1);
  const fxSend = gain(0.35, reverb);
  fx.connect(fxSend);

  // ---------- noise sources ----------
  function noiseBuffer(seconds, colour) {
    const b = ctx.createBuffer(2, Math.floor(rate * seconds), rate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let last = 0, p0 = 0, p1 = 0, p2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = r() * 2 - 1;
        if (colour === 'brown') {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        } else if (colour === 'pink') {
          p0 = 0.99765 * p0 + w * 0.099046;
          p1 = 0.963 * p1 + w * 0.2965164;
          p2 = 0.57 * p2 + w * 1.0526913;
          d[i] = (p0 + p1 + p2 + w * 0.1848) * 0.18;
        } else d[i] = w;
      }
      // crossfade the ends so the loop has no click
      const n = Math.floor(rate * 0.25);
      for (let i = 0; i < n; i++) {
        const k = i / n;
        d[i] = d[i] * k + d[d.length - n + i] * (1 - k);
      }
    }
    return b;
  }
  const white = noiseBuffer(3, 'white');
  const pink = noiseBuffer(7, 'pink');
  const brown = noiseBuffer(8, 'brown');

  const loop = (buffer, to, offset = 0) => {
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.loopStart = 0.25;
    s.loopEnd = buffer.duration;
    s.connect(to);
    s.start(0, offset);
    return s;
  };
  const lfo = (frequency, depth, param) => {
    const o = ctx.createOscillator();
    o.frequency.value = frequency;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(param);
    o.start(0);
  };

  // under water: a deep hush, slow moving water, and the crackle of snapping shrimp
  loop(brown, filter('lowpass', 260, gain(0.2, underBus)));
  const flow = gain(0.09, underBus);
  const flowBand = filter('bandpass', 420, flow, 0.9);
  loop(pink, flowBand, 1.3);
  lfo(0.087, 160, flowBand.frequency);
  lfo(0.131, 0.045, flow.gain);

  const crackle = ctx.createBuffer(2, rate * 9, rate);
  for (let c = 0; c < 2; c++) {
    const d = crackle.getChannelData(c);
    for (let k = 0; k < 520; k++) {
      const at = Math.floor(r() * (d.length - 200));
      const a = Math.pow(r(), 4) * 0.9 + 0.04;
      const decay = 6 + r() * 30;
      for (let i = 0; i < 150; i++) d[at + i] += (r() * 2 - 1) * a * Math.exp(-i / decay);
    }
  }
  loop(crackle, filter('highpass', 2600, gain(0.11, underBus)));

  // the sound of your own swimming rises with your speed
  const swim = gain(0, underBus);
  loop(pink, filter('lowpass', 720, swim), 3.1);

  // above: the lap of a calm sea and a light breeze
  const lap = gain(0.14, airBus);
  const lapBand = filter('bandpass', 760, lap, 0.6);
  loop(pink, lapBand, 0.4);
  lfo(0.19, 0.09, lap.gain);
  lfo(0.27, 330, lapBand.frequency);
  const slap = gain(0.05, airBus);
  loop(white, filter('bandpass', 2400, slap, 1.2), 0.9);
  lfo(0.43, 0.045, slap.gain);
  loop(brown, filter('lowpass', 520, gain(0.18, airBus)), 2);

  // ashore, under the trees: wind moving through leaves, a shimmer of insects, the sea gone faint behind
  const woods = gain(0, master);
  const leaves = gain(0.1, woods);
  const leafBand = filter('bandpass', 2600, leaves, 0.5);
  loop(pink, leafBand, 2.2);
  lfo(0.11, 0.07, leaves.gain);
  lfo(0.071, 900, leafBand.frequency);
  const insects = gain(0.016, woods);
  loop(white, filter('bandpass', 6100, insects, 9), 1.1);
  lfo(37, 0.014, insects.gain);
  lfo(0.23, 0.008, insects.gain);
  // the boat: a soft two-stroke putter that climbs with the throttle
  const motor = gain(0, master);
  const putter = ctx.createOscillator();
  putter.type = 'sawtooth';
  putter.frequency.value = 38;
  const motorTone = filter('lowpass', 240, motor, 1.2);
  putter.connect(motorTone);
  putter.start(0);
  const wash = gain(0, master);
  loop(pink, filter('bandpass', 1200, wash, 0.5), 4);

  // ---------- one-shots ----------
  function burst(t, { buffer = white, type = 'bandpass', from = 1000, to = from, q = 0.8, level = 0.3, attack = 0.005, length = 0.3, dest = fx, pan = 0 }) {
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(dest);
    s.start(t, r() * Math.max(0.1, buffer.duration - length - 0.1));
    s.stop(t + length + 0.05);
  }

  /** A single bubble: a tiny resonance whose pitch climbs as it breaks away. */
  function blip(t, frequency, level, { length = 0.06, rise = 1.7, dest = fx, pan = 0 } = {}) {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(frequency, t);
    o.frequency.exponentialRampToValueAtTime(frequency * rise, t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + length * 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(dest);
    o.start(t);
    o.stop(t + length + 0.02);
  }

  const bubbles = (t, count, span, level) => {
    for (let i = 0; i < count; i++) {
      blip(t + Math.pow(r(), 1.3) * span, 260 + Math.pow(r(), 2) * 1100, level * (0.3 + r() * 0.7), { length: 0.03 + r() * 0.07, pan: r() * 1.2 - 0.6 });
    }
  };

  const events = {
    /** A footfall. `ground`: 'sand' | 'leaves' | 'water'. */
    step(t, ground = 'sand', hard = 0.6) {
      const pan = r() * 0.3 - 0.15;
      if (ground === 'water') {
        burst(t, { from: 1500 + r() * 500, to: 600, q: 0.5, level: 0.16 * hard, attack: 0.012, length: 0.28, pan });
        for (let i = 0; i < 4; i++) blip(t + 0.05 + r() * 0.2, 800 + r() * 1800, 0.02, { length: 0.02 + r() * 0.03, rise: 1.3, pan: r() - 0.5 });
      } else if (ground === 'leaves') {
        burst(t, { buffer: pink, type: 'bandpass', from: 2600 + r() * 900, to: 1500, q: 0.6, level: 0.11 * hard, attack: 0.006, length: 0.13, pan });
        burst(t + 0.02, { type: 'highpass', from: 4200, level: 0.035 * hard, attack: 0.004, length: 0.07, pan });
        burst(t, { buffer: brown, type: 'lowpass', from: 190, to: 80, level: 0.22 * hard, length: 0.09, pan });
      } else {
        burst(t, { buffer: pink, type: 'bandpass', from: 900 + r() * 300, to: 480, q: 0.5, level: 0.13 * hard, attack: 0.012, length: 0.16, pan });
        burst(t, { buffer: brown, type: 'lowpass', from: 170, to: 70, level: 0.2 * hard, length: 0.1, pan });
      }
    },
    /** A bird somewhere in the trees: a few notes, each kind with its own shape. */
    bird(t, pan = 0) {
      const kind = r.int(0, 3), base = 1900 + r() * 1700, level = 0.018 + r() * 0.02;
      if (kind === 0) for (let i = 0; i < 3 + r.int(0, 3); i++) blip(t + i * 0.13, base * (1 + (i % 2) * 0.18), level, { length: 0.07, rise: 1.25, pan });
      else if (kind === 1) for (let i = 0; i < 2; i++) blip(t + i * 0.32, base * 0.8, level * 1.2, { length: 0.22, rise: 0.82, pan });
      else if (kind === 2) for (let i = 0; i < 7; i++) blip(t + i * 0.055, base * 1.3 * (1 - i * 0.02), level * 0.7, { length: 0.035, rise: 1.1, pan });
      else { blip(t, base, level, { length: 0.12, rise: 1.5, pan }); blip(t + 0.19, base * 1.5, level, { length: 0.16, rise: 0.9, pan }); }
    },
    breach(t, strength = 1) {
      burst(t, { type: 'bandpass', from: 500, to: 3200, q: 0.5, level: 0.5 * strength, attack: 0.03, length: 0.75 });
      burst(t + 0.03, { type: 'highpass', from: 2500, to: 5200, level: 0.22 * strength, attack: 0.05, length: 1.1 });
      burst(t, { buffer: brown, type: 'lowpass', from: 600, to: 120, level: 0.5, length: 0.5 });
      // drops raining back down
      for (let i = 0; i < 38; i++) blip(t + 0.25 + Math.pow(r(), 0.8) * 1.5, 900 + r() * 2600, 0.035 * (0.3 + r()), { length: 0.015 + r() * 0.03, rise: 1.25, pan: r() * 1.6 - 0.8 });
    },
    surface(t) {
      burst(t, { from: 700, to: 2100, level: 0.18, attack: 0.04, length: 0.5 });
      bubbles(t, 8, 0.25, 0.05);
    },
    splashdown(t, strength = 1) {
      burst(t, { from: 2600, to: 600, q: 0.5, level: 0.38 * clamp(strength, 0.3, 1), attack: 0.01, length: 0.55 });
      burst(t, { buffer: brown, type: 'lowpass', from: 420, to: 90, level: 0.45, length: 0.45 });
    },
    dive(t) {
      burst(t, { buffer: brown, type: 'lowpass', from: 900, to: 90, level: 0.8, attack: 0.02, length: 0.9 });
      burst(t, { type: 'lowpass', from: 3500, to: 250, level: 0.26, attack: 0.02, length: 0.7 });
      bubbles(t + 0.08, 60, 1.3, 0.07);
    },
    breath(t) {
      bubbles(t, 26, 0.9, 0.055);
      burst(t, { buffer: pink, type: 'lowpass', from: 900, to: 300, level: 0.1, attack: 0.25, length: 1.0 });
    },
    stroke(t, strength = 1) {
      burst(t, { buffer: pink, type: 'bandpass', from: 260, to: 620, q: 0.7, level: 0.07 * strength, attack: 0.22, length: 0.62, pan: r() * 0.4 - 0.2 });
    },
    crunch(t, strength = 1, pan = 0) {
      for (let i = 0; i < 4; i++) burst(t + i * 0.028 + r() * 0.012, { from: 1900 + r() * 1800, q: 3, level: 0.2 * strength, attack: 0.002, length: 0.03 + r() * 0.025, pan });
    },
    tern(t, pan = 0) {
      for (let i = 0; i < 2 + (r() < 0.5 ? 1 : 0); i++) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const at = t + i * 0.19;
        o.frequency.setValueAtTime(2500, at);
        o.frequency.linearRampToValueAtTime(2050, at + 0.13);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.02, at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 2600;
        f.Q.value = 3;
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        o.connect(f).connect(g).connect(p).connect(airBus);
        o.start(at);
        o.stop(at + 0.16);
      }
    },
  };

  // ---------- music ----------
  function voice(t, midi, length, level, attack, type = 'triangle') {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + length - attack);
    g.gain.linearRampToValueAtTime(0.0001, t + length + 1.2);
    g.connect(musicTone);
    for (const detune of [-5, 6]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = NOTE(midi);
      o.detune.value = detune;
      o.connect(g);
      o.start(t);
      o.stop(t + length + 1.3);
    }
  }
  function pluck(t, midi, level, pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(musicTone);
    for (const [harmonic, amount, decay] of [[1, 1, 2.2], [2.01, 0.24, 0.9], [3.0, 0.07, 0.45]]) {
      const o = ctx.createOscillator();
      o.frequency.value = NOTE(midi) * harmonic;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level * amount, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(g).connect(p);
      o.start(t);
      o.stop(t + decay + 0.05);
    }
  }

  let chordAt = 0.05, chordIndex = 0, noteAt = 2.4, last = 2;
  let ternAt = 3, birdAt = 2, ashore = 0;

  return {
    ctx,
    events,
    /** Queue music (and the odd bird) up to time `until`. */
    schedule(until) {
      while (chordAt < until) {
        const chord = CHORDS[chordIndex++ % CHORDS.length];
        chord.forEach((n, i) => voice(chordAt + i * 0.09, n, CHORD_LENGTH, i === 0 ? 0.04 : 0.019, 3.2, i === 0 ? 'sine' : 'triangle'));
        chordAt += CHORD_LENGTH;
      }
      while (noteAt < until) {
        if (r() < 0.55) {
          last = clamp(last + r.int(-2, 2), 0, MELODY.length - 1);
          pluck(noteAt, MELODY[last], 0.026 + r() * 0.018, r() * 1.2 - 0.6);
          if (r() < 0.22) pluck(noteAt + 0.3, MELODY[(last + 2) % MELODY.length], 0.016, r() * 1.2 - 0.6);
        }
        noteAt += [0.6, 1.2, 1.2, 1.8, 2.4][r.int(0, 4)];
      }
      while (ternAt < until) {
        events.tern(ternAt, r() * 1.6 - 0.8);
        ternAt += 4 + r() * 9;
      }
      while (birdAt < until) {
        if (ashore > 0.3) events.bird(birdAt, r() * 1.8 - 0.9);
        birdAt += 0.8 + r() * 4.5 / Math.max(0.3, ashore);
      }
    },
    /** `under`: 1 below the surface, 0 above. `speed` in m/s. */
    /** `woodsIn`: 0 at sea or on the beach, 1 well in under the trees. `boat`: the boat's speed while aboard, else 0. */
    setState(t, under, speed = 0, smooth = 0.06, woodsIn = 0, boat = -1) {
      ashore = woodsIn;
      underBus.gain.setTargetAtTime(under, t, smooth);
      airBus.gain.setTargetAtTime((1 - under) * (1 - woodsIn * 0.72), t, smooth * 4);
      woods.gain.setTargetAtTime((1 - under) * woodsIn, t, 0.5);
      motor.gain.setTargetAtTime(boat < 0 ? 0 : 0.05 + clamp(boat / 20) * 0.1, t, 0.2);
      putter.frequency.setTargetAtTime(34 + clamp(Math.max(0, boat) / 20) * 62, t, 0.25);
      motorTone.frequency.setTargetAtTime(200 + clamp(Math.max(0, boat) / 20) * 500, t, 0.25);
      wash.gain.setTargetAtTime(boat < 0 ? 0 : clamp(boat / 16) * 0.16, t, 0.3);
      musicTone.frequency.setTargetAtTime(under > 0.5 ? 2800 : 7000, t, 0.4);
      swim.gain.setTargetAtTime(clamp(speed / 3.4) * 0.3 * under, t, 0.25);
    },
    setMuted(muted) {
      master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.08);
    },
  };
}
