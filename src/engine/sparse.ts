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

  constructor(readonly size: number) {}

  /** Returns the slot of entry (r, c). Index n means ground and maps to the trash slot (-1 until finalize). */
  reserve(row: number, column: number): number {
    if (row >= this.size || column >= this.size) {
      return -1;
    }

    const key = row * this.size + column;
    const known = this.slots.get(key);

    if (known !== undefined) {
      return known;
    }

    const slot = this.rows.length;
    this.slots.set(key, slot);
    this.rows.push(row);
    this.cols.push(column);

    return slot;
  }

  finalize(): void {
    const nnz = this.rows.length;
    this.values = new Float64Array(nnz + 1);
    this.trash = nnz;
    this.colPtr = new Int32Array(this.size + 1);

    for (const col of this.cols) {
      this.colPtr[col + 1] += 1;
    }

    for (let column = 0; column < this.size; column += 1) {
      this.colPtr[column + 1] += this.colPtr[column];
    }

    const next = this.colPtr.slice(0, this.size);
    this.rowIdx = new Int32Array(nnz);
    this.source = new Int32Array(nnz);

    for (let slot = 0; slot < nnz; slot += 1) {
      const at = next[this.cols[slot]];
      next[this.cols[slot]] += 1;
      this.rowIdx[at] = this.rows[slot];
      this.source[at] = slot;
    }

    this.lu = new SparseLU(this.size, this.colPtr, this.rowIdx, this.source);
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

  forEach(visit: (row: number, column: number, slot: number) => void): void {
    for (let slot = 0; slot < this.rows.length; slot += 1) {
      visit(this.rows[slot], this.cols[slot], slot);
    }
  }
}

export function minimumDegreeOrder(count: number, colPtr: Int32Array, rowIdx: Int32Array): Int32Array {
  const adj: Set<number>[] = Array.from({ length: count }, () => new Set<number>());

  for (let column = 0; column < count; column += 1) {
    for (let at = colPtr[column]; at < colPtr[column + 1]; at += 1) {
      const row = rowIdx[at];

      if (row !== column) {
        adj[row].add(column);
        adj[column].add(row);
      }
    }
  }

  const buckets: number[][] = [];
  const push = (node: number): void => {
    const size = adj[node].size;

    while (buckets.length <= size) {
      buckets.push([]);
    }

    buckets[size].push(node);
  };

  for (let node = count - 1; node >= 0; node -= 1) {
    push(node);
  }

  const order = new Int32Array(count);
  const done = new Uint8Array(count);
  let lowest = 0;

  for (let inner = 0; inner < count; ) {
    while (buckets[lowest].length === 0) {
      lowest += 1;
    }

    const node = buckets[lowest].pop()!;

    // Buckets hold stale entries on purpose; only the one that matches the current degree counts.
    if (done[node] || adj[node].size !== lowest) {
      continue;
    }

    done[node] = 1;
    order[inner] = node;
    inner += 1;
    const neighbors = [...adj[node]];

    for (const neighbor of neighbors) {
      adj[neighbor].delete(node);
    }

    for (let index = 0; index < neighbors.length; index += 1) {
      const neighbor = neighbors[index];

      for (let other = index + 1; other < neighbors.length; other += 1) {
        adj[neighbor].add(neighbors[other]);
        adj[neighbors[other]].add(neighbor);
      }
    }

    for (const neighbor of neighbors) {
      push(neighbor);
      lowest = Math.min(lowest, adj[neighbor].size);
    }

    adj[node].clear();
  }

  return order;
}

class GrowableColumns {
  idx = new Int32Array(1024);
  val = new Float64Array(1024);
  size = 0;

  push(key: number, value: number): void {
    if (this.size === this.idx.length) {
      const idx = new Int32Array(this.size * 2);
      idx.set(this.idx);
      this.idx = idx;
      const val = new Float64Array(this.size * 2);
      val.set(this.val);
      this.val = val;
    }

    this.idx[this.size] = key;
    this.val[this.size] = value;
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
    private size: number,
    private colPtr: Int32Array,
    private rowIdx: Int32Array,
    private source: Int32Array,
  ) {
    this.order = minimumDegreeOrder(size, colPtr, rowIdx);
    this.lowerPtr = new Int32Array(size + 1);
    this.upperPtr = new Int32Array(size + 1);
    this.diag = new Float64Array(size);
    this.rowToPivot = new Int32Array(size);
    this.work = new Float64Array(size);
    this.temp = new Float64Array(size);
  }

  get fill(): number {
    return this.lower.size + this.upper.size + this.size;
  }

  factorOrRefactor(values: Float64Array): void {
    if (this.factored && this.refactor(values)) {
      return;
    }

    this.factor(values);
  }

