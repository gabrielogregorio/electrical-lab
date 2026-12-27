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

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;

export function signedArea(p: Point[]): number {
  return p.reduce((s, [x, y], k) => {
    const [u, v] = p[(k + 1) % p.length];

    return s + x * v - u * y;
  }, 0) / 2;
}

export function inside(p: Point[], x: number, y: number): boolean {
  let hit = false;

  for (let i = 0, j = p.length - 1; i < p.length; j = i, i += 1) {
    if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) {
      hit = !hit;
    }
  }

  return hit;
}

/** Splits the walls where they meet or cross. */
function planarGraph(walls: Wall[]): { nodes: Point[]; edges: Edge[] } {
  const nodes: Point[] = [];
  const node = (x: number, y: number): number => {
    const k = nodes.findIndex((n) => near(n[0], x) && near(n[1], y));

    if (k >= 0) {
      return k;
    }

    nodes.push([x, y]);

    return nodes.length - 1;
  };
  const edges: Edge[] = [];
  const seen = new Set<string>();

  for (const w of walls) {
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const len = Math.hypot(dx, dy);

    if (len < 1) {
      continue;
    }

    const cuts = [0, 1];

    for (const o of walls) {
      if (o === w) {
        continue;
      }

      const ex = o.x2 - o.x1;
      const ey = o.y2 - o.y1;
      const det = dx * ey - dy * ex;
      const slack = 1 / len;

      if (Math.abs(det) > 1e-6) {
        const t = ((o.x1 - w.x1) * ey - (o.y1 - w.y1) * ex) / det;
        const u = ((o.x1 - w.x1) * dy - (o.y1 - w.y1) * dx) / det;
        const reach = 1 / Math.hypot(ex, ey);

        if (t > -slack && t < 1 + slack && u > -reach && u < 1 + reach) {
          cuts.push(Math.min(Math.max(t, 0), 1));
        }
      } else {
        for (const [px, py] of [[o.x1, o.y1], [o.x2, o.y2]]) {
          const t = ((px - w.x1) * dx + (py - w.y1) * dy) / (len * len);

          if (t > 0 && t < 1 && Math.hypot(w.x1 + t * dx - px, w.y1 + t * dy - py) < 1) {
            cuts.push(t);
          }
        }
      }
    }

    const ids = cuts.sort((a, b) => a - b).map((t) => node(w.x1 + t * dx, w.y1 + t * dy));

    for (let k = 1; k < ids.length; k += 1) {
      const key = `${Math.min(ids[k - 1], ids[k])}-${Math.max(ids[k - 1], ids[k])}`;

      if (ids[k] !== ids[k - 1] && !seen.has(key)) {
        seen.add(key);
        edges.push({ a: ids[k - 1], b: ids[k], wall: w });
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
    edges.forEach((e) => [e.a, e.b].forEach((n) => degree.set(n, (degree.get(n) ?? 0) + 1)));
    const kept = edges.filter((e) => degree.get(e.a)! > 1 && degree.get(e.b)! > 1);

    if (kept.length === edges.length) {
      break;
    }

    edges = kept;
  }

  const out = new Map<number, { to: number; angle: number; wall: Wall }[]>();
  const link = (a: number, b: number, wall: Wall): void => {
    const list = out.get(a) ?? [];
    list.push({ to: b, angle: Math.atan2(nodes[b][1] - nodes[a][1], nodes[b][0] - nodes[a][0]), wall });
    out.set(a, list);
  };
  edges.forEach((e) => {
    link(e.a, e.b, e.wall);
    link(e.b, e.a, e.wall);
  });
  out.forEach((l) => l.sort((p, q) => p.angle - q.angle));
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
        const back = around.findIndex((e) => e.to === from);
        from = step.to;
        step = around[(back - 1 + around.length) % around.length];
      }

      const points = loop.map((l) => nodes[l.at]);

      if (signedArea(points) > 100) {
        rooms.push(makeRoom(points, loop.map((l) => l.wall), doc.rooms, rooms.length));
      }
    }
  }

  return rooms;
}

function makeRoom(points: Point[], walls: Wall[], tags: RoomTag[], index: number): Room {
  // Collinear runs become one side, but a side remembers only its first wall; devices find walls by geometry anyway.
  const n = points.length;
  const inner: Point[] = [];
  const sides: string[] = [];
  const line = (k: number): { p: Point; d: Point } => {
    const a = points[k];
    const b = points[(k + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const t = walls[k].thick / 2;

    return { p: [a[0] - d[1] * t, a[1] + d[0] * t], d };
  };

  for (let k = 0; k < n; k += 1) {
    const before = line((k + n - 1) % n);
    const now = line(k);
    const det = before.d[0] * now.d[1] - before.d[1] * now.d[0];

    if (Math.abs(det) < 1e-6) {
      inner.push(now.p);
    } else {
      const t = ((now.p[0] - before.p[0]) * now.d[1] - (now.p[1] - before.p[1]) * now.d[0]) / det;
      inner.push([before.p[0] + before.d[0] * t, before.p[1] + before.d[1] * t]);
    }

    sides.push(walls[k].id);
  }

  const tag = tags.find((t) => inside(points, t.x, t.y));
  const area = Math.max(signedArea(inner), 0) / 1e4;
  const perimeter = inner.reduce((s, p, k) => s + Math.hypot(inner[(k + 1) % n][0] - p[0], inner[(k + 1) % n][1] - p[1]), 0) / 100;

  return { id: tag?.id ?? `unnamed-${index + 1}`, name: tag?.name ?? tr('Unnamed'), use: tag?.use ?? 'other', tag, floor: 0, polygon: inner, sides, area, perimeter, center: innerPoint(inner) };
}

/** Centroid when it falls inside; otherwise the inner grid point farthest from the walls. */
export function innerPoint(p: Point[]): Point {
  const a = signedArea(p);
  let cx = 0;
  let cy = 0;
  p.forEach(([x, y], k) => {
    const [u, v] = p[(k + 1) % p.length];
    const f = x * v - u * y;
    cx += (x + u) * f;
    cy += (y + v) * f;
  });
  const c: Point = [cx / (6 * a), cy / (6 * a)];

  if (inside(p, c[0], c[1])) {
    return c;
  }

  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  let best: Point = p[0];
  let far = -1;

  for (let i = 1; i < 24; i += 1) {
    for (let j = 1; j < 24; j += 1) {
      const x = Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 24;
      const y = Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 24;

      if (inside(p, x, y)) {
        const d = Math.min(...p.map((q, k) => segmentDistance(x, y, q, p[(k + 1) % p.length])));

        if (d > far) {
          far = d;
          best = [x, y];
        }
      }
    }
  }

  return best;
}

export function segmentDistance(x: number, y: number, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.min(Math.max(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0), 1);

  return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
}
