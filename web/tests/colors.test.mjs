import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTES, intensityToColor, intensityToRgb01, updatePaletteColors } from '../src/rendering/colors.ts';

const to01 = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

test('rgb endpoints match the first and last palette stops', () => {
  const stops = PALETTES.github.colors;
  assert.deepEqual(intensityToRgb01(0, 'github'), to01(stops[0]));
  assert.deepEqual(intensityToRgb01(1, 'github'), to01(stops[stops.length - 1]));
});

test('rgb output tracks the hex output within rounding', () => {
  for (const t of [0.1, 0.37, 0.5, 0.83]) {
    const fromHex = to01(intensityToColor(t, 'github'));
    const direct = intensityToRgb01(t, 'github');
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(fromHex[c] - direct[c]) <= 1 / 255);
  }
});

test('out of range intensity clamps to the palette ends', () => {
  const stops = PALETTES.github.colors;
  assert.deepEqual(intensityToRgb01(-2, 'github'), to01(stops[0]));
  assert.deepEqual(intensityToRgb01(7, 'github'), to01(stops[stops.length - 1]));
});

test('palette edits invalidate the cached stops', () => {
  const original = [...PALETTES.github.colors];
  try {
    updatePaletteColors('github', ['#000000', '#ffffff']);
    assert.deepEqual(intensityToRgb01(0, 'github'), [0, 0, 0]);
    assert.deepEqual(intensityToRgb01(1, 'github'), [1, 1, 1]);
    assert.deepEqual(intensityToRgb01(0.5, 'github'), [0.5, 0.5, 0.5]);
  } finally {
    updatePaletteColors('github', original);
  }
  assert.deepEqual(intensityToRgb01(0, 'github'), to01(original[0]));
});
