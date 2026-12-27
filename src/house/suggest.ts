import { tr } from '../i18n';
import { onFloor, withFloor } from './floors';
import { newDevice, nextHouseId, wallLength, wallPoint, type Device, type HouseDoc, type Wall } from './model';
import { minimumOutlets, isWet } from './norm';
import { detectRooms, inside, type Point, type Room } from './rooms';

/** Wall and position behind a point of the room outline. */
export function wallBehind(doc: HouseDoc, x: number, y: number, room?: Room): { wall: Wall; at: number; side: 1 | -1; distance: number } | null {
  let best: { wall: Wall; at: number; side: 1 | -1; distance: number } | null = null;

  for (const w of doc.walls) {
    const len = wallLength(w);

    if (len < 1) {
      continue;
    }

    const ux = (w.x2 - w.x1) / len;
    const uy = (w.y2 - w.y1) / len;
    const at = (x - w.x1) * ux + (y - w.y1) * uy;
    const off = -(x - w.x1) * uy + (y - w.y1) * ux;
    const distance = at < 0 || at > len ? Infinity : Math.abs(off);

    if (distance < (best?.distance ?? Infinity)) {
      let side: 1 | -1 = off >= 0 ? 1 : -1;

      if (room) {
        const [px, py] = wallPoint(w, at, w.thick / 2 + 8);
        side = inside(room.polygon, px, py) ? 1 : -1;
      }

      best = { wall: w, at, side, distance };
    }
  }

  return best;
}

function free(doc: HouseDoc, devices: Device[], wall: Wall, at: number, height: number, margin = 14): boolean {
  if (at < 20 || at > wallLength(wall) - 20) {
    return false;
  }

  const opening = doc.openings.some((o) => o.wall === wall.id && Math.abs(o.at - at) < o.width / 2 + 8 && height > o.sill - 8 && height < o.sill + o.height + 8);
  // A door covers the wall on one side; outlets right above a door are useless too.
  const door = doc.openings.some((o) => o.wall === wall.id && o.sill === 0 && Math.abs(o.at - at) < o.width / 2 + 8);

  return !opening && !door && !devices.some((d) => d.wall === wall.id && Math.abs(d.at - at) < margin && Math.abs(d.height - height) < 20);
}

function along(room: Room, share: number): Point {
  const p = room.polygon;
  const lengths = p.map((q, k) => Math.hypot(p[(k + 1) % p.length][0] - q[0], p[(k + 1) % p.length][1] - q[1]));
  let left = (((share % 1) + 1) % 1) * lengths.reduce((a, b) => a + b, 0);

  for (let k = 0; k < p.length; k += 1) {
    if (left <= lengths[k]) {
      const t = left / (lengths[k] || 1);
      const n = p[(k + 1) % p.length];

      return [p[k][0] + (n[0] - p[k][0]) * t, p[k][1] + (n[1] - p[k][1]) * t];
    }

    left -= lengths[k];
  }

  return p[0];
}

/** Fills what each named room lacks to reach the minimum of the standard. Never moves what is already there. */
export function suggestDevices(source: HouseDoc): HouseDoc {
  let doc = source;

  for (let k = 0; k < source.floors.length; k += 1) {
    doc = withFloor(doc, k, suggestFloor(onFloor(doc, k), !doc.devices.some((d) => d.kind === 'board')));
  }

  return doc;
}

