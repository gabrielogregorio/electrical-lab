import { tr } from '../i18n';
import type { HouseDoc, RoomTag, RoomUse, Wall } from './model';

export type Point = [number, number];

export interface Room {
  id: string;
  name: string;
  use: RoomUse;
  tag?: RoomTag;
  floor: number;
  /** Inner faces of the walls. */
  polygon: Point[];
  /** Wall behind each side: side k goes from vertex k to k + 1. */
  sides: string[];
  /** m² and m. */
  area: number;
  perimeter: number;
  center: Point;
}

interface Edge {
  a: number;
  b: number;
  wall: Wall;
}

const near = (from: number, to: number): boolean => Math.abs(from - to) < 0.5;

export function signedArea(points: Point[]): number {
  return points.reduce((total, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];

    return total + x * nextY - nextX * y;
  }, 0) / 2;
}

export function inside(points: Point[], x: number, y: number): boolean {
  let hit = false;

  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    if (points[index][1] > y !== points[previous][1] > y && x < ((points[previous][0] - points[index][0]) * (y - points[index][1])) / (points[previous][1] - points[index][1]) + points[index][0]) {
      hit = !hit;
    }
  }

  return hit;
}

/** Splits the walls where they meet or cross. */
function planarGraph(walls: Wall[]): { nodes: Point[]; edges: Edge[] } {
  const nodes: Point[] = [];
  const node = (x: number, y: number): number => {
    const side = nodes.findIndex((point) => near(point[0], x) && near(point[1], y));

    if (side >= 0) {
      return side;
    }

    nodes.push([x, y]);

    return nodes.length - 1;
  };
  const edges: Edge[] = [];
  const seen = new Set<string>();

  for (const otherWall of walls) {
    const dx = otherWall.x2 - otherWall.x1;
    const dy = otherWall.y2 - otherWall.y1;
    const len = Math.hypot(dx, dy);

    if (len < 1) {
      continue;
    }

    const cuts = [0, 1];

    for (const wall of walls) {
      if (wall === otherWall) {
        continue;
      }

      const ex = wall.x2 - wall.x1;
      const ey = wall.y2 - wall.y1;
      const det = dx * ey - dy * ex;
      const slack = 1 / len;

      if (Math.abs(det) > 1e-6) {
        const share = ((wall.x1 - otherWall.x1) * ey - (wall.y1 - otherWall.y1) * ex) / det;
        const other = ((wall.x1 - otherWall.x1) * dy - (wall.y1 - otherWall.y1) * dx) / det;
        const reach = 1 / Math.hypot(ex, ey);

        if (share > -slack && share < 1 + slack && other > -reach && other < 1 + reach) {
          cuts.push(Math.min(Math.max(share, 0), 1));
        }
      } else {
        for (const [px, py] of [[wall.x1, wall.y1], [wall.x2, wall.y2]]) {
          const share = ((px - otherWall.x1) * dx + (py - otherWall.y1) * dy) / (len * len);

          if (share > 0 && share < 1 && Math.hypot(otherWall.x1 + share * dx - px, otherWall.y1 + share * dy - py) < 1) {
            cuts.push(share);
          }
        }
      }
    }

    const ids = cuts.sort((left, right) => left - right).map((share) => node(otherWall.x1 + share * dx, otherWall.y1 + share * dy));

    for (let index = 1; index < ids.length; index += 1) {
      const key = `${Math.min(ids[index - 1], ids[index])}-${Math.max(ids[index - 1], ids[index])}`;

      if (ids[index] !== ids[index - 1] && !seen.has(key)) {
        seen.add(key);
        edges.push({ a: ids[index - 1], b: ids[index], wall: otherWall });
      }
    }
  }

  return { nodes, edges };
}

