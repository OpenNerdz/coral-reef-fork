// Runs the world-taste skill's world-check against this project, on the real GPU.
//
//   node scripts/check.mjs [--built] [--size 1280x720] [--refs refs] [--out .world-check] [--strict]
//
// The skill's script launches the headless shell (no WebGPU) and permits software rendering, so its
// browser launch is replaced here with ours before it runs. The server lives in this process.
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { GPU_ARGS, assertGpu, onExit, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const args = process.argv.slice(2);
const take = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const built = args.includes('--built');
const script = process.env.WORLD_CHECK
  ?? ['F:/world-taste/skills/world-taste/scripts/world-check.mjs',
    path.join(process.env.USERPROFILE ?? '', '.claude/skills/world-taste/scripts/world-check.mjs')].find((f) => fs.existsSync(f));
if (!script) await bye(1, 'world-check.mjs not found; set WORLD_CHECK to its path');

setTimeout(() => bye(1, 'watchdog: world-check took over 8 minutes'), 480000).unref();
const { url } = await serve({ built });

const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch({ ...options, channel: 'chromium', args: GPU_ARGS, ignoreDefaultArgs: ['--enable-unsafe-swiftshader'] });
  onExit(() => browser.close());
  const probe = await browser.newPage();
  await probe.goto(`${url}scripts/blank.html`);
  await assertGpu(probe);
  await probe.close();
  return browser;
};

process.argv = [process.argv[0], script, '--url', url, '--refs', take('refs', 'refs'), '--out', take('out', '.world-check'),
  '--size', take('size', '1280x720'), '--wait', '30000', ...(args.includes('--strict') ? ['--strict'] : [])];
await import(pathToFileURL(script).href);
