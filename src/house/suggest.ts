import { tr } from '../i18n';
import { onFloor, withFloor } from './floors';
import { newDevice, nextHouseId, wallLength, wallPoint, type Device, type HouseDoc, type Wall } from './model';
import { minimumOutlets, isWet } from './norm';
import { detectRooms, inside, type Point, type Room } from './rooms';

export function wallBehind(doc: HouseDoc, x: number, y: number, room?: Room): { wall: Wall; at: number; side: 1 | -1; distance: number } | null {
  let best: { wall: Wall; at: number; side: 1 | -1; distance: number } | null = null;

  for (const wall of doc.walls) {
    const len = wallLength(wall);

    if (len < 1) {
      continue;
    }

    const ux = (wall.x2 - wall.x1) / len;
    const uy = (wall.y2 - wall.y1) / len;
    const at = (x - wall.x1) * ux + (y - wall.y1) * uy;
    const off = -(x - wall.x1) * uy + (y - wall.y1) * ux;
    const distance = at < 0 || at > len ? Infinity : Math.abs(off);

    if (distance < (best?.distance ?? Infinity)) {
      let side: 1 | -1 = off >= 0 ? 1 : -1;

      if (room) {
        const [px, py] = wallPoint(wall, at, wall.thick / 2 + 8);
        side = inside(room.polygon, px, py) ? 1 : -1;
      }

      best = { wall, at, side, distance };
    }
  }

  return best;
}

function free(doc: HouseDoc, devices: Device[], wall: Wall, at: number, height: number, margin = 14): boolean {
  if (at < 20 || at > wallLength(wall) - 20) {
    return false;
  }

  const opening = doc.openings.some((otherOpening) => otherOpening.wall === wall.id && Math.abs(otherOpening.at - at) < otherOpening.width / 2 + 8 && height > otherOpening.sill - 8 && height < otherOpening.sill + otherOpening.height + 8);
  // A door covers the wall on one side; outlets right above a door are useless too.
  const door = doc.openings.some((otherOpening) => otherOpening.wall === wall.id && otherOpening.sill === 0 && Math.abs(otherOpening.at - at) < otherOpening.width / 2 + 8);

  return !opening && !door && !devices.some((device) => device.wall === wall.id && Math.abs(device.at - at) < margin && Math.abs(device.height - height) < 20);
}

function along(room: Room, share: number): Point {
  const points = room.polygon;
  const lengths = points.map((point, index) => Math.hypot(points[(index + 1) % points.length][0] - point[0], points[(index + 1) % points.length][1] - point[1]));
  let left = (((share % 1) + 1) % 1) * lengths.reduce((total, length) => total + length, 0);

  for (let index = 0; index < points.length; index += 1) {
    if (left <= lengths[index]) {
      const fraction = left / (lengths[index] || 1);
      const point = points[(index + 1) % points.length];

      return [points[index][0] + (point[0] - points[index][0]) * fraction, points[index][1] + (point[1] - points[index][1]) * fraction];
    }

    left -= lengths[index];
  }

  return points[0];
}

/** Fills what each named room lacks to reach the minimum of the standard. Never moves what is already there. */
export function suggestDevices(source: HouseDoc): HouseDoc {
  let doc = source;

  for (let index = 0; index < source.floors.length; index += 1) {
    doc = withFloor(doc, index, suggestFloor(onFloor(doc, index), !doc.devices.some((device) => device.kind === 'board')));
  }

  return doc;
}

