import { tr } from '../i18n';
import { orphaned, removeItems } from './edit';
import type { HouseDoc } from './model';

/** One floor seen as if it were a whole house, so drawing and editing never need to know about the others. */
export function onFloor(doc: HouseDoc, floor: number): HouseDoc {
  const walls = doc.walls.filter((wall) => wall.floor === floor);
  const own = new Set(walls.map((wall) => wall.id));
  const here = { walls, openings: doc.openings.filter((opening) => own.has(opening.wall)), rooms: doc.rooms.filter((tag) => tag.floor === floor), devices: doc.devices.filter((device) => device.floor === floor), items: doc.items.filter((item) => item.floor === floor) };
  const kept = new Set(Object.values(here).flat().map((entity) => entity.id));

  return { ...doc, ...here, reserved: [...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((entity) => entity.id).filter((id) => !kept.has(id)) };
}

export function withFloor(doc: HouseDoc, floor: number, edited: HouseDoc): HouseDoc {
  const rest = doc.walls.filter((wall) => wall.floor !== floor);
  const elsewhere = new Set(rest.map((wall) => wall.id));
  const mark = <T extends { floor: number }>(old: T[], next: T[]): T[] => [...old.filter((entity) => entity.floor !== floor), ...next.map((entity) => (entity.floor === floor ? entity : { ...entity, floor }))];
  const { reserved: _, ...plain } = edited;
  const devices = mark(doc.devices, edited.devices);
  const alive = new Set(devices.map((device) => device.id));

  return {
    ...plain,
    walls: mark(doc.walls, edited.walls),
    openings: [...doc.openings.filter((opening) => elsewhere.has(opening.wall)), ...edited.openings],
    rooms: mark(doc.rooms, edited.rooms),
    // A light erased on one floor may have a switch on another.
    devices: devices.map((device) => orphaned(device.controls.every((control) => alive.has(control)) ? device : { ...device, controls: device.controls.filter((control) => alive.has(control)) }, (id) => !alive.has(id))),
    items: mark(doc.items, edited.items).map((item) => (item.plug && !alive.has(item.plug) ? { ...item, plug: '' } : item)),
  };
}

const ordinal = (level: number): string => (level === 0 ? tr('Ground floor') : tr('Floor {0}', level));

export function addFloor(doc: HouseDoc, copy: boolean): HouseDoc {
  const last = doc.floors.length - 1;
  const next: HouseDoc = { ...doc, floors: [...doc.floors, ordinal(last + 1)] };

  if (!copy) {
    return next;
  }

  const taken = new Set([...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((entity) => entity.id));
  const fresh = (prefix: string): string => {
    let level = 1;

    while (taken.has(`${prefix}${level}`)) {
      level += 1;
    }

    taken.add(`${prefix}${level}`);

    return `${prefix}${level}`;
  };
  const from = onFloor(doc, last);
  const names = new Map(from.walls.map((wall) => [wall.id, fresh('P')]));

  return {
    ...next,
    walls: [...doc.walls, ...from.walls.map((wall) => ({ ...wall, id: names.get(wall.id)!, floor: last + 1 }))],
    // A street door makes no sense upstairs, but which one it is only the author knows.
    openings: [...doc.openings, ...from.openings.map((opening) => ({ ...opening, id: fresh('A'), wall: names.get(opening.wall)! }))],
    rooms: [...doc.rooms, ...from.rooms.map((tag) => ({ ...tag, id: fresh('C'), floor: last + 1 }))],
  };
}

export function removeFloor(doc: HouseDoc, floor: number): HouseDoc {
  if (doc.floors.length < 2) {
    return doc;
  }

  const { reserved: _, ...empty } = { ...onFloor(doc, floor), walls: [], openings: [], rooms: [], devices: [], items: [] };
  const here = onFloor(doc, floor);
  const cleared = removeItems(doc, new Set([...here.walls, ...here.rooms].map((entity) => entity.id)));
  const left = withFloor(cleared, floor, { ...empty, look: cleared.look });
  const lower = <T extends { floor: number }>(entity: T): T => (entity.floor > floor ? { ...entity, floor: entity.floor - 1 } : entity);

  return { ...left, floors: doc.floors.filter((_f, index) => index !== floor), walls: left.walls.map(lower), rooms: left.rooms.map(lower), devices: left.devices.map(lower), items: left.items.map(lower) };
}