/** Closed regions between walls, found by walking the faces of the planar graph. */
export function detectRooms(doc: Pick<HouseDoc, 'walls' | 'rooms'>): Room[] {
  const { nodes, edges: all } = planarGraph(doc.walls);
  let edges = all;

  // A wall that ends in mid-air does not enclose anything.
  for (;;) {
    const degree = new Map<number, number>();
    edges.forEach((edge) => [edge.a, edge.b].forEach((end) => degree.set(end, (degree.get(end) ?? 0) + 1)));
    const kept = edges.filter((edge) => degree.get(edge.a)! > 1 && degree.get(edge.b)! > 1);

    if (kept.length === edges.length) {
      break;
    }

    edges = kept;
  }

  const out = new Map<number, { to: number; angle: number; wall: Wall }[]>();
  const link = (from: number, to: number, wall: Wall): void => {
    const list = out.get(from) ?? [];
    list.push({ to, angle: Math.atan2(nodes[to][1] - nodes[from][1], nodes[to][0] - nodes[from][0]), wall });
    out.set(from, list);
  };
  edges.forEach((edge) => {
    link(edge.a, edge.b, edge.wall);
    link(edge.b, edge.a, edge.wall);
  });
  out.forEach((step) => step.sort((left, right) => left.angle - right.angle));
  const used = new Set<string>();
  const rooms: Room[] = [];

  for (const [start, list] of out) {
    for (const first of list) {
      if (used.has(`${start}>${first.to}`)) {
        continue;
      }

      const loop: { at: number; wall: Wall }[] = [];
      let from = start;
      let step = first;

      while (!used.has(`${from}>${step.to}`)) {
        used.add(`${from}>${step.to}`);
        loop.push({ at: from, wall: step.wall });
        const around = out.get(step.to)!;
        const back = around.findIndex((exit) => exit.to === from);
        from = step.to;
        step = around[(back - 1 + around.length) % around.length];
      }

      const points = loop.map((hop) => nodes[hop.at]);

      if (signedArea(points) > 100) {
        rooms.push(makeRoom(points, loop.map((hop) => hop.wall), doc.rooms, rooms.length));
      }
    }
  }

  return rooms;
}

function makeRoom(points: Point[], walls: Wall[], tags: RoomTag[], index: number): Room {
  // Collinear runs become one side, but a side remembers only its first wall; devices find walls by geometry anyway.
  const length = points.length;
  const inner: Point[] = [];
  const sides: string[] = [];
  const line = (side: number): { p: Point; d: Point } => {
    const point = points[side];
    const otherPoint = points[(side + 1) % length];
    const len = Math.hypot(otherPoint[0] - point[0], otherPoint[1] - point[1]);
    const direction: Point = [(otherPoint[0] - point[0]) / len, (otherPoint[1] - point[1]) / len];
    const offset = walls[side].thick / 2;

    return { p: [point[0] - direction[1] * offset, point[1] + direction[0] * offset], d: direction };
  };

  for (let side = 0; side < length; side += 1) {
    const before = line((side + length - 1) % length);
    const now = line(side);
    const det = before.d[0] * now.d[1] - before.d[1] * now.d[0];

    if (Math.abs(det) < 1e-6) {
      inner.push(now.p);
    } else {
      const share = ((now.p[0] - before.p[0]) * now.d[1] - (now.p[1] - before.p[1]) * now.d[0]) / det;
      inner.push([before.p[0] + before.d[0] * share, before.p[1] + before.d[1] * share]);
    }

    sides.push(walls[side].id);
  }

  const tag = tags.find((otherTag) => inside(points, otherTag.x, otherTag.y));
  const area = Math.max(signedArea(inner), 0) / 1e4;
  const perimeter = inner.reduce((total, point, position) => total + Math.hypot(inner[(position + 1) % length][0] - point[0], inner[(position + 1) % length][1] - point[1]), 0) / 100;

  return { id: tag?.id ?? `unnamed-${index + 1}`, name: tag?.name ?? tr('Unnamed'), use: tag?.use ?? 'other', tag, floor: 0, polygon: inner, sides, area, perimeter, center: innerPoint(inner) };
}

/** Centroid when it falls inside; otherwise the inner grid point farthest from the walls. */
export function innerPoint(points: Point[]): Point {
  const area = signedArea(points);
  let cx = 0;
  let cy = 0;
  points.forEach(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    const cross = x * nextY - nextX * y;
    cx += (x + nextX) * cross;
    cy += (y + nextY) * cross;
  });
  const otherPoint: Point = [cx / (6 * area), cy / (6 * area)];

  if (inside(points, otherPoint[0], otherPoint[1])) {
    return otherPoint;
  }

  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  let best: Point = points[0];
  let far = -1;

  for (let step = 1; step < 24; step += 1) {
    for (let inner = 1; inner < 24; inner += 1) {
      const x = Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * step) / 24;
      const y = Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * inner) / 24;

      if (inside(points, x, y)) {
        const distance = Math.min(...points.map((point, index) => segmentDistance(x, y, point, points[(index + 1) % points.length])));

        if (distance > far) {
          far = distance;
          best = [x, y];
        }
      }
    }
  }

  return best;
}

export function segmentDistance(x: number, y: number, firstPoint: Point, secondPoint: Point): number {
  const dx = secondPoint[0] - firstPoint[0];
  const dy = secondPoint[1] - firstPoint[1];
  const share = Math.min(Math.max(((x - firstPoint[0]) * dx + (y - firstPoint[1]) * dy) / (dx * dx + dy * dy || 1), 0), 1);

  return Math.hypot(firstPoint[0] + share * dx - x, firstPoint[1] + share * dy - y);
}
