# Touch-Up

An original browser game: you're a night-shift art restorer. Each day a damaged painting arrives with flaked-off patches, and you mix paint from a small set of pigment tubes to touch up each patch and see how invisible your repairs are.

Built with Vite + TypeScript, Canvas 2D and DOM/CSS. The build is static and uses relative paths (`base: './'`).

The daily painting is seeded from the player's local date (YYYY-MM-DD), so the daily painting is the same for every player on the same local date. The daily resets at local midnight. Practice mode uses a random seed.

See [DESIGN.md](DESIGN.md) for the design.

## Requirements

Node.js 20.19+ or 22+ (developed with Node 24).

## Run

```sh
npm install
npm run dev
```

Then open the local URL Vite prints to play the game. Add `?dev=1` for the M2 dev preview of the generated painting (it shows the stored recipes, so it is not part of the game):

- `?date=YYYY-MM-DD` shows the daily painting for that date (default: today).
- `?practice` or `?practice=SEED` starts a practice painting; add `&patches=3|5|8`. `?date=YYYY-MM-DD` plays another date (handy for testing).
- (`?dev=1` only) `?repaired=1` fills the patches with their target colors.
- `?swatches=1` adds the M1 pigment swatches and sample mixes.

The dev preview lists the day's tubes and each patch's stored recipe (a dev-only spoiler).

## Test

```sh
npm test
```

Unit tests use Vitest (`tests/`). They cover the color conversions, the CIEDE2000 reference pairs, Kubelka–Munk mixing, the seeded PRNG, the daily generator (a year of dates), the renderer and generation time.

`tests/fixtures/golden-m2.json` holds painting-data and pixel fingerprints from an earlier run, and the tests must reproduce them. After an intentional generator change, refresh it with `UPDATE_GOLDEN=1 npx vitest run tests/golden.test.ts`.

Browser check (headless Chrome, two separate browser runs per painting, compared with the same fingerprints):

```sh
npm run build
npx vite preview --port 4173 &
npm run check:browser
```

## Build

```sh
npm run build
npm run preview
```

The static site is written to `dist/`.

## Color core (M1)

- `src/color.ts`: sRGB ↔ linear ↔ XYZ ↔ CIELAB (D65), CIELAB/HSL hue, and CIEDE2000.
- `src/mix.ts`: simplified Kubelka–Munk mixing. It takes the dab-weighted average of K and S per band, computes `R = 1 + K/S − sqrt((K/S)² + 2K/S)`, and converts linear R to sRGB. A mix uses 1–12 dabs.
- `data/pigments.json`: K and S per band for the 12 pigments plus White and Black. S is > 0 in every band.
- `tests/fixtures/ciede2000testdata.txt`: the 34 CIEDE2000 test pairs published by G. Sharma, W. Wu and E. N. Dalal with "The CIEDE2000 Color-Difference Formula: Implementation Notes, Supplementary Test Data, and Mathematical Observations", *Color Research and Application* 30(1), 21–30, 2005. Downloaded from the authors' page, https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/ (file `dataNprograms/ciede2000testdata.txt`).

## Daily generator (M2)

- `src/rng.ts`: string hash + mulberry32, with forked sub-streams.
- `src/daily.ts`: local date string, weekday themes (Mon Coast, Tue Desert dusk, Wed Forest, Thu City night, Fri Abstract blocks, Sat Coast, Sun Forest) and practice seeds.
- `src/pigments.ts`: the day's 6 pigments, always with a warm red/orange, a blue, a yellow and an earth tone. White and Black are always available.
- `src/generator.ts`: the painting as plain data. Each target is a real mix of 2–4 of the day's pigments with 2–9 dabs, and its recipe is stored. Patches 1–2 use 2 pigments, 3–4 use 3, and patch 5 uses 3–4 including White or Black (Black at most 1 dab, in a mix of 5+). Each patch sits inside a shape painted with exactly its target mix.
- `src/render.ts`: writes the pixels directly (no canvas drawing calls), so Node and Chrome produce identical pixels. The brush texture scales linear R, G and B equally (lightness only, at most ±5%) and is left off a clear ring around each patch, so the paint around a patch is exactly the target color.

## Playable loop (M3)

