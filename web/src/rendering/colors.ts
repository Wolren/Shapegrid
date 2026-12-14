// Color palettes and color utilities

import type { Palette } from '../types';

export const PALETTES: Record<string, Palette> = {
  github: { name: 'GitHub', colors: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'] },
  warm:   { name: 'Warm',   colors: ['#1a0a00', '#6b2800', '#ad4f00', '#e07f2e', '#ffd9a8'] },
  cool:   { name: 'Cool',   colors: ['#0a0a1a', '#0f3568', '#1560a8', '#40a0e0', '#b0e0ff'] },
  mono:   { name: 'Mono',   colors: ['#1a1a1a', '#3a3a3a', '#666666', '#a0a0a0', '#e0e0e0'] },
  neon:   { name: 'Neon',   colors: ['#050510', '#42158f', '#7a35f0', '#b070ff', '#eec0ff'] },
  forest: { name: 'Forest', colors: ['#0d1a0d', '#1a3d1a', '#2d6e2d', '#4caf50', '#a8e6a3'] },
  sunset: { name: 'Sunset', colors: ['#1a0010', '#7a0038', '#c0005a', '#ff4090', '#ffb0d0'] },
  ocean:  { name: 'Ocean',  colors: ['#000d1a', '#0a3a70', '#0a68b0', '#00aad0', '#80e8ff'] },
  fire:   { name: 'Fire',   colors: ['#1a0000', '#7a1400', '#c04000', '#ff8000', '#ffee00'] },
  pastel: { name: 'Pastel', colors: ['#1a1a2e', '#4a2d6e', '#8a5fb0', '#cfa8e0', '#ffe8f4'] },
  arctic: { name: 'Arctic', colors: ['#001020', '#104090', '#0078c8', '#60c8f0', '#e0f8ff'] },
  gold:   { name: 'Gold',   colors: ['#1a1200', '#553800', '#a86c00', '#e0a800', '#ffe060'] },
};

export let activePaletteId = 'github';
export let editingSwatchIdx = 0;
export let editPaletteColors = [...PALETTES[activePaletteId].colors];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

export function lerpHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a), [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * t),
        g = Math.round(ag + (bg - ag) * t),
        bl = Math.round(ab + (bb - ab) * t);
  return '#' + [r, g, bl].map(v => v.toString(16).padStart(2, '0')).join('');
}

const paletteRgbCache = new Map<string, { ref: string[]; rgb: [number, number, number][] }>();

function paletteRgb(paletteId: string): [number, number, number][] {
  const p = PALETTES[paletteId] || PALETTES.github;
  const hit = paletteRgbCache.get(paletteId);
  if (hit && hit.ref === p.colors) return hit.rgb;
  const rgb = p.colors.map(c => hexToRgb(c));
  paletteRgbCache.set(paletteId, { ref: p.colors, rgb });
  return rgb;
}

export function intensityToRgb01(intensity: number, paletteId: string): [number, number, number] {
  const rgb = paletteRgb(paletteId);
  if (rgb.length < 2) {
    const c = rgb[0] ?? [0, 0, 0];
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  }
  if (intensity <= 0) {
    const c = rgb[0];
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  }
  const t0 = Math.min(intensity, 1);
  const idx = Math.min(Math.floor(t0 * (rgb.length - 1)), rgb.length - 2);
  const t = t0 * (rgb.length - 1) - idx;
  const a = rgb[idx], b = rgb[idx + 1];
  return [(a[0] + (b[0] - a[0]) * t) / 255, (a[1] + (b[1] - a[1]) * t) / 255, (a[2] + (b[2] - a[2]) * t) / 255];
}

export function intensityToColor(intensity: number, paletteId: string): string {
  const p = PALETTES[paletteId] || PALETTES.github;
  const c = p.colors;
  if (c.length < 2) return c[0] ?? '#000000';
  if (intensity <= 0) return c[0];
  const t0 = Math.min(intensity, 1);
  const idx = Math.min(Math.floor(t0 * (c.length - 1)), c.length - 2);
  const t = t0 * (c.length - 1) - idx;
  return lerpHex(c[idx], c[idx + 1], t);
}

export function colToHex(css: string): [number, number, number] {
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const ctx = c.getContext('2d')!; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

export function setActivePalette(id: string) {
  activePaletteId = id;
  editPaletteColors = [...PALETTES[id].colors];
}

export function updatePaletteColors(id: string, colors: string[]) {
  PALETTES[id] = { ...PALETTES[id], colors };
  if (id === activePaletteId) {
    editPaletteColors = [...colors];
  }
}

export function addPalette(name: string, colors: string[]): string {
  const id = 'custom_' + Date.now();
  PALETTES[id] = { name, colors };
  return id;
}

export function deletePalette(id: string) {
  delete PALETTES[id];
  if (activePaletteId === id) {
    activePaletteId = 'github';
    editPaletteColors = [...PALETTES.github.colors];
  }
}

export function buildLegend() {
  const cont = document.getElementById('legend-swatches');
  if (!cont) return;
  cont.innerHTML = '';
  [0, .25, .5, .75, 1].forEach(t => {
    const d = document.createElement('div');
    d.className = 'legend-cell';
    d.style.background = intensityToColor(t, activePaletteId);
    cont.appendChild(d);
  });
}
