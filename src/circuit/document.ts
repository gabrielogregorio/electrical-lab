import { tr } from '../i18n';
import { defaultBoard, readBoard, type Board } from '../board/model';
import type { Netlist, NetPart, Props } from '../engine/types';
import { CATALOG, defaults, type Pin } from './catalog';

export interface Part {
  id: string;
  type: string;
  x: number;
  y: number;
  /** Quarter turns, clockwise. */
  rot: number;
  flip: boolean;
  props: Props;
}

export interface Wire {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ScopeSpec {
  id: string;
  /** Voltage across the first two pins, current into the first pin, or voltage of a point. */
  kind: 'voltage' | 'current' | 'point';
  part?: string;
  x?: number;
  y?: number;
}

export interface CircuitDoc {
  kind: 'circuit';
  version: 1;
  name: string;
  parts: Part[];
  wires: Wire[];
  scopes: ScopeSpec[];
  /** Simulated seconds per real second. */
  speed: number;
  maxStep: number;
  logicVoltage: number;
  /** Starts from the DC operating point instead of discharged. */
  steady: boolean;
  /** Parts heat up and burn. */
  burn: boolean;
  /** Heating follows the screen instead of the simulated time. */
  screenHeat: boolean;
  /** Hours of use per second on the screen; 0 = no accelerated ageing. */
  aging: number;
  /** Scope window in seconds. */
  window: number;
  board: Board;
}

export function emptyCircuit(): CircuitDoc {
  return { kind: 'circuit', version: 1, name: tr('Untitled'), parts: [], wires: [], scopes: [], speed: 1, maxStep: 0, logicVoltage: 5, window: 0.1, steady: false, burn: true, screenHeat: true, aging: 0, board: defaultBoard() };
}

export function transform(part: Pick<Part, 'x' | 'y' | 'rot' | 'flip'>, x: number, y: number): [number, number] {
  let px = x;
  let py = part.flip ? -y : y;

  for (let index = 0; index < (part.rot & 3); index += 1) {
    [px, py] = [-py, px];
  }

  return [part.x + px, part.y + py];
}

export function pinsOf(part: Part): Pin[] {
  return CATALOG[part.type].pins(part.props).map((pin) => {
    const [x, y] = transform(part, pin.x, pin.y);

    return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, name: pin.name };
  });
}

