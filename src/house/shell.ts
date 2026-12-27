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

const alongWall = (wall: Wall, [x, y]: Point): [number, number] => {
  const len = wallLength(wall);
  const [ux, uy] = [(wall.x2 - wall.x1) / len, (wall.y2 - wall.y1) / len];

  return [(x - wall.x1) * ux + (y - wall.y1) * uy, (y - wall.y1) * ux - (x - wall.x1) * uy];
};

/** Every visible wall face. What no room sees belongs to the outside. */
export function wallFaces(doc: Pick<HouseDoc, 'walls'>, rooms: Room[]): Face[] {
  const faces: Face[] = [];
  const byId = new Map(doc.walls.map((wall) => [wall.id, wall]));

  for (const room of rooms) {
    room.polygon.forEach((point, index) => {
      const wall = byId.get(room.sides[index])!;
      const [start, off] = alongWall(wall, point);
      const [end] = alongWall(wall, room.polygon[(index + 1) % room.polygon.length]);
      const side = off >= 0 ? 1 : -1;

      if (Math.abs(end - start) > 1) {
        faces.push({ key: faceKey(wall.id, side, room.id), wall, side, room, from: Math.min(start, end), to: Math.max(start, end) });
      }
    });
  }

  for (const wall of doc.walls) {
    const len = wallLength(wall);

    for (const side of [1, -1] as const) {
      const seen = faces.filter((face) => face.room && face.wall === wall && face.side === side).sort((left, right) => left.from - right.from);
      let at = 0;

      for (const stretch of [...seen, { from: len, to: len }]) {
        // Less than this is only the end hidden inside the wall it meets.
        if (stretch.from - at > 16) {
          faces.push({ key: faceKey(wall.id, side, ''), wall, side, room: null, from: at, to: stretch.from });
        }

        at = Math.max(at, stretch.to);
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
  on: (column: number, row: number) => boolean;
}

type Cover = { xs: number[]; ys: number[]; has: (x: number, y: number) => boolean };

/** Area under a roof on one floor: rooms and the walls around them, without open-air areas. */
export function footprint(doc: Pick<HouseDoc, 'walls'>, rooms: Room[], floor: number): Cover {
  const polygons = rooms.filter((room) => room.floor === floor && room.use !== 'outdoor');
  const byId = new Map(doc.walls.map((wall) => [wall.id, wall]));
  const rects: Rect[] = [];

  for (const room of polygons) {
    const length = room.polygon.length;
    room.polygon.forEach((otherPoint, index) => {
      const point = room.polygon[(index + 1) % length];
      const len = Math.hypot(point[0] - otherPoint[0], point[1] - otherPoint[1]) || 1;
      const direction = [(point[0] - otherPoint[0]) / len, (point[1] - otherPoint[1]) / len];
      const thick = byId.get(room.sides[index])!.thick;
      const [before, after] = [byId.get(room.sides[(index + length - 1) % length])!.thick, byId.get(room.sides[(index + 1) % length])!.thick];
      const xs = [otherPoint[0] - direction[0] * before, point[0] + direction[0] * after, otherPoint[0] + direction[1] * thick - direction[0] * before];
      const ys = [otherPoint[1] - direction[1] * before, point[1] + direction[1] * after, otherPoint[1] - direction[0] * thick - direction[1] * before];
      rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    });
  }

  return {
    xs: [...rects.flatMap((rect) => [rect[0], rect[2]]), ...polygons.flatMap((room) => room.polygon.map((point) => point[0]))],
    ys: [...rects.flatMap((rect) => [rect[1], rect[3]]), ...polygons.flatMap((room) => room.polygon.map((point) => point[1]))],
    has: (x, y) => rects.some((rect) => x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3]) || polygons.some((room) => inside(room.polygon, x, y)),
  };
}

const lines = (values: number[]): number[] => [...values].sort((left, right) => left - right).filter((value, index, all) => index === 0 || value - all[index - 1] > 0.6);

export function makeGrid(parts: { xs: number[]; ys: number[] }[], has: (x: number, y: number) => boolean): Grid {
  const xs = lines(parts.flatMap((part) => part.xs));
  const ys = lines(parts.flatMap((part) => part.ys));
  const cells = xs.slice(1).map((x, position) => ys.slice(1).map((y, index) => has((x + xs[position]) / 2, (y + ys[index]) / 2)));

  return { xs, ys, on: (column, row) => cells[column]?.[row] ?? false };
}

/** Rectangles without overlap that fill the grid. */
export function tiles(grid: Grid): Rect[] {
  const used = new Set<string>();
  const out: Rect[] = [];
  const free = (column: number, row: number): boolean => grid.on(column, row) && !used.has(`${column},${row}`);

  for (let col = 0; col < grid.xs.length - 1; col += 1) {
    for (let inner = 0; inner < grid.ys.length - 1; inner += 1) {
      if (free(col, inner)) {
        let bottom = inner;

        while (free(col, bottom + 1)) {
          bottom += 1;
        }

        let right = col;
        const column = (along: number): boolean => Array.from({ length: bottom - inner + 1 }, (_, index) => free(along, inner + index)).every(Boolean);

        while (column(right + 1)) {
          right += 1;
        }

        for (let along = col; along <= right; along += 1) {
          for (let row = inner; row <= bottom; row += 1) {
            used.add(`${along},${row}`);
          }
        }

        out.push([grid.xs[col], grid.ys[inner], grid.xs[right + 1], grid.ys[bottom + 1]]);
      }
    }
  }

  return out;
}

/** Rectangles that cannot grow without leaving the grid. The hips of a roof are the upper envelope of theirs. */
export function largestRects(grid: Grid, least = 60): Rect[] {
  const [columns, rows] = [grid.xs.length - 1, grid.ys.length - 1];

  if (columns < 1 || rows < 1) {
    return [];
  }

  const sum = Array.from({ length: columns + 1 }, () => new Array<number>(rows + 1).fill(0));

  for (let inner = 0; inner < columns; inner += 1) {
    for (let index = 0; index < rows; index += 1) {
      sum[inner + 1][index + 1] = sum[inner][index + 1] + sum[inner + 1][index] - sum[inner][index] + (grid.on(inner, index) ? 1 : 0);
    }
  }

  const full = (left: number, top: number, right: number, bottom: number): boolean => left >= 0 && top >= 0 && right <= columns && bottom <= rows && sum[right][bottom] - sum[left][bottom] - sum[right][top] + sum[left][top] === (right - left) * (bottom - top);
  const out: Rect[] = [];

  for (let left = 0; left < columns; left += 1) {
    for (let right = left + 1; right <= columns; right += 1) {
      for (let top = 0; top < rows; top += 1) {
        if (!full(left, top, right, top + 1) || full(left, top - 1, right, top + 1)) {
          continue;
        }

        let bottom = top + 1;

        while (full(left, top, right, bottom + 1)) {
          bottom += 1;
        }

        if (!full(left - 1, top, right, bottom) && !full(left, top, right + 1, bottom) && grid.xs[right] - grid.xs[left] >= least && grid.ys[bottom] - grid.ys[top] >= least) {
          out.push([grid.xs[left], grid.ys[top], grid.xs[right], grid.ys[bottom]]);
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
export function outline(grid: Grid): Edge[] {
  const out: Edge[] = [];
  const scan = (outerCount: number, steps: number, on: (column: number, row: number) => boolean, make: (column: number, from: number, to: number, side: number) => Edge): void => {
    for (let inner = 0; inner <= outerCount; inner += 1) {
      let start = 0;
      let kind = 0;

      for (let index = 0; index <= steps; index += 1) {
        const next = index < steps ? Number(on(inner, index)) - Number(on(inner - 1, index)) : 0;

        if (next !== kind) {
          if (kind !== 0) {
            out.push(make(inner, start, index, kind));
          }

          start = index;
          kind = next;
        }
      }
    }
  };
  const [columns, rows] = [grid.xs.length - 1, grid.ys.length - 1];
  scan(columns, rows, grid.on, (column, from, to, side) => ({ a: [grid.xs[column], grid.ys[from]], b: [grid.xs[column], grid.ys[to]], inward: [side, 0] }));
  scan(rows, columns, (row, column) => grid.on(column, row), (row, from, to, side) => ({ a: [grid.xs[from], grid.ys[row]], b: [grid.xs[to], grid.ys[row]], inward: [0, side] }));

  return out;
}

export type Vertex = [x: number, y: number, h: number];

const alongX = (rect: Rect, roof: Roof): boolean => (roof.ridge === 'auto' ? rect[2] - rect[0] >= rect[3] - rect[1] : roof.ridge === 'x');

/** Height of a pitched roof over a point, measured from the top of the walls. */
export function roofHeight(rects: Rect[], roof: Roof, x: number, y: number): number {
  const slope = roof.pitch / 100;
  const low = [Math.min(...rects.map((rect) => rect[0])), Math.min(...rects.map((rect) => rect[1]))];

  return Math.max(0, ...rects.filter((rect) => x >= rect[0] - 0.7 && x <= rect[2] + 0.7 && y >= rect[1] - 0.7 && y <= rect[3] + 0.7).map((rect) => {
    const dx = Math.min(x - rect[0], rect[2] - x);
    const dy = Math.min(y - rect[1], rect[3] - y);

    if (roof.kind === 'shed') {
      return slope * (roof.ridge === 'x' ? y - low[1] : x - low[0]);
    }

    return slope * (roof.kind === 'hip' ? Math.min(dx, dy) : alongX(rect, roof) ? dy : dx);
  }));
}

export function slopes(otherRect: Rect, rects: Rect[], roof: Roof): Vertex[][] {
  const slope = roof.pitch / 100;
  const overhang = roof.eave;
  const [x0, y0, x1, y1] = [otherRect[0] - overhang, otherRect[1] - overhang, otherRect[2] + overhang, otherRect[3] + overhang];

  if (roof.kind === 'shed') {
    const low = [Math.min(...rects.map((rect) => rect[0])), Math.min(...rects.map((rect) => rect[1]))];
    const corner = (x: number, y: number): Vertex => [x, y, slope * (roof.ridge === 'x' ? y - low[1] : x - low[0])];

    return [[corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)]];
  }

  const flat = roof.kind === 'hip' ? otherRect[2] - otherRect[0] >= otherRect[3] - otherRect[1] : alongX(otherRect, roof);
  // Worked out with the ridge along the first axis, then swapped if needed.
  const [a0, b0, a1, b1] = flat ? [x0, y0, x1, y1] : [y0, x0, y1, x1];
  const put = (along: number, across: number, height: number): Vertex => (flat ? [along, across, height] : [across, along, height]);
  const half = (b1 - b0) / 2;
  const mid = (b0 + b1) / 2;
  const [eave, top] = [-slope * overhang, slope * (half - overhang)];
  const cut = roof.kind === 'hip' ? half : 0;
  const [vertex, otherVertex] = [put(a0 + cut, mid, top), put(a1 - cut, mid, top)];
  const faces = [[put(a0, b0, eave), put(a1, b0, eave), otherVertex, vertex], [put(a1, b1, eave), put(a0, b1, eave), vertex, otherVertex]];

  if (cut > 0) {
    faces.push([put(a0, b1, eave), put(a0, b0, eave), vertex], [put(a1, b0, eave), put(a1, b1, eave), otherVertex]);
  }

  return faces;
}

/** Only straight angles can carry a pitched roof here. */
export const square = (doc: Pick<HouseDoc, 'walls'>): boolean => doc.walls.every((wall) => Math.abs(wall.x1 - wall.x2) < 0.5 || Math.abs(wall.y1 - wall.y2) < 0.5);

/** Plan rectangle taken by an item, for quarter turns. */
export function itemRect(item: Pick<Item, 'type' | 'x' | 'y' | 'turn'>): Rect {
  const kind = ITEMS[item.type];
  const [width, depth] = Math.round(item.turn / 90) % 2 === 0 ? [kind.w, kind.d] : [kind.d, kind.w];

  return [item.x - width / 2, item.y - depth / 2, item.x + width / 2, item.y + depth / 2];
}

/** Pushes something dropped close to a wall against it. Pictures also turn their back to it. */
export function lean<T extends Pick<Item, 'type' | 'x' | 'y' | 'turn'>>(item: T, walls: Wall[]): T {
  const next = { ...item };

  for (const wall of walls) {
    const len = wallLength(wall);

    if (len < 1) {
      continue;
    }

    const [at, off] = alongWall(wall, [next.x, next.y]);
    const side = off >= 0 ? 1 : -1;
    const [nx, ny] = [(-(wall.y2 - wall.y1) / len) * side, ((wall.x2 - wall.x1) / len) * side];
    const axis = Math.abs(nx) > 0.999 ? 0 : Math.abs(ny) > 0.999 ? 1 : -1;

    if (axis < 0 || at < 0 || at > len) {
      continue;
    }

    const picture = ITEMS[item.type].onWall === true;
    const turn = picture ? (Math.round((Math.atan2(-nx, ny) * 180) / Math.PI) + 360) % 360 : next.turn;
    const box = itemRect({ ...next, turn });
    const reach = axis === 0 ? (box[2] - box[0]) / 2 : (box[3] - box[1]) / 2;
    const gap = Math.abs(off) - wall.thick / 2 - reach;

    if (Math.abs(gap) < (picture ? 60 : 18)) {
      next.x -= nx * gap;
      next.y -= ny * gap;
      next.turn = turn;
    }
  }

  return next;
}

export const useOf = (face: Face): RoomUse | null => face.room?.use ?? null;
