import { csv } from '../csv';
import { localMark, tr } from '../i18n';
import { powered, readFeeds, type Feeds } from './feed';
import { onFloor } from './floors';
import { carries, connectionOf, devicePoint, inGround, offWall, onCeiling, voltages, wallLength, type Carried, type Connection, type Device, type HouseDoc, type Opening, type Wall } from './model';
import { WIRE_DIAMETER, cableDiameter, conduitFor, fillOf, judge, maxFill, type LoadCase, dedicatedDemand, earthSection, generalDemand, isWet, lightingLoad, maxPull, minimumOutlets, needsResidual, outletLoad, sizeCircuit, BREAKERS, type Section, type Sizing, longestProtected, type Curve } from './norm';
import { detectRooms, inside, type Room } from './rooms';

const PERCENT = 100;
const CENTS = 100;
const CM_PER_METRE = 100;
const MM_PER_CM = 10;
const CM3_PER_M3 = 1e6;
const VA_PER_KVA = 1000;
const ROUNDING = 1e-9;
const SQRT3 = Math.sqrt(3);
/** Between phases there are √3 times the volts of one phase. */
const lineFactor = (poles: number): number => (poles === 3 ? SQRT3 : 1);

const LOW_VOLTAGE = 127;
const LINE_VOLTAGE = 220;
/** VA above which 127 V asks for thick cable. */
const HEAVY_VA = 3000;
/** Share of the rated voltage a device stands before it burns or does not start. */
const OVERVOLTAGE = 1.2;
const UNDERVOLTAGE = 0.8;

/** NBR 5410, table 47, mm². */
const LIGHT_SECTION = 1.5;
const OUTLET_SECTION = 2.5;
const THICKEST = 50;
/** A */
const LIGHT_BREAKER = 10;
const OUTLET_BREAKER = 16;
const OUTLET_AMPS = 10;
const BIG_OUTLET_AMPS = 20;
const SMALLEST_MAIN = 40;
const LEAST_LIGHT_VA = 60;
const OUTDOOR_LIGHT_VA = 100;
/** NBR 5410, 5.1.3.2: a light 2.5 m up or higher needs no RCD, cm. */
const OUT_OF_REACH = 250;

/** Maximum continuous voltage of the surge protector for 127 V and 220 V phases. */
const SPD_VOLTS = { low: 175, high: 275 };
/** Modules for the RCD and the surge protectors. */
const PROTECTION_SLOTS = 5;
const SPARE_SLOTS = 4;
const PANEL_SIZES = [12, 16, 18, 24, 28, 36, 44, 56, 70];

/** Distances on a wall, cm. */
const CLEARANCE = 5;
const SAME_HEIGHT = 5;
const SAME_COLUMN = 15;
const LONGEST_CHASE = 250;
const BOX_DEPTH = 8;
/** Mortar over the conduit. */
const COVER = 1.5;
const DEEPEST_CHASE = 1 / 3;
const DETOUR_BENDS = 3;
/** Broken masonry takes more room than it did in the wall. */
const DEBRIS_SWELL = 1.5;

/** Price of a path in equivalent metres: reusing a conduit is cheap, cutting a wall is not, and nobody goes through an appliance. */
const SHARED_COST = 0.3;
const CHASE_COST = 1.6;
const THROUGH_BOX = 0.8;
const THROUGH_APPLIANCE = 50;

export type CircuitKind = 'lighting' | 'outlets' | 'wet' | 'dedicated';

export interface Circuit {
  id: string;
  /** Stable while its first point exists. */
  key: string;
  /** What the calculation would pick, when the user picked something else. */
  suggested: Sizing | null;
  faults: string[];
  name: string;
  kind: CircuitKind;
  volts: number;
  poles: 1 | 2 | 3;
  neutral: boolean;
  earth: boolean;
  /** One sheathed cable instead of loose conductors. */
  sheathed: boolean;
  devices: string[];
  /** Points joined to it by hand, which its cable and breaker were not chosen for. */
  spliced: string[];
  /** Volts a spliced point really gets. */
  given: Record<string, number>;
  va: number;
  residual: boolean;
  phases: string;
  sizing: Sizing | null;
  /** What would carry everything on it, splices included. */
  needed: Sizing | null;
  grouped: number;
  /** Worst one-way distance to the board, m. */
  length: number;
}

export type Role = 'phase' | 'neutral' | 'earth' | 'switched' | 'traveler';

export interface WireRun {
  circuit: string;
  role: Role;
  count: number;
  section: Section;
}

export interface Conduit {
  id: string;
  a: string;
  b: string;
  /** `riser` goes through the slab, from the ceiling of one floor to a point of the next. `floor` runs under the finished floor. */
  via: 'ceiling' | 'wall' | 'riser' | 'floor';
  /** m */
  length: number;
  bends: number;
  circuits: string[];
  wires: WireRun[];
  /** Sheathed cables; their conductors are also in `wires`. */
  cables: { circuit: string; cores: number; section: Section }[];
  key: string;
  dn: number;
  /** Diameter the calculation would pick. */
  suggested: number;
  fill: number;
  /** Largest share of the bore allowed for what runs inside. */
  limit: number;
  fits: boolean;
}

export interface Cut {
  wall: string;
  kind: 'vertical' | 'horizontal' | 'box' | 'board';
  /** Along the wall, cm. */
  from: number;
  to: number;
  /** Heights, cm. */
  low: number;
  high: number;
  width: number;
  depth: number;
  side: 1 | -1;
  device: string;
  structural: boolean;
}

export interface Check {
  level: 'error' | 'warning';
  text: string;
  ref?: string;
  target?: string;
}

export interface Material {
  group: string;
  item: string;
  quantity: number;
  unit: string;
}

export interface Project {
  rooms: Room[];
  roomOf: Map<string, Room | undefined>;
  floorOf: Map<string, number>;
  loads: Map<string, number>;
  dead: Map<string, string>;
  lost: string[];
  circuits: Circuit[];
  conduits: Conduit[];
  cuts: Cut[];
  checks: Check[];
  materials: Material[];
  installed: number;
  demand: number;
  mainBreaker: number;
  mainSection: Section;
  phaseLoad: Record<string, number>;
  /** m³ of debris, already loose. */
  debris: number;
}

const natural = (left: string, right: string): number => left.localeCompare(right, 'en', { numeric: true });

function assignLoads(doc: HouseDoc, roomOf: Map<string, Room | undefined>): Map<string, number> {
  const loads = new Map<string, number>();
  const count = new Map<string, number>();

  for (const otherDevice of doc.devices) {
    const room = roomOf.get(otherDevice.id);
    const key = room?.id ?? tr('outside');

    if (otherDevice.kind === 'light' || otherDevice.kind === 'sconce') {
      const same = doc.devices.filter((device) => (device.kind === 'light' || device.kind === 'sconce') && roomOf.get(device.id) === room).length;
      loads.set(otherDevice.id, room ? Math.max(lightingLoad(room.area) / same, LEAST_LIGHT_VA) : OUTDOOR_LIGHT_VA);
    } else if (otherDevice.kind === 'outlet') {
      const order = count.get(key) ?? 0;
      count.set(key, order + 1);
      loads.set(otherDevice.id, outletLoad(room?.use ?? 'other', order));
    } else if (otherDevice.kind === 'appliance') {
      loads.set(otherDevice.id, otherDevice.watts);
    } else {
      loads.set(otherDevice.id, 0);
    }
  }

  return loads;
}

