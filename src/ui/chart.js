// The chart: a sounding of the real sea floor, not a sketch of it. Every pixel is the height of the ground or
// the depth of the water at that place (archipelago.floorAt), coloured as a sea chart is, with depth contours,
// the hills shaded, the islands and the deeps named. Two views: the waters round you, which move with you, and
// the whole archipelago. Over it: where you are and which way you look, where you have been, the boat, what
// you have found, and in a survival run the camp and the rings the notes put on it.
// The soundings are taken a few rows a frame the first time a view is opened, so opening it never stalls.
import { ISLANDS, WORLD_RADIUS, DEEPS, floorAt } from '../world/archipelago.js';
import { FEATURES } from '../world/features.js';
import { HOME } from '../world/layout.js';
import { isleName } from '../world/names.js';
import { STREAMS } from '../world/streams-plan.js';
import { CAVES } from '../world/caves-plan.js';
import { LANDMARKS } from '../world/landmarks-plan.js';

/**
 * What there is to find, as the chart and the count see it: the sea floor's features (boulder fields are
 * scenery), the caves, what stands inland, and every waterfall tall enough to have a name.
 */
export const FINDS = [
  ...FEATURES.filter((f) => f.kind !== 'boulders'),
  ...CAVES.map((c) => ({ id: `cave${c.id}`, kind: 'cave', name: c.name ?? 'a cave', x: c.x, y: c.y, z: c.z, r: c.r ?? 8 })),
  ...LANDMARKS.map((l) => ({ id: `mark${l.id}`, kind: 'landmark', name: l.name ?? 'a ruin', x: l.x, y: l.y, z: l.z, r: l.r ?? 8 })),
  ...STREAMS.flatMap((s) => (s.falls ?? []).filter((f) => f.h >= 8).map((f, i) => ({ id: `fall${s.id}-${i}`, kind: 'fall', name: f.name ?? s.name ?? 'a waterfall', x: f.x, y: f.y, z: f.z, r: 10 }))),
];
const MARK = { wreck: '#ffb38a', whalefall: '#f2ead8', vents: '#ff8a4a', pinnacle: '#9ff0d0', hole: '#9cc8ff', arch: '#f0e2a8', cave: '#d9caff', landmark: '#ffe9a8', fall: '#c4ecff' };
// depth (m) -> colour, shallow to deep
const SEA = [[0, 168, 240, 228], [2.5, 104, 220, 222], [8, 52, 180, 216], [25, 26, 126, 196], [70, 16, 82, 160], [160, 9, 46, 112], [300, 4, 20, 62]];
const CONTOURS = [5, 20, 50, 100, 200];
const AREA_SPAN = 900;
const BY_SIZE = [...ISLANDS].sort((a, b) => (b.kind === 'home') - (a.kind === 'home') || b.r - a.r);

function sea(d, out) {
  let i = 1;
  while (i < SEA.length - 1 && d > SEA[i][0]) i++;
  const a = SEA[i - 1], b = SEA[i], k = Math.min(1, Math.max(0, (d - a[0]) / (b[0] - a[0])));
  out[0] = a[1] + (b[1] - a[1]) * k; out[1] = a[2] + (b[2] - a[2]) * k; out[2] = a[3] + (b[3] - a[3]) * k;
}
function ground(y, out) {
  if (y < 1.5) { out[0] = 244; out[1] = 234; out[2] = 202; return; } // sand
  const k = Math.min(1, (y - 1.5) / 55), r = Math.min(1, Math.max(0, (y - 80) / 70));
  out[0] = 98 - 52 * k + 70 * r; out[1] = 158 - 60 * k + 12 * r; out[2] = 74 - 30 * k + 44 * r;
}

