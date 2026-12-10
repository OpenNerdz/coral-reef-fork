// The fresh water on the islands, checked by measurement, in three seeds: every high island has streams that
// rise inland and reach the sea, somewhere a fall of ten metres or more; water only ever runs downhill and lies
// in a bed cut for it; no tree, bush or fern stands in it; the streams are drawn. In seed 7 you also walk into a
// fall's pool and swim (never diving: it is not the sea), come up against the rock under the fall, wade a
// stream and stand on the ledge the fall comes over. Stills go to .world-check/water.
//   node scripts/water.mjs [--built] [--no-stills] [--seeds 7,3,11]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

for (const ev of ['uncaughtException', 'unhandledRejection']) process.prependListener(ev, (e) => console.log(` FAIL  the suite stopped: ${String(e?.message ?? e).split('\n')[0]}`));
const argv = process.argv.slice(2);
const stills = !argv.includes('--no-stills');
const seeds = (argv[argv.indexOf('--seeds') + 1] && argv.includes('--seeds') ? argv[argv.indexOf('--seeds') + 1] : '7,3,11').split(',').map(Number);
const out = path.resolve('.world-check/water');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1280, height: 720, timeout: 600000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });

let failed = 0, n = 0;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };

const open = async (seed) => {
  await page.goto(`${url}?hud=0&seed=${seed}&record`, { waitUntil: 'load' });
  await assertGpu(page);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
  await page.evaluate(async () => {
    window.T = {
      R: window.__reef,
      A: await import('/src/world/archipelago.js'),
      S: await import('/src/world/isle-shape.js'),
      W: await import('/src/world/streams-plan.js'),
      G: await import('/src/world/ground-plan.js'),
    };
  });
};
/** Stand at `from` looking at `to`, wait for the island's water to be built, and take a still. */
const look = async (name, view) => {
  // (the caves near where the eye lands are built whole first, as caves.js offers for fixed shots: this suite is
  // about the water, and a jump across the island would otherwise leave their building to the frames)
  await page.evaluate((c) => { const R = window.__reef; R.swimmer.script = null; R.caves?.settle?.({ position: { x: c[0][0], z: c[0][2] } }); R.setView(c[0], c[1]); for (let i = 0; i < 40; i++) R.advance(0); }, view);
  for (let k = 0; k < 120; k++) {
    if (await page.evaluate(() => { window.__reef.advance(0); return window.__reef.streams.pending === 0; })) break;
    await page.waitForTimeout(250);
  }
  if (!stills) return;
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__reef.advance(0.001)); await page.waitForTimeout(120); }
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};

