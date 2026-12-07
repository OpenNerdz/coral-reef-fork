# PROGRESS (saved 2026-12-07, stopped for a power cut)

Task: `PROMPT.md`. Resume by reading it, this file and `docs/observations.md`.

## Extra instructions given mid-session
- Follow world-taste fully, using the newer copy: `F:\world-taste\skills\world-taste\` (SKILL.md v1.2.0 and
  references). Declare, pick the closest art direction, plan shots, `refs.mjs` per camera, reject near misses.
- Run world-check against the refs after every big change and go through the slop list. Do not ship anything
  that has not passed the check against the real photos.
- 10-20+ real refs, about 4-5 per camera, every one checked by eye.

## Art direction (picked)
#6 "Tropical island noon" taken underwater. REALISM 8, DENSITY 9, LIFE 9. Eye-level snorkeller camera.
Sun elevation about 62 deg, `#fff6e3`. Full declare block and sampled colour targets: `docs/observations.md`.

## Refs status: DONE
- `refs/` (gitignored, never commit): 27 camera photos, all checked: hero 4, wide 4, garden 4, away 3,
  motion 4, surface 4, above 4. Plus 13 species close-ups in `refs/.species/` (dot folder, so world-check
  skips it in its averages). Credits in `refs/CREDITS.md` (copy the credits into README at ship time).
- Search plan: `refs-plan.json`. Do NOT re-run refs.mjs into `refs/`: it deletes that camera's photos and
  `refs/` was hand-assembled from several pulls.

## Done
- git init (branch main), `.gitignore`, `package.json` (pnpm; three 0.187.0, vite, playwright), Chromium installed.
- `scripts/gpu.mjs` (GPU-asserting Playwright launch with teardown) and `scripts/probe.mjs`.
  Verified: headless WebGPU adapter is nvidia lovelace (RTX 4060).
- **No scene code written yet** (no index.html, no src/).

## Exact next step
Create `vite.config.js` (base './'), `index.html`, `src/main.js` with the WebGPURenderer + post pipeline, then
build one system at a time in this order: terrain (seabed) -> water optics/light -> surface and sky -> coral and
anemones -> fish and turtle -> particles -> above-water island -> controls and breach -> audio -> polish.
After each: register cameras hero, wide, garden, away, motion, surface, above with
`world-taste-hook.js` and run world-check.

## Design decisions already made
- WebGPU + TSL, plain JS + Vite. All geometry/textures/audio procedural (no Blender MCP available here).
- Underwater fog: `scene.fogNode` is a free node in r187 (reads `output`), so do per-channel absorption and
  view-direction-dependent in-scatter there; handle the above/below split per fragment for the waterline.
- Caustics + depth absorption: set `sun.colorNode` (AnalyticLightNode uses `light.colorNode`; include
  intensity in it). Caustics = refracted wave grid splatted into a tileable render target with mipmaps.
- God rays: volumetric march along the sun direction (own pass). Surface from below: Snell window with sky,
  total internal reflection from a one-off top-down "reef map"; same map gives the lagoon seen from above.
- Schools: TSL compute boids that part around the player; single fish (clownfish, blue tangs, parrotfish) and
  turtle on CPU; turtle follows the gentle reef path and matches speed beside the player.
- Coral instanced with near/far LOD; flipper/fish/tentacle motion in vertex shaders.

## Left (from PROMPT.md)
- The whole world, play (mouse/keyboard + phone), breach moment, audio and music, 60 fps check.
- star-toast: not in local `F:\sky-islands\index.html`; get it with
  `git -C /f/sky-islands show origin/main:index.html` (block starts `<!-- star-toast`), change `sky-islands`
  to `coral-reef` in REPO and KEY. `?hud=0` must hide all UI including it (the script already returns early).
- world-check: its launch has no WebGPU in headless shell and adds `--enable-unsafe-swiftshader`; run it with
  `--headed`, or via a copy that launches like `scripts/gpu.mjs`.
- Record 60 s clip ending on the breach (step frames, ffmpeg NVENC), README with screenshot and credits,
  public repo `StarKnightt/coral-reef` (does not exist yet; gh is logged in) with Pages on, DONE.md.