export const curveOf = (circuit: Pick<Circuit, 'kind'>): Curve => (circuit.kind === 'lighting' ? 'B' : 'C');

/** Longest run where the breaker of the circuit still trips at once on a fault; null while there is no breaker. */
export function protectedLength(doc: HouseDoc, circuit: Circuit): number | null {
  const { sizing, volts, residual } = circuit;

  return sizing && longestProtected({ volts, toEarth: Math.min(volts, voltages(doc.settings).phase), section: sizing.section, breaker: sizing.breaker, curve: curveOf(circuit), residual });
}

/** Items 4.2.5.5, 9.5.3.1 and 9.5.3.2: lighting apart from outlets, wet areas on their own, one circuit per appliance. */
export function divideCircuits(doc: HouseDoc, roomOf: Map<string, Room | undefined>, loads: Map<string, number>, host: Map<string, string> = new Map()): Circuit[] {
  const own = doc.devices.filter((device) => !host.has(device.id));
  const value = voltages(doc.settings);
  const circuits: Circuit[] = [];
  const make = (kind: CircuitKind, name: string, link: Connection): Circuit => {
    const circuit: Circuit = { id: '', key: '', suggested: null, faults: [], spliced: [], given: {}, needed: null, name, kind, volts: link.volts, poles: link.poles, neutral: link.neutral, earth: link.earth, sheathed: kind !== 'lighting' && doc.settings.cabling === 'multi', devices: [], va: 0, residual: false, phases: '', sizing: null, grouped: 1, length: 0 };
    circuits.push(circuit);

    return circuit;
  };
  const pack = (kind: CircuitKind, label: string, devices: Device[], limitAmps: number): void => {
    const several = doc.floors.length > 1;
    const byRoom = new Map<string, Device[]>();
    [...devices].sort((left, right) => left.floor - right.floor).forEach((device) => {
      const key = `${device.floor}|${roomOf.get(device.id)?.name ?? tr('Outdoor')}`;
      byRoom.set(key, [...(byRoom.get(key) ?? []), device]);
    });
    let current: Circuit | null = null;
    let names: string[] = [];
    let floor = -1;

    for (const [key, list] of byRoom) {
      const room = key.slice(key.indexOf('|') + 1);

      // Each floor has its own circuits, so one can be switched off without the other.
      if (list[0].floor !== floor) {
        current = null;
        floor = list[0].floor;
      }

      const va = list.reduce((total, device) => total + loads.get(device.id)!, 0);

      if (current && current.va + va > limitAmps * value.phase && va <= limitAmps * value.phase) {
        current = null;
      }

      for (const device of list) {
        const add = loads.get(device.id)!;

        if (!current || current.va + add > limitAmps * value.phase) {
          current = make(kind, label, connectionOf(doc.settings));
          names = [];
        }

        current.devices.push(device.id);
        current.va += add;

        if (!names.includes(room)) {
          names.push(room);
          current.name = `${label} ${names.join(', ')}${several ? ` (${doc.floors[floor]})` : ''}`;
        }

        const use = roomOf.get(device.id)?.use;
        current.residual ||= use ? needsResidual(use) && !(kind === 'lighting' && use !== 'bathroom' && doc.settings.ceiling >= OUT_OF_REACH) : true;
      }
    }
  };
  pack('lighting', tr('Lighting'), own.filter((device) => device.kind === 'light' || device.kind === 'sconce'), LIGHT_BREAKER);
  const outlets = own.filter((device) => device.kind === 'outlet');
  pack('outlets', tr('Outlets'), outlets.filter((device) => !isWet(roomOf.get(device.id)?.use ?? 'other')), OUTLET_AMPS);
  pack('wet', tr('Outlets'), outlets.filter((device) => isWet(roomOf.get(device.id)?.use ?? 'other')), OUTLET_BREAKER);

  for (const otherDevice of own.filter((device) => device.kind === 'appliance')) {
    const room = roomOf.get(otherDevice.id);
    const circuit = make('dedicated', `${otherDevice.name}${room ? ` ${room.name}` : ''}`, connectionOf(doc.settings, otherDevice));
    circuit.devices.push(otherDevice.id);
    circuit.va = otherDevice.watts;
    circuit.residual = room ? needsResidual(room.use) : true;
  }

  for (const otherDevice of doc.devices.filter((device) => host.has(device.id))) {
    const otherCircuit = circuits.find((circuit) => circuit.devices.includes(host.get(otherDevice.id)!))!;
    const wanted = connectionOf(doc.settings, otherDevice.kind === 'appliance' ? otherDevice : undefined);
    const given = wanted.poles === 1 && otherCircuit.poles > 1 && otherCircuit.neutral ? value.phase : otherCircuit.volts;

    // A heater takes power with the square of the voltage.
    if (otherDevice.kind === 'appliance') {
      loads.set(otherDevice.id, otherDevice.watts * (given / wanted.volts) ** 2);
    }

    otherCircuit.name = `${otherCircuit.name} + ${otherDevice.name || otherDevice.id}`;
    otherCircuit.given[otherDevice.id] = given;
    otherCircuit.spliced.push(otherDevice.id);
    otherCircuit.devices.push(otherDevice.id);
    otherCircuit.va += loads.get(otherDevice.id)!;
  }

  circuits.forEach((circuit, index) => {
    circuit.id = String(index + 1);
    circuit.key = `${circuit.kind}:${circuit.devices[0]}`;
  });

  return circuits;
}

const top = (opening: Opening): number => opening.sill + opening.height;

/** Where the vertical cut of a wall point goes: straight up, unless a door or window is in the way. */
export function dropPosition(doc: HouseDoc, device: Device): { at: number; detour: number; blocked: boolean } {
  const wall = doc.walls.find((otherWall) => otherWall.id === device.wall);
  const list = doc.openings.filter((opening) => opening.wall === device.wall && top(opening) > device.height);
  const clash = (at: number): Opening | undefined => list.find((opening) => Math.abs(at - opening.at) < opening.width / 2 + CLEARANCE);
  const hit = clash(device.at);

  if (!hit || !wall) {
    return { at: device.at, detour: 0, blocked: false };
  }

  const options = list.flatMap((opening) => [opening.at - opening.width / 2 - 2 * CLEARANCE, opening.at + opening.width / 2 + 2 * CLEARANCE]).filter((at) => at > CLEARANCE && at < wallLength(wall) - CLEARANCE && !clash(at) && clearPath(doc, device.wall, device.at, at, device.height));
  options.sort((left, right) => Math.abs(left - device.at) - Math.abs(right - device.at));

  return options.length > 0 ? { at: options[0], detour: Math.abs(options[0] - device.at), blocked: false } : { at: device.at, detour: 0, blocked: true };
}

function clearPath(doc: HouseDoc, wall: string, from: number, to: number, height: number): boolean {
  return !doc.openings.some((opening) => opening.wall === wall && opening.sill < height + CLEARANCE && top(opening) > height - CLEARANCE && opening.at + opening.width / 2 > Math.min(from, to) && opening.at - opening.width / 2 < Math.max(from, to));
}

interface Candidate {
  to: number;
  key: string;
  via: Conduit['via'];
  length: number;
  bends: number;
}

/** A wall point can be fed from the slab below when nothing opens under it. */
export const reachableFromBelow = (doc: HouseDoc, device: Device): boolean => !onCeiling(device) && !doc.openings.some((opening) => opening.wall === device.wall && Math.abs(opening.at - device.at) < opening.width / 2 + CLEARANCE && opening.sill < device.height);

