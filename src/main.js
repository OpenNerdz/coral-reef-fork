import * as THREE from 'three/webgpu';
import { FLAGS, QUALITY, pickQuality } from './core/config.js';
import { createRenderer, pixelRatioFor } from './core/renderer.js';
import { installWorldTaste } from './core/world-taste-hook.js';
import { uniforms, waterFogNode, setCausticTexture } from './render/optics.js';
import { createCaustics } from './render/caustics.js';
import { createLights } from './render/lights.js';
import { createPost } from './render/post.js';
import { createTerrain } from './world/terrain.js';
import { backgroundNode } from './world/sky.js';
import { createSurface } from './world/surface.js';
import { createReef } from './world/reef.js';
import { createAnemones } from './world/anemone.js';
import { createSchools } from './life/schools.js';
import { createTurtle } from './life/turtle.js';
import { createIndividuals } from './life/individuals.js';
import { createMarineSnow, createParticlePool } from './fx/particles.js';
import { createIsland } from './world/island.js';
import { waveHeight } from './world/waves.js';
import { CAMERAS } from './world/cameras.js';

const status = document.getElementById('status');

function fail(error) {
  console.error(error);
  document.body.classList.add('failed');
  if (status) {
    status.textContent = String(error?.message) === 'webgpu'
      ? 'This reef needs WebGPU. Try a current Chrome, Edge or Safari.'
      : 'The reef could not start. Reload to try again.';
    status.hidden = false;
  }
}

async function main() {
  const qualityName = pickQuality();
  const quality = QUALITY[qualityName];
  const renderer = await createRenderer();
  const canvas = renderer.domElement;
  canvas.id = 'reef';
  document.body.prepend(canvas);

  const scene = new THREE.Scene();
  scene.fogNode = waterFogNode;
  scene.backgroundNode = backgroundNode;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.08, 3000);

  const caustics = createCaustics({ size: quality.causticSize });
  setCausticTexture(caustics.texture);
  const lights = createLights(scene, { shadowSize: quality.shadow });

  const systems = [];
  const world = { time: 8, timeScale: 1, frozen: false };

  scene.add(createTerrain({ segments: qualityName === 'low' ? 300 : 440 }));

  const reef = createReef({ lodNear: quality.lodNear, lodMid: quality.lodMid, density: quality.density });
  scene.add(reef.group);
  systems.push(reef);

  const anemones = createAnemones();
  scene.add(anemones.mesh);

  const schools = createSchools({ renderer, scale: quality.school });
  scene.add(schools.group);
  systems.push(schools);

  const turtle = createTurtle();
  scene.add(turtle.root);
  systems.push(turtle);

  const fishes = createIndividuals({ anemoneHomes: anemones.homes, colonies: reef.placed });
  scene.add(fishes.group);
  systems.push(fishes);

  scene.add(createMarineSnow(quality.snow));
  const particles = createParticlePool();
  scene.add(particles.sprite);
  systems.push(particles);
  fishes.onBite((at) => particles.crumbs(at, 16));

  const island = createIsland();
  scene.add(island.group);
  systems.push(island);

  const surface = createSurface();
  scene.add(surface.mesh);
  systems.push(surface);

  const post = createPost({
    renderer, scene, camera, causticTexture: caustics.texture, beamSteps: quality.beamSteps, samples: quality.msaa,
    show: FLAGS.show,
  });

  const resize = () => {
    renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight, quality.maxPixels));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    // keep the reef wide on a phone held upright
    camera.fov = camera.aspect < 1 ? 76 : 62;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  camera.position.set(...CAMERAS.hero.position);
  camera.lookAt(...CAMERAS.hero.target);

  const tick = (dt) => {
    world.time += dt;
    uniforms.time.value = world.time;
    for (const s of systems) s.update(dt, world.time, camera);
    lights.update(camera);
    // sunbeams only exist seen from under the water
    const eyeDepth = waveHeight(camera.position.x, camera.position.z, world.time) - camera.position.y;
    post.beamStrength.value = THREE.MathUtils.smoothstep(eyeDepth, 0.0, 0.6);
    caustics.render(renderer, world.time);
    post.render();
  };

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)) * world.timeScale;
    last = now;
    if (!world.frozen) tick(dt);
  });

  let framesShown = 0;
  const ready = new Promise((resolve) => {
    const wait = () => (++framesShown > 4 ? resolve() : requestAnimationFrame(wait));
    requestAnimationFrame(wait);
  });

  installWorldTaste({
    camera,
    cameras: CAMERAS,
    setTimeScale: (s) => { world.timeScale = s; },
    ready,
  });

  // Hooks for the recorder and the test scripts.
  window.__reef = {
    renderer, scene, camera, world, post,
    freeze() { world.frozen = true; },
    advance(dt) { tick(dt); },
    setView(position, target) {
      camera.position.set(...position);
      camera.lookAt(...target);
    },
    stats: () => ({ drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles }),
  };

  await ready;
  document.body.classList.add('ready');
  if (FLAGS.debug) console.log('[reef] ready', JSON.stringify({ ...window.__reef.stats(), ...reef.stats() }));
}

main().catch(fail);
