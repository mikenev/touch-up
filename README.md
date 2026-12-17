# Touch-Up

An original browser game: you're a night-shift art restorer. Each day a damaged painting arrives with flaked-off patches, and you mix paint from a small set of pigment tubes to touch up each patch and see how invisible your repairs are.

Built with Vite + TypeScript, Canvas 2D and DOM/CSS. The build is static and uses relative paths (`base: './'`).

The daily painting is seeded from the player's local date, so players on the same local date get the same painting. The daily resets at local midnight.

See [DESIGN.md](DESIGN.md) for the design.

## Requirements

Node.js 20.19+ or 22+ (developed with Node 24).

## Run

```sh
npm install
npm run dev
```

Then open the local URL Vite prints. In milestone M1 the page is a dev view of the pigment swatches and sample mixes.

## Test

```sh
npm test
```

Unit tests use Vitest (`tests/`). They cover the color conversions, the CIEDE2000 reference pairs and Kubelka–Munk mixing.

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
