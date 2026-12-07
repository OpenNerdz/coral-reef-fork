# Done

**Play:** https://starknightt.github.io/coral-reef/
**Code:** https://github.com/StarKnightt/coral-reef
**60 second clip:** https://github.com/StarKnightt/coral-reef/releases/download/v1.0/coral-reef.mp4
(local copy: `media/coral-reef.mp4`)

## Run it

```bash
pnpm i
pnpm dev
```

`pnpm build` makes the static site in `dist/`; pushing to `main` deploys it to GitHub Pages.
`node scripts/record.mjs` renders the clip again (needs ffmpeg with NVENC and
`pnpm exec playwright install chromium`).

## What was checked

On the RTX 4060 (production build, real frame rate):

| | 1920x1080 | 2560x1440 |
|---|---|---|
| first view, swimming | 115-126 fps | 82-90 fps |
| above water | 96 fps | 66 fps |

- **world-check** against 27 real photos: no "Must fix". Remaining notes are on the two views that are mostly
  water and sky. It averages all photos together; against their own photos, looking up at the surface is flatter
  (contrast 0.11 vs 0.16) and the view above water is a little brighter and flatter (0.61 vs 0.55 brightness,
  0.13 vs 0.17 contrast).
- **Slop list** gone through on all seven cameras and on the clip.
- **Play-through**: swim, rise, breach, float, dive, sea floor.
- **Phone emulation** (portrait and landscape, real touch events): stick, look drag and up button work.
- `?hud=0` leaves nothing on screen but the world. No console or network errors.

Proof images, local only because they contain the reference photos or are large:
`.world-check/proof/contact-sheet.png`, `hero-vs-reference.jpg`, `turtle-slow-motion.png`.

## What still differs from the reference photos

- **Looking up at the surface** is flatter than the photos. Their contrast comes largely from dark subjects
  (a whale shark, divers) and from glitter that is denser and sharper than ours.
- **Round corals up close** (boulder, brain) read smoother than real colonies; they lack polyp-scale relief.
- **Bare rock very close up** looks painted rather than encrusted.
- **The turtle** next to a real one has a smaller head, a smooth neck without folds, and flat painted scales.
- **Above water** the light is cleaner and the sea calmer than in the photos.

## What I'd improve next

1. Polyp-level detail on coral within about a metre (parallax or a displaced close-up level of detail).
2. A denser, sharper glitter pattern in Snell's window.
3. More life that rewards looking: a ray over the sand, a reef shark far off in the blue, shrimp and gobies.
4. A skinned turtle with a smoother neck and flipper joint, and a second turtle.
5. A WebGL2 fallback, so browsers without WebGPU see the reef instead of a message.
6. Test on real phones: the touch controls and low quality level were only checked on desktop emulation.
