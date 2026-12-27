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
  /** Circuit board of the 3D view. */
  board: Board;
}

export function emptyCircuit(): CircuitDoc {
  return { kind: 'circuit', version: 1, name: tr('Untitled'), parts: [], wires: [], scopes: [], speed: 1, maxStep: 0, logicVoltage: 5, window: 0.1, steady: false, burn: true, screenHeat: true, aging: 0, board: defaultBoard() };
}

export function transform(part: Pick<Part, 'x' | 'y' | 'rot' | 'flip'>, x: number, y: number): [number, number] {
  let px = x;
  let py = part.flip ? -y : y;

  for (let k = 0; k < (part.rot & 3); k += 1) {
    [px, py] = [-py, px];
  }

  return [part.x + px, part.y + py];
}

export function pinsOf(part: Part): Pin[] {
  return CATALOG[part.type].pins(part.props).map((p) => {
    const [x, y] = transform(part, p.x, p.y);

    return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, name: p.name };
  });
}

/** Axis-aligned box of the part, pins included. */
export function boundsOf(part: Part): [number, number, number, number] {
  const [a, b, c, d] = CATALOG[part.type].box(part.props);
  const pts = [transform(part, a, b), transform(part, c, d), ...pinsOf(part).map((p) => [p.x, p.y])];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);

  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function docBounds(doc: Pick<CircuitDoc, 'parts' | 'wires'>): [number, number, number, number] {
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (a: number, b: number, c: number, d: number): void => {
    box = [Math.min(box[0], a), Math.min(box[1], b), Math.max(box[2], c), Math.max(box[3], d)];
  };

  for (const p of doc.parts) {
    grow(...boundsOf(p));
  }

  for (const w of doc.wires) {
    grow(Math.min(w.x1, w.x2), Math.min(w.y1, w.y2), Math.max(w.x1, w.x2), Math.max(w.y1, w.y2));
  }

  return Number.isFinite(box[0]) ? box : [-10, -10, 10, 10];
}

