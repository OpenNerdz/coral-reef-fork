# PROGRESS

Task: `PROMPT.md`. The world is built. See `DONE.md` for the live link and what to improve next.

## Art direction
world-taste #6 "Tropical island noon", taken underwater. REALISM 8, DENSITY 9, LIFE 9. Eye-level snorkeller
camera, sun about 62 degrees. Declare block and sampled colour targets: `docs/observations.md`.

## Rules to keep when changing things
- After a visual change run `node scripts/check.mjs` (world-check on the GPU) against the refs and go through
  the world-taste slop list.
- `refs/` is gitignored: never commit it, and do not re-run `refs.mjs` into it (it was assembled by hand).
- pnpm only.

## Where things are
- `src/world` reef, corals, terrain, island, surface, sky, cameras · `src/render` optics, caustics, lights, post
- `src/life` schools (GPU compute), single fish, turtle · `src/play` swimmer, breach · `src/audio`, `src/ui`
- `scripts/` shoot, play (scripted play test), perf, strip (motion), record + tour (the clip), check

## Gotchas
- three draws the scene once per animation frame: a script that calls `__reef.advance` many times in one task
  must wait for a new frame before capturing.
- world-check compares every shot with the average of all reference photos, not just that camera's folder.
