import { tr } from '../i18n';
import type { Feed } from './feed';
import { ITEMS } from './items';
import { USES, ROLES, KINDS, current } from './legacy';
import { defaultLook, isColor, readLook, type Look } from './look';
import { baseSheet, readSheets, type Sheet } from './sheets';

/** All plan measures are in centimetres; heights are measured from the finished floor. */
export interface Wall {
  sheet?: string;
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thick: number;
  /** Structural masonry, beams and columns must not be cut. */
  structural: boolean;
  floor: number;
}

export interface Opening {
  sheet?: string;
  id: string;
  wall: string;
  kind: 'door' | 'window' | 'gap';
  /** Centre, measured from the start of the wall. */
  at: number;
  width: number;
  height: number;
  sill: number;
}

export type RoomUse = 'bedroom' | 'living' | 'kitchen' | 'laundry' | 'bathroom' | 'hallway' | 'balcony' | 'garage' | 'outdoor' | 'other';

export interface RoomTag {
  sheet?: string;
  id: string;
  x: number;
  y: number;
  name: string;
  use: RoomUse;
  floor: number;
}

export type Link = 'auto' | 'FN' | 'FNT' | 'FF' | 'FFT' | 'FFNT' | '3FT' | '3FNT';
export type DeviceKind = 'light' | 'sconce' | 'switch' | 'outlet' | 'appliance' | 'board';

export interface Device {
  id: string;
  kind: DeviceKind;
  name: string;
  /** Ceiling points use x, y; wall points use wall, at, side. */
  x: number;
  y: number;
  wall: string;
  at: number;
  side: 1 | -1;
  height: number;
  /** Appliances only. */
  watts: number;
  volts: 'phase' | 'line';
  /** Conductors that reach an appliance; automatic follows `volts`. */
  link: Link;
  /** Switches only: lights they command. */
  controls: string[];
  floor: number;
  /** Outlets only, A. */
  rating: 10 | 20;
  /** Outlets may also sit on the ceiling or in the floor; then x and y hold their position. */
  place: 'wall' | 'ceiling' | 'floor';
  feed: Feed;
  /** Point the power comes from, when chosen by hand. */
  from: string;
  sheet?: string;
  /** Conductors added or left out by hand; the others follow the rule of the house. */
  wires?: Partial<Record<Carried, boolean>>;
}

/** Furniture or gadget: a mark for trying the house, outside the sizing. */
export interface Item {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  /** Degrees. */
  turn: number;
  floor: number;
  watts: number;
  /** Point it takes power from; empty when unplugged. */
  plug: string;
  on: boolean;
  /** Replaces the usual colour of its kind. */
  color?: string;
  sheet?: string;
}

export type Carried = 'phase' | 'neutral' | 'earth';

export interface HouseSettings {
  /** Where the protective conductor goes when the point does not say otherwise. */
  earth: 'all' | 'power' | 'none';
  /** Whether a point just placed gets a circuit or stays loose. */
  newPoints: 'auto' | 'off';
  ceiling: number;
  /** Thickness of the slab between floors. */
  slab: number;
  supply: '127/220-2' | '127/220-3' | '220-1' | '220/380-3';
  /** Ambient temperature used in the ampacity correction. */
  temperature: number;
  maxCircuitsPerConduit: number;
  /** Loose conductors, or one sheathed cable per circuit (lighting always uses loose ones). */
  cabling: 'single' | 'multi';
}

/** Choices that replace the calculated ones. */
export interface Overrides {
  /** Circuit key: kind and first point. */
  circuits: Record<string, { section?: number; breaker?: number }>;
  /** Conduit key: ends, path and lane; value: nominal diameter. */
  conduits: Record<string, number>;
}

export interface HouseDoc {
  kind: 'house';
  version: 1;
  name: string;
  walls: Wall[];
  openings: Opening[];
  rooms: RoomTag[];
  devices: Device[];
  items: Item[];
  /** Names, from the ground up. */
  floors: string[];
  /** Only in the view of a single floor: ids used by the others. */
  reserved?: string[];
  settings: HouseSettings;
  overrides: Overrides;
  /** Layers of the plan. They only change what is drawn and what can be moved. */
  sheets: Sheet[];
  /** Paint, floors, roof and sun. Never changes the electrical project. */
  look: Look;
}

export const ROOM_USES: [RoomUse, string][] = [['bedroom', tr('Bedroom')], ['living', tr('Living room')], ['kitchen', tr('Kitchen')], ['laundry', tr('Laundry room')], ['bathroom', tr('Bathroom')], ['hallway', tr('Hallway')], ['balcony', tr('Balcony')], ['garage', tr('Garage')], ['outdoor', tr('Outdoor area')], ['other', tr('Other')]];