export function nextId(taken: Set<string>, prefix: string): string {
  let k = 1;

  while (taken.has(`${prefix}${k}`)) {
    k += 1;
  }

  taken.add(`${prefix}${k}`);

  return `${prefix}${k}`;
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
  /** Pins that touch nothing. */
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
    let i = index.get(key);

    if (i === undefined) {
      i = parent.length;
      index.set(key, i);
      parent.push(i);
      coords.push([x, y]);
      degree.push(0);
    }

    return i;
  };
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }

    return a;
  };
  const join = (a: number, b: number): void => {
    parent[find(a)] = find(b);
  };
  const partPins = doc.parts.map((p) => pinsOf(p).map((q) => add(q.x, q.y)));
  partPins.forEach((pins) => pins.forEach((i) => {
    degree[i] += 1;
  }));

  for (const w of doc.wires) {
    add(w.x1, w.y1);
    add(w.x2, w.y2);
  }

  // Splits every wire at the points that touch it.
  const pieces: { wire: number; a: number; b: number; from: number; to: number }[] = [];
  doc.wires.forEach((w, wire) => {
    const dx = Math.sign(w.x2 - w.x1);
    const dy = Math.sign(w.y2 - w.y1);
    const length = Math.max(Math.abs(w.x2 - w.x1), Math.abs(w.y2 - w.y1));

    if (length === 0) {
      return;
    }

    const straight = dx === 0 || dy === 0;
    let last = add(w.x1, w.y1);
    let at = 0;

    for (let k = 1; k <= length; k += 1) {
      const hit = k === length ? add(w.x2, w.y2) : straight ? index.get(pointKey(w.x1 + dx * k, w.y1 + dy * k)) : undefined;

      if (hit !== undefined) {
        pieces.push({ wire, a: last, b: hit, from: at / length, to: k / length });
        degree[last] += 1;
        degree[hit] += 1;
        join(last, hit);
        last = hit;
        at = k;
      }
    }
  });

  const named = new Map<string, number>();
  let ground = -1;
  let needsGround = false;
  doc.parts.forEach((p, k) => {
    if (p.type === 'label') {
      const name = String(p.props.name ?? '').trim();
      const first = named.get(name);

      if (first === undefined) {
        named.set(name, partPins[k][0]);
      } else {
        join(partPins[k][0], first);
      }
    } else if (p.type === 'ground') {
      if (ground >= 0) {
        join(partPins[k][0], ground);
      }

      ground = partPins[k][0];
    } else if (p.type === 'rail') {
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
  doc.parts.forEach((p, k) => {
    const nodes = partPins[k].map(netAt);
    pins.set(p.id, nodes);

    if (p.type === 'text') {
      return;
    }

    partPins[k].forEach((point, pin) => {
      if (degree[point] < 2) {
        open.push({ part: p.id, pin });
      }
    });

    if (p.type === 'ground' || p.type === 'label') {
      sinks.add(partPins[k][0]);

      return;
    }

    if (p.type === 'rail') {
      parts.push({ id: p.id, type: 'vdc', nodes: [nodes[0], 0], props: { v: p.props.v ?? 5 } });
      pinPoint.push(partPins[k][0], -1);

      return;
    }

    parts.push({ id: p.id, type: p.type, nodes, props: { ...defaults(p.type), ...p.props } });
    pinPoint.push(...partPins[k]);
  });
  const segments = pieces.map((s) => ({ wire: s.wire, from: s.from, to: s.to, net: netAt(s.a) }));
  const pointNet = new Map<number, number>();
  index.forEach((point, key) => pointNet.set(key, netAt(point)));

  return {
    net: { parts, nodeCount: Math.max(nets, 1), hasGround },
    pins,
    pointNet,
    segments,
    open,
    junctions: coords.filter((_, i) => degree[i] > 2),
    wireCurrents: currentSpreader(parent.length, pieces, pinPoint, sinks),
  };
}

/** Kirchhoff on a spanning tree of the wires. A closed loop of bare wire has no unique answer; its extra branch shows zero. */
function currentSpreader(points: number, pieces: { a: number; b: number }[], pinPoint: number[], sinks: Set<number>): Extraction['wireCurrents'] {
  const next: { to: number; piece: number }[][] = Array.from({ length: points }, () => []);
  pieces.forEach((s, piece) => {
    next[s.a].push({ to: s.b, piece });
    next[s.b].push({ to: s.a, piece });
  });
  const seen = new Uint8Array(points);
  const order: number[] = [];
  const up = new Int32Array(points).fill(-1);
  const via = new Int32Array(points).fill(-1);

  // Ground and labels go first so that they become roots and absorb what leaves through them.
  for (const root of [...sinks, ...Array.from({ length: points }, (_, i) => i)]) {
    if (seen[root]) {
      continue;
    }

    seen[root] = 1;
    let head = order.length;
    order.push(root);

    while (head < order.length) {
      const p = order[head];
      head += 1;

      for (const e of next[p]) {
        if (!seen[e.to]) {
          seen[e.to] = 1;
          up[e.to] = p;
          via[e.to] = e.piece;
          order.push(e.to);
        }
      }
    }
  }

  const demand = new Float64Array(points);

  return (pinCurrents, out) => {
    demand.fill(0);
    out.fill(0);

    for (let i = 0; i < pinPoint.length; i += 1) {
      if (pinPoint[i] >= 0) {
        demand[pinPoint[i]] += pinCurrents[i];
      }
    }

    for (let k = order.length - 1; k >= 0; k -= 1) {
      const p = order[k];

      if (up[p] >= 0) {
        demand[up[p]] += demand[p];
        out[via[p]] = pieces[via[p]].b === p ? demand[p] : -demand[p];
      }
    }
  };
}

/** Checks and repairs a file coming from outside. */
export function readCircuit(data: unknown): CircuitDoc {
  const d = data as Partial<CircuitDoc>;

  if (!d || d.kind !== 'circuit' || !Array.isArray(d.parts) || !Array.isArray(d.wires)) {
    throw new Error(tr('This file is not an Electrical Lab circuit.'));
  }

  const integer = (v: unknown): number => {
    const k = Number(v);

    if (!Number.isFinite(k) || Math.abs(k) > 1e6) {
      throw new Error(tr('The file has an invalid coordinate.'));
    }

    return Math.round(k);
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
  const parts = d.parts.map((p) => {
    if (!CATALOG[p.type]) {
      throw new Error(tr('The file uses an unknown component: {0}', p.type));
    }

    return { id: unique(p.id, CATALOG[p.type].prefix), type: p.type, x: integer(p.x), y: integer(p.y), rot: integer(p.rot ?? 0) & 3, flip: p.flip === true, props: { ...defaults(p.type), ...p.props } };
  });
  const wires = d.wires.map((w) => ({ id: unique(w.id, 'w'), x1: integer(w.x1), y1: integer(w.y1), x2: integer(w.x2), y2: integer(w.y2) }));
  const base = emptyCircuit();
  const positive = (v: unknown, fallback: number): number => (Number(v) > 0 ? Number(v) : fallback);

  return {
    ...base,
    name: String(d.name ?? base.name),
    steady: d.steady === true,
    burn: d.burn !== false,
    screenHeat: d.screenHeat !== false,
    aging: Number(d.aging) > 0 ? Number(d.aging) : 0,
    parts,
    wires,
    scopes: Array.isArray(d.scopes) ? d.scopes.filter((s) => s.kind === 'point' || taken.has(String(s.part))) : [],
    speed: positive(d.speed, base.speed),
    maxStep: Number(d.maxStep) > 0 ? Number(d.maxStep) : 0,
    logicVoltage: positive(d.logicVoltage, base.logicVoltage),
    window: positive(d.window, base.window),
    board: readBoard(d.board),
  };
}
