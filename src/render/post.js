// Scene (4x MSAA) → sunbeams marched through the water at half resolution → bloom on real light only →
// tone mapping → a light grade. No grain, no vignette, no aberration.
import * as THREE from 'three/webgpu';
import {
  Fn, Loop, pass, rtt, uniform, uv, vec2, vec3, vec4, float, texture, screenCoordinate, interleavedGradientNoise,
  getViewPosition, length, normalize, max, min, exp, dot, pow, smoothstep, mix, renderOutput, luminance,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { uniforms } from './optics.js';
import { detailTexture } from './surface-detail.js';

export function createPost({ renderer, scene, camera, causticTexture, beamSteps = 28, samples = 4, show = null }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples });
  const color = scenePass.getTextureNode('output');
  const depth = scenePass.getTextureNode('depth');

  // The quad that runs post has its own camera, so the scene camera is passed in by hand.
  const projectionInverse = uniform(new THREE.Matrix4());
  const cameraWorld = uniform(new THREE.Matrix4());
  const eye = uniform(new THREE.Vector3());
  const beamStrength = uniform(1);
  const detail = detailTexture();

  const MAX_DIST = 30;
  const beamNode = Fn(() => {
    const st = uv();
    const d = depth.sample(st).x;
    const viewPos = getViewPosition(st, d, projectionInverse);
    const dist = length(viewPos);
    const dir = normalize(cameraWorld.mul(vec4(viewPos, 0)).xyz);
    const reach = min(dist, MAX_DIST);
    const step = reach.div(beamSteps);
    const jitter = interleavedGradientNoise(screenCoordinate.xy);
    const slant = uniforms.sunDirWater.xz.div(uniforms.sunDirWater.y);
    const t = uniforms.time;
    let sum = float(0).toVar();
    Loop(beamSteps, ({ i }) => {
      const s = float(i).add(jitter).mul(step);
      const p = eye.add(dir.mul(s));
      const under = smoothstep(0.0, 0.35, p.y.negate());
      // follow the sun ray up to the surface: every point on one ray gets the same value, hence shafts
      const entry = p.xz.add(slant.mul(p.y.negate().max(0)));
      const a = texture(causticTexture, entry.div(17.0).add(vec2(t.mul(0.0042), t.mul(0.0023)))).level(float(2.2)).g;
      const b = texture(detail, entry.div(23.0).add(vec2(t.mul(-0.0031), t.mul(0.0047)))).level(float(1)).b;
      const shaft = smoothstep(0.95, 2.1, a.mul(b.mul(2.1)));
      const fade = exp(p.y.min(0).mul(0.17)).mul(exp(s.mul(-0.07))).mul(smoothstep(0.4, 3.0, s));
      sum.addAssign(shaft.mul(fade).mul(under).mul(step));
    });
    // light scatters mostly forward, so shafts are strongest looking toward the sun
    const mu = dot(dir, uniforms.sunDirWater);
    const g = 0.55;
    const phase = float(1 - g * g).div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5)).mul(0.24).add(0.1);
    return vec4(sum.mul(phase), 0, 0, 1);
  })();

  const beams = rtt(beamNode);
  beams.setResolutionScale(0.5);

  const beamTexel = uniform(new THREE.Vector2(1 / 960, 1 / 540));
  const composite = Fn(() => {
    const st = uv();
    // a small tent blur removes the march jitter without smearing the shafts
    let b = beams.sample(st).r.mul(4);
    for (const [x, y, w] of [[1.5, 0, 2], [-1.5, 0, 2], [0, 1.5, 2], [0, -1.5, 2], [1.5, 1.5, 1], [-1.5, 1.5, 1], [1.5, -1.5, 1], [-1.5, -1.5, 1]]) {
      b = b.add(beams.sample(st.add(beamTexel.mul(vec2(x, y)))).r.mul(w));
    }
    b = b.div(16);
    const base = color.sample(st);
    const light = vec3(0.55, 0.93, 0.95).mul(b).mul(0.13).mul(beamStrength);
    return vec4(base.rgb.add(light), base.a);
  })();

  const lit = rtt(composite);
  const glow = bloom(lit, 0.18, 0.5, 1.25);
  const mapped = renderOutput(lit.add(glow));

  const saturation = uniform(1.04);
  const contrast = uniform(1.03);
  const graded = Fn(() => {
    const c = mapped.rgb.toVar();
    c.assign(c.sub(0.5).mul(contrast).add(0.5));
    c.assign(mix(vec3(luminance(c)), c, saturation));
    return vec4(c.max(0), 1);
  })();

  pipeline.outputColorTransform = false;
  // ?show=caustics|beams looks at one stage on its own (debugging only)
  if (show === 'caustics') pipeline.outputNode = vec4(texture(causticTexture, uv().mul(vec2(1.78, 1))).rgb.mul(0.5), 1);
  else if (show === 'beams') pipeline.outputNode = vec4(vec3(beams.sample(uv()).r.mul(0.13)), 1);
  else pipeline.outputNode = graded;

  const size = new THREE.Vector2();
  return {
    pipeline,
    scenePass,
    bloom: glow,
    beamStrength,
    saturation,
    contrast,
    render() {
      camera.updateMatrixWorld();
      projectionInverse.value.copy(camera.projectionMatrixInverse);
      cameraWorld.value.copy(camera.matrixWorld);
      eye.value.setFromMatrixPosition(camera.matrixWorld);
      renderer.getDrawingBufferSize(size);
      beamTexel.value.set(2 / size.x, 2 / size.y);
      pipeline.render();
    },
  };
}
