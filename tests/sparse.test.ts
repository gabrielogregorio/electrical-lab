import { describe, expect, it } from 'vitest';
import { SingularMatrixError, SparseSystem } from '../src/engine/sparse';
import { random } from './helpers';

function randomSystem(n: number, density: number, rnd: () => number, zeroDiagonal = false): { A: SparseSystem; dense: number[][] } {
  const dense = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const A = new SparseSystem(n);
  const slots: [number, number][] = [];

  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const wanted = r === c ? !zeroDiagonal : rnd() < density || c === (r + 1) % n;

      if (wanted) {
        dense[r][c] = (rnd() - 0.5) * 10 ** (rnd() * 6 - 3);
        slots.push([A.reserve(r, c), dense[r][c]]);
      }
    }
  }

  A.finalize();
  slots.forEach(([s, v]) => {
    A.values[s] = v;
  });

  return { A, dense };
}

function backwardError(dense: number[][], x: Float64Array, b: Float64Array): number {
  let worst = 0;
  dense.forEach((row, r) => {
    const sum = row.reduce((a, v, c) => a + v * x[c], 0);
    const size = row.reduce((a, v, c) => a + Math.abs(v * x[c]), Math.abs(b[r]));
    worst = Math.max(worst, Math.abs(sum - b[r]) / Math.max(size, 1e-300));
  });

  return worst;
}

describe('sparse LU', () => {
  it('solves random badly scaled systems with a small backward error', () => {
    const rnd = random(7);

    for (let k = 0; k < 60; k += 1) {
      const n = 2 + Math.floor(rnd() * 60);
      const { A, dense } = randomSystem(n, 0.1, rnd, k % 3 === 0);
      const b = Float64Array.from({ length: n }, () => rnd() - 0.5);
      const x = new Float64Array(n);
      A.factor();
      A.solve(b, x);
      expect(backwardError(dense, x, b)).toBeLessThan(1e-9);
    }
  });

  it('refactors with new values and falls back to a full factorization when a pivot dies', () => {
    const A = new SparseSystem(2);
    const s = [A.reserve(0, 0), A.reserve(0, 1), A.reserve(1, 0), A.reserve(1, 1)];
    A.finalize();
    const x = new Float64Array(2);

    for (const m of [[4, 1, 1, 3], [2, 1, 1, 9], [0, 1, 1, 0], [1e-14, 1, 1, 1]]) {
      s.forEach((slot, i) => {
        A.values[slot] = m[i];
      });
      A.factor();
      A.solve(Float64Array.of(3, 5), x);
      expect(m[0] * x[0] + m[1] * x[1]).toBeCloseTo(3, 9);
      expect(m[2] * x[0] + m[3] * x[1]).toBeCloseTo(5, 9);
    }
  });

  it('reports a singular matrix', () => {
    const A = new SparseSystem(2);
    const s = [A.reserve(0, 0), A.reserve(0, 1), A.reserve(1, 0), A.reserve(1, 1)];
    A.finalize();
    s.forEach((slot) => {
      A.values[slot] = 1;
    });
    expect(() => A.factor()).toThrow(SingularMatrixError);
  });

  it('keeps the fill low on a 60x60 mesh', () => {
    const side = 60;
    const A = new SparseSystem(side * side);
    const at = (r: number, c: number): number => r * side + c;

    for (let r = 0; r < side; r += 1) {
      for (let c = 0; c < side; c += 1) {
        A.reserve(at(r, c), at(r, c));

        if (c + 1 < side) {
          A.reserve(at(r, c), at(r, c + 1));
          A.reserve(at(r, c + 1), at(r, c));
        }

        if (r + 1 < side) {
          A.reserve(at(r, c), at(r + 1, c));
          A.reserve(at(r + 1, c), at(r, c));
        }
      }
    }

    A.finalize();
    A.forEach((r, c, s) => {
      A.values[s] = r === c ? 4.01 : -1;
    });
    A.factor();
    // A banded solver would need about 2·n·side = 432 thousand entries.
    expect(A.factorNonZeros).toBeLessThan(160000);
  });
});
