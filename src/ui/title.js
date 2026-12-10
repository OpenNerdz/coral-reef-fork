// The title screen, the pause card and the two endings: one sheet of glass over the living world. While the
// title is up the camera drifts round the home lagoon; choosing a mode puts you in the water (Explore) or on
// the beach at camp (Survive).
//   title.open(kind)   'title' | 'pause' | 'dead' | 'won'
//   title.mode         null | 'explore' | 'survive'
//   title.frame(dt, time)   each frame, before the swimmer: flies the camera while the title is up
import { IS_TOUCH, SEED } from '../core/config.js';
import { ISLANDS } from '../world/archipelago.js';
import { HOME, SPAWN } from '../world/layout.js';
import { PARTS, readSave } from '../play/survival.js';

const CSS = `
.ts { position: fixed; inset: 0; z-index: 3; display: grid; align-items: center; opacity: 0; visibility: hidden; transition: opacity .7s ease, visibility 0s linear .7s;
      background: linear-gradient(90deg, rgba(2, 30, 52, .72) 0%, rgba(2, 30, 52, .38) 38%, rgba(2, 30, 52, 0) 68%); color: #fff;
      padding: 0 calc(7vw + env(safe-area-inset-right)) 0 calc(7vw + env(safe-area-inset-left)); user-select: none; -webkit-user-select: none; }
.ts.on { opacity: 1; visibility: visible; transition-delay: 0s; }
.ts.card { background: radial-gradient(90% 80% at 50% 50%, rgba(2, 24, 44, .78), rgba(2, 24, 44, .5)); justify-items: center; text-align: center; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.ts-col { display: grid; gap: 0; max-width: 430px; animation: tsin .9s ease-out both; }
.ts.card .ts-col { justify-items: center; }
@keyframes tsin { from { opacity: 0; transform: translateY(12px); } }
.ts h1 { margin: 0; text-transform: uppercase; letter-spacing: .3em; white-space: nowrap; text-shadow: 0 2px 26px rgba(0, 30, 54, .5);
         font: 200 clamp(30px, 5.2vw, 60px)/1.15 "Segoe UI Variable Display", "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Roboto, system-ui, sans-serif; }
.ts-sub { margin: 10px 0 30px; font-size: 13px; letter-spacing: .2em; text-transform: uppercase; opacity: .78; }
.ts-rule { width: 54px; height: 2px; margin: 16px 0 0; border-radius: 2px; background: linear-gradient(90deg, #fff, #ffc7a1); }
.ts.card .ts-rule { margin: 16px auto 0; }
.ts-modes { display: grid; gap: 10px; }
.ts-btn { all: unset; box-sizing: border-box; cursor: pointer; display: grid; gap: 3px; padding: 15px 20px 16px; border-radius: 16px; width: 100%;
          border: 1px solid rgba(255, 255, 255, .26); background: rgba(6, 60, 92, .34); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
          transition: background .18s, border-color .18s, transform .18s; -webkit-tap-highlight-color: transparent; }
.ts-btn b { font-size: 19px; font-weight: 600; letter-spacing: .02em; }
.ts-btn span { font-size: 13.5px; line-height: 1.4; opacity: .86; }
@media (hover: hover) { .ts-btn:hover { background: rgba(10, 84, 124, .6); border-color: rgba(255, 255, 255, .6); transform: translateX(4px); } .ts.card .ts-btn:hover { transform: none; } }
.ts-btn:focus-visible, .ts-link:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.ts-btn.go { border-color: rgba(255, 199, 161, .7); background: rgba(120, 70, 40, .3); }
.ts-row { display: flex; flex-wrap: wrap; gap: 6px 20px; margin-top: 20px; }
.ts.card .ts-row { justify-content: center; }
.ts-link { all: unset; cursor: pointer; font-size: 13px; letter-spacing: .08em; opacity: .8; padding: 6px 0; border-bottom: 1px solid rgba(255, 255, 255, 0); transition: opacity .15s, border-color .15s; }
.ts-link:hover { opacity: 1; border-color: rgba(255, 255, 255, .6); }
.ts-stats { display: flex; gap: 26px; margin: 4px 0 26px; }
.ts-stats div { display: grid; gap: 2px; }
.ts-stats b { font: 300 30px/1 "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; }
.ts-stats span { font-size: 11px; letter-spacing: .16em; text-transform: uppercase; opacity: .7; }
.ts-keys { margin-top: 26px; font-size: 12px; line-height: 1.7; opacity: .62; max-width: 400px; }
body.surviving .hint { display: none; }
.ts-pause { position: absolute; top: calc(12px + env(safe-area-inset-top)); right: calc(70px + env(safe-area-inset-right)); }
body.titled .hud { opacity: 0 !important; pointer-events: none; }
body.titled .hud * { pointer-events: none !important; }
@media (max-width: 640px), (max-height: 520px) {
  .ts { background: linear-gradient(0deg, rgba(2, 30, 52, .78) 0%, rgba(2, 30, 52, .4) 55%, rgba(2, 30, 52, .1) 100%); align-items: end; padding-bottom: calc(26px + env(safe-area-inset-bottom)); }
  .ts.card { align-items: center; }
  .ts-col { max-width: none; width: 100%; }
  .ts-sub { margin-bottom: 16px; }
  .ts-keys { display: none; }
  .ts-btn { padding: 12px 16px 13px; }
}
@media (max-height: 520px) and (orientation: landscape) { .ts-modes { grid-template-columns: 1fr 1fr; } .ts h1 { font-size: 30px; } .ts-sub { margin: 4px 0 12px; } .ts-row { margin-top: 10px; } }
`;