function candidates(doc: HouseDoc, boxes: Device[]): Candidate[][] {
  const pos = boxes.map((device) => devicePoint(doc, device));
  const drops = boxes.map((device) => {
    if (offWall(device)) {
      return { length: 0, bends: 0 };
    }

    const position = dropPosition(doc, device);

    return { length: (doc.settings.ceiling - device.height + position.detour) / CM_PER_METRE, bends: position.detour > 0 ? DETOUR_BENDS : 1 };
  });
  const below = boxes.map((device) => reachableFromBelow(doc, device));
  const list: Candidate[][] = boxes.map(() => []);

  for (let index = 0; index < boxes.length; index += 1) {
    for (let other = index + 1; other < boxes.length; other += 1) {
      const [device, otherDevice] = [boxes[index], boxes[other]];
      const plan = Math.hypot(pos[index][0] - pos[other][0], pos[index][1] - pos[other][1]) / CM_PER_METRE;

      if (device.floor !== otherDevice.floor) {
        const [low, high] = device.floor < otherDevice.floor ? [index, other] : [other, index];

        if (boxes[high].floor - boxes[low].floor === 1 && below[high] && !inGround(boxes[low])) {
          const edge = { key: `${index}-${other}-r`, via: 'riser' as const, length: plan + drops[low].length + (doc.settings.slab + boxes[high].height) / CM_PER_METRE, bends: drops[low].bends + 1 };
          list[index].push({ ...edge, to: other });
          list[other].push({ ...edge, to: index });
        }

        continue;
      }

      const options: Omit<Candidate, 'to'>[] = [];

      if (!inGround(device) && !inGround(otherDevice)) {
        options.push({ key: `${index}-${other}-c`, via: 'ceiling', length: plan + drops[index].length + drops[other].length, bends: drops[index].bends + drops[other].bends });
      } else if (below[index] && below[other]) {
        options.push({ key: `${index}-${other}-f`, via: 'floor', length: plan + (device.height + otherDevice.height) / CM_PER_METRE, bends: 2 });
      }

      if (!offWall(device) && !offWall(otherDevice) && device.wall === otherDevice.wall) {
        const along = Math.abs(device.at - otherDevice.at);
        const rise = Math.abs(device.height - otherDevice.height);
        const level = rise <= SAME_HEIGHT && along <= LONGEST_CHASE && clearPath(doc, device.wall, device.at, otherDevice.at, device.height);
        const stacked = along <= SAME_COLUMN && !doc.openings.some((opening) => opening.wall === device.wall && Math.abs(opening.at - device.at) < opening.width / 2 && top(opening) > Math.min(device.height, otherDevice.height) && opening.sill < Math.max(device.height, otherDevice.height));

        if (level || stacked) {
          options.push({ key: `${index}-${other}-w`, via: 'wall', length: (along + rise) / CM_PER_METRE, bends: 0 });
        }
      }

      for (const option of options) {
        list[index].push({ ...option, to: other });
        list[other].push({ ...option, to: index });
      }
    }
  }

  return list;
}

interface Tree {
  /** Box index → parent and the conduit that reaches it. */
  up: Map<number, { from: number; conduit: Conduit }>;
}

/**
 * Routes circuit by circuit. Each one grows from the board to its nearest pending point by the cheapest path (Dijkstra), as in the Takahashi-Matsuyama Steiner heuristic (1980).
 * Sharing a conduit is cheap until it holds the maximum number of circuits; after that a parallel one opens.
 */
function route(doc: HouseDoc, boxes: Device[], circuits: Circuit[], terminals: Map<string, string[]>, parent: Map<string, string>): { conduits: Conduit[]; trees: Map<string, Tree> } {
  const graph = candidates(doc, boxes);
  const index = new Map(boxes.map((device, position) => [device.id, position]));
  /** Boxes that may only be entered from a chosen one. */
  const only = boxes.map((device) => (parent.has(device.id) ? index.get(parent.get(device.id)!)! : -1));
  const lanes = new Map<string, Conduit[]>();
  const conduits: Conduit[] = [];
  const trees = new Map<string, Tree>();
  const limit = Math.max(doc.settings.maxCircuitsPerConduit, 1);
  const pass = boxes.map((device) => (device.kind === 'light' ? 0 : device.kind === 'appliance' ? THROUGH_APPLIANCE : THROUGH_BOX));

  for (const circuit of circuits) {
    const tree: Tree = { up: new Map() };
    trees.set(circuit.id, tree);
    const reached = new Set([0]);
    const pending = new Set(terminals.get(circuit.id)!.map((id) => index.get(id)!));
    pending.delete(0);

    while (pending.size > 0) {
      const cost = new Float64Array(boxes.length).fill(Infinity);
      const back = new Map<number, { from: number; edge: Candidate }>();
      const done = new Uint8Array(boxes.length);
      reached.forEach((node) => {
        cost[node] = 0;
      });
      let goal = -1;

      for (;;) {
        let node = -1;

        for (let inner = 0; inner < boxes.length; inner += 1) {
          if (!done[inner] && cost[inner] < Infinity && (node < 0 || cost[inner] < cost[node])) {
            node = inner;
          }
        }

        if (node < 0) {
          break;
        }

        done[node] = 1;

        if (pending.has(node)) {
          goal = node;
          break;
        }

        for (const candidate of graph[node]) {
          if (reached.has(candidate.to) || (only[candidate.to] >= 0 && only[candidate.to] !== node)) {
            continue;
          }

          const open = lanes.get(candidate.key)?.some((conduit) => conduit.circuits.length < limit);
          const price = open ? candidate.length * SHARED_COST : candidate.length * (candidate.via === 'wall' ? CHASE_COST : 1) + (candidate.via === 'riser' ? 2 : 1);
          const total = cost[node] + price + (reached.has(node) ? 0 : pass[node]);

          if (total < cost[candidate.to]) {
            cost[candidate.to] = total;
            back.set(candidate.to, { from: node, edge: candidate });
          }
        }
      }

      if (goal < 0) {
        break;
      }

      for (let node = goal; !reached.has(node); ) {
        const { from, edge } = back.get(node)!;
        const lane = lanes.get(edge.key) ?? [];
        lanes.set(edge.key, lane);
        let conduit = lane.find((otherConduit) => otherConduit.circuits.length < limit);

        if (!conduit) {
          conduit = { id: `EL${conduits.length + 1}`, a: boxes[from].id, b: boxes[node].id, via: edge.via, length: edge.length, bends: edge.bends, circuits: [], wires: [], cables: [], key: `${[boxes[from].id, boxes[node].id].sort().join('-')}:${edge.via}:${lane.length}`, dn: 20, suggested: 20, fill: 0, limit: 0.4, fits: true };
          lane.push(conduit);
          conduits.push(conduit);
        }

        conduit.circuits.push(circuit.id);
        tree.up.set(node, { from, conduit });
        reached.add(node);
        pending.delete(node);
        node = from;
      }
    }
  }

  return { conduits, trees };
}

interface Net {
  role: Role;
  points: string[];
  count: number;
}

