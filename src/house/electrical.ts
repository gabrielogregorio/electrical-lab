import { csv } from '../csv';
import { localMark, tr } from '../i18n';
import { powered, readFeeds, type Feeds } from './feed';
import { onFloor } from './floors';
import { carries, connectionOf, devicePoint, inGround, offWall, onCeiling, voltages, wallLength, type Carried, type Connection, type Device, type HouseDoc, type Opening, type Wall } from './model';
import { WIRE_DIAMETER, cableDiameter, conduitFor, fillOf, judge, maxFill, type LoadCase, dedicatedDemand, earthSection, generalDemand, isWet, lightingLoad, maxPull, minimumOutlets, needsResidual, outletLoad, sizeCircuit, BREAKERS, type Section, type Sizing } from './norm';
import { detectRooms, inside, type Room } from './rooms';

export type CircuitKind = 'lighting' | 'outlets' | 'wet' | 'dedicated';

export interface Circuit {
  id: string;
  /** Stable while its first point exists. */
  key: string;
  /** What the calculation would pick, when the user picked something else. */
  suggested: Sizing | null;
  /** Rules broken by a manual choice. */
  faults: string[];
  name: string;
  kind: CircuitKind;
  volts: number;
  /** Phases that feed it. */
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
  /** Points without power and why. */
  dead: Map<string, string>;
  /** Points no conduit gets to. */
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

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

function assignLoads(doc: HouseDoc, roomOf: Map<string, Room | undefined>): Map<string, number> {
  const loads = new Map<string, number>();
  const count = new Map<string, number>();

  for (const d of doc.devices) {
    const room = roomOf.get(d.id);
    const key = room?.id ?? tr('outside');

    if (d.kind === 'light' || d.kind === 'sconce') {
      const same = doc.devices.filter((o) => (o.kind === 'light' || o.kind === 'sconce') && roomOf.get(o.id) === room).length;
      loads.set(d.id, room ? Math.max(lightingLoad(room.area) / same, 60) : 100);
    } else if (d.kind === 'outlet') {
      const k = count.get(key) ?? 0;
      count.set(key, k + 1);
      loads.set(d.id, outletLoad(room?.use ?? 'other', k));
    } else if (d.kind === 'appliance') {
      loads.set(d.id, d.watts);
    } else {
      loads.set(d.id, 0);
    }
  }

  return loads;
}

/** Items 4.2.5.5, 9.5.3.1 and 9.5.3.2: lighting apart from outlets, wet areas on their own, one circuit per appliance. */
export function divideCircuits(doc: HouseDoc, roomOf: Map<string, Room | undefined>, loads: Map<string, number>, host: Map<string, string> = new Map()): Circuit[] {
  const own = doc.devices.filter((d) => !host.has(d.id));
  const v = voltages(doc.settings);
  const circuits: Circuit[] = [];
  const make = (kind: CircuitKind, name: string, link: Connection): Circuit => {
    const c: Circuit = { id: '', key: '', suggested: null, faults: [], spliced: [], given: {}, needed: null, name, kind, volts: link.volts, poles: link.poles, neutral: link.neutral, earth: link.earth, sheathed: kind !== 'lighting' && doc.settings.cabling === 'multi', devices: [], va: 0, residual: false, phases: '', sizing: null, grouped: 1, length: 0 };
    circuits.push(c);

    return c;
  };
  const pack = (kind: CircuitKind, label: string, devices: Device[], limitAmps: number): void => {
    const several = doc.floors.length > 1;
    const byRoom = new Map<string, Device[]>();
    [...devices].sort((a, b) => a.floor - b.floor).forEach((d) => {
      const key = `${d.floor}|${roomOf.get(d.id)?.name ?? tr('Outdoor')}`;
      byRoom.set(key, [...(byRoom.get(key) ?? []), d]);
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

      const va = list.reduce((s, d) => s + loads.get(d.id)!, 0);

      // Keeps a room together when it fits in one circuit.
      if (current && current.va + va > limitAmps * v.phase && va <= limitAmps * v.phase) {
        current = null;
      }

      for (const d of list) {
        const add = loads.get(d.id)!;

        if (!current || current.va + add > limitAmps * v.phase) {
          current = make(kind, label, connectionOf(doc.settings));
          names = [];
        }

        current.devices.push(d.id);
        current.va += add;

        if (!names.includes(room)) {
          names.push(room);
          current.name = `${label} ${names.join(', ')}${several ? ` (${doc.floors[floor]})` : ''}`;
        }

        const use = roomOf.get(d.id)?.use;
        current.residual ||= use ? needsResidual(use) && !(kind === 'lighting' && use !== 'bathroom' && doc.settings.ceiling >= 250) : true;
      }
    }
  };
  pack('lighting', tr('Lighting'), own.filter((d) => d.kind === 'light' || d.kind === 'sconce'), 10);
  const outlets = own.filter((d) => d.kind === 'outlet');
  pack('outlets', tr('Outlets'), outlets.filter((d) => !isWet(roomOf.get(d.id)?.use ?? 'other')), 10);
  pack('wet', tr('Outlets'), outlets.filter((d) => isWet(roomOf.get(d.id)?.use ?? 'other')), 16);

  for (const d of own.filter((q) => q.kind === 'appliance')) {
    const room = roomOf.get(d.id);
    const c = make('dedicated', `${d.name}${room ? ` ${room.name}` : ''}`, connectionOf(doc.settings, d));
    c.devices.push(d.id);
    c.va = d.watts;
    c.residual = room ? needsResidual(room.use) : true;
  }

  for (const d of doc.devices.filter((q) => host.has(q.id))) {
    const c = circuits.find((q) => q.devices.includes(host.get(d.id)!))!;
    const wanted = connectionOf(doc.settings, d.kind === 'appliance' ? d : undefined);
    const given = wanted.poles === 1 && c.poles > 1 && c.neutral ? v.phase : c.volts;

    // A heater takes power with the square of the voltage.
    if (d.kind === 'appliance') {
      loads.set(d.id, d.watts * (given / wanted.volts) ** 2);
    }

    c.name = `${c.name} + ${d.name || d.id}`;
    c.given[d.id] = given;
    c.spliced.push(d.id);
    c.devices.push(d.id);
    c.va += loads.get(d.id)!;
  }

  circuits.forEach((c, k) => {
    c.id = String(k + 1);
    c.key = `${c.kind}:${c.devices[0]}`;
  });

  return circuits;
}

const top = (o: Opening): number => o.sill + o.height;

/** Where the vertical cut of a wall point goes: straight up, unless a door or window is in the way. */
export function dropPosition(doc: HouseDoc, d: Device): { at: number; detour: number; blocked: boolean } {
  const wall = doc.walls.find((w) => w.id === d.wall);
  const list = doc.openings.filter((o) => o.wall === d.wall && top(o) > d.height);
  const clash = (at: number): Opening | undefined => list.find((o) => Math.abs(at - o.at) < o.width / 2 + 5);
  const hit = clash(d.at);

  if (!hit || !wall) {
    return { at: d.at, detour: 0, blocked: false };
  }

  const options = list.flatMap((o) => [o.at - o.width / 2 - 10, o.at + o.width / 2 + 10]).filter((at) => at > 5 && at < wallLength(wall) - 5 && !clash(at) && clearPath(doc, d.wall, d.at, at, d.height));
  options.sort((a, b) => Math.abs(a - d.at) - Math.abs(b - d.at));

  return options.length > 0 ? { at: options[0], detour: Math.abs(options[0] - d.at), blocked: false } : { at: d.at, detour: 0, blocked: true };
}

function clearPath(doc: HouseDoc, wall: string, a: number, b: number, height: number): boolean {
  return !doc.openings.some((o) => o.wall === wall && o.sill < height + 5 && top(o) > height - 5 && o.at + o.width / 2 > Math.min(a, b) && o.at - o.width / 2 < Math.max(a, b));
}

interface Candidate {
  to: number;
  key: string;
  via: Conduit['via'];
  length: number;
  bends: number;
}

/** A wall point can be fed from the slab below when nothing opens under it. */
export const reachableFromBelow = (doc: HouseDoc, d: Device): boolean => !onCeiling(d) && !doc.openings.some((o) => o.wall === d.wall && Math.abs(o.at - d.at) < o.width / 2 + 5 && o.sill < d.height);

function candidates(doc: HouseDoc, boxes: Device[]): Candidate[][] {
  const pos = boxes.map((d) => devicePoint(doc, d));
  const drops = boxes.map((d) => {
    if (offWall(d)) {
      return { length: 0, bends: 0 };
    }

    const p = dropPosition(doc, d);

    return { length: (doc.settings.ceiling - d.height + p.detour) / 100, bends: p.detour > 0 ? 3 : 1 };
  });
  const below = boxes.map((d) => reachableFromBelow(doc, d));
  const list: Candidate[][] = boxes.map(() => []);

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const [a, b] = [boxes[i], boxes[j]];
      const plan = Math.hypot(pos[i][0] - pos[j][0], pos[i][1] - pos[j][1]) / 100;

      if (a.floor !== b.floor) {
        const [low, high] = a.floor < b.floor ? [i, j] : [j, i];

        if (boxes[high].floor - boxes[low].floor === 1 && below[high] && !inGround(boxes[low])) {
          const e = { key: `${i}-${j}-r`, via: 'riser' as const, length: plan + drops[low].length + (doc.settings.slab + boxes[high].height) / 100, bends: drops[low].bends + 1 };
          list[i].push({ ...e, to: j });
          list[j].push({ ...e, to: i });
        }

        continue;
      }

      const options: Omit<Candidate, 'to'>[] = [];

      if (!inGround(a) && !inGround(b)) {
        options.push({ key: `${i}-${j}-c`, via: 'ceiling', length: plan + drops[i].length + drops[j].length, bends: drops[i].bends + drops[j].bends });
      } else if (below[i] && below[j]) {
        options.push({ key: `${i}-${j}-f`, via: 'floor', length: plan + (a.height + b.height) / 100, bends: 2 });
      }

      if (!offWall(a) && !offWall(b) && a.wall === b.wall) {
        const along = Math.abs(a.at - b.at);
        const rise = Math.abs(a.height - b.height);
        const level = rise <= 5 && along <= 250 && clearPath(doc, a.wall, a.at, b.at, a.height);
        const stacked = along <= 15 && !doc.openings.some((o) => o.wall === a.wall && Math.abs(o.at - a.at) < o.width / 2 && top(o) > Math.min(a.height, b.height) && o.sill < Math.max(a.height, b.height));

        if (level || stacked) {
          options.push({ key: `${i}-${j}-w`, via: 'wall', length: (along + rise) / 100, bends: 0 });
        }
      }

      for (const o of options) {
        list[i].push({ ...o, to: j });
        list[j].push({ ...o, to: i });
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
  const index = new Map(boxes.map((b, k) => [b.id, k]));
  /** Boxes that may only be entered from a chosen one. */
  const only = boxes.map((b) => (parent.has(b.id) ? index.get(parent.get(b.id)!)! : -1));
  const lanes = new Map<string, Conduit[]>();
  const conduits: Conduit[] = [];
  const trees = new Map<string, Tree>();
  const limit = Math.max(doc.settings.maxCircuitsPerConduit, 1);
  const pass = boxes.map((b) => (b.kind === 'light' ? 0 : b.kind === 'appliance' ? 50 : 0.8));

  for (const c of circuits) {
    const tree: Tree = { up: new Map() };
    trees.set(c.id, tree);
    const reached = new Set([0]);
    const pending = new Set(terminals.get(c.id)!.map((id) => index.get(id)!));
    pending.delete(0);

    while (pending.size > 0) {
      const cost = new Float64Array(boxes.length).fill(Infinity);
      const back = new Map<number, { from: number; edge: Candidate }>();
      const done = new Uint8Array(boxes.length);
      reached.forEach((k) => {
        cost[k] = 0;
      });
      let goal = -1;

      for (;;) {
        let k = -1;

        for (let i = 0; i < boxes.length; i += 1) {
          if (!done[i] && cost[i] < Infinity && (k < 0 || cost[i] < cost[k])) {
            k = i;
          }
        }

        if (k < 0) {
          break;
        }

        done[k] = 1;

        if (pending.has(k)) {
          goal = k;
          break;
        }

        for (const e of graph[k]) {
          if (reached.has(e.to) || (only[e.to] >= 0 && only[e.to] !== k)) {
            continue;
          }

          const open = lanes.get(e.key)?.some((l) => l.circuits.length < limit);
          const price = open ? e.length * 0.3 : e.length * (e.via === 'wall' ? 1.6 : 1) + (e.via === 'riser' ? 2 : 1);
          const total = cost[k] + price + (reached.has(k) ? 0 : pass[k]);

          if (total < cost[e.to]) {
            cost[e.to] = total;
            back.set(e.to, { from: k, edge: e });
          }
        }
      }

      if (goal < 0) {
        break;
      }

      for (let k = goal; !reached.has(k); ) {
        const { from, edge } = back.get(k)!;
        const lane = lanes.get(edge.key) ?? [];
        lanes.set(edge.key, lane);
        let conduit = lane.find((l) => l.circuits.length < limit);

        if (!conduit) {
          conduit = { id: `EL${conduits.length + 1}`, a: boxes[from].id, b: boxes[k].id, via: edge.via, length: edge.length, bends: edge.bends, circuits: [], wires: [], cables: [], key: `${[boxes[from].id, boxes[k].id].sort().join('-')}:${edge.via}:${lane.length}`, dn: 20, suggested: 20, fill: 0, limit: 0.4, fits: true };
          lane.push(conduit);
          conduits.push(conduit);
        }

        conduit.circuits.push(c.id);
        tree.up.set(k, { from, conduit });
        reached.add(k);
        pending.delete(k);
        k = from;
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

/** Electrical nets of a circuit: who must be joined by which conductor. */
export function wiringNets(doc: HouseDoc, circuit: Circuit): Net[] {
  const board = doc.devices.find((d) => d.kind === 'board')!.id;

  const lit = (id: string): boolean => /light|sconce/.test(doc.devices.find((d) => d.id === id)?.kind ?? '');

  const byId = new Map(doc.devices.map((d) => [d.id, d]));
  const has = (id: string, role: Carried): boolean => carries(doc.settings, byId.get(id)!, role);
  /** The board and every point that gets this conductor. */
  const reach = (role: Carried): string[] => [board, ...circuit.devices.filter((id) => has(id, role)), ...(role === 'phase' ? [] : doc.devices.filter((d) => d.kind === 'switch' && circuit.devices.includes(d.controls[0]) && has(d.id, role)).map((d) => d.id))];
  const rest: Net[] = [...(circuit.neutral ? [{ role: 'neutral' as const, points: reach('neutral'), count: 1 }] : []), ...(circuit.earth ? [{ role: 'earth' as const, points: reach('earth'), count: 1 }] : [])];

  if (!circuit.devices.some(lit)) {
    return [{ role: 'phase', points: reach('phase'), count: circuit.poles }, ...rest];
  }

  const nets: Net[] = [];
  const live = new Set([board]);
  const groups = new Map<string, { switches: string[]; lights: string[] }>();

  for (const light of circuit.devices.filter((id) => has(id, 'phase'))) {
    const switches = doc.devices.filter((d) => lit(light) && d.kind === 'switch' && d.controls.includes(light)).map((d) => d.id);

    if (switches.length === 0) {
      live.add(light);
      continue;
    }

    const key = switches.join('+');
    const g = groups.get(key) ?? { switches, lights: [] };
    g.lights.push(light);
    groups.set(key, g);
  }

  for (const g of groups.values()) {
    live.add(g.switches[0]);

    for (let k = 1; k < g.switches.length; k += 1) {
      nets.push({ role: 'traveler', points: [g.switches[k - 1], g.switches[k]], count: 2 });
    }

    nets.push({ role: 'switched', points: [g.switches[g.switches.length - 1], ...g.lights], count: 1 });
  }

  // The switch opens one phase only; any other goes straight to every point.
  return [{ role: 'phase', points: [...live], count: 1 }, ...(circuit.poles > 1 ? [{ role: 'phase' as const, points: reach('phase'), count: circuit.poles - 1 }] : []), ...rest, ...nets];
}

function switchesOf(doc: HouseDoc, c: Circuit): string[] {
  return doc.devices.filter((d) => d.kind === 'switch' && d.controls.some((l) => c.devices.includes(l))).map((d) => d.id);
}

export function designProject(house: HouseDoc): Project {
  const feeds = readFeeds(house);
  const doc = powered(house, feeds.dead);
  const rooms = doc.floors.flatMap((_, floor) => detectRooms(onFloor(doc, floor)).map((r) => ({ ...r, floor, id: r.tag ? r.id : `${r.id}-${floor}` })));
  const roomOf = new Map(house.devices.map((d) => {
    const [x, y] = devicePoint(doc, d, 8);

    return [d.id, rooms.find((r) => r.floor === d.floor && inside(r.polygon, x, y))] as const;
  }));
  const loads = assignLoads(doc, roomOf);
  const circuits = divideCircuits(doc, roomOf, loads, feeds.host);
  circuits.forEach((c) => {
    c.earth = doc.devices.some((d) => (c.devices.includes(d.id) || (d.kind === 'switch' && c.devices.includes(d.controls[0]))) && carries(doc.settings, d, 'earth'));
  });
  const board = doc.devices.find((d) => d.kind === 'board');
  const checks: Check[] = [];
  const project: Project = { rooms, roomOf, floorOf: new Map(house.devices.map((d) => [d.id, d.floor])), loads, dead: feeds.dead, lost: [], circuits, conduits: [], cuts: [], checks, materials: [], installed: circuits.reduce((s, c) => s + c.va, 0), demand: 0, mainBreaker: 0, mainSection: 10, phaseLoad: {}, debris: 0 };
  checkRooms(doc, project);
  checkFeeds(house, project, feeds);

  if (!board) {
    project.lost = doc.devices.map((d) => d.id);

    if (doc.devices.length > 0) {
      checks.unshift({ level: 'error', text: tr('The distribution panel is missing. Without it there is no route and no sizing.') });
    }

    return project;
  }

  const boxes = [board, ...doc.devices.filter((d) => d.kind !== 'board')];
  const index = new Map(boxes.map((b, k) => [b.id, k]));
  const terminals = new Map(circuits.map((c) => [c.id, [...c.devices, ...switchesOf(doc, c)]]));
  const { conduits, trees } = route(doc, boxes, circuits, terminals, feeds.parent);
  project.conduits = conduits;
  balance(doc, project);

  for (const c of circuits) {
    const lost = terminals.get(c.id)!.filter((id) => id !== board.id && !trees.get(c.id)!.up.has(index.get(id)!));

    project.lost.push(...lost);
    const hard = lost.find((id) => feeds.parent.has(id));

    if (hard) {
      checks.push({ level: 'error', text: tr('{0}: it can\'t be fed straight from {1}. Choose another point or go back to Automatic.', hard, feeds.parent.get(hard)), target: hard });
    } else if (lost.length > 0) {
      checks.push({ level: 'error', text: tr('Circuit {0} ({1}): there is no way to take the conduit to {2}. Put a switch or an outlet on a wall of that floor, away from doors.', c.id, c.name, lost.join(', ')), target: lost[0] });
    }

    sizeOne(doc, c, trees.get(c.id)!, index, loads);

    c.faults.forEach((f) => checks.push({ level: 'error', text: tr('Circuit {0} ({1}): {2}.', c.id, c.name, f), target: c.devices[0] }));

    if (!c.sizing) {
      checks.push({ level: 'error', text: tr('Circuit {0} ({1}): no section up to 50 mm² is enough.', c.id, c.name), target: c.devices[0] });
    }

    if (c.poles > voltages(doc.settings).phases) {
      checks.push({ level: 'error', text: tr('{0}: needs {1} phases and the supply has {2}.', c.name, c.poles, voltages(doc.settings).phases), target: c.devices[0] });
    }

    if (c.kind === 'dedicated' && c.poles === 1 && c.volts === 127 && c.va > 3000) {
      checks.push({ level: 'warning', text: tr('{0}: {1} W at 127 V needs thick cable. Prefer 220 V.', c.name, c.va), target: c.devices[0] });
    }
  }

  placeWires(doc, circuits, conduits, trees, index);
  cutWalls(doc, project);
  mainSupply(doc, project);

  for (const e of conduits) {
    if (!e.fits) {
      checks.push({ level: 'error', text: tr('Conduit {0}: {1}% full at DN {2}, the limit is {3}%. {4}', e.id, Math.round(e.fill * 100), e.dn, Math.round(e.limit * 100), e.dn < e.suggested ? tr('Use DN {0}.', e.suggested) : tr('Split the circuits.')), ref: '6.2.11.1.6', target: e.a });
    }

    if (e.length > maxPull(e.bends)) {
      checks.push({ level: 'warning', text: tr('Conduit {0} ({1} to {2}): {3} m with {4} bends. The limit is {5} m; add a pull box.', e.id, e.a, e.b, localMark(e.length.toFixed(1)), e.bends, maxPull(e.bends)), ref: '6.2.11.1.6', target: e.a });
    }
  }

  const under = conduits.filter((e) => e.via === 'floor');

  if (under.length > 0) {
    checks.push({ level: 'warning', text: tr('{0} {1} through the floor ({2}). Lay the conduit before the screed or expect to break the floor.', under.length, under.length === 1 ? tr('run goes') : tr('runs go'), under.map((e) => e.id).join(', ')), target: under[0].id });
  }

  project.materials = listMaterials(doc, project);

  return project;
}

function checkRooms(doc: HouseDoc, p: Project): void {
  for (const room of p.rooms) {
    const r = doc.floors.length > 1 ? { ...room, name: `${room.name}, ${doc.floors[room.floor]}` } : room;
    const here = doc.devices.filter((d) => p.roomOf.get(d.id) === room);

    if (!r.tag) {
      p.checks.push({ level: 'warning', text: tr('Room of {0} m² without a name and use. The load estimate depends on it.', localMark(r.area.toFixed(1))), target: r.id });
      continue;
    }

    if (!here.some((d) => d.kind === 'light') && r.use !== 'outdoor') {
      p.checks.push({ level: 'error', text: tr('{0}: no light point on the ceiling.', r.name), ref: '9.5.2.1.1', target: r.id });
    }

    const wanted = minimumOutlets(r.use, r.area, r.perimeter);
    const has = here.filter((d) => d.kind === 'outlet').length;

    if (has < wanted) {
      p.checks.push({ level: 'error', text: tr('{0}: has {1} {2}, the minimum is {3}.', r.name, has, has === 1 ? tr('outlet') : tr('outlets'), wanted), ref: '9.5.2.2.1', target: r.id });
    }

    if (r.use === 'bathroom' && !here.some((d) => d.kind === 'appliance')) {
      p.checks.push({ level: 'warning', text: tr('{0}: no electric shower in the project. Make sure the water is heated some other way.', r.name), target: r.id });
    }
  }

  for (const d of doc.devices) {
    if ((d.kind === 'light' || d.kind === 'sconce') && !doc.devices.some((s) => s.kind === 'switch' && s.controls.includes(d.id))) {
      p.checks.push({ level: 'error', text: tr('{0}: light without a switch.', d.id), ref: '9.5.2.1.1', target: d.id });
    }

    if (d.kind === 'switch' && !d.controls.some((c) => doc.devices.some((l) => l.id === c))) {
      p.checks.push({ level: 'warning', text: tr('{0}: switch that controls nothing.', d.id), target: d.id });
    }

    const o = offWall(d) ? undefined : doc.openings.find((q) => q.wall === d.wall && Math.abs(q.at - d.at) < q.width / 2 && d.height > q.sill && d.height < top(q));

    if (o) {
      p.checks.push({ level: 'error', text: tr('{0} is inside a {1}.', d.id, o.kind === 'window' ? tr('window') : tr('door')), target: d.id });
    }
  }
}

/** What the choices made by hand break. */
function checkFeeds(doc: HouseDoc, p: Project, feeds: Feeds): void {
  const byId = new Map(doc.devices.map((d) => [d.id, d]));

  for (const [id, why] of feeds.dead) {
    p.checks.push(byId.get(id)!.feed === 'off' ? { level: 'warning', text: tr('{0}: not connected. It is left out of the calculation and of the material list.', id), target: id } : { level: 'error', text: tr('{0}: no power, {1}.', id, why), target: id });
  }

  for (const d of doc.devices.filter((q) => inGround(q) && !feeds.dead.has(q.id))) {
    const use = p.roomOf.get(d.id)?.use;

    if (use && needsResidual(use)) {
      p.checks.push({ level: 'warning', text: tr('{0}: floor outlet in a place that gets wet. Use a box with a sealed cover or move it up to the wall.', d.id), target: d.id });
    }
  }

  const bare: string[] = [];

  for (const c of p.circuits) {
    for (const d of c.devices.map((id) => byId.get(id)!)) {
      if (!carries(doc.settings, d, 'phase')) {
        p.checks.push({ level: 'error', text: tr('{0}: no phase, it doesn\'t work.', d.name || d.id), target: d.id });
      }

      if (c.neutral && !carries(doc.settings, d, 'neutral')) {
        p.checks.push({ level: 'error', text: tr('{0}: no neutral, it doesn\'t work.', d.name || d.id), target: d.id });
      }

      if (!carries(doc.settings, d, 'earth')) {
        if (d.wires?.earth === false || (d.kind === 'appliance' && d.link !== 'auto')) {
          p.checks.push({ level: 'error', text: tr('{0}: connection without ground. The standard asks for the protective conductor at every point.', d.name || d.id), target: d.id });
        } else {
          bare.push(d.id);
        }
      }
    }

    for (const id of c.spliced) {
      const d = byId.get(id)!;
      const add = (level: Check['level'], text: string, ref?: string): void => {
        p.checks.push({ level, text: tr('{0}, connected to circuit {1}: {2}', d.name || id, c.id, text), ref, target: id });
      };
      const wanted = connectionOf(doc.settings, d.kind === 'appliance' ? d : undefined);
      const use = p.roomOf.get(id)?.use;
      const light = d.kind === 'light' || d.kind === 'sconce';

      if (c.given[id] > wanted.volts * 1.2) {
        add('error', tr('gets {0} V and is made for {1} V. {2}.', c.given[id], wanted.volts, d.kind === 'outlet' ? tr('Whatever is plugged in there burns') : tr('It burns')));
      } else if (c.given[id] < wanted.volts * 0.8) {
        add('error', tr('gets {0} V and is made for {1} V. It works weakly or doesn\'t turn on.', c.given[id], wanted.volts));
      }

      if (wanted.poles === 3 && c.poles < 3) {
        add('error', tr('needs three phases and the circuit doesn\'t have them.'));
      }

      if (d.kind === 'appliance' && d.watts / wanted.volts / (wanted.poles === 3 ? Math.sqrt(3) : 1) > 10) {
        add('error', tr('equipment above 10 A needs a circuit of its own.'), '9.5.3.1');
      } else if (d.kind === 'outlet' && use && isWet(use) && c.kind !== 'wet') {
        add('warning', tr('an outlet in a kitchen, laundry or similar must have a circuit apart from the others.'), '9.5.3.2');
      } else if (light !== (c.kind === 'lighting')) {
        add('warning', tr('lights and outlets on the same circuit. The standard only accepts it in limited cases.'), '9.5.3.3');
      }

      if (!c.residual && (use ? needsResidual(use) && !(light && use !== 'bathroom') : true)) {
        add('error', tr('loses the RCD protection, which is mandatory in this place.'), '5.1.3.2');
      }
    }
  }

  // The rule of the house is one choice, so it is one line and not one for each point.
  if (bare.length > 0) {
    p.checks.push({ level: 'error', text: tr('{0} {1} without ground, by the rule chosen for the house. The standard asks for the protective conductor at every point.', bare.length, bare.length === 1 ? tr('point') : tr('points')) });
  }
}

function balance(doc: HouseDoc, p: Project): void {
  const names = ['A', 'B', 'C'].slice(0, voltages(doc.settings).phases);
  const load: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));

  for (const c of [...p.circuits].sort((a, b) => b.va - a.va)) {
    const order = [...names].sort((a, b) => load[a] - load[b] || natural(a, b));
    const used = order.slice(0, c.poles).sort();
    used.forEach((n) => {
      load[n] += c.va / used.length;
    });
    c.phases = used.join('');
  }

  p.phaseLoad = load;
}

function sizeOne(doc: HouseDoc, c: Circuit, tree: Tree, index: Map<string, number>, loads: Map<string, number>): void {
  const path = (k: number): number[] => {
    const list = [k];

    while (tree.up.has(list[list.length - 1])) {
      list.push(tree.up.get(list[list.length - 1])!.from);
    }

    return list;
  };
  const metres = (nodes: number[]): number => nodes.reduce((s, k) => s + (tree.up.get(k)?.conduit.length ?? 0), 0);
  const amps = (id: string): number => {
    const three = c.poles === 3 && (!(id in c.given) || connectionOf(doc.settings, doc.devices.find((d) => d.id === id)).poles === 3);

    return loads.get(id)! / (c.given[id] ?? c.volts) / (three ? Math.sqrt(3) : 1);
  };
  const { worst, length } = farthest(c.devices);
  c.length = length;

  for (const { conduit } of tree.up.values()) {
    c.grouped = Math.max(c.grouped, conduit.circuits.length);
  }

  const lit = c.kind === 'lighting';
  const caseOf = (va: number, ampMetres: number, light: boolean): LoadCase => ({ va, volts: c.volts, minSection: light ? 1.5 : 2.5, minBreaker: light ? 10 : 16, temperature: doc.settings.temperature, grouped: c.grouped, ampMetres, threePhase: c.poles === 3, sheathed: c.sheathed });
  let load = caseOf(c.va, worst, lit);
  c.suggested = sizeCircuit(load);
  c.sizing = c.suggested;
  const mine = doc.overrides.circuits[c.key];

  if (c.spliced.length > 0) {
    // Nobody changes the cable to hang one more thing on it: cable and breaker stay the ones chosen without it.
    const before = c.devices.filter((id) => !c.spliced.includes(id));
    const pull = c.devices.reduce((s, id) => s + amps(id), 0) * c.volts * (c.poles === 3 ? Math.sqrt(3) : 1);
    c.suggested = sizeCircuit(caseOf(before.reduce((s, id) => s + loads.get(id)!, 0), farthest(before).worst, lit));
    load = caseOf(pull, worst, lit && c.spliced.every((id) => /light|sconce/.test(doc.devices.find((d) => d.id === id)!.kind)));
  }

  c.needed = sizeCircuit(load);

  if (mine || c.spliced.length > 0) {
    const chosen = judge(load, (mine?.section ?? c.suggested?.section ?? 50) as Section, mine?.breaker ?? c.suggested?.breaker ?? BREAKERS[BREAKERS.length - 1]);
    c.sizing = chosen.sizing;
    c.faults = chosen.faults;

    if (c.needed && c.spliced.length > 0 && c.faults.length > 0) {
      c.faults.push(tr('with everything connected to it, it would need {0} mm² cable and a {1} A breaker', localMark(c.needed.section), c.needed.breaker));
    }
  }

  /** Worst voltage drop, in ampere metres, and the longest way to the board. */
  function farthest(ids: string[]): { worst: number; length: number } {
    const flow = new Map<number, number>();
    let worst = 0;
    let longest = 0;

    for (const id of ids) {
      path(index.get(id)!).forEach((k) => flow.set(k, (flow.get(k) ?? 0) + amps(id)));
    }

    for (const id of ids) {
      const own = path(index.get(id)!);
      let ampMetres = own.reduce((s, k) => s + (tree.up.get(k)?.conduit.length ?? 0) * flow.get(k)!, 0);
      let length = metres(own);

      // The phase also goes down to the switch and comes back.
      for (const s of doc.devices.filter((d) => d.kind === 'switch' && d.controls.includes(id))) {
        const spur = path(index.get(s.id)!).filter((k) => !own.includes(k));
        ampMetres += metres(spur) * amps(id);
        length += metres(spur);
      }

      worst = Math.max(worst, ampMetres);
      longest = Math.max(longest, length);
    }

    return { worst, length: longest };
  }
}

/** A conductor runs through a conduit when there are points of its net on both sides of it. */
function placeWires(doc: HouseDoc, circuits: Circuit[], conduits: Conduit[], trees: Map<string, Tree>, index: Map<string, number>): void {
  for (const c of circuits) {
    const tree = trees.get(c.id)!;
    const section = c.sizing?.section ?? 2.5;

    for (const net of wiringNets(doc, c)) {
      const points = [...new Set(net.points)].map((id) => index.get(id)!).filter((k) => k === 0 || tree.up.has(k));
      const below = new Map<number, number>();

      for (const start of points) {
        for (let k = start; tree.up.has(k); k = tree.up.get(k)!.from) {
          below.set(k, (below.get(k) ?? 0) + 1);
        }
      }

      below.forEach((count, k) => {
        if (count < points.length) {
          const wires = tree.up.get(k)!.conduit.wires;
          const size = net.role === 'earth' ? earthSection(section) : section;
          const same = wires.find((w) => w.circuit === c.id && w.role === net.role);

          if (same) {
            same.count += net.count;
          } else {
            wires.push({ circuit: c.id, role: net.role, count: net.count, section: size });
          }
        }
      });
    }
  }

  const sheathed = new Set(circuits.filter((c) => c.sheathed).map((c) => c.id));

  for (const e of conduits) {
    e.cables = e.circuits.filter((c) => sheathed.has(c)).map((circuit) => {
      const own = e.wires.filter((w) => w.circuit === circuit);

      return { circuit, cores: own.reduce((s, w) => s + w.count, 0), section: own.find((w) => w.role === 'phase')?.section ?? 2.5 };
    }).filter((c) => c.cores > 0);
    const diameters = [...e.cables.map((c) => cableDiameter(c.section, c.cores)), ...e.wires.filter((w) => !sheathed.has(w.circuit)).flatMap((w) => new Array<number>(w.count).fill(WIRE_DIAMETER[w.section]))];
    const size = conduitFor(diameters);
    e.suggested = size.dn;
    e.dn = doc.overrides.conduits[e.key] ?? size.dn;
    e.fill = fillOf(diameters, e.dn);
    e.limit = maxFill(diameters.length);
    e.fits = e.fill <= e.limit + 1e-9;
  }
}

function cutWalls(doc: HouseDoc, p: Project): void {
  const walls = new Map(doc.walls.map((w) => [w.id, w]));
  const add = (wall: Wall, cut: Omit<Cut, 'wall' | 'structural'>): void => {
    p.cuts.push({ ...cut, wall: wall.id, structural: wall.structural });
  };

  for (const d of doc.devices) {
    const wall = walls.get(d.wall);

    if (offWall(d) || !wall) {
      continue;
    }

    const mine = p.conduits.filter((e) => e.a === d.id || e.b === d.id);
    const fromBelow = (e: Conduit): boolean => e.via === 'riser' && doc.devices.find((q) => q.id === (e.a === d.id ? e.b : e.a))!.floor < d.floor;
    const up = mine.filter((e) => e.via === 'ceiling' || (e.via === 'riser' && !fromBelow(e)));
    const down = mine.filter((e) => e.via === 'floor' || fromBelow(e));

    if (down.length > 0) {
      const width = down.reduce((s, e) => s + e.dn / 10 + 1, 1);
      add(wall, { kind: 'vertical', from: d.at - width / 2, to: d.at + width / 2, low: 0, high: d.height, width, depth: Math.max(...down.map((e) => e.dn)) / 10 + 1.5, side: d.side, device: d.id });
    }

    if (up.length > 0) {
      const drop = dropPosition(doc, d);
      const width = up.reduce((s, e) => s + e.dn / 10 + 1, 1);
      const depth = Math.max(...up.map((e) => e.dn)) / 10 + 1.5;
      add(wall, { kind: 'vertical', from: drop.at - width / 2, to: drop.at + width / 2, low: d.height, high: doc.settings.ceiling, width, depth, side: d.side, device: d.id });

      if (drop.detour > 0) {
        add(wall, { kind: 'horizontal', from: Math.min(d.at, drop.at), to: Math.max(d.at, drop.at), low: d.height - width / 2, high: d.height + width / 2, width, depth, side: d.side, device: d.id });
      }

      if (drop.blocked) {
        p.checks.push({ level: 'error', text: tr('{0}: there is no way up the wall to the ceiling. Move the point.', d.id), target: d.id });
      }

      if (depth > wall.thick / 3) {
        p.checks.push({ level: 'warning', text: tr('{0}: {1} cm groove in a {2} cm wall. That is more than a third of the thickness.', d.id, localMark(depth.toFixed(1)), wall.thick), target: d.id });
      }
    }

    const size = d.kind === 'board' ? { w: 38, h: 45, depth: 9, kind: 'board' as const } : { w: 8, h: 12, depth: 5.5, kind: 'box' as const };
    add(wall, { kind: size.kind, from: d.at - size.w / 2, to: d.at + size.w / 2, low: d.height - size.h / 2, high: d.height + size.h / 2, width: size.w, depth: size.depth, side: d.side, device: d.id });
  }

  for (const e of p.conduits.filter((q) => q.via === 'wall')) {
    const a = doc.devices.find((d) => d.id === e.a)!;
    const b = doc.devices.find((d) => d.id === e.b)!;
    const width = e.dn / 10 + 2;
    const level = Math.abs(a.height - b.height) <= 5;
    add(walls.get(a.wall)!, {
      kind: level ? 'horizontal' : 'vertical',
      from: level ? Math.min(a.at, b.at) : a.at - width / 2,
      to: level ? Math.max(a.at, b.at) : a.at + width / 2,
      low: level ? a.height - width / 2 : Math.min(a.height, b.height),
      high: level ? a.height + width / 2 : Math.max(a.height, b.height),
      width,
      depth: e.dn / 10 + 1.5,
      side: a.side,
      device: a.id,
    });
  }

  const structural = new Set(p.cuts.filter((c) => c.structural).map((c) => c.wall));
  structural.forEach((w) => p.checks.push({ level: 'error', text: tr('Wall {0} is structural and the project asks for a groove in it. Use surface trunking or move the points.', w), target: w }));
  // Broken masonry takes about 50% more room than it did in the wall.
  p.debris = (p.cuts.reduce((s, c) => s + (c.to - c.from) * (c.high - c.low) * c.depth, 0) / 1e6) * 1.5;
}

function mainSupply(doc: HouseDoc, p: Project): void {
  const general = p.circuits.filter((c) => c.kind !== 'dedicated').reduce((s, c) => s + c.va, 0);
  const dedicated = p.circuits.filter((c) => c.kind === 'dedicated');
  p.demand = general * generalDemand(general / 1000) + dedicated.reduce((s, c) => s + c.va, 0) * dedicatedDemand(dedicated.length);
  const v = voltages(doc.settings);
  const amps = v.phases === 3 ? p.demand / (3 * v.phase) : v.phases === 2 ? p.demand / (2 * v.phase) : p.demand / v.phase;
  const biggest = Math.max(0, ...p.circuits.map((c) => c.sizing?.breaker ?? 0));
  p.mainBreaker = BREAKERS.find((b) => b >= Math.max(amps, biggest, 40)) ?? BREAKERS[BREAKERS.length - 1];
  const s = sizeCircuit({ va: p.mainBreaker, volts: 1, minSection: 10, minBreaker: p.mainBreaker, temperature: doc.settings.temperature, grouped: 1, ampMetres: 0 });
  p.mainSection = s?.section ?? 50;
}

const COLOR: Record<Role, string> = { phase: tr('black (phase)'), neutral: tr('light blue (neutral)'), earth: tr('green (protective)'), switched: tr('white (switched)'), traveler: tr('yellow (traveler)') };
const SPARE = 1.1;
/** 30 cm left in the box at each end of a run, m. */
export const SLACK = 0.6;

function listMaterials(doc: HouseDoc, p: Project): Material[] {
  const list: Material[] = [];
  const add = (group: string, item: string, quantity: number, unit = tr('pcs')): void => {
    const same = list.find((m) => m.group === group && m.item === item);

    if (same) {
      same.quantity += quantity;
    } else if (quantity > 0) {
      list.push({ group, item, quantity, unit });
    }
  };

  for (const e of p.conduits) {
    add(tr('Conduits'), tr('Flexible corrugated conduit DN {0}', e.dn), e.length * SPARE, 'm');

    for (const c of e.cables) {
      add(tr('Cables'), tr('Sheathed cable, {0} cores, {1} mm²', c.cores, localMark(c.section)), (e.length + SLACK) * SPARE, 'm');
    }

    for (const w of e.wires.filter((q) => !e.cables.some((c) => c.circuit === q.circuit))) {
      // 30 cm of slack in each box.
      add(tr('Cables'), tr('Flexible wire 750 V {0} mm² {1}', localMark(w.section), COLOR[w.role]), w.count * (e.length + SLACK) * SPARE, 'm');
    }
  }

  for (const d of doc.devices) {
    if (d.kind === 'light') {
      add(tr('Boxes'), tr('Octagonal 4x4 ceiling box'), 1);
      add(tr('Fittings'), tr('Ceiling fixture or lampholder'), 1);
    } else if (onCeiling(d)) {
      add(tr('Boxes'), tr('Octagonal 4x4 ceiling box'), 1);
    } else if (inGround(d)) {
      add(tr('Boxes'), tr('4x2 floor box with cover'), 1);
    } else if (d.kind !== 'board') {
      add(tr('Boxes'), tr('4x2 flush box'), 1);
    }

    if (d.kind === 'sconce') {
      add(tr('Fittings'), tr('Wall light'), 1);
    } else if (d.kind === 'outlet') {
      add(tr('Fittings'), tr('Outlet 2P+T {0} A with plate', d.rating), 1);
    } else if (d.kind === 'switch') {
      const keys = Math.max(d.controls.length, 1);
      const three = d.controls.some((l) => doc.devices.filter((s) => s.kind === 'switch' && s.controls.includes(l)).length > 1);
      add(tr('Fittings'), tr('{0} switch, {1} {2}, with plate', three ? tr('three-way') : tr('single-pole'), keys, keys === 1 ? tr('gang') : tr('gangs')), 1);
    } else if (d.kind === 'appliance') {
      const amps = d.watts / (d.volts === 'line' ? 220 : voltages(doc.settings).phase);
      add(tr('Fittings'), amps > 20 ? tr('Porcelain connector or terminal with blank plate and cable hole') : amps > 10 ? tr('Outlet 2P+T 20 A with plate') : tr('Outlet 2P+T 10 A with plate'), 1);
    }
  }

  for (const c of p.circuits) {
    if (c.sizing) {
      add(tr('Panel'), tr('{0} breaker {1} A curve {2}', c.poles === 3 ? tr('three-pole') : c.poles === 2 ? tr('two-pole') : tr('one-pole'), c.sizing.breaker, c.kind === 'lighting' ? 'B' : 'C'), 1);
    }
  }

  const v = voltages(doc.settings);
  add(tr('Panel'), tr('{0} main breaker {1} A curve C', v.phases === 3 ? tr('three-pole') : v.phases === 2 ? tr('two-pole') : tr('one-pole'), p.mainBreaker), 1);

  if (p.circuits.some((c) => c.residual)) {
    add(tr('Panel'), tr('RCD {0} {1} A 30 mA type A', v.phases === 1 ? tr('two-pole') : tr('four-pole'), Math.max(40, p.mainBreaker)), 1);
  }

  add(tr('Panel'), tr('SPD class II {0} V', v.phase === 127 ? 175 : 275), v.phases + 1);
  const slots = p.circuits.reduce((s, c) => s + c.poles, 0) + 2 * v.phases + 5;
  const size = [12, 16, 18, 24, 28, 36, 44, 56, 70].find((s) => s >= slots + 4) ?? 70;
  add(tr('Panel'), tr('Flush panel for {0} DIN breakers with busbars', size), 1);
  list.forEach((m) => {
    m.quantity = Math.ceil(m.quantity - 1e-9);
  });

  return list.sort((a, b) => natural(a.group, b.group) || natural(a.item, b.item));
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
export function wireTotals(p: Project): WireTotal[] {
  return p.circuits.map((circuit) => {
    const roles: WireTotal['roles'] = {};
    let total = 0;
    let path = 0;

    for (const e of p.conduits.filter((q) => q.circuits.includes(circuit.id))) {
      path += e.length;

      for (const w of e.wires.filter((q) => q.circuit === circuit.id)) {
        const m = w.count * (e.length + SLACK);
        roles[w.role] = (roles[w.role] ?? 0) + m;
        total += m;
      }
    }

    return { circuit, roles, total, path };
  });
}

export const VIA_NAMES: Record<Conduit['via'], string> = { ceiling: tr('ceiling'), wall: tr('wall'), riser: tr('between floors'), floor: tr('floor') };

/** Conductors and cuts as the reader knows them. */
export const ROLE_NAMES: Record<Role, string> = { phase: tr('phase'), neutral: tr('neutral'), earth: tr('ground'), switched: tr('switched'), traveler: tr('traveler') };
const CUT_KINDS: Record<Cut['kind'], string> = { vertical: tr('vertical'), horizontal: tr('horizontal'), box: tr('box'), board: tr('panel') };
const round = (v: number): number => Math.round(v * 100) / 100;

export function circuitsCsv(p: Project): string {
  return csv([[tr('Circuit'), tr('Name'), tr('Load (VA)'), tr('Voltage (V)'), tr('Phases'), tr('Current (A)'), tr('Cable (mm²)'), tr('Breaker (A)'), tr('Drop (%)'), tr('RCD'), tr('Farthest point (m)'), tr('Total wire (m)')], ...wireTotals(p).map(({ circuit: c, total }) => [c.id, c.name, c.va, c.volts, c.phases, c.sizing ? round(c.sizing.current) : '', c.sizing?.section ?? '', c.sizing?.breaker ?? '', round((c.sizing?.dropShare ?? 0) * 100), c.residual ? tr('yes') : tr('no'), round(c.length), round(total)])]);
}

export function conduitsCsv(p: Project): string {
  return csv([[tr('Conduit run'), tr('From'), tr('To'), tr('Path'), tr('Length (m)'), tr('Diameter (mm)'), tr('Fill (%)'), tr('Circuit'), tr('Wire'), tr('Quantity'), tr('Section (mm²)'), tr('Metres of wire')], ...p.conduits.flatMap((e) => e.wires.map((w) => [e.id, e.a, e.b, VIA_NAMES[e.via], round(e.length), e.dn, round(e.fill * 100), w.circuit, ROLE_NAMES[w.role], w.count, w.section, round(w.count * (e.length + SLACK))]))]);
}

export function cutsCsv(p: Project): string {
  return csv([[tr('Wall'), tr('Type'), tr('Point'), tr('From (cm)'), tr('To (cm)'), tr('Low height (cm)'), tr('High height (cm)'), tr('Width (cm)'), tr('Depth (cm)')], ...p.cuts.map((c) => [c.wall, CUT_KINDS[c.kind], c.device, ...[c.from, c.to, c.low, c.high, c.width, c.depth].map(round)])]);
}

export function materialsCsv(p: Project): string {
  return csv([[tr('Group'), tr('Item'), tr('Quantity'), tr('Unit')], ...p.materials.map((m) => [m.group, m.item, m.quantity, m.unit])]);
}
