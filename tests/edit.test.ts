import { describe, expect, it } from 'vitest';
import { addPart, addWires, copy, cutWires, elbow, snips, move, paste, remove, rotate } from '../src/circuit/edit';
import { emptyCircuit, extract, type CircuitDoc } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';

function connectivity(doc: CircuitDoc): string {
  const groups = new Map<number, string[]>();
  extract(doc).pins.forEach((nets, id) => nets.forEach((net, index) => groups.set(net, [...(groups.get(net) ?? []), `${id}.${index}`])));

  return [...groups.values()].map((group) => group.sort().join(' ')).sort().join('|');
}

const base = (): CircuitDoc => EXAMPLES[0].build();

describe('editing', () => {
  it('moving one part stretches its wires, orthogonal and still connected', () => {
    const doc = base();
    const before = connectivity(doc);
    const after = move(doc, new Set(['B1']), -4, 3);
    expect(connectivity(after)).toBe(before);
    after.wires.forEach((wire) => expect(wire.x1 === wire.x2 || wire.y1 === wire.y2).toBe(true));
  });

  it('moving or turning everything keeps every connection', () => {
    for (const example of EXAMPLES.slice(0, 13)) {
      const doc = example.build();
      const all = new Set([...doc.parts, ...doc.wires].map((entry) => entry.id));
      expect(connectivity(move(doc, all, 7, -5)), example.title).toBe(connectivity(doc));
      expect(connectivity(rotate(doc, all)), example.title).toBe(connectivity(doc));
    }
  });

  it('copy and paste makes an isolated twin with fresh names', () => {
    const doc = base();
    const ids = new Set([...doc.parts, ...doc.wires].map((entry) => entry.id));
    const { doc: twice, ids: fresh } = paste(doc, copy(doc, ids), 40, 0);
    expect(twice.parts).toHaveLength(doc.parts.length * 2);
    expect([...fresh].some((id) => ids.has(id))).toBe(false);
    expect(new Set([...twice.parts, ...twice.wires].map((entry) => entry.id)).size).toBe(twice.parts.length + twice.wires.length);
  });

  it('elbow is orthogonal and empty when there is nowhere to go', () => {
    expect(elbow(0, 0, 3, 4, true)).toEqual([{ x1: 0, y1: 0, x2: 3, y2: 0 }, { x1: 3, y1: 0, x2: 3, y2: 4 }]);
    expect(elbow(2, 2, 2, 2, true)).toEqual([]);
  });

  it('removing a part also removes its scope', () => {
    const doc = base();
    expect(doc.scopes).toHaveLength(1);
    expect(remove(doc, new Set([doc.scopes[0].part!])).scopes).toHaveLength(0);
  });

  it('adds with sequential names', () => {
    let doc = emptyCircuit();
    doc = addPart(doc, 'resistor', 0, 0, 0, false).doc;
    const row = addPart(doc, 'resistor', 9, 0, 0, false);
    expect(row.id).toBe('R2');
    expect(addWires(row.doc, elbow(0, 0, 5, 5, false)).wires.map((wire) => wire.id)).toEqual(['w1', 'w2']);
  });
});

describe('wire cutter', () => {
  const wires = (...list: [number, number, number, number][]): CircuitDoc => ({ ...emptyCircuit(), wires: list.map(([x1, y1, x2, y2], index) => ({ id: `w${index + 1}`, x1, y1, x2, y2 })) });
  const left = (doc: CircuitDoc): number[][] => doc.wires.map((wire) => [wire.x1, wire.y1, wire.x2, wire.y2]);

  it('takes only the stretch between two joints', () => {
    const doc = wires([0, 0, 12, 0], [4, 0, 4, 5], [8, 0, 8, 5]);
    expect(left(cutWires(doc, snips(doc, 6, 0.1, 6, 0.1, 0.4)))).toEqual([[0, 0, 4, 0], [8, 0, 12, 0], [4, 0, 4, 5], [8, 0, 8, 5]]);
  });

  it('leaves alone a wire that only crosses, and takes both when two lie on each other', () => {
    const crossed = wires([0, 0, 10, 0], [5, -5, 5, 5]);
    expect(left(cutWires(crossed, snips(crossed, 2, 0, 2, 0, 0.4)))).toEqual([[5, -5, 5, 5]]);
    const piled = wires([0, 0, 10, 0], [2, 0, 8, 0]);
    expect(left(cutWires(piled, snips(piled, 5, 0, 5, 0, 0.4)))).toEqual([[0, 0, 2, 0], [8, 0, 10, 0]]);
  });

  it('a stroke cuts everything it crosses; empty space cuts nothing', () => {
    const doc = wires([0, 0, 10, 0], [0, 2, 10, 2], [0, 9, 10, 9]);
    expect(left(cutWires(doc, snips(doc, 5, -1, 5, 4, 0.4)))).toEqual([[0, 9, 10, 9]]);
    expect(snips(doc, 5, 5, 5, 5, 0.4)).toEqual([]);
  });
});
