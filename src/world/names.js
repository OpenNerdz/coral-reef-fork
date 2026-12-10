// A name for every island, made from the archipelago's seed: the same islands always carry the same names,
// and another archipelago has others.
import { SEED } from '../core/config.js';
import { rng } from '../core/noise.js';
import { ISLANDS } from './archipelago.js';

const START = ['Ma', 'Ra', 'Tu', 'Lo', 'Vi', 'Ha', 'Ne', 'Ko', 'Fa', 'Li', 'Su', 'Na', 'Ro', 'Ke', 'Ta', 'Mi', 'Wa', 'Hu', 'La', 'No', 'A', 'O', 'E', 'I', 'U'];
const MID = ['ra', 'tu', 'lo', 'vi', 'ha', 'ne', 'ko', 'fa', 'li', 'su', 'na', 'ro', 'ke', 'ta', 'mi', 'wa', 'hu', 'la', 'no', 'ri', 'mo', 'va'];
const END = ['', '', '', 'n', 'i', 'a', 'u', 'o', 'ru', 'ti'];

const NAMES = (() => {
  const r = rng((SEED ^ 0x9e37) >>> 0), used = new Set(), out = new Map();
  const pick = (list) => list[Math.floor(r() * list.length)];
  for (const isle of ISLANDS) {
    let name;
    do { name = pick(START) + pick(MID) + (r() < 0.45 ? pick(MID) : '') + pick(END); } while (used.has(name) || name.length < 4);
    used.add(name);
    const kind = isle.kind === 'home' ? '' : isle.kind === 'sandbank' ? ' Bank' : isle.kind === 'cay' ? ' Cay' : isle.high ? '' : ' Island';
    out.set(isle.id, { short: name, full: isle.kind === 'home' ? `${name} (home)` : `${name}${kind}` });
  }
  return out;
})();

/** The island's name: 'Tavuno Cay'. `short` gives the bare word. */
export const isleName = (isle, short = false) => NAMES.get(isle.id)?.[short ? 'short' : 'full'] ?? 'the island';
