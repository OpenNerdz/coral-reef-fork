// The title screen and the survival mode, played by script.
//   node scripts/survival.mjs [--seeds 7,31,4182]
// Checks that the menu starts each mode, that air, pressure and hunger do what they say, that things are picked
// up and cases opened, that a run is saved and comes back, that dying and being rescued end it, and that in
// every seed tried the radio can actually be mended: each part's case is reachable with gear found before it.
import { launch, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? f : process.argv[i + 1]; };
const seeds = arg('seeds', '7,31,4182').split(',').map(Number);
let pass = 0, fail = 0;
const check = (ok, name, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? ' ok  ' : 'FAIL '} ${name}${detail ? `  ${detail}` : ''}`); };

const { url } = await serve({});
const { page } = await launch({ width: 1280, height: 720 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
const ready = () => page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
const run = (seconds, step = 1 / 30) => page.evaluate(([s, dt]) => { const R = window.__reef; R.world.frozen = true; for (let t = 0; t < s; t += dt) R.advance(dt); }, [seconds, step]);
const put = (p, t) => page.evaluate(([p, t]) => { const R = window.__reef; R.swimmer.setPose(p, t ?? [p[0] + 1, p[1], p[2]]); R.swimmer.release(); }, [p, t]);
const state = () => page.evaluate(() => ({ ...window.__reef.run.state, active: window.__reef.run.active, airMax: window.__reef.run.airMax, limit: window.__reef.run.limit }));

// ---------- every seed: the route exists ----------
for (const seed of seeds) {
  await page.goto(`${url}?seed=${seed}&hud=0&creature=off`);
  await ready();
  const r = await page.evaluate(async () => {
    const R = window.__reef, S = await import('/src/play/survival.js');
    const hold = S.stock(R.loot.cases);
    let suit = 0, parts = 0, tank = 0, got = new Set(), moved = true, order = [];
    while (moved) {
      moved = false;
      for (const c of R.loot.cases) {
        if (got.has(c.id) || c.depth > S.SUITS[suit]) continue;
        // there and back on the air you have: 2.6 m/s down and up, half a minute to look
        if (!c.land && (c.depth / 2.6) * 2 + 30 > S.TANKS[tank]) continue;
        got.add(c.id); moved = true;
        for (const x of hold.get(c.id)) { if (x.type === 'part') { parts++; order.push(Math.round(c.depth)); } if (x.type === 'suit') suit = Math.max(suit, x.n); if (x.type === 'tank') tank = Math.max(tank, x.n); }
      }
    }
    const kinds = R.loot.items.reduce((a, i) => { a[i.kind] = (a[i.kind] ?? 0) + 1; return a; }, {});
    const afloat = R.loot.items.filter((i) => i.kind === 'coconut' && i.y < 0.2).length, dry = R.loot.items.filter((i) => i.kind === 'clam' && i.y > -1).length;
    return { parts, suit, tank, order, cases: R.loot.cases.length, opened: got.size, kinds, afloat, dry, camp: R.loot.camp.y };
  });
  check(r.parts === 5 && r.suit === 3, `seed ${seed}: all five parts can be reached, each with gear found before it`, `parts at ${r.order.join(', ')} m; ${r.opened} of ${r.cases} cases reachable; tank ${r.tank}, suit ${r.suit}`);
  check(r.kinds.coconut > 30 && r.kinds.clam > 50 && r.kinds.bottle >= 4 && r.afloat === 0 && r.dry === 0 && r.camp > 0.5, `seed ${seed}: food on the beaches and in the shallows, camp above the tide`, JSON.stringify(r.kinds));
}

// ---------- the title screen ----------
await page.goto(`${url}?menu&creature=off`);
await ready();
await page.waitForTimeout(800);
const t0 = await page.evaluate(() => ({ kind: window.__reef.title.kind, buttons: [...document.querySelectorAll('.ts-btn b')].map((b) => b.textContent), hud: getComputedStyle(document.querySelector('.hud')).opacity, y: window.__reef.camera.position.y }));
check(t0.kind === 'title' && t0.buttons.includes('Explore') && t0.buttons.includes('Survive'), 'the title screen comes up with both modes', t0.buttons.join(' / '));
check(t0.y > 1 && +t0.hud < 0.05, 'behind it the camera is over the lagoon and the game\'s own controls are hidden', `eye ${t0.y.toFixed(1)} m, hud opacity ${t0.hud}`);
await page.screenshot({ path: '.world-check/survival-title.png' }).catch(() => {});
await page.click('[data-act="explore"]');
await page.waitForTimeout(300);
const t1 = await page.evaluate(() => ({ kind: window.__reef.title.kind, mode: window.__reef.title.mode, y: window.__reef.camera.position.y, active: window.__reef.run.active, loot: window.__reef.loot.group.visible }));
check(t1.kind === null && t1.mode === 'explore' && t1.y < -1 && !t1.active && !t1.loot, 'Explore puts you in the water on the reef with nothing to manage', `eye ${t1.y.toFixed(1)} m`);
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
check(await page.evaluate(() => window.__reef.title.kind === 'pause' && window.__reef.title.paused), 'Esc brings up the pause card and stops the clock');
await page.click('[data-act="title"]');
await page.click('[data-act="survive"]');
await page.waitForTimeout(300);
let s = await state();
const camp = await page.evaluate(() => ({ ...window.__reef.loot.camp, sw: window.__reef.swimmer.state, eye: window.__reef.camera.position.y }));
check(s.active && camp.sw === 'land' && camp.eye > camp.y + 1 && s.hints.length === 1, 'Survive puts you on the beach at camp with the first case ringed on the chart', `state ${camp.sw}, day ${s.day}, ${s.hints.length} mark`);

// ---------- air ----------
await put([0, -4, 9]);
await run(20);
s = await state();
check(s.air < 58 && s.air > 50 && s.hp === 100, 'under water the air runs down a second a second', `${s.air.toFixed(1)} s left of ${s.airMax}`);
await run(60);
s = await state();
check(s.air === 0 && s.hp < 95 && s.hp > 40, 'out of air, the body starts to go', `health ${s.hp.toFixed(0)}`);
await put([0, 0.3, 9]);
await run(4);
const hpUp = (await state());
check(hpUp.air === hpUp.airMax, 'at the surface the tank fills in a few seconds', `${hpUp.air.toFixed(0)} s`);
await run(30);
check((await state()).hp > hpUp.hp + 10, 'and rest mends you', `health ${hpUp.hp.toFixed(0)} → ${(await state()).hp.toFixed(0)}`);

// ---------- pressure ----------
const deepSpot = await page.evaluate(async () => { const A = await import('/src/world/archipelago.js'); const d = A.DEEPS[0]; return [d.x, -60, d.z, A.floorAt(d.x, d.z)]; });
await page.evaluate(() => { window.__reef.run.state.hp = 100; });
await put([deepSpot[0], Math.max(-60, deepSpot[3] + 3), deepSpot[2]]);
await run(4);
s = await state();
check(s.hp < 70, 'deeper than the suit is rated for, the pressure hurts', `at ${Math.round(-Math.max(-60, deepSpot[3] + 3))} m with a ${s.limit} m limit: health ${s.hp.toFixed(0)}`);
await page.evaluate(() => { const S = window.__reef.run.state; S.suit = 1; S.hp = 100; S.air = 75; });
await run(3);
check((await state()).hp > 97, 'with the next suit the same depth is safe', `health ${(await state()).hp.toFixed(0)}`);
await page.evaluate(() => { const S = window.__reef.run.state; S.suit = 0; S.hp = 100; });

// ---------- food ----------
const nut = await page.evaluate(() => window.__reef.loot.items.find((i) => i.kind === 'coconut'));
await put([nut.x + 0.4, nut.y + 1.6, nut.z]);
await run(0.5);
s = await state();
check(s.rations === 2 && s.taken.includes(nut.id), 'walking up to a coconut picks it up', `${s.rations} carried`);
await page.evaluate(() => { window.__reef.run.state.food = 40; });
await page.keyboard.press('KeyR');
s = await state();
check(s.rations === 1 && s.food > 65, 'R eats one', `food ${s.food.toFixed(0)}, ${s.rations} left`);
await page.evaluate(() => { const S = window.__reef.run.state; S.food = 0.5; S.hp = 100; });
await run(20);
check((await state()).hp < 90, 'with nothing in you, you waste away', `health ${(await state()).hp.toFixed(0)}`);
await page.evaluate(() => { const S = window.__reef.run.state; S.food = 80; S.hp = 100; });

// ---------- cases, parts and the chart ----------
const first = await page.evaluate(() => { const R = window.__reef; return R.loot.cases.find((c) => c.id === R.run.state.hints[0]); });
await put([first.x + 1.2, first.y + 1.0, first.z]);
await run(0.5);
check((await state()).parts.length === 0 && await page.evaluate(() => window.__reef.run.opening > 0.3), 'a case takes a moment to open', '');
await run(1);
s = await state();
check(s.parts.length === 1 && s.opened === 1 && s.tank === 1 && s.airMax === 150, 'the ringed case holds the first part and a second tank', `parts ${s.parts.length}, tank ${s.tank}, air ${s.airMax} s`);
const said = await page.evaluate(() => document.querySelector('.vt-say')?.textContent ?? '');
check(/in the case/.test(said), 'and says what was in it', said.slice(0, 90));
const bottle = await page.evaluate(() => window.__reef.loot.items.find((i) => i.kind === 'bottle'));
await put([bottle.x + 0.3, bottle.y + 1.6, bottle.z]);
await run(0.5);
s = await state();
check(s.hints.length === 2, 'a bottle on the tide line marks another part on the chart', `${s.hints.length} marks`);

// ---------- saved and brought back ----------
const kept = await state();
await page.evaluate(() => window.__reef.run.save());
await page.goto(`${url}?menu&creature=off`);
await ready();
await page.waitForTimeout(500);
const cont = await page.evaluate(() => document.querySelector('[data-act="continue"] span')?.textContent ?? '');
check(/1 of 5/.test(cont), 'after a reload the title offers to continue the run', cont);
await page.click('[data-act="continue"]');
await page.waitForTimeout(300);
s = await state();
const gone = await page.evaluate((id) => window.__reef.loot.items.find((i) => i.id === id).taken, first.id);
check(s.parts.length === 1 && s.tank === 1 && s.rations === kept.rations && s.hints.length === kept.hints.length && gone, 'and it comes back as it was: parts, gear, food and what was taken', `parts ${s.parts.length}, tank ${s.tank}`);

// ---------- rescue ----------
await page.evaluate(() => { const S = window.__reef.run.state; S.parts = [0, 1, 2, 3, 4]; });
const c = await page.evaluate(() => window.__reef.loot.camp);
await put([c.x + 30, c.y + 3, c.z]);
await run(0.3);
await put([c.x + 1, c.y + 1.6, c.z + 1]);
await run(0.5);
s = await state();
check(!!s.signal, 'with every part at the mast, the signal goes out', '');
await page.evaluate(() => window.__reef.weather.daylight.set(5.6, { hold: false }));
await page.evaluate(() => { window.__reef.run.state.day++; window.__reef.run.state.food = 100; });
await run(90, 1 / 10);
await page.evaluate(() => { window.__reef.world.frozen = false; });
await page.waitForTimeout(1800);
const won = await page.evaluate(() => ({ kind: window.__reef.title.kind, h1: document.querySelector('.ts h1')?.textContent, hour: window.__reef.weather.daylight.hour }));
check(won.kind === 'won' && won.h1 === 'Rescued', 'and at first light you are rescued', `${won.h1} at ${won.hour.toFixed(1)} h`);
check(await page.evaluate(() => localStorage.getItem('reef.run.v1') === null), 'a finished run is not offered again');

// ---------- death ----------
await page.click('[data-act="title"]');
await page.click('[data-act="survive"]');
await page.evaluate(() => { window.__reef.world.frozen = true; });
await put([0, -4, 9]);
await page.evaluate(() => { const S = window.__reef.run.state; S.air = 0; S.hp = 6; });
await run(2);
await page.evaluate(() => { window.__reef.world.frozen = false; });
await page.waitForTimeout(2000);
const dead = await page.evaluate(() => ({ kind: window.__reef.title.kind, h1: document.querySelector('.ts h1')?.textContent, sub: document.querySelector('.ts-sub')?.textContent, active: window.__reef.run.active }));
check(dead.kind === 'dead' && !dead.active && /air/.test(dead.sub), 'drowning ends the run and says why', `${dead.h1}: ${dead.sub}`);
await page.click('[data-act="survive"]');
await page.waitForTimeout(300);
s = await state();
check(s.active && s.hp === 100 && s.parts.length === 0 && s.day === 1, 'Try again starts a clean run on the same islands', '');

check(errors.length === 0, 'no errors on the page', errors.slice(0, 3).join(' | '));
console.log(`\n${pass} of ${pass + fail} survival checks pass`);
await bye(fail ? 1 : 0);