export function wiringNets(doc: HouseDoc, circuit: Circuit): Net[] {
  const board = doc.devices.find((device) => device.kind === 'board')!.id;

  const lit = (id: string): boolean => /light|sconce/.test(doc.devices.find((device) => device.id === id)?.kind ?? '');

  const byId = new Map(doc.devices.map((device) => [device.id, device]));
  const has = (id: string, role: Carried): boolean => carries(doc.settings, byId.get(id)!, role);
  const reach = (role: Carried): string[] => [board, ...circuit.devices.filter((id) => has(id, role)), ...(role === 'phase' ? [] : doc.devices.filter((device) => device.kind === 'switch' && circuit.devices.includes(device.controls[0]) && has(device.id, role)).map((device) => device.id))];
  const rest: Net[] = [...(circuit.neutral ? [{ role: 'neutral' as const, points: reach('neutral'), count: 1 }] : []), ...(circuit.earth ? [{ role: 'earth' as const, points: reach('earth'), count: 1 }] : [])];

  if (!circuit.devices.some(lit)) {
    return [{ role: 'phase', points: reach('phase'), count: circuit.poles }, ...rest];
  }

  const nets: Net[] = [];
  const live = new Set([board]);
  const groups = new Map<string, { switches: string[]; lights: string[] }>();

  for (const light of circuit.devices.filter((id) => has(id, 'phase'))) {
    const switches = doc.devices.filter((device) => lit(light) && device.kind === 'switch' && device.controls.includes(light)).map((device) => device.id);

    if (switches.length === 0) {
      live.add(light);
      continue;
    }

    const key = switches.join('+');
    const group = groups.get(key) ?? { switches, lights: [] };
    group.lights.push(light);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    live.add(group.switches[0]);

    for (let index = 1; index < group.switches.length; index += 1) {
      nets.push({ role: 'traveler', points: [group.switches[index - 1], group.switches[index]], count: 2 });
    }

    nets.push({ role: 'switched', points: [group.switches[group.switches.length - 1], ...group.lights], count: 1 });
  }

  // The switch opens one phase only; any other goes straight to every point.
  return [{ role: 'phase', points: [...live], count: 1 }, ...(circuit.poles > 1 ? [{ role: 'phase' as const, points: reach('phase'), count: circuit.poles - 1 }] : []), ...rest, ...nets];
}

function switchesOf(doc: HouseDoc, circuit: Circuit): string[] {
  return doc.devices.filter((device) => device.kind === 'switch' && device.controls.some((control) => circuit.devices.includes(control))).map((device) => device.id);
}

export function designProject(house: HouseDoc): Project {
  const feeds = readFeeds(house);
  const doc = powered(house, feeds.dead);
  const rooms = doc.floors.flatMap((_, floor) => detectRooms(onFloor(doc, floor)).map((room) => ({ ...room, floor, id: room.tag ? room.id : `${room.id}-${floor}` })));
  const roomOf = new Map(house.devices.map((device) => {
    const [x, y] = devicePoint(doc, device, BOX_DEPTH);

    return [device.id, rooms.find((room) => room.floor === device.floor && inside(room.polygon, x, y))] as const;
  }));
  const loads = assignLoads(doc, roomOf);
  const circuits = divideCircuits(doc, roomOf, loads, feeds.host);
  circuits.forEach((circuit) => {
    circuit.earth = doc.devices.some((device) => (circuit.devices.includes(device.id) || (device.kind === 'switch' && circuit.devices.includes(device.controls[0]))) && carries(doc.settings, device, 'earth'));
  });
  const board = doc.devices.find((device) => device.kind === 'board');
  const checks: Check[] = [];
  const project: Project = { rooms, roomOf, floorOf: new Map(house.devices.map((device) => [device.id, device.floor])), loads, dead: feeds.dead, lost: [], circuits, conduits: [], cuts: [], checks, materials: [], installed: circuits.reduce((total, circuit) => total + circuit.va, 0), demand: 0, mainBreaker: 0, mainSection: 10, phaseLoad: {}, debris: 0 };
  checkRooms(doc, project);
  checkFeeds(house, project, feeds);

  if (!board) {
    project.lost = doc.devices.map((device) => device.id);

    if (doc.devices.length > 0) {
      checks.unshift({ level: 'error', text: tr('The distribution panel is missing. Without it there is no route and no sizing.') });
    }

    return project;
  }

  const boxes = [board, ...doc.devices.filter((device) => device.kind !== 'board')];
  const index = new Map(boxes.map((device, position) => [device.id, position]));
  const terminals = new Map(circuits.map((circuit) => [circuit.id, [...circuit.devices, ...switchesOf(doc, circuit)]]));
  const { conduits, trees } = route(doc, boxes, circuits, terminals, feeds.parent);
  project.conduits = conduits;
  balance(doc, project);

  for (const circuit of circuits) {
    const lost = terminals.get(circuit.id)!.filter((id) => id !== board.id && !trees.get(circuit.id)!.up.has(index.get(id)!));

    project.lost.push(...lost);
    const hard = lost.find((id) => feeds.parent.has(id));

    if (hard) {
      checks.push({ level: 'error', text: tr('{0}: it can\'t be fed straight from {1}. Choose another point or go back to Automatic.', hard, feeds.parent.get(hard)), target: hard });
    } else if (lost.length > 0) {
      checks.push({ level: 'error', text: tr('Circuit {0} ({1}): there is no way to take the conduit to {2}. Put a switch or an outlet on a wall of that floor, away from doors.', circuit.id, circuit.name, lost.join(', ')), target: lost[0] });
    }

    sizeOne(doc, circuit, trees.get(circuit.id)!, index, loads);

    circuit.faults.forEach((fault) => checks.push({ level: 'error', text: tr('Circuit {0} ({1}): {2}.', circuit.id, circuit.name, fault), target: circuit.devices[0] }));

    if (!circuit.sizing) {
      checks.push({ level: 'error', text: tr('Circuit {0} ({1}): no section up to 50 mm² is enough.', circuit.id, circuit.name), target: circuit.devices[0] });
    }

    const longest = protectedLength(doc, circuit);

    if (longest !== null && circuit.length > longest) {
      checks.push({ level: 'error', text: tr('Circuit {0} ({1}): a fault {2} m away may not trip the {3} A breaker at once; the limit is {4} m. Use thicker cable or split the circuit.', circuit.id, circuit.name, localMark(circuit.length.toFixed(1)), circuit.sizing!.breaker, localMark(longest.toFixed(1))), ref: '5.3.5', target: circuit.devices[0] });
    }

    if (circuit.poles > voltages(doc.settings).phases) {
      checks.push({ level: 'error', text: tr('{0}: needs {1} phases and the supply has {2}.', circuit.name, circuit.poles, voltages(doc.settings).phases), target: circuit.devices[0] });
    }

    if (circuit.kind === 'dedicated' && circuit.poles === 1 && circuit.volts === LOW_VOLTAGE && circuit.va > HEAVY_VA) {
      checks.push({ level: 'warning', text: tr('{0}: {1} W at 127 V needs thick cable. Prefer 220 V.', circuit.name, circuit.va), target: circuit.devices[0] });
    }
  }

  placeWires(doc, circuits, conduits, trees, index);
  cutWalls(doc, project);
  mainSupply(doc, project);

  for (const conduit of conduits) {
    if (!conduit.fits) {
      checks.push({ level: 'error', text: tr('Conduit {0}: {1}% full at DN {2}, the limit is {3}%. {4}', conduit.id, Math.round(conduit.fill * PERCENT), conduit.dn, Math.round(conduit.limit * PERCENT), conduit.dn < conduit.suggested ? tr('Use DN {0}.', conduit.suggested) : tr('Split the circuits.')), ref: '6.2.11.1.6', target: conduit.a });
    }

    if (conduit.length > maxPull(conduit.bends)) {
      checks.push({ level: 'warning', text: tr('Conduit {0} ({1} to {2}): {3} m with {4} bends. The limit is {5} m; add a pull box.', conduit.id, conduit.a, conduit.b, localMark(conduit.length.toFixed(1)), conduit.bends, maxPull(conduit.bends)), ref: '6.2.11.1.6', target: conduit.a });
    }
  }

  const under = conduits.filter((conduit) => conduit.via === 'floor');

  if (under.length > 0) {
    checks.push({ level: 'warning', text: tr('{0} {1} through the floor ({2}). Lay the conduit before the screed or expect to break the floor.', under.length, under.length === 1 ? tr('run goes') : tr('runs go'), under.map((conduit) => conduit.id).join(', ')), target: under[0].id });
  }

  project.materials = listMaterials(doc, project);

  return project;
}

