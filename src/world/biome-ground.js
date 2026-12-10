// The island ground's colours by biome (biome.js LOOKS), as uniforms of each island's ground material
// (island.js): every island's shader is the same code, only these values differ, so a new island costs no new
// pipeline. And the per-vertex zones (aLand: mud, cloud forest, open hillside, bare top) for its mesh.
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { LOOKS, lookOf, groundLook, mangroveArc, mangroveAt } from './biome.js';

/** The ground palette of an island (or, with none, the rainforest's: today's colours). */
export function groundPalette(isle) {
  const L = isle ? lookOf(isle) : LOOKS.rainforest;
  const c = (hex) => uniform(new THREE.Color(hex));
  const two = (pair) => [c(pair[0]), c(pair[1])];
  return {
    sand: two(L.sand), wet: two(L.wet), flat: c(L.flat), shell: uniform(L.shell),
    soil: two(L.soil), leaves: [c(L.leaves[0]), c(L.leaves[1]), c(L.leaves[2])], mat: two(L.mat), grass: two(L.grass), far: two(L.far),
    earth: two(L.earth), open: two(L.open), bare: two(L.bare),
    grassy: uniform(L.grassy), earthy: uniform(L.earthy), rock: uniform(L.rock), high: uniform(isle?.high ? 1 : 0),
  };
}

/**
 * aLand for the ground's vertices: (mud, cloud forest, open hillside, bare top), each 0..1. position: xyz per
 * vertex; info: (metres in from the waterline, beach width) per vertex; `rings` vertices to a spoke.
 */
export const LAND_MS = { ms: 0, verts: 0 };
export function landAttribute(isle, position, info, segments, rings) {
  const t0 = performance.now();
  const out = new Float32Array(segments * rings * 4);
  // (a low island without mangroves has none of it: all zero)
  const arc = mangroveArc(isle).span > 0;
  if (isle.high || arc) for (let i = 0; i < segments; i++) {
    const m = arc ? mangroveAt((i / segments) * Math.PI * 2, isle) : 0;
    if (!isle.high && !m) continue;
    for (let j = 0; j < rings; j++) {
      const k = i * rings + j;
      groundLook(position[k * 3], position[k * 3 + 2], isle, position[k * 3 + 1], info[k * 2], info[k * 2 + 1], m, out, k * 4);
    }
  }
  LAND_MS.ms += performance.now() - t0; LAND_MS.verts += segments * rings;
  return new THREE.BufferAttribute(out, 4);
}
