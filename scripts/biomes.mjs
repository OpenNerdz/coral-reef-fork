// The islands' characters (biome.js), checked by measurement on three seeds: each world deals at least three
// kinds of island among its wooded ones; islands of different kinds look different, from the air (the colour of
// their land) and from inside (how much sky the trees leave); the high islands thin out to open ground at the
// top; nothing grows in fresh water, on a cave's or a landmark's ground, on a volcano's lava or (beach things) in
// the mangroves' mud; seen from far off an island keeps the colour it has close to; and no page errors.
// Stills go to .world-check/biomes.
//   node scripts/biomes.mjs [--built] [--no-stills] [--seeds 7,11,23]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

// a crash (a page that never got ready, say) still leaves a FAIL line saying why, for all.mjs to show
for (const ev of ['uncaughtException', 'unhandledRejection']) process.prependListener(ev, (e) => console.log(` FAIL  the suite stopped: ${String(e?.message ?? e).split('\n')[0]}`));
const argv = process.argv.slice(2);
const stills = !argv.includes('--no-stills');
const seedsAt = argv.indexOf('--seeds');
const SEEDS = seedsAt >= 0 ? argv[seedsAt + 1].split(',').map(Number) : [7, 11, 23];
const out = path.resolve('.world-check/biomes');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1280, height: 720, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });

let failed = 0, n = 0;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const f2 = (v) => v.toFixed(2);

/** Loads a seed's world, frozen, with the forest ready, and the helpers the checks use. */
const open = async (seed) => {
  await page.goto(`${url}?hud=0&creature=off&seed=${seed}&record`, { waitUntil: 'load' });
  await assertGpu(page);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 240000 });
  await page.waitForFunction(() => window.__reef.island.forest?.ready, null, { timeout: 120000 });
  await page.evaluate(async () => {
    const R = window.__reef;
    const A = await import('/src/world/archipelago.js');
    const S = await import('/src/world/isle-shape.js');
    const B = await import('/src/world/biome.js');
    const St = await import('/src/world/streams-plan.js');
    const Lm = await import('/src/world/landmarks-plan.js');
    const O = await import('/src/render/optics.js');
    window.T = { R, A, S, B, St, Lm, O };
    T.view = (v) => { R.swimmer.script = null; R.setView(...v); for (let i = 0; i < 40; i++) R.advance(0); };
    // an island's views: from the air off its beach, from inside looking up into the trees, and one patch of it
    // from near and from far along the same line
    T.views = (isle) => {
      const h = (x, z) => S.heightAt(x, z, isle);
      const home = A.ISLANDS[0];
      let a = Math.atan2(home.z - isle.z, home.x - isle.x), bs = -Infinity;
      // the bearing nearest home with a beach, not a sea cliff, and dry ground inland
      for (let k = 0; k < 36; k++) {
        const b = a + (k / 36) * Math.PI * 2, w = S.beachWidth(b, isle), at = S.placeAt(b, w + 30, isle);
        const s = (1 - S.seaCliff(b, isle)) * 2 + Math.min(1, w / 12) + 0.3 * Math.cos(b - a) - (St.wetAt(at.x, at.z) > 0.05 || Lm.keepClear(isle, at.x, at.z, 8) ? 2 : 0);
        if (s > bs) { bs = s; a = b; }
      }
      const c = Math.cos(a), s = Math.sin(a), edge = S.coastline(a, isle), w = S.beachWidth(a, isle);
      const V = {};
      const lift = isle.high ? 140 : 70;
      V.air = [[isle.x + c * (edge + 120), lift, isle.z + s * (edge + 120)], [isle.x + c * edge * 0.2, 0, isle.z + s * edge * 0.2]];
      // inside: the clearest spot 25 to 45 m in from the top of the beach, looking up the way in at 35 degrees
      const F = R.island.forest;
      let p = S.placeAt(a, w + 30, isle), best = -1;
      for (let d = 25; d <= 45; d += 2.5) for (const da of [-0.08, -0.04, 0, 0.04, 0.08]) {
        const q = S.placeAt(a + da, w + d, isle);
        if (St.wetAt(q.x, q.z) > 0.05 || Lm.keepClear(isle, q.x, q.z, 6)) continue;
        let m = 6;
        for (const t of F.trunksNear(q.x, q.z, 6, [])) m = Math.min(m, Math.hypot(t.x - q.x, t.z - q.z) - t.r);
        if (m > best) { best = m; p = q; }
      }
      const y = h(p.x, p.z) + 1.68;
      V.up = [[p.x, y, p.z], [p.x - c * 10, y + 7, p.z - s * 10]];
      // a patch 30 m in from the top of the beach, from 70 m and from 700 m out, 25 degrees up, on a bearing with
      // a beach and no other island in the way
      let b = a, bb = -Infinity;
      for (let k = 0; k < 36; k++) {
        const g = (k / 36) * Math.PI * 2, gc = Math.cos(g), gs = Math.sin(g), q = S.placeAt(g, S.beachWidth(g, isle) + 30, isle);
        let clear = 1e9;
        for (const o of A.ISLANDS) {
          if (o === isle) continue;
          const ox = o.x - q.x, oz = o.z - q.z, along = Math.max(0, Math.min(700, ox * gc + oz * gs));
          clear = Math.min(clear, Math.hypot(ox - gc * along, oz - gs * along) - o.r * 1.3);
        }
        const sc = (clear > 0 ? 3 : 0) + (1 - S.seaCliff(g, isle)) - (St.wetAt(q.x, q.z) > 0.05 || Lm.keepClear(isle, q.x, q.z, 8) ? 2 : 0) + Math.min(1, clear / 300);
        if (sc > bb) { bb = sc; b = g; }
      }
      const t = S.placeAt(b, S.beachWidth(b, isle) + 30, isle), ty = h(t.x, t.z) + 4, bc = Math.cos(b), bs2 = Math.sin(b);
      const at = (D) => [t.x + bc * D * 0.906, ty + D * 0.423, t.z + bs2 * D * 0.906];
      V.near = [at(70), [t.x, ty, t.z]];
      V.far = [at(700), [t.x, ty, t.z]];
      return V;
    };
  });
};

