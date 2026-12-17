// M1 dev page: pigment swatches and sample mixes from the Kubelka-Munk color core.
import { labHue, linearRgbToLab, linearToSrgb, srgbToHex } from './color';
import { PIGMENTS, mixLinear, recipe } from './mix';

const app = document.getElementById('app')!;

function swatch(title: string, counts: Record<string, number>): HTMLElement {
  const lin = mixLinear(recipe(counts));
  const srgb = linearToSrgb(lin);
  const lab = linearRgbToLab(lin);
  const hex = srgbToHex(srgb);
  const el = document.createElement('div');
  el.className = 'swatch';
  const chip = document.createElement('div');
  chip.className = 'chip';
  chip.style.background = hex;
  const label = document.createElement('div');
  label.className = 'label';
  const name = document.createElement('b');
  name.textContent = title;
  const info = document.createElement('code');
  const chroma = Math.hypot(lab.a, lab.b);
  const hue = chroma < 0.5 ? '–' : `${labHue(lab).toFixed(0)}°`;
  info.textContent = `${hex} · L* ${lab.L.toFixed(1)} · h ${hue}`;
  label.append(name, info);
  el.append(chip, label);
  return el;
}

function section(title: string, items: [string, Record<string, number>][]): void {
  const h = document.createElement('h2');
  h.textContent = title;
  const grid = document.createElement('div');
  grid.className = 'grid';
  for (const [t, c] of items) grid.append(swatch(t, c));
  app.append(h, grid);
}

const h1 = document.createElement('h1');
h1.textContent = 'Touch-Up';
const sub = document.createElement('p');
sub.className = 'sub';
sub.textContent = 'M1 color core: Kubelka–Munk pigment swatches and sample mixes (dev page).';
app.append(h1, sub);

section('Pigments', PIGMENTS.map((p) => [p.name, { [p.id]: 1 }]));

const mixes: [string, Record<string, number>][] = [];
for (const b of ['deepSea', 'sky'])
  for (const y of ['lemon', 'marigold'])
    for (const [nb, ny] of [[1, 1], [2, 1], [1, 2]])
      mixes.push([`${nb} ${b === 'deepSea' ? 'Deep Sea' : 'Sky'} + ${ny} ${y === 'lemon' ? 'Lemon' : 'Marigold'}`, { [b]: nb, [y]: ny }]);
section('Blue + yellow', mixes);

const tints: [string, Record<string, number>][] = [];
for (const id of ['ember', 'deepSea', 'lemon', 'plum']) {
  const name = PIGMENTS.find((p) => p.id === id)!.name;
  tints.push([name, { [id]: 1 }]);
  tints.push([`${name} + White`, { [id]: 1, white: 1 }]);
  tints.push([`${name} + 3 White`, { [id]: 1, white: 3 }]);
  tints.push([`3 ${name} + Black`, { [id]: 3, black: 1 }]);
  tints.push([`${name} + Black`, { [id]: 1, black: 1 }]);
}
section('White tints and black shades', tints);

const note = document.createElement('p');
note.className = 'dev-note';
note.textContent = 'h is the CIELAB hue angle. Development page for the M1 color core.';
app.append(note);