function checkRooms(doc: HouseDoc, project: Project): void {
  for (const room of project.rooms) {
    const otherRoom = doc.floors.length > 1 ? { ...room, name: `${room.name}, ${doc.floors[room.floor]}` } : room;
    const here = doc.devices.filter((device) => project.roomOf.get(device.id) === room);

    if (!otherRoom.tag) {
      project.checks.push({ level: 'warning', text: tr('Room of {0} m² without a name and use. The load estimate depends on it.', localMark(otherRoom.area.toFixed(1))), target: otherRoom.id });
      continue;
    }

    if (!here.some((device) => device.kind === 'light') && otherRoom.use !== 'outdoor') {
      project.checks.push({ level: 'error', text: tr('{0}: no light point on the ceiling.', otherRoom.name), ref: '9.5.2.1.1', target: otherRoom.id });
    }

    const wanted = minimumOutlets(otherRoom.use, otherRoom.area, otherRoom.perimeter);
    const has = here.filter((device) => device.kind === 'outlet').length;

    if (has < wanted) {
      project.checks.push({ level: 'error', text: tr('{0}: has {1} {2}, the minimum is {3}.', otherRoom.name, has, has === 1 ? tr('outlet') : tr('outlets'), wanted), ref: '9.5.2.2.1', target: otherRoom.id });
    }

    if (otherRoom.use === 'bathroom' && !here.some((device) => device.kind === 'appliance')) {
      project.checks.push({ level: 'warning', text: tr('{0}: no electric shower in the project. Make sure the water is heated some other way.', otherRoom.name), target: otherRoom.id });
    }
  }

  for (const otherDevice of doc.devices) {
    if ((otherDevice.kind === 'light' || otherDevice.kind === 'sconce') && !doc.devices.some((device) => device.kind === 'switch' && device.controls.includes(otherDevice.id))) {
      project.checks.push({ level: 'error', text: tr('{0}: light without a switch.', otherDevice.id), ref: '9.5.2.1.1', target: otherDevice.id });
    }

    if (otherDevice.kind === 'switch' && !otherDevice.controls.some((control) => doc.devices.some((device) => device.id === control))) {
      project.checks.push({ level: 'warning', text: tr('{0}: switch that controls nothing.', otherDevice.id), target: otherDevice.id });
    }

    const otherOpening = offWall(otherDevice) ? undefined : doc.openings.find((opening) => opening.wall === otherDevice.wall && Math.abs(opening.at - otherDevice.at) < opening.width / 2 && otherDevice.height > opening.sill && otherDevice.height < top(opening));

    if (otherOpening) {
      project.checks.push({ level: 'error', text: tr('{0} is inside a {1}.', otherDevice.id, otherOpening.kind === 'window' ? tr('window') : tr('door')), target: otherDevice.id });
    }
  }
}

function checkFeeds(doc: HouseDoc, project: Project, feeds: Feeds): void {
  const byId = new Map(doc.devices.map((device) => [device.id, device]));

  for (const [id, why] of feeds.dead) {
    project.checks.push(byId.get(id)!.feed === 'off' ? { level: 'warning', text: tr('{0}: not connected. It is left out of the calculation and of the material list.', id), target: id } : { level: 'error', text: tr('{0}: no power, {1}.', id, why), target: id });
  }

  for (const otherDevice of doc.devices.filter((device) => inGround(device) && !feeds.dead.has(device.id))) {
    const use = project.roomOf.get(otherDevice.id)?.use;

    if (use && needsResidual(use)) {
      project.checks.push({ level: 'warning', text: tr('{0}: floor outlet in a place that gets wet. Use a box with a sealed cover or move it up to the wall.', otherDevice.id), target: otherDevice.id });
    }
  }

  const bare: string[] = [];

  for (const circuit of project.circuits) {
    for (const device of circuit.devices.map((id) => byId.get(id)!)) {
      if (!carries(doc.settings, device, 'phase')) {
        project.checks.push({ level: 'error', text: tr('{0}: no phase, it doesn\'t work.', device.name || device.id), target: device.id });
      }

      if (circuit.neutral && !carries(doc.settings, device, 'neutral')) {
        project.checks.push({ level: 'error', text: tr('{0}: no neutral, it doesn\'t work.', device.name || device.id), target: device.id });
      }

      if (!carries(doc.settings, device, 'earth')) {
        if (device.wires?.earth === false || (device.kind === 'appliance' && device.link !== 'auto')) {
          project.checks.push({ level: 'error', text: tr('{0}: connection without ground. The standard asks for the protective conductor at every point.', device.name || device.id), target: device.id });
        } else {
          bare.push(device.id);
        }
      }
    }

    for (const id of circuit.spliced) {
      const device = byId.get(id)!;
      const add = (level: Check['level'], text: string, ref?: string): void => {
        project.checks.push({ level, text: tr('{0}, connected to circuit {1}: {2}', device.name || id, circuit.id, text), ref, target: id });
      };
      const wanted = connectionOf(doc.settings, device.kind === 'appliance' ? device : undefined);
      const use = project.roomOf.get(id)?.use;
      const light = device.kind === 'light' || device.kind === 'sconce';

      if (circuit.given[id] > wanted.volts * OVERVOLTAGE) {
        add('error', tr('gets {0} V and is made for {1} V. {2}.', circuit.given[id], wanted.volts, device.kind === 'outlet' ? tr('Whatever is plugged in there burns') : tr('It burns')));
      } else if (circuit.given[id] < wanted.volts * UNDERVOLTAGE) {
        add('error', tr('gets {0} V and is made for {1} V. It works weakly or doesn\'t turn on.', circuit.given[id], wanted.volts));
      }

      if (wanted.poles === 3 && circuit.poles < 3) {
        add('error', tr('needs three phases and the circuit doesn\'t have them.'));
      }

      if (device.kind === 'appliance' && device.watts / wanted.volts / lineFactor(wanted.poles) > OUTLET_AMPS) {
        add('error', tr('equipment above 10 A needs a circuit of its own.'), '9.5.3.1');
      } else if (device.kind === 'outlet' && use && isWet(use) && circuit.kind !== 'wet') {
        add('warning', tr('an outlet in a kitchen, laundry or similar must have a circuit apart from the others.'), '9.5.3.2');
      } else if (light !== (circuit.kind === 'lighting')) {
        add('warning', tr('lights and outlets on the same circuit. The standard only accepts it in limited cases.'), '9.5.3.3');
      }

      if (!circuit.residual && (use ? needsResidual(use) && !(light && use !== 'bathroom') : true)) {
        add('error', tr('loses the RCD protection, which is mandatory in this place.'), '5.1.3.2');
      }
    }
  }

  // The rule of the house is one choice, so it is one line and not one for each point.
  if (bare.length > 0) {
    project.checks.push({ level: 'error', text: tr('{0} {1} without ground, by the rule chosen for the house. The standard asks for the protective conductor at every point.', bare.length, bare.length === 1 ? tr('point') : tr('points')) });
  }
}

