import { tr } from '../i18n';

/**
 * Sparse linear solver for circuit matrices.
 *
 * - Column ordering: minimum degree on the pattern of A + Aᵀ (Tinney & Walker, 1967; George & Liu, 1989).
 * - Factorization: left-looking LU with partial pivoting, time proportional to arithmetic operations (Gilbert & Peierls, 1988), with threshold pivoting that prefers the diagonal, as in KLU (Davis & Palamadai Natarajan, 2010).
 * - Refactorization: replays the stored pattern and pivots, which is what makes Newton iterations and time steps cheap.
 */
export class SingularMatrixError extends Error {
  constructor(readonly unknown: number) {
    super(tr('Singular matrix at unknown {0}', unknown));
  }
}

const PIVOT_TOLERANCE = 0.05;
const REFACTOR_PIVOT_LIMIT = 1e-7;

export class SparseSystem {
  /** One extra slot at the end swallows everything stamped against ground. */
  values: Float64Array = new Float64Array(1);
  private slots = new Map<number, number>();
  private rows: number[] = [];
  private cols: number[] = [];
  private colPtr = new Int32Array(0);
  private rowIdx = new Int32Array(0);
  private source = new Int32Array(0);
  private lu: SparseLU | null = null;
  trash = 0;

  constructor(readonly n: number) {}

  /** Returns the slot of entry (r, c). Index n means ground and maps to the trash slot (-1 until finalize). */
  reserve(r: number, c: number): number {
    if (r >= this.n || c >= this.n) {
      return -1;
    }

    const key = r * this.n + c;
    const known = this.slots.get(key);

    if (known !== undefined) {
      return known;
    }

    const slot = this.rows.length;
    this.slots.set(key, slot);
    this.rows.push(r);
    this.cols.push(c);

    return slot;
  }

  finalize(): void {
    const nnz = this.rows.length;
    this.values = new Float64Array(nnz + 1);
    this.trash = nnz;
    this.colPtr = new Int32Array(this.n + 1);

    for (const c of this.cols) {
      this.colPtr[c + 1] += 1;
    }

    for (let c = 0; c < this.n; c += 1) {
      this.colPtr[c + 1] += this.colPtr[c];
    }

    const next = this.colPtr.slice(0, this.n);
    this.rowIdx = new Int32Array(nnz);
    this.source = new Int32Array(nnz);

    for (let s = 0; s < nnz; s += 1) {
      const p = next[this.cols[s]];
      next[this.cols[s]] += 1;
      this.rowIdx[p] = this.rows[s];
      this.source[p] = s;
    }

    this.lu = new SparseLU(this.n, this.colPtr, this.rowIdx, this.source);
  }

  get nonZeros(): number {
    return this.rows.length;
  }

  get factorNonZeros(): number {
    return this.lu ? this.lu.fill : 0;
  }

  factor(): void {
    this.lu!.factorOrRefactor(this.values);
  }

  solve(rhs: Float64Array, out: Float64Array): void {
    this.lu!.solve(rhs, out);
  }

  forEach(visit: (r: number, c: number, slot: number) => void): void {
    for (let s = 0; s < this.rows.length; s += 1) {
      visit(this.rows[s], this.cols[s], s);
    }
  }
}

export function minimumDegreeOrder(n: number, colPtr: Int32Array, rowIdx: Int32Array): Int32Array {
  const adj: Set<number>[] = Array.from({ length: n }, () => new Set<number>());

  for (let c = 0; c < n; c += 1) {
    for (let p = colPtr[c]; p < colPtr[c + 1]; p += 1) {
      const r = rowIdx[p];

      if (r !== c) {
        adj[r].add(c);
        adj[c].add(r);
      }
    }
  }

  const buckets: number[][] = [];
  const push = (v: number): void => {
    const d = adj[v].size;

    while (buckets.length <= d) {
      buckets.push([]);
    }

    buckets[d].push(v);
  };

  for (let v = n - 1; v >= 0; v -= 1) {
    push(v);
  }

  const order = new Int32Array(n);
  const done = new Uint8Array(n);
  let lowest = 0;

  for (let k = 0; k < n; ) {
    while (buckets[lowest].length === 0) {
      lowest += 1;
    }

    const v = buckets[lowest].pop()!;

    // Buckets hold stale entries on purpose; only the one that matches the current degree counts.
    if (done[v] || adj[v].size !== lowest) {
      continue;
    }

    done[v] = 1;
    order[k] = v;
    k += 1;
    const neighbors = [...adj[v]];

    for (const u of neighbors) {
      adj[u].delete(v);
    }

    for (let i = 0; i < neighbors.length; i += 1) {
      const u = neighbors[i];

      for (let j = i + 1; j < neighbors.length; j += 1) {
        adj[u].add(neighbors[j]);
        adj[neighbors[j]].add(u);
      }
    }

    for (const u of neighbors) {
      push(u);
      lowest = Math.min(lowest, adj[u].size);
    }

    adj[v].clear();
  }

  return order;
}