/** Axis-aligned box of the part, pins included. */
export function boundsOf(part: Part): [number, number, number, number] {
  const [left, top, right, raw] = CATALOG[part.type].box(part.props);
  const pts = [transform(part, left, top), transform(part, right, raw), ...pinsOf(part).map((pin) => [pin.x, pin.y])];
  const xs = pts.map((point) => point[0]);
  const ys = pts.map((point) => point[1]);

  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function docBounds(doc: Pick<CircuitDoc, 'parts' | 'wires'>): [number, number, number, number] {
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (left: number, top: number, right: number, raw: number): void => {
    box = [Math.min(box[0], left), Math.min(box[1], top), Math.max(box[2], right), Math.max(box[3], raw)];
  };

  for (const part of doc.parts) {
    grow(...boundsOf(part));
  }

  for (const wire of doc.wires) {
    grow(Math.min(wire.x1, wire.x2), Math.min(wire.y1, wire.y2), Math.max(wire.x1, wire.x2), Math.max(wire.y1, wire.y2));
  }

  return Number.isFinite(box[0]) ? box : [-10, -10, 10, 10];
}

export function nextId(taken: Set<string>, prefix: string): string {
  let count = 1;

  while (taken.has(`${prefix}${count}`)) {
    count += 1;
  }

  taken.add(`${prefix}${count}`);

  return `${prefix}${count}`;
}

export const pointKey = (x: number, y: number): number => (x + 1048576) * 2097152 + (y + 1048576);

export interface Segment {
  wire: number;
  /** Positions along the wire, 0 to 1. */
  from: number;
  to: number;
  net: number;
}

export interface Extraction {
  net: Netlist;
  /** Net of each pin, by part id. */
  pins: Map<string, number[]>;
  pointNet: Map<number, number>;
  segments: Segment[];
  /** Points where three or more ends meet and deserve a dot. */
  junctions: [number, number][];
  open: { part: string; pin: number }[];
  /** Fills `out` with the current of each segment, positive from `from` to `to`. */
  wireCurrents: (pinCurrents: ArrayLike<number>, out: Float64Array) => void;
}

/** Reads the drawing: which pins share a net and how current spreads through the wires. */
export function extract(doc: Pick<CircuitDoc, 'parts' | 'wires'>): Extraction {
  const index = new Map<number, number>();
  const parent: number[] = [];
  const coords: [number, number][] = [];
  const degree: number[] = [];
  const add = (x: number, y: number): number => {
    const key = pointKey(x, y);
    let at = index.get(key);

    if (at === undefined) {
      at = parent.length;
      index.set(key, at);
      parent.push(at);
      coords.push([x, y]);
      degree.push(0);
    }

    return at;
  };
  const find = (node: number): number => {
    while (parent[node] !== node) {
      parent[node] = parent[parent[node]];
      node = parent[node];
    }

    return node;
  };
  const join = (from: number, to: number): void => {
    parent[find(from)] = find(to);
  };
  const partPins = doc.parts.map((part) => pinsOf(part).map((pin) => add(pin.x, pin.y)));
  partPins.forEach((pins) => pins.forEach((pin) => {
    degree[pin] += 1;
  }));

  for (const wire of doc.wires) {
    add(wire.x1, wire.y1);
    add(wire.x2, wire.y2);
  }

  // Splits every wire at the points that touch it.
  const pieces: { wire: number; a: number; b: number; from: number; to: number }[] = [];
  doc.wires.forEach((otherWire, wire) => {
    const dx = Math.sign(otherWire.x2 - otherWire.x1);
    const dy = Math.sign(otherWire.y2 - otherWire.y1);
    const length = Math.max(Math.abs(otherWire.x2 - otherWire.x1), Math.abs(otherWire.y2 - otherWire.y1));

    if (length === 0) {
      return;
    }

    const straight = dx === 0 || dy === 0;
    let last = add(otherWire.x1, otherWire.y1);
    let at = 0;

    for (let inner = 1; inner <= length; inner += 1) {
      const hit = inner === length ? add(otherWire.x2, otherWire.y2) : straight ? index.get(pointKey(otherWire.x1 + dx * inner, otherWire.y1 + dy * inner)) : undefined;

      if (hit !== undefined) {
        pieces.push({ wire, a: last, b: hit, from: at / length, to: inner / length });
        degree[last] += 1;
        degree[hit] += 1;
        join(last, hit);
        last = hit;
        at = inner;
      }
    }
  });

  const named = new Map<string, number>();
  let ground = -1;
  let needsGround = false;
  doc.parts.forEach((part, position) => {
    if (part.type === 'label') {
      const name = String(part.props.name ?? '').trim();
      const first = named.get(name);

      if (first === undefined) {
        named.set(name, partPins[position][0]);
      } else {
        join(partPins[position][0], first);
      }
    } else if (part.type === 'ground') {
      if (ground >= 0) {
        join(partPins[position][0], ground);
      }

      ground = partPins[position][0];
    } else if (part.type === 'rail') {
      needsGround = true;
    }
  });

  const hasGround = ground >= 0 || needsGround;
  const netOf = new Map<number, number>();
  let nets = hasGround ? 1 : 0;

  if (ground >= 0) {
    netOf.set(find(ground), 0);
  }

  const netAt = (point: number): number => {
    const root = find(point);
    let id = netOf.get(root);

    if (id === undefined) {
      id = nets;
      nets += 1;
      netOf.set(root, id);
    }

    return id;
  };
  const parts: NetPart[] = [];
  const pins = new Map<string, number[]>();
  const open: Extraction['open'] = [];
  /** Point of each simulated pin, in the order the simulator numbers them; -1 for virtual pins. */
  const pinPoint: number[] = [];
  const sinks = new Set<number>();
  doc.parts.forEach((part, position) => {
    const nodes = partPins[position].map(netAt);
    pins.set(part.id, nodes);

    if (part.type === 'text') {
      return;
    }

    partPins[position].forEach((point, pin) => {
      if (degree[point] < 2) {
        open.push({ part: part.id, pin });
      }
    });

    if (part.type === 'ground' || part.type === 'label') {
      sinks.add(partPins[position][0]);

      return;
    }

    if (part.type === 'rail') {
      parts.push({ id: part.id, type: 'vdc', nodes: [nodes[0], 0], props: { v: part.props.v ?? 5 } });
      pinPoint.push(partPins[position][0], -1);

      return;
    }

    parts.push({ id: part.id, type: part.type, nodes, props: { ...defaults(part.type), ...part.props } });
    pinPoint.push(...partPins[position]);
  });
  const segments = pieces.map((piece) => ({ wire: piece.wire, from: piece.from, to: piece.to, net: netAt(piece.a) }));
  const pointNet = new Map<number, number>();
  index.forEach((point, key) => pointNet.set(key, netAt(point)));

  return {
    net: { parts, nodeCount: Math.max(nets, 1), hasGround },
    pins,
    pointNet,
    segments,
    open,
    junctions: coords.filter((_, position) => degree[position] > 2),
    wireCurrents: currentSpreader(parent.length, pieces, pinPoint, sinks),
  };
}

/** Kirchhoff on a spanning tree of the wires. A closed loop of bare wire has no unique answer; its extra branch shows zero. */
function currentSpreader(points: number, pieces: { a: number; b: number }[], pinPoint: number[], sinks: Set<number>): Extraction['wireCurrents'] {
  const next: { to: number; piece: number }[][] = Array.from({ length: points }, () => []);
  pieces.forEach((segment, piece) => {
    next[segment.a].push({ to: segment.b, piece });
    next[segment.b].push({ to: segment.a, piece });
  });
  const seen = new Uint8Array(points);
  const order: number[] = [];
  const up = new Int32Array(points).fill(-1);
  const via = new Int32Array(points).fill(-1);

  // Ground and labels go first so that they become roots and absorb what leaves through them.
  for (const root of [...sinks, ...Array.from({ length: points }, (_, index) => index)]) {
    if (seen[root]) {
      continue;
    }

    seen[root] = 1;
    let head = order.length;
    order.push(root);

    while (head < order.length) {
      const point = order[head];
      head += 1;

      for (const edge of next[point]) {
        if (!seen[edge.to]) {
          seen[edge.to] = 1;
          up[edge.to] = point;
          via[edge.to] = edge.piece;
          order.push(edge.to);
        }
      }
    }
  }

  const demand = new Float64Array(points);

  return (pinCurrents, out) => {
    demand.fill(0);
    out.fill(0);

    for (let index = 0; index < pinPoint.length; index += 1) {
      if (pinPoint[index] >= 0) {
        demand[pinPoint[index]] += pinCurrents[index];
      }
    }

    for (let at = order.length - 1; at >= 0; at -= 1) {
      const point = order[at];

      if (up[point] >= 0) {
        demand[up[point]] += demand[point];
        out[via[point]] = pieces[via[point]].b === point ? demand[point] : -demand[point];
      }
    }
  };
}

export function readCircuit(data: unknown): CircuitDoc {
  const raw = data as Partial<CircuitDoc>;

  if (!raw || raw.kind !== 'circuit' || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) {
    throw new Error(tr('This file is not an Electrical Lab circuit.'));
  }

  const integer = (value: unknown): number => {
    const whole = Number(value);

    if (!Number.isFinite(whole) || Math.abs(whole) > 1e6) {
      throw new Error(tr('The file has an invalid coordinate.'));
    }

    return Math.round(whole);
  };
  const taken = new Set<string>();
  const unique = (id: unknown, prefix: string): string => {
    const wanted = String(id ?? '');

    if (wanted && !taken.has(wanted)) {
      taken.add(wanted);

      return wanted;
    }

    return nextId(taken, prefix);
  };
  const parts = raw.parts.map((part) => {
    if (!CATALOG[part.type]) {
      throw new Error(tr('The file uses an unknown component: {0}', part.type));
    }

    return { id: unique(part.id, CATALOG[part.type].prefix), type: part.type, x: integer(part.x), y: integer(part.y), rot: integer(part.rot ?? 0) & 3, flip: part.flip === true, props: { ...defaults(part.type), ...part.props } };
  });
  const wires = raw.wires.map((wire) => ({ id: unique(wire.id, 'w'), x1: integer(wire.x1), y1: integer(wire.y1), x2: integer(wire.x2), y2: integer(wire.y2) }));
  const base = emptyCircuit();
  const positive = (value: unknown, fallback: number): number => (Number(value) > 0 ? Number(value) : fallback);

  return {
    ...base,
    name: String(raw.name ?? base.name),
    steady: raw.steady === true,
    burn: raw.burn !== false,
    screenHeat: raw.screenHeat !== false,
    aging: Number(raw.aging) > 0 ? Number(raw.aging) : 0,
    parts,
    wires,
    scopes: Array.isArray(raw.scopes) ? raw.scopes.filter((scope) => scope.kind === 'point' || taken.has(String(scope.part))) : [],
    speed: positive(raw.speed, base.speed),
    maxStep: Number(raw.maxStep) > 0 ? Number(raw.maxStep) : 0,
    logicVoltage: positive(raw.logicVoltage, base.logicVoltage),
    window: positive(raw.window, base.window),
    board: readBoard(raw.board),
  };
}
