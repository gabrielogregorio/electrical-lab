import { describe, expect, it } from 'vitest';
import { CATALOG, defaults } from '../src/circuit/catalog';
import { emptyCircuit, extract, pinsOf, readCircuit, type CircuitDoc, type Part } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';
import { Runner, type Frame, type FromRunner } from '../src/circuit/runner';
import { toSpice } from '../src/circuit/spice';
import { formatValue, parseValue } from '../src/circuit/units';
import { ANALOG } from '../src/engine/analog';
import { truthTable } from '../src/engine/analysis';
import { DIGITAL } from '../src/engine/digital';
import { Simulator } from '../src/engine/simulator';

const part = (id: string, type: string, x: number, y: number, rot = 0, props = {}): Part => ({ id, type, x, y, rot, flip: false, props: { ...defaults(type), ...props } });
const example = (title: string): CircuitDoc => EXAMPLES.find((e) => e.title === title)!.build();

function simulate(doc: CircuitDoc): { sim: Simulator; at: (x: number, y: number) => number } {
  const ex = extract(doc);
  const sim = new Simulator(ex.net, doc);

  return { sim, at: (x, y) => sim.voltage(ex.pointNet.get((x + 1048576) * 2097152 + (y + 1048576))!) };
}

describe('units', () => {
  it('reads engineering notation', () => {
    const cases: [string, number][] = [['4k7', 4700], ['10u', 1e-5], ['2,2 M', 2.2e6], ['100 nF', 1e-7], ['1e-3', 1e-3], ['220', 220], ['220 Ω', 220], ['3R3', 3.3], ['-5 V', -5], ['47µF', 47e-6]];
    cases.forEach(([t, v]) => expect(parseValue(t) / v).toBeCloseTo(1, 9));
    expect(parseValue('abc')).toBeNaN();
    expect(parseValue('')).toBeNaN();
  });

  it('writes and reads back the same value', () => {
    for (const v of [1, 4700, 0.0033, 1e-7, 2.2e6, 999.9]) {
      expect(parseValue(formatValue(v, '', 6)) / v).toBeCloseTo(1, 5);
    }

    expect(formatValue(0.9999999, 'V')).toBe('1 V');
  });
});

describe('catalog', () => {
  it('every simulated part has a model with the same number of pins', () => {
    for (const d of Object.values(CATALOG)) {
      if (['ground', 'label', 'text', 'rail'].includes(d.type)) {
        continue;
      }

      const props = defaults(d.type);
      const pins = d.pins(props);
      expect(new Set(pins.map((p) => `${p.x},${p.y}`)).size, d.type).toBe(pins.length);

      if (DIGITAL[d.type]) {
        expect(DIGITAL[d.type].inputs(props) + DIGITAL[d.type].outputs(props), d.type).toBe(pins.length);
      } else {
        expect(ANALOG[d.type], d.type).toBeDefined();
      }
    }
  });
});

describe('reading the drawing', () => {
  it('joins at ends and T junctions, not at plain crossings', () => {
    const doc = { parts: [], wires: [
      { id: 'a', x1: 0, y1: 0, x2: 10, y2: 0 },
      { id: 'b', x1: 5, y1: -5, x2: 5, y2: 5 },
      { id: 'c', x1: 8, y1: 0, x2: 8, y2: 4 },
    ] };
    const ex = extract(doc);
    const [a, b, c] = [0, 1, 2].map((w) => ex.segments.find((s) => s.wire === w)!.net);
    expect(a).toBe(c);
    expect(a).not.toBe(b);
    expect(ex.junctions).toEqual([[8, 0]]);
  });

  it('labels with the same name share a net; ground is node 0', () => {
    const ex = extract({ wires: [], parts: [part('N1', 'label', 0, 0, 0, { name: 'X' }), part('N2', 'label', 9, 9, 0, { name: 'X' }), part('G', 'ground', 3, 3), part('R', 'resistor', 5, 3)] });
    expect(ex.pins.get('N1')).toEqual(ex.pins.get('N2'));
    expect(ex.pins.get('R')![0]).toBe(0);
  });

  it('rotation keeps pins on the grid and four turns return home', () => {
    const p = part('Q', 'npn', 4, 7);
    const home = pinsOf(p);
    expect(pinsOf({ ...p, rot: 4 })).toEqual(home);
    pinsOf({ ...p, rot: 1, flip: true }).forEach((q) => expect(Number.isInteger(q.x) && Number.isInteger(q.y)).toBe(true));
  });

  it('wire current obeys Kirchhoff at a T', () => {
    const doc: CircuitDoc = { ...emptyCircuit(), parts: [part('V', 'vdc', 0, 2, 1, { v: 10 }), part('R1', 'resistor', 6, 2, 1, { r: 100 }), part('R2', 'resistor', 10, 2, 1, { r: 200 }), part('G', 'ground', 0, 4)], wires: [
      { id: 'a', x1: 0, y1: 0, x2: 10, y2: 0 },
      { id: 'b', x1: 0, y1: 4, x2: 10, y2: 4 },
    ] };
    const ex = extract(doc);
    const sim = new Simulator(ex.net);
    sim.operatingPoint();
    const out = new Float64Array(ex.segments.length);
    ex.wireCurrents(sim.currents(), out);
    const top = ex.segments.map((s, k) => [s, out[k]] as const).filter(([s]) => s.wire === 0).sort((x, y) => x[0].from - y[0].from);
    expect(top[0][1]).toBeCloseTo(0.15, 6);
    expect(top[1][1]).toBeCloseTo(0.05, 6);
  });

  it('rejects foreign files and repairs repeated ids', () => {
    expect(() => readCircuit({ hello: 1 })).toThrow();
    expect(() => readCircuit({ kind: 'circuit', parts: [{ type: 'flux-capacitor' }], wires: [] })).toThrow();
    const doc = readCircuit(JSON.parse(JSON.stringify({ kind: 'circuit', parts: [{ id: 'R1', type: 'resistor', x: 0, y: 0 }, { id: 'R1', type: 'resistor', x: 9, y: 0 }], wires: [] })));
    expect(new Set(doc.parts.map((p) => p.id)).size).toBe(2);
  });
});

