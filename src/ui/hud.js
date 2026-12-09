// The only things drawn over the reef: a hint that goes away once you swim, a sound switch, and on touch
// screens a stick and two buttons. With ?hud=0 none of it is made.
import { IS_TOUCH, SEED } from '../core/config.js';
import { ISLANDS, WORLD_RADIUS } from '../world/archipelago.js';
import { coastline, beachWidth } from '../world/isle-shape.js';
import { HOME } from '../world/layout.js';

const SPEAKER = '<path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const ON = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const OFF = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></svg>`;
const CHEVRON = (up) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="${up ? 'M5 15l7-7 7 7' : 'M5 9l7 7 7-7'}"/></svg>`;

const BOAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M3 15h18l-2.5 4.5h-13zM12 3v10M12 4.5l6 7.5h-6"/></svg>';
const CHART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/></svg>';

/** The chart: every island of this visit's archipelago, where you are and where the boat is. */
function createChart(swimmer, boat) {
  const size = 300, scale = size / (WORLD_RADIUS * 2 + 80);
  const canvas = document.createElement('canvas');
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.height = size * ratio;
  canvas.className = 'chart';
  const g = canvas.getContext('2d');
  const X = (x) => (x - HOME.x) * scale + size / 2, Y = (z) => (z - HOME.z) * scale + size / 2;
  // the islands never move: paint them once
  const land = document.createElement('canvas');
  land.width = land.height = size * ratio;
  const lg = land.getContext('2d');
  lg.scale(ratio, ratio);
  const outline = (isle, grow) => {
    lg.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const d = Math.max(0, coastline(a, isle) + grow(a));
      lg[i ? 'lineTo' : 'moveTo'](X(isle.x + Math.cos(a) * d), Y(isle.z + Math.sin(a) * d));
    }
    lg.closePath();
  };
  for (const isle of ISLANDS) { outline(isle, () => (isle.flat ?? 30) + 16); lg.fillStyle = 'rgba(96, 226, 220, .5)'; lg.fill(); }
  for (const isle of ISLANDS) {
    outline(isle, () => 0); lg.fillStyle = '#f3ecd6'; lg.fill();
    outline(isle, (a) => -beachWidth(a, isle)); lg.fillStyle = isle.kind === 'jungle' ? '#2f6a2c' : '#4d8a38'; lg.fill();
  }
  lg.fillStyle = 'rgba(255, 150, 120, .9)';
  lg.beginPath(); lg.arc(X(HOME.x), Y(HOME.z), 3, 0, 7); lg.fill();
  return {
    canvas,
    draw() {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, size, size);
      g.drawImage(land, 0, 0, size, size);
      g.fillStyle = '#fff';
      g.strokeStyle = 'rgba(0, 40, 70, .8)';
      g.lineWidth = 1;
      // the boat: a small diamond
      const bx = X(boat.position.x), by = Y(boat.position.z);
      g.beginPath(); g.moveTo(bx, by - 4); g.lineTo(bx + 3, by); g.lineTo(bx, by + 4); g.lineTo(bx - 3, by); g.closePath(); g.fill(); g.stroke();
      // you: an arrow pointing the way you face
      g.save();
      g.translate(X(swimmer.position.x), Y(swimmer.position.z));
      g.rotate(-swimmer.yaw);
      g.fillStyle = '#ffd34a';
      g.beginPath(); g.moveTo(0, -7); g.lineTo(4.5, 5); g.lineTo(0, 2.5); g.lineTo(-4.5, 5); g.closePath(); g.fill(); g.stroke();
      g.restore();
    },
  };
}

export function createHud({ swimmer, audio, boat }) {
  const el = (tag, className, html = '') => {
    const e = document.createElement(tag);
    e.className = className;
    e.innerHTML = html;
    return e;
  };
  const root = el('div', 'hud');

  const hint = el('div', 'hint', IS_TOUCH
    ? '<b>Touch to dive in</b><span>left thumb swims · right thumb looks · swim up to break the surface · swim to any beach and walk ashore</span>'
    : '<b>Click to dive in</b><span>WASD swim · mouse look · Space up · C down · Shift faster · swim to any beach and walk ashore · N chart · B calls the boat</span>');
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

  // a line that says what you can do right now: the boat, mostly
  const prompt = el('div', 'prompt');
  root.append(prompt);
  const chart = createChart(swimmer, boat);
  const seed = el('div', 'seed', `archipelago ${SEED}`);
  const chartBox = el('div', 'chartbox');
  chartBox.append(chart.canvas, seed);
  root.append(chartBox);
  let chartOn = false;
  const showChart = (on) => { chartOn = on; chartBox.classList.toggle('on', on); if (on) chart.draw(); };
  addEventListener('keydown', (e) => { if (e.code === 'KeyN' && !e.repeat) showChart(!chartOn); });
  const tools = el('div', 'tools');
  const chartButton = el('button', 'round', CHART);
  chartButton.type = 'button';
  chartButton.title = 'Chart (N)';
  chartButton.setAttribute('aria-label', 'Show the chart');
  chartButton.addEventListener('click', (e) => { e.stopPropagation(); showChart(!chartOn); chartButton.blur(); });
  const boatButton = el('button', 'round', BOAT);
  boatButton.type = 'button';
  boatButton.title = 'Boat: climb in or out beside it (F), call it from anywhere (B)';
  boatButton.setAttribute('aria-label', 'Boat');
  boatButton.addEventListener('click', (e) => {
    e.stopPropagation();
    swimmer.release();
    if (boat.riding || boat.near) boat.board(); else boat.call();
    boatButton.blur();
  });
  tools.append(chartButton, boatButton);
  root.append(tools);
  let said = '';
  const say = (text) => { if (text === said) return; said = text; prompt.textContent = text; prompt.classList.toggle('on', !!text); };
  let coming = 0;
  boat.on((type) => { if (type === 'called') coming = 6; if (type === 'far') coming = -3; });
  setInterval(() => {
    if (chartOn) chart.draw();
    if (swimmer.held) return say('');
    if (coming > 0) coming -= 0.25; else if (coming < 0) coming += 0.25;
    if (boat.riding) say(IS_TOUCH ? 'stick: throttle and tiller · boat button to get out' : 'W S throttle · A D tiller · Shift faster · F to get out');
    else if (boat.near) say(IS_TOUCH ? 'boat button to climb aboard' : 'F to climb aboard');
    else if (coming > 0) say('the boat is on its way');
    else if (coming < 0) say(IS_TOUCH ? 'the boat is too far: tap again to call it' : 'the boat is too far: B calls it over');
    else say('');
  }, 250);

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
