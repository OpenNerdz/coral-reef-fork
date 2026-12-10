// The caves and the things to find inland, checked by measurement on three worlds (seeds 7, 11 and 23): every
// high island has a sea cave, a hill cave and something on its summit; a walker gets in at every cave's mouth
// (at a sea cave, swimming in from open water and wading up its bank of shingle) and on to its end, and cannot
// walk into the rock beside the mouth nor through the passage's walls; by day the
// end is dark and the torch (L) lights it; the landmarks stand on level ground, clear of water, with nothing
// growing through them. Stills go to .world-check/caves.
//   node scripts/caves.mjs [--built] [--no-stills]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

for (const ev of ['uncaughtException', 'unhandledRejection']) process.prependListener(ev, (e) => console.log(` FAIL  the suite stopped: ${String(e?.message ?? e).split('\n')[0]}`));
const argv = process.argv.slice(2);
const stills = !argv.includes('--no-stills');
const out = path.resolve('.world-check/caves');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 960, height: 540, timeout: 600000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });

let failed = 0, n = 0;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };

/** Loads a world, frozen, with the helpers the checks use. */
const open = async (seed) => {
  await page.goto(`${url}?hud=0&creature=off&seed=${seed}`, { waitUntil: 'load' });
  await assertGpu(page);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
  await page.evaluate(async () => {
    const R = window.__reef;
    R.freeze();
    const [S, A, P, L, G, DL, GM, SP] = await Promise.all(['/src/world/isle-shape.js', '/src/world/archipelago.js', '/src/world/caves-plan.js',
      '/src/world/landmarks-plan.js', '/src/world/ground-plan.js', '/src/render/depth-light.js', '/src/world/ground-material.js',
      '/src/world/streams-plan.js'].map((m) => import(m)));
    const T = (window.T = { R, S, A, P, L, G, DL, STRIDE: GM.STRIDE, wetAt: SP.wetAt });
    const fov = R.camera.fov;
    let t = 0;
    T.place = (from, to) => { R.swimmer.script = null; R.setView(from, to); R.swimmer.release(); };
    T.go = (input) => { R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false, ...input }; };
    // the walker alone, sixty steps a second, nothing drawn
    T.walk = (sec, each) => { for (let i = 0, k = Math.round(sec * 60); i < k; i++) { t += 1 / 60; R.swimmer.update(1 / 60, t, fov); if (each?.() === false) return; } };
    T.me = () => R.swimmer.position;
    /** Whether the walker's feet are inside a cave's rock: under its top, outside the open passage. */
    T.inRock = (c) => {
      const m = T.me(), q = P.project(c, m.x, m.z), [s] = P.frame(c, m.x, m.z), top = P.topAt(c, m.x, m.z);
      return s > 0.5 && q.lat > q.hw + 0.3 && top !== null && m.y - 1.68 < top - 0.5;
    };
  });
};

const level = async (top, bottom, name = null) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__reef.advance(0)); await page.waitForTimeout(80); }
  await page.waitForTimeout(300);
  const buf = await page.screenshot(name && stills ? { path: path.join(out, `${name}.png`) } : {});
  return page.evaluate(async ([b64, top, bottom]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const y0 = Math.floor(img.height * top), y1 = Math.floor(img.height * bottom);
    const d = x.getImageData(0, y0, img.width, y1 - y0).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return s / (d.length / 4);
  }, [buf.toString('base64'), top, bottom]);
};

