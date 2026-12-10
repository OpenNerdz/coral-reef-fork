// What a survival run shows: three thin bars (air, body, food), the day and the radio's parts, one line of
// news, a ring while a case is being opened and a darkening at the edges when you are in trouble. Nothing is
// on screen that is not needed: air shows under water or when it is short, the body only when it is hurt.
import { IS_TOUCH } from '../core/config.js';

const CSS = `
.vt { position: absolute; left: calc(16px + env(safe-area-inset-left)); top: calc(58px + env(safe-area-inset-top)); display: grid; gap: 7px; width: 168px;
      opacity: 0; transition: opacity .6s; pointer-events: none; text-shadow: 0 1px 6px rgba(0, 30, 54, .6); }
.vt.on { opacity: 1; }
.vt-head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; letter-spacing: .12em; text-transform: uppercase; opacity: .92; margin-bottom: 2px; }
.vt-parts { display: flex; gap: 4px; }
.vt-parts i { width: 7px; height: 7px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, .8); box-sizing: border-box; transition: background .4s, box-shadow .4s; }
.vt-parts i.got { background: #ffc7a1; border-color: #ffc7a1; box-shadow: 0 0 8px rgba(255, 199, 161, .8); }
.vt-bar { display: grid; grid-template-columns: 38px 1fr; align-items: center; gap: 8px; font-size: 9.5px; letter-spacing: .16em; text-transform: uppercase; opacity: 0; height: 0; overflow: hidden;
          transition: opacity .5s, height .35s; }
.vt-bar.on { opacity: 1; height: 12px; }
.vt-track { height: 4px; border-radius: 3px; background: rgba(2, 20, 40, .5); overflow: hidden; box-shadow: 0 0 0 1px rgba(255, 255, 255, .14); }
.vt-track i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; border-radius: 3px; transition: transform .25s linear, background .4s; }
.vt-air i { background: #8fe6ff; } .vt-body i { background: #ff8f7a; } .vt-food i { background: #ffd27a; }
.vt-bar.low .vt-track i { background: #ff5a4a; animation: vtlow .7s ease-in-out infinite alternate; }
@keyframes vtlow { to { opacity: .45; } }
.vt-tins { display: flex; gap: 3px; margin-left: 46px; height: 6px; pointer-events: auto; cursor: pointer; padding: 3px 0 8px; }
.vt-tins i { width: 9px; height: 5px; border-radius: 2px; background: rgba(255, 255, 255, .22); }
.vt-tins i.has { background: #ffd27a; }
.vt-say { position: absolute; left: 50%; top: calc(18px + env(safe-area-inset-top)); transform: translate(-50%, -8px); max-width: min(620px, calc(100vw - 150px)); padding: 8px 18px 9px; border-radius: 16px;
          background: rgba(3, 36, 58, .56); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); font-size: 14px; line-height: 1.4; text-align: center; opacity: 0;
          transition: opacity .45s, transform .45s; pointer-events: none; }
.vt-say.on { opacity: 1; transform: translate(-50%, 0); }
.touch .vt-say { top: calc(64px + env(safe-area-inset-top)); max-width: calc(100vw - 40px); font-size: 13px; }
.vt-ring { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; margin: -23px 0 0 -23px; opacity: 0; transition: opacity .2s; pointer-events: none; }
.vt-ring.on { opacity: 1; }
.vt-ring circle { fill: none; stroke: #fff; stroke-width: 3; stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%; }
.vt-ring circle.bg { stroke: rgba(255, 255, 255, .25); }
.vt-edge { position: fixed; inset: 0; pointer-events: none; opacity: 0; background: radial-gradient(ellipse at 50% 50%, rgba(40, 0, 0, 0) 38%, rgba(70, 4, 4, .62) 78%, rgba(20, 0, 0, .96) 100%); }
.vt-eat { position: absolute; left: calc(16px + env(safe-area-inset-left)); top: calc(150px + env(safe-area-inset-top)); }
`;

