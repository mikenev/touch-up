/**
 * Flat paint tube art with an original label: a colored band carrying a
 * glyph (so color is never the only cue) and the pigment name below.
 */

/** One glyph per pigment, as SVG path data in a 20x20 box. */
export const GLYPHS: Record<string, string> = {
  ember: 'M10 2 L18 17 L2 17 Z', // triangle (flame)
  rose: 'M10 3 a3.2 3.2 0 1 1 0.01 0 M4 9 a3.2 3.2 0 1 1 0.01 0 M16 9 a3.2 3.2 0 1 1 0.01 0 M6.5 15.5 a3.2 3.2 0 1 1 0.01 0 M13.5 15.5 a3.2 3.2 0 1 1 0.01 0', // petals
  marigold: 'M10 1 L12 7 L18 6 L13.5 10 L18 14 L12 13 L10 19 L8 13 L2 14 L6.5 10 L2 6 L8 7 Z', // star
  lemon: 'M10 2 L18 10 L10 18 L2 10 Z', // diamond
  deepSea: 'M1 7 Q5.5 3 10 7 T19 7 V10 Q14.5 6 10 10 T1 10 Z M1 13 Q5.5 9 10 13 T19 13 V16 Q14.5 12 10 16 T1 16 Z', // waves
  sky: 'M5 15 a4 4 0 0 1 1-7.8 a5 5 0 0 1 9.5 1 a3.5 3.5 0 0 1-0.5 6.8 Z', // cloud
  moss: 'M10 2 C15 6 15 12 10 18 C5 12 5 6 10 2 Z', // leaf
  teal: 'M10 2 a8 8 0 1 0 0.01 0 Z M10 5 a5 5 0 1 1-0.01 0 Z', // ring
  plum: 'M10 3 a7 7 0 1 0 0.01 0 Z', // dot
  ochre: 'M3 3 H17 V17 H3 Z', // square
  sienna: 'M2 4 L10 16 L18 4 L14 4 L10 10 L6 4 Z', // chevron
  umber: 'M8 2 H12 V8 H18 V12 H12 V18 H8 V12 H2 V8 H8 Z', // cross
  white: 'M10 2 L17 6 V14 L10 18 L3 14 V6 Z M10 5 L6 7.5 V12.5 L10 15 L14 12.5 V7.5 Z', // hollow hexagon
  black: 'M2 2 H18 V18 H2 Z M5 5 V15 H15 V5 Z', // hollow square
};

/** Black or white, whichever reads better on the given hex background. */
export function inkOn(hex: string): string {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? '#1b1612' : '#ffffff';
}

const NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

/** A horizontal tube: crimped end, metal body, colored label with glyph, cap. */
export function tubeSvg(pigment: string, hex: string): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 96 34', class: 'tube-svg', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(
    svgEl('path', { d: 'M3 6 L12 4 L12 30 L3 28 Z', fill: '#b9b2a6', stroke: '#6f665b', 'stroke-width': '1' }),
    svgEl('path', { d: 'M12 4 H70 Q78 4 80 10 V24 Q78 30 70 30 H12 Z', fill: '#e9e4da', stroke: '#6f665b', 'stroke-width': '1' }),
    svgEl('rect', { x: '18', y: '6.5', width: '50', height: '21', rx: '3', fill: hex, stroke: 'rgba(0,0,0,0.25)', 'stroke-width': '0.8' }),
    svgEl('rect', { x: '80', y: '9', width: '13', height: '16', rx: '2', fill: '#3b2f27' }),
    svgEl('line', { x1: '6', y1: '10', x2: '10', y2: '10', stroke: '#6f665b', 'stroke-width': '0.8' }),
    svgEl('line', { x1: '6', y1: '24', x2: '10', y2: '24', stroke: '#6f665b', 'stroke-width': '0.8' }),
  );
  const g = svgEl('g', { transform: 'translate(33 7) scale(1)' });
  g.append(svgEl('path', { d: GLYPHS[pigment] ?? GLYPHS.plum, fill: inkOn(hex), 'fill-rule': 'evenodd' }));
  svg.append(g);
  return svg;
}

/** Small standalone glyph (for chips and the recipe reveal). */
export function glyphSvg(pigment: string, color: string): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', class: 'glyph', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(svgEl('path', { d: GLYPHS[pigment] ?? GLYPHS.plum, fill: color, 'fill-rule': 'evenodd' }));
  return svg;
}