export const APPLIANCES: { name: string; watts: number; volts: 'phase' | 'line'; height: number }[] = [
  { name: tr('Shower'), watts: 6500, volts: 'line', height: 220 },
  { name: tr('Shower 7500 W'), watts: 7500, volts: 'line', height: 220 },
  { name: tr('Shower 4600 W at 127 V'), watts: 4600, volts: 'phase', height: 220 },
  { name: tr('Bathtub'), watts: 5000, volts: 'line', height: 50 },
  { name: tr('Electric tap'), watts: 5500, volts: 'line', height: 110 },
  { name: tr('Air conditioner'), watts: 1500, volts: 'line', height: 220 },
  { name: tr('Electric oven'), watts: 1500, volts: 'phase', height: 110 },
  { name: tr('Microwave'), watts: 1400, volts: 'phase', height: 130 },
  { name: tr('Dishwasher'), watts: 1500, volts: 'phase', height: 50 },
  { name: tr('Washer'), watts: 1000, volts: 'phase', height: 110 },
  { name: tr('Dryer'), watts: 2500, volts: 'line', height: 110 },
  { name: tr('Induction cooktop'), watts: 7000, volts: 'line', height: 50 },
  { name: tr('Water pump'), watts: 750, volts: 'line', height: 50 },
  { name: tr('Car charger'), watts: 7400, volts: 'line', height: 120 },
];

export function emptyHouse(): HouseDoc {
  return { kind: 'house', version: 1, name: tr('Untitled house'), walls: [], openings: [], rooms: [], devices: [], items: [], floors: [tr('Ground floor')], overrides: { circuits: {}, conduits: {} }, look: defaultLook(), sheets: [baseSheet()], settings: { earth: 'all', newPoints: 'auto', ceiling: 280, slab: 15, supply: '127/220-2', temperature: 30, maxCircuitsPerConduit: 3, cabling: 'single' } };
}

export const wallLength = (w: Wall): number => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);

export function wallPoint(w: Wall, at: number, off = 0): [number, number] {
  const len = wallLength(w) || 1;
  const ux = (w.x2 - w.x1) / len;
  const uy = (w.y2 - w.y1) / len;

  return [w.x1 + ux * at - uy * off, w.y1 + uy * at + ux * off];
}

export const onCeiling = (d: Device): boolean => d.kind === 'light' || d.place === 'ceiling';
export const inGround = (d: Device): boolean => d.place === 'floor';
/** Placed by x and y instead of along a wall. */
export const offWall = (d: Device): boolean => onCeiling(d) || inGround(d);

/** Position of the device on the face of its wall, or on the ceiling. `inside` moves it further into the room. */
export function devicePoint(doc: HouseDoc, d: Device, inside = 0): [number, number] {
  const w = offWall(d) ? undefined : doc.walls.find((q) => q.id === d.wall);

  return w ? wallPoint(w, d.at, d.side * (w.thick / 2 + inside)) : [d.x, d.y];
}

export function newDevice(kind: DeviceKind, extra: Partial<Device>): Device {
  const height = { light: 280, sconce: 190, switch: 110, outlet: 30, appliance: 110, board: 150 }[kind];

  return { id: '', kind, name: '', x: 0, y: 0, wall: '', at: 0, side: 1, height, watts: 0, volts: 'phase', link: 'auto', controls: [], floor: 0, rating: 10, place: kind === 'light' ? 'ceiling' : 'wall', feed: 'auto', from: '', ...extra };
}

/** Does this conductor get to the point? What was chosen on the point wins over the rule of the house. A switch only needs the phase. */
export function carries(s: HouseSettings, d: Device, role: Carried): boolean {
  if (d.kind === 'appliance') {
    return role !== 'earth' || (d.link === 'auto' ? s.earth !== 'none' : d.link.endsWith('T'));
  }

  const usual = d.kind === 'switch' ? role === 'phase' : role !== 'earth' || s.earth === 'all' || (s.earth === 'power' && d.kind === 'outlet');

  return d.wires?.[role] ?? usual;
}

export const LINKS: [Link, string][] = [['auto', tr('Automatic, by voltage')], ['FN', tr('Phase + neutral (2 wires)')], ['FNT', tr('Phase + neutral + ground (3 wires)')], ['FF', tr('Phase + phase (2 wires)')], ['FFT', tr('Phase + phase + ground (3 wires)')], ['FFNT', tr('Phase + phase + neutral + ground (4 wires)')], ['3FT', tr('3 phases + ground (4 wires)')], ['3FNT', tr('3 phases + neutral + ground (5 wires)')]];

export interface Connection {
  poles: 1 | 2 | 3;
  neutral: boolean;
  earth: boolean;
  volts: number;
  name: string;
}

