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
  const list = (Array.isArray(data) ? data : []).filter((s) => s && typeof s === 'object').map((s): Sheet => ({ id: String(s.id ?? ''), name: String(s.name ?? '') || tr('Layer'), hidden: s.hidden === true, locked: s.locked === true }));
  const seen = new Set<string>();
  const unique = list.filter((s) => !seen.has(s.id) && seen.add(s.id));

  return seen.has('') ? unique : [baseSheet(), ...unique];
}

const withLists = (doc: HouseDoc, change: <T extends Mark>(q: T, list: (typeof LISTS)[number]) => T): HouseDoc => ({
  ...doc,
  walls: doc.walls.map((q) => change(q, 'walls')),
  openings: doc.openings.map((q) => change(q, 'openings')),
  rooms: doc.rooms.map((q) => change(q, 'rooms')),
  devices: doc.devices.map((q) => change(q, 'devices')),
  items: doc.items.map((q) => change(q, 'items')),
});

export function addSheet(doc: HouseDoc, name?: string): { doc: HouseDoc; id: string } {
  let k = 1;

  while (doc.sheets.some((s) => s.id === `N${k}`)) {
    k += 1;
  }

  return { id: `N${k}`, doc: { ...doc, sheets: [...doc.sheets, { ...baseSheet(), id: `N${k}`, name: name ?? tr('Layer {0}', k) }] } };
}

/** What was in it goes back to the main one. */
export function removeSheet(doc: HouseDoc, id: string): HouseDoc {
  return id ? { ...withLists(doc, (q) => (q.sheet === id ? { ...q, sheet: '' } : q)), sheets: doc.sheets.filter((s) => s.id !== id) } : doc;
}

export const assign = (doc: HouseDoc, ids: Set<string>, sheet: string): HouseDoc => withLists(doc, (q) => (ids.has(q.id) ? { ...q, sheet } : q));

/** New things are born in the layer in use. */
export function stamp(before: HouseDoc, next: HouseDoc, sheet: string): HouseDoc {
  if (!sheet) {
    return next;
  }

  const old = new Set(LISTS.flatMap((l) => before[l].map((q) => q.id)));

  return withLists(next, (q) => (old.has(q.id) || q.sheet ? q : { ...q, sheet }));
}

/** One layer for the building, one for the wiring and one for the furniture. */
export function sheetsByKind(doc: HouseDoc): HouseDoc {
  let next = doc;
  const named = (name: string): string => {
    const own = next.sheets.find((s) => s.name === name);

    if (own) {
      return own.id;
    }

    const made = addSheet(next, name);
    next = made.doc;

    return made.id;
  };
  const [wiring, furniture] = [named(tr('Electrical')), named(tr('Furniture and appliances'))];

  return withLists(next, (q, list) => ({ ...q, sheet: list === 'devices' ? wiring : list === 'items' ? furniture : '' }));
}

const marked = (doc: HouseDoc, key: 'hidden' | 'locked'): Set<string> => {
  const on = new Set(doc.sheets.filter((s) => s[key]).map((s) => s.id));

  return on.size === 0 ? new Set() : new Set(LISTS.flatMap((l) => (doc[l] as Mark[]).filter((q) => on.has(q.sheet ?? '')).map((q) => q.id)));
};

export const lockedIds = (doc: HouseDoc): Set<string> => marked(doc, 'locked');

/** A hidden wall takes along what is fixed to it. */
export function hiddenIds(doc: HouseDoc): Set<string> {
  const ids = marked(doc, 'hidden');

  if (ids.size > 0) {
    [...doc.openings, ...doc.devices].filter((q) => q.wall && ids.has(q.wall)).forEach((q) => ids.add(q.id));
  }

  return ids;
}
