import { tr } from '../i18n';
import type { HouseDoc } from './model';

/** A layer of the plan. The one with an empty id is always there and takes whatever has no other. */
export interface Sheet {
  id: string;
  name: string;
  hidden: boolean;
  locked: boolean;
}

type Mark = { id: string; sheet?: string };
const LISTS = ['walls', 'openings', 'rooms', 'devices', 'items'] as const;

export const baseSheet = (): Sheet => ({ id: '', name: tr('Main'), hidden: false, locked: false });

export function readSheets(data: unknown): Sheet[] {
  const list = (Array.isArray(data) ? data : []).filter((entry) => entry && typeof entry === 'object').map((entry): Sheet => ({ id: String(entry.id ?? ''), name: String(entry.name ?? '') || tr('Layer'), hidden: entry.hidden === true, locked: entry.locked === true }));
  const seen = new Set<string>();
  const unique = list.filter((sheet) => !seen.has(sheet.id) && seen.add(sheet.id));

  return seen.has('') ? unique : [baseSheet(), ...unique];
}

const withLists = (doc: HouseDoc, change: <T extends Mark>(entity: T, list: (typeof LISTS)[number]) => T): HouseDoc => ({
  ...doc,
  walls: doc.walls.map((wall) => change(wall, 'walls')),
  openings: doc.openings.map((opening) => change(opening, 'openings')),
  rooms: doc.rooms.map((tag) => change(tag, 'rooms')),
  devices: doc.devices.map((device) => change(device, 'devices')),
  items: doc.items.map((item) => change(item, 'items')),
});

export function addSheet(doc: HouseDoc, name?: string): { doc: HouseDoc; id: string } {
  let count = 1;

  while (doc.sheets.some((sheet) => sheet.id === `N${count}`)) {
    count += 1;
  }

  return { id: `N${count}`, doc: { ...doc, sheets: [...doc.sheets, { ...baseSheet(), id: `N${count}`, name: name ?? tr('Layer {0}', count) }] } };
}

/** What was in it goes back to the main one. */
export function removeSheet(doc: HouseDoc, id: string): HouseDoc {
  return id ? { ...withLists(doc, (entity) => (entity.sheet === id ? { ...entity, sheet: '' } : entity)), sheets: doc.sheets.filter((sheet) => sheet.id !== id) } : doc;
}

export const assign = (doc: HouseDoc, ids: Set<string>, sheet: string): HouseDoc => withLists(doc, (entity) => (ids.has(entity.id) ? { ...entity, sheet } : entity));

export function stamp(before: HouseDoc, next: HouseDoc, sheet: string): HouseDoc {
  if (!sheet) {
    return next;
  }

  const old = new Set(LISTS.flatMap((list) => before[list].map((entity) => entity.id)));

  return withLists(next, (entity) => (old.has(entity.id) || entity.sheet ? entity : { ...entity, sheet }));
}

export function sheetsByKind(doc: HouseDoc): HouseDoc {
  let next = doc;
  const named = (name: string): string => {
    const own = next.sheets.find((sheet) => sheet.name === name);

    if (own) {
      return own.id;
    }

    const made = addSheet(next, name);
    next = made.doc;

    return made.id;
  };
  const [wiring, furniture] = [named(tr('Electrical')), named(tr('Furniture and appliances'))];

  return withLists(next, (entity, list) => ({ ...entity, sheet: list === 'devices' ? wiring : list === 'items' ? furniture : '' }));
}

const marked = (doc: HouseDoc, key: 'hidden' | 'locked'): Set<string> => {
  const on = new Set(doc.sheets.filter((sheet) => sheet[key]).map((sheet) => sheet.id));

  return on.size === 0 ? new Set() : new Set(LISTS.flatMap((list) => (doc[list] as Mark[]).filter((mark) => on.has(mark.sheet ?? '')).map((mark) => mark.id)));
};

export const lockedIds = (doc: HouseDoc): Set<string> => marked(doc, 'locked');

/** A hidden wall takes along what is fixed to it. */
export function hiddenIds(doc: HouseDoc): Set<string> {
  const ids = marked(doc, 'hidden');

  if (ids.size > 0) {
    [...doc.openings, ...doc.devices].filter((entity) => entity.wall && ids.has(entity.wall)).forEach((entity) => ids.add(entity.id));
  }

  return ids;
}