function balance(doc: HouseDoc, project: Project): void {
  const names = ['A', 'B', 'C'].slice(0, voltages(doc.settings).phases);
  const load: Record<string, number> = Object.fromEntries(names.map((name) => [name, 0]));

  for (const circuit of [...project.circuits].sort((left, right) => right.va - left.va)) {
    const order = [...names].sort((left, right) => load[left] - load[right] || natural(left, right));
    const used = order.slice(0, circuit.poles).sort();
    used.forEach((node) => {
      load[node] += circuit.va / used.length;
    });
    circuit.phases = used.join('');
  }

  project.phaseLoad = load;
}

function sizeOne(doc: HouseDoc, circuit: Circuit, tree: Tree, index: Map<string, number>, loads: Map<string, number>): void {
  const path = (node: number): number[] => {
    const list = [node];

    while (tree.up.has(list[list.length - 1])) {
      list.push(tree.up.get(list[list.length - 1])!.from);
    }

    return list;
  };
  const metres = (nodes: number[]): number => nodes.reduce((total, node) => total + (tree.up.get(node)?.conduit.length ?? 0), 0);
  const amps = (id: string): number => {
    const three = circuit.poles === 3 && (!(id in circuit.given) || connectionOf(doc.settings, doc.devices.find((device) => device.id === id)).poles === 3);

    return loads.get(id)! / (circuit.given[id] ?? circuit.volts) / (three ? SQRT3 : 1);
  };
  const { worst, length } = farthest(circuit.devices);
  circuit.length = length;

  for (const { conduit } of tree.up.values()) {
    circuit.grouped = Math.max(circuit.grouped, conduit.circuits.length);
  }

  const lit = circuit.kind === 'lighting';
  const caseOf = (va: number, ampMetres: number, light: boolean): LoadCase => ({ va, volts: circuit.volts, minSection: light ? LIGHT_SECTION : OUTLET_SECTION, minBreaker: light ? LIGHT_BREAKER : OUTLET_BREAKER, temperature: doc.settings.temperature, grouped: circuit.grouped, ampMetres, threePhase: circuit.poles === 3, sheathed: circuit.sheathed });
  let load = caseOf(circuit.va, worst, lit);
  circuit.suggested = sizeCircuit(load);
  circuit.sizing = circuit.suggested;
  const mine = doc.overrides.circuits[circuit.key];

  if (circuit.spliced.length > 0) {
    // Nobody changes the cable to hang one more thing on it: cable and breaker stay the ones chosen without it.
    const before = circuit.devices.filter((id) => !circuit.spliced.includes(id));
    const pull = circuit.devices.reduce((total, id) => total + amps(id), 0) * circuit.volts * lineFactor(circuit.poles);
    circuit.suggested = sizeCircuit(caseOf(before.reduce((total, id) => total + loads.get(id)!, 0), farthest(before).worst, lit));
    load = caseOf(pull, worst, lit && circuit.spliced.every((id) => /light|sconce/.test(doc.devices.find((device) => device.id === id)!.kind)));
  }

  circuit.needed = sizeCircuit(load);

  if (mine || circuit.spliced.length > 0) {
    const chosen = judge(load, (mine?.section ?? circuit.suggested?.section ?? THICKEST) as Section, mine?.breaker ?? circuit.suggested?.breaker ?? BREAKERS[BREAKERS.length - 1]);
    circuit.sizing = chosen.sizing;
    circuit.faults = chosen.faults;

    if (circuit.needed && circuit.spliced.length > 0 && circuit.faults.length > 0) {
      circuit.faults.push(tr('with everything connected to it, it would need {0} mm² cable and a {1} A breaker', localMark(circuit.needed.section), circuit.needed.breaker));
    }
  }

  function farthest(ids: string[]): { worst: number; length: number } {
    const flow = new Map<number, number>();
    let largest = 0;
    let longest = 0;

    for (const id of ids) {
      path(index.get(id)!).forEach((node) => flow.set(node, (flow.get(node) ?? 0) + amps(id)));
    }

    for (const id of ids) {
      const own = path(index.get(id)!);
      let ampMetres = own.reduce((total, node) => total + (tree.up.get(node)?.conduit.length ?? 0) * flow.get(node)!, 0);
      let reach = metres(own);

      // The phase also goes down to the switch and comes back.
      for (const otherDevice of doc.devices.filter((device) => device.kind === 'switch' && device.controls.includes(id))) {
        const spur = path(index.get(otherDevice.id)!).filter((node) => !own.includes(node));
        ampMetres += metres(spur) * amps(id);
        reach += metres(spur);
      }

      largest = Math.max(largest, ampMetres);
      longest = Math.max(longest, reach);
    }

    return { worst: largest, length: longest };
  }
}

/** A conductor runs through a conduit when there are points of its net on both sides of it. */
function placeWires(doc: HouseDoc, circuits: Circuit[], conduits: Conduit[], trees: Map<string, Tree>, index: Map<string, number>): void {
  for (const circuit of circuits) {
    const tree = trees.get(circuit.id)!;
    const section = circuit.sizing?.section ?? OUTLET_SECTION;

    for (const net of wiringNets(doc, circuit)) {
      const points = [...new Set(net.points)].map((id) => index.get(id)!).filter((node) => node === 0 || tree.up.has(node));
      const below = new Map<number, number>();

      for (const start of points) {
        for (let node = start; tree.up.has(node); node = tree.up.get(node)!.from) {
          below.set(node, (below.get(node) ?? 0) + 1);
        }
      }

      below.forEach((count, position) => {
        if (count < points.length) {
          const wires = tree.up.get(position)!.conduit.wires;
          const size = net.role === 'earth' ? earthSection(section) : section;
          const same = wires.find((run) => run.circuit === circuit.id && run.role === net.role);

          if (same) {
            same.count += net.count;
          } else {
            wires.push({ circuit: circuit.id, role: net.role, count: net.count, section: size });
          }
        }
      });
    }
  }

  const sheathed = new Set(circuits.filter((circuit) => circuit.sheathed).map((circuit) => circuit.id));

  for (const conduit of conduits) {
    conduit.cables = conduit.circuits.filter((circuit) => sheathed.has(circuit)).map((circuit) => {
      const own = conduit.wires.filter((run) => run.circuit === circuit);

      return { circuit, cores: own.reduce((total, run) => total + run.count, 0), section: own.find((run) => run.role === 'phase')?.section ?? OUTLET_SECTION };
    }).filter((cable) => cable.cores > 0);
    const diameters = [...conduit.cables.map((cable) => cableDiameter(cable.section, cable.cores)), ...conduit.wires.filter((run) => !sheathed.has(run.circuit)).flatMap((run) => new Array<number>(run.count).fill(WIRE_DIAMETER[run.section]))];
    const size = conduitFor(diameters);
    conduit.suggested = size.dn;
    conduit.dn = doc.overrides.conduits[conduit.key] ?? size.dn;
    conduit.fill = fillOf(diameters, conduit.dn);
    conduit.limit = maxFill(diameters.length);
    conduit.fits = conduit.fill <= conduit.limit + ROUNDING;
  }
}

