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
    let length = items.length;
    keys.push(key);
    items.push(item);

    while (length > 0) {
      const up = (length - 1) >> 1;

      if (keys[up] <= key) {
        break;
      }

      keys[length] = keys[up];
      items[length] = items[up];
      length = up;
    }

    keys[length] = key;
    items[length] = item;
  }

  pop(): number {
    const { keys, items } = this;
    const best = items[0];
    const key = keys.pop()!;
    const item = items.pop()!;
    const length = items.length;

    if (length > 0) {
      let at = 0;

      for (;;) {
        let next = 2 * at + 1;

        if (next >= length) {
          break;
        }

        if (next + 1 < length && keys[next + 1] < keys[next]) {
          next += 1;
        }

        if (keys[next] >= key) {
          break;
        }

        keys[at] = keys[next];
        items[at] = items[next];
        at = next;
      }

      keys[at] = key;
      items[at] = item;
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
  const columns = Math.round((input.x1 - x0) / step) + 1;
  const rows = Math.round((input.y1 - y0) / step) + 1;
  const cells = columns * rows;
  const every = Math.round(1 / step);
  const cell = (x: number, y: number): number => Math.round((y - y0) / step) * columns + Math.round((x - x0) / step);
  /** 0 free, -1 forbidden, otherwise 1 + index of the net that owns the pad. */
  const owner = new Int32Array(cells);

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const [px, py] = [x0 + x * step, y0 + y * step];

      if (px - x0 < 0.5 || py - y0 < 0.5 || input.x1 - px < 0.5 || input.y1 - py < 0.5 || input.holes.some((hole) => Math.hypot(hole.x - px, hole.y - py) < hole.r)) {
        owner[y * columns + x] = -1;
      }
    }
  }

  const nets = new Map<number, NetWork>();
  const index = new Map<number, number>();

  for (const pad of input.pads) {
    const spot = cell(pad.x, pad.y);

    if (pad.net === null) {
      owner[spot] = -1;
      continue;
    }

    if (!nets.has(pad.net)) {
      index.set(pad.net, index.size + 1);
      nets.set(pad.net, { net: pad.net, pads: [], paths: [], used: new Set(), squares: new Set(), missing: [] });
    }

    owner[spot] = index.get(pad.net)!;
    nets.get(pad.net)!.pads.push(spot);
  }

  const work = [...nets.values()].filter((net) => net.pads.length > 1);
  const reach = (net: NetWork): number => {
    const xs = net.pads.map((pad) => pad % columns);
    const ys = net.pads.map((pad) => Math.floor(pad / columns));

    return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
  };
  work.sort((left, right) => reach(left) - reach(right));
  const occupied = new Uint16Array(2 * cells);
  const crossed = new Uint16Array(2 * cells);
  const history = new Float32Array(2 * cells);
  const best = new Float64Array(2 * cells);
  const from = new Int32Array(2 * cells);
  const seen = new Int32Array(2 * cells);
  const done = new Int32Array(2 * cells);
  const heap = new Heap();
  let round = 0;
  const first = layers === 2 ? 0 : 1;

  /** Cheapest path from the tree to the pad; `strict` never touches another net. */
  const search = (id: number, tree: Set<number>, target: number, pressure: number, strict: boolean): number[] | null => {
    round += 1;
    heap.clear();
    const tx = target % columns;
    const ty = Math.floor(target / columns);
    const guess = (spot: number): number => {
      const dx = Math.abs((spot % columns) - tx);
      const dy = Math.abs(Math.floor(spot / columns) - ty);

      return input.diagonal ? Math.max(dx, dy) + 0.414 * Math.min(dx, dy) : dx + dy;
    };

    for (const root of tree) {
      best[root] = 0;
      from[root] = -1;
      seen[root] = round;
      heap.push(guess(root % cells), root);
    }

    const visit = (node: number, cost: number, back: number): void => {
      if (seen[node] !== round || cost < best[node] - 1e-9) {
        seen[node] = round;
        best[node] = cost;
        from[node] = back;
        heap.push(cost + guess(node % cells), node);
      }
    };

    while (heap.size > 0) {
      const current = heap.pop();

      if (done[current] === round) {
        continue;
      }

      done[current] = round;
      const spot = current % cells;
      const layer = current >= cells ? 1 : 0;

      if (spot === target) {
        const path = [current];

        for (let back = from[current]; back >= 0; back = from[back]) {
          path.push(back);
        }

        return path.reverse();
      }

      const x = spot % columns;
      const y = Math.floor(spot / columns);
      const prior = from[current] >= 0 ? spot - (from[current] % cells) : 0;

      for (let inner = 0; inner < (input.diagonal ? 8 : 4); inner += 1) {
        const [dx, dy] = DIRS[inner];
        const [nx, ny] = [x + dx, y + dy];

        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) {
          continue;
        }

        const neighbour = ny * columns + nx;
        const mirror = layer * cells + neighbour;

        if (done[mirror] === round || (owner[neighbour] !== 0 && owner[neighbour] !== id) || (strict && occupied[mirror] > 0)) {
          continue;
        }

        let toll = 1 + history[mirror] + occupied[mirror] * pressure;

        if (inner >= 4) {
          // A diagonal squeezes past the two corners it cuts.
          const start = owner[y * columns + nx];
          const to = owner[ny * columns + x];
          const crossing = layer * cells + Math.min(y, ny) * columns + Math.min(x, nx);

          if ((start !== 0 && start !== id) || (to !== 0 && to !== id) || (strict && crossed[crossing] > 0)) {
            continue;
          }

          toll = (toll + crossed[crossing] * pressure) * 1.414;
        } else if (layers === 2 && (layer === 0) === (dx === 0)) {
          toll *= 1.25;
        }

        visit(mirror, best[current] + toll + (prior !== 0 && prior !== dx + dy * columns ? 0.15 : 0), current);
      }

      if (layers === 2) {
        const mirror = (1 - layer) * cells + spot;

        if (owner[spot] === id) {
          visit(mirror, best[current] + 0.01, current);
        } else if (owner[spot] === 0 && x % every === 0 && y % every === 0 && !(strict && occupied[mirror] > 0)) {
          visit(mirror, best[current] + 9 + history[mirror] + occupied[mirror] * pressure, current);
        }
      }
    }

    return null;
  };

  const square = (start: number, to: number): number => {
    const [ca, cb] = [start % cells, to % cells];
    const [ax, ay, bx, by] = [ca % columns, Math.floor(ca / columns), cb % columns, Math.floor(cb / columns)];

    return ax !== bx && ay !== by ? (start >= cells ? cells : 0) + Math.min(ay, by) * columns + Math.min(ax, bx) : -1;
  };
  const lift = (net: NetWork): void => {
    net.used.forEach((node) => {
      occupied[node] -= 1;
    });
    net.squares.forEach((crossing) => {
      crossed[crossing] -= 1;
    });
    net.used.clear();
    net.squares.clear();
    net.paths = [];
    net.missing = [];
  };
  const lay = (net: NetWork, pressure: number, strict: boolean): void => {
    const id = index.get(net.net)!;
    const tree = new Set<number>();
    const enter = (spot: number): void => {
      for (let side = first; side < 2; side += 1) {
        tree.add(side * cells + spot);
      }
    };
    enter(net.pads[0]);
    const joined = [net.pads[0]];
    const waiting = new Set(net.pads.slice(1).filter((spot) => spot !== net.pads[0]));

    while (waiting.size > 0) {
      let target = -1;
      let near = joined[0];
      let least = Infinity;

      for (const spot of waiting) {
        for (const goal of joined) {
          const distance = Math.hypot((spot % columns) - (goal % columns), Math.floor(spot / columns) - Math.floor(goal / columns));

          if (distance < least) {
            least = distance;
            target = spot;
            near = goal;
          }
        }
      }

      waiting.delete(target);
      const path = search(id, tree, target, pressure, strict);

      if (path) {
        net.paths.push(path);
        path.forEach((node, position) => {
          tree.add(node);
          net.used.add(node);

          if (position > 0) {
            const corner = square(path[position - 1], node);

            if (corner >= 0) {
              net.squares.add(corner);
            }
          }
        });
      } else {
        net.missing.push([near, target]);
      }

      enter(target);
      joined.push(target);
    }

    net.used.forEach((node) => {
      occupied[node] += 1;
    });
    net.squares.forEach((crossing) => {
      crossed[crossing] += 1;
    });
  };
  const clash = (net: NetWork): boolean => [...net.used].some((node) => occupied[node] > 1) || [...net.squares].some((node) => crossed[node] > 1);

  const end = performance.now() + input.limitMs;
  work.forEach((net) => lay(net, 0.5, false));
  let pressure = 1;

  for (let turn = 0; turn < 60 && performance.now() < end; turn += 1) {
    const bad = work.filter(clash);

    if (bad.length === 0) {
      break;
    }

    for (let inner = 0; inner < 2 * cells; inner += 1) {
      if (occupied[inner] > 1) {
        history[inner] += 0.6;
      }
    }

    for (const net of bad) {
      lift(net);
      lay(net, pressure, false);
    }

    pressure *= 1.35;
  }

  // Whoever still clashes gives way and takes what is left, without touching anyone.
  const loose: NetWork[] = [];

  for (let bad = work.filter(clash); bad.length > 0; bad = work.filter(clash)) {
    const worst = bad.reduce((firstNet, secondNet) => (secondNet.used.size > firstNet.used.size ? secondNet : firstNet));
    lift(worst);
    loose.push(worst);
  }

  loose.reverse().forEach((net) => lay(net, 0, true));

  return collect(work, cells, (spot) => [x0 + (spot % columns) * step, y0 + Math.floor(spot / columns) * step], owner);
}

