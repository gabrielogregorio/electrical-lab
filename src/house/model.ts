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
  slab: number;
  supply: '127/220-2' | '127/220-3' | '220-1' | '220/380-3';
  /** Ambient temperature used in the ampacity correction. */
  temperature: number;
  maxCircuitsPerConduit: number;
  /** Loose conductors, or one sheathed cable per circuit (lighting always uses loose ones). */
  cabling: 'single' | 'multi';
}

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

export const wallLength = (wall: Wall): number => Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);

export function wallPoint(wall: Wall, at: number, off = 0): [number, number] {
  const len = wallLength(wall) || 1;
  const ux = (wall.x2 - wall.x1) / len;
  const uy = (wall.y2 - wall.y1) / len;

  return [wall.x1 + ux * at - uy * off, wall.y1 + uy * at + ux * off];
}

export const onCeiling = (device: Device): boolean => device.kind === 'light' || device.place === 'ceiling';
export const inGround = (device: Device): boolean => device.place === 'floor';
/** Placed by x and y instead of along a wall. */
export const offWall = (device: Device): boolean => onCeiling(device) || inGround(device);

/** Position of the device on the face of its wall, or on the ceiling. `inside` moves it further into the room. */
export function devicePoint(doc: HouseDoc, device: Device, inside = 0): [number, number] {
  const otherWall = offWall(device) ? undefined : doc.walls.find((wall) => wall.id === device.wall);

  return otherWall ? wallPoint(otherWall, device.at, device.side * (otherWall.thick / 2 + inside)) : [device.x, device.y];
}

export function newDevice(kind: DeviceKind, extra: Partial<Device>): Device {
  const height = { light: 280, sconce: 190, switch: 110, outlet: 30, appliance: 110, board: 150 }[kind];

  return { id: '', kind, name: '', x: 0, y: 0, wall: '', at: 0, side: 1, height, watts: 0, volts: 'phase', link: 'auto', controls: [], floor: 0, rating: 10, place: kind === 'light' ? 'ceiling' : 'wall', feed: 'auto', from: '', ...extra };
}

