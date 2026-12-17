/**
 * Color math: sRGB <-> linear <-> XYZ <-> CIELAB, and CIEDE2000.
 * White point: CIE D65 (2° observer), as used by sRGB.
 */

export interface RGB { r: number; g: number; b: number }
/** Linear-light RGB, each channel 0..1. */
export type LinearRGB = RGB;
/** sRGB, each channel 0..1 (gamma-encoded). */
export type SRGB = RGB;
export interface XYZ { x: number; y: number; z: number }
export interface Lab { L: number; a: number; b: number }

export const D65: XYZ = { x: 0.95047, y: 1.0, z: 1.08883 };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Gamma-encoded sRGB channel (0..1) -> linear light (0..1). */
export function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear-light channel (0..1) -> gamma-encoded sRGB channel (0..1). */
export function linearToSrgbChannel(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function srgbToLinear(c: SRGB): LinearRGB {
  return { r: srgbToLinearChannel(c.r), g: srgbToLinearChannel(c.g), b: srgbToLinearChannel(c.b) };
}

export function linearToSrgb(c: LinearRGB): SRGB {
  return { r: linearToSrgbChannel(c.r), g: linearToSrgbChannel(c.g), b: linearToSrgbChannel(c.b) };
}

export function linearRgbToXyz(c: LinearRGB): XYZ {
  return {
    x: 0.4124564 * c.r + 0.3575761 * c.g + 0.1804375 * c.b,
    y: 0.2126729 * c.r + 0.7151522 * c.g + 0.0721750 * c.b,
    z: 0.0193339 * c.r + 0.1191920 * c.g + 0.9503041 * c.b,
  };
}

export function xyzToLinearRgb(c: XYZ): LinearRGB {
  return {
    r: 3.2404542 * c.x - 1.5371385 * c.y - 0.4985314 * c.z,
    g: -0.9692660 * c.x + 1.8760108 * c.y + 0.0415560 * c.z,
    b: 0.0556434 * c.x - 0.2040259 * c.y + 1.0572252 * c.z,
  };
}

const EPS = 216 / 24389; // (6/29)^3
const KAPPA = 24389 / 27;

function labF(t: number): number {
  return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

function labFInv(t: number): number {
  const t3 = t * t * t;
  return t3 > EPS ? t3 : (116 * t - 16) / KAPPA;
}

export function xyzToLab(c: XYZ): Lab {
  const fx = labF(c.x / D65.x);
  const fy = labF(c.y / D65.y);
  const fz = labF(c.z / D65.z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

export function labToXyz(c: Lab): XYZ {
  const fy = (c.L + 16) / 116;
  const fx = fy + c.a / 500;
  const fz = fy - c.b / 200;
  return { x: D65.x * labFInv(fx), y: D65.y * labFInv(fy), z: D65.z * labFInv(fz) };
}

export function srgbToLab(c: SRGB): Lab {
  return xyzToLab(linearRgbToXyz(srgbToLinear(c)));
}

export function linearRgbToLab(c: LinearRGB): Lab {
  return xyzToLab(linearRgbToXyz(c));
}

/** Lab -> sRGB (channels clamped to 0..1). */
export function labToSrgb(c: Lab): SRGB {
  return linearToSrgb(xyzToLinearRgb(labToXyz(c)));
}

/** Lab -> linear RGB (may be out of gamut; not clamped). */
export function labToLinearRgb(c: Lab): LinearRGB {
  return xyzToLinearRgb(labToXyz(c));
}

const DEG = Math.PI / 180;

/** CIELAB hue angle in degrees, 0..360. */
export function labHue(c: Lab): number {
  if (c.a === 0 && c.b === 0) return 0; // also catches -0
  return wrapHue(Math.atan2(c.b, c.a) / DEG);
}

/** Normalizes a hue in degrees to [0, 360). */
function wrapHue(h: number): number {
  const w = h < 0 ? h + 360 : h;
  return w >= 360 ? 0 : w;
}

/** HSL hue in degrees (0..360) of an sRGB color; 0 for grays. */
export function srgbHue(c: SRGB): number {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const d = max - min;
  if (d === 0) return 0;
  let h: number;
  if (max === c.r) h = ((c.g - c.b) / d) % 6;
  else if (max === c.g) h = (c.b - c.r) / d + 2;
  else h = (c.r - c.g) / d + 4;
  h *= 60;
  return wrapHue(h);
}

/**
 * CIEDE2000 color difference (kL = kC = kH = 1), following
 * G. Sharma, W. Wu, E. N. Dalal, "The CIEDE2000 Color-Difference Formula:
 * Implementation Notes, Supplementary Test Data, and Mathematical
 * Observations", Color Res. Appl. 30(1), 21-30, 2005.
 */
export function ciede2000(c1: Lab, c2: Lab): number {
  const L1 = c1.L, a1 = c1.a, b1 = c1.b;
  const L2 = c2.L, a2 = c2.a, b2 = c2.b;

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);

  const hue = (b: number, ap: number) => {
    if (ap === 0 && b === 0) return 0;
    return wrapHue(Math.atan2(b, ap) / DEG);
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;

  const chromaProductZero = C1p * C2p === 0;
  let dhp = 0;
  if (!chromaProductZero) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * DEG);

  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;

  let hbp: number;
  if (chromaProductZero) {
    hbp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    hbp = (h1p + h2p) / 2;
  } else if (h1p + h2p < 360) {
    hbp = (h1p + h2p + 360) / 2;
  } else {
    hbp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((hbp - 30) * DEG) +
    0.24 * Math.cos(2 * hbp * DEG) +
    0.32 * Math.cos((3 * hbp + 6) * DEG) -
    0.20 * Math.cos((4 * hbp - 63) * DEG);

  const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
  const Cbp7 = Math.pow(Cbp, 7);
  const RC = 2 * Math.sqrt(Cbp7 / (Cbp7 + Math.pow(25, 7)));
  const RT = -Math.sin(2 * dTheta * DEG) * RC;

  const Lbp50 = (Lbp - 50) * (Lbp - 50);
  const SL = 1 + (0.015 * Lbp50) / Math.sqrt(20 + Lbp50);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;

  const tL = dLp / SL;
  const tC = dCp / SC;
  const tH = dHp / SH;
  return Math.sqrt(tL * tL + tC * tC + tH * tH + RT * tC * tH);
}

/** Parse '#rgb' or '#rrggbb' into sRGB 0..1. */
export function hexToSrgb(hex: string): SRGB {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Invalid hex color: ${hex}`);
  const n = parseInt(h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

/** sRGB 0..1 -> '#rrggbb' (rounded, clamped). */
export function srgbToHex(c: SRGB): string {
  const to = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
  return `#${to(c.r)}${to(c.g)}${to(c.b)}`;
}