class GrowableColumns {
  idx = new Int32Array(1024);
  val = new Float64Array(1024);
  size = 0;

  push(i: number, v: number): void {
    if (this.size === this.idx.length) {
      const idx = new Int32Array(this.size * 2);
      idx.set(this.idx);
      this.idx = idx;
      const val = new Float64Array(this.size * 2);
      val.set(this.val);
      this.val = val;
    }

    this.idx[this.size] = i;
    this.val[this.size] = v;
    this.size += 1;
  }
}

class SparseLU {
  private order: Int32Array;
  private lower = new GrowableColumns();
  private upper = new GrowableColumns();
  private lowerPtr: Int32Array;
  private upperPtr: Int32Array;
  private diag: Float64Array;
  private rowToPivot: Int32Array;
  private work: Float64Array;
  private temp: Float64Array;
  private factored = false;

  constructor(
    private n: number,
    private colPtr: Int32Array,
    private rowIdx: Int32Array,
    private source: Int32Array,
  ) {
    this.order = minimumDegreeOrder(n, colPtr, rowIdx);
    this.lowerPtr = new Int32Array(n + 1);
    this.upperPtr = new Int32Array(n + 1);
    this.diag = new Float64Array(n);
    this.rowToPivot = new Int32Array(n);
    this.work = new Float64Array(n);
    this.temp = new Float64Array(n);
  }

  get fill(): number {
    return this.lower.size + this.upper.size + this.n;
  }

  factorOrRefactor(values: Float64Array): void {
    if (this.factored && this.refactor(values)) {
      return;
    }

    this.factor(values);
  }

  private factor(values: Float64Array): void {
    const { n, colPtr, rowIdx, source, order, lowerPtr, upperPtr, diag, rowToPivot, work: x } = this;
    const lower = this.lower;
    const upper = this.upper;
    this.factored = false;
    lower.size = 0;
    upper.size = 0;
    x.fill(0);
    rowToPivot.fill(-1);
    const mark = new Int32Array(n).fill(-1);
    const topo = new Int32Array(n);
    const stack = new Int32Array(n);
    const cursor = new Int32Array(n);

    for (let k = 0; k < n; k += 1) {
      const col = order[k];
      lowerPtr[k] = lower.size;
      upperPtr[k] = upper.size;
      let top = n;

      for (let p = colPtr[col]; p < colPtr[col + 1]; p += 1) {
        if (mark[rowIdx[p]] === k) {
          continue;
        }

        let depth = 0;
        stack[0] = rowIdx[p];
        mark[rowIdx[p]] = k;
        cursor[0] = rowToPivot[rowIdx[p]] >= 0 ? lowerPtr[rowToPivot[rowIdx[p]]] : 0;

        while (depth >= 0) {
          const row = stack[depth];
          const piv = rowToPivot[row];
          const end = piv >= 0 ? lowerPtr[piv + 1] : 0;
          let descended = false;

          while (piv >= 0 && cursor[depth] < end) {
            const child = lower.idx[cursor[depth]];
            cursor[depth] += 1;

            if (mark[child] !== k) {
              mark[child] = k;
              depth += 1;
              stack[depth] = child;
              cursor[depth] = rowToPivot[child] >= 0 ? lowerPtr[rowToPivot[child]] : 0;
              descended = true;
              break;
            }
          }

          if (!descended) {
            top -= 1;
            topo[top] = row;
            depth -= 1;
          }
        }
      }

      for (let p = colPtr[col]; p < colPtr[col + 1]; p += 1) {
        x[rowIdx[p]] = values[source[p]];
      }

      let best = 0;
      let bestRow = -1;

      for (let t = top; t < n; t += 1) {
        const row = topo[t];
        const piv = rowToPivot[row];

        if (piv >= 0) {
          const u = x[row];
          upper.push(piv, u);

          if (u !== 0) {
            for (let p = lowerPtr[piv]; p < lowerPtr[piv + 1]; p += 1) {
              x[lower.idx[p]] -= lower.val[p] * u;
            }
          }
        }
      }

      for (let t = top; t < n; t += 1) {
        const row = topo[t];

        if (rowToPivot[row] < 0 && Math.abs(x[row]) > best) {
          best = Math.abs(x[row]);
          bestRow = row;
        }
      }

      if (bestRow < 0 || !Number.isFinite(best) || best < 1e-30) {
        x.fill(0);
        throw new SingularMatrixError(col);
      }

      if (mark[col] === k && rowToPivot[col] < 0 && Math.abs(x[col]) >= PIVOT_TOLERANCE * best) {
        bestRow = col;
      }

      const pivot = x[bestRow];
      diag[k] = pivot;

      for (let t = top; t < n; t += 1) {
        const row = topo[t];

        if (rowToPivot[row] < 0 && row !== bestRow) {
          lower.push(row, x[row] / pivot);
        }

        x[row] = 0;
      }

      rowToPivot[bestRow] = k;
      lowerPtr[k + 1] = lower.size;
      upperPtr[k + 1] = upper.size;
    }

    for (let p = 0; p < lower.size; p += 1) {
      lower.idx[p] = rowToPivot[lower.idx[p]];
    }

    this.factored = true;
  }

