import { wallLength, type HouseDoc, type Wall } from './model';

export interface Bay {
  /** Along the wall, cm from its start, between the faces a person can touch. */
  from: number;
  to: number;
}

/** Free stretches of one face of a wall, between the walls that meet it on that side. */
export function wallBays(doc: HouseDoc, wall: Wall, side: 1 | -1): Bay[] {
  const len = wallLength(wall);
  const ux = (wall.x2 - wall.x1) / len;
  const uy = (wall.y2 - wall.y1) / len;
  const local = (x: number, y: number): [number, number] => [(x - wall.x1) * ux + (y - wall.y1) * uy, (-(x - wall.x1) * uy + (y - wall.y1) * ux) * side];
  const blocks: Bay[] = [];

  for (const q of doc.walls) {
    if (q === wall) {
      continue;
    }

    const [a, b] = [local(q.x1, q.y1), local(q.x2, q.y2)];
    const [near, far] = a[1] < b[1] ? [a, b] : [b, a];
    const rise = far[1] - near[1];

    // Has to reach the face and go on into the room.
    if (rise < 1 || near[1] > wall.thick / 2 + 1 || far[1] < wall.thick / 2 + 1) {
      continue;
    }

    const at = near[0] + ((far[0] - near[0]) * (wall.thick / 2 - near[1])) / rise;
    const half = (q.thick / 2) * (wallLength(q) / rise);

    if (at + half > 0 && at - half < len) {
      blocks.push({ from: at - half, to: at + half });
    }
  }

  blocks.sort((a, b) => a.from - b.from);
  const bays: Bay[] = [];
  let at = 0;

  for (const b of blocks) {
    if (b.from > at + 1) {
      bays.push({ from: at, to: b.from });
    }

    at = Math.max(at, b.to);
  }

  if (len > at + 1) {
    bays.push({ from: at, to: len });
  }

  return bays;
}
