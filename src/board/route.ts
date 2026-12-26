/** Autorouter: A* on a grid with negotiated congestion (McMurchie and Ebeling, PathFinder, 1995). */
export interface RouteInput {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Round areas without copper. */
  holes: { x: number; y: number; r: number }[];
  /** `net` null is a pad that connects to nothing. */
  pads: { x: number; y: number; net: number | null }[];
  /** Grid step: 0.5 lets a trace pass between two pins, 1 does not. */
  step: number;
  layers: 1 | 2;
  diagonal: boolean;
  limitMs: number;
}

export interface Trace {
  net: number;
  /** 0 is the component side, 1 the solder side. */
  layer: 0 | 1;
  points: [number, number][];
}

export interface RouteResult {
  traces: Trace[];
  vias: { x: number; y: number; net: number }[];
  /** Links that did not fit in copper and become wires. */
  jumpers: { net: number; x1: number; y1: number; x2: number; y2: number }[];
}

class Heap {
  private readonly keys: number[] = [];
  private readonly items: number[] = [];

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.keys.length = 0;
    this.items.length = 0;
  }

  push(key: number, item: number): void {
    const { keys, items } = this;
    let k = items.length;
    keys.push(key);
    items.push(item);

    while (k > 0) {
      const up = (k - 1) >> 1;

      if (keys[up] <= key) {
        break;
      }

      keys[k] = keys[up];
      items[k] = items[up];
      k = up;
    }

    keys[k] = key;
    items[k] = item;
  }

  pop(): number {
    const { keys, items } = this;
    const best = items[0];
    const key = keys.pop()!;
    const item = items.pop()!;
    const n = items.length;

    if (n > 0) {
      let k = 0;

      for (;;) {
        let next = 2 * k + 1;

        if (next >= n) {
          break;
        }

        if (next + 1 < n && keys[next + 1] < keys[next]) {
          next += 1;
        }

        if (keys[next] >= key) {
          break;
        }

        keys[k] = keys[next];
        items[k] = items[next];
        k = next;
      }

      keys[k] = key;
      items[k] = item;
    }

    return best;
  }
}

interface NetWork {
  net: number;
  pads: number[];
  /** Paths of grid nodes. */
  paths: number[][];
  used: Set<number>;
  squares: Set<number>;
  missing: [number, number][];
}

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];