for (const seed of [7, 11, 23]) {
  await open(seed);
  console.log(`seed ${seed}`);

  // ---------- 1. where they are ----------
  {
    const r = await page.evaluate(() => {
      const { A, P, L, S } = T;
      const high = A.ISLANDS.filter((i) => i.high);
      const isles = high.map((isle) => {
        // the summit: the highest point of the island's chart
        let top = -Infinity;
        for (const y of isle.chart.data) top = Math.max(top, y);
        const look = L.LANDMARKS.find((m) => m.isle === isle.id && m.kind === 'lookout');
        return {
          id: isle.id, sea: P.CAVES.filter((c) => c.isle === isle.id && c.kind === 'sea').length, hill: P.CAVES.filter((c) => c.isle === isle.id && c.kind === 'hill').length,
          below: look ? +(top - look.y).toFixed(1) : null,
        };
      });
      const jungle = A.ISLANDS.filter((i) => i.kind === 'jungle' && !i.high).map((isle) => P.CAVES.filter((c) => c.isle === isle.id).length);
      const ruins = L.LANDMARKS.filter((m) => ['terrace', 'tower', 'stones', 'hut'].includes(m.kind));
      const left = L.LANDMARKS.filter((m) => ['camp', 'hull'].includes(m.kind));
      const shaped = P.CAVES.every((c) => ['sea', 'hill'].includes(c.kind) && c.name && [c.x, c.y, c.z, c.r, c.end.x, c.end.y, c.end.z].every(Number.isFinite))
        && L.LANDMARKS.every((m) => m.kind && m.name && [m.x, m.y, m.z, m.r].every(Number.isFinite) && Number.isInteger(m.isle));
      // the end of each cave: a level bit of floor (for whatever is left there)
      let worstEnd = 0;
      for (const c of P.CAVES) {
        const isle = A.ISLANDS.find((i) => i.id === c.isle);
        for (let k = 0; k < 8; k++) worstEnd = Math.max(worstEnd, Math.abs(S.heightAt(c.end.x + Math.cos(k) * 0.8, c.end.z + Math.sin(k) * 0.8, isle) - c.end.y));
      }
      return { isles, jungle, ruins: ruins.length, ruinKinds: new Set(ruins.map((m) => m.kind)).size, left: left.length, caves: P.CAVES.length, marks: L.LANDMARKS.length, shaped, worstEnd };
    });
    check('every high island has a sea cave and a hill cave', r.isles.every((i) => i.sea >= 1 && i.hill >= 1), r.isles.map((i) => `isle ${i.id}: ${i.sea} sea, ${i.hill} hill`).join('; '));
    check('every high island has its summit lookout, on the top', r.isles.every((i) => i.below !== null && i.below < 3), r.isles.map((i) => `${i.below} m under the top`).join(', '));
    check('the low jungle islands have hill caves', r.jungle.every((k) => k >= 1), r.jungle.join(', '));
    check('two to four ruins, of at least two kinds; one or two things left behind', r.ruins >= 2 && r.ruins <= 4 && r.ruinKinds >= 2 && r.left >= 1 && r.left <= 2, `${r.ruins} ruins of ${r.ruinKinds} kinds, ${r.left} left behind`);
    check('CAVES and LANDMARKS are complete records', r.shaped, `${r.caves} caves, ${r.marks} landmarks`);
    check('each cave ends on level floor', r.worstEnd < 0.2, `worst ${(r.worstEnd * 100).toFixed(0)} cm in 0.8 m`);
  }

  // ---------- 2. into every cave ----------
  {
    const r = await page.evaluate(() => {
      const { R, P, S } = T;
      const res = [];
      for (const c of P.CAVE_PLANS) {
        const H = (x, z) => S.heightAt(x, z, c.isle);
        const stand = (s, l) => { const [x, z] = P.toWorld(c, s, l); return [x, Math.max(H(x, z), 0) + 1.68, z]; };
        // from before the mouth (in the water before a sea cave) in, along the passage, to the end
        const from = stand(c.kind === 'sea' ? -P.BANK - 3 : -8, 0), first = P.toWorld(c, 4, 0);
        T.place(from, [first[0], from[1], first[1]]);
        const way = [...c.pts.slice(1).map((p) => ({ x: p.x, z: p.z })), { x: c.end.x, z: c.end.z }];
        let k = 0, best = Infinity, inside = false, rock = 0;
        T.go({ forward: 1 });
        T.walk(60, () => {
          const m = T.me();
          while (k < way.length - 1 && Math.hypot(way[k].x - m.x, way[k].z - m.z) < 1.6) k++;
          R.swimmer.steer(Math.atan2(-(way[k].x - m.x), -(way[k].z - m.z)), 0);
          if (P.frame(c, m.x, m.z)[0] > 2) inside = true;
          if (T.inRock(c)) rock++;
          best = Math.min(best, Math.hypot(c.end.x - m.x, c.end.z - m.z));
          return best > 0.9;
        });
        // beside the mouth, straight at the rock, either side
        let beside = 0;
        for (const sgn of [-1, 1]) {
          const lat = sgn * (c.pts[1].hw + 2.5), b0 = stand(-9, lat), b1 = P.toWorld(c, 12, lat);
          T.place(b0, [b1[0], b0[1], b1[1]]);
          T.go({ forward: 1 });
          T.walk(6, () => { R.swimmer.steer(Math.atan2(-(b1[0] - T.me().x), -(b1[1] - T.me().z)), 0); if (T.inRock(c)) beside++; });
        }
        // in the passage, shouldering into each wall
        const a = c.pts[2], b = c.pts[3];
        const hd = Math.atan2(-(b.x - a.x), -(b.z - a.z));
        let wall = -Infinity;
        for (const dir of [-1, 1]) {
          T.place([a.x, Math.max(H(a.x, a.z), 0) + 1.68, a.z], [b.x, H(a.x, a.z) + 1.68, b.z]);
          T.go({ strafe: dir });
          T.walk(4, () => { R.swimmer.steer(hd, 0); const q = P.project(c, T.me().x, T.me().z); wall = Math.max(wall, q.lat - q.hw); });
        }
        res.push({ id: c.id, kind: c.kind, inside, reached: best, rock, beside, wall });
      }
      T.go({});
      return res;
    });
    const missed = r.filter((c) => c.reached > 1.2);
    check('a walker gets in at every cave\'s mouth', r.every((c) => c.inside), r.filter((c) => !c.inside).map((c) => `cave ${c.id} (${c.kind}) not entered`).join(', ') || `${r.length} caves`);
    check('and on to every cave\'s end', !missed.length, missed.map((c) => `cave ${c.id} (${c.kind}) stopped ${c.reached.toFixed(1)} m short`).join(', ') || `all within ${Math.max(...r.map((c) => c.reached)).toFixed(2)} m`);
    check('never through the rock on the way', r.every((c) => c.rock === 0), r.filter((c) => c.rock).map((c) => `cave ${c.id}: ${c.rock} steps`).join(', '));
    check('the rock beside a mouth stops a walker', r.every((c) => c.beside === 0), r.filter((c) => c.beside).map((c) => `cave ${c.id}: ${c.beside} steps in the rock`).join(', '));
    check('a passage\'s walls hold', r.every((c) => c.wall < 0.15), `furthest ${Math.max(...r.map((c) => c.wall)).toFixed(2)} m past a wall's foot`);
  }

  // ---------- 3. the landmarks' ground ----------
  {
    const r = await page.evaluate(async () => {
      const { R, L, S, G } = T;
      const res = [];
      for (const p of L.LANDMARK_PLANS) {
        const inland = !['hull', 'post', 'dinghy', 'shelter'].includes(p.kind);
        // level: the pad's ground across most of it
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < 40; k++) {
          const a = k * 2.39996, d = p.r * 0.85 * Math.sqrt(k / 39);
          const y = S.heightAt(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, p.isle);
          lo = Math.min(lo, y); hi = Math.max(hi, y);
        }
        // what grows: the ground's planting of every cell the pad touches, as the undergrowth plants it, and the trees
        let plant = Infinity, what = '';
        for (let ci = Math.floor((p.x - p.r) / G.CELL); ci <= Math.floor((p.x + p.r) / G.CELL); ci++) {
          for (let cj = Math.floor((p.z - p.r) / G.CELL); cj <= Math.floor((p.z + p.r) / G.CELL); cj++) {
            const cell = G.makeCell(ci, cj, p.isle);
            G.plantCell(cell, 0);
            G.plantCell(cell, 1);
            cell.data.forEach((d, sp) => {
              for (let i = 0; i < (d?.n ?? 0); i++) {
                const dd = Math.hypot(d.arr[i * T.STRIDE] - p.x, d.arr[i * T.STRIDE + 2] - p.z);
                if (dd < plant) { plant = dd; what = G.SPECIES[sp].name; }
              }
            });
          }
        }
        const trunks = R.island.forest.trunksNear(p.x, p.z, p.r, []).filter((t) => Math.hypot(t.x - p.x, t.z - p.z) < p.r);
        let wet = 0;
        for (let k = 0; k < 13; k++) { const a = k * 2.39996, d = p.r * Math.sqrt(k / 12); wet = Math.max(wet, T.wetAt(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d)); }
        res.push({ id: p.id, kind: p.kind, inland, flat: hi - lo, plant, what, trunks: trunks.length, r: p.r, wet });
      }
      return res;
    });
    const inland = r.filter((m) => m.inland);
    check('the inland landmarks stand on level ground', inland.every((m) => m.flat < 0.12), inland.map((m) => `${m.kind} ${(m.flat * 100).toFixed(0)} cm`).join(', '));
    check('nothing grows through a landmark', r.every((m) => m.plant > m.r && m.trunks === 0),
      r.filter((m) => !(m.plant > m.r && m.trunks === 0)).map((m) => `${m.kind}: ${m.what} ${m.plant.toFixed(1)} m from its middle, ${m.trunks} trunks`).join(', ') || `nearest plant ${Math.min(...r.map((m) => m.plant - m.r)).toFixed(1)} m beyond a pad's edge`);
    check('no landmark stands in water', r.every((m) => m.wet < 0.05), `wettest ${Math.max(...r.map((m) => m.wet)).toFixed(2)}`);
  }

  // ---------- 4. dark at the end by day, and the torch (seed 7: a sea cave and a hill cave) ----------
  if (seed === 7) {
    for (const kind of ['sea', 'hill']) {
      const view = await page.evaluate((kind) => {
        const { R, P, S, DL } = T;
        const c = P.CAVE_PLANS.find((q) => q.kind === kind);
        const H = (x, z) => S.heightAt(x, z, c.isle);
        const dx = c.end.x - c.chamber.x, dz = c.end.z - c.chamber.z, dl = Math.hypot(dx, dz) || 1;
        const sx = c.end.x - (dx / dl) * 3.5, sz = c.end.z - (dz / dl) * 3.5;
        T.place([sx, H(sx, sz) + 1.68, sz], [c.end.x, H(c.end.x, c.end.z) + 0.4, c.end.z]);
        T.go({});
        R.caves.settle(R.camera);
        DL.DEEP.manual = null;
        for (let i = 0; i < 30; i++) R.advance(1 / 30);
        DL.settleEye();
        R.advance(0);
        return { id: c.id, cave: DL.DEEP.cave, torch: DL.DEEP.torchOn };
      }, kind);
      const dark = await level(0.15, 1, `s7-${kind}-end`);
      // the lamp: the L key
      await page.keyboard.press('KeyL');
      const lit = await page.evaluate(() => { for (let i = 0; i < 20; i++) T.R.advance(1 / 30); return T.DL.DEEP.torchOn; });
      const bright = await level(0.15, 1, `s7-${kind}-end-torch`);
      await page.keyboard.press('KeyL');
      const off = await page.evaluate(() => { T.R.advance(1 / 30); return !T.DL.DEEP.torchOn; });
      check(`by day the end of a ${kind} cave is dark`, view.cave < 0.5 && dark < 22, `cave ${view.id}: daylight there ${view.cave.toFixed(2)}, picture ${dark.toFixed(1)} of 255`);
      check(`and the torch (L) lights it`, lit && off && bright > dark * 2 && bright > 18, `${dark.toFixed(1)} dark, ${bright.toFixed(1)} with the torch`);
    }
    // stills: a sea cave and a hill cave from outside, and each kind of landmark
    if (stills) {
      const views = await page.evaluate(() => {
        const { P, S, L } = T;
        const V = {};
        for (const kind of ['sea', 'hill']) {
          const c = P.CAVE_PLANS.find((q) => q.kind === kind), H = (x, z) => Math.max(0, S.heightAt(x, z, c.isle));
          const [x, z] = P.toWorld(c, kind === 'sea' ? -24 : -16, 6), [tx, tz] = P.toWorld(c, 4, 0);
          V[`${kind}-mouth`] = [[x, H(x, z) + 1.68, z], [tx, H(tx, tz) + 2, tz]];
        }
        for (const p of L.LANDMARK_PLANS) {
          if (V[p.kind]) continue;
          const a = p.yaw - Math.PI / 2 - 0.5, d = p.r + 1.5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
          V[p.kind] = [[x, Math.max(0, S.heightAt(x, z, p.isle)) + 1.68, z], [p.x, p.y + 0.8, p.z]];
        }
        T.V = V;
        return Object.keys(V);
      });
      for (const v of views) {
        await page.evaluate((v) => { T.place(...T.V[v]); T.go({}); T.R.caves.settle(T.R.camera); T.R.landmarks.settle(T.R.camera); for (let i = 0; i < 20; i++) T.R.advance(0); T.DL.settleEye(); }, v);
        await level(0, 1, `s7-${v}`);
      }
    }
  }
}

if (problems.length) console.log([...new Set(problems)].slice(0, 8).join('\n'));
check('no page errors', !problems.some((p) => p.startsWith('pageerror')), `${problems.length} messages`);
console.log(`\n${n - failed} of ${n} cave checks passed`);
await bye(failed ? 1 : 0);
