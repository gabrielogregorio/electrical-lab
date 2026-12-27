import { tr } from '../i18n';
import { FINISHES, current } from './legacy';
import type { RoomUse } from './model';

/** Covering of a surface: a pattern and the colour that tints it. */
export interface Finish {
  kind: string;
  color: string;
}

export type RoofKind = 'hip' | 'gable' | 'shed' | 'parapet' | 'slab' | 'none';

export interface Roof {
  kind: RoofKind;
  tile: 'clay' | 'concrete' | 'metal';
  color: string;
  /** Slope, %. */
  pitch: number;
  /** How far it goes past the walls, cm. */
  eave: number;
  /** Direction of the ridge on the plan. */
  ridge: 'auto' | 'x' | 'y';
}

export interface Sun {
  /** Where north points on the plan, in degrees clockwise from its top. */
  north: number;
  latitude: number;
  month: number;
  day: number;
  /** Solar time: at 12 the sun is at its highest. */
  hour: number;
}

export interface Look {
  /** By `faceKey`. What is not here follows the room or the façade. */
  walls: Record<string, Finish>;
  /** By room id. */
  floors: Record<string, Finish>;
  facade: Finish;
  frames: string;
  doors: string;
  ground: Finish;
  roof: Roof;
  sun: Sun;
}

export const WALL_FINISHES: [string, string][] = [['paint', tr('Plain paint')], ['brick', tr('Exposed brick')], ['tile', tr('Wall tile')], ['wood', tr('Wood slats')], ['concrete', tr('Exposed concrete')], ['stone', tr('Stone')], ['stripes', tr('Striped wallpaper')]];
export const FLOOR_FINISHES: [string, string][] = [['parquet', tr('Wood planks')], ['porcelain', tr('Porcelain tile 60 x 60')], ['checker', tr('Checkered tile')], ['concrete', tr('Polished concrete')], ['carpet', tr('Carpet')], ['stone', tr('Stone')], ['grass', tr('Grass')]];
export const ROOFS: [RoofKind, string][] = [['hip', tr('Hip roof')], ['gable', tr('Gable roof')], ['shed', tr('Shed roof')], ['parapet', tr('Flat slab with parapet')], ['slab', tr('Flat slab with eaves')], ['none', tr('No roof')]];
export const TILES: [Roof['tile'], string][] = [['clay', tr('Clay tile')], ['concrete', tr('Flat concrete tile')], ['metal', tr('Metal tile')]];
/** Natural colour of each pattern, offered when it is picked. */
export const NATURAL: Record<string, string> = { brick: '#b5644a', wood: '#a9764a', concrete: '#a9aaa5', stone: '#a59c8c', tile: '#eef1ef', parquet: '#b07d4f', porcelain: '#dcd8cf', checker: '#c9c4ba', carpet: '#8b8f98', grass: '#7f9e5c' };
export const PALETTE: [string, string][] = [['#f4f1ea', tr('Off-white')], ['#e8dcc6', tr('Sand')], ['#d9b98c', tr('Straw')], ['#e3b04b', tr('Mustard')], ['#cf7a4a', tr('Terracotta')], ['#b34a3c', tr('Brick red')], ['#d99aa0', tr('Pink')], ['#a58fb8', tr('Lilac')], ['#6f93b5', tr('Blue')], ['#3e5c76', tr('Petrol blue')], ['#8fb0a0', tr('Aqua green')], ['#6f8a5e', tr('Sage green')], ['#c9ccc8', tr('Light grey')], ['#7d8482', tr('Grey')], ['#4a4f50', tr('Graphite')], ['#a9764a', tr('Wood')]];
/** Approximate, for a start; any latitude can be typed. */
export const CITIES: [string, number][] = [['Porto Alegre', -30], ['Curitiba', -25.4], ['São Paulo', -23.5], ['Rio de Janeiro', -22.9], ['Belo Horizonte', -19.9], ['Brasília', -15.8], ['Salvador', -13], ['Recife', -8], ['Fortaleza', -3.7], ['Manaus', -3.1]];

export const defaultLook = (): Look => ({ walls: {}, floors: {}, facade: { kind: 'paint', color: '#e8dcc6' }, frames: '#f4f1ea', doors: '#a9764a', ground: { kind: 'grass', color: '#7f9e5c' }, roof: { kind: 'hip', tile: 'clay', color: '#b8623f', pitch: 30, eave: 60, ridge: 'auto' }, sun: { north: 0, latitude: -23.5, month: 3, day: 21, hour: 9.5 } });

/** A wall face inside a room; an empty room means outdoors. */
export const faceKey = (wall: string, side: number, room: string): string => `${wall}|${side}|${room}`;

export function wallFinish(look: Look, key: string, use: RoomUse | null): Finish {
  return look.walls[key] ?? (use === null ? look.facade : use === 'bathroom' ? { kind: 'tile', color: '#eef1ef' } : { kind: 'paint', color: '#f4f1ea' });
}

