import { describe, expect, it } from 'vitest';
import { CATALOG, defaults } from '../src/circuit/catalog';
import { emptyCircuit, extract, pinsOf, readCircuit, type CircuitDoc, type Part } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';
import { Runner, type Frame, type FromRunner } from '../src/circuit/runner';
import { toSpice } from '../src/circuit/spice';
import { addSamples } from '../src/circuit/trace';
import { formatValue, parseValue } from '../src/circuit/units';
import { ANALOG, waveform } from '../src/engine/analog';
import { truthTable } from '../src/engine/analysis';
import { DIGITAL } from '../src/engine/digital';
import { THERMAL_VOLTAGE } from '../src/engine/physics';
import { Simulator } from '../src/engine/simulator';

const part = (id: string, type: string, x: number, y: number, rot = 0, props = {}): Part => ({ id, type, x, y, rot, flip: false, props: { ...defaults(type), ...props } });
const example = (title: string): CircuitDoc => EXAMPLES.find((entry) => entry.title === title)!.build();

function simulate(doc: CircuitDoc): { sim: Simulator; at: (x: number, y: number) => number } {
  const ex = extract(doc);
  const sim = new Simulator(ex.net, doc);

  return { sim, at: (x, y) => sim.voltage(ex.pointNet.get((x + 1048576) * 2097152 + (y + 1048576))!) };
}

describe('units', () => {
  it('reads engineering notation', () => {
    const cases: [string, number][] = [['4k7', 4700], ['10u', 1e-5], ['2,2 M', 2.2e6], ['100 nF', 1e-7], ['1e-3', 1e-3], ['220', 220], ['220 Ω', 220], ['3R3', 3.3], ['-5 V', -5], ['47µF', 47e-6]];
    cases.forEach(([time, value]) => expect(parseValue(time) / value).toBeCloseTo(1, 9));
    expect(parseValue('abc')).toBeNaN();
    expect(parseValue('')).toBeNaN();
  });

  it('writes and reads back the same value', () => {
    for (const value of [1, 4700, 0.0033, 1e-7, 2.2e6, 999.9]) {
      expect(parseValue(formatValue(value, '', 6)) / value).toBeCloseTo(1, 5);
    }

    expect(formatValue(0.9999999, 'V')).toBe('1 V');
  });
});

