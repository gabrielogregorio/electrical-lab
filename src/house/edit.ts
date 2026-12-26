import type { Look } from './look';
import { devicePoint, inGround, nextHouseId, offWall, wallLength, wallPoint, type Device, type HouseDoc, type Opening, type Wall } from './model';

export interface Spot {
  wall: Wall;
  at: number;
  side: 1 | -1;
  distance: number;
}

/** Closest wall to a point, and on which face the point is. */
export function nearestWall(walls: Wall[], x: number, y: number): Spot | null {
  let best: Spot | null = null;

  for (const wall of walls) {
    const len = wallLength(wall);

    if (len < 1) {
      continue;
    }

    const ux = (wall.x2 - wall.x1) / len;
    const uy = (wall.y2 - wall.y1) / len;
    const at = Math.min(Math.max((x - wall.x1) * ux + (y - wall.y1) * uy, 0), len);
    const distance = Math.hypot(wall.x1 + ux * at - x, wall.y1 + uy * at - y);

    if (!best || distance < best.distance) {
      best = { wall, at, side: ux * (y - wall.y1) - uy * (x - wall.x1) >= 0 ? 1 : -1, distance };
    }
  }

  return best;
}

export const snap = (v: number, step = 5): number => Math.round(v / step) * step;

/** Sticks to existing corners, then to right angles from the previous point, then to the 5 cm grid. */
export function snapCorner(doc: HouseDoc, x: number, y: number, reach: number, from?: [number, number]): [number, number] {
  for (const w of doc.walls) {
    for (const [a, b] of [[w.x1, w.y1], [w.x2, w.y2]]) {
      if (Math.hypot(a - x, b - y) < reach) {
        return [a, b];
      }
    }
  }

  let gx = snap(x);
  let gy = snap(y);

  if (from) {
    const angle = Math.abs(Math.atan2(y - from[1], x - from[0]));

    if (angle < 0.14 || angle > Math.PI - 0.14) {
      gy = from[1];
    } else if (Math.abs(angle - Math.PI / 2) < 0.14) {
      gx = from[0];
    }
  }

  // Ends exactly on the axis of a wall it meets, so rooms close.
  const hit = nearestWall(doc.walls, gx, gy);

  if (hit && hit.distance < reach) {
    const { wall, at } = hit;
    const len = wallLength(wall);

    return [Math.round(wall.x1 + ((wall.x2 - wall.x1) * at) / len), Math.round(wall.y1 + ((wall.y2 - wall.y1) * at) / len)];
  }

  return [gx, gy];
}

/** Keeps openings and wall points inside walls that got shorter. */
function refit(doc: HouseDoc): HouseDoc {
  const walls = new Map(doc.walls.map((w) => [w.id, wallLength(w)]));

  return {
    ...doc,
    openings: doc.openings.map((o) => {
      const len = walls.get(o.wall)!;
      const width = Math.min(o.width, Math.max(len - 10, 10));

      return { ...o, width, at: Math.min(Math.max(o.at, width / 2 + 5), Math.max(len - width / 2 - 5, width / 2 + 5)) };
    }),
    devices: doc.devices.map((d) => (offWall(d) ? d : { ...d, at: Math.min(Math.max(d.at, 5), Math.max(walls.get(d.wall)! - 5, 5)) })),
  };
}

/** Moves every wall end that sits on a corner. */
export function moveCorner(doc: HouseDoc, x: number, y: number, nx: number, ny: number): HouseDoc {
  const same = (a: number, b: number): boolean => Math.abs(a - x) < 0.5 && Math.abs(b - y) < 0.5;
  const walls = doc.walls.map((w) => ({ ...w, ...(same(w.x1, w.y1) ? { x1: nx, y1: ny } : {}), ...(same(w.x2, w.y2) ? { x2: nx, y2: ny } : {}) }));

  return walls.some((w) => wallLength(w) < 5) ? doc : refit({ ...doc, walls });
}

