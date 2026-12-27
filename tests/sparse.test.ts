import { describe, expect, it } from 'vitest';
import { SingularMatrixError, SparseSystem } from '../src/engine/sparse';
import { random } from './helpers';

function randomSystem(count: number, density: number, rnd: () => number, zeroDiagonal = false): { A: SparseSystem; dense: number[][] } {
  const dense = Array.from({ length: count }, () => new Array<number>(count).fill(0));
  const matrix = new SparseSystem(count);
  const slots: [number, number][] = [];

  for (let row = 0; row < count; row += 1) {
    for (let circuit = 0; circuit < count; circuit += 1) {
      const wanted = row === circuit ? !zeroDiagonal : rnd() < density || circuit === (row + 1) % count;

      if (wanted) {
        dense[row][circuit] = (rnd() - 0.5) * 10 ** (rnd() * 6 - 3);
        slots.push([matrix.reserve(row, circuit), dense[row][circuit]]);
      }
    }
  }

  matrix.finalize();
  slots.forEach(([step, value]) => {
    matrix.values[step] = value;
  });

  return { A: matrix, dense };
}

function backwardError(dense: number[][], x: Float64Array, second: Float64Array): number {
  let worst = 0;
  dense.forEach((row, position) => {
    const sum = row.reduce((total, value, index) => total + value * x[index], 0);
    const size = row.reduce((total, value, index) => total + Math.abs(value * x[index]), Math.abs(second[position]));
    worst = Math.max(worst, Math.abs(sum - second[position]) / Math.max(size, 1e-300));
  });

  return worst;
}

describe('sparse LU', () => {
  it('solves random badly scaled systems with a small backward error', () => {
    const rnd = random(7);

    for (let index = 0; index < 60; index += 1) {
      const count = 2 + Math.floor(rnd() * 60);
      const { A: matrix, dense } = randomSystem(count, 0.1, rnd, index % 3 === 0);
      const second = Float64Array.from({ length: count }, () => rnd() - 0.5);
      const x = new Float64Array(count);
      matrix.factor();
      matrix.solve(second, x);
      expect(backwardError(dense, x, second)).toBeLessThan(1e-9);
    }
  });

  it('refactors with new values and falls back to a full factorization when a pivot dies', () => {
    const matrix = new SparseSystem(2);
    const step = [matrix.reserve(0, 0), matrix.reserve(0, 1), matrix.reserve(1, 0), matrix.reserve(1, 1)];
    matrix.finalize();
    const x = new Float64Array(2);

    for (const match of [[4, 1, 1, 3], [2, 1, 1, 9], [0, 1, 1, 0], [1e-14, 1, 1, 1]]) {
      step.forEach((slot, index) => {
        matrix.values[slot] = match[index];
      });
      matrix.factor();
      matrix.solve(Float64Array.of(3, 5), x);
      expect(match[0] * x[0] + match[1] * x[1]).toBeCloseTo(3, 9);
      expect(match[2] * x[0] + match[3] * x[1]).toBeCloseTo(5, 9);
    }
  });

  it('reports a singular matrix', () => {
    const matrix = new SparseSystem(2);
    const step = [matrix.reserve(0, 0), matrix.reserve(0, 1), matrix.reserve(1, 0), matrix.reserve(1, 1)];
    matrix.finalize();
    step.forEach((slot) => {
      matrix.values[slot] = 1;
    });
    expect(() => matrix.factor()).toThrow(SingularMatrixError);
  });

  it('keeps the fill low on a 60x60 mesh', () => {
    const side = 60;
    const matrix = new SparseSystem(side * side);
    const at = (row: number, circuit: number): number => row * side + circuit;

    for (let row = 0; row < side; row += 1) {
      for (let circuit = 0; circuit < side; circuit += 1) {
        matrix.reserve(at(row, circuit), at(row, circuit));

        if (circuit + 1 < side) {
          matrix.reserve(at(row, circuit), at(row, circuit + 1));
          matrix.reserve(at(row, circuit + 1), at(row, circuit));
        }

        if (row + 1 < side) {
          matrix.reserve(at(row, circuit), at(row + 1, circuit));
          matrix.reserve(at(row + 1, circuit), at(row, circuit));
        }
      }
    }

    matrix.finalize();
    matrix.forEach((row, index, step) => {
      matrix.values[step] = row === index ? 4.01 : -1;
    });
    matrix.factor();
    // A banded solver would need about 2·n·side = 432 thousand entries.
    expect(matrix.factorNonZeros).toBeLessThan(160000);
  });
});
