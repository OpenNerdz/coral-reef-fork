// A strip of frames at fixed steps of world time, for judging motion.
//   node scripts/strip.mjs [--cam hero | --view x,y,z:tx,ty,tz] [--every 0.25] [--count 12] [--skip 0] [--size 640x360]
//                          [--out .world-check/strip] [--follow turtle]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const [width, height] = String(opt('size', '640x360')).split('x').map(Number);
const every = Number(opt('every', 0.25));
const count = Number(opt('count', 12));
const skip = Number(opt('skip', 0));
const cam = String(opt('cam', 'hero'));
const view = opt('view', null);
const follow = opt('follow', null);
const out = path.resolve(ROOT, String(opt('out', '.world-check/strip')));
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/^\d+\.png$/.test(f)) fs.rmSync(path.join(out, f));

const { url } = await serve({});
const { page } = await launch({ width, height, timeout: 420000 });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
await page.goto(`${url}?hud=0&record=1`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
await page.evaluate(() => window.__reef.freeze());
if (view) {
  const [a, b] = String(view).split(':').map((p) => p.split(',').map(Number));
  await page.evaluate(([a, b]) => window.__reef.setView(a, b), [a, b]);
} else await page.evaluate((c) => window.__worldTaste.setCamera(c), cam);

const step = (seconds) => page.evaluate(async ({ seconds, follow }) => {
  const reef = window.__reef;
  const n = Math.max(0, Math.round(seconds * 60));
  for (let i = 0; i < n; i++) reef.advance(1 / 60);
  if (follow === 'turtle') {
    // stand off the turtle's quarter, a little above, and look at it
    const t = reef.turtle.group.position, h = reef.turtle.group.rotation.y;
    reef.setView([t.x - Math.cos(h) * 1.5 + Math.sin(h) * 0.2, t.y + 0.45, t.z + Math.sin(h) * 1.5 + Math.cos(h) * 0.2], [t.x, t.y, t.z]);
  }
  reef.advance(0);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}, { seconds, follow });

await step(skip);
for (let i = 0; i < count; i++) {
  await step(i ? every : 0);
  await page.screenshot({ path: path.join(out, `${String(i).padStart(2, '0')}.png`) });
}
console.log(`[strip] ${count} frames, ${every}s apart -> ${out}`);
if (problems.length) console.log('PROBLEMS\n' + problems.slice(0, 10).join('\n'));
await bye(problems.length ? 1 : 0);