export function floorFinish(look: Look, room: string, use: RoomUse): Finish {
  const kind = use === 'bedroom' || use === 'living' || use === 'hallway' ? 'parquet' : use === 'garage' ? 'concrete' : use === 'balcony' ? 'stone' : use === 'outdoor' ? 'grass' : 'porcelain';

  return look.floors[room] ?? { kind, color: NATURAL[kind] };
}

export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Look of a file, with whatever is missing or invalid replaced by the default. */
export function readLook(data: unknown): Look {
  const base = defaultLook();
  const d = (data && typeof data === 'object' ? data : {}) as Partial<Look>;
  const finish = (v: unknown, kinds: [string, string][], or: Finish): Finish => {
    const given = (v ?? {}) as Partial<Finish>;
    const f = { ...given, kind: current(FINISHES, given.kind) };

    return { kind: kinds.some(([k]) => k === f.kind) ? f.kind! : or.kind, color: isColor(f.color) ? f.color : or.color };
  };
  const all = (v: unknown, kinds: [string, string][], or: Finish): Record<string, Finish> => Object.fromEntries(Object.entries((v ?? {}) as object).map(([k, f]) => [k, finish(f, kinds, or)]));
  const within = (v: unknown, low: number, high: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, low), high) : or);
  const one = <T extends string>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or);
  const month = Math.round(within(d.sun?.month, 1, 12, base.sun.month));

  return {
    walls: all(d.walls, WALL_FINISHES, { kind: 'paint', color: '#f4f1ea' }),
    floors: all(d.floors, FLOOR_FINISHES, { kind: 'parquet', color: NATURAL.parquet }),
    facade: finish(d.facade, WALL_FINISHES, base.facade),
    frames: isColor(d.frames) ? d.frames : base.frames,
    doors: isColor(d.doors) ? d.doors : base.doors,
    ground: finish(d.ground, FLOOR_FINISHES, base.ground),
    roof: { kind: one(current(FINISHES, d.roof?.kind), ROOFS.map(([k]) => k), base.roof.kind), tile: one(current(FINISHES, d.roof?.tile), TILES.map(([k]) => k), base.roof.tile), color: isColor(d.roof?.color) ? d.roof.color : base.roof.color, pitch: within(d.roof?.pitch, 5, 100, base.roof.pitch), eave: within(d.roof?.eave, 0, 150, base.roof.eave), ridge: one(d.roof?.ridge, ['auto', 'x', 'y'] as const, base.roof.ridge) },
    sun: { north: within(d.sun?.north, -360, 360, base.sun.north), latitude: within(d.sun?.latitude, -66, 66, base.sun.latitude), month, day: Math.round(within(d.sun?.day, 1, monthDays(month), base.sun.day)), hour: within(d.sun?.hour, 0, 24, base.sun.hour) },
  };
}

const RAD = Math.PI / 180;
export const monthDays = (month: number): number => new Date(2025, month, 0).getDate();

function declination(s: Sun): number {
  const n = Array.from({ length: s.month - 1 }, (_, k) => monthDays(k + 1)).reduce((a, b) => a + b, 0) + s.day;

  // Cooper's formula, good to about half a degree.
  return 23.45 * RAD * Math.sin((2 * Math.PI * (284 + n)) / 365);
}

/** Height above the horizon and bearing from north, clockwise, in degrees. */
export function sunAt(s: Sun, hour = s.hour): { altitude: number; azimuth: number } {
  const d = declination(s);
  const f = s.latitude * RAD;
  const h = (hour - 12) * 15 * RAD;
  const altitude = Math.asin(Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * Math.cos(h));
  const azimuth = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(f) - Math.tan(d) * Math.cos(f)) + Math.PI;

  return { altitude: altitude / RAD, azimuth: ((azimuth / RAD) % 360 + 360) % 360 };
}

/** Solar time of sunrise and sunset. */
export function daylight(s: Sun): [number, number] {
  const c = Math.min(Math.max(-Math.tan(s.latitude * RAD) * Math.tan(declination(s)), -1), 1);
  const half = Math.acos(c) / RAD / 15;

  return [12 - half, 12 + half];
}

/** Towards the sun: x and y of the plan, and height. */
export function sunVector(s: Sun, hour = s.hour): [number, number, number] {
  const { altitude, azimuth } = sunAt(s, hour);
  const a = (azimuth + s.north) * RAD;
  const flat = Math.cos(altitude * RAD);

  return [Math.sin(a) * flat, -Math.cos(a) * flat, Math.sin(altitude * RAD)];
}

/** Hours of direct sun that day on a wall that faces (nx, ny) on the plan, with nothing in front of it. */
export function sunHours(s: Sun, nx: number, ny: number): number {
  const step = 0.1;
  let hours = 0;

  for (let h = 0; h < 24; h += step) {
    const [x, y, z] = sunVector(s, h);

    if (z > 0 && x * nx + y * ny > 0.001) {
      hours += step;
    }
  }

  return hours;
}

const WINDS = [tr('north'), tr('northeast'), tr('east'), tr('southeast'), tr('south'), tr('southwest'), tr('west'), tr('northwest')];
export const windName = (bearing: number): string => WINDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
