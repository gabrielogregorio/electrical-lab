import { localMark, tr } from '../i18n';
import type { Project } from './electrical';
import { devicePoint, nextHouseId, voltages, type Device, type HouseDoc, type Item } from './model';
import type { Room } from './rooms';
import { inside } from './rooms';

export interface ItemKind {
  label: string;
  group: string;
  /** Footprint and height, cm. */
  w: number;
  d: number;
  h: number;
  /** Typical power; zero for furniture. */
  watts: number;
  color: string;
  /** Hangs from the ceiling and takes power from a light point. */
  ceiling?: boolean;
  /** Bottom of the object above the floor, cm. */
  lift?: number;
  onWall?: boolean;
}

/** Marks for trying the house out. Power figures are typical values, not from any label. */
export const ITEMS: Record<string, ItemKind> = {
  pcgamer: { label: tr('Gaming PC'), group: tr('Games and screens'), w: 130, d: 65, h: 120, watts: 650, color: '#39434a' },
  notebook: { label: tr('Laptop'), group: tr('Games and screens'), w: 100, d: 55, h: 95, watts: 90, color: '#5d6a70' },
  videogame: { label: tr('Game console'), group: tr('Games and screens'), w: 40, d: 30, h: 55, watts: 200, color: '#2f3b46', lift: 40 },
  tv: { label: 'TV', group: tr('Games and screens'), w: 145, d: 35, h: 130, watts: 150, color: '#2c3438' },
  speaker: { label: tr('Speaker'), group: tr('Games and screens'), w: 30, d: 30, h: 90, watts: 100, color: '#4a4f52' },
  monitor: { label: tr('Extra monitor'), group: tr('Games and screens'), w: 60, d: 25, h: 120, watts: 45, color: '#39434a', lift: 75 },
  arcade: { label: tr('Arcade machine'), group: tr('Games and screens'), w: 65, d: 80, h: 175, watts: 250, color: '#3b4f86' },
  cockpit: { label: tr('Racing cockpit'), group: tr('Games and screens'), w: 75, d: 160, h: 125, watts: 450, color: '#a8382f' },
  retro: { label: tr('Retro console with CRT TV'), group: tr('Games and screens'), w: 90, d: 50, h: 100, watts: 120, color: '#5a4a3c' },
  router: { label: tr('Router'), group: tr('Games and screens'), w: 25, d: 18, h: 20, watts: 15, color: '#6b7780' },
  fan: { label: tr('Floor fan'), group: tr('Ventilation'), w: 45, d: 40, h: 125, watts: 130, color: '#7f8f96' },
  ceilingfan: { label: tr('Ceiling fan'), group: tr('Ventilation'), w: 120, d: 120, h: 35, watts: 130, color: '#a37a55', ceiling: true },
  heater: { label: tr('Heater'), group: tr('Ventilation'), w: 50, d: 25, h: 45, watts: 1500, color: '#b8643f' },
  aircooler: { label: tr('Air cooler'), group: tr('Ventilation'), w: 40, d: 35, h: 85, watts: 180, color: '#c3ccce' },
  fridge: { label: tr('Fridge'), group: tr('Kitchen and laundry'), w: 70, d: 70, h: 180, watts: 200, color: '#d5dad8' },
  stove: { label: tr('Gas stove'), group: tr('Kitchen and laundry'), w: 60, d: 60, h: 90, watts: 10, color: '#b9c0be' },
  airfryer: { label: tr('Air fryer'), group: tr('Kitchen and laundry'), w: 35, d: 35, h: 125, watts: 1500, color: '#3f474a', lift: 90 },
  coffeemaker: { label: tr('Coffee maker'), group: tr('Kitchen and laundry'), w: 25, d: 25, h: 125, watts: 800, color: '#54433a', lift: 90 },
  iron: { label: tr('Clothes iron'), group: tr('Kitchen and laundry'), w: 110, d: 35, h: 90, watts: 1200, color: '#8d9fb0' },
  hairdryer: { label: tr('Hair dryer'), group: tr('General use'), w: 25, d: 20, h: 95, watts: 1900, color: '#8c4f66', lift: 75 },
  carregador: { label: tr('Phone charger'), group: tr('General use'), w: 15, d: 10, h: 40, watts: 20, color: '#dfe2e0' },
  lamp: { label: tr('Table lamp'), group: tr('General use'), w: 30, d: 30, h: 100, watts: 9, color: '#d8b46a' },
  vacuum: { label: tr('Vacuum cleaner'), group: tr('General use'), w: 35, d: 35, h: 50, watts: 1400, color: '#a34a3c' },
  doublebed: { label: tr('Double bed'), group: tr('Furniture and structure'), w: 140, d: 190, h: 55, watts: 0, color: '#8fa3b0' },
  singlebed: { label: tr('Single bed'), group: tr('Furniture and structure'), w: 90, d: 190, h: 55, watts: 0, color: '#8fa3b0' },
  sofa: { label: tr('Sofa'), group: tr('Furniture and structure'), w: 200, d: 90, h: 80, watts: 0, color: '#8a7b6c' },
  table: { label: tr('Table'), group: tr('Furniture and structure'), w: 140, d: 85, h: 75, watts: 0, color: '#a37a55' },
  cabinet: { label: tr('Cabinet'), group: tr('Furniture and structure'), w: 160, d: 55, h: 210, watts: 0, color: '#9b8064' },
  sink: { label: tr('Sink'), group: tr('Furniture and structure'), w: 120, d: 55, h: 90, watts: 0, color: '#c9cdc9' },
  toilet: { label: tr('Toilet'), group: tr('Furniture and structure'), w: 38, d: 65, h: 75, watts: 0, color: '#e4e6e2' },
  showerbox: { label: tr('Shower box'), group: tr('Furniture and structure'), w: 90, d: 90, h: 190, watts: 0, color: '#a8c8d2' },
  stairs: { label: tr('Stairs'), group: tr('Furniture and structure'), w: 90, d: 280, h: 280, watts: 0, color: '#b3a48e' },
  wardrobe: { label: tr('Wardrobe'), group: tr('Furniture and structure'), w: 220, d: 60, h: 230, watts: 0, color: '#d8cfc0' },
  nightstand: { label: tr('Nightstand'), group: tr('Furniture and structure'), w: 45, d: 40, h: 50, watts: 0, color: '#a37a55' },
  chair: { label: tr('Chair'), group: tr('Furniture and structure'), w: 45, d: 48, h: 90, watts: 0, color: '#a37a55' },
  armchair: { label: tr('Armchair'), group: tr('Furniture and structure'), w: 85, d: 85, h: 90, watts: 0, color: '#b06a4a' },
  coffeetable: { label: tr('Coffee table'), group: tr('Furniture and structure'), w: 100, d: 55, h: 38, watts: 0, color: '#8a6a4c' },
  bookshelf: { label: tr('Bookshelf'), group: tr('Furniture and structure'), w: 100, d: 32, h: 190, watts: 0, color: '#9b7a58' },
  rug: { label: tr('Rug'), group: tr('Decoration'), w: 200, d: 140, h: 2, watts: 0, color: '#a5564a' },
  plant: { label: tr('Potted plant'), group: tr('Decoration'), w: 50, d: 50, h: 130, watts: 0, color: '#c98a63' },
  picture: { label: tr('Panel'), group: tr('Decoration'), w: 90, d: 4, h: 175, watts: 0, color: '#4f7f96', lift: 115, onWall: true },
  mirror: { label: tr('Wall mirror'), group: tr('Decoration'), w: 60, d: 4, h: 185, watts: 0, color: '#c9d6da', lift: 100, onWall: true },
  pooltable: { label: tr('Pool table'), group: tr('Garden and leisure'), w: 220, d: 125, h: 82, watts: 0, color: '#2f7a55' },
  pool: { label: tr('Swimming pool'), group: tr('Garden and leisure'), w: 300, d: 600, h: 12, watts: 0, color: '#5fb4cf' },
  grill: { label: tr('Barbecue'), group: tr('Garden and leisure'), w: 100, d: 70, h: 220, watts: 0, color: '#b5644a' },
  bench: { label: tr('Garden bench'), group: tr('Garden and leisure'), w: 150, d: 55, h: 80, watts: 0, color: '#8a6a4c' },
  tree: { label: tr('Tree'), group: tr('Garden and leisure'), w: 280, d: 280, h: 480, watts: 0, color: '#6d9450' },
  bush: { label: tr('Bush'), group: tr('Garden and leisure'), w: 80, d: 80, h: 75, watts: 0, color: '#6a8f4e' },
  car: { label: tr('Car'), group: tr('Furniture and structure'), w: 180, d: 430, h: 150, watts: 0, color: '#6d7f8c' },
};

