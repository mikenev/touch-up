# Touch-Up — Game Design Doc

**Date:** 2026-12-17 · **Status:** Design only. Not approved for implementation or publishing.
**Audience:** Lead Developer Bot + Game Dev, Art Dev, Audio Dev, or an outside coding agent (e.g., Antigravity). Written to be built without follow-up questions; every open question at the end has a default.

---

## 1. Pitch

**One line:** You're a night-shift art restorer. Each day a damaged painting arrives with 5 flaked-off patches; mix real-feeling paint from a small set of pigment tubes to touch up each patch, and see how invisible your repairs are.

**Originality rules:** No names, UI layout, tube colors, art or text from any other game or film. Our paintings are procedurally generated abstract/landscape compositions, not reproductions of real artworks. All audio is synthesized or original.

---

## 2. Core loop

1. **Inspect** — The day's painting is shown with 5 numbered damaged patches (bare gray-canvas holes with a crackled edge). Tap a patch to zoom in; the surrounding paint shows the color you need to match (the true target is the color the patch *should* be).
2. **Mix** — Add dabs from 6 pigment tubes (plus white and black) onto the palette. Each dab is one unit. Stir with the palette knife (automatic on each dab, with a short swirl animation). The mixed swatch updates live.
3. **Apply** — Press **Apply** to paint the patch. The game reveals your match score (0–100%) and a "visibility" rating, and the patch blends in (or visibly doesn't).
4. **Repeat** for all 5 patches. Each patch allows **one apply**, but you can clear and remix as often as you want before applying.
5. **Results** — Total score, per-patch breakdown, a before/after slider of the whole painting, a rank title, and a share card (emoji grid + %). Come back tomorrow for a new painting.

Session length target: 3–6 minutes.

---

## 3. Controls

| Action | Mouse / keyboard | Touch |
| --- | --- | --- |
| Select patch | Click patch, or keys 1–5 | Tap patch |
| Add a dab of tube N | Click tube; keys Q W E R T Y for the 6 pigments, A = white, S = black | Tap tube |
| Remove last dab | Ctrl/Cmd+Z or Backspace | "Undo" button (≥ 48 px) |
| Clear palette | C | "Clear" button with a 2-tap confirm |
| Compare (hold to see mix next to target edge) | Hold Space | Press-and-hold "Compare" button |
| Apply to patch | Enter | "Apply" button (requires confirm tap if mix has < 2 dabs) |
| Results before/after | Drag slider or ←/→ | Drag slider |
| Mute / settings | M / Esc | Gear icon |

- All buttons ≥ 48×48 CSS px on touch; no hover-only info.
- Works in portrait phone (≥ 360 px wide) and desktop (≥ 1024 px). Layout: painting top, palette + tubes bottom on portrait; side-by-side on landscape.

---

## 4. Mechanics and systems (starting numbers)

### 4.1 Pigments
- 6 pigments per day chosen from a pool of 12 (seeded by date), always including at least one warm red/orange, one blue, one yellow, and one earth tone. Plus **Titanium-style White** and **Lamp-style Black** (named generically "White" and "Black" in-game).
- Pigment pool (internal names, display names are original): Ember (warm red), Rose (cool red), Marigold (warm yellow), Lemon (cool yellow), Deep Sea (blue), Sky (cyan-blue), Moss (green), Plum (violet), Ochre, Sienna, Umber, Teal.
- Each pigment has absorption (K) and scattering (S) coefficients per 3 bands (R, G, B), defined in data/pigments.json.

### 4.2 Mixing model (subtractive)
- Use a simplified **Kubelka–Munk** mix per channel: weighted average of K and S by dab count, then reflectance R = 1 + K/S − sqrt((K/S)² + 2K/S). Convert R (linear) to sRGB for display.
- This makes blue + yellow give green (not gray), and white tints/black shades behave like paint. Unit-test known pairs (see QA).
- **Max 12 dabs** per mix. Minimum 1.

### 4.3 Targets
- Each patch's target color is generated as a **real mix** of 2–4 of the day's pigments with 2–9 total dabs (so every target is exactly reachable). Store the solution recipe for the reveal.
- Difficulty ramp within a day: patches 1–2 use 2 pigments, patches 3–4 use 3, patch 5 uses 3–4 including white or black.

### 4.4 Scoring
- Color distance: **CIEDE2000 ΔE** between mix and target.
- Patch score = clamp(100 − ΔE × 4, 0, 100), rounded to 1 decimal. (ΔE 1 → 96%, ΔE 5 → 80%, ΔE 25 → 0%.)
- Visibility rating: ΔE < 1 "Invisible", < 3 "Museum-grade", < 6 "Close look only", < 12 "Noticeable", else "Obvious patch".
- **Efficiency bonus:** +2 points if you used ≤ the recipe's dab count and scored ≥ 90 (cap 100).
- Daily score = mean of 5 patch scores.
- Rank titles: ≥ 97 Master Restorer, ≥ 90 Conservator, ≥ 80 Senior Assistant, ≥ 65 Studio Assistant, else Apprentice.

### 4.5 Hints (optional)
- **Nudge** (max 2 per day): says which direction you're off in plain words ("a bit too warm", "needs to be lighter"), derived from Lab deltas (biggest of ΔL, Δa, Δb). Using a nudge marks the share card with 💡.

### 4.6 Daily + practice
- Daily seed = YYYY-MM-DD in the player's local time zone, hashed (e.g., mulberry32 of a string hash). Same painting and targets for everyone on the same date.
- **Practice mode:** random seed, unlimited, not counted in streaks.
- Local stats in localStorage: games played, streak, best streak, average score, score histogram.

### 4.7 Painting generation
- Canvas 600×400 logical px, drawn from the seed: layered horizon bands, 3–6 soft shapes (hills, sun, trees as simple shapes, or abstract blocks), painterly brush-stroke texture overlay.
- Patches are placed over areas whose surrounding fill is (close to) the target color; the patch target is the fill color at that spot, which is itself one of the generated recipe mixes (the generator paints the regions with recipe colors).
- Patch shape: irregular blob, 40–70 px across, with crackle edge.

---

## 5. Content list

- **Pigment pool:** 12 pigments + white + black (4.1).
- **Painting themes (procedural):** 5 themes rotated by weekday — Coast, Desert dusk, Forest, City night, Abstract blocks. Each theme has its own layout rules and a recipe palette bias.
- **Patch count:** 5 per daily; practice offers 3, 5, or 8.
- **Ranks:** 5 titles (4.4).
- **Achievements (local, MVP-lite, 6):** First Touch-Up, Invisible (any patch ΔE < 1), Perfect Day (all 5 ≥ 95), Thrifty (all patches with ≤ recipe dabs), 7-day streak, No Nudges at 90+.

---

## 6. Progression and win/lose

- No hard fail. Each daily is "complete" after 5 applies. **Win** feel = rank title + visibility ratings; the before/after slider is the payoff.
- Progression is across days: streak, achievements, stats histogram.
- **Lose state** doesn't exist, but a patch can be rated "Obvious patch"; the reveal shows the recipe so the player learns.
- Daily locks after completion (replay shows results only); practice remains available.

---

## 7. Art direction

- Cozy late-night restoration studio: warm desk lamp light, wooden easel frame around the painting, a scuffed porcelain palette.
- UI: off-white paper panels, ink-dark text, one accent color (a muted vermilion) for primary buttons. Font: a free humanist sans (e.g., system UI stack, or an OFL font such as Inter/Atkinson Hyperlegible).
- Tubes: simple flat paint tubes with an original label shape and the pigment name; label also shows a glyph so color isn't the only cue.
- Juice: dab drop with a tiny splat, knife swirl (300 ms), patch "fill-in" brush wipe (600 ms), soft sparkle on "Invisible".
- Accessibility: text contrast ≥ 4.5:1; color-vision note in settings ("This game is about color; Nudges describe direction in words"). Show the numeric Lab delta as an optional readout in settings.
- Respect prefers-reduced-motion (no swirl/sparkle, instant transitions).

## 8. Audio direction

- All Web Audio API synthesized, no samples needed for MVP (Audio Dev may add original recorded foley later):
  - Dab: soft wet "plip" (filtered noise burst, 80 ms, random pitch ±10%).
  - Knife stir: short filtered-noise swish.
  - Apply: brush stroke whoosh; then a rising 3-note chime whose pitch rises with score.
  - "Invisible": gentle bell sparkle.
  - Results: warm 2-chord pad sting.
- Optional ambient loop: quiet room tone + slow original lo-fi pad (generated), off by default.
- Master volume and mute persist; audio starts only after the first user gesture.

---

## 9. Tech approach

- **Stack:** Vite + TypeScript, plain Canvas 2D for the painting, DOM/CSS for UI. No backend. Static build deployed to GitHub Pages (repo under mikenev, base path set in vite.config).
- **Modules:** rng.ts (seeded PRNG), pigments.ts + data/pigments.json, mix.ts (Kubelka–Munk), color.ts (sRGB↔linear↔XYZ↔Lab, CIEDE2000), generator.ts (painting + patches + recipes), scoring.ts, state.ts (localStorage, versioned schema), audio.ts, ui/*.
- **Share text:** "Touch-Up 2026-12-17 — 91.4% Conservator" + 5 emoji (🟩 ≥ 90, 🟨 ≥ 75, 🟧 ≥ 50, 🟥 < 50) + 💡 if nudges used. Copy to clipboard with fallback.
- **Performance budget:** first load < 300 KB gzipped JS+CSS, 60 fps on a mid phone, painting generation < 50 ms.
- **Testing:** Vitest for unit tests (mixing, color math, scoring, seeding); Playwright for E2E (desktop + mobile emulation with touch).

---

## 10. MVP scope and cut list

**MVP:** daily painting with 5 patches; 6+2 pigments; Kubelka–Munk mixing; CIEDE2000 scoring; one apply per patch; undo/clear/compare; nudges (2); results with before/after slider, rank, recipe reveal; share text; streak + stats; practice mode; mute; keyboard + mouse + touch; reduced motion; 5 themes.

**Cut list (post-MVP, in priority order):**
1. Achievements panel (keep tracking data from day one).
2. Ambient music loop.
3. "Rush job" timed mode (5 patches in 90 s).
4. Hard mode (no white/black tubes, 1 nudge).
5. Exportable PNG share card with before/after.
6. Recorded foley pass.

---

## 11. Milestones and acceptance criteria

| # | Milestone | Acceptance criteria |
| --- | --- | --- |
| M1 | Color core | mix.ts and color.ts pass unit tests: blue+yellow mixes read as green (hue 90–160°), white lightens (L* rises), black darkens; CIEDE2000 matches the Sharma et al. reference test pairs within 0.0001. |
| M2 | Daily generator | Same date ⇒ identical painting, patches and recipes on two runs/browsers; every target is reachable exactly by its stored recipe (ΔE < 0.01); generation < 50 ms. |
| M3 | Playable loop | Select patch, add dabs, undo, clear, compare, apply, score shown; 5 patches complete a day; one apply per patch enforced; keyboard and touch both work. |
| M4 | Results + meta | Before/after slider, rank, recipe reveal, share text copies correctly, streak/stats persist across reloads, daily lock after completion, practice mode separate from stats. |
| M5 | Polish + release candidate | Art pass, all SFX, reduced motion, nudges, performance budget met, QA checklist (§12) fully passed, deployed to a GitHub Pages preview (not announced, not linked from the blog). |

---

## 12. QA (run by the implementer's own QA, e.g., Antigravity)

### 12.1 Test plan
- **Unit (Vitest):** PRNG determinism; Kubelka–Munk mixing (known pairs, 1–12 dabs, white/black behavior, no NaN at extremes); sRGB↔Lab round-trip error < 0.5; CIEDE2000 reference pairs; scoring thresholds (ΔE 0, 1, 5, 25, 30); efficiency bonus cap at 100; nudge direction text; localStorage schema migration from empty and from a corrupt value.
- **E2E (Playwright):** desktop Chromium, Firefox, WebKit; mobile emulation (iPhone 13 portrait, Pixel 7 portrait, iPad landscape) with touch. Script a full daily run using the stored recipe (should score ≥ 99) and a deliberately bad run (should score low but complete).
- **Manual:** feel of mixing, readability on a real phone, audio levels, reduced-motion mode.

### 12.2 Checklist
**Per milestone**
- [ ] M1 unit tests all green; green/hue, white/L*, black/L* checks pass
- [ ] M2 same seed ⇒ identical output (screenshot diff = 0) across two browsers; all recipes reach target
- [ ] M3 one apply per patch enforced; undo, clear (2-tap confirm), compare all work
- [ ] M4 share text exact format; streak increments on consecutive days and resets after a missed day (mock the clock); daily locks; practice doesn't touch stats
- [ ] M5 every item below passes

**Controls**
- [ ] Keys 1–5, Q–Y, A, S, Backspace/Ctrl+Z, C, Space (hold), Enter, M, Esc all do what §3 says
- [ ] Every action is reachable by touch alone; tap targets ≥ 48 px; no hover-only info
- [ ] Press-and-hold Compare works on touch and doesn't trigger text selection or the context menu
- [ ] Before/after slider drags smoothly with mouse, touch, and arrow keys
- [ ] No double-apply from a fast double tap

**Audio**
- [ ] No sound before first user gesture; no console autoplay errors
- [ ] Each SFX in §8 plays on its event; chime pitch rises with score
- [ ] Mute and volume persist across reload; muted means fully silent
- [ ] No clipping or stacking when dabbing rapidly (cap concurrent voices at 8)

**Performance**
- [ ] Gzipped JS+CSS < 300 KB; Lighthouse performance ≥ 90 on mobile
- [ ] 60 fps during swirl/fill animations on a mid-range phone (or 4× CPU throttle in DevTools)
- [ ] Painting generation < 50 ms; no memory growth over 20 practice rounds

**Win/lose flow**
- [ ] Completing 5 patches always reaches Results; rank title matches §4.4 thresholds
- [ ] Recipe reveal shows correct pigments and dab counts
- [ ] Reloading mid-day restores applied patches and remaining ones
- [ ] Reloading after completion shows Results (locked), not a fresh puzzle
- [ ] Practice mode never shows a locked state and can be restarted

**Accessibility and layout**
- [ ] Layout works at 360×640, 768×1024, 1280×800, 1920×1080
- [ ] prefers-reduced-motion disables swirl/sparkle/transitions
- [ ] Text contrast ≥ 4.5:1; tubes have glyphs + names
- [ ] GitHub Pages base path correct; no 404s for assets

---

## 13. Open questions for Mike (defaults in brackets)

1. Name: "Touch-Up" OK? [Yes]
2. Nudges: 2 per day, or none in daily mode? [2, marked on the share card]
3. Patches per daily: 5? [5]
4. Show the numeric % live while mixing (easier) or only after Apply (harder, more "maddening")? [Only after Apply]
5. Daily resets on local midnight or a single global time? [Local midnight]
6. Build with our bot team or Antigravity? [Mike decides in Lead Developer Bot's chat]
