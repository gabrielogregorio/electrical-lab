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

  for (const part of doc.parts) {
    const foot = footprint(part);

    if (foot) {
      const placed = board.place[part.id];
      const [x, y] = middle(part);
      // Chips stay upright; the other parts keep the way they are drawn.
      const turn = foot.kind === 'dip' || foot.kind === 'display' || foot.kind === 'ledbar' || foot.remote ? 0 : part.rot;
      parts.push({ id: part.id, type: part.type, ...(placed ?? { x, y, rot: turn }), foot, nets: ex.pins.get(part.id) ?? [], volts: part.type === 'rail' ? num(part.props, 'v', 5) : undefined, fixed: Boolean(placed) });
    }
  }

  return { parts, hasGround: ex.net.hasGround, logicVoltage: doc.logicVoltage, spread: board.spread, trace: board.trace, kind: board.kind, holes: board.holes };
}

function middle(part: Part): [number, number] {
  const [left, top, right, distance] = CATALOG[part.type].box(part.props);

  return transform(part, (left + right) / 2, (top + distance) / 2);
}

export const turned = (x: number, y: number, rot: number): [number, number] => {
  const [cornerX, cornerY] = transform({ x: 0, y: 0, rot, flip: false }, x, y);

  return [cornerX + 0, cornerY + 0];
};

/** Space a part takes, pads included, around its own centre. */
export function courtyard(foot: Foot, rot: number): [number, number, number, number] {
  const [left, top, right, distance] = foot.body;
  const pts = [turned(left, top, rot), turned(right, distance, rot)];

  for (const pad of foot.pads) {
    const [x, y] = turned(pad.x, pad.y, rot);
    pts.push([x - 0.4, y - 0.4], [x + 0.4, y + 0.4]);
  }

  return [Math.min(...pts.map((point) => point[0])) - 0.12, Math.min(...pts.map((point) => point[1])) - 0.12, Math.max(...pts.map((point) => point[0])) + 0.12, Math.max(...pts.map((point) => point[1])) + 0.12];
}

type Box = [number, number, number, number];
const shift = (box: Box, x: number, y: number): Box => [box[0] + x, box[1] + y, box[2] + x, box[3] + y];
const hit = (firstBox: Box, secondBox: Box): boolean => firstBox[0] < secondBox[2] && secondBox[0] < firstBox[2] && firstBox[1] < secondBox[3] && secondBox[1] < firstBox[3];

