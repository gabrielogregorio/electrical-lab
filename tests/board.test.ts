import { describe, expect, it } from 'vitest';
import { footprint } from '../src/board/footprints';
import { boardInput, buildLayout, MOST_PARTS, type Layout } from '../src/board/layout';
import { defaultBoard, MM, readBoard, traceAmps, type Board } from '../src/board/model';
import { applySolder } from '../src/board/solder';
import { CATALOG, defaults } from '../src/circuit/catalog';
import { emptyCircuit, extract, readCircuit, type CircuitDoc } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';
import { Simulator } from '../src/engine/simulator';

const small = EXAMPLES.map((e) => ({ title: e.title, doc: e.build() })).filter((e) => e.doc.parts.length <= MOST_PARTS);
const lay = (doc: CircuitDoc, over: Partial<Board> = {}): Layout => {
  const d = { ...doc, board: { ...defaultBoard(), ...over } };

  return buildLayout(boardInput(d, extract(d)));
};

type Shape = { net: number | null; layer: number; a: [number, number]; b: [number, number]; r: number };

function apart(s: Shape, t: Shape): number {
  const point = (p: [number, number], a: [number, number], b: [number, number]): number => {
    const d = [b[0] - a[0], b[1] - a[1]];
    const n = d[0] ** 2 + d[1] ** 2;
    const k = n === 0 ? 0 : Math.min(Math.max(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / n, 0), 1);

    return Math.hypot(p[0] - a[0] - k * d[0], p[1] - a[1] - k * d[1]);
  };
  const side = (p: [number, number], a: [number, number], b: [number, number]): number => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));

  if (side(s.a, t.a, t.b) * side(s.b, t.a, t.b) < 0 && side(t.a, s.a, s.b) * side(t.b, s.a, s.b) < 0) {
    return -1;
  }

  return Math.min(point(s.a, t.a, t.b), point(s.b, t.a, t.b), point(t.a, s.a, s.b), point(t.b, s.a, s.b)) - s.r - t.r;
}

/** Smallest gap in mm between different nets, and nets left in more than one piece. */
function audit(l: Layout, trace: number): { gap: number; broken: number[] } {
  const w = (trace * MM) / 2;
  const shapes: Shape[] = [
    ...l.traces.flatMap((t) => t.points.slice(1).map((p, k): Shape => ({ net: t.net, layer: t.layer, a: t.points[k], b: p, r: w }))),
    ...l.items.flatMap((i) => i.pads).map((p): Shape => ({ net: p.net, layer: -1, a: [p.x, p.y], b: [p.x, p.y], r: 0.8 * MM })),
    ...l.vias.map((v): Shape => ({ net: v.net, layer: -1, a: [v.x, v.y], b: [v.x, v.y], r: 0.5 * MM })),
  ];
  const up = shapes.map((_, k) => k);
  const find = (k: number): number => (up[k] === k ? k : (up[k] = find(up[k])));
  let gap = Infinity;
  shapes.forEach((s, i) => shapes.forEach((t, j) => {
    if (j <= i || (s.layer >= 0 && t.layer >= 0 && s.layer !== t.layer)) {
      return;
    }

    const d = apart(s, t);

    if (s.net !== t.net || s.net === null) {
      gap = Math.min(gap, d);
    } else if (d < 1e-6) {
      up[find(i)] = find(j);
    }
  }));

  for (const j of l.jumpers) {
    const at = (x: number, y: number): number => shapes.findIndex((s) => s.layer === -1 && s.a[0] === x && s.a[1] === y);
    up[find(at(j.x1, j.y1))] = find(at(j.x2, j.y2));
  }

  const groups = new Map<number, Set<number>>();
  shapes.forEach((s, k) => s.net !== null && groups.set(s.net, (groups.get(s.net) ?? new Set()).add(find(k))));

  return { gap: gap / MM, broken: [...groups].filter(([, g]) => g.size > 1).map(([n]) => n) };
}

