// Each species painted once, side view, on a canvas: x = -0.5 (tail) .. 0.5 (nose), y = -0.5 .. 0.5.
import * as THREE from 'three/webgpu';
import { rng } from '../core/noise.js';

const S = 512;

function paint(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d');
  // fish units: 1 = body length, origin in the middle, y up
  g.translate(S / 2, S / 2);
  g.scale(S, -S);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g, rng(42));
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const fill = (g, color) => { g.fillStyle = color; g.fillRect(-0.6, -0.6, 1.2, 1.2); };

/** Vertical gradient from back (top) to belly. */
function shaded(g, stops, y0 = 0.2, y1 = -0.2) {
  const grad = g.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, c]) => grad.addColorStop(at, c));
  fill(g, grad);
}

function poly(g, points, color, close = true) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) g.quadraticCurveTo(...p);
    else g.lineTo(...p);
  }
  if (close) g.closePath();
  g.fillStyle = color;
  g.fill();
}

function stroke(g, points, color, width) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) g.quadraticCurveTo(...p);
    else g.lineTo(...p);
  }
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function disc(g, x, y, r, color) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

function eye(g, x, y, r, iris = '#e8b23c') {
  disc(g, x, y, r * 1.12, 'rgba(0,0,0,0.35)');
  disc(g, x, y, r, iris);
  disc(g, x + r * 0.08, y, r * 0.62, '#0b0d12');
  disc(g, x + r * 0.28, y + r * 0.26, r * 0.17, '#ffffff');
}

/** Overlapping scale edges, faint. */
function scales(g, r, color, size = 0.028, alpha = 0.22) {
  g.save();
  g.globalAlpha = alpha;
  g.strokeStyle = color;
  g.lineWidth = size * 0.17;
  let row = 0;
  for (let y = -0.3; y < 0.3; y += size * 0.82, row++) {
    for (let x = -0.36; x < 0.3; x += size) {
      g.beginPath();
      g.arc(x + (row % 2) * size * 0.5 + (r() - 0.5) * 0.004, y, size * 0.55, Math.PI * 0.55, Math.PI * 1.45);
      g.stroke();
    }
  }
  g.restore();
}

/** Fin rays fanning back from a point. */
function rays(g, x0, y0, x1, y1a, y1b, color, n = 11, alpha = 0.3) {
  g.save();
  g.globalAlpha = alpha;
  for (let i = 0; i <= n; i++) stroke(g, [[x0, y0], [x1, y1a + (y1b - y1a) * (i / n)]], color, 0.004);
  g.restore();
}