  private factor(values: Float64Array): void {
    const { size: size, colPtr, rowIdx, source, order, lowerPtr, upperPtr, diag, rowToPivot, work: x } = this;
    const lower = this.lower;
    const upper = this.upper;
    this.factored = false;
    lower.size = 0;
    upper.size = 0;
    x.fill(0);
    rowToPivot.fill(-1);
    const mark = new Int32Array(size).fill(-1);
    const topo = new Int32Array(size);
    const stack = new Int32Array(size);
    const cursor = new Int32Array(size);

    for (let index = 0; index < size; index += 1) {
      const col = order[index];
      lowerPtr[index] = lower.size;
      upperPtr[index] = upper.size;
      let top = size;

      for (let at = colPtr[col]; at < colPtr[col + 1]; at += 1) {
        if (mark[rowIdx[at]] === index) {
          continue;
        }

        let depth = 0;
        stack[0] = rowIdx[at];
        mark[rowIdx[at]] = index;
        cursor[0] = rowToPivot[rowIdx[at]] >= 0 ? lowerPtr[rowToPivot[rowIdx[at]]] : 0;

        while (depth >= 0) {
          const row = stack[depth];
          const piv = rowToPivot[row];
          const end = piv >= 0 ? lowerPtr[piv + 1] : 0;
          let descended = false;

          while (piv >= 0 && cursor[depth] < end) {
            const child = lower.idx[cursor[depth]];
            cursor[depth] += 1;

            if (mark[child] !== index) {
              mark[child] = index;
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

      for (let at = colPtr[col]; at < colPtr[col + 1]; at += 1) {
        x[rowIdx[at]] = values[source[at]];
      }

      let best = 0;
      let bestRow = -1;

      for (let position = top; position < size; position += 1) {
        const row = topo[position];
        const piv = rowToPivot[row];

        if (piv >= 0) {
          const known = x[row];
          upper.push(piv, known);

          if (known !== 0) {
            for (let at = lowerPtr[piv]; at < lowerPtr[piv + 1]; at += 1) {
              x[lower.idx[at]] -= lower.val[at] * known;
            }
          }
        }
      }

      for (let position = top; position < size; position += 1) {
        const row = topo[position];

        if (rowToPivot[row] < 0 && Math.abs(x[row]) > best) {
          best = Math.abs(x[row]);
          bestRow = row;
        }
      }

      if (bestRow < 0 || !Number.isFinite(best) || best < 1e-30) {
        x.fill(0);
        throw new SingularMatrixError(col);
      }

      if (mark[col] === index && rowToPivot[col] < 0 && Math.abs(x[col]) >= PIVOT_TOLERANCE * best) {
        bestRow = col;
      }

      const pivot = x[bestRow];
      diag[index] = pivot;

      for (let position = top; position < size; position += 1) {
        const row = topo[position];

        if (rowToPivot[row] < 0 && row !== bestRow) {
          lower.push(row, x[row] / pivot);
        }

        x[row] = 0;
      }

      rowToPivot[bestRow] = index;
      lowerPtr[index + 1] = lower.size;
      upperPtr[index + 1] = upper.size;
    }

    for (let at = 0; at < lower.size; at += 1) {
      lower.idx[at] = rowToPivot[lower.idx[at]];
    }

    this.factored = true;
  }

  /** Same pattern, same pivots, new numbers. Returns false when a pivot became too small to trust. */
  private refactor(values: Float64Array): boolean {
    const { size: size, colPtr, rowIdx, source, order, lowerPtr, upperPtr, diag, rowToPivot, work: x } = this;
    const li = this.lower.idx;
    const lx = this.lower.val;
    const ui = this.upper.idx;
    const ux = this.upper.val;

    for (let index = 0; index < size; index += 1) {
      const col = order[index];

      for (let at = colPtr[col]; at < colPtr[col + 1]; at += 1) {
        x[rowToPivot[rowIdx[at]]] = values[source[at]];
      }

      for (let at = upperPtr[index]; at < upperPtr[index + 1]; at += 1) {
        const other = ui[at];
        const known = x[other];
        ux[at] = known;
        x[other] = 0;

        if (known !== 0) {
          for (let inner = lowerPtr[other]; inner < lowerPtr[other + 1]; inner += 1) {
            x[li[inner]] -= lx[inner] * known;
          }
        }
      }

      const pivot = x[index];
      x[index] = 0;
      let biggest = 0;

      for (let at = lowerPtr[index]; at < lowerPtr[index + 1]; at += 1) {
        const value = x[li[at]];
        x[li[at]] = 0;
        biggest = Math.max(biggest, Math.abs(value));
        lx[at] = value / pivot;
      }

      if (!Number.isFinite(pivot) || pivot === 0 || Math.abs(pivot) < REFACTOR_PIVOT_LIMIT * biggest) {
        x.fill(0);

        return false;
      }

      diag[index] = pivot;
    }

    return true;
  }

  solve(rhs: Float64Array, out: Float64Array): void {
    const { size: size, order, lowerPtr, upperPtr, diag, rowToPivot, temp: y } = this;
    const li = this.lower.idx;
    const lx = this.lower.val;
    const ui = this.upper.idx;
    const ux = this.upper.val;

    for (let row = 0; row < size; row += 1) {
      y[rowToPivot[row]] = rhs[row];
    }

    for (let index = 0; index < size; index += 1) {
      const value = y[index];

      if (value !== 0) {
        for (let at = lowerPtr[index]; at < lowerPtr[index + 1]; at += 1) {
          y[li[at]] -= lx[at] * value;
        }
      }
    }

    for (let step = size - 1; step >= 0; step -= 1) {
      const value = y[step] / diag[step];
      y[step] = value;

      if (value !== 0) {
        for (let at = upperPtr[step]; at < upperPtr[step + 1]; at += 1) {
          y[ui[at]] -= ux[at] * value;
        }
      }
    }

    for (let index = 0; index < size; index += 1) {
      out[order[index]] = y[index];
    }
  }
}
