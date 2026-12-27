import { tr } from '../i18n';
import { orphaned, removeItems } from './edit';
import type { HouseDoc } from './model';

/** One floor seen as if it were a whole house, so drawing and editing never need to know about the others. */
export function onFloor(doc: HouseDoc, floor: number): HouseDoc {
  const walls = doc.walls.filter((w) => w.floor === floor);
  const own = new Set(walls.map((w) => w.id));
  const here = { walls, openings: doc.openings.filter((o) => own.has(o.wall)), rooms: doc.rooms.filter((r) => r.floor === floor), devices: doc.devices.filter((d) => d.floor === floor), items: doc.items.filter((i) => i.floor === floor) };
  const kept = new Set(Object.values(here).flat().map((q) => q.id));

  return { ...doc, ...here, reserved: [...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((q) => q.id).filter((id) => !kept.has(id)) };
}

/** Puts an edited floor back in the house. */
export function withFloor(doc: HouseDoc, floor: number, edited: HouseDoc): HouseDoc {
  const rest = doc.walls.filter((w) => w.floor !== floor);
  const elsewhere = new Set(rest.map((w) => w.id));
  const mark = <T extends { floor: number }>(old: T[], next: T[]): T[] => [...old.filter((q) => q.floor !== floor), ...next.map((q) => (q.floor === floor ? q : { ...q, floor }))];
  const { reserved: _, ...plain } = edited;
  const devices = mark(doc.devices, edited.devices);
  const alive = new Set(devices.map((d) => d.id));

  return {
    ...plain,
    walls: mark(doc.walls, edited.walls),
    openings: [...doc.openings.filter((o) => elsewhere.has(o.wall)), ...edited.openings],
    rooms: mark(doc.rooms, edited.rooms),
    // A light erased on one floor may have a switch on another.
    devices: devices.map((d) => orphaned(d.controls.every((c) => alive.has(c)) ? d : { ...d, controls: d.controls.filter((c) => alive.has(c)) }, (id) => !alive.has(id))),
    items: mark(doc.items, edited.items).map((i) => (i.plug && !alive.has(i.plug) ? { ...i, plug: '' } : i)),
  };
}

const ordinal = (k: number): string => (k === 0 ? tr('Ground floor') : tr('Floor {0}', k));

/** New floor on top. `copy` brings the walls, openings and room names of the last one, without the points. */
export function addFloor(doc: HouseDoc, copy: boolean): HouseDoc {
  const last = doc.floors.length - 1;
  const next: HouseDoc = { ...doc, floors: [...doc.floors, ordinal(last + 1)] };

  if (!copy) {
    return next;
  }

  const taken = new Set([...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((q) => q.id));
  const fresh = (prefix: string): string => {
    let k = 1;

    while (taken.has(`${prefix}${k}`)) {
      k += 1;
    }

    taken.add(`${prefix}${k}`);

    return `${prefix}${k}`;
  };
  const from = onFloor(doc, last);
  const names = new Map(from.walls.map((w) => [w.id, fresh('P')]));

  return {
    ...next,
    walls: [...doc.walls, ...from.walls.map((w) => ({ ...w, id: names.get(w.id)!, floor: last + 1 }))],
    // A street door makes no sense upstairs, but which one it is only the author knows.
    openings: [...doc.openings, ...from.openings.map((o) => ({ ...o, id: fresh('A'), wall: names.get(o.wall)! }))],
    rooms: [...doc.rooms, ...from.rooms.map((r) => ({ ...r, id: fresh('C'), floor: last + 1 }))],
  };
}

export function removeFloor(doc: HouseDoc, floor: number): HouseDoc {
  if (doc.floors.length < 2) {
    return doc;
  }

  const { reserved: _, ...empty } = { ...onFloor(doc, floor), walls: [], openings: [], rooms: [], devices: [], items: [] };
  const here = onFloor(doc, floor);
  const cleared = removeItems(doc, new Set([...here.walls, ...here.rooms].map((q) => q.id)));
  const left = withFloor(cleared, floor, { ...empty, look: cleared.look });
  const lower = <T extends { floor: number }>(q: T): T => (q.floor > floor ? { ...q, floor: q.floor - 1 } : q);

  return { ...left, floors: doc.floors.filter((_f, k) => k !== floor), walls: left.walls.map(lower), rooms: left.rooms.map(lower), devices: left.devices.map(lower), items: left.items.map(lower) };
}
