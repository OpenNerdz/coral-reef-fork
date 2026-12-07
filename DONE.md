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

RESULTS

## What still differs from the reference photos

- **Looking up at the surface** is flatter than the photos. Their contrast comes largely from dark subjects
  (a whale shark, divers) and from glitter that is denser and sharper than ours.
- **Round corals up close** (boulder, brain) read smoother than real colonies; they lack polyp-scale relief.
- **Bare rock very close up** looks painted rather than encrusted.
- **The turtle** is smooth-skinned up close, and its flippers have no claws or raised scales.

## What I'd improve next

1. Polyp-level detail on coral within about a metre (parallax or a displaced close-up level of detail).
2. A denser, sharper glitter pattern in Snell's window.
3. More life that rewards looking: a ray over the sand, a reef shark far off in the blue, shrimp and gobies.
4. A skinned turtle with a smoother neck and flipper joint, and a second turtle.
5. A WebGL2 fallback, so browsers without WebGPU see the reef instead of a message.
6. Test on real phones: the touch controls and low quality level were only checked on desktop emulation.
