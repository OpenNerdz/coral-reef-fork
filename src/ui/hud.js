// The only things drawn over the reef: a hint that goes away once you swim, a sound switch, and on touch
// screens a stick and two buttons. With ?hud=0 none of it is made.
import { IS_TOUCH } from '../core/config.js';

const SPEAKER = '<path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const ON = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const OFF = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></svg>`;
const CHEVRON = (up) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="${up ? 'M5 15l7-7 7 7' : 'M5 9l7 7 7-7'}"/></svg>`;

export function createHud({ swimmer, audio }) {
  const el = (tag, className, html = '') => {
    const e = document.createElement(tag);
    e.className = className;
    e.innerHTML = html;
    return e;
  };
  const root = el('div', 'hud');

  const hint = el('div', 'hint', IS_TOUCH
    ? '<b>Touch to dive in</b><span>left thumb swims · right thumb looks · swim up to break the surface</span>'
    : '<b>Click to dive in</b><span>WASD swim · mouse look · Space up · C down · Shift faster · swim up to break the surface</span>');
  root.append(hint);

  const sound = el('button', 'round sound', audio.muted ? OFF : ON);
  sound.type = 'button';
  const label = () => {
    sound.innerHTML = audio.muted ? OFF : ON;
    sound.setAttribute('aria-label', audio.muted ? 'Turn sound on' : 'Turn sound off');
    sound.title = `${audio.muted ? 'Sound off' : 'Sound on'} (M)`;
  };
  const toggle = () => { audio.toggle(); label(); };
  label();
  sound.addEventListener('click', (e) => { e.stopPropagation(); toggle(); sound.blur(); });
  addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat) toggle(); });
  root.append(sound);

  if (IS_TOUCH) {
    const pad = el('div', 'pad');
    for (const [name, up] of [['up', true], ['down', false]]) {
      const b = el('button', 'round', CHEVRON(up));
      b.type = 'button';
      b.setAttribute('aria-label', up ? 'Swim up' : 'Swim down');
      const set = (v) => (e) => {
        e.preventDefault();
        swimmer.buttons[name] = v;
        b.classList.toggle('held', v);
        if (v) swimmer.release();
      };
      b.addEventListener('pointerdown', set(true));
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, set(false));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      pad.append(b);
    }
    root.append(pad);
  }

  const stick = el('div', 'stick', '<i></i>');
  root.append(stick);

  let started = false;
  swimmer.on((type, data) => {
    if (type === 'start' && !started) {
      started = true;
      setTimeout(() => hint.classList.add('gone'), 5500);
    } else if (type === 'stick') {
      stick.classList.toggle('on', data.active);
      if (data.active) {
        stick.style.transform = `translate(${data.x0}px, ${data.y0}px)`;
        stick.firstChild.style.transform = `translate(${data.x}px, ${data.y}px)`;
      }
    }
  });

  document.body.append(root);
}