  /** Same pattern, same pivots, new numbers. Returns false when a pivot became too small to trust. */
  private refactor(values: Float64Array): boolean {
    const { n, colPtr, rowIdx, source, order, lowerPtr, upperPtr, diag, rowToPivot, work: x } = this;
    const li = this.lower.idx;
    const lx = this.lower.val;
    const ui = this.upper.idx;
    const ux = this.upper.val;

    for (let k = 0; k < n; k += 1) {
      const col = order[k];

      for (let p = colPtr[col]; p < colPtr[col + 1]; p += 1) {
        x[rowToPivot[rowIdx[p]]] = values[source[p]];
      }

      for (let p = upperPtr[k]; p < upperPtr[k + 1]; p += 1) {
        const j = ui[p];
        const u = x[j];
        ux[p] = u;
        x[j] = 0;

        if (u !== 0) {
          for (let q = lowerPtr[j]; q < lowerPtr[j + 1]; q += 1) {
            x[li[q]] -= lx[q] * u;
          }
        }
      }

      const pivot = x[k];
      x[k] = 0;
      let biggest = 0;

      for (let p = lowerPtr[k]; p < lowerPtr[k + 1]; p += 1) {
        const v = x[li[p]];
        x[li[p]] = 0;
        biggest = Math.max(biggest, Math.abs(v));
        lx[p] = v / pivot;
      }

      if (!Number.isFinite(pivot) || pivot === 0 || Math.abs(pivot) < REFACTOR_PIVOT_LIMIT * biggest) {
        x.fill(0);

        return false;
      }

      diag[k] = pivot;
    }

    return true;
  }

  solve(rhs: Float64Array, out: Float64Array): void {
    const { n, order, lowerPtr, upperPtr, diag, rowToPivot, temp: y } = this;
    const li = this.lower.idx;
    const lx = this.lower.val;
    const ui = this.upper.idx;
    const ux = this.upper.val;

    for (let r = 0; r < n; r += 1) {
      y[rowToPivot[r]] = rhs[r];
    }

    for (let k = 0; k < n; k += 1) {
      const v = y[k];

      if (v !== 0) {
        for (let p = lowerPtr[k]; p < lowerPtr[k + 1]; p += 1) {
          y[li[p]] -= lx[p] * v;
        }
      }
    }

    for (let k = n - 1; k >= 0; k -= 1) {
      const v = y[k] / diag[k];
      y[k] = v;

      if (v !== 0) {
        for (let p = upperPtr[k]; p < upperPtr[k + 1]; p += 1) {
          y[ui[p]] -= ux[p] * v;
        }
      }
    }

    for (let k = 0; k < n; k += 1) {
      out[order[k]] = y[k];
    }
  }
}