export function route(input: RouteInput): RouteResult {
  const { x0, y0, step, layers } = input;
  const W = Math.round((input.x1 - x0) / step) + 1;
  const H = Math.round((input.y1 - y0) / step) + 1;
  const N = W * H;
  const every = Math.round(1 / step);
  const cell = (x: number, y: number): number => Math.round((y - y0) / step) * W + Math.round((x - x0) / step);
  /** 0 free, -1 forbidden, otherwise 1 + index of the net that owns the pad. */
  const owner = new Int32Array(N);

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [px, py] = [x0 + x * step, y0 + y * step];

      if (px - x0 < 0.5 || py - y0 < 0.5 || input.x1 - px < 0.5 || input.y1 - py < 0.5 || input.holes.some((h) => Math.hypot(h.x - px, h.y - py) < h.r)) {
        owner[y * W + x] = -1;
      }
    }
  }

  const nets = new Map<number, NetWork>();
  const index = new Map<number, number>();

  for (const p of input.pads) {
    const c = cell(p.x, p.y);

    if (p.net === null) {
      owner[c] = -1;
      continue;
    }

    if (!nets.has(p.net)) {
      index.set(p.net, index.size + 1);
      nets.set(p.net, { net: p.net, pads: [], paths: [], used: new Set(), squares: new Set(), missing: [] });
    }

    owner[c] = index.get(p.net)!;
    nets.get(p.net)!.pads.push(c);
  }

  const work = [...nets.values()].filter((n) => n.pads.length > 1);
  const reach = (n: NetWork): number => {
    const xs = n.pads.map((c) => c % W);
    const ys = n.pads.map((c) => Math.floor(c / W));

    return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
  };
  work.sort((a, b) => reach(a) - reach(b));
  const occupied = new Uint16Array(2 * N);
  const crossed = new Uint16Array(2 * N);
  const history = new Float32Array(2 * N);
  const best = new Float64Array(2 * N);
  const from = new Int32Array(2 * N);
  const seen = new Int32Array(2 * N);
  const done = new Int32Array(2 * N);
  const heap = new Heap();
  let round = 0;
  const first = layers === 2 ? 0 : 1;

  /** Cheapest path from the tree to the pad; `strict` never touches another net. */
  const search = (id: number, tree: Set<number>, target: number, pressure: number, strict: boolean): number[] | null => {
    round += 1;
    heap.clear();
    const tx = target % W;
    const ty = Math.floor(target / W);
    const guess = (c: number): number => {
      const dx = Math.abs((c % W) - tx);
      const dy = Math.abs(Math.floor(c / W) - ty);

      return input.diagonal ? Math.max(dx, dy) + 0.414 * Math.min(dx, dy) : dx + dy;
    };

    for (const n of tree) {
      best[n] = 0;
      from[n] = -1;
      seen[n] = round;
      heap.push(guess(n % N), n);
    }

    const visit = (n: number, cost: number, back: number): void => {
      if (seen[n] !== round || cost < best[n] - 1e-9) {
        seen[n] = round;
        best[n] = cost;
        from[n] = back;
        heap.push(cost + guess(n % N), n);
      }
    };

    while (heap.size > 0) {
      const n = heap.pop();

      if (done[n] === round) {
        continue;
      }

      done[n] = round;
      const c = n % N;
      const layer = n >= N ? 1 : 0;

      if (c === target) {
        const path = [n];

        for (let k = from[n]; k >= 0; k = from[k]) {
          path.push(k);
        }

        return path.reverse();
      }

      const x = c % W;
      const y = Math.floor(c / W);
      const prior = from[n] >= 0 ? c - (from[n] % N) : 0;

      for (let k = 0; k < (input.diagonal ? 8 : 4); k += 1) {
        const [dx, dy] = DIRS[k];
        const [nx, ny] = [x + dx, y + dy];

        if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
          continue;
        }

        const d = ny * W + nx;
        const m = layer * N + d;

        if (done[m] === round || (owner[d] !== 0 && owner[d] !== id) || (strict && occupied[m] > 0)) {
          continue;
        }

        let toll = 1 + history[m] + occupied[m] * pressure;

        if (k >= 4) {
          // A diagonal squeezes past the two corners it cuts.
          const a = owner[y * W + nx];
          const b = owner[ny * W + x];
          const s = layer * N + Math.min(y, ny) * W + Math.min(x, nx);

          if ((a !== 0 && a !== id) || (b !== 0 && b !== id) || (strict && crossed[s] > 0)) {
            continue;
          }

          toll = (toll + crossed[s] * pressure) * 1.414;
        } else if (layers === 2 && (layer === 0) === (dx === 0)) {
          toll *= 1.25;
        }

        visit(m, best[n] + toll + (prior !== 0 && prior !== dx + dy * W ? 0.15 : 0), n);
      }

      if (layers === 2) {
        const m = (1 - layer) * N + c;

        if (owner[c] === id) {
          visit(m, best[n] + 0.01, n);
        } else if (owner[c] === 0 && x % every === 0 && y % every === 0 && !(strict && occupied[m] > 0)) {
          visit(m, best[n] + 9 + history[m] + occupied[m] * pressure, n);
        }
      }
    }

    return null;
  };

  const square = (a: number, b: number): number => {
    const [ca, cb] = [a % N, b % N];
    const [ax, ay, bx, by] = [ca % W, Math.floor(ca / W), cb % W, Math.floor(cb / W)];

    return ax !== bx && ay !== by ? (a >= N ? N : 0) + Math.min(ay, by) * W + Math.min(ax, bx) : -1;
  };
  const lift = (n: NetWork): void => {
    n.used.forEach((k) => {
      occupied[k] -= 1;
    });
    n.squares.forEach((k) => {
      crossed[k] -= 1;
    });
    n.used.clear();
    n.squares.clear();
    n.paths = [];
    n.missing = [];
  };
  const lay = (n: NetWork, pressure: number, strict: boolean): void => {
    const id = index.get(n.net)!;
    const tree = new Set<number>();
    const enter = (c: number): void => {
      for (let l = first; l < 2; l += 1) {
        tree.add(l * N + c);
      }
    };
    enter(n.pads[0]);
    const joined = [n.pads[0]];
    const waiting = new Set(n.pads.slice(1).filter((c) => c !== n.pads[0]));

    while (waiting.size > 0) {
      let target = -1;
      let near = joined[0];
      let least = Infinity;

      for (const c of waiting) {
        for (const j of joined) {
          const d = Math.hypot((c % W) - (j % W), Math.floor(c / W) - Math.floor(j / W));

          if (d < least) {
            least = d;
            target = c;
            near = j;
          }
        }
      }

      waiting.delete(target);
      const path = search(id, tree, target, pressure, strict);

      if (path) {
        n.paths.push(path);
        path.forEach((k, i) => {
          tree.add(k);
          n.used.add(k);

          if (i > 0) {
            const s = square(path[i - 1], k);

            if (s >= 0) {
              n.squares.add(s);
            }
          }
        });
      } else {
        n.missing.push([near, target]);
      }

      enter(target);
      joined.push(target);
    }

    n.used.forEach((k) => {
      occupied[k] += 1;
    });
    n.squares.forEach((k) => {
      crossed[k] += 1;
    });
  };
  const clash = (n: NetWork): boolean => [...n.used].some((k) => occupied[k] > 1) || [...n.squares].some((k) => crossed[k] > 1);

  const end = performance.now() + input.limitMs;
  work.forEach((n) => lay(n, 0.5, false));
  let pressure = 1;

  for (let turn = 0; turn < 60 && performance.now() < end; turn += 1) {
    const bad = work.filter(clash);

    if (bad.length === 0) {
      break;
    }

    for (let k = 0; k < 2 * N; k += 1) {
      if (occupied[k] > 1) {
        history[k] += 0.6;
      }
    }

    for (const n of bad) {
      lift(n);
      lay(n, pressure, false);
    }

    pressure *= 1.35;
  }

  // Whoever still clashes gives way and takes what is left, without touching anyone.
  const loose: NetWork[] = [];

  for (let bad = work.filter(clash); bad.length > 0; bad = work.filter(clash)) {
    const worst = bad.reduce((a, b) => (b.used.size > a.used.size ? b : a));
    lift(worst);
    loose.push(worst);
  }

  loose.reverse().forEach((n) => lay(n, 0, true));

  return collect(work, N, (c) => [x0 + (c % W) * step, y0 + Math.floor(c / W) * step], owner);
}

