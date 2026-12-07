// Everything that happens as you pass through the surface: spray going up, bubbles going down, water
// sheeting off the lens, and the eye adjusting to the brighter world above.
import * as THREE from 'three/webgpu';
import { waveHeight } from '../world/waves.js';
import { seabed } from '../world/layout.js';

export function createBreach({ swimmer, particles, post, renderer, camera, world }) {
  const at = new THREE.Vector3(), ahead = new THREE.Vector3();
  let wet = 10;        // seconds since the lens came out of the water
  let wetness = 0;     // how much water it carried
  let glare = 0;
  const forward = new THREE.Vector3();
  let submerged = true;

  const surfacePoint = (distance, spread = 0) => {
    camera.getWorldDirection(ahead);
    ahead.y = 0;
    ahead.normalize();
    at.copy(camera.position).addScaledVector(ahead, distance);
    at.x += (Math.random() - 0.5) * spread;
    at.z += (Math.random() - 0.5) * spread;
    at.y = waveHeight(at.x, at.z, world.time);
    return at;
  };

  swimmer.on((type, data) => {
    if (type === 'teleport') {
      submerged = data.under;
      wetness = glare = 0;
    } else if (type === 'breach') {
      // a crown of water thrown up around you as your head comes through
      for (let i = 0; i < 7; i++) particles.spray(surfacePoint(0.45 + Math.random() * 1.2, 1.7), 34, { speed: [0.4, 1.5], up: 1.5 + data.speed * 0.55 });
      // a few heavy drops fly right past your face
      particles.spray(surfacePoint(0.55, 0.3), 40, { speed: [0.1, 0.8], up: 2.1 + data.speed * 0.5, size: [0.004, 0.012], spread: 0.35 });
    } else if (type === 'surface') {
      particles.spray(surfacePoint(0.7, 0.8), 24, { speed: [0.2, 0.8], up: 0.5 });
    } else if (type === 'splashdown') {
      for (let i = 0; i < 4; i++) particles.spray(surfacePoint(0.4 + Math.random(), 1.4), 34, { speed: [0.5, 1.8], up: 0.6 + data.speed * 0.5 });
    } else if (type === 'breath') {
      camera.getWorldDirection(ahead);
      at.copy(camera.position).addScaledVector(ahead, 0.5);
      at.y -= 0.4;
      particles.bubbles(at, 18, { spread: 0.08, size: [0.0025, 0.01], life: [2.5, 4.5] });
    }
  });

  return {
    get sinceEmerging() { return wet; },
    update(dt, time) {
      const below = camera.position.y < waveHeight(camera.position.x, camera.position.z, time);
      if (below !== submerged) {
        submerged = below;
        if (!below) {
          wet = 0;
          wetness = 1;
          glare = 1;
        } else {
          // plunging: a cloud of bubbles dragged down with you
          camera.getWorldDirection(ahead);
          for (let i = 0; i < 5; i++) {
            at.copy(camera.position).addScaledVector(ahead, 0.5 + Math.random() * 1.1);
            at.x += (Math.random() - 0.5) * 1.1;
            at.z += (Math.random() - 0.5) * 1.1;
            at.y = Math.min(at.y, -0.15) - Math.random() * 0.5;
            particles.bubbles(at, 38, { spread: 0.45, speed: [0.05, 0.7], size: [0.005, 0.035], life: [0.8, 3] });
          }
          wetness = 0;
          glare = 0;
        }
      }
      wet += dt;
      glare *= Math.exp(-dt * 2.4);
      post.wetTime.value = wet;
      post.wetness.value = wetness * Math.max(0, 1 - Math.max(0, wet - 1.4) / 1.4);
      // meter like a camera: peering down at sunlit sand from close up, stop down so it keeps its grain
      const p = camera.position;
      const down = THREE.MathUtils.smoothstep(-camera.getWorldDirection(forward).y, 0.35, 0.95);
      const close = 1 - THREE.MathUtils.smoothstep(p.y - seabed(p.x, p.z), 0.8, 2.6);
      renderer.toneMappingExposure = 1 + glare * 0.3 - down * close * 0.26;
    },
  };
}