/** A square of soundings: n x n samples over `span` metres about (cx, cz), painted a few rows at a time. */
function createTile(n) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d'), h = new Float32Array(n * n);
  const tile = { canvas, cx: 0, cz: 0, span: 1, ready: false, row: n, n };
  tile.start = (cx, cz, span) => { tile.cx = cx; tile.cz = cz; tile.span = span; tile.row = 0; tile.next = { cx, cz, span }; };
  /** Does up to `ms` of work; true once the picture is whole. */
  tile.work = (ms = 5) => {
    if (tile.row >= n) return true;
    const t0 = performance.now(), { cx, cz, span } = tile.next, step = span / n, x0 = cx - span / 2 + step / 2, z0 = cz - span / 2 + step / 2;
    while (tile.row < n && performance.now() - t0 < ms) {
      for (let k = 0; k < 8 && tile.row < n; k++, tile.row++) {
        const z = z0 + tile.row * step, o = tile.row * n;
        for (let i = 0; i < n; i++) h[o + i] = floorAt(x0 + i * step, z);
      }
    }
    if (tile.row < n) return false;
    const img = g.createImageData(n, n), d = img.data, c = [0, 0, 0];
    const band = (y) => { let b = 0; for (const lv of CONTOURS) if (-y > lv) b++; return y > 0.15 ? -1 : b; };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const o = j * n + i, y = h[o], yr = h[j * n + Math.min(n - 1, i + 1)], yd = h[Math.min(n - 1, j + 1) * n + i];
      if (y > 0.15) {
        ground(y, c);
        // the hills, lit from the north-west
        const s = Math.max(0.62, Math.min(1.3, 1 + ((y - yr) + (y - yd)) / step * 0.55));
        c[0] *= s; c[1] *= s; c[2] *= s;
      } else sea(-y, c);
      const b = band(y), br = band(yr), bd = band(yd);
      if (b !== br || b !== bd) {
        if (b === -1 || br === -1 || bd === -1) { c[0] = c[0] * 0.5 + 20; c[1] = c[1] * 0.5 + 40; c[2] = c[2] * 0.5 + 46; } // the shore
        else { c[0] += (255 - c[0]) * 0.2; c[1] += (255 - c[1]) * 0.2; c[2] += (255 - c[2]) * 0.2; } // a depth contour
      }
      d[o * 4] = c[0]; d[o * 4 + 1] = c[1]; d[o * 4 + 2] = c[2]; d[o * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    tile.ready = true;
    tile.done = tile.next;
    return true;
  };
  return tile;
}

const nice = (m) => { const p = 10 ** Math.floor(Math.log10(m)), f = m / p; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p; };