/** Pushes a wall sideways; neighbours stretch, including the ones that end in the middle of it. */
export function moveWall(doc: HouseDoc, id: string, dx: number, dy: number): HouseDoc {
  const w = doc.walls.find((q) => q.id === id);

  if (!w) {
    return doc;
  }

  const len = wallLength(w);
  const nx = -(w.y2 - w.y1) / len;
  const ny = (w.x2 - w.x1) / len;
  const push = snap(dx * nx + dy * ny);
  const [mx, my] = [Math.round(nx * push), Math.round(ny * push)];
  const touches = (x: number, y: number): boolean => (nearestWall([w], x, y)?.distance ?? 1) < 0.5;
  const walls = doc.walls.map((q) => {
    if (q.id === id) {
      return { ...q, x1: q.x1 + mx, y1: q.y1 + my, x2: q.x2 + mx, y2: q.y2 + my };
    }

    const a = touches(q.x1, q.y1);
    const b = touches(q.x2, q.y2);

    return { ...q, x1: q.x1 + (a ? mx : 0), y1: q.y1 + (a ? my : 0), x2: q.x2 + (b ? mx : 0), y2: q.y2 + (b ? my : 0) };
  });

  return walls.some((q) => wallLength(q) < 5) ? doc : refit({ ...doc, walls });
}

export function addWall(doc: HouseDoc, x1: number, y1: number, x2: number, y2: number, thick = 15): HouseDoc {
  if (Math.hypot(x2 - x1, y2 - y1) < 5) {
    return doc;
  }

  return { ...doc, walls: [...doc.walls, { id: nextHouseId(doc, 'P'), x1, y1, x2, y2, thick, structural: false, floor: 0 }] };
}

export const OPENING_SIZES: Record<Opening['kind'], Pick<Opening, 'width' | 'height' | 'sill'>> = {
  door: { width: 80, height: 210, sill: 0 },
  window: { width: 120, height: 120, sill: 100 },
  gap: { width: 100, height: 210, sill: 0 },
};

export function placeOpening(doc: HouseDoc, o: Opening, x: number, y: number): Opening | null {
  const s = nearestWall(doc.walls, x, y);

  if (!s || s.distance > 60 || wallLength(s.wall) < o.width + 10) {
    return null;
  }

  return { ...o, wall: s.wall.id, at: snap(Math.min(Math.max(s.at, o.width / 2 + 5), wallLength(s.wall) - o.width / 2 - 5)) };
}

export function placeDevice(doc: HouseDoc, d: Device, x: number, y: number): Device | null {
  if (offWall(d)) {
    return { ...d, x: snap(x), y: snap(y), height: inGround(d) ? 0 : doc.settings.ceiling };
  }

  const s = nearestWall(doc.walls, x, y);

  return s && s.distance < 80 ? { ...d, wall: s.wall.id, at: snap(Math.min(Math.max(s.at, 5), wallLength(s.wall) - 5)), side: s.side } : null;
}

/** Forgets the paint of walls and rooms that are gone, so a new one with the same name starts clean. */
function tidyLook(look: Look, walls: Set<string>, gone: Set<string>): Look {
  const keep = ([key]: [string, unknown]): boolean => {
    const [wall, , room] = key.split('|');

    return walls.has(wall) && !gone.has(room);
  };

  return { ...look, walls: Object.fromEntries(Object.entries(look.walls).filter(keep)), floors: Object.fromEntries(Object.entries(look.floors).filter(([room]) => !gone.has(room))) };
}

/** Points whose chosen source is gone: a path goes back to automatic, a splice loses its power. */
export function orphaned(d: Device, gone: (id: string) => boolean): Device {
  return d.from && gone(d.from) ? { ...d, from: '', feed: d.feed === 'splice' ? 'off' : d.feed === 'path' ? 'auto' : d.feed } : d;
}

export function removeItems(doc: HouseDoc, ids: Set<string>): HouseDoc {
  const walls = doc.walls.filter((w) => !ids.has(w.id));
  const left = new Set(walls.map((w) => w.id));
  const stays = (d: Device): boolean => !ids.has(d.id) && (offWall(d) || left.has(d.wall));
  const gone = new Set(doc.devices.filter((d) => !stays(d)).map((d) => d.id));

  return {
    ...doc,
    walls,
    look: tidyLook(doc.look, left, ids),
    openings: doc.openings.filter((o) => !ids.has(o.id) && left.has(o.wall)),
    rooms: doc.rooms.filter((r) => !ids.has(r.id)),
    items: doc.items.filter((i) => !ids.has(i.id)).map((i) => (gone.has(i.plug) ? { ...i, plug: '' } : i)),
    devices: doc.devices.filter(stays).map((d) => orphaned({ ...d, controls: d.controls.filter((c) => !gone.has(c)) }, (id) => gone.has(id))),
  };
}

