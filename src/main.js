import * as THREE from 'three/webgpu';
import './world/landforms.js'; // first of the world: the ground is whole before anything asks its height
import { FLAGS, QUALITY, pickQuality } from './core/config.js';
import { createRenderer, pixelRatioFor } from './core/renderer.js';
import { createGovernor } from './core/governor.js';
import { installWorldTaste } from './core/world-taste-hook.js';
import { uniforms, waterFogNode, setCausticTexture } from './render/optics.js';
import { createCaustics } from './render/caustics.js';
import { createLights } from './render/lights.js';
import { createPost } from './render/post.js';
import { createTerrain } from './world/terrain.js';
import { backgroundNode } from './world/sky.js';
import { createSurface } from './world/surface.js';
import { createWeather } from './world/weather.js';
import { WS } from './world/weather-uniforms.js';
import { createReef } from './world/reef.js';
import { createAnemones } from './world/anemone.js';
import { createSchools } from './life/schools.js';
import { createTurtle } from './life/turtle.js';
import { createIndividuals } from './life/individuals.js';
import { createOuterLife } from './life/outer-life.js';
import { createSenses } from './life/senses.js';
import { createMarineSnow, createParticlePool } from './fx/particles.js';
import { createDeep } from './fx/deep.js';
import { createIsland } from './world/island.js';
import { createStreams } from './world/streams.js';
import { waveHeight } from './world/waves.js';
import { CAMERAS } from './world/cameras.js';
import { HOME } from './world/layout.js';
import { createSwimmer, coralHeights } from './play/swimmer.js';
import { createBreach } from './play/breach.js';
import { createBoat } from './play/boat.js';
import { createLiveAudio } from './audio/live.js';
import { createHud } from './ui/hud.js';
import { createSeafloor } from './world/seafloor.js';
import { createThings } from './world/things.js';
import { createCaves } from './world/caves.js';
import { createLandmarks } from './world/landmarks.js';
import { createLoot } from './play/loot.js';
import { createSurvival } from './play/survival.js';
import { createTitle } from './ui/title.js';
import { createVitals } from './ui/vitals.js';

// the loading screen is plain HTML and CSS in index.html, so it is up before this script has even arrived
const loader = document.getElementById('loader');
const status = document.getElementById('status');

function fail(error) {
  console.error(error);
  document.body.classList.add('failed');
  // said even with ?hud=0: a blank page would tell nobody anything
  document.documentElement.classList.remove('nohud');
  if (status) {
    status.textContent = String(error?.message) === 'webgpu'
      ? 'This reef needs WebGPU. Try a current Chrome, Edge or Safari.'
      : 'The reef could not start. Reload to try again.';
  }
}

