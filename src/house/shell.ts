import { faceKey, type Roof } from './look';
import { wallLength, type HouseDoc, type Item, type RoomUse, type Wall } from './model';
import type { Point, Room } from './rooms';
import { inside } from './rooms';
import { ITEMS } from './items';

/** Piece of a wall face seen from one room, or from outdoors. */
export interface Face {
  key: string;
  wall: Wall;
  side: 1 | -1;
  /** Null outdoors. */
  room: Room | null;
  from: number;
  to: number;
}

const alongWall = (w: Wall, [x, y]: Point): [number, number] => {
  const len = wallLength(w);
  const [ux, uy] = [(w.x2 - w.x1) / len, (w.y2 - w.y1) / len];

  return [(x - w.x1) * ux + (y - w.y1) * uy, (y - w.y1) * ux - (x - w.x1) * uy];
};

/** Every visible wall face. What no room sees belongs to the outside. */
export function wallFaces(doc: Pick<HouseDoc, 'walls'>, rooms: Room[]): Face[] {
  const faces: Face[] = [];
  const byId = new Map(doc.walls.map((w) => [w.id, w]));

  for (const room of rooms) {
    room.polygon.forEach((p, k) => {
      const wall = byId.get(room.sides[k])!;
      const [a, off] = alongWall(wall, p);
      const [b] = alongWall(wall, room.polygon[(k + 1) % room.polygon.length]);
      const side = off >= 0 ? 1 : -1;

      if (Math.abs(b - a) > 1) {
        faces.push({ key: faceKey(wall.id, side, room.id), wall, side, room, from: Math.min(a, b), to: Math.max(a, b) });
      }
    });
  }

  for (const wall of doc.walls) {
    const len = wallLength(wall);

    for (const side of [1, -1] as const) {
      const seen = faces.filter((f) => f.room && f.wall === wall && f.side === side).sort((a, b) => a.from - b.from);
      let at = 0;

      for (const f of [...seen, { from: len, to: len }]) {
        // Less than this is only the end hidden inside the wall it meets.
        if (f.from - at > 16) {
          faces.push({ key: faceKey(wall.id, side, ''), wall, side, room: null, from: at, to: f.from });
        }

        at = Math.max(at, f.to);
      }
    }
  }

  return faces;
}

export type Rect = [x0: number, y0: number, x1: number, y1: number];

/** Plan area cut by straight lines into cells, each one covered or not. */
export interface Grid {
  xs: number[];
  ys: number[];
  on: (i: number, j: number) => boolean;
}

type Cover = { xs: number[]; ys: number[]; has: (x: number, y: number) => boolean };

/** Area under a roof on one floor: rooms and the walls around them, without open-air areas. */
export function footprint(doc: Pick<HouseDoc, 'walls'>, rooms: Room[], floor: number): Cover {
  const polygons = rooms.filter((r) => r.floor === floor && r.use !== 'externo');
  const byId = new Map(doc.walls.map((w) => [w.id, w]));
  const rects: Rect[] = [];

  for (const r of polygons) {
    const n = r.polygon.length;
    r.polygon.forEach((p, k) => {
      const q = r.polygon[(k + 1) % n];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const d = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
      const thick = byId.get(r.sides[k])!.thick;
      const [before, after] = [byId.get(r.sides[(k + n - 1) % n])!.thick, byId.get(r.sides[(k + 1) % n])!.thick];
      const xs = [p[0] - d[0] * before, q[0] + d[0] * after, p[0] + d[1] * thick - d[0] * before];
      const ys = [p[1] - d[1] * before, q[1] + d[1] * after, p[1] - d[0] * thick - d[1] * before];
      rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    });
  }

  return {
    xs: [...rects.flatMap((r) => [r[0], r[2]]), ...polygons.flatMap((r) => r.polygon.map((p) => p[0]))],
    ys: [...rects.flatMap((r) => [r[1], r[3]]), ...polygons.flatMap((r) => r.polygon.map((p) => p[1]))],
    has: (x, y) => rects.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]) || polygons.some((r) => inside(r.polygon, x, y)),
  };
}

const lines = (v: number[]): number[] => [...v].sort((a, b) => a - b).filter((q, k, all) => k === 0 || q - all[k - 1] > 0.6);

export function makeGrid(parts: { xs: number[]; ys: number[] }[], has: (x: number, y: number) => boolean): Grid {
  const xs = lines(parts.flatMap((p) => p.xs));
  const ys = lines(parts.flatMap((p) => p.ys));
  const cells = xs.slice(1).map((x, i) => ys.slice(1).map((y, j) => has((x + xs[i]) / 2, (y + ys[j]) / 2)));

  return { xs, ys, on: (i, j) => cells[i]?.[j] ?? false };
}