/** Does this conductor get to the point? What was chosen on the point wins over the rule of the house. A switch only needs the phase. */
export function carries(settings: HouseSettings, device: Device, role: Carried): boolean {
  if (device.kind === 'appliance') {
    return role !== 'earth' || (device.link === 'auto' ? settings.earth !== 'none' : device.link.endsWith('T'));
  }

  const usual = device.kind === 'switch' ? role === 'phase' : role !== 'earth' || settings.earth === 'all' || (settings.earth === 'power' && device.kind === 'outlet');

  return device.wires?.[role] ?? usual;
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
export function connectionOf(settings: HouseSettings, raw?: Pick<Device, 'volts' | 'link'>): Connection {
  const value = voltages(settings);
  const auto: Link = raw?.volts === 'line' && value.line !== value.phase ? 'FFT' : 'FNT';
  const link = !raw || raw.link === 'auto' ? auto : raw.link;
  const poles = link.startsWith('3F') ? 3 : link.startsWith('FF') ? 2 : 1;
  const between = settings.supply === '220/380-3' ? 380 : value.line;
  const earth = link.endsWith('T');
  const neutral = link.includes('N');

  return { poles, neutral, earth, volts: poles === 1 ? value.phase : between, name: [poles === 3 ? tr('3 phases') : poles === 2 ? tr('phase + phase') : tr('phase'), neutral && tr('neutral'), earth && tr('ground')].filter(Boolean).join(' + ') };
}

export function voltages(settings: HouseSettings): { phase: number; line: number; phases: 1 | 2 | 3 } {
  if (settings.supply === '220-1') {
    return { phase: 220, line: 220, phases: 1 };
  }

  if (settings.supply === '220/380-3') {
    // Household loads marked "220 V" use phase and neutral here.
    return { phase: 220, line: 220, phases: 3 };
  }

  return { phase: 127, line: 220, phases: settings.supply === '127/220-3' ? 3 : 2 };
}

export function nextHouseId(doc: HouseDoc, prefix: string): string {
  const taken = new Set([...doc.walls, ...doc.openings, ...doc.rooms, ...doc.devices, ...doc.items].map((entry) => entry.id).concat(doc.reserved ?? []));
  let count = 1;

  while (taken.has(`${prefix}${count}`)) {
    count += 1;
  }

  return `${prefix}${count}`;
}

function readWires(data: unknown): Device['wires'] {
  const given = Object.entries(data ?? {}).map(([role, on]): [string, unknown] => [current(ROLES, role), on]).filter(([role, on]) => ['phase', 'neutral', 'earth'].includes(role) && typeof on === 'boolean');

  return given.length > 0 ? Object.fromEntries(given) : undefined;
}

export function readHouse(data: unknown): HouseDoc {
  const raw = data as Partial<HouseDoc>;

  if (!raw || raw.kind !== 'house' || !Array.isArray(raw.walls) || !Array.isArray(raw.devices) || !Array.isArray(raw.openings) || !Array.isArray(raw.rooms)) {
    throw new Error(tr('This file is not an Electrical Lab house.'));
  }

  const base = emptyHouse();
  const number = (value: unknown): number => {
    if (!Number.isFinite(Number(value))) {
      throw new Error(tr('The file has an invalid measure.'));
    }

    return Number(value);
  };
  const floors = Array.isArray(raw.floors) && raw.floors.length > 0 ? raw.floors.map(String) : base.floors;
  const level = (value: unknown): number => Math.min(Math.max(Math.round(Number(value) || 0), 0), floors.length - 1);
  const walls = raw.walls.map((wall) => ({ ...wall, floor: level(wall.floor), x1: number(wall.x1), y1: number(wall.y1), x2: number(wall.x2), y2: number(wall.y2), thick: number(wall.thick ?? 15), structural: wall.structural === true }));
  const known = new Set(walls.map((wall) => wall.id));
  const ceiling = Number(raw.settings?.ceiling) > 0 ? Number(raw.settings!.ceiling) : base.settings.ceiling;

  return {
    ...base,
    name: String(raw.name ?? base.name),
    walls,
    openings: raw.openings.filter((opening) => known.has(opening.wall)),
    rooms: raw.rooms.map((tag) => ({ ...tag, use: current(USES, tag.use), floor: level(tag.floor) })),
    floors,
    items: (Array.isArray(raw.items) ? raw.items : []).map((item) => ({ ...item, type: current(KINDS, item.type) })).filter((entry) => Object.hasOwn(ITEMS, entry.type)).map((entry) => ({ ...entry, x: number(entry.x), y: number(entry.y), turn: Number(entry.turn) || 0, watts: Math.max(Number(entry.watts) || 0, 0), name: String(entry.name ?? ''), plug: String(entry.plug ?? ''), on: entry.on !== false, color: isColor(entry.color) ? entry.color : undefined, floor: level(entry.floor) })),
    devices: raw.devices.map((device) => newDevice(device.kind, device)).map((device) => ({ ...device, place: device.kind === 'light' ? 'ceiling' as const : device.kind === 'outlet' && (device.place === 'ceiling' || device.place === 'floor') ? device.place : 'wall' as const, feed: device.kind !== 'board' && (device.feed === 'path' || device.feed === 'splice' || device.feed === 'off') ? device.feed : 'auto' as const, from: String(device.from ?? ''), wires: readWires(device.wires) })).filter((entity) => offWall(entity) || known.has(entity.wall)).map((entity) => ({ ...entity, rating: entity.rating === 20 ? 20 : 10, floor: offWall(entity) ? level(entity.floor) : walls.find((wall) => wall.id === entity.wall)!.floor })),
    look: readLook(raw.look),
    sheets: readSheets(raw.sheets),
    overrides: { circuits: { ...raw.overrides?.circuits }, conduits: { ...raw.overrides?.conduits } },
    settings: { ...base.settings, ...raw.settings, earth: raw.settings?.earth === 'none' || raw.settings?.earth === 'power' ? raw.settings.earth : 'all', newPoints: raw.settings?.newPoints === 'off' ? 'off' : 'auto', ceiling, cabling: raw.settings?.cabling === 'multi' ? 'multi' : 'single' },
  };
}