async function main() {
  if (FLAGS.hud) {
    // let it paint before the long build (a hidden tab never gets a frame, hence the timeout too)
    await new Promise((r) => { setTimeout(r, 150); requestAnimationFrame(() => requestAnimationFrame(r)); });
  }
  const qualityName = pickQuality();
  const quality = QUALITY[qualityName];
  const renderer = await createRenderer();
  const canvas = renderer.domElement;
  canvas.id = 'reef';
  document.body.prepend(canvas);

  const scene = new THREE.Scene();
  scene.fogNode = waterFogNode;
  scene.backgroundNode = backgroundNode;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 4500);

  const caustics = createCaustics({ size: quality.causticSize });
  setCausticTexture(caustics.texture);
  const lights = createLights(scene, { shadowSize: quality.shadow });
  // wind, cloud, rain, sea state and lightning: one source every system reads (world/weather.js)
  const weather = createWeather({ scene, renderer, quality });

  const systems = [];
  // the recorder steps the world itself, so a recording starts from the same moment every time
  const world = { time: 8, timeScale: 1, frozen: FLAGS.record };

  const seabed = createTerrain({ segments: qualityName === 'low' ? 300 : 440 });
  scene.add(seabed);

  const reef = createReef({ lodNear: quality.lodNear, lodMid: quality.lodMid, density: quality.density });
  scene.add(reef.group);
  systems.push(reef);

  const anemones = createAnemones();
  scene.add(anemones.mesh);

  // what the fish know about you, the turtle and the surface: shared by every animal
  const senses = createSenses();

  const schools = createSchools({ renderer, scale: quality.school, senses });
  scene.add(schools.group);
  systems.push(schools);

  const turtle = createTurtle({ portrait: innerWidth < innerHeight });
  scene.add(turtle.root);
  systems.push(turtle);

  // the tops of the corals, for everything that has to pass over them: you and the fish
  const coralTop = coralHeights(reef.placed);
  const fishes = createIndividuals({ anemoneHomes: anemones.homes, colonies: reef.placed, senses, coralTop });
  scene.add(fishes.group);
  systems.push(fishes);

  scene.add(createMarineSnow(quality.snow));
  const particles = createParticlePool();
  scene.add(particles.sprite);
  systems.push(particles);
  fishes.onBite((at) => { particles.crumbs(at, 16); schools.feed(at); });

  const island = createIsland();
  scene.add(island.group);
  systems.push(island);
  island.forest.setRenderer?.(renderer); // it photographs its trees for drawing them far off (jungle-impostor.js)
  // the fresh water: streams, falls and pools on the islands (world/streams.js)
  const streams = createStreams({ renderer, scene, quality });
  scene.add(streams.group);
  systems.push(streams);

  const surface = createSurface({ quality });
  scene.add(surface.mesh);
  systems.push(surface);

  const reefOnly = new Set([reef, schools, turtle, fishes]);
  const reefLife = [reef.group, schools.group, turtle.root, fishes.group, anemones.mesh].map((object) => ({ object, on: true }));

  const post = createPost({
    renderer, scene, camera, causticTexture: caustics.texture, beamSteps: quality.beamSteps, samples: quality.msaa,
    show: FLAGS.show,
  });
  // by moonlight the eye loses colour (world/daylight.js); by day the grade is as it was
  const daySaturation = post.saturation.value;
  systems.push({ update() { post.saturation.value = daySaturation * (1 - 0.55 * WS.night); } });
  // the reefs, fish and open-water life round every other island (life/outer-life.js)
  const outer = createOuterLife({ renderer, scene, reef, fishes, senses, particles, quality });
  scene.add(outer.group);
  systems.push(outer);
  // the open sea floor, its deeps and what lies on it, round wherever you are (world/seafloor.js)
  const seafloor = createSeafloor({ renderer, scene, quality });
  scene.add(seafloor.group);
  systems.push(seafloor);
  // and what lies on it: wrecks, bones, vents, arches, fallen rock and the reef on the pinnacles (drawn with the
  // home reef's corals), built as you come near (world/things.js)
  const things = createThings({ renderer, scene, quality, reef });
  scene.add(things.group);
  systems.push(things);
  // the caves in the cliffs and the hills (world/caves.js)
  const caves = createCaves({ renderer, scene, camera });
  scene.add(caves.group);
  systems.push(caves);
  // the ruins, the summit lookouts and what was left behind (world/landmarks.js)
  const landmarks = createLandmarks({ renderer, scene, camera });
  scene.add(landmarks.group);
  systems.push(landmarks);

  // what you cannot walk through: trunks from the forest, boulders and logs from the undergrowth
  const rocks = [];
  const obstacles = (x, z, radius, out) => {
    island.forest.trunksNear(x, z, radius, out);
    island.undergrowth.blockersNear(x, z, radius, rocks);
    for (const b of rocks) out.push(b);
    island.wallsNear(x, z, radius, out);
    streams.blockersNear(x, z, radius, out);
    caves.wallsNear(x, z, radius, out, camera.position.y);
    landmarks.wallsNear(x, z, radius, out, camera.position.y);
    return out;
  };
  // (and the rock over a cave stands to be walked on, and the bank of shingle before a sea cave, and a ruin's
  // terrace or a lookout's deck)
  const platform = (x, z, feet) => Math.max(island.deckAt(x, z), caves.roofAt(x, z, feet), landmarks.deckAt(x, z));
  const swimmer = createSwimmer({ camera, element: canvas, coralTop: (x, z) => Math.max(coralTop(x, z), outer.top(x, z)), obstacles, platform, solids: things.solids });
  senses.listen(swimmer);
  const boat = createBoat({ mesh: island.boat, swimmer, particles });
  // the boat's wake and your ripples on the sea
  surface.track({ swimmer, boat });
  systems.push(boat);
  // the deep: the light dying with depth, the torch, what you see down there and what lives there (fx/deep.js)
  const deep = createDeep({ renderer, scene, camera, swimmer, particles, post, boat, senses, quality, world });
  systems.push(deep);
  const breach = createBreach({ swimmer, particles, post, renderer, camera, world });
  const audio = createLiveAudio({ swimmer, camera, fishes, weather, boat, island, quality });
  // things to pick up, the survival run that uses them, and the title screen that starts either mode
  const loot = createLoot({ scene });
  systems.push(loot);
  const run = createSurvival({ swimmer, loot, weather, deep });
  if (FLAGS.hud) createHud({ swimmer, audio, boat, deep, run, loot });
  const title = createTitle({ swimmer, run, loot, audio, canvas, show: FLAGS.menu });
  const vitals = FLAGS.hud ? createVitals({ run, title }) : null;
  if (!FLAGS.menu) loot.group.visible = FLAGS.mode === 'survive';

  // The frame-rate governor. The quality level fixed what the world is made of; this holds the frame rate by
  // trading resolution, a little at a time, and gives it back when there is room. A device that still cannot
  // keep up at its lowest resolution is held to a steady 30 frames a second, which is also the cooler choice.
  // What it may switch while the world runs, least missed first; `floor` is how far resolution falls before each.
  const rungs = [{ name: 'shadow rate', floor: 0.86, set: (on) => { lights.shadowEvery = on ? 2 : 4; } }];
  if (surface.canRefract) rungs.push({ name: 'refraction', floor: 0.78, set: (on) => surface.setRefract(on) });
  if (quality.landShadow > 0) rungs.push({ name: 'land shadows', floor: 0.7, set: (on) => island.landShadow(on) });
  const queue = renderer.backend.device?.queue;
  const governor = createGovernor({
    quality, rungs, tier: qualityName,
    resize: () => resize(),
    whenDone: queue?.onSubmittedWorkDone ? (cb) => queue.onSubmittedWorkDone().then(cb, () => {}) : null,
    on: (!navigator.webdriver || FLAGS.governor) && !FLAGS.record && !FLAGS.gpuTime,
    fixedScale: Number.parseFloat(FLAGS.scale),
  });
  // how the visit went decides the level the next one starts at
  addEventListener('pagehide', () => governor.learn());
  document.addEventListener('visibilitychange', () => { if (document.hidden) governor.learn(); });

  let baseFov = 62;
  const resize = () => {
    renderer.setPixelRatio(Math.max(0.5, pixelRatioFor(innerWidth, innerHeight, quality.maxPixels) * governor.scale));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    // keep the reef wide on a phone held upright
    baseFov = camera.aspect < 1 ? 76 : 62;
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  // some phones report the old size on the turn itself; measure again once it has settled
  screen.orientation?.addEventListener?.('change', () => setTimeout(resize, 250));
  resize();

  swimmer.setPose(CAMERAS.hero.position, CAMERAS.hero.target);

  // build the surfacing shader now, while the loading note is still up, not at the moment you break through
  weather.update(0, world.time, camera);
  surface.update(0, world.time, camera);
  for (const material of surface.materials) {
    surface.mesh.material = material;
    uniforms.time.value = world.time;
    caustics.render(renderer, world.time);
    post.render();
  }

  const tick = (dt) => {
    world.time += dt;
    uniforms.time.value = world.time;
    // you move first: the fish, the turtle and the culling all react to where you are
    title.frame(dt, world.time);
    swimmer.update(dt, world.time, baseFov);
    weather.update(dt, world.time, camera);
    senses.update(dt, world.time, camera, swimmer, turtle);
    // The reef and everything that lives on it stop when you are too far off to see any of it: a walk in
    // the hills of another island should not pay for a thousand fish.
    // From above the water you only see into it close by, so out of the water the reef's reach is shorter.
    const atReef = Math.hypot(camera.position.x - HOME.x, camera.position.z - HOME.z) < (camera.position.y > 0.4 ? (reefLife[0].on ? 190 : 170) : 330);
    // the lagoon's sea bed: out of the water you only see it through the shallows near you
    {
      const c = seabed.userData.centre, away = Math.hypot(camera.position.x - c.x, camera.position.z - c.y) - seabed.userData.reach;
      seabed.visible = camera.position.y < 0.4 ? away < 260 : away < 120;
    }
    if (atReef !== reefLife[0].on) for (const s of reefLife) { s.on = atReef; s.object.visible = atReef; }
    for (const s of systems) if (atReef || !reefOnly.has(s)) s.update(dt, world.time, camera);
    breach.update(dt, world.time);
    run.update(dt, world.time);
    vitals?.update(dt, swimmer, weather.daylight.hour);
    audio.update(dt, world.time);
    lights.update(camera);
    // sunbeams only exist seen from under the water
    const eyeDepth = waveHeight(camera.position.x, camera.position.z, world.time) - camera.position.y;
    post.beamStrength.value = THREE.MathUtils.smoothstep(eyeDepth, 0.0, 0.6);
    caustics.render(renderer, world.time);
    post.render();
  };

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    // held to the governor's frame rate: a frame that comes too soon is left undrawn
    if (governor.cap && now - last < 1000 / governor.cap - 3) return;
    governor.frame(now - last);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)) * world.timeScale;
    last = now;
    if (world.frozen) return;
    const t0 = performance.now();
    // the pause card and the endings stop the clock; the picture is still drawn
    tick(title.paused ? 0 : dt);
    governor.submitted(t0);
  });

  let framesShown = 0;
  const ready = new Promise((resolve) => {
    const wait = () => (++framesShown > 4 ? resolve() : requestAnimationFrame(wait));
    requestAnimationFrame(wait);
  });

  installWorldTaste({
    camera,
    cameras: CAMERAS,
    setView: (c) => swimmer.setPose(c.position, c.target),
    setTimeScale: (s) => { world.timeScale = s; },
    ready,
  });

  // Hooks for the recorder and the test scripts.
  window.__reef = {
    governor, tier: qualityName, loot, run, title,
    renderer, scene, camera, world, post, swimmer, boat, turtle, fishes, schools, particles, anemones, reef, lights, caustics, surface, island, streams, systems, senses, audio, outer, weather, seafloor, things, caves, landmarks, deep, abyss: deep.creature,
    quality: qualityName,
    freeze() { world.frozen = true; },
    advance(dt) { tick(dt); },
    setView(position, target) {
      swimmer.setPose(position, target);
      if (world.frozen) tick(0);
    },
    stats: () => ({ drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles }),
  };

  await ready;
  if (!FLAGS.menu && (FLAGS.mode === 'survive' || FLAGS.mode === 'explore')) title.play(FLAGS.mode, { resume: FLAGS.mode === 'survive' && run.hasSave() });
  document.body.classList.add('ready');
  // fade away over the first frame, then leave the page so it costs nothing while you swim
  loader?.classList.add('done');
  setTimeout(() => loader?.remove(), 1200);
  if (FLAGS.debug) console.log('[reef] ready', JSON.stringify({ ...window.__reef.stats(), ...reef.stats() }));
}

main().catch(fail);