function collect(work: NetWork[], cells: number, at: (cell: number) => [number, number], owner: Int32Array): RouteResult {
  const out: RouteResult = { traces: [], vias: [], jumpers: [] };

  for (const net of work) {
    const drilled = new Set<number>();

    for (const path of net.paths) {
      let run: number[] = [path[0]];
      const close = (): void => {
        if (run.length > 1) {
          const points = run.map((node) => at(node % cells));
          const corners = points.filter((point, index) => index === 0 || index === points.length - 1 || (points[index + 1][0] - point[0]) * (point[1] - points[index - 1][1]) !== (points[index + 1][1] - point[1]) * (point[0] - points[index - 1][0]));
          out.traces.push({ net: net.net, layer: run[0] >= cells ? 1 : 0, points: corners });
        }
      };

      for (let index = 1; index < path.length; index += 1) {
        if (path[index] % cells === path[index - 1] % cells) {
          close();
          run = [path[index]];
          const cell = path[index] % cells;

          if (owner[cell] === 0 && !drilled.has(cell)) {
            drilled.add(cell);
            const [x, y] = at(cell);
            out.vias.push({ x, y, net: net.net });
          }
        } else {
          run.push(path[index]);
        }
      }

      close();
    }

    for (const [from, to] of net.missing) {
      const [x1, y1] = at(from);
      const [x2, y2] = at(to);
      out.jumpers.push({ net: net.net, x1, y1, x2, y2 });
    }
  }

  return out;
}
