// Survival: a castaway diver on the home beach with a dead radio. Five parts of it lie in salvage cases at the
// wrecks and the deep places; bring them back to the mast, send the signal and last until dawn. What stands in
// the way is air, pressure, hunger and what lives in the deep. Better gear (bigger tanks, stronger suits, fins)
// is in other cases, always somewhere you can already reach, so each find opens the next, deeper one.
// Which case holds what is worked out from the archipelago's seed: every world asks for a different route.
//   run.state        everything that is saved (vitals, gear, parts, what was taken, the day)
//   run.on(cb)       cb(type, data): 'say' (text), 'change', 'dead' (cause), 'won', 'hurt' (amount)
//   run.begin() / run.resume(saved) / run.stop() / run.eat() / run.update(dt, time)
import { SEED } from '../core/config.js';
import { rng } from '../core/noise.js';
import { ISLANDS } from '../world/archipelago.js';
import { FEATURES } from '../world/features.js';
import { isleName } from '../world/names.js';

export const PARTS = ['the aerial', 'the battery', 'the valve', 'the crystal', 'the handset'];
/** Seconds of air by tank, and how deep each suit goes (m). */
export const TANKS = [75, 150, 300, 540];
export const SUITS = [35, 70, 230, 340];
const SUIT_NAMES = ['', 'a wetsuit rated to 70 m', 'a hard suit rated to 230 m', 'an abyssal suit rated to 340 m'];
const TANK_NAMES = ['', 'a second tank', 'a twin set', 'a rebreather'];
const MAX_RATIONS = 6, MEAL = 30, DAY_OF_FOOD = 15 * 60;
const KEY = 'reef.run.v1';

/** What each case holds in this world: Map(case id -> [{ type, n }]). */
export function stock(cases) {
  const r = rng((SEED ^ 0x7ac3) >>> 0);
  const hold = new Map(cases.map((c) => [c.id, []]));
  const put = (c, type, n = 1) => hold.get(c.id).push({ type, n });
  const dives = cases.filter((c) => !c.land).sort((a, b) => a.depth - b.depth);
  const land = cases.filter((c) => c.land);
  const kind = (c) => FEATURES.find((f) => f.id === c.site)?.kind;
  // the parts: one at each wreck from the shallowest down, the rest at the deepest places left
  const wrecks = dives.filter((c) => kind(c) === 'wreck'), rest = dives.filter((c) => kind(c) !== 'wreck').reverse();
  const holders = [...wrecks.slice(0, PARTS.length)];
  while (holders.length < PARTS.length && rest.length) holders.push(rest.shift());
  while (holders.length < PARTS.length && land.length > holders.length) holders.push(land[holders.length]);
  holders.sort((a, b) => a.depth - b.depth).forEach((c, i) => put(c, 'part', i));
  // gear: each suit lies as deep as the suit before it can go, each tank a step shallower than it is needed
  const free = (limit, taken) => dives.filter((c) => c.depth <= limit - 2 && !taken.has(c)).pop() ?? land.find((c) => !taken.has(c)) ?? dives[0] ?? land[0];
  const suited = new Set(), tanked = new Set();
  for (let k = 1; k < SUITS.length; k++) { const c = free(SUITS[k - 1], suited); if (c) { suited.add(c); put(c, 'suit', k); } }
  // (the first tank is with the first, shallowest part: the case a new run is pointed at)
  const tankAt = [holders[0] ?? dives[0] ?? land[0], free(SUITS[0], new Set([holders[0], ...suited])), free(SUITS[1], suited)];
  tankAt.forEach((c, i) => { if (c && !tanked.has(c)) { tanked.add(c); put(c, 'tank', i + 1); } else if (land[i]) put(land[i], 'tank', i + 1); });
  // ashore: fins on one island, a chart of where things went down on two more, food in all
  const shuffled = [...land].sort(() => r() - 0.5);
  if (shuffled[0]) put(shuffled[0], 'fins');
  for (const c of shuffled.slice(1, 3)) put(c, 'chart');
  for (const c of cases) put(c, 'food', c.land ? 2 + Math.floor(r() * 2) : 1);
  return hold;
}

