import { describe, expect, it } from 'vitest';
import { footprint } from '../src/board/footprints';
import { boardInput, buildLayout, MOST_PARTS, type Layout } from '../src/board/layout';
import { defaultBoard, MM, readBoard, traceAmps, type Board } from '../src/board/model';
import { applySolder } from '../src/board/solder';
import { CATALOG, defaults } from '../src/circuit/catalog';
import { emptyCircuit, extract, readCircuit, type CircuitDoc } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';
import { Simulator } from '../src/engine/simulator';

const small = EXAMPLES.map((entry) => ({ title: entry.title, doc: entry.build() })).filter((entry) => entry.doc.parts.length <= MOST_PARTS);
const lay = (doc: CircuitDoc, over: Partial<Board> = {}): Layout => {
  const device = { ...doc, board: { ...defaultBoard(), ...over } };

  return buildLayout(boardInput(device, extract(device)));
};

type Shape = { net: number | null; layer: number; a: [number, number]; b: [number, number]; r: number };

function apart(shape: Shape, otherShape: Shape): number {
  const point = (spot: [number, number], first: [number, number], second: [number, number]): number => {
    const device = [second[0] - first[0], second[1] - first[1]];
    const count = device[0] ** 2 + device[1] ** 2;
    const index = count === 0 ? 0 : Math.min(Math.max(((spot[0] - first[0]) * device[0] + (spot[1] - first[1]) * device[1]) / count, 0), 1);

    return Math.hypot(spot[0] - first[0] - index * device[0], spot[1] - first[1] - index * device[1]);
  };
  const side = (spot: [number, number], first: [number, number], second: [number, number]): number => Math.sign((second[0] - first[0]) * (spot[1] - first[1]) - (second[1] - first[1]) * (spot[0] - first[0]));

  if (side(shape.a, otherShape.a, otherShape.b) * side(shape.b, otherShape.a, otherShape.b) < 0 && side(otherShape.a, shape.a, shape.b) * side(otherShape.b, shape.a, shape.b) < 0) {
    return -1;
  }

  return Math.min(point(shape.a, otherShape.a, otherShape.b), point(shape.b, otherShape.a, otherShape.b), point(otherShape.a, shape.a, shape.b), point(otherShape.b, shape.a, shape.b)) - shape.r - otherShape.r;
}

/** Smallest gap in mm between different nets, and nets left in more than one piece. */
function audit(layout: Layout, trace: number): { gap: number; broken: number[] } {
  const word = (trace * MM) / 2;
  const shapes: Shape[] = [
    ...layout.traces.flatMap((otherTrace) => otherTrace.points.slice(1).map((point, index): Shape => ({ net: otherTrace.net, layer: otherTrace.layer, a: otherTrace.points[index], b: point, r: word }))),
    ...layout.items.flatMap((item) => item.pads).map((pad): Shape => ({ net: pad.net, layer: -1, a: [pad.x, pad.y], b: [pad.x, pad.y], r: 0.8 * MM })),
    ...layout.vias.map((via): Shape => ({ net: via.net, layer: -1, a: [via.x, via.y], b: [via.x, via.y], r: 0.5 * MM })),
  ];
  const up = shapes.map((_, index) => index);
  const find = (index: number): number => (up[index] === index ? index : (up[index] = find(up[index])));
  let gap = Infinity;
  shapes.forEach((otherShape, position) => shapes.forEach((shape, index) => {
    if (index <= position || (otherShape.layer >= 0 && shape.layer >= 0 && otherShape.layer !== shape.layer)) {
      return;
    }

    const device = apart(otherShape, shape);

    if (otherShape.net !== shape.net || otherShape.net === null) {
      gap = Math.min(gap, device);
    } else if (device < 1e-6) {
      up[find(position)] = find(index);
    }
  }));

  for (const jumper of layout.jumpers) {
    const at = (x: number, y: number): number => shapes.findIndex((shape) => shape.layer === -1 && shape.a[0] === x && shape.a[1] === y);
    up[find(at(jumper.x1, jumper.y1))] = find(at(jumper.x2, jumper.y2));
  }

  const groups = new Map<number, Set<number>>();
  shapes.forEach((shape, index) => shape.net !== null && groups.set(shape.net, (groups.get(shape.net) ?? new Set()).add(find(index))));

  return { gap: gap / MM, broken: [...groups].filter(([, group]) => group.size > 1).map(([count]) => count) };
}