function suggestFloor(source: HouseDoc, board: boolean): HouseDoc {
  const doc: HouseDoc = structuredClone(source);
  const rooms = detectRooms(doc);
  const add = (extra: Partial<Device> & Pick<Device, 'kind'>, prefix: string): Device => {
    const made = newDevice(extra.kind, { ...extra, id: nextHouseId(doc, prefix) });
    doc.devices.push(made);

    return made;
  };
  const roomOf = (device: Device): Room | undefined => {
    const otherWall = doc.walls.find((wall) => wall.id === device.wall);
    const [x, y] = device.kind === 'light' || !otherWall ? [device.x, device.y] : wallPoint(otherWall, device.at, device.side * (otherWall.thick / 2 + 8));

    return rooms.find((room) => inside(room.polygon, x, y));
  };
  /** Searches the outline from a starting share until a free spot shows up. */
  const spot = (room: Room, share: number, height: number): Partial<Device> | null => {
    for (let index = 0; index < 160; index += 1) {
      const shift = (Math.ceil(index / 2) * (index % 2 === 0 ? 1 : -1)) / 160;
      const [x, y] = along(room, share + shift);
      const hit = wallBehind(doc, x, y, room);

      if (hit && free(doc, doc.devices, hit.wall, hit.at, height)) {
        return { wall: hit.wall.id, at: Math.round(hit.at), side: hit.side, height };
      }
    }

    return null;
  };

  for (const room of rooms.filter((otherRoom) => otherRoom.tag)) {
    const here = (): Device[] => doc.devices.filter((device) => roomOf(device) === room);
    let lights = here().filter((device) => device.kind === 'light');

    if (lights.length === 0) {
      lights = [add({ kind: 'light', x: Math.round(room.center[0]), y: Math.round(room.center[1]), height: doc.settings.ceiling }, 'L')];
    }

    const orphans = lights.filter((otherDevice) => !doc.devices.some((device) => device.kind === 'switch' && device.controls.includes(otherDevice.id))).map((device) => device.id);

    if (orphans.length > 0) {
      const doors = doc.openings.filter((opening) => opening.kind !== 'window' && room.sides.includes(opening.wall)).filter((opening) => {
        const otherWall = doc.walls.find((wall) => wall.id === opening.wall)!;

        return [1, -1].some((side) => inside(room.polygon, ...wallPoint(otherWall, opening.at, side * (otherWall.thick / 2 + 8))));
      });
      // Rooms crossed from door to door get a pair of three-way switches.
      const wanted = doors.length >= 2 && (room.use === 'living' || room.use === 'hallway') && room.area > 8 ? 2 : 1;
      let placed = 0;

      for (const opening of doors) {
        const otherWall = doc.walls.find((wall) => wall.id === opening.wall)!;
        const side = inside(room.polygon, ...wallPoint(otherWall, opening.at, otherWall.thick / 2 + 8)) ? 1 : -1;

        for (const sign of [1, -1]) {
          const at = Math.round(opening.at + sign * (opening.width / 2 + 15));

          if (placed < wanted && free(doc, doc.devices, otherWall, at, 110) && inside(room.polygon, ...wallPoint(otherWall, at, side * (otherWall.thick / 2 + 8)))) {
            add({ kind: 'switch', wall: otherWall.id, at, side, height: 110, controls: [...orphans] }, 'S');
            placed += 1;
            break;
          }
        }
      }

      if (placed === 0) {
        const place = spot(room, 0, 110);

        if (place) {
          add({ ...place, kind: 'switch', controls: [...orphans] }, 'S');
        }
      }
    }

    const missing = minimumOutlets(room.use, room.area, room.perimeter) - here().filter((device) => device.kind === 'outlet').length;
    const height = isWet(room.use) ? 110 : 30;

    for (let index = 0; index < missing; index += 1) {
      const place = spot(room, (index + 0.4) / missing, height);

      if (place) {
        add({ ...place, kind: 'outlet' }, 'T');
      }
    }

    const machines: Partial<Record<Room['use'], [string, number, 'phase' | 'line', number]>> = { bathroom: [tr('Shower'), 6500, 'line', 220], kitchen: [tr('Microwave'), 1400, 'phase', 130], laundry: [tr('Washer'), 1000, 'phase', 110], bedroom: [tr('Air conditioner'), 1500, 'line', 220] };
    const machine = machines[room.use];

    if (machine && !here().some((device) => device.kind === 'appliance')) {
      const place = spot(room, 0.62, machine[3]);

      if (place) {
        add({ ...place, kind: 'appliance', name: machine[0], watts: machine[1], volts: machine[2] }, 'E');
      }
    }
  }

  if (board) {
    const order = ['hallway', 'living', 'laundry', 'kitchen', 'bedroom', 'garage'];
    const dry = rooms.filter((room) => room.tag && order.includes(room.use)).sort((left, right) => order.indexOf(left.use) - order.indexOf(right.use));

    for (const room of dry) {
      const place = spot(room, 0.3, 150);

      if (place) {
        add({ ...place, kind: 'board', name: tr('Panel') }, 'QD');
        break;
      }
    }
  }

  return doc;
}