export function createChart({ swimmer, boat, found, run = null, loot = null, size = 420 }) {
  const canvas = document.createElement('canvas');
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.height = size * ratio;
  canvas.className = 'chart';
  const g = canvas.getContext('2d');
  const worldSpan = WORLD_RADIUS * 2 + 120;
  const world = createTile(Math.round(size * Math.min(1.5, ratio))), area = createTile(Math.round(size * 1.1));
  let zoom = 'area', worldAsked = false;
  // where you have been: a point every 18 m, the last few kilometres of it
  const trail = [];
  setInterval(() => {
    const p = swimmer.position, l = trail[trail.length - 1];
    if (!l || Math.hypot(p.x - l[0], p.z - l[1]) > 18) { trail.push([p.x, p.z]); if (trail.length > 700) trail.shift(); }
  }, 500);

  const view = { cx: 0, cz: 0, span: 1 };
  const X = (x) => ((x - view.cx) / view.span + 0.5) * size, Y = (z) => ((z - view.cz) / view.span + 0.5) * size;
  const blit = (tile, t = tile.done) => {
    const s = size / view.span;
    g.drawImage(tile.canvas, X(t.cx - t.span / 2), Y(t.cz - t.span / 2), t.span * s, t.span * s);
  };
  // names never lie over one another: one that would is left off (the more important are written first)
  const placed = [];
  const text = (str, x, y, { font = '600 10px system-ui, sans-serif', fill = '#fff', halo = 'rgba(2, 30, 56, .85)', align = 'center', spacing = '0.06em', free = false } = {}) => {
    g.font = font; g.textAlign = align; g.letterSpacing = spacing;
    if (!free) {
      const w = g.measureText(str).width + 6, x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x, box = [x0, y - 10, x0 + w, y + 4];
      if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
      placed.push(box);
    }
    g.lineWidth = 3; g.strokeStyle = halo; g.lineJoin = 'round';
    g.strokeText(str, x, y); g.fillStyle = fill; g.fillText(str, x, y);
    return true;
  };
  const inView = (x, z, pad = 0) => { const px = X(x), py = Y(z); return px > -pad && px < size + pad && py > -pad && py < size + pad; };

  function draw() {
    const p = swimmer.position, wide = zoom === 'world';
    if (!worldAsked) { worldAsked = true; world.start(HOME.x, HOME.z, worldSpan); }
    world.work(wide ? 7 : 3);
    if (wide) { view.cx = HOME.x; view.cz = HOME.z; view.span = worldSpan; }
    else {
      view.cx = p.x; view.cz = p.z; view.span = AREA_SPAN;
      // soundings of the waters round you, taken again once you near the edge of the last lot
      const t = area.next;
      if (!t || (area.row >= area.n && Math.hypot(t.cx - p.x, t.cz - p.z) > AREA_SPAN * 0.2)) area.start(p.x, p.z, AREA_SPAN * 1.5);
      area.work(6);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.imageSmoothingQuality = 'high';
    // (the corners keep their furniture: north, the scale, the depth under you; and nothing is written over you)
    placed.length = 0;
    placed.push([0, 0, 34, 52], [0, size - 34, 150, size], [size - 120, size - 24, size, size], [X(p.x) - 12, Y(p.z) - 12, X(p.x) + 12, Y(p.z) + 12]);
    g.fillStyle = '#0a3a78';
    g.fillRect(0, 0, size, size);
    if (world.ready) blit(world);
    if (!wide && area.ready) blit(area);
    if (!world.ready && !(area.ready && !wide)) text('taking soundings…', size / 2, size / 2, { font: '500 12px system-ui, sans-serif', free: true });

    // the edge of the charted water
    g.strokeStyle = 'rgba(255, 255, 255, .3)'; g.lineWidth = 1; g.setLineDash([3, 4]);
    g.beginPath(); g.arc(X(HOME.x), Y(HOME.z), WORLD_RADIUS * (size / view.span), 0, 7); g.stroke(); g.setLineDash([]);

    // the islands, named: home first, then the largest (a name with no room is left off)
    for (const isle of BY_SIZE) {
      if (!inView(isle.x, isle.z, 60)) continue;
      const below = Math.min(isle.r, wide ? 1e9 : view.span * 0.3) * (size / view.span) + 11;
      text(isleName(isle, wide).toUpperCase(), X(isle.x), Math.min(size - 6, Y(isle.z) + below), { font: `600 ${wide ? 8.5 : 10}px system-ui, sans-serif`, spacing: '0.14em' });
    }
    // the deeps, named
    for (const d of DEEPS) {
      const x = d.kind === 'trench' ? (d.x0 + d.x1) / 2 : d.x, z = d.kind === 'trench' ? (d.z0 + d.z1) / 2 : d.z;
      if (!inView(x, z, 20)) continue;
      text(`${d.name} · ${Math.round(-d.depth)} m`, X(x), Y(z) + 3, { font: 'italic 500 9.5px system-ui, sans-serif', fill: 'rgba(190, 220, 255, .92)', halo: 'rgba(2, 16, 46, .7)' });
    }

    // fresh water: each stream a pale line from its source to the sea, its pools dots along it
    if (STREAMS.length) {
      const k = size / view.span;
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (const s of STREAMS) {
        const pts = s.points ?? [];
        if (pts.length < 2 || !pts.some((q) => inView(q.x, q.z, 20))) continue;
        for (const [w, col] of [[Math.max(1.6, 5 * k) + 1.2, 'rgba(20, 70, 110, .55)'], [Math.max(1, 5 * k), '#a9e4ff']]) {
          g.strokeStyle = col; g.lineWidth = w;
          g.beginPath(); pts.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](X(q.x), Y(q.z))); g.stroke();
        }
        g.fillStyle = '#a9e4ff';
        for (const q of s.pools ?? []) { g.beginPath(); g.arc(X(q.x), Y(q.z), Math.max(1.8, q.r * k), 0, 7); g.fill(); }
      }
    }

    // where you have been
    if (trail.length > 1) {
      g.strokeStyle = 'rgba(255, 244, 200, .55)'; g.lineWidth = 1.2; g.setLineDash([1.5, 3]); g.lineCap = 'round';
      g.beginPath();
      trail.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo'](X(x), Y(z)));
      g.lineTo(X(p.x), Y(p.z)); g.stroke(); g.setLineDash([]);
    }

    // what you have found so far: a mark each (a cross for a wreck), named close up
    g.lineWidth = 1.6;
    for (const f of FINDS) {
      const fx = X(f.x), fy = Y(f.z);
      if (!inView(f.x, f.z, 10)) continue;
      if (!found.has(f.id)) {
        // a wreck you have not seen is a rumour: a faint ring about where it went down, to give you somewhere to look
        // (a castaway knows only what the notes say: run.marks, drawn below)
        if (f.kind !== 'wreck' || run?.active) continue;
        const k = size / view.span, ox = Math.sin(f.id * 12.9898) * 90 * k, oy = Math.cos(f.id * 78.233) * 90 * k;
        g.strokeStyle = 'rgba(255, 226, 200, .6)'; g.setLineDash([2.5, 2.5]);
        g.beginPath(); g.arc(fx + ox, fy + oy, Math.max(8, 150 * k), 0, 7); g.stroke(); g.setLineDash([]);
        continue;
      }
      g.strokeStyle = 'rgba(2, 30, 56, .8)'; g.fillStyle = MARK[f.kind] ?? '#fff';
      g.beginPath();
      if (f.kind === 'wreck') {
        g.lineWidth = 3.4; g.moveTo(fx - 3.5, fy - 3.5); g.lineTo(fx + 3.5, fy + 3.5); g.moveTo(fx + 3.5, fy - 3.5); g.lineTo(fx - 3.5, fy + 3.5); g.stroke();
        g.strokeStyle = MARK.wreck; g.lineWidth = 1.7; g.stroke();
      } else { g.lineWidth = 1; g.arc(fx, fy, 3, 0, 7); g.fill(); g.stroke(); }
      if (!wide) text(f.y < -1 ? `${f.name} · ${Math.round(-f.y)} m` : f.name, fx, fy - 8, { font: '500 9.5px system-ui, sans-serif', fill: MARK[f.kind] ?? '#fff' });
    }

    if (run?.active && loot) {
      // a survival run: rings where the notes say the radio's parts went down, and the mast at camp
      for (const m of run.marks()) {
        if (!inView(m.x, m.z, 10)) continue;
        const mx = X(m.x), my = Y(m.z);
        g.lineWidth = 3.6; g.strokeStyle = 'rgba(2, 30, 56, .7)'; g.beginPath(); g.arc(mx, my, 7, 0, 7); g.stroke();
        g.lineWidth = 1.8; g.strokeStyle = m.done ? 'rgba(255, 255, 255, .5)' : '#ffc7a1'; g.beginPath(); g.arc(mx, my, 7, 0, 7); g.stroke();
        if (!m.done) { g.fillStyle = '#ffc7a1'; g.beginPath(); g.arc(mx, my, 1.8, 0, 7); g.fill(); }
        if (!wide) text(m.done ? 'opened' : 'a case', mx, my + 19, { font: '500 9.5px system-ui, sans-serif', fill: m.done ? 'rgba(255,255,255,.7)' : '#ffc7a1' });
      }
      const cx = X(loot.camp.x), cy = Y(loot.camp.z);
      for (const [w, s] of [[3.6, 'rgba(2, 30, 56, .8)'], [1.6, '#fff']]) {
        g.lineWidth = w; g.strokeStyle = s;
        g.beginPath(); g.moveTo(cx, cy + 5); g.lineTo(cx, cy - 6); g.moveTo(cx - 3.5, cy - 2.5); g.lineTo(cx + 3.5, cy - 2.5); g.moveTo(cx - 2, cy - 5); g.lineTo(cx + 2, cy - 5); g.stroke();
      }
      if (!wide) text('camp', cx, cy + 16, { font: '500 9.5px system-ui, sans-serif' });
    }

    // the boat: a small hull
    {
      const bx = X(boat.position.x), by = Y(boat.position.z);
      g.fillStyle = '#fff'; g.strokeStyle = 'rgba(2, 30, 56, .85)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(bx - 5, by - 1.5); g.lineTo(bx + 5, by - 1.5); g.lineTo(bx + 3, by + 3); g.lineTo(bx - 3, by + 3); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(bx, by - 1.5); g.lineTo(bx, by - 7); g.lineTo(bx + 4, by - 2.5); g.stroke();
    }
    // you: what you are looking at, and an arrow pointing the way you face
    g.save();
    g.translate(X(p.x), Y(p.z));
    g.rotate(-swimmer.yaw);
    const cone = g.createRadialGradient(0, 0, 2, 0, 0, 42);
    cone.addColorStop(0, 'rgba(255, 224, 120, .42)'); cone.addColorStop(1, 'rgba(255, 224, 120, 0)');
    g.fillStyle = cone;
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 42, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fill();
    g.fillStyle = '#ffd34a'; g.strokeStyle = 'rgba(2, 30, 56, .9)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5, 5.5); g.lineTo(0, 2.6); g.lineTo(-5, 5.5); g.closePath(); g.fill(); g.stroke();
    g.restore();

    // north, and how far a length of the chart is
    g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(18, 34); g.lineTo(18, 14); g.stroke();
    g.beginPath(); g.moveTo(18, 9); g.lineTo(22, 18); g.lineTo(18, 16); g.lineTo(14, 18); g.closePath(); g.fill();
    text('N', 18, 46, { font: '600 9px system-ui, sans-serif', free: true });
    const m = nice(view.span * 0.24), w = m * (size / view.span);
    g.strokeStyle = 'rgba(2, 30, 56, .8)'; g.lineWidth = 4; g.beginPath(); g.moveTo(12, size - 12); g.lineTo(12 + w, size - 12); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(12, size - 15); g.lineTo(12, size - 12); g.lineTo(12 + w, size - 12); g.lineTo(12 + w, size - 15); g.stroke();
    text(m >= 1000 ? `${m / 1000} km` : `${m} m`, 12 + w / 2, size - 18, { font: '500 9.5px system-ui, sans-serif', free: true });
    // the depth of the water under you, or how high you stand
    const y = floorAt(p.x, p.z);
    text(y > 0.2 ? `ground ${y.toFixed(0)} m` : `${Math.round(-y)} m of water`, size - 10, size - 11, { font: '500 9.5px system-ui, sans-serif', align: 'right', free: true });
  }

  return {
    canvas, draw,
    get zoom() { return zoom; },
    /** 'area' (the waters round you) or 'world' (the whole archipelago). */
    set zoom(z) { zoom = z === 'world' ? 'world' : 'area'; },
    toggle() { zoom = zoom === 'world' ? 'area' : 'world'; draw(); },
    /** True once the soundings for the view shown are in. */
    get ready() { return world.ready && (zoom === 'world' || area.ready); },
  };
}