function cutWalls(doc: HouseDoc, project: Project): void {
  const walls = new Map(doc.walls.map((wall) => [wall.id, wall]));
  const add = (wall: Wall, cut: Omit<Cut, 'wall' | 'structural'>): void => {
    project.cuts.push({ ...cut, wall: wall.id, structural: wall.structural });
  };

  for (const otherDevice of doc.devices) {
    const wall = walls.get(otherDevice.wall);

    if (offWall(otherDevice) || !wall) {
      continue;
    }

    const mine = project.conduits.filter((conduit) => conduit.a === otherDevice.id || conduit.b === otherDevice.id);
    const fromBelow = (conduit: Conduit): boolean => conduit.via === 'riser' && doc.devices.find((device) => device.id === (conduit.a === otherDevice.id ? conduit.b : conduit.a))!.floor < otherDevice.floor;
    const up = mine.filter((conduit) => conduit.via === 'ceiling' || (conduit.via === 'riser' && !fromBelow(conduit)));
    const down = mine.filter((conduit) => conduit.via === 'floor' || fromBelow(conduit));

    if (down.length > 0) {
      const width = down.reduce((total, conduit) => total + conduit.dn / MM_PER_CM + 1, 1);
      add(wall, { kind: 'vertical', from: otherDevice.at - width / 2, to: otherDevice.at + width / 2, low: 0, high: otherDevice.height, width, depth: Math.max(...down.map((conduit) => conduit.dn)) / MM_PER_CM + COVER, side: otherDevice.side, device: otherDevice.id });
    }

    if (up.length > 0) {
      const drop = dropPosition(doc, otherDevice);
      const width = up.reduce((total, conduit) => total + conduit.dn / MM_PER_CM + 1, 1);
      const depth = Math.max(...up.map((conduit) => conduit.dn)) / MM_PER_CM + COVER;
      add(wall, { kind: 'vertical', from: drop.at - width / 2, to: drop.at + width / 2, low: otherDevice.height, high: doc.settings.ceiling, width, depth, side: otherDevice.side, device: otherDevice.id });

      if (drop.detour > 0) {
        add(wall, { kind: 'horizontal', from: Math.min(otherDevice.at, drop.at), to: Math.max(otherDevice.at, drop.at), low: otherDevice.height - width / 2, high: otherDevice.height + width / 2, width, depth, side: otherDevice.side, device: otherDevice.id });
      }

      if (drop.blocked) {
        project.checks.push({ level: 'error', text: tr('{0}: there is no way up the wall to the ceiling. Move the point.', otherDevice.id), target: otherDevice.id });
      }

      if (depth > wall.thick * DEEPEST_CHASE) {
        project.checks.push({ level: 'warning', text: tr('{0}: {1} cm groove in a {2} cm wall. That is more than a third of the thickness.', otherDevice.id, localMark(depth.toFixed(1)), wall.thick), target: otherDevice.id });
      }
    }

    const size = otherDevice.kind === 'board' ? { w: 38, h: 45, depth: 9, kind: 'board' as const } : { w: 8, h: 12, depth: 5.5, kind: 'box' as const };
    add(wall, { kind: size.kind, from: otherDevice.at - size.w / 2, to: otherDevice.at + size.w / 2, low: otherDevice.height - size.h / 2, high: otherDevice.height + size.h / 2, width: size.w, depth: size.depth, side: otherDevice.side, device: otherDevice.id });
  }

  for (const otherConduit of project.conduits.filter((conduit) => conduit.via === 'wall')) {
    const otherDevice = doc.devices.find((device) => device.id === otherConduit.a)!;
    const target = doc.devices.find((device) => device.id === otherConduit.b)!;
    const width = otherConduit.dn / MM_PER_CM + 2;
    const level = Math.abs(otherDevice.height - target.height) <= SAME_HEIGHT;
    add(walls.get(otherDevice.wall)!, {
      kind: level ? 'horizontal' : 'vertical',
      from: level ? Math.min(otherDevice.at, target.at) : otherDevice.at - width / 2,
      to: level ? Math.max(otherDevice.at, target.at) : otherDevice.at + width / 2,
      low: level ? otherDevice.height - width / 2 : Math.min(otherDevice.height, target.height),
      high: level ? otherDevice.height + width / 2 : Math.max(otherDevice.height, target.height),
      width,
      depth: otherConduit.dn / MM_PER_CM + COVER,
      side: otherDevice.side,
      device: otherDevice.id,
    });
  }

  const structural = new Set(project.cuts.filter((cut) => cut.structural).map((cut) => cut.wall));
  structural.forEach((wall) => project.checks.push({ level: 'error', text: tr('Wall {0} is structural and the project asks for a groove in it. Use surface trunking or move the points.', wall), target: wall }));
  // Broken masonry takes about 50% more room than it did in the wall.
  project.debris = (project.cuts.reduce((total, cut) => total + (cut.to - cut.from) * (cut.high - cut.low) * cut.depth, 0) / CM3_PER_M3) * DEBRIS_SWELL;
}

function mainSupply(doc: HouseDoc, project: Project): void {
  const general = project.circuits.filter((circuit) => circuit.kind !== 'dedicated').reduce((total, circuit) => total + circuit.va, 0);
  const dedicated = project.circuits.filter((circuit) => circuit.kind === 'dedicated');
  project.demand = general * generalDemand(general / VA_PER_KVA) + dedicated.reduce((total, circuit) => total + circuit.va, 0) * dedicatedDemand(dedicated.length);
  const value = voltages(doc.settings);
  const amps = value.phases === 3 ? project.demand / (3 * value.phase) : value.phases === 2 ? project.demand / (2 * value.phase) : project.demand / value.phase;
  const biggest = Math.max(0, ...project.circuits.map((circuit) => circuit.sizing?.breaker ?? 0));
  project.mainBreaker = BREAKERS.find((rating) => rating >= Math.max(amps, biggest, SMALLEST_MAIN)) ?? BREAKERS[BREAKERS.length - 1];
  const sizing = sizeCircuit({ va: project.mainBreaker, volts: 1, minSection: 10, minBreaker: project.mainBreaker, temperature: doc.settings.temperature, grouped: 1, ampMetres: 0 });
  project.mainSection = sizing?.section ?? THICKEST;
}

const COLOR: Record<Role, string> = { phase: tr('black (phase)'), neutral: tr('light blue (neutral)'), earth: tr('green (protective)'), switched: tr('white (switched)'), traveler: tr('yellow (traveler)') };
const SPARE = 1.1;
/** 30 cm left in the box at each end of a run, m. */
export const SLACK = 0.6;