describe('examples', () => {
  for (const e of EXAMPLES) {
    it(`${e.title}: loads, has no loose pins and runs`, () => {
      const doc = e.build();
      const loose = extract(doc).open.map((o) => `${o.part}.${pinsOf(doc.parts.find((p) => p.id === o.part)!)[o.pin].name}`);
      expect(loose.filter((n) => !/dp$|CO$/.test(n) && !/^C\d+\.2$/.test(n))).toEqual([]);
      expect(readCircuit(JSON.parse(JSON.stringify(doc))).parts).toHaveLength(doc.parts.length);
      const { sim } = simulate(doc);

      for (let k = 0; k < 40; k += 1) {
        sim.step();
      }

      expect(sim.time).toBeGreaterThan(0);
    });
  }

  it('LED current is about 21 mA', () => {
    const { sim } = simulate(example('LED com chave'));
    sim.runUntil(0.01);
    expect(sim.current('R1')).toBeCloseTo(0.0212, 3);
  });

  it('bridge rectifier delivers a smooth 15 V', () => {
    const { sim } = simulate(example('Ponte retificadora'));
    sim.runUntil(0.08);
    const v = sim.current('R1') * 220;
    expect(v).toBeGreaterThan(14);
    expect(v).toBeLessThan(16);
  });

  it('common emitter: bias as computed by hand and gain near gm·Rc', () => {
    const doc = example('Amplificador emissor comum');
    const { sim, at } = simulate(doc);
    let hi = -Infinity;
    let lo = Infinity;
    sim.runUntil(0.6);
    sim.runUntil(0.604, () => {
      hi = Math.max(hi, at(10, 3));
      lo = Math.min(lo, at(10, 3));
    });
    expect((hi + lo) / 2).toBeGreaterThan(7);
    expect((hi + lo) / 2).toBeLessThan(8);
    const gain = (hi - lo) / 0.01;
    expect(gain).toBeGreaterThan(120);
    expect(gain).toBeLessThan(190);
  });

  it('buck converter settles close to duty times input', () => {
    const { sim } = simulate(example('Conversor buck'));
    sim.runUntil(3e-3);
    const v = sim.current('R1') * 5;
    expect(v).toBeGreaterThan(4.7);
    expect(v).toBeLessThan(5.5);
  });

  it('three-way switches: either one toggles the lamp', () => {
    const doc = example('Dois interruptores paralelos');
    const lit = (a: boolean, b: boolean): boolean => {
      const copy = structuredClone(doc);
      copy.parts.find((p) => p.id === 'S1')!.props.closed = a;
      copy.parts.find((p) => p.id === 'S2')!.props.closed = b;
      const { sim } = simulate(copy);
      sim.runUntil(1 / 240);

      return sim.visual('LA1') > 0.5;
    };
    expect([lit(false, false), lit(false, true), lit(true, false), lit(true, true)]).toEqual([true, false, false, true]);
  });

  it('4-bit adder shows 5 + 3 = 8', () => {
    const doc = example('Somador de 4 bits');
    const ex = extract(doc);
    const { sim } = simulate(doc);
    sim.step();
    const word = ex.pins.get('DS1')!.reduce((w, n, k) => w + sim.logic.read(n) * 2 ** k, 0);
    expect(word).toBe(8);
  });

  it('64-bit gate adder gets the sum right', () => {
    const doc = example('Somador de 64 bits em portas');
    const ex = extract(doc);
    const { sim } = simulate(doc);
    sim.step();
    let [a, b, s] = [0n, 0n, 0n];

    for (let k = 0; k < 64; k += 1) {
      a += k % 2 === 0 ? 1n << BigInt(k) : 0n;
      b += k % 3 === 0 ? 1n << BigInt(k) : 0n;
      s += BigInt(sim.logic.read(ex.pins.get(`S${k}`)![0])) << BigInt(k);
    }

    s += BigInt(sim.logic.read(ex.pins.get('COUT')![0])) << 64n;
    expect(s).toBe(a + b);
  });

  it('R-2R ladder makes 16 even steps', () => {
    const { sim, at } = simulate(example('Conversor D/A R-2R'));
    const levels = new Map<number, number>();
    const ex = extract(example('Conversor D/A R-2R'));
    const q = ex.pins.get('CT1')!.slice(3, 7);
    sim.runUntil(0.02, () => {
      levels.set(q.reduce((w, n, k) => w + sim.logic.read(n) * 2 ** k, 0), at(28, 13));
    });
    expect(levels.size).toBe(16);
    levels.forEach((v, code) => expect(Math.abs(v - (5 * code) / 16)).toBeLessThan(0.02));
  });
});