describe('catalog', () => {
  it('every simulated part has a model with the same number of pins', () => {
    for (const definition of Object.values(CATALOG)) {
      if (['ground', 'label', 'text', 'rail'].includes(definition.type)) {
        continue;
      }

      const props = defaults(definition.type);
      const pins = definition.pins(props);
      expect(new Set(pins.map((pin) => `${pin.x},${pin.y}`)).size, definition.type).toBe(pins.length);

      if (DIGITAL[definition.type]) {
        expect(DIGITAL[definition.type].inputs(props) + DIGITAL[definition.type].outputs(props), definition.type).toBe(pins.length);
      } else {
        expect(ANALOG[definition.type], definition.type).toBeDefined();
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
    const [first, second, circuit] = [0, 1, 2].map((word) => ex.segments.find((segment) => segment.wire === word)!.net);
    expect(first).toBe(circuit);
    expect(first).not.toBe(second);
    expect(ex.junctions).toEqual([[8, 0]]);
  });

  it('labels with the same name share a net; ground is node 0', () => {
    const ex = extract({ wires: [], parts: [part('N1', 'label', 0, 0, 0, { name: 'X' }), part('N2', 'label', 9, 9, 0, { name: 'X' }), part('G', 'ground', 3, 3), part('R', 'resistor', 5, 3)] });
    expect(ex.pins.get('N1')).toEqual(ex.pins.get('N2'));
    expect(ex.pins.get('R')![0]).toBe(0);
  });

  it('rotation keeps pins on the grid and four turns return home', () => {
    const otherPart = part('Q', 'npn', 4, 7);
    const home = pinsOf(otherPart);
    expect(pinsOf({ ...otherPart, rot: 4 })).toEqual(home);
    pinsOf({ ...otherPart, rot: 1, flip: true }).forEach((pin) => expect(Number.isInteger(pin.x) && Number.isInteger(pin.y)).toBe(true));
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
    const top = ex.segments.map((segment, index) => [segment, out[index]] as const).filter(([segment]) => segment.wire === 0).sort((x, y) => x[0].from - y[0].from);
    expect(top[0][1]).toBeCloseTo(0.15, 6);
    expect(top[1][1]).toBeCloseTo(0.05, 6);
  });

  it('rejects foreign files and repairs repeated ids', () => {
    expect(() => readCircuit({ hello: 1 })).toThrow();
    expect(() => readCircuit({ kind: 'circuit', parts: [{ type: 'flux-capacitor' }], wires: [] })).toThrow();
    const doc = readCircuit(JSON.parse(JSON.stringify({ kind: 'circuit', parts: [{ id: 'R1', type: 'resistor', x: 0, y: 0 }, { id: 'R1', type: 'resistor', x: 9, y: 0 }], wires: [] })));
    expect(new Set(doc.parts.map((otherPart) => otherPart.id)).size).toBe(2);
  });
});

describe('examples', () => {
  for (const entry of EXAMPLES) {
    it(`${entry.title}: loads, has no loose pins and runs`, () => {
      const doc = entry.build();
      const loose = extract(doc).open.map((output) => `${output.part}.${pinsOf(doc.parts.find((otherPart) => otherPart.id === output.part)!)[output.pin].name}`);
      expect(loose.filter((count) => !/dp$|CO$/.test(count) && !/^C\d+\.2$/.test(count))).toEqual([]);
      expect(readCircuit(JSON.parse(JSON.stringify(doc))).parts).toHaveLength(doc.parts.length);
      const { sim } = simulate(doc);

      for (let index = 0; index < 40; index += 1) {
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
    const value = sim.current('R1') * 220;
    expect(value).toBeGreaterThan(14);
    expect(value).toBeLessThan(16);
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
    const value = sim.current('R1') * 5;
    expect(value).toBeGreaterThan(4.7);
    expect(value).toBeLessThan(5.5);
  });

  it('three-way switches: either one toggles the lamp', () => {
    const doc = example('Dois interruptores paralelos');
    const lit = (first: boolean, second: boolean): boolean => {
      const copy = structuredClone(doc);
      copy.parts.find((otherPart) => otherPart.id === 'S1')!.props.closed = first;
      copy.parts.find((otherPart) => otherPart.id === 'S2')!.props.closed = second;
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
    const word = ex.pins.get('DS1')!.reduce((total, count, index) => total + sim.logic.read(count) * 2 ** index, 0);
    expect(word).toBe(8);
  });

  it('64-bit gate adder gets the sum right', () => {
    const doc = example('Somador de 64 bits em portas');
    const ex = extract(doc);
    const { sim } = simulate(doc);
    sim.step();
    let [first, second, step] = [0n, 0n, 0n];

    for (let index = 0; index < 64; index += 1) {
      first += index % 2 === 0 ? 1n << BigInt(index) : 0n;
      second += index % 3 === 0 ? 1n << BigInt(index) : 0n;
      step += BigInt(sim.logic.read(ex.pins.get(`S${index}`)![0])) << BigInt(index);
    }

    step += BigInt(sim.logic.read(ex.pins.get('COUT')![0])) << 64n;
    expect(step).toBe(first + second);
  });

  it('R-2R ladder makes 16 even steps', () => {
    const { sim, at } = simulate(example('Conversor D/A R-2R'));
    const levels = new Map<number, number>();
    const ex = extract(example('Conversor D/A R-2R'));
    const entity = ex.pins.get('CT1')!.slice(3, 7);
    sim.runUntil(0.02, () => {
      levels.set(entity.reduce((total, count, index) => total + sim.logic.read(count) * 2 ** index, 0), at(28, 13));
    });
    expect(levels.size).toBe(16);
    levels.forEach((level, code) => expect(Math.abs(level - (5 * code) / 16)).toBeLessThan(0.02));
  });
});

describe('truth table from a drawing', () => {
  it('full adder', () => {
    const doc = { wires: [], parts: [part('A', 'logicin', -5, -1), part('B', 'logicin', -5, 0), part('C', 'logicin', -5, 1), part('U', 'fulladder', 0, 0), part('S', 'probe', 5, -1), part('CO', 'probe', 5, 0)] };
    expect(truthTable(extract(doc).net).rows.map((row) => row.out)).toEqual(['00', '10', '10', '01', '10', '01', '01', '11']);
  });
});

describe('runner', () => {
  const load = (doc: CircuitDoc, keep = false): Parameters<Runner['handle']>[0] => {
    const ex = extract(doc);

    return { type: 'load', load: { ...doc, net: ex.net, keep, probes: [{ id: 'p', kind: 'voltage', part: 'C1', a: ex.pins.get('C1')![0], b: ex.pins.get('C1')![1] }] } };
  };
  const frame = (messages: FromRunner[]): Frame => {
    expect(messages[0].type).toBe('frame');

    return (messages[0] as { frame: Frame }).frame;
  };

  it('keeps pace with the clock and fills the scope', () => {
    const runner = new Runner(() => 0);
    runner.handle(load(example('Carga e descarga RC')));
    let samples = 0;
    let time = 0;

    for (let index = 0; index < 60; index += 1) {
      const otherFrame = frame(runner.tick(1 / 60));
      time = otherFrame.time;
      samples += otherFrame.scopes[0].samples.length / 3;
    }

    expect(time).toBeCloseTo(0.005, 3);
    expect(samples).toBeGreaterThan(60);
  });

  it('obeys pause, single step, new values, scope window and reset', () => {
    const runner = new Runner(() => 0);
    const doc = example('Carga e descarga RC');
    const source = doc.parts.find((otherPart) => otherPart.id !== 'C1' && otherPart.type !== 'ground' && otherPart.type !== 'resistor')!;
    runner.handle(load(doc));
    runner.handle({ type: 'run', on: false });
    expect(runner.tick(1)).toEqual([]);
    const before = runner.sim!.steps;
    expect(frame(runner.handle({ type: 'step' })).steps).toBe(before + 1);
    expect(runner.handle({ type: 'window', window: 0.5 })).toEqual([]);
    expect(runner.handle({ type: 'prop', id: source.id, props: { ...source.props, amp: 7 } })).toEqual([]);
    expect(runner.sim!.net.parts.find((otherPart) => otherPart.id === source.id)!.props.amp).toBe(7);
    expect(runner.handle({ type: 'prop', id: 'nobody', props: {} })).toEqual([]);
    runner.handle({ type: 'run', on: true });
    const late = frame(runner.tick(0.5)).time;
    expect(frame(runner.handle({ type: 'reset' })).time).toBeLessThan(late);
  });

  it('keeps the charge when the circuit changes while it runs', () => {
    const runner = new Runner(() => 0);
    runner.handle(load(example('Carga e descarga RC')));
    runner.tick(0.5);
    const { time } = runner.sim!;
    expect(frame(runner.handle(load(example('Carga e descarga RC'), true))).time).toBeGreaterThanOrEqual(time);
  });

  it('burns a part, tells why, and repairs only the one asked for', () => {
    const doc = emptyCircuit();
    const net = { hasGround: true, nodeCount: 2, parts: [{ id: 'V1', type: 'vdc', nodes: [1, 0], props: { ...defaults('vdc'), v: 100 } }, { id: 'R1', type: 'resistor', nodes: [1, 0], props: { ...defaults('resistor'), r: 100 } }] };
    const runner = new Runner(() => 0);
    runner.handle({ type: 'load', load: { ...doc, net, damage: true, keep: false, probes: [], speed: 1 } });
    runner.handle({ type: 'pace', screenHeat: true, aging: 0 });
    const burnt = frame(runner.tick(5)).health!;
    expect(burnt[4 + 2]).toBeGreaterThan(0);
    expect(burnt[4 + 3]).toBeGreaterThan(50);
    expect(frame(runner.handle({ type: 'repair', id: 'V1' })).health![4 + 2]).toBeGreaterThan(0);
    expect(frame(runner.handle({ type: 'repair' })).health![4 + 2]).toBe(0);
  });

  it('respects the processing budget on a heavy circuit', () => {
    let now = 0;
    const runner = new Runner(() => {
      now += 5;

      return now;
    });
    runner.handle(load(example('Carga e descarga RC')));
    runner.handle({ type: 'speed', speed: 1e6 });
    expect(frame(runner.tick(0.1, 12)).steps).toBeLessThan(10);
  });

  it('reports errors with the guilty part instead of dying', () => {
    const doc: CircuitDoc = { ...emptyCircuit(), parts: [part('C1', 'capacitor', 0, 0), part('V1', 'vdc', 0, 4), part('V2', 'vdc', 0, 4, 0, { v: 9 })] };
    const out = new Runner().handle(load(doc));
    expect(out[0]).toMatchObject({ type: 'error', part: expect.stringMatching(/^V/) });
  });
});

describe('oscilloscope trace', () => {
  it('drops the previous run when time goes back, and keeps a limited past', () => {
    const trace = [2, 5, 5];
    addSamples(trace, []);
    expect(trace).toEqual([2, 5, 5]);
    addSamples(trace, [2.1, 4, 5]);
    expect(trace).toEqual([2, 5, 5, 2.1, 4, 5]);
    addSamples(trace, [0, 1, 1]);
    expect(trace).toEqual([0, 1, 1]);
    addSamples(trace, Array.from({ length: 3 * 3000 }, (_, index) => 1 + index));
    expect(trace).toHaveLength(3 * 2600);
    expect(trace.at(-1)).toBe(9000);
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

  const export1 = (type: string, props = {}, count = 2): string => toSpice({ parts: [{ id: 'X1', type, nodes: [3, 4, 5, 6].slice(0, count), props: { ...defaults(type), ...props } }], hasGround: true, nodeCount: 7 }, 'x');

  it('writes every electrical part with its nodes in SPICE order', () => {
    const cases: [string, object, number, string][] = [
      ['resistor', { r: 4700 }, 2, 'RX1 3 4 4700'],
      ['lamp', { v: 120, w: 60 }, 2, 'RX1 3 4 240'],
      ['potentiometer', { r: 1e4, pos: 0.25 }, 3, 'RX1a 3 4 2500\nRX1b 4 5 7500'],
      ['capacitor', { c: 1e-6, v0: 2 }, 2, 'CX1 3 4 0.000001 IC=2'],
      ['inductor', { l: 0.01, rs: 0, i0: 0 }, 2, 'LX1 3 4 0.01 IC=0'],
      ['idc', { i: 0.01 }, 2, 'IX1 4 3 DC 0.01'],
      ['vcvs', { gain: 10 }, 4, 'EX1 3 4 5 6 10'],
      ['vccs', { gain: 0.001 }, 4, 'GX1 4 3 5 6 0.001'],
      ['switch', { closed: true }, 2, 'RX1 3 4 1m'],
      ['button', { closed: false }, 2, 'RX1 3 4 1T'],
      ['ammeter', {}, 2, 'VX1 3 4 0'],
      ['voltmeter', {}, 2, 'RX1 3 4 10Meg'],
      ['opamp', { vmin: -12, vmax: 12, gain: 1e5 }, 3, 'BX1 5 0 V=max(-12, min(12, 100000*V(3,4)))'],
      ['pmos', { vth: 2, k: 0.1, lambda: 0.01 }, 3, 'MX1 4 3 5 5 M_X1 L=1u W=1u\n.model M_X1 PMOS(VTO=-2 KP=0.1 LAMBDA=0.01)'],
      ['zener', { vz: 5.1, is: 1e-14 }, 2, 'DX1 3 4 M_X1\n.model M_X1 D(IS=1e-14 BV=5.1 IBV=5m)'],
      ['diode', { is: 2.52e-9, n: 1.752, rs: 0.568 }, 2, 'DX1 3 4 M_X1\n.model M_X1 D(IS=2.52e-9 N=1.752 RS=0.568)'],
    ];
    cases.forEach(([type, props, count, wanted]) => expect(export1(type, props, count), type).toContain(`\n${wanted}\n`));
    expect(export1('timer555', {}, 4)).toMatch(/^\* X1 \(timer555\)/m);
  });

  it('keeps the internal resistance of sources and coils, through a node of their own', () => {
    expect(export1('battery', { v: 9, rs: 1.5 })).toContain('\nVX1 X1_i 4 DC 9\nRX1_s 3 X1_i 1.5\n');
    expect(export1('inductor', { l: 0.01, rs: 2, i0: 0 })).toContain('\nLX1 X1_i 4 0.01 IC=0\nRX1_s 3 X1_i 2\n');
  });

  it('an LED leaves with the junction the simulator uses: rated current at the rated voltage', () => {
    const [, saturation, emission, series] = /IS=(\S+) N=(\S+) RS=([^)]+)\)/.exec(export1('led', { vf: 2, inom: 0.02 }))!.map(Number);
    expect(saturation * Math.expm1((2 - 0.02 * series) / (emission * THERMAL_VOLTAGE))).toBeCloseTo(0.02, 5);
  });

  /** What a SPICE simulator draws for PULSE(low high delay rise fall width period). */
  const pulse = (text: string, time: number): number => {
    const [low, high, delay, rise, fall, width, period] = /PULSE\(([^)]+)\)/.exec(text)![1].split(' ').map(Number);
    expect(width).toBeGreaterThan(0);
    const since = (((time - delay) % period) + period) % period;
    const up = Math.min(since / rise, 1);
    const down = Math.min(Math.max((since - rise - width) / fall, 0), 1);

    return low + (high - low) * (up - down);
  };

  it('a PULSE source draws the same wave as the generator', () => {
    for (const wave of ['square', 'pulse', 'saw', 'triangle']) {
      for (const phase of [0, 90, 200]) {
        const props = { wave, amp: 3, offset: 1, freq: 1000, duty: 30, phase, rs: 0 };
        const text = export1('function', props);

        for (const share of [0.05, 0.15, 0.4, 0.6, 0.85]) {
          expect(Math.abs(pulse(text, share * 1e-3) - waveform(props, share * 1e-3)), `${wave} ${phase} ${share}`).toBeLessThan(0.02);
        }
      }
    }
  });
});

describe('starting in steady state', () => {
  it('the amplifier output is centred on zero from the first cycle', () => {
    const doc = EXAMPLES.find((entry) => entry.title === 'Amplificador emissor comum')!.build();
    const { net, pins } = extract(doc);
    const sim = new Simulator(net);
    sim.settle();
    const load = pins.get(doc.parts.filter((otherPart) => otherPart.type === 'resistor').at(-1)!.id)!;
    let min = Infinity;
    let max = -Infinity;
    sim.runUntil(0.004, (simulator) => {
      const value = simulator.voltage(load[0]) - simulator.voltage(load[1]);
      min = Math.min(min, value);
      max = Math.max(max, value);
    });
    expect(max - min).toBeGreaterThan(0.5);
    expect(Math.abs(max + min)).toBeLessThan(0.4 * (max - min));
  });
});

it('an open switch shows no current at all', () => {
  const doc = EXAMPLES.find((entry) => entry.title === 'LED com chave')!.build();
  doc.parts.find((otherPart) => otherPart.type === 'switch')!.props.closed = false;
  const runner = new Runner(() => 0);
  runner.handle({ type: 'load', load: { net: extract(doc).net, probes: [], maxStep: 0, logicVoltage: 5, speed: 1, window: 1, keep: false } });
  runner.tick(0.1);
  const message = runner.tick(0.1)[0];
  expect(message.type === 'frame' && [...message.frame.currents].every((entry) => entry === 0)).toBe(true);
});