function listMaterials(doc: HouseDoc, project: Project): Material[] {
  const list: Material[] = [];
  const add = (group: string, item: string, quantity: number, unit = tr('pcs')): void => {
    const same = list.find((material) => material.group === group && material.item === item);

    if (same) {
      same.quantity += quantity;
    } else if (quantity > 0) {
      list.push({ group, item, quantity, unit });
    }
  };

  for (const conduit of project.conduits) {
    add(tr('Conduits'), tr('Flexible corrugated conduit DN {0}', conduit.dn), conduit.length * SPARE, 'm');

    for (const cable of conduit.cables) {
      add(tr('Cables'), tr('Sheathed cable, {0} cores, {1} mm²', cable.cores, localMark(cable.section)), (conduit.length + SLACK) * SPARE, 'm');
    }

    for (const otherRun of conduit.wires.filter((run) => !conduit.cables.some((cable) => cable.circuit === run.circuit))) {
      add(tr('Cables'), tr('Flexible wire 750 V {0} mm² {1}', localMark(otherRun.section), COLOR[otherRun.role]), otherRun.count * (conduit.length + SLACK) * SPARE, 'm');
    }
  }

  for (const otherDevice of doc.devices) {
    if (otherDevice.kind === 'light') {
      add(tr('Boxes'), tr('Octagonal 4x4 ceiling box'), 1);
      add(tr('Fittings'), tr('Ceiling fixture or lampholder'), 1);
    } else if (onCeiling(otherDevice)) {
      add(tr('Boxes'), tr('Octagonal 4x4 ceiling box'), 1);
    } else if (inGround(otherDevice)) {
      add(tr('Boxes'), tr('4x2 floor box with cover'), 1);
    } else if (otherDevice.kind !== 'board') {
      add(tr('Boxes'), tr('4x2 flush box'), 1);
    }

    if (otherDevice.kind === 'sconce') {
      add(tr('Fittings'), tr('Wall light'), 1);
    } else if (otherDevice.kind === 'outlet') {
      add(tr('Fittings'), tr('Outlet 2P+T {0} A with plate', otherDevice.rating), 1);
    } else if (otherDevice.kind === 'switch') {
      const keys = Math.max(otherDevice.controls.length, 1);
      const three = otherDevice.controls.some((control) => doc.devices.filter((device) => device.kind === 'switch' && device.controls.includes(control)).length > 1);
      add(tr('Fittings'), tr('{0} switch, {1} {2}, with plate', three ? tr('three-way') : tr('single-pole'), keys, keys === 1 ? tr('gang') : tr('gangs')), 1);
    } else if (otherDevice.kind === 'appliance') {
      const amps = otherDevice.watts / (otherDevice.volts === 'line' ? LINE_VOLTAGE : voltages(doc.settings).phase);
      add(tr('Fittings'), amps > BIG_OUTLET_AMPS ? tr('Porcelain connector or terminal with blank plate and cable hole') : amps > OUTLET_AMPS ? tr('Outlet 2P+T 20 A with plate') : tr('Outlet 2P+T 10 A with plate'), 1);
    }
  }

  for (const circuit of project.circuits) {
    if (circuit.sizing) {
      add(tr('Panel'), tr('{0} breaker {1} A curve {2}', circuit.poles === 3 ? tr('three-pole') : circuit.poles === 2 ? tr('two-pole') : tr('one-pole'), circuit.sizing.breaker, curveOf(circuit)), 1);
    }
  }

  const value = voltages(doc.settings);
  add(tr('Panel'), tr('{0} main breaker {1} A curve C', value.phases === 3 ? tr('three-pole') : value.phases === 2 ? tr('two-pole') : tr('one-pole'), project.mainBreaker), 1);

  if (project.circuits.some((circuit) => circuit.residual)) {
    add(tr('Panel'), tr('RCD {0} {1} A 30 mA type A', value.phases === 1 ? tr('two-pole') : tr('four-pole'), Math.max(SMALLEST_MAIN, project.mainBreaker)), 1);
  }

  add(tr('Panel'), tr('SPD class II {0} V', value.phase === LOW_VOLTAGE ? SPD_VOLTS.low : SPD_VOLTS.high), value.phases + 1);
  const slots = project.circuits.reduce((total, circuit) => total + circuit.poles, 0) + 2 * value.phases + PROTECTION_SLOTS;
  const size = PANEL_SIZES.find((standard) => standard >= slots + SPARE_SLOTS) ?? PANEL_SIZES[PANEL_SIZES.length - 1];
  add(tr('Panel'), tr('Flush panel for {0} DIN breakers with busbars', size), 1);
  list.forEach((material) => {
    material.quantity = Math.ceil(material.quantity - ROUNDING);
  });

  return list.sort((left, right) => natural(left.group, right.group) || natural(left.item, right.item));
}

export interface WireTotal {
  circuit: Circuit;
  /** Metres of conductor by role, with the slack left in the boxes. */
  roles: Partial<Record<Role, number>>;
  total: number;
  /** Metres of conduit it runs through. */
  path: number;
}

/** How much wire each circuit takes, without the 10% bought to spare. */
export function wireTotals(project: Project): WireTotal[] {
  return project.circuits.map((circuit) => {
    const roles: WireTotal['roles'] = {};
    let total = 0;
    let path = 0;

    for (const otherConduit of project.conduits.filter((conduit) => conduit.circuits.includes(circuit.id))) {
      path += otherConduit.length;

      for (const otherRun of otherConduit.wires.filter((run) => run.circuit === circuit.id)) {
        const metres = otherRun.count * (otherConduit.length + SLACK);
        roles[otherRun.role] = (roles[otherRun.role] ?? 0) + metres;
        total += metres;
      }
    }

    return { circuit, roles, total, path };
  });
}

export const VIA_NAMES: Record<Conduit['via'], string> = { ceiling: tr('ceiling'), wall: tr('wall'), riser: tr('between floors'), floor: tr('floor') };

export const ROLE_NAMES: Record<Role, string> = { phase: tr('phase'), neutral: tr('neutral'), earth: tr('ground'), switched: tr('switched'), traveler: tr('traveler') };
const CUT_KINDS: Record<Cut['kind'], string> = { vertical: tr('vertical'), horizontal: tr('horizontal'), box: tr('box'), board: tr('panel') };
const round = (value: number): number => Math.round(value * CENTS) / CENTS;

export function circuitsCsv(project: Project): string {
  return csv([[tr('Circuit'), tr('Name'), tr('Load (VA)'), tr('Voltage (V)'), tr('Phases'), tr('Current (A)'), tr('Cable (mm²)'), tr('Breaker (A)'), tr('Drop (%)'), tr('RCD'), tr('Farthest point (m)'), tr('Total wire (m)')], ...wireTotals(project).map(({ circuit: circuit, total }) => [circuit.id, circuit.name, circuit.va, circuit.volts, circuit.phases, circuit.sizing ? round(circuit.sizing.current) : '', circuit.sizing?.section ?? '', circuit.sizing?.breaker ?? '', round((circuit.sizing?.dropShare ?? 0) * 100), circuit.residual ? tr('yes') : tr('no'), round(circuit.length), round(total)])]);
}

export function conduitsCsv(project: Project): string {
  return csv([[tr('Conduit run'), tr('From'), tr('To'), tr('Path'), tr('Length (m)'), tr('Diameter (mm)'), tr('Fill (%)'), tr('Circuit'), tr('Wire'), tr('Quantity'), tr('Section (mm²)'), tr('Metres of wire')], ...project.conduits.flatMap((conduit) => conduit.wires.map((run) => [conduit.id, conduit.a, conduit.b, VIA_NAMES[conduit.via], round(conduit.length), conduit.dn, round(conduit.fill * PERCENT), run.circuit, ROLE_NAMES[run.role], run.count, run.section, round(run.count * (conduit.length + SLACK))]))]);
}

export function cutsCsv(project: Project): string {
  return csv([[tr('Wall'), tr('Type'), tr('Point'), tr('From (cm)'), tr('To (cm)'), tr('Low height (cm)'), tr('High height (cm)'), tr('Width (cm)'), tr('Depth (cm)')], ...project.cuts.map((cut) => [cut.wall, CUT_KINDS[cut.kind], cut.device, ...[cut.from, cut.to, cut.low, cut.high, cut.width, cut.depth].map(round)])]);
}

export function materialsCsv(project: Project): string {
  return csv([[tr('Group'), tr('Item'), tr('Quantity'), tr('Unit')], ...project.materials.map((material) => [material.group, material.item, material.quantity, material.unit])]);
}
