// Film the tour (scripts/tour.js) on the GPU, frame by frame, so it is a steady 60 fps whatever the capture
// costs, then encode with NVENC.
//   node scripts/record.mjs                 -> media/coral-reef.mp4  (1920x1080, 60 fps, with sound)
//   node scripts/record.mjs --preview 1     -> one 640x360 still per second in .world-check/preview
//   node scripts/record.mjs --preview 1 --at 9.5,27   -> stills at those moments only
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { launch, assertGpu, bye, onExit } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const preview = Number(opt('preview', 0));
const from = Number(opt('from', 0)), to = Number(opt('to', 60));
const [width, height] = String(opt('size', preview ? '640x360' : '1920x1080')).split('x').map(Number);
const FPS = 60;
const media = path.join(ROOT, 'media');
const stills = path.join(ROOT, '.world-check', 'preview');
fs.mkdirSync(media, { recursive: true });

const { url } = await serve({});
const { page } = await launch({ width, height, timeout: 3600000 });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
await page.goto(`${url}?hud=0&record=1&q=high`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
await page.addStyleTag({ content: '* { cursor: none !important; }' });
await page.evaluate(async () => {
  window.__reef.freeze();
  const { createTour } = await import('/scripts/tour.js');
  window.__tour = createTour(window.__reef);
});

/** Step to frame i and wait until that frame is on screen. */
const step = (i) => page.evaluate(async (i) => {
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  await nextFrame();
  const info = await window.__tour.frame(i);
  await nextFrame();
  return info;
}, i);
// frames that are not captured still have to happen, so the world arrives in the same state
const skipTo = (a, b) => page.evaluate(async ([a, b]) => { for (let i = a; i < b; i++) await window.__tour.frame(i); }, [a, b]);

const first = Math.round(from * FPS), last = Math.round(to * FPS);
let encoder = null;
const video = path.join(media, 'video-only.mp4');
const started = Date.now();

if (preview) {
  fs.rmSync(stills, { recursive: true, force: true });
  fs.mkdirSync(stills, { recursive: true });
  const every = Math.round(preview * FPS);
  const times = argv.includes('--at') ? String(opt('at')).split(',').map((t) => Math.round(Number(t) * FPS)) : [];
  if (!times.length) for (let at = first; at < last; at += every) times.push(at);
  let done = 0;
  for (const at of times) {
    if (at > done) await skipTo(done, at);
    const info = await step(at);
    done = at + 1;
    await page.screenshot({ path: path.join(stills, `${(at / FPS).toFixed(1).padStart(4, '0')}.png`) });
    console.log(`[preview] t=${(at / FPS).toFixed(1)} shot ${info.shot} ${info.state} y=${info.y}`);
  }
} else {
  // NVENC encodes. Decoding the JPEG stills and matching their colour matrix to HD video stays on the CPU:
  // it is tiny next to the screenshot that produces each frame.
  encoder = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '21', '-b:v', '0', '-maxrate', '20M', '-bufsize', '40M',
    '-profile:v', 'high', '-color_range', 'tv', '-movflags', '+faststart', video], { stdio: ['pipe', 'inherit', 'inherit'] });
  const finished = new Promise((resolve, reject) => encoder.on('close', (code) => (code ? reject(new Error(`ffmpeg ${code}`)) : resolve())));
  onExit(() => { if (encoder.exitCode === null) encoder.kill(); });
  if (first) await skipTo(0, first);
  for (let i = first; i < last; i++) {
    await step(i);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 96 });
    if (!encoder.stdin.write(jpg)) await new Promise((r) => encoder.stdin.once('drain', r));
    if (i % 300 === 0) console.log(`[record] ${(i / FPS).toFixed(0)}s of ${to}s, ${((Date.now() - started) / 1000).toFixed(0)}s elapsed`);
  }
  encoder.stdin.end();
  await finished;
  const sound = await page.evaluate(() => window.__tour.soundtrack());
  const wav = path.join(media, 'soundtrack.wav');
  fs.writeFileSync(wav, Buffer.from(sound.wav, 'base64'));
  console.log(`[sound] peak ${sound.peak.toFixed(3)}, ${sound.events} events`);
  const out = path.join(media, 'coral-reef.mp4');
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, '-ss', String(from), '-i', wav,
    '-c:v', 'copy', '-af', `loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:d=0.4,afade=t=out:st=${to - from - 1.4}:d=1.4`,
    '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
  fs.rmSync(video);
  console.log(`[done] ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
}
if (problems.length) console.log('PROBLEMS\n' + problems.slice(0, 10).join('\n'));
await bye(problems.length ? 1 : 0);