export function buildLayout(input: BoardInput, limitMs = 4000): Layout {
  const started = performance.now();
  const ground = input.hasGround ? 0 : GND;
  // Supplies of the same voltage are one and the same on a real board.
  const same = new Map<number, number>();
  const rails = new Map<number, number>();
  const parts = input.parts.filter((part) => {
    if (part.volts === undefined) {
      return true;
    }

    const old = rails.get(part.volts);

    if (old === undefined) {
      rails.set(part.volts, part.nets[0]);

      return true;
    }

    same.set(part.nets[0], old);

    return false;
  });
  const logic = rails.get(input.logicVoltage);
  const vcc = logic ?? VCC;
  const netOf = (node: number | undefined): number | null => (node === undefined ? null : same.get(node) ?? node);

  if (logic === undefined && parts.some((part) => part.foot.pads.some((pad) => pad.tie === 'vcc'))) {
    parts.push({ id: SUPPLY_ID, type: 'supply', x: Math.min(...parts.map((part) => part.x)) - 9, y: Math.min(...parts.map((part) => part.y)), rot: 0, foot: SUPPLY, nets: [], fixed: false });
  }

  const boxes: Box[] = [];
  const items: Item[] = [];
  const settle = (part: BoardInput['parts'][number], x: number, y: number, rot: number): void => {
    boxes.push(shift(courtyard(part.foot, rot), x, y));
    const pads = part.foot.pads.map((pad): PlacedPad => {
      const [padX, padY] = turned(pad.x, pad.y, rot);

      return { x: x + padX, y: y + padY, net: pad.pin >= 0 ? netOf(part.nets[pad.pin]) : pad.tie === 'gnd' ? ground : pad.tie === 'vcc' ? vcc : null, pin: pad.pin, part: part.id };
    });
    items.push({ id: part.id, type: part.type, x, y, rot, foot: part.foot, pads });
  };
  parts.filter((part) => part.fixed).forEach((part) => settle(part, part.x, part.y, part.rot));
  const area = (part: BoardInput['parts'][number]): number => (part.foot.body[2] - part.foot.body[0]) * (part.foot.body[3] - part.foot.body[1]);

  for (const piece of parts.filter((part) => !part.fixed && !part.foot.remote).sort((left, right) => area(right) - area(left))) {
    const wide = courtyard(piece.foot, piece.rot);
    const [cx, cy] = [(wide[0] + wide[2]) / 2, (wide[1] + wide[3]) / 2];
    const [wx, wy] = [Math.round(piece.x * input.spread - cx), Math.round(piece.y * input.spread - cy)];
    const free = (x: number, y: number): boolean => {
      // Half a tenth of air on each side leaves room for one trace.
      const otherBox = shift(wide, x, y);
      const roomy: Box = [otherBox[0] - 0.4, otherBox[1] - 0.4, otherBox[2] + 0.4, otherBox[3] + 0.4];

      return !boxes.some((box) => hit(roomy, box));
    };
    let spot: [number, number] = [wx, wy];
    let least = Infinity;

    for (let ring = 0; ring < 80 && least === Infinity; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (const dy of Math.abs(dx) === ring ? Array.from({ length: 2 * ring + 1 }, (_, index) => index - ring) : [-ring, ring]) {
          const distance = Math.hypot(dx, dy);

          if (distance < least && free(wx + dx, wy + dy)) {
            least = distance;
            spot = [wx + dx, wy + dy];
          }
        }
      }
    }

    settle(piece, ...spot, piece.rot);
  }

  // Terminal blocks line up on the left and right edges, with the wires leaving outwards.
  const inner: Box = boxes.reduce<Box>((firstBox, secondBox) => [Math.min(firstBox[0], secondBox[0]), Math.min(firstBox[1], secondBox[1]), Math.max(firstBox[2], secondBox[2]), Math.max(firstBox[3], secondBox[3])], boxes.length > 0 ? [...boxes[0]] : [-4, -4, 4, 4]);
  const remote = parts.filter((part) => !part.fixed && part.foot.remote).sort((left, right) => left.y - right.y);
  const centre = (inner[0] + inner[2]) / 2;
  const ends = { left: -Infinity, right: -Infinity };

  for (const part of remote) {
    const side = part.x * input.spread < centre ? 'left' : 'right';
    const x = side === 'left' ? Math.floor(inner[0]) - 2 : Math.ceil(inner[2]) + 2;
    let y = Math.max(Math.round(part.y * input.spread), Math.ceil(inner[1]) + 1, ends[side]);
    const shape = courtyard(part.foot, 0);

    while (boxes.some((box) => hit(shift(shape, x, y), box))) {
      y += 1;
    }

    ends[side] = y + 5;
    settle(part, x, y, side === 'left' ? 0 : 2);
  }

  const all = boxes.reduce<Box>((firstBox, secondBox) => [Math.min(firstBox[0], secondBox[0]), Math.min(firstBox[1], secondBox[1]), Math.max(firstBox[2], secondBox[2]), Math.max(firstBox[3], secondBox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const around = Number.isFinite(all[0]) ? all : inner;
  const [mx, my] = [input.holes ? 1 : 1, input.holes ? 3 : 1];
  const edge: Box = [Math.floor(around[0]) - mx, Math.floor(around[1]) - my, Math.ceil(around[2]) + mx, Math.ceil(around[3]) + my];
  const holes = input.holes ? [[edge[0] + 1.6, edge[1] + 1.6], [edge[2] - 1.6, edge[1] + 1.6], [edge[2] - 1.6, edge[3] - 1.6], [edge[0] + 1.6, edge[3] - 1.6]].map(([x, y]) => ({ x, y })) : [];
  const overlaps: [string, string][] = [];
  boxes.forEach((otherBox, position) => boxes.slice(position + 1).forEach((box, index) => {
    if (hit(otherBox, box)) {
      overlaps.push([items[position].id, items[position + 1 + index].id]);
    }
  }));
  const routed = route({
    x0: edge[0],
    y0: edge[1],
    x1: edge[2],
    y1: edge[3],
    holes: holes.map((hole) => ({ ...hole, r: 1.45 })),
    pads: items.flatMap((item) => item.pads),
    step: input.kind === 'perfboard' || input.trace > 0.5 ? 1 : 0.5,
    layers: input.kind === 'fr4' ? 2 : 1,
    diagonal: input.kind !== 'perfboard',
    limitMs,
  });

  return { ...routed, edge, items, holes, overlaps, ground, ms: performance.now() - started };
}
