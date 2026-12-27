import { tr } from '../i18n';
import { CATALOG } from '../circuit/catalog';
import { transform, type CircuitDoc, type Extraction, type Part } from '../circuit/document';
import { num } from '../engine/types';
import { footprint, SUPPLY } from './footprints';
import type { Board, Foot } from './model';
import { route, type RouteResult } from './route';

/** Above this the board would be larger than a table and the router would take too long. */
export const MOST_PARTS = 150;
/** Nets that the drawing takes for granted when it has no ground or supply symbol. */
export const VCC = -2;
export const GND = -3;
export const SUPPLY_ID = tr('Supply');

export interface PlacedPad {
  x: number;
  y: number;
  net: number | null;
  pin: number;
  part: string;
}

export interface Item {
  id: string;
  type: string;
  x: number;
  y: number;
  rot: number;
  foot: Foot;
  pads: PlacedPad[];
}

export interface BoardInput {
  parts: { id: string; type: string; x: number; y: number; rot: number; foot: Foot; nets: number[]; volts?: number; fixed: boolean }[];
  hasGround: boolean;
  logicVoltage: number;
  spread: number;
  trace: number;
  kind: Board['kind'];
  holes: boolean;
}

export interface Layout extends RouteResult {
  /** x0, y0, x1, y1 of the board. */
  edge: [number, number, number, number];
  items: Item[];
  holes: { x: number; y: number }[];
  /** Pairs of parts on top of each other after being moved by hand. */
  overlaps: [string, string][];
  ground: number;
  ms: number;
}

/** What the board depends on. The rest of the document can change without a new layout. */
export function boardInput(doc: CircuitDoc, ex: Extraction): BoardInput {
  const { board } = doc;
  const parts: BoardInput['parts'] = [];

  for (const p of doc.parts) {
    const foot = footprint(p);

    if (foot) {
      const placed = board.place[p.id];
      const [x, y] = middle(p);
      // Chips stay upright; the other parts keep the way they are drawn.
      const turn = foot.kind === 'dip' || foot.kind === 'display' || foot.kind === 'ledbar' || foot.remote ? 0 : p.rot;
      parts.push({ id: p.id, type: p.type, ...(placed ?? { x, y, rot: turn }), foot, nets: ex.pins.get(p.id) ?? [], volts: p.type === 'rail' ? num(p.props, 'v', 5) : undefined, fixed: !!placed });
    }
  }

  return { parts, hasGround: ex.net.hasGround, logicVoltage: doc.logicVoltage, spread: board.spread, trace: board.trace, kind: board.kind, holes: board.holes };
}

function middle(p: Part): [number, number] {
  const [a, b, c, d] = CATALOG[p.type].box(p.props);

  return transform(p, (a + c) / 2, (b + d) / 2);
}

export const turned = (x: number, y: number, rot: number): [number, number] => {
  const [a, b] = transform({ x: 0, y: 0, rot, flip: false }, x, y);

  return [a + 0, b + 0];
};

/** Space a part takes, pads included, around its own centre. */
export function courtyard(foot: Foot, rot: number): [number, number, number, number] {
  const [a, b, c, d] = foot.body;
  const pts = [turned(a, b, rot), turned(c, d, rot)];

  for (const p of foot.pads) {
    const [x, y] = turned(p.x, p.y, rot);
    pts.push([x - 0.4, y - 0.4], [x + 0.4, y + 0.4]);
  }

  return [Math.min(...pts.map((p) => p[0])) - 0.12, Math.min(...pts.map((p) => p[1])) - 0.12, Math.max(...pts.map((p) => p[0])) + 0.12, Math.max(...pts.map((p) => p[1])) + 0.12];
}

type Box = [number, number, number, number];
const shift = (b: Box, x: number, y: number): Box => [b[0] + x, b[1] + y, b[2] + x, b[3] + y];
const hit = (a: Box, b: Box): boolean => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