describe('board', () => {
  it('every part has a package with all of its pins, on the grid and without two pads in one hole', () => {
    for (const type of Object.keys(CATALOG)) {
      const foot = footprint({ type, props: defaults(type) });

      if (foot) {
        const pins = CATALOG[type].pins(defaults(type)).map((_, k) => k);
        expect(foot.pads.filter((p) => p.pin >= 0).map((p) => p.pin).sort((a, b) => a - b), type).toEqual(pins);
        expect(foot.pads.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)), type).toBe(true);
        expect(new Set(foot.pads.map((p) => `${p.x},${p.y}`)).size, type).toBe(foot.pads.length);
      }
    }
  });

  it.each(small.map((s) => [s.title, s.doc] as const))('%s: everything connected, no short, on the three kinds of board', (_t, doc) => {
    for (const over of [{}, { trace: 0.3 }, { trace: 1.2 }, { kind: 'phenolic' }, { kind: 'perfboard' }] as Partial<Board>[]) {
      const l = lay(doc, over);
      const { gap, broken } = audit(l, over.trace ?? 0.5);
      const tag = JSON.stringify(over);
      expect(gap, tag).toBeGreaterThan(0.14);
      expect(broken, tag).toEqual([]);
      expect(l.overlaps, tag).toEqual([]);

      if (l.jumpers.length > 0 || l.ms > 800) {
        console.log(`${_t} ${tag} fios ${l.jumpers.length} vias ${l.vias.length} ${Math.round(l.ms)} ms`);
      }
    }
  });

  it('the 555 follows the real pinout', () => {
    const doc = EXAMPLES.find((e) => e.title === 'Pisca-pisca com 555')!.build();
    const foot = footprint(doc.parts.find((p) => p.type === 'timer555')!)!;
    const names = CATALOG.timer555.pins({}).map((p) => p.name);
    expect(foot.pads.map((p) => names[p.pin])).toEqual(['GND', 'TRIG', 'OUT', 'RST', 'CTRL', 'THR', 'DIS', 'VCC']);
    expect([foot.pads[0].x < foot.pads[7].x, foot.pads[0].y === foot.pads[7].y]).toEqual([true, true]);
  });

  it('a part moved by hand stays where it was put and overlaps are reported', () => {
    const doc = EXAMPLES.find((e) => e.title === 'Pisca-pisca com 555')!.build();
    const l = lay(doc, { place: { R1: { x: 40, y: 3, rot: 1 }, R2: { x: 40, y: 3, rot: 0 } } });
    expect(l.items.find((i) => i.id === 'R1')).toMatchObject({ x: 40, y: 3, rot: 1 });
    expect(l.overlaps).toEqual([['R1', 'R2']]);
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
    const at = ex.net.parts.findIndex((p) => p.id === 'R1');
    const [a, b] = ex.net.parts[at].nodes;

    return [Math.abs(sim.voltage(a) - sim.voltage(b))];
  };

  it('missing opens, cold adds resistance, good and board off change nothing', () => {
    expect(divider({})[0]).toBeCloseTo(10, 3);
    expect(divider({ 'R1.0': 'cold' })[0]).toBeCloseTo(5, 3);
    expect(divider({ 'R1.0': 'open' })[0]).toBeLessThan(0.01);
    expect(divider({ 'R1.0': 'excess' })[0]).toBeCloseTo(10, 3);
    expect(divider({ 'R1.0': 'open' }, false)[0]).toBeCloseTo(10, 3);
  });

  it.each(small.map((q) => [q.title, q.doc] as const))('%s keeps running with any bad joint', (_t, doc) => {
    for (const state of ['cold', 'open', 'bridge'] as const) {
      for (const part of doc.parts.filter((p) => footprint(p)).slice(0, 12)) {
        const d = { ...doc, board: { ...defaultBoard(), on: true, joints: { [`${part.id}.0`]: state } } };
        const ex = applySolder(extract(d), d);
        const sim = new Simulator(ex.net, d);
        sim.settle();
        sim.runUntil(1e-4);
        expect(ex.net.parts.every((p) => p.nodes.every((k) => Number.isFinite(sim.voltage(k)))), `${part.id} ${state}`).toBe(true);
      }
    }
  });
});