function suggestFloor(source: HouseDoc, board: boolean): HouseDoc {
  const doc: HouseDoc = structuredClone(source);
  const rooms = detectRooms(doc);
  const add = (d: Partial<Device> & Pick<Device, 'kind'>, prefix: string): Device => {
    const made = newDevice(d.kind, { ...d, id: nextHouseId(doc, prefix) });
    doc.devices.push(made);

    return made;
  };
  const roomOf = (d: Device): Room | undefined => {
    const w = doc.walls.find((q) => q.id === d.wall);
    const [x, y] = d.kind === 'light' || !w ? [d.x, d.y] : wallPoint(w, d.at, d.side * (w.thick / 2 + 8));

    return rooms.find((r) => inside(r.polygon, x, y));
  };
  /** Searches the outline from a starting share until a free spot shows up. */
  const spot = (room: Room, share: number, height: number): Partial<Device> | null => {
    for (let k = 0; k < 160; k += 1) {
      const shift = (Math.ceil(k / 2) * (k % 2 === 0 ? 1 : -1)) / 160;
      const [x, y] = along(room, share + shift);
      const hit = wallBehind(doc, x, y, room);

      if (hit && free(doc, doc.devices, hit.wall, hit.at, height)) {
        return { wall: hit.wall.id, at: Math.round(hit.at), side: hit.side, height };
      }
    }

    return null;
  };

  for (const room of rooms.filter((r) => r.tag)) {
    const here = (): Device[] => doc.devices.filter((d) => roomOf(d) === room);
    let lights = here().filter((d) => d.kind === 'light');

    if (lights.length === 0) {
      lights = [add({ kind: 'light', x: Math.round(room.center[0]), y: Math.round(room.center[1]), height: doc.settings.ceiling }, 'L')];
    }

    const orphans = lights.filter((l) => !doc.devices.some((s) => s.kind === 'switch' && s.controls.includes(l.id))).map((l) => l.id);

    if (orphans.length > 0) {
      const doors = doc.openings.filter((o) => o.kind !== 'window' && room.sides.includes(o.wall)).filter((o) => {
        const w = doc.walls.find((q) => q.id === o.wall)!;

        return [1, -1].some((s) => inside(room.polygon, ...wallPoint(w, o.at, s * (w.thick / 2 + 8))));
      });
      // Rooms crossed from door to door get a pair of three-way switches.
      const wanted = doors.length >= 2 && (room.use === 'living' || room.use === 'hallway') && room.area > 8 ? 2 : 1;
      let placed = 0;

      for (const o of doors) {
        const w = doc.walls.find((q) => q.id === o.wall)!;
        const side = inside(room.polygon, ...wallPoint(w, o.at, w.thick / 2 + 8)) ? 1 : -1;

        for (const s of [1, -1]) {
          const at = Math.round(o.at + s * (o.width / 2 + 15));

          if (placed < wanted && free(doc, doc.devices, w, at, 110) && inside(room.polygon, ...wallPoint(w, at, side * (w.thick / 2 + 8)))) {
            add({ kind: 'switch', wall: w.id, at, side, height: 110, controls: [...orphans] }, 'S');
            placed += 1;
            break;
          }
        }
      }

      if (placed === 0) {
        const s = spot(room, 0, 110);

        if (s) {
          add({ ...s, kind: 'switch', controls: [...orphans] }, 'S');
        }
      }
    }

    const missing = minimumOutlets(room.use, room.area, room.perimeter) - here().filter((d) => d.kind === 'outlet').length;
    const height = isWet(room.use) ? 110 : 30;

    for (let k = 0; k < missing; k += 1) {
      const s = spot(room, (k + 0.4) / missing, height);

      if (s) {
        add({ ...s, kind: 'outlet' }, 'T');
      }
    }

    const machines: Partial<Record<Room['use'], [string, number, 'phase' | 'line', number]>> = { bathroom: [tr('Shower'), 6500, 'line', 220], kitchen: [tr('Microwave'), 1400, 'phase', 130], laundry: [tr('Washer'), 1000, 'phase', 110], bedroom: [tr('Air conditioner'), 1500, 'line', 220] };
    const m = machines[room.use];

    if (m && !here().some((d) => d.kind === 'appliance')) {
      const s = spot(room, 0.62, m[3]);

      if (s) {
        add({ ...s, kind: 'appliance', name: m[0], watts: m[1], volts: m[2] }, 'E');
      }
    }
  }

  if (board) {
    const order = ['hallway', 'living', 'laundry', 'kitchen', 'bedroom', 'garage'];
    const dry = rooms.filter((r) => r.tag && order.includes(r.use)).sort((a, b) => order.indexOf(a.use) - order.indexOf(b.use));

    for (const r of dry) {
      const s = spot(r, 0.3, 150);

      if (s) {
        add({ ...s, kind: 'board', name: tr('Panel') }, 'QD');
        break;
      }
    }
  }

  return doc;
}