const PAINTERS = {
  anthias: (g, r) => {
    shaded(g, [[0, '#e8481c'], [0.45, '#ff7a22'], [0.75, '#ffa04a'], [1, '#ffc58a']], 0.14, -0.12);
    scales(g, r, '#ffd9a0', 0.03, 0.5);
    stroke(g, [[0.43, 0.015], [0.34, -0.012, 0.2, -0.05]], '#c63cb0', 0.022);
    stroke(g, [[0.43, 0.004], [0.34, -0.024, 0.2, -0.062]], '#ffd24a', 0.009);
    rays(g, -0.3, 0, -0.56, 0.16, -0.16, '#ffd860');
    stroke(g, [[-0.36, 0.05], [-0.46, 0.1, -0.55, 0.15]], '#ffb02a', 0.03);
    stroke(g, [[-0.36, -0.05], [-0.46, -0.1, -0.55, -0.15]], '#ffb02a', 0.03);
    eye(g, 0.39, 0.032, 0.03, '#ff7ac0');
  },
  chromis: (g, r) => {
    shaded(g, [[0, '#2f9ea8'], [0.4, '#63d3c4'], [0.75, '#a9eedc'], [1, '#d6fbee']], 0.19, -0.17);
    scales(g, r, '#eafff8', 0.034, 0.55);
    rays(g, -0.3, 0, -0.52, 0.18, -0.18, '#1c8890', 9, 0.4);
    eye(g, 0.38, 0.045, 0.036, '#bdf0ff');
  },
  fusilier: (g, r) => {
    shaded(g, [[0, '#1d5fc0'], [0.42, '#2f93e4'], [0.62, '#7fd0f2'], [1, '#dff4fb']], 0.1, -0.09);
    scales(g, r, '#bfe9ff', 0.022, 0.35);
    poly(g, [[0.24, 0.1], [-0.05, 0.062, -0.34, 0.02], [-0.56, 0.17], [-0.56, 0.0], [-0.34, -0.012], [-0.34, 0.1]], '#ffd62c');
    poly(g, [[-0.34, 0.0], [-0.56, 0.02], [-0.56, -0.18], [-0.34, -0.03]], '#ffd62c');
    stroke(g, [[0.36, 0.012], [0.05, 0.014, -0.32, 0.0]], '#bdf2ff', 0.012);
    eye(g, 0.41, 0.018, 0.026, '#dfe8ef');
  },
  snapper: (g, r) => {
    shaded(g, [[0, '#f0b400'], [0.4, '#ffd414'], [0.75, '#ffe45a'], [1, '#fff3c4']], 0.15, -0.12);
    scales(g, r, '#c79200', 0.028, 0.28);
    for (const [a, b] of [[0.09, 0.062], [0.052, 0.022], [0.012, -0.018], [-0.03, -0.052]]) {
      stroke(g, [[0.4, a * 0.55 + 0.01], [0.15, a + 0.012, -0.32, b * 0.55]], '#24539a', 0.021);
      stroke(g, [[0.4, a * 0.55 + 0.01], [0.15, a + 0.012, -0.32, b * 0.55]], '#79d6ff', 0.012);
    }
    eye(g, 0.37, 0.045, 0.034, '#ffe27a');
  },
  sergeant: (g, r) => {
    shaded(g, [[0, '#d8c92c'], [0.3, '#e9eab4'], [0.6, '#e6f1ef'], [1, '#b9d3da']], 0.2, -0.18);
    scales(g, r, '#9ab8c0', 0.034, 0.35);
    for (const x of [0.26, 0.13, 0.0, -0.13, -0.25]) {
      poly(g, [[x + 0.024, 0.34], [x - 0.032, 0.34], [x - 0.052, -0.1], [x - 0.028, -0.34], [x - 0.004, -0.1]], '#14181f');
    }
    rays(g, -0.3, 0, -0.52, 0.19, -0.19, '#6b7f86', 9, 0.5);
    eye(g, 0.38, 0.04, 0.034, '#c9d2d4');
  },
  clownfish: (g, r) => {
    shaded(g, [[0, '#d9540a'], [0.35, '#f76d0e'], [0.7, '#ff8a1e'], [1, '#ffa83e']], 0.2, -0.18);
    scales(g, r, '#ffb050', 0.026, 0.25);
    // dark margins of the fins
    stroke(g, [[0.22, 0.25], [-0.05, 0.255, -0.24, 0.17]], '#0e0b0c', 0.026);
    stroke(g, [[-0.3, 0.095], [-0.55, 0.19, -0.52, 0.0], [-0.55, -0.19, -0.3, -0.095]], '#0e0b0c', 0.03);
    stroke(g, [[-0.08, -0.235], [-0.2, -0.22, -0.26, -0.12]], '#0e0b0c', 0.028);
    const bar = (points) => {
      poly(g, points, '#fdfbf4');
      g.strokeStyle = '#100c0c';
      g.lineWidth = 0.017;
      g.stroke();
    };
    bar([[0.315, 0.19], [0.21, 0.185], [0.252, 0.0, 0.235, -0.19], [0.318, -0.17], [0.332, 0.0, 0.315, 0.19]]);
    bar([[0.055, 0.27], [-0.055, 0.265], [-0.02, 0.11], [0.062, 0.02, -0.025, -0.07], [-0.045, -0.2], [0.04, -0.2], [0.012, -0.07], [0.11, 0.02, 0.048, 0.11]]);
    bar([[-0.235, 0.15], [-0.3, 0.13], [-0.282, 0.0, -0.3, -0.13], [-0.232, -0.15], [-0.215, 0.0, -0.235, 0.15]]);
    eye(g, 0.372, 0.052, 0.042, '#ff9a2a');
  },
  bluetang: (g, r) => {
    shaded(g, [[0, '#0d2f9e'], [0.35, '#1552dc'], [0.65, '#1f6cf0'], [1, '#2f86f2']], 0.25, -0.23);
    scales(g, r, '#4f9cff', 0.02, 0.25);
    // the black painter's palette: along the back, looping down round a blue island
    poly(g, [
      [0.34, 0.1], [0.2, 0.2, -0.05, 0.205], [-0.27, 0.15, -0.34, 0.03], [-0.24, 0.045, -0.19, 0.03],
      [-0.2, -0.03, -0.1, -0.07], [0.05, -0.1, 0.15, -0.035], [0.2, 0.03, 0.27, 0.055],
    ], '#070b18');
    poly(g, [[0.1, 0.075], [-0.02, 0.1, -0.13, 0.062], [-0.17, 0.018, -0.075, -0.012], [0.04, -0.025, 0.095, 0.022]], '#1b63e6');
    poly(g, [[-0.31, 0.03], [-0.58, 0.17], [-0.58, -0.17], [-0.31, -0.03]], '#ffd51c');
    stroke(g, [[-0.34, 0.04], [-0.58, 0.168]], '#070b18', 0.035);
    stroke(g, [[-0.34, -0.04], [-0.58, -0.168]], '#070b18', 0.035);
    stroke(g, [[0.25, 0.275], [-0.05, 0.31, -0.3, 0.11]], '#070b18', 0.022);
    poly(g, [[0.19, -0.02], [0.08, -0.035, 0.07, -0.075], [0.16, -0.075]], '#ffd51c');
    eye(g, 0.38, 0.055, 0.032, '#3a4a6a');
  },
  parrot: (g, r) => {
    shaded(g, [[0, '#14746e'], [0.35, '#1fae9c'], [0.62, '#43cdb4'], [0.8, '#8fd8c0'], [1, '#d58cb4']], 0.19, -0.16);
    // big scales rimmed in rose
    scales(g, r, '#e2619c', 0.056, 0.85);
    for (let i = 0; i < 260; i++) disc(g, r() * 0.62 - 0.34, r() * 0.3 - 0.15, 0.004 + r() * 0.008, r() < 0.5 ? 'rgba(120,230,200,0.5)' : 'rgba(40,90,170,0.35)');
    // face: green lips, blue and pink bands from the mouth through the eye
    stroke(g, [[0.5, 0.02], [0.4, 0.05, 0.27, 0.11]], '#2a8ae0', 0.02);
    stroke(g, [[0.49, -0.012], [0.38, -0.01, 0.25, 0.02]], '#e8679c', 0.022);
    stroke(g, [[0.47, -0.045], [0.37, -0.06, 0.27, -0.05]], '#3ad6c8', 0.018);
    rays(g, -0.32, 0, -0.52, 0.17, -0.17, '#2a62c8', 12, 0.8);
    stroke(g, [[-0.36, 0.085], [-0.52, 0.16]], '#e8679c', 0.022);
    stroke(g, [[-0.36, -0.085], [-0.52, -0.16]], '#e8679c', 0.022);
    stroke(g, [[0.2, 0.22], [-0.05, 0.235, -0.27, 0.13]], '#2a62c8', 0.03);
    stroke(g, [[-0.03, -0.2], [-0.16, -0.2, -0.27, -0.11]], '#2a62c8', 0.028);
    // the beak
    poly(g, [[0.52, 0.05], [0.452, 0.045], [0.465, -0.002], [0.52, -0.002]], '#eaf0d8');
    poly(g, [[0.52, -0.012], [0.462, -0.014], [0.45, -0.062], [0.52, -0.06]], '#d6e6c4');
    eye(g, 0.355, 0.078, 0.025, '#f0b040');
  },
  powderblue: (g, r) => {
    shaded(g, [[0, '#2f7fe0'], [0.5, '#4fa6f4'], [1, '#8ccbf8']], 0.24, -0.22);
    scales(g, r, '#a8dcff', 0.018, 0.2);
    // black mask with a white chin, yellow back fin, white belly fin
    poly(g, [[0.52, 0.09], [0.36, 0.2], [0.22, 0.18], [0.245, 0.02, 0.17, -0.1], [0.3, -0.12], [0.45, -0.08]], '#0b0e1a');
    poly(g, [[0.49, -0.035], [0.36, -0.035, 0.2, -0.095], [0.3, -0.135], [0.46, -0.095]], '#f6f8fb');
    poly(g, [[0.2, 0.22], [-0.05, 0.215, -0.31, 0.065], [-0.3, 0.2], [0.0, 0.34], [0.2, 0.3]], '#ffd91e');
    stroke(g, [[0.2, 0.29], [-0.02, 0.3, -0.28, 0.14]], '#0b0e1a', 0.016);
    poly(g, [[0.06, -0.2], [-0.12, -0.19, -0.3, -0.07], [-0.3, -0.2], [0.0, -0.32]], '#f2f5fa');
    poly(g, [[-0.33, 0.03], [-0.58, 0.17], [-0.58, -0.17], [-0.33, -0.03]], '#eef3fb');
    stroke(g, [[-0.5, 0.13], [-0.55, 0.0, -0.5, -0.13]], '#0b0e1a', 0.03);
    stroke(g, [[-0.27, 0.0], [-0.34, 0.0]], '#ffd91e', 0.02);
    eye(g, 0.37, 0.058, 0.032, '#28303c');
  },
  butterfly: (g, r) => {
    shaded(g, [[0, '#f7c800'], [0.5, '#ffe01a'], [1, '#ffec6a']], 0.27, -0.25);
    g.save();
    g.globalAlpha = 0.4;
    for (let i = -6; i < 7; i++) stroke(g, [[-0.3, i * 0.055 - 0.1], [0.25, i * 0.055 + 0.12]], '#b07c00', 0.006);
    g.restore();
    poly(g, [[0.36, 0.17], [0.29, 0.18], [0.255, 0.0, 0.285, -0.2], [0.345, -0.17], [0.33, 0.0, 0.36, 0.17]], '#141008');
    stroke(g, [[0.372, 0.16], [0.342, 0.0, 0.358, -0.16]], '#fdfbf2', 0.016);
    poly(g, [[0.52, 0.06], [0.38, 0.1], [0.38, -0.14], [0.52, -0.07]], '#f4f2e6');
    disc(g, -0.19, 0.165, 0.045, '#141008');
    stroke(g, [[-0.3, 0.12], [-0.34, 0.0, -0.3, -0.12]], '#141008', 0.02);
    poly(g, [[-0.33, 0.06], [-0.56, 0.12], [-0.56, -0.12], [-0.33, -0.06]], '#ffd000');
    eye(g, 0.325, 0.03, 0.03, '#3a2c10');
  },
};

const cache = new Map();
export function fishTexture(species) {
  if (!cache.has(species)) cache.set(species, paint(PAINTERS[species]));
  return cache.get(species);
}