const fresh = () => ({
  v: 1, seed: SEED, alive: true, won: false, t: 0, day: 1,
  air: TANKS[0], hp: 100, food: 82, rations: 1,
  tank: 0, suit: 0, fins: false, parts: [], hints: [], taken: [], opened: 0, deepest: 0, signal: null,
});

export function readSave(store = safeStore()) {
  try { const s = JSON.parse(store?.getItem(KEY) ?? 'null'); return s && s.v === 1 && s.alive && !s.won ? s : null; } catch { return null; }
}
function safeStore() { try { return globalThis.localStorage ?? null; } catch { return null; } }

const compass = (dx, dz) => ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];

export function createSurvival({ swimmer, loot, weather, deep = null, store = safeStore() }) {
  const listeners = [];
  const emit = (type, data) => { for (const l of listeners) l(type, data); };
  const say = (text, ms = 4200) => emit('say', { text, ms });
  const hold = stock(loot.cases);
  let S = fresh(), active = false, lastHour = 0, opening = null, openFor = 0, sinceSave = 0, warnedAir = 0, warnedDeep = 0, warnedFood = 0, atCamp = false, lastHurt = 0;

  const save = () => { if (!active || !store) return; try { S.hour = weather.daylight.hour; store.setItem(KEY, JSON.stringify(S)); } catch { /* full or private: the run just is not kept */ } };
  const clear = () => { try { store?.removeItem(KEY); } catch { /* fine */ } };
  const hurt = (n, cause) => {
    if (!S.alive || n <= 0) return;
    S.hp = Math.max(0, S.hp - n);
    lastHurt = n;
    emit('hurt', { n, cause });
    if (S.hp <= 0) { S.alive = false; active = false; clear(); emit('dead', { cause }); }
  };
  const apply = () => { swimmer.swimBoost = active && S.fins ? 1.3 : 1; loot.signal(active && !!S.signal); };
  const partSites = () => loot.cases.filter((c) => !c.taken && hold.get(c.id).some((x) => x.type === 'part'));

  function hint(from, quiet = false, shallowest = false) {
    // the nearest part not yet marked on the chart (or, to start a run, the shallowest)
    const c = partSites().filter((k) => !S.hints.includes(k.id)).sort((a, b) => (shallowest ? a.depth - b.depth : Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z)))[0];
    if (!c) { if (!quiet) say('the paper has run in the wet: nothing left to read'); return null; }
    S.hints.push(c.id);
    const isle = ISLANDS.reduce((b, i) => (Math.hypot(i.x - c.x, i.z - c.z) < Math.hypot(b.x - c.x, b.z - c.z) ? i : b), ISLANDS[0]);
    const far = Math.round(Math.hypot(isle.x - c.x, isle.z - c.z) / 50) * 50;
    if (!quiet) say(`a note: "…went down ${far ? `${far} m ` : 'just '}${compass(c.x - isle.x, c.z - isle.z)} of ${isleName(isle, isle === ISLANDS[0])}, in ${Math.round(c.depth / 5) * 5 || 5} m" · marked on the chart (N)`, 8000);
    return c;
  }

  function open(c) {
    loot.take(c); S.taken.push(c.id); S.opened++;
    const got = [];
    for (const x of hold.get(c.id)) {
      if (x.type === 'part') { S.parts.push(x.n); got.push(`${PARTS[x.n]} of the radio (${S.parts.length} of ${PARTS.length})`); }
      else if (x.type === 'suit' && x.n > S.suit) { S.suit = x.n; got.push(SUIT_NAMES[x.n]); }
      else if (x.type === 'tank' && x.n > S.tank) { S.tank = x.n; S.air = TANKS[x.n]; got.push(`${TANK_NAMES[x.n]} (${Math.round(TANKS[x.n] / 60 * 10) / 10} min of air)`); }
      else if (x.type === 'fins' && !S.fins) { S.fins = true; got.push('long fins: you swim faster'); }
      else if (x.type === 'chart') { const a = hint(c, true), b = hint(c, true); if (a || b) got.push('a chart with crosses on it (N)'); }
      else if (x.type === 'food') { const n = Math.min(x.n, MAX_RATIONS - S.rations); S.rations += n; if (n) got.push(`${n} tin${n > 1 ? 's' : ''} of food`); }
    }
    apply();
    say(got.length ? `in the case: ${got.join(' · ')}` : 'the case is empty', 7000);
    if (S.parts.length === PARTS.length && hold.get(c.id).some((x) => x.type === 'part')) setTimeout(() => say('that is every part: take them back to the mast at camp', 7000), 7200);
    emit('change'); save();
  }

  function pick(it) {
    if (it.kind === 'bottle') { loot.take(it); S.taken.push(it.id); hint(it); emit('change'); return; }
    // food: carried if there is room, eaten on the spot if you are hungry, left where it lies otherwise
    if (S.rations < MAX_RATIONS) { loot.take(it); S.taken.push(it.id); S.rations++; say(it.kind === 'coconut' ? 'a coconut' : 'a clam', 1600); emit('change'); }
    else if (S.food < 100 - MEAL * 0.6) { loot.take(it); S.taken.push(it.id); S.food = Math.min(100, S.food + MEAL); say(it.kind === 'coconut' ? 'you drink a coconut dry' : 'you eat a clam', 2200); emit('change'); }
  }

  const api = {
    get state() { return S; },
    get active() { return active; },
    get airMax() { return TANKS[S.tank]; },
    get limit() { return SUITS[S.suit]; },
    get lastHurt() { return lastHurt; },
    get atCamp() { return atCamp; },
    get opening() { return opening ? openFor / 0.9 : 0; },
    parts: PARTS, maxRations: MAX_RATIONS,
    /** The cases marked on the chart: [{ x, z, found }] */
    marks: () => S.hints.map((id) => loot.cases.find((c) => c.id === id)).filter(Boolean).map((c) => ({ x: c.x, z: c.z, done: c.taken })),
    on(cb) { listeners.push(cb); },
    hasSave: () => !!readSave(store),
    begin() {
      S = fresh(); active = true; opening = null; warnedAir = warnedDeep = warnedFood = 0;
      loot.restore([]);
      weather.daylight.set?.('morning', { hold: false });
      lastHour = weather.daylight.hour;
      apply(); emit('change'); save();
      say('the radio is dead. its parts went down with the boats: find the cases (their strobes flash) and bring five back', 11000);
      const first = hint(loot.camp, true, true);
      if (first) setTimeout(() => active && say(`one went down in shallow water, ${Math.round(Math.hypot(first.x - loot.camp.x, first.z - loot.camp.z) / 10) * 10} m ${compass(first.x - loot.camp.x, first.z - loot.camp.z)} of camp: it is ringed on the chart (N)`, 8000), 11500);
    },
    resume(saved = readSave(store)) {
      if (!saved) return api.begin();
      S = { ...fresh(), ...saved }; active = true; opening = null;
      loot.restore(S.taken);
      if (Number.isFinite(S.hour)) weather.daylight.set?.(S.hour, { hold: false });
      lastHour = weather.daylight.hour;
      apply(); emit('change');
      say(`day ${S.day} · ${S.parts.length} of ${PARTS.length} parts`, 5000);
    },
    /** Leave the run where it is (back to the menu): it is saved, and nothing drains meanwhile. */
    stop() { save(); active = false; apply(); loot.restore([]); emit('change'); },
    abandon() { clear(); active = false; apply(); loot.restore([]); emit('change'); },
    eat() {
      if (!active || S.rations <= 0) return false;
      if (S.food > 96) { say('you are not hungry', 1600); return false; }
      S.rations--; S.food = Math.min(100, S.food + MEAL);
      emit('change');
      return true;
    },
    save,
    update(dt, time) {
      if (!active || dt <= 0) return;
      const p = swimmer.position, under = swimmer.state === 'under', riding = swimmer.state === 'boat';
      S.t += dt;
      // the day turns over: what grows comes back, and a signal sent is answered at first light
      const hour = weather.daylight.hour;
      if (hour < lastHour - 12) { S.day++; loot.regrow('coconut', p, 0.6); loot.regrow('clam', p, 0.4); S.taken = S.taken.filter((id) => loot.items.find((it) => it.id === id)?.taken); emit('change'); }
      if (S.signal && S.day > S.signal.day && hour > 5.9 && hour < 12 && lastHour <= hour) { S.won = true; active = false; clear(); apply(); emit('won', {}); lastHour = hour; return; }
      lastHour = hour;

      // air
      const max = TANKS[S.tank];
      if (under) {
        S.air = Math.max(0, S.air - dt * (swimmer.input.boost ? 1.35 : 1) * Math.max(1, swimmer.breathRate * 0.75));
        const depth = -p.y;
        if (depth > S.deepest) S.deepest = depth;
        if (S.air <= 0) hurt(11 * dt, 'air');
        else if (S.air < Math.min(20, max * 0.25) && time - warnedAir > 30) { warnedAir = time; say('air is low: go up', 3500); }
        // pressure: past what the suit is rated for it hurts, more the further past
        const over = depth - SUITS[S.suit];
        if (over > 0) {
          hurt((2.5 + over * 0.35) * dt, 'pressure');
          if (time - warnedDeep > 12) { warnedDeep = time; say(`too deep for ${S.suit ? 'this suit' : 'bare skin'}: ${SUITS[S.suit]} m is its limit`, 4000); }
        } else if (over > -6 && time - warnedDeep > 40) { warnedDeep = time; say(`${SUITS[S.suit]} m is as deep as ${S.suit ? 'this suit' : 'you can'} go`, 3500); }
      } else {
        S.air = Math.min(max, S.air + dt * max / 2.5);
      }
      // hunger: slower sitting in the boat, faster swimming hard
      S.food = Math.max(0, S.food - dt * (100 / DAY_OF_FOOD) * (riding ? 0.6 : under && swimmer.input.boost ? 1.5 : 1));
      if (S.food <= 0) hurt(0.9 * dt, 'hunger');
      else if (S.food < 22 && time - warnedFood > 60) { warnedFood = time; say(S.rations ? 'you are starving: eat (R)' : 'you are starving: coconuts on the beaches, clams in the shallows', 5000); }
      // rest mends: fed, breathing and not being crushed
      if (S.hp < 100 && S.food > 35 && (!under || S.air > 0) && S.alive) S.hp = Math.min(100, S.hp + dt * (under ? 0.35 : 1.1));
      lastHurt = Math.max(0, lastHurt - dt * 3);

      // what is within reach
      const it = loot.nearest(p, 2.7);
      if (it && it.kind === 'case') {
        if (opening !== it) { opening = it; openFor = 0; }
        openFor += dt;
        if (openFor > 0.9) { opening = null; open(it); }
      } else {
        opening = null;
        if (it && Math.hypot(it.x - p.x, it.z - p.z) < 1.5) pick(it);
      }
      // camp: with every part in hand the radio can be mended
      const c = loot.camp, near = Math.hypot(c.x - p.x, c.z - p.z) < 3.6 && !under;
      if (near && !atCamp) {
        if (S.signal) say('the signal is going out. last until first light', 5000);
        else if (S.parts.length >= PARTS.length) { S.signal = { day: S.day, hour }; apply(); say('the set hums, the lamp comes on: the signal is going out. last until first light', 9000); emit('change'); save(); }
        else say(`the radio needs ${PARTS.length - S.parts.length} more part${PARTS.length - S.parts.length > 1 ? 's' : ''}`, 4000);
      }
      atCamp = near;
      sinceSave += dt;
      if (sinceSave > 8) { sinceSave = 0; save(); }
    },
  };
  // what lives in the deep
  deep?.on?.((type) => { if (active && type === 'hit') { hurt(32, 'creature'); say('it has you', 2500); } });
  addEventListener('pagehide', save);
  return api;
}