export function buildLayout(input: BoardInput, limitMs = 4000): Layout {
  const started = performance.now();
  const ground = input.hasGround ? 0 : GND;
  // Supplies of the same voltage are one and the same on a real board.
  const same = new Map<number, number>();
  const rails = new Map<number, number>();
  const parts = input.parts.filter((p) => {
    if (p.volts === undefined) {
      return true;
    }

    const old = rails.get(p.volts);

    if (old === undefined) {
      rails.set(p.volts, p.nets[0]);

      return true;
    }

    same.set(p.nets[0], old);

    return false;
  });
  const logic = rails.get(input.logicVoltage);
  const vcc = logic ?? VCC;
  const netOf = (n: number | undefined): number | null => (n === undefined ? null : same.get(n) ?? n);

  if (logic === undefined && parts.some((p) => p.foot.pads.some((q) => q.tie === 'vcc'))) {
    parts.push({ id: SUPPLY_ID, type: 'supply', x: Math.min(...parts.map((p) => p.x)) - 9, y: Math.min(...parts.map((p) => p.y)), rot: 0, foot: SUPPLY, nets: [], fixed: false });
  }

  const boxes: Box[] = [];
  const items: Item[] = [];
  const settle = (p: BoardInput['parts'][number], x: number, y: number, rot: number): void => {
    boxes.push(shift(courtyard(p.foot, rot), x, y));
    const pads = p.foot.pads.map((q): PlacedPad => {
      const [a, b] = turned(q.x, q.y, rot);

      return { x: x + a, y: y + b, net: q.pin >= 0 ? netOf(p.nets[q.pin]) : q.tie === 'gnd' ? ground : q.tie === 'vcc' ? vcc : null, pin: q.pin, part: p.id };
    });
    items.push({ id: p.id, type: p.type, x, y, rot, foot: p.foot, pads });
  };
  parts.filter((p) => p.fixed).forEach((p) => settle(p, p.x, p.y, p.rot));
  const area = (p: BoardInput['parts'][number]): number => (p.foot.body[2] - p.foot.body[0]) * (p.foot.body[3] - p.foot.body[1]);

  for (const p of parts.filter((q) => !q.fixed && !q.foot.remote).sort((a, b) => area(b) - area(a))) {
    const wide = courtyard(p.foot, p.rot);
    const [cx, cy] = [(wide[0] + wide[2]) / 2, (wide[1] + wide[3]) / 2];
    const [wx, wy] = [Math.round(p.x * input.spread - cx), Math.round(p.y * input.spread - cy)];
    const free = (x: number, y: number): boolean => {
      // Half a tenth of air on each side leaves room for one trace.
      const b = shift(wide, x, y);
      const roomy: Box = [b[0] - 0.4, b[1] - 0.4, b[2] + 0.4, b[3] + 0.4];

      return !boxes.some((o) => hit(roomy, o));
    };
    let spot: [number, number] = [wx, wy];
    let least = Infinity;

    for (let r = 0; r < 80 && least === Infinity; r += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        for (const dy of Math.abs(dx) === r ? Array.from({ length: 2 * r + 1 }, (_, k) => k - r) : [-r, r]) {
          const d = Math.hypot(dx, dy);

          if (d < least && free(wx + dx, wy + dy)) {
            least = d;
            spot = [wx + dx, wy + dy];
          }
        }
      }
    }

    settle(p, ...spot, p.rot);
  }

  // Terminal blocks line up on the left and right edges, with the wires leaving outwards.
  const inner: Box = boxes.reduce<Box>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], boxes.length > 0 ? [...boxes[0]] : [-4, -4, 4, 4]);
  const remote = parts.filter((p) => !p.fixed && p.foot.remote).sort((a, b) => a.y - b.y);
  const centre = (inner[0] + inner[2]) / 2;
  const ends = { left: -Infinity, right: -Infinity };

  for (const p of remote) {
    const side = p.x * input.spread < centre ? 'left' : 'right';
    const x = side === 'left' ? Math.floor(inner[0]) - 2 : Math.ceil(inner[2]) + 2;
    let y = Math.max(Math.round(p.y * input.spread), Math.ceil(inner[1]) + 1, ends[side]);
    const shape = courtyard(p.foot, 0);

    while (boxes.some((o) => hit(shift(shape, x, y), o))) {
      y += 1;
    }

    ends[side] = y + 5;
    settle(p, x, y, side === 'left' ? 0 : 2);
  }

  const all = boxes.reduce<Box>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const around = Number.isFinite(all[0]) ? all : inner;
  const [mx, my] = [input.holes ? 1 : 1, input.holes ? 3 : 1];
  const edge: Box = [Math.floor(around[0]) - mx, Math.floor(around[1]) - my, Math.ceil(around[2]) + mx, Math.ceil(around[3]) + my];
  const holes = input.holes ? [[edge[0] + 1.6, edge[1] + 1.6], [edge[2] - 1.6, edge[1] + 1.6], [edge[2] - 1.6, edge[3] - 1.6], [edge[0] + 1.6, edge[3] - 1.6]].map(([x, y]) => ({ x, y })) : [];
  const overlaps: [string, string][] = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b, k) => {
    if (hit(a, b)) {
      overlaps.push([items[i].id, items[i + 1 + k].id]);
    }
  }));
  const routed = route({
    x0: edge[0],
    y0: edge[1],
    x1: edge[2],
    y1: edge[3],
    holes: holes.map((h) => ({ ...h, r: 1.45 })),
    pads: items.flatMap((i) => i.pads),
    step: input.kind === 'perfboard' || input.trace > 0.5 ? 1 : 0.5,
    layers: input.kind === 'fr4' ? 2 : 1,
    diagonal: input.kind !== 'perfboard',
    limitMs,
  });

  return { ...routed, edge, items, holes, overlaps, ground, ms: performance.now() - started };
}
