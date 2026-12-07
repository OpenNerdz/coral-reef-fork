// One-off GPU probe: node scripts/probe.mjs
import { launch, assertGpu, bye } from './gpu.mjs';
import http from 'node:http';
import { onExit } from './gpu.mjs';

const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><title>p</title>'); }).listen(0);
onExit(() => srv.close());
const { page } = await launch({ width: 640, height: 360, timeout: 60000 });
await page.goto(`http://localhost:${srv.address().port}/`);
await assertGpu(page);
await bye(0);
