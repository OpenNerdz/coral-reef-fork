![A sunlit coral reef with a green turtle over a white sand channel](media/hero.jpg)

# Coral Reef

A bright, shallow tropical reef you can swim through in the browser, with the surface and the sky just above you.
Built with three.js on WebGPU. Every model, texture and sound is made by code.

**[Play it](https://starknightt.github.io/coral-reef/)** · [60 second clip](https://github.com/StarKnightt/coral-reef/releases/download/v1.0/coral-reef.mp4)

![Surfacing: blue sky, a palm island and water villas over a clear lagoon](media/surface.jpg)

## Run it

```bash
pnpm i
pnpm dev      # then open the address it prints
```

`pnpm build` writes a static site to `dist/`. It needs a browser with WebGPU (current Chrome or Edge; Safari 26+).

## Controls

| | Keyboard and mouse | Phone |
|---|---|---|
| Look | click, then move the mouse | drag the right side |
| Swim | W A S D (arrows also turn) | drag the left side |
| Up / down | Space or E / C or Q | the two round buttons |
| Faster | Shift | push the stick all the way |
| Sound | M, or the speaker button | the speaker button |

Swim up to break the surface. Dive again whenever you like.

## What's in it

- **Water**: Snell's window and total reflection from below, Fresnel reflection and a clear lagoon from above,
  depth fog that takes red first, sunbeams, marine snow.
- **Light**: caustics computed each frame from the same waves you see on the surface.
- **Reef**: branching, table, brain, boulder, leather, fan and tube corals, sponges and swaying anemones,
  laid out along a gentle loop so there is something ahead of you wherever you turn.
- **Fish**: schools simulated on the GPU that open around you; clownfish that peek from their anemone;
  blue tangs, butterflyfish pairs and parrotfish that crunch coral.
- **Turtle**: a green turtle that greets you, leads along the reef and slows to let you swim alongside.
- **Above**: waves, clouds, a palm island with water villas.
- **Sound**: ocean, bubbles, splashes and soft music, all synthesized with Web Audio.

## Options

| URL | Does |
|---|---|
| `?hud=0` | hides all UI, for recording |
| `?cam=hero` | starts on a named camera (`hero`, `wide`, `garden`, `away`, `motion`, `surface`, `above`) |
| `?q=low` / `?q=high` | forces a quality level |
| `?touch` | shows the touch controls on a desktop |

## Checks and recording

These drive the world in a real browser on the GPU (they refuse to run on a software renderer).
Run `pnpm exec playwright install chromium` once first.

```bash
node scripts/shoot.mjs               # screenshots from every named camera
node scripts/play.mjs                # scripted play-through: swim, breach, float, dive
node scripts/perf.mjs                # real frame rate
node scripts/record.mjs              # the 60 s clip (needs ffmpeg with NVENC)
```

## How it was built

Built by Claude Code from [PROMPT.md](PROMPT.md), with the
[world-taste](https://github.com/StarKnightt/world-taste) skill for art direction and for checking screenshots
against real reef photography. See [DONE.md](DONE.md) for what would be improved next.

## Credits

[CREDITS.md](CREDITS.md): software and the 40 Wikimedia Commons reference photos.