/** Closest point of the same room it can take power from. */
export function nearestPlug(doc: HouseDoc, rooms: Room[], type: string, x: number, y: number): string {
  const kind = ITEMS[type];

  if (!kind.watts) {
    return '';
  }

  const room = rooms.find((otherRoom) => inside(otherRoom.polygon, x, y));
  let best = '';
  let reach = Infinity;

  for (const otherDevice of doc.devices.filter((device) => device.kind === (kind.ceiling ? 'light' : 'outlet'))) {
    const [dx, dy] = devicePoint(doc, otherDevice, 8);
    const distance = Math.hypot(dx - x, dy - y);

    if (distance < reach && (!room || inside(room.polygon, dx, dy))) {
      best = otherDevice.id;
      reach = distance;
    }
  }

  return best;
}

export function newItem(doc: HouseDoc, rooms: Room[], type: string, x: number, y: number, turn = 0): Item {
  return { id: nextHouseId(doc, 'M'), type, name: '', x: Math.round(x), y: Math.round(y), turn, floor: 0, watts: ITEMS[type].watts, plug: nearestPlug(doc, rooms, type, x, y), on: true };
}

export interface PointUse {
  device: Device;
  items: Item[];
  watts: number;
  amps: number;
  /** What the socket takes; null for a ceiling point. */
  limit: number | null;
}

