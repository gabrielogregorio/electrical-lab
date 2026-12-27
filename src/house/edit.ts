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

export const snap = (value: number, step = 5): number => Math.round(value / step) * step;

/** Sticks to existing corners, then to right angles from the previous point, then to the 5 cm grid. */
export function snapCorner(doc: HouseDoc, x: number, y: number, reach: number, from?: [number, number]): [number, number] {
  for (const wall of doc.walls) {
    for (const [cornerX, cornerY] of [[wall.x1, wall.y1], [wall.x2, wall.y2]]) {
      if (Math.hypot(cornerX - x, cornerY - y) < reach) {
        return [cornerX, cornerY];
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
  const walls = new Map(doc.walls.map((wall) => [wall.id, wallLength(wall)]));

  return {
    ...doc,
    openings: doc.openings.map((opening) => {
      const len = walls.get(opening.wall)!;
      const width = Math.min(opening.width, Math.max(len - 10, 10));

      return { ...opening, width, at: Math.min(Math.max(opening.at, width / 2 + 5), Math.max(len - width / 2 - 5, width / 2 + 5)) };
    }),
    devices: doc.devices.map((device) => (offWall(device) ? device : { ...device, at: Math.min(Math.max(device.at, 5), Math.max(walls.get(device.wall)! - 5, 5)) })),
  };
}

export function moveCorner(doc: HouseDoc, x: number, y: number, nx: number, ny: number): HouseDoc {
  const same = (cornerX: number, cornerY: number): boolean => Math.abs(cornerX - x) < 0.5 && Math.abs(cornerY - y) < 0.5;
  const walls = doc.walls.map((wall) => ({ ...wall, ...(same(wall.x1, wall.y1) ? { x1: nx, y1: ny } : {}), ...(same(wall.x2, wall.y2) ? { x2: nx, y2: ny } : {}) }));

  return walls.some((wall) => wallLength(wall) < 5) ? doc : refit({ ...doc, walls });
}

/** Pushes a wall sideways; neighbours stretch, including the ones that end in the middle of it. */
export function moveWall(doc: HouseDoc, id: string, dx: number, dy: number): HouseDoc {
  const otherWall = doc.walls.find((wall) => wall.id === id);

  if (!otherWall) {
    return doc;
  }

  const len = wallLength(otherWall);
  const nx = -(otherWall.y2 - otherWall.y1) / len;
  const ny = (otherWall.x2 - otherWall.x1) / len;
  const push = snap(dx * nx + dy * ny);
  const [mx, my] = [Math.round(nx * push), Math.round(ny * push)];
  const touches = (x: number, y: number): boolean => (nearestWall([otherWall], x, y)?.distance ?? 1) < 0.5;
  const walls = doc.walls.map((wall) => {
    if (wall.id === id) {
      return { ...wall, x1: wall.x1 + mx, y1: wall.y1 + my, x2: wall.x2 + mx, y2: wall.y2 + my };
    }

    const cornerX = touches(wall.x1, wall.y1);
    const cornerY = touches(wall.x2, wall.y2);

    return { ...wall, x1: wall.x1 + (cornerX ? mx : 0), y1: wall.y1 + (cornerX ? my : 0), x2: wall.x2 + (cornerY ? mx : 0), y2: wall.y2 + (cornerY ? my : 0) };
  });

  return walls.some((wall) => wallLength(wall) < 5) ? doc : refit({ ...doc, walls });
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

export function placeOpening(doc: HouseDoc, opening: Opening, x: number, y: number): Opening | null {
  const spot = nearestWall(doc.walls, x, y);

  if (!spot || spot.distance > 60 || wallLength(spot.wall) < opening.width + 10) {
    return null;
  }

  return { ...opening, wall: spot.wall.id, at: snap(Math.min(Math.max(spot.at, opening.width / 2 + 5), wallLength(spot.wall) - opening.width / 2 - 5)) };
}

export function placeDevice(doc: HouseDoc, device: Device, x: number, y: number): Device | null {
  if (offWall(device)) {
    return { ...device, x: snap(x), y: snap(y), height: inGround(device) ? 0 : doc.settings.ceiling };
  }

  const spot = nearestWall(doc.walls, x, y);

  return spot && spot.distance < 80 ? { ...device, wall: spot.wall.id, at: snap(Math.min(Math.max(spot.at, 5), wallLength(spot.wall) - 5)), side: spot.side } : null;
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
export function orphaned(device: Device, gone: (id: string) => boolean): Device {
  return device.from && gone(device.from) ? { ...device, from: '', feed: device.feed === 'splice' ? 'off' : device.feed === 'path' ? 'auto' : device.feed } : device;
}

export function removeItems(doc: HouseDoc, ids: Set<string>): HouseDoc {
  const walls = doc.walls.filter((wall) => !ids.has(wall.id));
  const left = new Set(walls.map((wall) => wall.id));
  const stays = (device: Device): boolean => !ids.has(device.id) && (offWall(device) || left.has(device.wall));
  const gone = new Set(doc.devices.filter((device) => !stays(device)).map((device) => device.id));

  return {
    ...doc,
    walls,
    look: tidyLook(doc.look, left, ids),
    openings: doc.openings.filter((opening) => !ids.has(opening.id) && left.has(opening.wall)),
    rooms: doc.rooms.filter((tag) => !ids.has(tag.id)),
    items: doc.items.filter((item) => !ids.has(item.id)).map((item) => (gone.has(item.plug) ? { ...item, plug: '' } : item)),
    devices: doc.devices.filter(stays).map((device) => orphaned({ ...device, controls: device.controls.filter((control) => !gone.has(control)) }, (id) => gone.has(id))),
  };
}

export function moveMany(doc: HouseDoc, ids: Set<string>, dx: number, dy: number): HouseDoc {
  const picked = doc.walls.filter((wall) => ids.has(wall.id));
  const pulled = (x: number, y: number): boolean => picked.some((wall) => (nearestWall([wall], x, y)?.distance ?? 1) < 0.5);
  const walls = doc.walls.map((wall) => {
    const cornerX = ids.has(wall.id) || pulled(wall.x1, wall.y1);
    const cornerY = ids.has(wall.id) || pulled(wall.x2, wall.y2);

    return cornerX || cornerY ? { ...wall, x1: wall.x1 + (cornerX ? dx : 0), y1: wall.y1 + (cornerX ? dy : 0), x2: wall.x2 + (cornerY ? dx : 0), y2: wall.y2 + (cornerY ? dy : 0) } : wall;
  });

  if (walls.some((wall) => wallLength(wall) < 5)) {
    return doc;
  }

  const shift = <T extends { id: string; x: number; y: number }>(entity: T): T => (ids.has(entity.id) ? { ...entity, x: entity.x + dx, y: entity.y + dy } : entity);
  const next = { ...doc, walls, items: doc.items.map(shift), rooms: doc.rooms.map(shift) };
  const wallOf = new Map(doc.walls.map((wall) => [wall.id, wall]));

  return refit({
    ...next,
    devices: doc.devices.map((device) => {
      if (offWall(device)) {
        return shift(device);
      }

      if (!ids.has(device.id) || ids.has(device.wall)) {
        return device;
      }

      const [x, y] = devicePoint(doc, device, 3);

      return placeDevice(next, device, x + dx, y + dy) ?? device;
    }),
    openings: doc.openings.map((opening) => {
      if (!ids.has(opening.id) || ids.has(opening.wall)) {
        return opening;
      }

      const [x, y] = wallPoint(wallOf.get(opening.wall)!, opening.at);

      return placeOpening(next, opening, x + dx, y + dy) ?? opening;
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

  for (const otherWall of doc.walls.filter((wall) => ids.has(wall.id))) {
    next = { ...next, walls: [...next.walls, { ...otherWall, id: made(otherWall.id, prefix(otherWall.id)), x1: otherWall.x1 + dx, y1: otherWall.y1 + dy, x2: otherWall.x2 + dx, y2: otherWall.y2 + dy }] };
  }

  for (const otherTag of doc.rooms.filter((tag) => ids.has(tag.id))) {
    next = { ...next, rooms: [...next.rooms, { ...otherTag, id: made(otherTag.id, prefix(otherTag.id)), x: otherTag.x + dx, y: otherTag.y + dy }] };
  }

  const along = <T extends { id: string; wall: string; at: number }>(entity: T): T => {
    const wall = names.get(entity.wall);
    const len = wallLength(doc.walls.find((otherWall) => otherWall.id === entity.wall)!);

    return { ...entity, wall: wall ?? entity.wall, at: wall ? entity.at : entity.at + dx + 5 <= len ? entity.at + dx : Math.max(entity.at - dx, 5) };
  };

  for (const otherOpening of doc.openings.filter((opening) => ids.has(opening.id) || names.has(opening.wall))) {
    next = { ...next, openings: [...next.openings, { ...along(otherOpening), id: made(otherOpening.id, prefix(otherOpening.id)) }] };
  }

  for (const otherDevice of doc.devices.filter((device) => device.kind !== 'board' && (ids.has(device.id) || (!offWall(device) && names.has(device.wall))))) {
    const copy = offWall(otherDevice) ? { ...otherDevice, x: otherDevice.x + dx, y: otherDevice.y + dy } : along(otherDevice);
    next = { ...next, devices: [...next.devices, { ...copy, id: made(otherDevice.id, prefix(otherDevice.id)) }] };
  }

  for (const otherItem of doc.items.filter((item) => ids.has(item.id))) {
    next = { ...next, items: [...next.items, { ...otherItem, id: made(otherItem.id, prefix(otherItem.id)), x: otherItem.x + dx, y: otherItem.y + dy }] };
  }

  const copies = new Set(names.values());

  return {
    ids: copies,
    doc: refit({
      ...next,
      devices: next.devices.map((device) => (copies.has(device.id) ? { ...device, from: names.get(device.from) ?? device.from, controls: device.controls.flatMap((control) => names.get(control) ?? []) } : device)),
      items: next.items.map((item) => (copies.has(item.id) ? { ...item, plug: names.get(item.plug) ?? item.plug } : item)),
    }),
  };
}

/** Sets length and direction of a wall, holding its start. Corners shared with others go along. */
export function reshapeWall(doc: HouseDoc, id: string, length: number, degrees: number): HouseDoc {
  const otherWall = doc.walls.find((wall) => wall.id === id);

  if (!otherWall) {
    return doc;
  }

  const rad = (degrees * Math.PI) / 180;

  return moveCorner(doc, otherWall.x2, otherWall.y2, Math.round((otherWall.x1 + Math.cos(rad) * length) * 10) / 10, Math.round((otherWall.y1 + Math.sin(rad) * length) * 10) / 10);
}

export function splitWall(doc: HouseDoc, id: string): HouseDoc {
  const otherWall = doc.walls.find((wall) => wall.id === id);

  if (!otherWall || wallLength(otherWall) < 40) {
    return doc;
  }

  const len = wallLength(otherWall);
  const holes = doc.openings.filter((opening) => opening.wall === id);
  const free = (at: number): boolean => at > 15 && at < len - 15 && holes.every((opening) => Math.abs(opening.at - at) >= opening.width / 2 + 5) && doc.devices.every((device) => device.wall !== id || Math.abs(device.at - at) >= 8);
  const steps = Array.from({ length: Math.ceil(len / 2) }, (_, index) => [len / 2 + index, len / 2 - index]).flat();
  const at = steps.find(free);

  if (at === undefined) {
    return doc;
  }

  const [x, y] = wallPoint(otherWall, at).map(Math.round);
  const fresh = nextHouseId(doc, 'P');
  const cut = Math.hypot(x - otherWall.x1, y - otherWall.y1);
  const over = <T extends { wall: string; at: number }>(entity: T): T => (entity.wall === id && entity.at > cut ? { ...entity, wall: fresh, at: entity.at - cut } : entity);
  const paint = Object.fromEntries(Object.entries(doc.look.walls).filter(([key]) => key.startsWith(`${id}|`)).map(([key, finish]) => [fresh + key.slice(id.length), finish]));

  return refit({ ...doc, walls: doc.walls.flatMap((wall) => (wall === otherWall ? [{ ...otherWall, x2: x, y2: y }, { ...otherWall, id: fresh, x1: x, y1: y }] : [wall])), openings: doc.openings.map(over), devices: doc.devices.map((device) => (offWall(device) ? device : over(device))), look: { ...doc.look, walls: { ...doc.look.walls, ...paint } } });
}

export function setPlace(doc: HouseDoc, device: Device, place: Device['place'], height = 30): Device {
  const [x, y] = devicePoint(doc, device, 25);

  if (place !== 'wall') {
    return { ...device, place, wall: '', x: Math.round(x), y: Math.round(y), height: place === 'floor' ? 0 : doc.settings.ceiling };
  }

  if (!offWall(device)) {
    return { ...device, height };
  }

  const spot = nearestWall(doc.walls.filter((wall) => wall.floor === device.floor), x, y);

  return spot ? { ...device, place, wall: spot.wall.id, side: spot.side, at: Math.min(Math.max(Math.round(spot.at), 5), Math.max(wallLength(spot.wall) - 5, 5)), height } : device;
}