/** Moves everything picked at once. Walls left behind stretch to stay joined. */
export function moveMany(doc: HouseDoc, ids: Set<string>, dx: number, dy: number): HouseDoc {
  const picked = doc.walls.filter((w) => ids.has(w.id));
  const pulled = (x: number, y: number): boolean => picked.some((w) => (nearestWall([w], x, y)?.distance ?? 1) < 0.5);
  const walls = doc.walls.map((w) => {
    const a = ids.has(w.id) || pulled(w.x1, w.y1);
    const b = ids.has(w.id) || pulled(w.x2, w.y2);

    return a || b ? { ...w, x1: w.x1 + (a ? dx : 0), y1: w.y1 + (a ? dy : 0), x2: w.x2 + (b ? dx : 0), y2: w.y2 + (b ? dy : 0) } : w;
  });

  if (walls.some((w) => wallLength(w) < 5)) {
    return doc;
  }

  const shift = <T extends { id: string; x: number; y: number }>(q: T): T => (ids.has(q.id) ? { ...q, x: q.x + dx, y: q.y + dy } : q);
  const next = { ...doc, walls, items: doc.items.map(shift), rooms: doc.rooms.map(shift) };
  const wallOf = new Map(doc.walls.map((w) => [w.id, w]));

  return refit({
    ...next,
    devices: doc.devices.map((d) => {
      if (offWall(d)) {
        return shift(d);
      }

      if (!ids.has(d.id) || ids.has(d.wall)) {
        return d;
      }

      const [x, y] = devicePoint(doc, d, 3);

      return placeDevice(next, d, x + dx, y + dy) ?? d;
    }),
    openings: doc.openings.map((o) => {
      if (!ids.has(o.id) || ids.has(o.wall)) {
        return o;
      }

      const [x, y] = wallPoint(wallOf.get(o.wall)!, o.at);

      return placeOpening(next, o, x + dx, y + dy) ?? o;
    }),
  });
}

/** Copies what is picked, with everything fixed to the copied walls. The board stays single. */
export function duplicate(doc: HouseDoc, ids: Set<string>, dx = 50, dy = 50): { doc: HouseDoc; ids: Set<string> } {
  let next = doc;
  const names = new Map<string, string>();
  const made = (id: string, prefix: string): string => {
    const fresh = nextHouseId(next, prefix);
    names.set(id, fresh);

    return fresh;
  };
  const prefix = (id: string): string => id.replace(/\d+$/, '');

  for (const w of doc.walls.filter((q) => ids.has(q.id))) {
    next = { ...next, walls: [...next.walls, { ...w, id: made(w.id, prefix(w.id)), x1: w.x1 + dx, y1: w.y1 + dy, x2: w.x2 + dx, y2: w.y2 + dy }] };
  }

  for (const r of doc.rooms.filter((q) => ids.has(q.id))) {
    next = { ...next, rooms: [...next.rooms, { ...r, id: made(r.id, prefix(r.id)), x: r.x + dx, y: r.y + dy }] };
  }

  const along = <T extends { id: string; wall: string; at: number }>(q: T): T => {
    const wall = names.get(q.wall);
    const len = wallLength(doc.walls.find((w) => w.id === q.wall)!);

    return { ...q, wall: wall ?? q.wall, at: wall ? q.at : q.at + dx + 5 <= len ? q.at + dx : Math.max(q.at - dx, 5) };
  };

  for (const o of doc.openings.filter((q) => ids.has(q.id) || names.has(q.wall))) {
    next = { ...next, openings: [...next.openings, { ...along(o), id: made(o.id, prefix(o.id)) }] };
  }

  for (const d of doc.devices.filter((q) => q.kind !== 'board' && (ids.has(q.id) || (!offWall(q) && names.has(q.wall))))) {
    const copy = offWall(d) ? { ...d, x: d.x + dx, y: d.y + dy } : along(d);
    next = { ...next, devices: [...next.devices, { ...copy, id: made(d.id, prefix(d.id)) }] };
  }

  for (const i of doc.items.filter((q) => ids.has(q.id))) {
    next = { ...next, items: [...next.items, { ...i, id: made(i.id, prefix(i.id)), x: i.x + dx, y: i.y + dy }] };
  }

  // Links between copied things point to the copies.
  const copies = new Set(names.values());

  return {
    ids: copies,
    doc: refit({
      ...next,
      devices: next.devices.map((d) => (copies.has(d.id) ? { ...d, from: names.get(d.from) ?? d.from, controls: d.controls.flatMap((c) => names.get(c) ?? []) } : d)),
      items: next.items.map((i) => (copies.has(i.id) ? { ...i, plug: names.get(i.plug) ?? i.plug } : i)),
    }),
  };
}