export interface CircuitUse {
  id: string;
  name: string;
  watts: number;
  amps: number;
  breaker: number;
}

export interface Usage {
  points: PointUse[];
  circuits: CircuitUse[];
  watts: number;
  alerts: { text: string; target: string }[];
}

const amount = (value: number): string => localMark(value.toFixed(1));

/** What happens with everything that is switched on right now. It never changes the sizing, which follows the forecast of the standard. */
export function usage(doc: HouseDoc, project: Project): Usage {
  const volts = voltages(doc.settings).phase;
  const points: PointUse[] = [];
  const alerts: Usage['alerts'] = [];

  for (const device of doc.devices) {
    const items = doc.items.filter((item) => item.plug === device.id && item.watts > 0);

    if (items.length > 0) {
      const cold = project.dead.has(device.id);
      const watts = cold ? 0 : items.reduce((total, item) => total + (item.on ? item.watts : 0), 0);
      const use: PointUse = { device, items, watts, amps: watts / volts, limit: device.kind === 'outlet' ? device.rating : null };
      points.push(use);

      if (cold) {
        alerts.push({ text: tr('{0}: plugged into {1}, which has no power.', items.map((item) => item.name || ITEMS[item.type].label).join(', '), device.name || device.id), target: device.id });
      }

      if (use.limit !== null && use.amps > use.limit) {
        alerts.push({ text: tr('{0}: {1} A on a {2} A outlet. It heats up and may melt. Split the appliances or create a dedicated circuit.', device.name || device.id, amount(use.amps), use.limit), target: device.id });
      }
    }
  }

  const circuits = project.circuits.map((circuit): CircuitUse => {
    const fixed = doc.devices.filter((device) => device.kind === 'appliance' && circuit.devices.includes(device.id)).reduce((total, device) => total + (project.loads.get(device.id) ?? 0), 0);
    const watts = fixed + points.filter((use) => circuit.devices.includes(use.device.id)).reduce((total, use) => total + use.watts, 0);

    return { id: circuit.id, name: circuit.name, watts, amps: watts / circuit.volts / (circuit.poles === 3 ? Math.sqrt(3) : 1), breaker: circuit.sizing?.breaker ?? 0 };
  });
  circuits.filter((use) => use.breaker > 0 && use.amps > use.breaker).forEach((use) => alerts.push({ text: tr('Circuit {0} ({1}): {2} A on a {3} A breaker. It trips.', use.id, use.name, amount(use.amps), use.breaker), target: project.circuits.find((circuit) => circuit.id === use.id)!.devices[0] }));
  doc.items.filter((item) => item.watts > 0 && !item.plug).forEach((item) => alerts.push({ text: tr('{0} ({1}) is unplugged.', item.name || ITEMS[item.type].label, item.id), target: item.id }));

  return { points, circuits, watts: circuits.reduce((total, use) => total + use.watts, 0), alerts };
}
