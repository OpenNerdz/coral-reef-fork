// Screenshots on the real GPU. Fails on any page, console or shader error.
//   node scripts/shoot.mjs [--cams hero,surface] [--size 1280x720] [--out .world-check/dev] [--query k=v]
//                          [--view name:x,y,z:tx,ty,tz] [--wait 1200] [--perf] [--built] [--eval "js"]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const all = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));

const [width, height] = String(opt('size', '1280x720')).split('x').map(Number);
const out = path.resolve(ROOT, String(opt('out', '.world-check/dev')));
fs.mkdirSync(out, { recursive: true });

const { url } = await serve({ built: !!opt('built', false) });
const { page } = await launch({ width, height, timeout: Number(opt('timeout', 240000)) });

const problems = [];
page.on('console', (m) => {
  const text = m.text();
  if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline|THREE\./i.test(text))) problems.push(`${m.type()}: ${text}`);
  else if (/^\[(gpu|reef|perf)/.test(text)) console.log(text);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));

const query = new URLSearchParams('hud=0&debug=1');
for (const q of all('query')) {
  const [k, v = '1'] = q.split('=');
  query.set(k, v);
}
const t0 = Date.now();
await page.goto(`${url}?${query}`, { waitUntil: 'load', timeout: 60000 });
await assertGpu(page);
try {
  await page.waitForFunction(() => document.body.classList.contains('ready') || document.body.classList.contains('failed'), null, { timeout: 90000 });
} catch {
  problems.push('page never became ready');
}
console.log(`[load] ready after ${((Date.now() - t0) / 1000).toFixed(1)} s`);

const wait = Number(opt('wait', 1200));
const report = async () => {
  if (!problems.length) return;
  const seen = [...new Set(problems)];
  console.log(`\n${seen.length} PROBLEM(S):`);
  for (const p of seen.slice(0, 12)) console.log(p.slice(0, 1800));
};

if (!problems.some((p) => p.startsWith('pageerror') || p.includes('never became ready'))) {
  const evalCode = opt('eval', null);
  if (evalCode) console.log('[eval]', JSON.stringify(await page.evaluate(evalCode)));
  const views = all('view').map((v) => {
    const [name, pos, target] = v.split(':');
    return { name, pos: pos.split(',').map(Number), target: target.split(',').map(Number) };
  });
  const cams = String(opt('cams', views.length ? '' : 'hero')).split(',').filter(Boolean);
  for (const cam of cams) {
    await page.evaluate((c) => window.__worldTaste.setCamera(c), cam);
    await page.waitForTimeout(wait);
    await page.screenshot({ path: path.join(out, `${cam}.png`) });
    console.log(`[shot] ${path.join(out, `${cam}.png`)}`);
  }
  for (const v of views) {
    await page.evaluate((c) => window.__reef.setView(c.pos, c.target), v);
    await page.waitForTimeout(wait);
    await page.screenshot({ path: path.join(out, `${v.name}.png`) });
    console.log(`[shot] ${path.join(out, `${v.name}.png`)}`);
  }
  if (opt('perf', false)) {
    // GPU-bound frame cost, not capped by the display: render N frames and wait for the queue to drain.
    for (const cam of cams.length ? cams : ['hero']) {
      await page.evaluate((c) => window.__worldTaste.setCamera(c), cam);
      const r = await page.evaluate(async () => {
        const reef = window.__reef;
        reef.freeze();
        const queue = reef.renderer.backend.device.queue;
        for (let i = 0; i < 20; i++) reef.advance(1 / 60);
        await queue.onSubmittedWorkDone();
        const N = 90;
        const t = performance.now();
        let cpu = 0;
        for (let i = 0; i < N; i++) {
          const a = performance.now();
          reef.advance(1 / 60);
          cpu += performance.now() - a;
          await queue.onSubmittedWorkDone();
        }
        const ms = (performance.now() - t) / N;
        reef.world.frozen = false;
        return { ms: +ms.toFixed(2), cpuMs: +(cpu / N).toFixed(2), ...reef.stats(), pixels: `${reef.renderer.domElement.width}x${reef.renderer.domElement.height}` };
      });
      console.log(`[perf] ${cam}: ${r.ms} ms/frame (cpu ${r.cpuMs}), ${r.drawCalls} draws, ${(r.triangles / 1e6).toFixed(2)} M tris, ${r.pixels}`);
    }
  }
}
await report();
await bye(problems.length ? 1 : 0);