/** Sets length and direction of a wall, holding its start. Corners shared with others go along. */
export function reshapeWall(doc: HouseDoc, id: string, length: number, degrees: number): HouseDoc {
  const w = doc.walls.find((q) => q.id === id);

  if (!w) {
    return doc;
  }

  const rad = (degrees * Math.PI) / 180;

  return moveCorner(doc, w.x2, w.y2, Math.round((w.x1 + Math.cos(rad) * length) * 10) / 10, Math.round((w.y1 + Math.sin(rad) * length) * 10) / 10);
}

/** Cuts a wall in two near its middle, away from doors, windows and points. */
export function splitWall(doc: HouseDoc, id: string): HouseDoc {
  const w = doc.walls.find((q) => q.id === id);

  if (!w || wallLength(w) < 40) {
    return doc;
  }

  const len = wallLength(w);
  const holes = doc.openings.filter((o) => o.wall === id);
  const free = (at: number): boolean => at > 15 && at < len - 15 && holes.every((o) => Math.abs(o.at - at) >= o.width / 2 + 5) && doc.devices.every((d) => d.wall !== id || Math.abs(d.at - at) >= 8);
  const steps = Array.from({ length: Math.ceil(len / 2) }, (_, k) => [len / 2 + k, len / 2 - k]).flat();
  const at = steps.find(free);

  if (at === undefined) {
    return doc;
  }

  const [x, y] = wallPoint(w, at).map(Math.round);
  const fresh = nextHouseId(doc, 'P');
  const cut = Math.hypot(x - w.x1, y - w.y1);
  const over = <T extends { wall: string; at: number }>(q: T): T => (q.wall === id && q.at > cut ? { ...q, wall: fresh, at: q.at - cut } : q);
  const paint = Object.fromEntries(Object.entries(doc.look.walls).filter(([key]) => key.startsWith(`${id}|`)).map(([key, v]) => [fresh + key.slice(id.length), v]));

  return refit({ ...doc, walls: doc.walls.flatMap((q) => (q === w ? [{ ...w, x2: x, y2: y }, { ...w, id: fresh, x1: x, y1: y }] : [q])), openings: doc.openings.map(over), devices: doc.devices.map((d) => (offWall(d) ? d : over(d))), look: { ...doc.look, walls: { ...doc.look.walls, ...paint } } });
}

/** Moves an outlet between wall, ceiling and floor, staying as close as it can. */
export function setPlace(doc: HouseDoc, d: Device, place: Device['place'], height = 30): Device {
  const [x, y] = devicePoint(doc, d, 25);

  if (place !== 'wall') {
    return { ...d, place, wall: '', x: Math.round(x), y: Math.round(y), height: place === 'floor' ? 0 : doc.settings.ceiling };
  }

  if (!offWall(d)) {
    return { ...d, height };
  }

  const s = nearestWall(doc.walls.filter((w) => w.floor === d.floor), x, y);

  return s ? { ...d, place, wall: s.wall.id, side: s.side, at: Math.min(Math.max(Math.round(s.at), 5), Math.max(wallLength(s.wall) - 5, 5)), height } : d;
}