/** The colours of a still (taken now; saved as `name`): land, sky and sea told apart pixel by pixel. */
const measure = async (name, box = 1) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__reef.advance(0.001)); await page.waitForTimeout(100); }
  const buf = await page.screenshot(name && stills ? { path: path.join(out, `${name}.png`) } : {});
  return page.evaluate(async ([b64, box]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const W = img.width, H = img.height, c = new OffscreenCanvas(W, H), x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    // (box: the middle of the frame, that share of its width and height)
    const x0 = Math.round(W * (1 - box) / 2), y0 = Math.round(H * (1 - box) / 2), w = Math.max(1, Math.round(W * box)), h = Math.max(1, Math.round(H * box));
    const d = x.getImageData(x0, y0, w, h).data;
    const land = [0, 0, 0], all = [0, 0, 0], veg = [0, 0, 0];
    let nl = 0, nv = 0, sky = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      all[0] += r; all[1] += g; all[2] += b;
      // sky and sea are blue (or white cloud); land is not
      if ((b > r + 18 && b >= g - 4) || Math.min(r, g, b) > 200) { sky++; continue; }
      land[0] += r; land[1] += g; land[2] += b; nl++;
      // and of the land, what is not pale sand: the plants and the ground among them
      if (Math.min(r, g, b) > 120) continue;
      veg[0] += r; veg[1] += g; veg[2] += b; nv++;
    }
    const px = d.length / 4;
    return { land: land.map((v) => v / Math.max(1, nl)), veg: veg.map((v) => v / Math.max(1, nv)), vegShare: nv / px, all: all.map((v) => v / px), landShare: nl / px, sky: sky / px };
  }, [buf.toString('base64'), box]);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const seen = new Set();