/** Conductors and voltage of a point that is not lighting. */
export function connectionOf(s: HouseSettings, d?: Pick<Device, 'volts' | 'link'>): Connection {
  const v = voltages(s);
  const auto: Link = d?.volts === 'line' && v.line !== v.phase ? 'FFT' : 'FNT';
  const link = !d || d.link === 'auto' ? auto : d.link;
  const poles = link.startsWith('3F') ? 3 : link.startsWith('FF') ? 2 : 1;
  const between = s.supply === '220/380-3' ? 380 : v.line;
  const earth = link.endsWith('T');
  const neutral = link.includes('N');

  return { poles, neutral, earth, volts: poles === 1 ? v.phase : between, name: [poles === 3 ? tr('3 phases') : poles === 2 ? tr('phase + phase') : tr('phase'), neutral && tr('neutral'), earth && tr('ground')].filter(Boolean).join(' + ') };
}

export function voltages(s: HouseSettings): { phase: number; line: number; phases: 1 | 2 | 3 } {
  if (s.supply === '220-1') {
    return { phase: 220, line: 220, phases: 1 };
  }

  if (s.supply === '220/380-3') {
    // Household loads marked "220 V" use phase and neutral here.
    return { phase: 220, line: 220, phases: 3 };
  }

  return { phase: 127, line: 220, phases: s.supply === '127/220-3' ? 3 : 2 };
}

export function nextHouseId(doc: HouseDoc, prefix: string): string {
  const taken = new Set([...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((i) => i.id).concat(doc.reserved ?? []));
  let k = 1;

  while (taken.has(`${prefix}${k}`)) {
    k += 1;
  }

  return `${prefix}${k}`;
}

function readWires(data: unknown): Device['wires'] {
  const given = Object.entries(data ?? {}).map(([role, on]): [string, unknown] => [current(ROLES, role), on]).filter(([role, on]) => ['phase', 'neutral', 'earth'].includes(role) && typeof on === 'boolean');

  return given.length > 0 ? Object.fromEntries(given) : undefined;
}

export function readHouse(data: unknown): HouseDoc {
  const d = data as Partial<HouseDoc>;

  if (!d || d.kind !== 'house' || !Array.isArray(d.walls) || !Array.isArray(d.devices) || !Array.isArray(d.openings) || !Array.isArray(d.rooms)) {
    throw new Error(tr('This file is not an Electrical Lab house.'));
  }

  const base = emptyHouse();
  const number = (v: unknown): number => {
    if (!Number.isFinite(Number(v))) {
      throw new Error(tr('The file has an invalid measure.'));
    }

    return Number(v);
  };
  const floors = Array.isArray(d.floors) && d.floors.length > 0 ? d.floors.map(String) : base.floors;
  const level = (v: unknown): number => Math.min(Math.max(Math.round(Number(v) || 0), 0), floors.length - 1);
  const walls = d.walls.map((w) => ({ ...w, floor: level(w.floor), x1: number(w.x1), y1: number(w.y1), x2: number(w.x2), y2: number(w.y2), thick: number(w.thick ?? 15), structural: w.structural === true }));
  const known = new Set(walls.map((w) => w.id));
  const ceiling = Number(d.settings?.ceiling) > 0 ? Number(d.settings!.ceiling) : base.settings.ceiling;

  return {
    ...base,
    name: String(d.name ?? base.name),
    walls,
    openings: d.openings.filter((o) => known.has(o.wall)),
    rooms: d.rooms.map((r) => ({ ...r, use: current(USES, r.use), floor: level(r.floor) })),
    floors,
    items: (Array.isArray(d.items) ? d.items : []).map((i) => ({ ...i, type: current(KINDS, i.type) })).filter((i) => Object.hasOwn(ITEMS, i.type)).map((i) => ({ ...i, x: number(i.x), y: number(i.y), turn: Number(i.turn) || 0, watts: Math.max(Number(i.watts) || 0, 0), name: String(i.name ?? ''), plug: String(i.plug ?? ''), on: i.on !== false, color: isColor(i.color) ? i.color : undefined, floor: level(i.floor) })),
    devices: d.devices.map((q) => newDevice(q.kind, q)).map((q) => ({ ...q, place: q.kind === 'light' ? 'ceiling' as const : q.kind === 'outlet' && (q.place === 'ceiling' || q.place === 'floor') ? q.place : 'wall' as const, feed: q.kind !== 'board' && (q.feed === 'path' || q.feed === 'splice' || q.feed === 'off') ? q.feed : 'auto' as const, from: String(q.from ?? ''), wires: readWires(q.wires) })).filter((q) => offWall(q) || known.has(q.wall)).map((q) => ({ ...q, rating: q.rating === 20 ? 20 : 10, floor: offWall(q) ? level(q.floor) : walls.find((w) => w.id === q.wall)!.floor })),
    look: readLook(d.look),
    sheets: readSheets(d.sheets),
    overrides: { circuits: { ...d.overrides?.circuits }, conduits: { ...d.overrides?.conduits } },
    settings: { ...base.settings, ...d.settings, earth: d.settings?.earth === 'none' || d.settings?.earth === 'power' ? d.settings.earth : 'all', newPoints: d.settings?.newPoints === 'off' ? 'off' : 'auto', ceiling, cabling: d.settings?.cabling === 'multi' ? 'multi' : 'single' },
  };
}