for (const seed of seeds) {
  await open(seed);
  // ---------- the plan ----------
  const p = await page.evaluate(() => {
    const { A, S, W } = T;
    const high = A.ISLANDS.filter((i) => i.high), low = A.ISLANDS.filter((i) => i.kind === 'jungle' && !i.high);
    const per = (isle) => W.STREAMS.filter((s) => s.isle === isle.id);
    const reach = high.map((isle) => {
      const list = per(isle);
      const toSea = list.filter((s) => s.points.at(-1).y < 0.05).length;
      const rise = Math.max(0, ...list.map((s) => s.points[0].y));
      return { id: isle.id, n: list.length, toSea, rise };
    });
    let tallest = null;
    for (const s of W.STREAMS) for (const f of s.falls) if (!tallest || f.h > tallest.h) tallest = { h: f.h, name: f.name, stream: s.name };
    // downhill, and in a bed: the ground under the middle of the water lies below its surface
    let uphill = 0, worstUp = 0, pts = 0, dry = 0, worstDry = 0;
    for (const s of W.STREAMS) {
      const isle = A.ISLANDS[s.isle];
      for (let i = 0; i < s.points.length; i++) {
        const q = s.points[i];
        if (i && q.y > s.points[i - 1].y + 1e-6) { uphill++; worstUp = Math.max(worstUp, q.y - s.points[i - 1].y); }
        // (on the sand the stream is a film over the beach: only inland is a bed cut)
        if (S.groundAt(q.x, q.z, isle).s < 1) continue;
        pts++;
        // (a few centimetres is the ground's own mesh's error: more would show through the water)
        const gap = S.heightAt(q.x, q.z, isle) - q.y;
        if (gap > 0.04) dry++;
        worstDry = Math.max(worstDry, gap);
      }
    }
    const lows = low.map((isle) => ({ id: isle.id, n: per(isle).length, pools: W.POOLS.filter((q) => q.isle === isle.id).length }));
    return { reach, tallest, uphill, worstUp, pts, dry, worstDry, lows, ms: W.PLAN_MS.total, streams: W.STREAMS.length };
  });
  const highOk = p.reach.every((r) => r.n >= 2 && r.n <= 4 && r.toSea === r.n && r.rise > 20);
  check(`seed ${seed}: every high island has two to four streams, rising high and reaching the sea`, highOk,
    p.reach.map((r) => `isle ${r.id}: ${r.toSea}/${r.n} to the sea, from ${r.rise.toFixed(0)} m`).join('; '));
  check(`seed ${seed}: a fall of ten metres or more`, p.tallest && p.tallest.h >= 10, p.tallest ? `${p.tallest.name ?? '(unnamed)'} on ${p.tallest.stream}, ${p.tallest.h.toFixed(1)} m` : 'no falls');
  check(`seed ${seed}: every low jungle island has a stream or a pool`, p.lows.every((l) => l.n + l.pools > 0), p.lows.map((l) => `isle ${l.id}: ${l.n} streams, ${l.pools} pools`).join('; '));
  check(`seed ${seed}: water only runs downhill`, p.uphill === 0, `${p.uphill} uphill steps (worst ${p.worstUp.toFixed(3)} m)`);
  check(`seed ${seed}: the water lies in a bed cut for it`, p.dry === 0, `${p.dry} of ${p.pts} points inland with the ground over the water (more than 4 cm); its highest ${(p.worstDry * 100).toFixed(1)} cm ${p.worstDry > 0 ? 'over' : 'under'} the surface`);
  check(`seed ${seed}: planned in well under 100 ms`, p.ms < 100, `${p.ms.toFixed(1)} ms for ${p.streams} streams`);

  // ---------- nothing grows in it ----------
  const g = await page.evaluate(() => {
    const { A, S, W, G, R } = T;
    const wet = (x, z, isle) => { const y = W.waterAt(x, z); return y !== null && y > S.heightAt(x, z, isle) + 0.03; };
    let trunks = 0, wetTrunks = 0, at = '';
    const seen = new Set(), list = [];
    for (const s of W.STREAMS) {
      const isle = A.ISLANDS[s.isle];
      for (let i = 0; i < s.points.length; i += 2) {
        const q = s.points[i];
        list.length = 0;
        R.island.forest.trunksNear(q.x, q.z, q.w * 0.5 + 6, list);
        for (const t of list) {
          const k = `${t.x.toFixed(2)},${t.z.toFixed(2)}`;
          if (seen.has(k)) continue;
          seen.add(k);
          trunks++;
          if (wet(t.x, t.z, isle)) { wetTrunks++; at = `${s.name} at ${t.x.toFixed(0)}, ${t.z.toFixed(0)}`; }
        }
      }
    }
    // the undergrowth, planted afresh in every cell a stream or pool crosses
    const cells = new Map();
    for (const s of W.STREAMS) for (const q of s.points) {
      const ci = Math.floor(q.x / G.CELL), cj = Math.floor(q.z / G.CELL);
      cells.set(`${ci},${cj}`, [ci, cj, A.ISLANDS[s.isle]]);
    }
    const names = G.SPECIES.map((sp) => sp.name);
    let plants = 0, wetPlants = 0, bank = 0, which = {};
    for (const [ci, cj, isle] of cells.values()) {
      const cell = G.makeCell(ci, cj, isle);
      G.plantCell(cell, 0);
      G.plantCell(cell, 1);
      cell.data.forEach((d, sp) => {
        if (!d || !d.n) return;
        const stride = d.arr.length / d.n, name = names[sp];
        if (name === 'rock' || name === 'outcrop') return;
        for (let i = 0; i < d.n; i++) {
          const x = d.arr[i * stride], z = d.arr[i * stride + 2];
          plants++;
          const w = W.wetAt(x, z);
          if (w > 0.15 && w < 0.8) bank++;
          if (wet(x, z, isle)) { wetPlants++; which[name] = (which[name] ?? 0) + 1; }
        }
      });
    }
    return { trunks, wetTrunks, at, plants, wetPlants, which, bank, cells: cells.size };
  });
  check(`seed ${seed}: no tree stands in a stream or a pool`, g.trunks > 50 && g.wetTrunks === 0, `${g.trunks} trunks near the water, ${g.wetTrunks} in it ${g.at}`);
  check(`seed ${seed}: no bush, fern or grass grows in the water; the banks are planted`, g.wetPlants === 0 && g.bank > g.cells * 4,
    `${g.plants} plants in ${g.cells} cells along the water, ${g.bank} on its banks, ${g.wetPlants} in it ${JSON.stringify(g.which)}`);

  // ---------- the views of the tallest fall: the water is drawn ----------
  const V = await page.evaluate(() => {
    const { A, S, W } = T;
    let best = null;
    for (const isle of A.ISLANDS) {
      const plan = W.planOf(isle);
      if (!plan) continue;
      for (const s of plan.streams) for (const f of s.falls) if (!best || f.h > best.f.h) best = { s, f, isle };
    }
    const { s, f, isle } = best, b = f.pool, P = s.pts;
    const g = (x, z) => S.heightAt(x, z, isle);
    const V = {};
    const ex = b.x - b.ux * (b.r + 3), ez = b.z - b.uz * (b.r + 3);
    V.pool = [[ex, Math.max(g(ex, ez), b.y) + 1.68, ez], [f.x, f.y - f.h * 0.45, f.z]];
    let i = f.a + 1;
    while (i < P.length - 2 && Math.hypot(P[i].x - b.x, P[i].z - b.z) < 40) i++;
    const q = P[i], dx = P[i + 1].x - P[i - 1].x, dz = P[i + 1].z - P[i - 1].z, L = Math.hypot(dx, dz);
    const vx = q.x - (dz / L) * (q.hw + 2.5), vz = q.z + (dx / L) * (q.hw + 2.5);
    V.valley = [[vx, g(vx, vz) + 1.68, vz], [f.x, f.y - f.h * 0.4, f.z]];
    const sea = P.at(-1), up = P[Math.max(0, P.length - 30)], mx = up.x - sea.x, mz = up.z - sea.z, ml = Math.hypot(mx, mz);
    const bx = sea.x + (mx / ml) * 4 - (mz / ml) * 7, bz = sea.z + (mz / ml) * 4 + (mx / ml) * 7;
    V.mouth = [[bx, Math.max(0.3, g(bx, bz)) + 1.68, bz], [up.x, up.y + 1, up.z]];
    V.air = [[b.x - b.ux * 45 - b.uz * 30, f.y + 35, b.z - b.uz * 45 + b.ux * 30], [b.x + b.ux * 10, b.y, b.z + b.uz * 10]];
    return V;
  });
  await look(`s${seed}-pool`, V.pool);
  const drawn = await page.evaluate(() => {
    const R = T.R;
    let meshes = 0, tris = 0;
    R.streams.group.traverse((o) => { if (o.isMesh && o.visible) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3 * (o.count ?? 1); } });
    return { meshes, tris: Math.round(tris), pending: R.streams.pending };
  });
  check(`seed ${seed}: the island's water is built and drawn when you come near`, drawn.pending === 0 && drawn.meshes >= 4, `${drawn.meshes} meshes, ${drawn.tris} triangles`);
  if (seed === seeds[0]) for (const v of ['valley', 'mouth', 'air']) await look(`s${seed}-${v}`, V[v]);

  // ---------- in seed 7, in the water ----------
  if (seed !== seeds[0]) continue;
  const w = await page.evaluate(() => {
    const { A, S, W, R } = T;
    const sw = R.swimmer, eye = () => R.camera.position;
    let best = null;
    for (const isle of A.ISLANDS) {
      const plan = W.planOf(isle);
      if (!plan) continue;
      for (const s of plan.streams) for (const f of s.falls) if (f.pool.depth > 1.6 && (!best || f.h > best.f.h)) best = { s, f, isle, plan };
    }
    const { f, isle, s } = best, b = f.pool;
    const run = (frames, fn) => { for (let i = 0; i < frames; i++) { R.advance(1 / 60); fn?.(); } };
    const r = {};
    // 1. walk in off the bank: a way down to the water where the ground is low, round the far side of the pool
    let start = null;
    for (let k = 0; k <= 24 && !start; k++) {
      const a = Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.12;
      const dx = b.ux * Math.cos(a) - b.uz * Math.sin(a), dz = b.uz * Math.cos(a) + b.ux * Math.sin(a);
      const x = b.x + dx * (b.r + 2), z = b.z + dz * (b.r + 2), y = S.heightAt(x, z, isle);
      if (y > b.y + 0.05 && y < b.y + 1.3 && W.waterAt(x, z) === null) start = [x, y, z];
    }
    if (!start) return { none: 'no bank to walk in from' };
    R.caves?.settle?.({ position: { x: b.x, z: b.z } });
    sw.setPose([start[0], start[1] + 1.68, start[2]], [b.x, b.y + 1, b.z]);
    sw.release();
    sw.script = { forward: 1, strafe: 0, rise: 0, turn: 0, boost: false };
    const states = new Set();
    run(300, () => states.add(sw.state));
    r.walkedIn = { states: [...states], state: sw.state, eye: eye().y - b.y };
    // 2. no diving: it is a pool, not the sea
    sw.script = { forward: 0, strafe: 0, rise: -1, turn: 0, boost: false };
    const dive = new Set();
    let low = Infinity;
    run(120, () => { dive.add(sw.state); low = Math.min(low, eye().y - b.y); });
    r.dive = { states: [...dive], low };
    // 3. swim at the fall: the rock under it stops you, you do not climb it nor pass into it
    const lx = f.x - eye().x, lz = f.z - eye().z;
    sw.steer(Math.atan2(-lx, -lz), 0);
    sw.script = { forward: 1, strafe: 0, rise: 0, turn: 0, boost: true };
    let into = -Infinity, high = -Infinity, climbed = false;
    run(600, () => {
      const p = eye(), dx = p.x - b.x, dz = p.z - b.z;
      const phi = Math.atan2(dz * b.ux - dx * b.uz, dx * b.ux + dz * b.uz);
      if (Math.abs(phi) < Math.min(b.tP, b.tN)) into = Math.max(into, Math.hypot(dx, dz) - (W.faceRadius(b, phi) + W.faceWob(b, phi)));
      high = Math.max(high, p.y - b.y);
      if (sw.state === 'land' && p.y - b.y > 2.5) climbed = true;
    });
    r.face = { into, high, climbed };
    // 4. wade a stream: a run a little way below the pool, shallower than a metre
    let wade = null;
    for (let i = f.a + 6; i < s.pts.length && !wade; i++) {
      const q = s.pts[i];
      if (q.depth > 0.3 && q.depth < 0.9 && !q.pool && q.k > 6 && W.waterAt(q.x, q.z) !== null) wade = q;
    }
    if (wade) {
      R.caves?.settle?.({ position: { x: wade.x, z: wade.z } });
      sw.setPose([wade.x, wade.y + 1.68, wade.z], [wade.x + wade.dx * 5, wade.y + 1, wade.z + wade.dz * 5]);
      sw.release();
      sw.script = { forward: 0.6, strafe: 0, rise: 0, turn: 0, boost: false };
      run(90);
      const fl = Math.max(S.heightAt(eye().x, eye().z, isle), W.rockAt(eye().x, eye().z));
      r.wade = { state: sw.state, wading: sw.wading, eye: eye().y - fl, depth: wade.depth };
    }
    // 5. stand on the ledge the fall comes over, beside the stream: the rock holds you up, not the hollow under it
    let ledge = null;
    for (const side of [1, -1]) for (let a = 0.35; a < 1.2 && !ledge; a += 0.1) {
      const phi = a * side, rf = W.faceRadius(b, phi) + W.faceWob(b, phi) + 2;
      const dx = b.ux * Math.cos(phi) - b.uz * Math.sin(phi), dz = b.uz * Math.cos(phi) + b.ux * Math.sin(phi);
      const x = b.x + dx * rf, z = b.z + dz * rf, top = W.rockAt(x, z), ground = S.heightAt(x, z, isle);
      if (top > ground + 0.5 && top > b.y + 3 && W.waterAt(x, z) === null) ledge = { x, z, top, ground };
    }
    if (ledge) {
      sw.setPose([ledge.x, ledge.top + 1.68, ledge.z], [b.x, b.y, b.z]);
      sw.release();
      sw.script = null;
      run(60);
      r.ledge = { eye: eye().y - ledge.top, over: ledge.top - ledge.ground, state: sw.state };
    }
    sw.script = null;
    r.fall = `${f.name ?? 'a fall'} ${f.h.toFixed(1)} m, pool ${b.depth.toFixed(1)} m deep`;
    return r;
  });
  if (w.none) check('the pool can be walked into', false, w.none);
  else {
    const wi = w.walkedIn;
    check('walk off the bank into a fall\'s pool and swim, eyes just over its water', wi.states.includes('land') && wi.state === 'float' && Math.abs(wi.eye - 0.34) < 0.25,
      `${w.fall}: ${wi.states.join(' → ')}, eyes ${wi.eye.toFixed(2)} m over the pool`);
    check('no diving in fresh water', !w.dive.states.includes('under') && w.dive.low > 0.05, `${w.dive.states.join(', ')}; lowest eye ${w.dive.low.toFixed(2)} m over the water`);
    check('the rock under the fall is a wall: not climbed, not swum into', !w.face.climbed && w.face.into < 0.3 && w.face.high < 1,
      `closest ${(-w.face.into).toFixed(2)} m short of the face, highest eye ${w.face.high.toFixed(2)} m over the pool`);
    check('wade a stream on foot', w.wade && w.wade.state === 'land' && w.wade.wading > 0.15 && w.wade.eye > 1 && w.wade.eye < 1.75,
      w.wade ? `${w.wade.depth.toFixed(2)} m deep: ${w.wade.state}, wading ${w.wade.wading.toFixed(2)}, eye ${w.wade.eye.toFixed(2)} m over the bed` : 'no shallow run found');
    check('stand on the rock the fall comes over', !w.ledge || (w.ledge.state === 'land' && Math.abs(w.ledge.eye - 1.68) < 0.25),
      w.ledge ? `eye ${w.ledge.eye.toFixed(2)} m over the rock, which stands ${w.ledge.over.toFixed(1)} m over the ground under it` : 'no ledge over a hollow here');
  }
}