for (const seed of SEEDS) {
  await open(seed);
  console.log(`--- seed ${seed}`);

  // ---------- 1. the deal ----------
  const deal = await page.evaluate(() => T.A.ISLANDS.map((i) => ({ id: i.id, kind: i.kind, high: !!i.high, r: i.r, biome: T.B.biomeOf(i) })));
  const wooded = deal.filter((d) => d.kind !== 'home' && d.kind !== 'sandbank');
  const kinds = new Set(wooded.map((d) => d.biome));
  for (const k of kinds) seen.add(k);
  check(`seed ${seed}: at least three kinds of island among the wooded ones`, kinds.size >= 3, wooded.map((d) => `${d.id} ${d.kind}${d.high ? ' (high)' : ''} ${d.biome}`).join(', '));

  // ---------- 2. where things grow ----------
  const plant = await page.evaluate(async () => {
    const { A, B, St, Lm } = T;
    const P = await import('/src/world/trees-place.js');
    const Sp = await import('/src/world/trees-species.js');
    const shapes = Sp.shapeList().map((e) => ({ ...e, meta: Sp.makeShape(e).meta }));
    const index = {};
    shapes.forEach((s, i) => (index[s.species] ??= []).push(i));
    const out = [];
    for (const isle of A.ISLANDS) {
      if (isle.kind === 'home' || isle.kind === 'sandbank') continue;
      const p = P.plantIsland(isle, shapes, index);
      let water = 0, clear = 0, lava = 0, area = 0;
      const zone = { low: [0, 0], top: [0, 0] };
      // land area, and on a high island the area of its lowland forest and of its open top (2 m grid)
      const cell = 4, Rr = isle.r * 1.2;
      for (let x = -Rr; x < Rr; x += cell) for (let z = -Rr; z < Rr; z += cell) {
        const wx = isle.x + x, wz = isle.z + z, y = T.S.heightAt(wx, wz, isle);
        if (y < 0.3) continue;
        area += cell * cell;
        if (isle.high) {
          const q = B.zoneAt(wx, wz, isle, y);
          if (q.open > 0.5 || q.bare > 0.5) zone.top[1] += cell * cell;
          else if (q.up < 0.25 && q.forest > 0.9) zone.low[1] += cell * cell;
        }
      }
      for (let i = 0; i < p.count; i++) {
        const x = p.data[i * 8], y = p.data[i * 8 + 1], z = p.data[i * 8 + 2], sp = p.species[i];
        if (St.inWater(x, z) || St.wetAt(x, z) > 0.62) water++;
        if (Lm.keepClear(isle, x, z, 0)) clear++;
        if (B.lavaAt(x, z, isle) > 0.9) lava++;
        if (isle.high && y > 0.3) {
          const q = B.zoneAt(x, z, isle, y);
          if (q.open > 0.5 || q.bare > 0.5) zone.top[0]++;
          else if (q.up < 0.25 && q.forest > 0.9) zone.low[0]++;
        }
        void sp;
      }
      out.push({ id: isle.id, biome: B.biomeOf(isle), high: !!isle.high, trees: p.count, perHa: p.count / (area / 1e4), water, clear, lava, zone, lavaLines: isle.lava?.lines ?? 0 });
    }
    return out;
  });
  check(`seed ${seed}: no tree stands in a stream or a pool, on a cave's or a landmark's ground, or on lava`,
    plant.every((p) => !p.water && !p.clear && !p.lava),
    plant.map((p) => `${p.id} ${p.biome} ${p.trees} trees (${p.perHa.toFixed(0)}/ha)${p.water + p.clear + p.lava ? ` IN WATER ${p.water} CLEAR ${p.clear} LAVA ${p.lava}` : ''}`).join('; '));
  for (const p of plant.filter((q) => q.high)) {
    const low = p.zone.low[0] / Math.max(1, p.zone.low[1] / 1e4), top = p.zone.top[0] / Math.max(1, p.zone.top[1] / 1e4);
    check(`seed ${seed}: the ${p.biome} mountain (${p.id}) thins out to open ground at the top`, p.zone.top[1] > 2e4 && p.zone.low[1] > 2e4 && top < low * 0.3,
      `lowland ${low.toFixed(0)} trees/ha over ${(p.zone.low[1] / 1e4).toFixed(1)} ha, the open top ${top.toFixed(0)}/ha over ${(p.zone.top[1] / 1e4).toFixed(1)} ha`);
    if (p.biome === 'volcanic') check(`seed ${seed}: the volcano has its tongues of lava`, p.lavaLines >= 2, `${p.lavaLines} flows`);
  }
  // the floor: every cell of a sample over each island, planted as the game plants it
  const floor = await page.evaluate(async () => {
    const { A, B, St, Lm } = T;
    const G = await import('/src/world/ground-plan.js');
    const STRIDE = 12, BEACH = new Set(['wrack', 'beachGrass', 'driftwood', 'coconuts', 'creeper', 'palmling', 'frond']);
    const ON_LAVA = new Set(['rock', 'outcrop', 'tallGrass', 'sedge']);
    const out = [];
    for (const isle of A.ISLANDS) {
      if (isle.kind === 'home' || isle.kind === 'sandbank') continue;
      let n = 0, water = 0, clear = 0, lava = 0, mud = 0, cells = 0;
      for (let k = 0; k < 160; k++) {
        const a = k * 2.39996, d = isle.r * Math.sqrt((k + 0.5) / 160) * 1.05;
        const ci = Math.floor((isle.x + Math.cos(a) * d) / G.CELL), cj = Math.floor((isle.z + Math.sin(a) * d) / G.CELL);
        const cell = G.makeCell(ci, cj, isle);
        G.plantCell(cell, 0); G.plantCell(cell, 1);
        if (!cell.F) continue;
        cells++;
        cell.data.forEach((s, sp) => {
          if (!s) return;
          const name = G.SPECIES[sp].name;
          for (let i = 0; i < s.n; i++) {
            const x = s.arr[i * STRIDE], z = s.arr[i * STRIDE + 2];
            n++;
            if (name !== 'rock' && St.inWater(x, z)) water++;
            if (Lm.keepClear(isle, x, z, 0)) clear++;
            if (!ON_LAVA.has(name) && B.lavaAt(x, z, isle) > 0.95) lava++;
            if (BEACH.has(name) && B.mangroveAt(Math.atan2(z - isle.z, x - isle.x), isle) > 0.95 && T.S.heightAt(x, z, isle) < 0.9) mud++;
          }
        });
      }
      out.push({ id: isle.id, biome: B.biomeOf(isle), cells, n, water, clear, lava, mud });
    }
    return out;
  });
  check(`seed ${seed}: the floor's plants keep out of the water, off caves, landmarks and lava, and the beach's things off the mud`,
    floor.every((f) => f.n > 0 && !f.water && !f.clear && !f.lava && !f.mud),
    floor.map((f) => `${f.id} ${f.biome} ${f.n} in ${f.cells} cells${f.water + f.clear + f.lava + f.mud ? ` WATER ${f.water} CLEAR ${f.clear} LAVA ${f.lava} MUD ${f.mud}` : ''}`).join('; '));

  // ---------- 3. what you see ----------
  const look = {};
  for (const d of wooded) {
    const V = await page.evaluate((id) => T.views(T.A.ISLANDS[id]), d.id);
    const tag = `s${seed}-i${d.id}-${d.biome}`;
    await page.evaluate((v) => T.view(v), V.air);
    const air = await measure(`${tag}-air`);
    await page.evaluate((v) => T.view(v), V.up);
    const up = await measure(`${tag}-up`);
    // near and far with the air's haze held off, so what differs is the island's own colour
    await page.evaluate(() => Object.defineProperty(T.O.uniforms.airDensity, 'value', { get: () => 0, set: () => {}, configurable: true }));
    await page.evaluate((v) => T.view(v), V.near);
    const near = await measure(`${tag}-near`, 0.5);
    await page.evaluate((v) => T.view(v), V.far);
    const far = await measure(`${tag}-far`, 0.05);
    await page.evaluate(() => { delete T.O.uniforms.airDensity.value; T.O.uniforms.airDensity.value = 0.00055; });
    look[d.id] = { ...d, air, up, near, far };
  }
  // islands of different kinds differ: the colour of their land from the air, or the sky their trees leave
  const L = Object.values(look).filter((l) => !l.high);
  const pairs = [];
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    if (L[i].biome === L[j].biome) continue;
    const dc = dist(L[i].air.land, L[j].air.land), ds = Math.abs(L[i].up.sky - L[j].up.sky);
    pairs.push({ a: L[i], b: L[j], dc, ds, ok: dc >= 10 || ds >= 0.12 });
  }
  check(`seed ${seed}: every two low islands of different kinds look different (land colour from the air, or sky through the trees)`,
    pairs.length > 0 && pairs.every((p) => p.ok),
    pairs.map((p) => `${p.a.biome}/${p.b.biome} colour ${p.dc.toFixed(0)} sky ${f2(p.ds)}${p.ok ? '' : ' SAME'}`).join(', '));
  console.log(`        ${Object.values(look).map((l) => `${l.id} ${l.biome}: land rgb(${l.air.land.map((v) => v.toFixed(0))}) sky overhead ${f2(l.up.sky)}`).join('; ')}`);
  // and an island far off keeps the colour it has close to
  const fn = Object.values(look).map((l) => {
    const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    return { l, dc: dist(l.near.veg, l.far.veg), dl: lum(l.far.veg) / Math.max(1, lum(l.near.veg)) };
  });
  // (within 30 of rgb and 20% of brightness; or no worse than the rainforest, today's forest, which this part
  // leaves as it was: its own far view is up to a fifth darker)
  const base = fn.filter((f) => f.l.biome === 'rainforest');
  const worstDc = Math.max(30, ...base.map((f) => f.dc + 3)), worstDl = Math.min(0.8, ...base.map((f) => f.dl - 0.03));
  check(`seed ${seed}: seen from ten times as far, a patch of each island keeps the colour of its woods and ground (haze held off)`,
    fn.every((f) => f.dc < worstDc && f.dl > worstDl && f.dl < 1.25),
    fn.map((f) => `${f.l.id} ${f.l.biome} near rgb(${f.l.near.veg.map((v) => v.toFixed(0))}) far rgb(${f.l.far.veg.map((v) => v.toFixed(0))}) off ${f.dc.toFixed(0)}, brightness x${f2(f.dl)}`).join('; '));
}
check('the seeds between them deal at least five of the six kinds of island', seen.size >= 5, [...seen].join(', '));

if (problems.length) console.log([...new Set(problems)].slice(0, 8).join('\n'));
check('no page errors', !problems.some((p) => p.startsWith('pageerror')), `${problems.length} messages`);
console.log(`\n${n - failed} of ${n} biome checks passed`);
await bye(failed ? 1 : 0);