/** Rectangles without overlap that fill the grid. */
export function tiles(g: Grid): Rect[] {
  const used = new Set<string>();
  const out: Rect[] = [];
  const free = (i: number, j: number): boolean => g.on(i, j) && !used.has(`${i},${j}`);

  for (let i = 0; i < g.xs.length - 1; i += 1) {
    for (let j = 0; j < g.ys.length - 1; j += 1) {
      if (free(i, j)) {
        let v = j;

        while (free(i, v + 1)) {
          v += 1;
        }

        let u = i;
        const column = (c: number): boolean => Array.from({ length: v - j + 1 }, (_, k) => free(c, j + k)).every(Boolean);

        while (column(u + 1)) {
          u += 1;
        }

        for (let a = i; a <= u; a += 1) {
          for (let b = j; b <= v; b += 1) {
            used.add(`${a},${b}`);
          }
        }

        out.push([g.xs[i], g.ys[j], g.xs[u + 1], g.ys[v + 1]]);
      }
    }
  }

  return out;
}

/** Rectangles that cannot grow without leaving the grid. The hips of a roof are the upper envelope of theirs. */
export function largestRects(g: Grid, least = 60): Rect[] {
  const [n, m] = [g.xs.length - 1, g.ys.length - 1];

  if (n < 1 || m < 1) {
    return [];
  }

  const sum = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));

  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      sum[i + 1][j + 1] = sum[i][j + 1] + sum[i + 1][j] - sum[i][j] + (g.on(i, j) ? 1 : 0);
    }
  }

  const full = (a: number, b: number, c: number, d: number): boolean => a >= 0 && b >= 0 && c <= n && d <= m && sum[c][d] - sum[a][d] - sum[c][b] + sum[a][b] === (c - a) * (d - b);
  const out: Rect[] = [];

  for (let a = 0; a < n; a += 1) {
    for (let c = a + 1; c <= n; c += 1) {
      for (let b = 0; b < m; b += 1) {
        if (!full(a, b, c, b + 1) || full(a, b - 1, c, b + 1)) {
          continue;
        }

        let d = b + 1;

        while (full(a, b, c, d + 1)) {
          d += 1;
        }

        if (!full(a - 1, b, c, d) && !full(a, b, c + 1, d) && g.xs[c] - g.xs[a] >= least && g.ys[d] - g.ys[b] >= least) {
          out.push([g.xs[a], g.ys[b], g.xs[c], g.ys[d]]);
        }
      }
    }
  }

  return out;
}

export interface Edge {
  a: Point;
  b: Point;
  /** Unit vector to the covered side. */
  inward: Point;
}

/** Outline of the covered area, one piece per straight run. */
export function outline(g: Grid): Edge[] {
  const out: Edge[] = [];
  const scan = (n: number, m: number, on: (i: number, j: number) => boolean, make: (i: number, from: number, to: number, side: number) => Edge): void => {
    for (let i = 0; i <= n; i += 1) {
      let start = 0;
      let kind = 0;

      for (let j = 0; j <= m; j += 1) {
        const next = j < m ? Number(on(i, j)) - Number(on(i - 1, j)) : 0;

        if (next !== kind) {
          if (kind !== 0) {
            out.push(make(i, start, j, kind));
          }

          start = j;
          kind = next;
        }
      }
    }
  };
  const [n, m] = [g.xs.length - 1, g.ys.length - 1];
  scan(n, m, g.on, (i, from, to, side) => ({ a: [g.xs[i], g.ys[from]], b: [g.xs[i], g.ys[to]], inward: [side, 0] }));
  scan(m, n, (j, i) => g.on(i, j), (j, from, to, side) => ({ a: [g.xs[from], g.ys[j]], b: [g.xs[to], g.ys[j]], inward: [0, side] }));

  return out;
}

export type Vertex = [x: number, y: number, h: number];

const alongX = (r: Rect, roof: Roof): boolean => (roof.ridge === 'auto' ? r[2] - r[0] >= r[3] - r[1] : roof.ridge === 'x');