- `src/scoring.ts`: patch score clamp(100 − ΔE00 × 4, 0, 100) to 1 decimal, visibility ratings, the +2 efficiency bonus (capped at 100), daily mean and rank titles.
- `src/game.ts`: selection, palette dabs (max 12), undo, clear, and Apply. Each patch can be applied only once; mixes under 2 dabs need a confirm.
- `src/save.ts`: versioned localStorage save of applied patches, restored on reload.
- `src/ui/game.ts`: the game UI. Mouse, keyboard (1–5, Q W E R T Y, A, S, Ctrl/Cmd+Z, Backspace, C, hold Space, Enter) and touch. The match % appears only after Apply.
- `npm run test:e2e`: end-to-end checks in headless Chrome (puppeteer-core) on desktop and phone touch emulation. Build and serve first: `npm run build && npx vite preview --port 4173 &`.

## Results and meta (M4)

- `src/ui/results.ts`: the Results screen, shown in place of the play layout once every patch is applied. It has the total score and rank, a before/after slider of the whole painting (drag with mouse or touch, tap to jump, or focus the handle and use ←/→, Home, End), a per-patch breakdown with the recipe reveal (each patch's stored recipe and the dabs you used), the share text with a Share button (Clipboard API, with a hidden-textarea fallback), and, for dailies, your stats and score histogram.
- `src/share.ts`: share text, e.g. `Touch-Up 2026-12-17 — 91.4% Conservator` followed by one square per patch (🟩 ≥ 90, 🟨 ≥ 75, 🟧 ≥ 50, 🟥 < 50) and 💡 if nudges were used.
- `src/meta.ts`: versioned localStorage document `touch-up:meta` (version 1) holding stats (games played, streak, best streak, score sum for the average, 10-bucket histogram, last played date), the six achievements (tracked only; no panel yet) and the completed dailies. Empty, corrupt or unversioned data is replaced or migrated field by field.
- Daily lock: finishing a daily records it once. Reloading that day shows the locked Results, rebuilt from the record if the day's save is missing. The next day is a fresh puzzle.
- Practice (`?practice`): never recorded in stats, streaks or achievements, never locked, and restartable with "New practice painting" in the header or on the results.
- `tools/e2e-m4.mjs` is the M4 E2E suite.

## Polish (M5)

- Art: a late-night studio around a wooden easel, a porcelain palette, flat paint tubes with original labels (each has a glyph and a name), paper panels and a vermilion accent. The generator (version 2) builds theme scenery (hills and trees, boats and headlands, mesas and cacti, a dark city skyline, color-field blocks) around the patches. The paint around each patch is still exactly the target color and the brush texture is luminance-only.
- Juice: a dab splat, a 300 ms palette-knife swirl, a 600 ms fill-in wipe on Apply and a sparkle on an Invisible patch.
- Audio (`src/audio.ts`): synthesized with Web Audio only. Dab plip, knife swish, brush whoosh, a 3-note chime that rises with the score, a bell for Invisible and a pad sting on the results. Nothing is created before the first tap or key. At most 8 voices sound at once; the Apply and results sounds take over the oldest dab voice when needed.
- Settings (⚙, or Esc): mute (also the 🔊 button or M), volume, an optional Lab readout (ΔE, ΔL*, Δa*, Δb* after Apply and on the results) and a color-vision note. Stored in `touch-up:settings`.
- Nudges (`src/nudge.ts`, N or the Nudge button): 2 per day, before Apply. Each one names the biggest of ΔL*, Δa* and Δb* in plain words, e.g. "Much too dark. It needs to be lighter." Using one adds 💡 to the share card.
- `prefers-reduced-motion` turns off the swirl, splat, sparkle, wipe and transitions.
- Keys: 1–5 patch · Q W E R T Y tubes · A white · S black · Backspace or Ctrl+Z undo · C clear · hold Space compare · N nudge · Enter apply · M mute · Esc settings.

## E2E

With the preview running (`npm run build && npx vite preview --port 4173 &`):

- `npm run test:e2e` runs the M3, M4 and M5 suites in headless Chrome (`tools/e2e.mjs`, `tools/e2e-m4.mjs`, `tools/e2e-m5.mjs`). The M5 suite covers audio, settings, nudges, reduced motion, the four layouts and text contrast, the build served under a `/touch-up/` subpath, bundle size, memory over 20 practice rounds and frame rate under a 4× CPU throttle.
- `tools/e2e-cross.mjs` runs in Firefox, WebKit, and iPhone 13, iPad and Pixel 7 emulation with Playwright. Playwright is not a project dependency: `npm i --no-save playwright && npx playwright install --with-deps firefox webkit`, then `node tools/e2e-cross.mjs` (or set `PLAYWRIGHT_PATH` to a folder where it is installed).