// ---------- the sound: a stream heard before it is seen; a fall roaring near and heard far ----------
{
  await page.goto(`${url}scripts/blank.html?seed=${seeds[0]}`);
  const a = await page.evaluate(async () => {
    const W = await import('/src/world/streams-plan.js');
    const A = await import('/src/world/archipelago.js');
    // what live.js is told at distances from the tallest fall's foot and from a stream (over land)
    let best = null;
    for (const s of W.STREAMS) for (const f of s.falls) if (!best || f.h > best.f.h) best = { s, f };
    const { s, f } = best, o = {};
    const fallAt = (d) => {
      for (let k = 0; k < 72; k++) { const a = (k / 72) * Math.PI * 2, x = f.foot.x + Math.cos(a) * d, z = f.foot.z + Math.sin(a) * d; if (A.floorAt(x, z) > 1) return W.soundsNear(x, z, o).fall; }
      return W.soundsNear(f.foot.x + d, f.foot.z, o).fall;
    };
    // out from a point of the stream, square to it, on a side where at 120 m no water at all is nearer than 105 m
    // (on a crowded island another stream would be heard there, and rightly)
    const away = (x, z) => { let m = Infinity; for (const t of W.STREAMS) for (const u of t.points) m = Math.min(m, Math.hypot(u.x - x, u.z - z)); return m; };
    let line = null;
    for (const fr of [0.6, 0.45, 0.75, 0.3, 0.85]) for (const side of [1, -1]) {
      if (line) break;
      const i = Math.floor(s.points.length * fr), p = s.points[i], q = s.points[i + 1];
      const dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz);
      const at = (d) => [p.x - side * (dz / l) * (p.w / 2 + d), p.z + side * (dx / l) * (p.w / 2 + d)];
      if (away(...at(120)) > 105) line = at;
    }
    line ??= ((p) => (d) => [p.x + p.w / 2 + d, p.z])(s.points[Math.floor(s.points.length * 0.6)]);
    const streamAt = (d) => W.soundsNear(...line(d), o).stream;
    const lab = await import('/scripts/audio-lab.js');
    const { results, errors } = await lab.run(['waterfall'], { parallel: 1 });
    const r = results[0];
    return {
      fall: [20, 100, 260].map(fallAt), stream: [0, 30, 60, 120].map(streamAt), h: f.h,
      lab: r && { water: r.water, lufs: r.lufs, peak: r.peak.true, clips: r.clips, clicks: r.clicks }, errors,
    };
  });
  const db = (v) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(0)} dB` : 'silent');
  check('a stream is heard through the trees before it is seen, and not from far', a.stream[2] > 0.02 && a.stream[3] < 0.02,
    `stream level at its bank, 30, 60, 120 m: ${a.stream.map(db).join(', ')}`);
  check('a fall roars near and carries far', a.fall[0] > 0.5 && a.fall[2] > 0.08,
    `the ${a.h.toFixed(0)} m fall at 20, 100, 260 m: ${a.fall.map(db).join(', ')}`);
  const L = a.lab;
  check('walking up to the fall: louder all the way, and clean', L && L.water.pool > L.water.far + 6 && L.water.bank > L.water.far && L.clips === 0 && L.peak <= -1 && !a.errors.length,
    L ? `world ${L.water.far.toFixed(1)} LUFS 260 m off, ${L.water.bank.toFixed(1)} on the stream's bank, ${L.water.pool.toFixed(1)} at the pool; mix ${L.lufs.toFixed(1)} LUFS, true peak ${L.peak.toFixed(1)} dBTP, ${L.clicks} clicks` : `no render: ${a.errors.join(' | ')}`);
}

if (problems.length) console.log([...new Set(problems)].slice(0, 8).join('\n'));
check('no page errors', !problems.some((p) => p.startsWith('pageerror')), `${problems.length} messages`);
console.log(`\n${n - failed} of ${n} water checks passed`);
await bye(failed ? 1 : 0);