export function createVitals({ run, title }) {
  const hud = document.querySelector('.hud');
  if (!hud) return { update() {} };
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const el = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; return d; };
  const box = el('vt', `<div class="vt-head"><span class="vt-day"></span><span class="vt-parts">${run.parts.map(() => '<i></i>').join('')}</span></div>
    <div class="vt-bar vt-air"><span>air</span><div class="vt-track"><i></i></div></div>
    <div class="vt-bar vt-body"><span>body</span><div class="vt-track"><i></i></div></div>
    <div class="vt-bar vt-food on"><span>food</span><div class="vt-track"><i></i></div></div>
    <div class="vt-tins" title="eat (R)">${Array.from({ length: run.maxRations }, () => '<i></i>').join('')}</div>`);
  const say = el('vt-say');
  say.setAttribute('role', 'status');
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('class', 'vt-ring'); ring.setAttribute('viewBox', '0 0 46 46');
  ring.innerHTML = '<circle class="bg" cx="23" cy="23" r="19"/><circle class="fg" cx="23" cy="23" r="19" stroke-dasharray="119.4" stroke-dashoffset="119.4"/>';
  const edge = el('vt-edge');
  hud.append(box, say, ring);
  document.body.append(edge);

  const $ = (q) => box.querySelector(q);
  const bars = { air: $('.vt-air'), body: $('.vt-body'), food: $('.vt-food') };
  const fills = { air: $('.vt-air i'), body: $('.vt-body i'), food: $('.vt-food i') };
  const day = $('.vt-day'), parts = [...box.querySelectorAll('.vt-parts i')], tins = [...box.querySelectorAll('.vt-tins i')], fg = ring.querySelector('.fg');
  const shown = {};
  const set = (key, v, apply) => { if (shown[key] !== v) { shown[key] = v; apply(v); } };

  // one line of news at a time; a new one replaces the old
  let sayUntil = 0;
  run.on((type, data) => {
    if (type === 'say') { say.textContent = data.text; say.classList.add('on'); sayUntil = performance.now() + data.ms; }
    else if (type === 'change') paint();
  });
  const eat = () => { run.eat(); };
  addEventListener('keydown', (e) => { if (e.code === 'KeyR' && !e.repeat && run.active && !title.kind) eat(); });
  $('.vt-tins').addEventListener(IS_TOUCH ? 'touchstart' : 'click', (e) => { e.stopPropagation(); eat(); });

  function paint() {
    const S = run.state;
    parts.forEach((p, i) => p.classList.toggle('got', i < S.parts.length));
    tins.forEach((t, i) => t.classList.toggle('has', i < S.rations));
  }

  let danger = 0;
  return {
    update(dt, swimmer, hour) {
      const on = run.active && !title.kind;
      set('on', on, (v) => box.classList.toggle('on', v));
      if (sayUntil && performance.now() > sayUntil) { sayUntil = 0; say.classList.remove('on'); }
      if (!run.active) { if (danger > 0) { danger = 0; edge.style.opacity = '0'; } set('ring', false, (v) => ring.classList.toggle('on', v)); return; }
      const S = run.state, under = swimmer.state === 'under', air = S.air / run.airMax;
      set('air', Math.round(air * 200), () => { fills.air.style.transform = `scaleX(${air.toFixed(3)})`; });
      set('body', Math.round(S.hp * 2), () => { fills.body.style.transform = `scaleX(${(S.hp / 100).toFixed(3)})`; });
      set('food', Math.round(S.food * 2), () => { fills.food.style.transform = `scaleX(${(S.food / 100).toFixed(3)})`; });
      set('airOn', under || air < 0.995, (v) => bars.air.classList.toggle('on', v));
      set('bodyOn', S.hp < 99.5, (v) => bars.body.classList.toggle('on', v));
      set('airLow', S.air < Math.min(20, run.airMax * 0.25), (v) => bars.air.classList.toggle('low', v));
      set('bodyLow', S.hp < 30, (v) => bars.body.classList.toggle('low', v));
      set('foodLow', S.food < 22, (v) => bars.food.classList.toggle('low', v));
      const hh = Math.floor(hour), mm = Math.floor((hour - hh) * 6) * 10;
      set('day', `day ${S.day} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}${S.signal ? ' · signal sent' : ''}`, (v) => { day.textContent = v; });
      const o = run.opening;
      set('ring', o > 0, (v) => ring.classList.toggle('on', v));
      if (o > 0) fg.setAttribute('stroke-dashoffset', (119.4 * (1 - Math.min(1, o))).toFixed(1));
      // the edges close in with no air, little life left, or a blow just taken
      const want = Math.min(1, Math.max(S.air <= 0 ? 0.85 : 0, (35 - S.hp) / 35 * 0.8, run.lastHurt > 1 ? 0.75 : run.lastHurt * 0.4, S.alive ? 0 : 1));
      danger += (want - danger) * Math.min(1, dt * (want > danger ? 8 : 1.6));
      set('edge', Math.round(danger * 50), (v) => { edge.style.opacity = (v / 50).toFixed(2); });
    },
  };
}