describe('truth table from a drawing', () => {
  it('full adder', () => {
    const doc = { wires: [], parts: [part('A', 'logicin', -5, -1), part('B', 'logicin', -5, 0), part('C', 'logicin', -5, 1), part('U', 'fulladder', 0, 0), part('S', 'probe', 5, -1), part('CO', 'probe', 5, 0)] };
    expect(truthTable(extract(doc).net).rows.map((r) => r.out)).toEqual(['00', '10', '10', '01', '10', '01', '01', '11']);
  });
});

describe('runner', () => {
  const load = (doc: CircuitDoc, keep = false): Parameters<Runner['handle']>[0] => {
    const ex = extract(doc);

    return { type: 'load', load: { ...doc, net: ex.net, keep, probes: [{ id: 'p', kind: 'voltage', part: 'C1', a: ex.pins.get('C1')![0], b: ex.pins.get('C1')![1] }] } };
  };
  const frame = (m: FromRunner[]): Frame => {
    expect(m[0].type).toBe('frame');

    return (m[0] as { frame: Frame }).frame;
  };

  it('keeps pace with the clock and fills the scope', () => {
    const r = new Runner(() => 0);
    r.handle(load(example('Carga e descarga RC')));
    let samples = 0;
    let time = 0;

    for (let k = 0; k < 60; k += 1) {
      const f = frame(r.tick(1 / 60));
      time = f.time;
      samples += f.scopes[0].samples.length / 3;
    }

    expect(time).toBeCloseTo(0.005, 3);
    expect(samples).toBeGreaterThan(60);
  });

  it('respects the processing budget on a heavy circuit', () => {
    let now = 0;
    const r = new Runner(() => {
      now += 5;

      return now;
    });
    r.handle(load(example('Carga e descarga RC')));
    r.handle({ type: 'speed', speed: 1e6 });
    expect(frame(r.tick(0.1, 12)).steps).toBeLessThan(10);
  });

  it('reports errors with the guilty part instead of dying', () => {
    const doc: CircuitDoc = { ...emptyCircuit(), parts: [part('C1', 'capacitor', 0, 0), part('V1', 'vdc', 0, 4), part('V2', 'vdc', 0, 4, 0, { v: 9 })] };
    const out = new Runner().handle(load(doc));
    expect(out[0]).toMatchObject({ type: 'error', part: expect.stringMatching(/^V/) });
  });
});

describe('SPICE export', () => {
  it('writes devices, models and polarity', () => {
    const doc = example('Amplificador emissor comum');
    const text = toSpice(extract(doc).net, doc.name);
    expect(text).toMatch(/^Q1 \d+ \d+ \d+ M_Q1$/m);
    expect(text).toMatch(/\.model M_Q1 NPN\(IS=1e-14 BF=100 VAF=100\)/);
    expect(text).toMatch(/SIN\(0 0\.005 1000/);
    expect(text.trim().endsWith('.end')).toBe(true);
  });
});

describe('starting in steady state', () => {
  it('the amplifier output is centred on zero from the first cycle', () => {
    const doc = EXAMPLES.find((e) => e.title === 'Amplificador emissor comum')!.build();
    const { net, pins } = extract(doc);
    const sim = new Simulator(net);
    sim.settle();
    const load = pins.get(doc.parts.filter((p) => p.type === 'resistor').at(-1)!.id)!;
    let min = Infinity;
    let max = -Infinity;
    sim.runUntil(0.004, (s) => {
      const v = s.voltage(load[0]) - s.voltage(load[1]);
      min = Math.min(min, v);
      max = Math.max(max, v);
    });
    expect(max - min).toBeGreaterThan(0.5);
    expect(Math.abs(max + min)).toBeLessThan(0.4 * (max - min));
  });
});

it('an open switch shows no current at all', () => {
  const doc = EXAMPLES.find((e) => e.title === 'LED com chave')!.build();
  doc.parts.find((p) => p.type === 'switch')!.props.closed = false;
  const r = new Runner(() => 0);
  r.handle({ type: 'load', load: { net: extract(doc).net, probes: [], maxStep: 0, logicVoltage: 5, speed: 1, window: 1, keep: false } });
  r.tick(0.1);
  const m = r.tick(0.1)[0];
  expect(m.type === 'frame' && [...m.frame.currents].every((i) => i === 0)).toBe(true);
});