const CAUSES = { air: 'You ran out of air.', pressure: 'The deep crushed you.', hunger: 'You starved.', creature: 'Something in the deep took you.' };

export function createTitle({ swimmer, run, loot, audio = null, canvas, show = true }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'ts';
  document.body.append(root);

  let kind = null, mode = null, last = null;
  const home = ISLANDS[0];
  const listeners = [];
  const emit = (type) => { for (const l of listeners) l(type, mode); };

  const btn = (label, sub, act, cls = '') => `<button class="ts-btn ${cls}" data-act="${act}"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</button>`;
  const link = (label, act) => `<button class="ts-link" data-act="${act}">${label}</button>`;
  const stats = (S) => `<div class="ts-stats"><div><b>${S.day}</b><span>day${S.day > 1 ? 's' : ''}</span></div><div><b>${S.parts.length}/${PARTS.length}</b><span>parts</span></div><div><b>${S.opened}</b><span>cases</span></div><div><b>${Math.round(S.deepest)}</b><span>m deepest</span></div></div>`;

  function render() {
    const saved = readSave();
    const here = saved && saved.seed === SEED;
    let html = '';
    if (kind === 'title') {
      html = `<h1>Coral Reef</h1><div class="ts-rule"></div><p class="ts-sub">archipelago ${SEED}</p><div class="ts-modes">
        ${here ? btn('Continue', `Survival · day ${saved.day} · ${saved.parts.length} of ${PARTS.length} parts found`, 'continue', 'go') : ''}
        ${btn('Explore', 'No clock and no danger. Swim, walk ashore, take the boat out and find what lies in these waters.', 'explore')}
        ${btn(here ? 'Survive · new run' : 'Survive', 'Cast away with a dead radio. Dive for its parts on a tank of air, eat what the islands give, and keep out of the deep until you are ready for it.', 'survive')}
        </div><div class="ts-row">${link('New islands', 'reseed')}${audio ? link(audio.muted ? 'Sound off' : 'Sound on', 'sound') : ''}</div>
        <p class="ts-keys">${IS_TOUCH ? '' : 'WASD swim · mouse look · Space up · C down · Shift faster · R eat · N chart · B boat · L torch · Esc menu'}</p>`;
    } else if (kind === 'pause') {
      html = `<h1>Paused</h1><div class="ts-rule"></div><p class="ts-sub">${mode === 'survive' ? `day ${run.state.day} · ${run.state.parts.length} of ${PARTS.length} parts` : `archipelago ${SEED}`}</p><div class="ts-modes">
        ${btn('Resume', '', 'resume', 'go')}${btn('Main menu', mode === 'survive' ? 'Your run is saved.' : '', 'title')}</div>`;
    } else if (kind === 'dead') {
      html = `<h1>Lost at sea</h1><div class="ts-rule"></div><p class="ts-sub">${CAUSES[last?.cause] ?? ''}</p>${stats(run.state)}<div class="ts-modes">
        ${btn('Try again', 'The same islands, from the beach.', 'survive', 'go')}${btn('New islands', 'A different archipelago: everything lies somewhere else.', 'reseed-survive')}</div><div class="ts-row">${link('Main menu', 'title')}</div>`;
    } else if (kind === 'won') {
      html = `<h1>Rescued</h1><div class="ts-rule"></div><p class="ts-sub">A boat came in with the light.</p>${stats(run.state)}<div class="ts-modes">
        ${btn('Stay and explore', 'Nothing left to fear.', 'explore-here', 'go')}${btn('New islands', 'Cast away again, somewhere else.', 'reseed-survive')}</div><div class="ts-row">${link('Main menu', 'title')}</div>`;
    }
    root.innerHTML = `<div class="ts-col">${html}</div>`;
    root.classList.toggle('card', kind !== 'title');
  }

  function close() {
    kind = null;
    root.classList.remove('on');
    document.body.classList.remove('titled');
    emit('close');
  }
  function open(k, data = null) {
    kind = k; last = data ?? last;
    render();
    root.classList.add('on');
    document.body.classList.add('titled');
    if (document.pointerLockElement) document.exitPointerLock?.();
    emit('open');
  }

  const grab = () => { try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* fine */ } };
  function play(next, { resume = false } = {}) {
    mode = next;
    loot.group.visible = mode === 'survive';
    document.body.classList.toggle('surviving', mode === 'survive');
    if (mode === 'survive') {
      if (resume) run.resume(); else run.begin();
      // on the beach by the mast, looking out over the lagoon
      const c = loot.camp, ox = Math.cos(c.a), oz = Math.sin(c.a);
      swimmer.setPose([c.x + ox * 2.6, c.y + 1.62, c.z + oz * 2.6], [c.x + ox * 40, c.y + 1.2, c.z + oz * 40]);
    } else {
      if (run.active) run.stop();
      const p = SPAWN.position;
      swimmer.setPose([p.x, p.y, p.z], [p.x - Math.sin(SPAWN.yaw) * 10, p.y + Math.sin(SPAWN.pitch) * 10, p.z - Math.cos(SPAWN.yaw) * 10]);
    }
    close();
    if (!IS_TOUCH) grab();
    swimmer.release();
    emit('play');
  }
  const reseed = (then) => {
    const q = new URLSearchParams(location.search);
    q.set('seed', String((crypto.getRandomValues(new Uint32Array(1))[0] % 999983) + 1));
    if (then) q.set('mode', then); else q.delete('mode');
    location.search = q.toString();
  };

  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'explore') play('explore');
    else if (act === 'survive') play('survive');
    else if (act === 'continue') play('survive', { resume: true });
    else if (act === 'explore-here') { mode = 'explore'; loot.group.visible = false; document.body.classList.remove('surviving'); close(); if (!IS_TOUCH) grab(); }
    else if (act === 'resume') { close(); if (!IS_TOUCH) grab(); }
    else if (act === 'title') { if (run.active) run.stop(); mode = null; loot.group.visible = true; open('title'); }
    else if (act === 'reseed') reseed(null);
    else if (act === 'reseed-survive') reseed('survive');
    else if (act === 'sound') { audio.toggle(); render(); }
  });
  // Esc, or the mouse let go of: the pause card (the browser itself takes the first Esc to free the mouse)
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.repeat) return;
    if (kind === 'pause') { close(); grab(); } else if (!kind && mode) open('pause');
  });
  let hadLock = false;
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked && hadLock && !kind && mode) open('pause');
    hadLock = locked;
  });
  run.on((type, data) => {
    if (type === 'dead') setTimeout(() => open('dead', data), 1400);
    else if (type === 'won') setTimeout(() => open('won'), 1200);
  });

  // a way to the pause card without a keyboard: a button beside the chart's (or, on a phone, inside the chart)
  {
    const PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 6v12M16 6v12" class="s"/></svg>';
    const tools = document.querySelector('.hud .tools'), hud = document.querySelector('.hud');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = tools ? 'round' : 'round ts-pause';
    b.innerHTML = PAUSE;
    b.title = 'Menu (Esc)';
    b.setAttribute('aria-label', 'Menu');
    const go = (e) => { e.stopPropagation(); e.preventDefault(); if (mode && !kind) open('pause'); b.blur(); };
    b.addEventListener(IS_TOUCH ? 'touchend' : 'click', go);
    b.addEventListener('mousedown', (e) => e.stopPropagation());
    if (tools) tools.prepend(b); else hud?.append(b);
  }

  const api = {
    get kind() { return kind; },
    get mode() { return mode; },
    /** True while the game itself should stand still (the pause card and the endings; the title lets the world run). */
    get paused() { return kind === 'pause' || kind === 'dead' || kind === 'won'; },
    on(cb) { listeners.push(cb); },
    open, close, play,
    frame(dt, time) {
      if (kind !== 'title') return;
      // a slow turn about the lagoon, low over the water, the home island always in the picture
      // (out over the home reef, swinging slowly from side to side of the line to the island)
      const away = Math.atan2(HOME.z - home.z, HOME.x - home.x), a = away + Math.sin(time * 0.021 + 0.6) * 1.15, r = 64;
      const x = HOME.x + Math.cos(a) * r, z = HOME.z + Math.sin(a) * r;
      swimmer.drive([x, 3.2 + Math.sin(time * 0.11) * 0.45, z], [home.x, 9, home.z]);
    },
  };
  if (show) open('title');
  return api;
}