function collect(work: NetWork[], N: number, at: (c: number) => [number, number], owner: Int32Array): RouteResult {
  const out: RouteResult = { traces: [], vias: [], jumpers: [] };

  for (const n of work) {
    const drilled = new Set<number>();

    for (const path of n.paths) {
      let run: number[] = [path[0]];
      const close = (): void => {
        if (run.length > 1) {
          const points = run.map((k) => at(k % N));
          const corners = points.filter((p, k) => k === 0 || k === points.length - 1 || (points[k + 1][0] - p[0]) * (p[1] - points[k - 1][1]) !== (points[k + 1][1] - p[1]) * (p[0] - points[k - 1][0]));
          out.traces.push({ net: n.net, layer: run[0] >= N ? 1 : 0, points: corners });
        }
      };

      for (let k = 1; k < path.length; k += 1) {
        if (path[k] % N === path[k - 1] % N) {
          close();
          run = [path[k]];
          const c = path[k] % N;

          if (owner[c] === 0 && !drilled.has(c)) {
            drilled.add(c);
            const [x, y] = at(c);
            out.vias.push({ x, y, net: n.net });
          }
        } else {
          run.push(path[k]);
        }
      }

      close();
    }

    for (const [a, b] of n.missing) {
      const [x1, y1] = at(a);
      const [x2, y2] = at(b);
      out.jumpers.push({ net: n.net, x1, y1, x2, y2 });
    }
  }

  return out;
}
