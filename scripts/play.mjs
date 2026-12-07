// Plays the game on the real GPU with real key presses, one fixed 60 Hz step at a time, and screenshots the
// moments that matter: coming up, breaking the surface, floating, diving, and bumping the reef.
//   node scripts/play.mjs [--size 1280x720] [--out .world-check/play] [--built]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const [width, height] = String(opt('size', '1280x720')).split('x').map(Number);
const out = path.resolve(ROOT, String(opt('out', '.world-check/play')));
fs.mkdirSync(out, { recursive: true });

const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width, height, timeout: 420000 });
const problems = [];
page.on('console', (m) => {
  const text = m.text();
  if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline|THREE\./i.test(text))) problems.push(`${m.type()}: ${text}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
await page.evaluate(() => window.__reef.freeze());

const state = () => page.evaluate(() => {
  const s = window.__reef.swimmer;
  return { state: s.state, x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), vy: +s.velocity.y.toFixed(2), speed: +s.velocity.length().toFixed(2), pitch: +s.pitch.toFixed(2) };
});
const run = (seconds) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.__reef.advance(1 / 60); }, Math.max(1, Math.round(seconds * 60)));
// two animation frames after the last step, so the compositor has the newest canvas
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const shot = async (name) => {
  await page.evaluate(() => window.__reef.advance(0));
  await settle();
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  const cam = await page.evaluate(() => {
    const c = window.__reef.camera, d = c.getWorldDirection(c.position.clone());
    return `cam ${c.position.toArray().map((v) => v.toFixed(2))} dir ${d.toArray().map((v) => v.toFixed(2))}`;
  });
  console.log(`[shot] ${name}`, JSON.stringify(await state()), cam);
};
/** Steps until the condition holds, up to `max` seconds. */
const until = async (condition, max = 8) => {
  for (let t = 0; t < max * 60; t++) {
    await run(1 / 60);
    if (condition(await state())) return t / 60;
  }
  return -1;
};

await shot('00-start');
await page.evaluate(() => window.__reef.swimmer.steer(0.5, 0.62));
await page.keyboard.down('KeyW');
await run(0.8);
await shot('01-rising');
console.log('[time] to near the surface', await until((s) => s.y > -0.75));
await shot('02-below-surface');
console.log('[time] to breach', await until((s) => s.state !== 'under'));
await shot('03-breach');
await run(0.12);
await shot('04-breach+0.1');
await run(0.28);
await shot('05-breach+0.4');
await page.keyboard.up('KeyW');
await run(0.6);
await shot('06-breach+1.0');
await run(1.2);
await shot('07-float');
await run(2.0);
await shot('08-float-later');

await page.keyboard.down('KeyC');
console.log('[time] to dive', await until((s) => s.y < -0.12));
await shot('09-dive');
await run(0.45);
await shot('10-dive+0.45');
await run(1.1);
await shot('11-dive+1.5');
await page.keyboard.up('KeyC');

// bump the reef: swim hard downward and check we never end up inside the floor
await page.evaluate(() => window.__reef.swimmer.steer(0.0, -1.3));
await page.keyboard.down('KeyW');
await page.keyboard.down('ShiftLeft');
await run(5);
await shot('12-floor');
await page.keyboard.up('ShiftLeft');
await page.keyboard.up('KeyW');

if (problems.length) console.log(`\n${problems.length} PROBLEM(S):\n${[...new Set(problems)].slice(0, 8).join('\n')}`);
await bye(problems.length ? 1 : 0);