describe('board', () => {
  it('every part has a package with all of its pins, on the grid and without two pads in one hole', () => {
    for (const type of Object.keys(CATALOG)) {
      const foot = footprint({ type, props: defaults(type) });

      if (foot) {
        const pins = CATALOG[type].pins(defaults(type)).map((_, index) => index);
        expect(foot.pads.filter((pad) => pad.pin >= 0).map((pad) => pad.pin).sort((left, right) => left - right), type).toEqual(pins);
        expect(foot.pads.every((pad) => Number.isInteger(pad.x) && Number.isInteger(pad.y)), type).toBe(true);
        expect(new Set(foot.pads.map((pad) => `${pad.x},${pad.y}`)).size, type).toBe(foot.pads.length);
      }
    }
  });

  it.each(small.map((step) => [step.title, step.doc] as const))('%s: everything connected, no short, on the three kinds of board', (_t, doc) => {
    for (const over of [{}, { trace: 0.3 }, { trace: 1.2 }, { kind: 'phenolic' }, { kind: 'perfboard' }] as Partial<Board>[]) {
      const layout = lay(doc, over);
      const { gap, broken } = audit(layout, over.trace ?? 0.5);
      const tag = JSON.stringify(over);
      expect(gap, tag).toBeGreaterThan(0.14);
      expect(broken, tag).toEqual([]);
      expect(layout.overlaps, tag).toEqual([]);

      if (layout.jumpers.length > 0 || layout.ms > 800) {
        console.log(`${_t} ${tag} fios ${layout.jumpers.length} vias ${layout.vias.length} ${Math.round(layout.ms)} ms`);
      }
    }
  });

  it('the 555 follows the real pinout', () => {
    const doc = EXAMPLES.find((entry) => entry.title === 'Pisca-pisca com 555')!.build();
    const foot = footprint(doc.parts.find((part) => part.type === 'timer555')!)!;
    const names = CATALOG.timer555.pins({}).map((pin) => pin.name);
    expect(foot.pads.map((pad) => names[pad.pin])).toEqual(['GND', 'TRIG', 'OUT', 'RST', 'CTRL', 'THR', 'DIS', 'VCC']);
    expect([foot.pads[0].x < foot.pads[7].x, foot.pads[0].y === foot.pads[7].y]).toEqual([true, true]);
  });

  it('a part moved by hand stays where it was put and overlaps are reported', () => {
    const doc = EXAMPLES.find((entry) => entry.title === 'Pisca-pisca com 555')!.build();
    const layout = lay(doc, { place: { R1: { x: 40, y: 3, rot: 1 }, R2: { x: 40, y: 3, rot: 0 } } });
    expect(layout.items.find((item) => item.id === 'R1')).toMatchObject({ x: 40, y: 3, rot: 1 });
    expect(layout.overlaps).toEqual([['R1', 'R2']]);
  });

  it('trace current matches the IPC-2221 formula and grows with copper', () => {
    expect(traceAmps(0.5, 35)).toBeCloseTo(1.45, 1);
    expect(traceAmps(0.5, 70)).toBeGreaterThan(traceAmps(0.5, 35));
  });

  it('a file keeps the board and drops what is invalid', () => {
    const doc = { ...emptyCircuit(), board: { ...defaultBoard(), on: true, color: 'blue', joints: { 'R1.0': 'cold' as const }, place: { R1: { x: 3, y: 4, rot: 1 } } } };
    expect(readCircuit(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(readBoard({ color: 'x', trace: 9, joints: { a: 'ok', b: 'zz' }, place: { a: { x: 'q' } } })).toEqual(defaultBoard());
  });
});

describe('solder', () => {
  const divider = (joints: Board['joints'], on = true): number[] => {
    const part = (id: string, type: string, x: number, y: number, props = {}): CircuitDoc['parts'][number] => ({ id, type, x, y, rot: 0, flip: false, props: { ...defaults(type), ...props } });
    const doc: CircuitDoc = {
      ...emptyCircuit(),
      parts: [part('V1', 'vdc', 0, 0, { v: 10 }), part('R1', 'resistor', 6, 0, { r: 1000 }), part('GND1', 'ground', 8, 0)],
      wires: [{ id: 'w1', x1: 2, y1: 0, x2: 4, y2: 0 }],
      board: { ...defaultBoard(), on, joints, coldOhms: 1000 },
    };
    // V1: + at the far left, - on R1; the + goes to ground through a second wire.
    doc.wires.push({ id: 'w2', x1: -2, y1: 0, x2: -2, y2: 4 }, { id: 'w3', x1: -2, y1: 4, x2: 8, y2: 4 }, { id: 'w4', x1: 8, y1: 4, x2: 8, y2: 0 });
    const ex = applySolder(extract(doc), doc);
    const sim = new Simulator(ex.net);
    sim.operatingPoint();
    const at = ex.net.parts.findIndex((otherPart) => otherPart.id === 'R1');
    const [first, second] = ex.net.parts[at].nodes;

    return [Math.abs(sim.voltage(first) - sim.voltage(second))];
  };

  it('missing opens, cold adds resistance, good and board off change nothing', () => {
    expect(divider({})[0]).toBeCloseTo(10, 3);
    expect(divider({ 'R1.0': 'cold' })[0]).toBeCloseTo(5, 3);
    expect(divider({ 'R1.0': 'open' })[0]).toBeLessThan(0.01);
    expect(divider({ 'R1.0': 'excess' })[0]).toBeCloseTo(10, 3);
    expect(divider({ 'R1.0': 'open' }, false)[0]).toBeCloseTo(10, 3);
  });

  it.each(small.map((entity) => [entity.title, entity.doc] as const))('%s keeps running with any bad joint', (_t, doc) => {
    for (const state of ['cold', 'open', 'bridge'] as const) {
      for (const part of doc.parts.filter((otherPart) => footprint(otherPart)).slice(0, 12)) {
        const device = { ...doc, board: { ...defaultBoard(), on: true, joints: { [`${part.id}.0`]: state } } };
        const ex = applySolder(extract(device), device);
        const sim = new Simulator(ex.net, device);
        sim.settle();
        sim.runUntil(1e-4);
        expect(ex.net.parts.every((otherPart) => otherPart.nodes.every((node) => Number.isFinite(sim.voltage(node)))), `${part.id} ${state}`).toBe(true);
      }
    }
  });
});