/** Height of a pitched roof over a point, measured from the top of the walls. */
export function roofHeight(rects: Rect[], roof: Roof, x: number, y: number): number {
  const s = roof.pitch / 100;
  const low = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1]))];

  return Math.max(0, ...rects.filter((r) => x >= r[0] - 0.7 && x <= r[2] + 0.7 && y >= r[1] - 0.7 && y <= r[3] + 0.7).map((r) => {
    const dx = Math.min(x - r[0], r[2] - x);
    const dy = Math.min(y - r[1], r[3] - y);

    if (roof.kind === 'uma') {
      return s * (roof.ridge === 'x' ? y - low[1] : x - low[0]);
    }

    return s * (roof.kind === 'quatro' ? Math.min(dx, dy) : alongX(r, roof) ? dy : dx);
  }));
}

/** Slopes of the roof over one rectangle, with the eaves. */
export function slopes(r: Rect, rects: Rect[], roof: Roof): Vertex[][] {
  const s = roof.pitch / 100;
  const o = roof.eave;
  const [x0, y0, x1, y1] = [r[0] - o, r[1] - o, r[2] + o, r[3] + o];

  if (roof.kind === 'uma') {
    const low = [Math.min(...rects.map((q) => q[0])), Math.min(...rects.map((q) => q[1]))];
    const h = (x: number, y: number): Vertex => [x, y, s * (roof.ridge === 'x' ? y - low[1] : x - low[0])];

    return [[h(x0, y0), h(x1, y0), h(x1, y1), h(x0, y1)]];
  }

  const flat = roof.kind === 'quatro' ? r[2] - r[0] >= r[3] - r[1] : alongX(r, roof);
  // Worked out with the ridge along the first axis, then swapped if needed.
  const [a0, b0, a1, b1] = flat ? [x0, y0, x1, y1] : [y0, x0, y1, x1];
  const put = (a: number, b: number, h: number): Vertex => (flat ? [a, b, h] : [b, a, h]);
  const half = (b1 - b0) / 2;
  const mid = (b0 + b1) / 2;
  const [eave, top] = [-s * o, s * (half - o)];
  const cut = roof.kind === 'quatro' ? half : 0;
  const [p, q] = [put(a0 + cut, mid, top), put(a1 - cut, mid, top)];
  const faces = [[put(a0, b0, eave), put(a1, b0, eave), q, p], [put(a1, b1, eave), put(a0, b1, eave), p, q]];

  if (cut > 0) {
    faces.push([put(a0, b1, eave), put(a0, b0, eave), p], [put(a1, b0, eave), put(a1, b1, eave), q]);
  }

  return faces;
}

/** Only straight angles can carry a pitched roof here. */
export const square = (doc: Pick<HouseDoc, 'walls'>): boolean => doc.walls.every((w) => Math.abs(w.x1 - w.x2) < 0.5 || Math.abs(w.y1 - w.y2) < 0.5);

/** Plan rectangle taken by an item, for quarter turns. */
export function itemRect(i: Pick<Item, 'type' | 'x' | 'y' | 'turn'>): Rect {
  const k = ITEMS[i.type];
  const [w, d] = Math.round(i.turn / 90) % 2 === 0 ? [k.w, k.d] : [k.d, k.w];

  return [i.x - w / 2, i.y - d / 2, i.x + w / 2, i.y + d / 2];
}

/** Pushes something dropped close to a wall against it. Pictures also turn their back to it. */
export function lean<T extends Pick<Item, 'type' | 'x' | 'y' | 'turn'>>(i: T, walls: Wall[]): T {
  const next = { ...i };

  for (const w of walls) {
    const len = wallLength(w);

    if (len < 1) {
      continue;
    }

    const [at, off] = alongWall(w, [next.x, next.y]);
    const side = off >= 0 ? 1 : -1;
    const [nx, ny] = [(-(w.y2 - w.y1) / len) * side, ((w.x2 - w.x1) / len) * side];
    const axis = Math.abs(nx) > 0.999 ? 0 : Math.abs(ny) > 0.999 ? 1 : -1;

    if (axis < 0 || at < 0 || at > len) {
      continue;
    }

    const picture = ITEMS[i.type].onWall === true;
    const turn = picture ? (Math.round((Math.atan2(-nx, ny) * 180) / Math.PI) + 360) % 360 : next.turn;
    const box = itemRect({ ...next, turn });
    const reach = axis === 0 ? (box[2] - box[0]) / 2 : (box[3] - box[1]) / 2;
    const gap = Math.abs(off) - w.thick / 2 - reach;

    if (Math.abs(gap) < (picture ? 60 : 18)) {
      next.x -= nx * gap;
      next.y -= ny * gap;
      next.turn = turn;
    }
  }

  return next;
}

export const useOf = (f: Face): RoomUse | null => f.room?.use ?? null;
