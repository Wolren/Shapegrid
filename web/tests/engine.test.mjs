import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateGrid, findSize, countCells, genHex } from '../src/geometry/engine.ts';

const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];

test('square grid hits the exact requested count', () => {
  const grid = generateGrid(UNIT, { count: 100, type: 'square' });
  assert.equal(grid.cells.length, 100);
  assert.ok(Number.isFinite(grid.cellSize) && grid.cellSize > 0);
  for (const cell of grid.cells) assert.ok(cell.coverage >= 0.3);
});

test('hex grid hits the exact requested count', () => {
  const grid = generateGrid(UNIT, { count: 365, type: 'hex' });
  assert.equal(grid.cells.length, 365);
  assert.equal(grid.gridType, 'hex');
});

test('hex rows sit on the zStep lattice', () => {
  const cs = 0.1;
  const cells = genHex(UNIT, cs, 0.3);
  const ys = [...new Set(cells.map(c => c.cy))].sort((a, b) => a - b);
  assert.ok(ys.length > 3);
  const step = cs * Math.sqrt(3) / 2;
  for (let i = 1; i < ys.length; i++) {
    const diff = ys[i] - ys[i - 1];
    const rows = Math.round(diff / step);
    assert.ok(rows >= 1 && Math.abs(diff - rows * step) < 1e-9);
  }
});

test('cell count grows as cell size shrinks', () => {
  const coarse = countCells(UNIT, 0.2, 'square');
  const fine = countCells(UNIT, 0.05, 'square');
  assert.ok(fine > coarse);
});

test('findSize rejects degenerate input', () => {
  assert.throws(() => findSize([[0, 0], [1, 0], [2, 0]], 10, 'square'), /zero or invalid area/);
  assert.throws(() => findSize(UNIT, 0, 'square'), /Invalid cell count/);
});
