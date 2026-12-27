import { describe, expect, it } from 'vitest';
import { truthTable } from '../src/engine/analysis';
import { L0, L1, LX } from '../src/engine/digital';
import { Simulator } from '../src/engine/simulator';
import { netlist, random, type Row } from './helpers';

function table(type: string, count = 2): string {
  const inputs: Row[] = Array.from({ length: count }, (_, index) => [`I${index}`, 'logicin', [index]]);
  const otherTruthTable = truthTable(netlist([...inputs, ['G', type, [...inputs.keys(), count], { inputs: count }], ['P', 'probe', [count]]], false));

  return otherTruthTable.rows.map((row) => row.out).join('');
}

function harness(type: string, inputs: number, outputs: number, props = {}): { set: (word: Record<number, number>) => void; out: (from?: number, count?: number) => number; level: (index: number) => number } {
  const rows: Row[] = Array.from({ length: inputs }, (_, index) => [`I${index}`, 'logicin', [index]]);
  rows.push(['U', type, Array.from({ length: inputs + outputs }, (_, index) => index), props]);
  const sim = new Simulator(netlist(rows, false));
  const settle = (): void => {
    sim.logic.advance(sim.logic.time + 1e-6);
  };
  settle();

  return {
    set: (word) => {
      Object.entries(word).forEach(([index, value]) => sim.update(`I${index}`, { on: value === 1 }));
      settle();
    },
    level: (index) => sim.logic.read(inputs + index),
    out: (from = 0, count = outputs) => {
      let word = 0;

      for (let index = 0; index < count; index += 1) {
        word += sim.logic.read(inputs + from + index) * 2 ** index;
      }

      return word;
    },
  };
}

const bits = (from: number, count: number, word: number): Record<number, number> => Object.fromEntries(Array.from({ length: count }, (_, index) => [from + index, (word >> index) & 1]));

describe('gates', () => {
  it('truth tables', () => {
    expect(table('and')).toBe('0001');
    expect(table('nand')).toBe('1110');
    expect(table('or')).toBe('0111');
    expect(table('nor')).toBe('1000');
    expect(table('xor')).toBe('0110');
    expect(table('xnor')).toBe('1001');
    expect(table('and', 3)).toBe('00000001');
    expect(table('xor', 3)).toBe('01101001');
  });

  it('a floating input gives X, unless another input decides', () => {
    const sim = new Simulator(netlist([['I', 'logicin', [0], { on: false }], ['A', 'and', [0, 1, 2], { inputs: 2 }], ['O', 'or', [0, 1, 3], { inputs: 2 }]], false));
    sim.logic.advance(1e-6);
    expect(sim.logic.read(2)).toBe(L0);
    expect(sim.logic.read(3)).toBe(LX);
  });

  it('tristate bus: one talks, two disagreeing fight', () => {
    const sim = new Simulator(netlist([
      ['A', 'logicin', [0], { on: true }], ['B', 'logicin', [1], { on: false }], ['EA', 'logicin', [2], { on: true }], ['EB', 'logicin', [3], { on: false }],
      ['T1', 'tristate', [0, 2, 4]], ['T2', 'tristate', [1, 3, 4]],
    ], false));
    sim.logic.advance(1e-6);
    expect(sim.logic.read(4)).toBe(L1);
    sim.update('EB', { on: true });
    sim.logic.advance(2e-6);
    expect(sim.logic.read(4)).toBe(LX);
    sim.update('EA', { on: false });
    sim.logic.advance(3e-6);
    expect(sim.logic.read(4)).toBe(L0);
  });

  it('inertial delay swallows a pulse shorter than the gate', () => {
    const run = (delay: number): number => {
      // A and NOT A: a hazard as wide as the inverter delay (10 ns).
      const sim = new Simulator(netlist([['I', 'logicin', [0], { on: false }], ['N', 'not', [0, 1], { delay: 10 }], ['G', 'and', [0, 1, 2], { inputs: 2, delay }], ['C', 'counter4', [2, 8, 9, 3, 4, 5, 6, 7]], ['R', 'logicin', [8], { on: false }], ['E', 'logicin', [9], { on: true }]], false));
      sim.logic.advance(1e-6);
      sim.update('I', { on: true });
      sim.logic.advance(2e-6);

      return sim.logic.read(3);
    };
    expect(run(2)).toBe(1);
    expect(run(20)).toBe(0);
  });
});

describe('sequential', () => {
  it('D flip-flop samples on the rising edge only', () => {
    const device = harness('dff', 3, 2);
    device.set({ 0: 1 });
    expect(device.level(0)).toBe(L0);
    device.set({ 1: 1 });
    expect([device.level(0), device.level(1)]).toEqual([L1, L0]);
    device.set({ 0: 0 });
    device.set({ 1: 0 });
    expect(device.level(0)).toBe(L1);
    device.set({ 2: 1 });
    expect(device.level(0)).toBe(L0);
  });

  it('JK: hold, set, reset, toggle', () => {
    const device = harness('jkff', 4, 2);
    const pulse = (other: number, index: number): number => {
      device.set({ 0: other, 1: index });
      device.set({ 2: 1 });
      device.set({ 2: 0 });

      return device.level(0);
    };
    expect([pulse(1, 0), pulse(0, 0), pulse(1, 1), pulse(1, 1), pulse(0, 1)]).toEqual([1, 1, 0, 1, 0]);
  });

  it('SR latch remembers and flags the forbidden state', () => {
    const device = harness('srlatch', 2, 2);
    device.set({ 0: 1 });
    device.set({ 0: 0 });
    expect(device.level(0)).toBe(L1);
    device.set({ 0: 1, 1: 1 });
    expect(device.level(0)).toBe(LX);
  });

  it('decade counter wraps at 10 and raises carry on 9', () => {
    const device = harness('counter4', 3, 5, { mod: 10 });
    device.set({ 2: 1 });
    const seen: number[] = [];

    for (let index = 0; index < 12; index += 1) {
      device.set({ 0: 1 });
      device.set({ 0: 0 });
      seen.push(device.out(0, 4));
      expect(device.level(4)).toBe(device.out(0, 4) === 9 ? 1 : 0);
    }

    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
  });

  it('toggle flip-flop, 8-bit register, decoder, multiplexer and demultiplexer', () => {
    const toggle = harness('tff', 4, 2);
    toggle.set({ 0: 1 });
    const first = toggle.level(0);
    toggle.set({ 1: 1 });
    expect(toggle.level(0)).toBe(1 - first);

    const register = harness('register8', 10, 8);
    register.set({ ...bits(0, 8, 0x5a), 8: 0, 9: 1 });
    register.set({ 8: 1 });
    expect(register.out()).toBe(0x5a);
    register.set({ ...bits(0, 8, 0xff), 8: 0, 9: 0 });
    register.set({ 8: 1 });
    expect(register.out()).toBe(0x5a);

    const decoder = harness('decoder3', 4, 8);
    const picker = harness('mux4', 6, 1);
    const spreader = harness('demux4', 3, 4);

    for (let index = 0; index < 8; index += 1) {
      decoder.set({ ...bits(0, 3, index), 3: 1 });
      expect(decoder.out()).toBe(1 << index);
    }

    decoder.set({ 3: 0 });
    expect(decoder.out()).toBe(0);

    for (let index = 0; index < 4; index += 1) {
      picker.set({ ...bits(0, 4, 1 << index), ...bits(4, 2, index) });
      expect(picker.level(0)).toBe(1);
      picker.set(bits(0, 4, 0b1111 ^ (1 << index)));
      expect(picker.level(0)).toBe(0);
      spreader.set({ 0: 1, ...bits(1, 2, index) });
      expect(spreader.out()).toBe(1 << index);
    }
  });

  it('shift register, register, RAM and ROM', () => {
    const step = harness('shift8', 3, 8);

    for (const second of [1, 0, 1, 1]) {
      step.set({ 0: second });
      step.set({ 1: 1 });
      step.set({ 1: 0 });
    }

    expect(step.out()).toBe(0b1011);
    const ram = harness('ram16', 14, 8);

    for (const [first, value] of [[3, 0xa5], [7, 0x3c]]) {
      ram.set({ ...bits(0, 4, first), ...bits(4, 8, value), 13: 1 });
      ram.set({ 12: 1 });
      ram.set({ 12: 0 });
    }

    ram.set({ ...bits(0, 4, 3), 13: 0 });
    expect(ram.out()).toBe(0xa5);
    const rom = harness('rom256', 8, 8, { data: 'de ad be ef' });
    rom.set(bits(0, 8, 2));
    expect(rom.out()).toBe(0xbe);
  });
});

describe('arithmetic', () => {
  it('4-bit adder and comparator, exhaustive', () => {
    const add = harness('adder4', 9, 5);
    const cmp = harness('comparator4', 8, 3);

    for (let first = 0; first < 16; first += 1) {
      for (let second = 0; second < 16; second += 1) {
        add.set({ ...bits(0, 4, first), ...bits(4, 4, second), 8: (first ^ second) & 1 });
        expect(add.out()).toBe(first + second + ((first ^ second) & 1));
        cmp.set({ ...bits(0, 4, first), ...bits(4, 4, second) });
        expect(cmp.out()).toBe(first > second ? 1 : first === second ? 2 : 4);
      }
    }
  });

  it('32-bit ripple adder built from 160 gates', () => {
    const count = 32;
    const rows: Row[] = [];
    let node = 0;
    const fresh = (): number => {
      node += 1;

      return node - 1;
    };
    const first = Array.from({ length: count }, fresh);
    const second = Array.from({ length: count }, fresh);
    let carry = fresh();
    rows.push(['CI', 'logicin', [carry], { on: false }]);
    const sum: number[] = [];

    for (let index = 0; index < count; index += 1) {
      rows.push([`A${index}`, 'logicin', [first[index]]], [`B${index}`, 'logicin', [second[index]]]);
      const [x, step, group, point, circuit] = Array.from({ length: 5 }, fresh);
      rows.push([`X${index}`, 'xor', [first[index], second[index], x]], [`S${index}`, 'xor', [x, carry, step]], [`G${index}`, 'and', [first[index], second[index], group]], [`P${index}`, 'and', [x, carry, point]], [`C${index}`, 'or', [group, point, circuit]]);
      sum.push(step);
      carry = circuit;
    }

    const sim = new Simulator(netlist(rows, false));
    const rnd = random(3);

    for (let inner = 0; inner < 50; inner += 1) {
      const [x, y] = [Math.floor(rnd() * 2 ** count), Math.floor(rnd() * 2 ** count)];

      for (let index = 0; index < count; index += 1) {
        sim.update(`A${index}`, { on: Math.floor(x / 2 ** index) % 2 === 1 });
        sim.update(`B${index}`, { on: Math.floor(y / 2 ** index) % 2 === 1 });
      }

      sim.logic.advance(sim.logic.time + 2e-6);
      const got = sum.reduce((total, step, index) => total + sim.logic.read(step) * 2 ** index, 0) + sim.logic.read(carry) * 2 ** count;
      expect(got).toBe(x + y);
    }
  });
});

describe('mixed signal', () => {
  it('gate output drives an LED through a resistor', () => {
    const sim = new Simulator(netlist([['I', 'logicin', [1], { on: true }], ['N', 'buffer', [1, 2]], ['R', 'resistor', [2, 3], { r: 220 }], ['D', 'led', [3, 0], { vf: 2 }]]));
    sim.runUntil(1e-3);
    expect(sim.visual('D')).toBeGreaterThan(0.01);
    expect(sim.current('N', 1)).toBeCloseTo(-sim.current('R'), 6);
    sim.update('I', { on: false });
    sim.runUntil(2e-3);
    expect(sim.visual('D')).toBeLessThan(1e-6);
  });

  it('inverter with RC feedback oscillates between the thresholds', () => {
    // Levels 0.3 and 0.7 of Vdd: T = 2·RC·ln(0.7/0.3).
    const sim = new Simulator(netlist([['N', 'not', [1, 2]], ['R', 'resistor', [2, 1], { r: 1e4 }], ['C', 'capacitor', [1, 0], { c: 1e-7 }]]), { maxStep: 2e-5 });
    const rises: number[] = [];
    let last = 5;
    sim.runUntil(0.02, (simulator) => {
      const value = simulator.voltage(2);

      if (value > 2.5 && last < 2.5) {
        rises.push(simulator.time);
      }

      last = value;
    });
    const period = (rises[rises.length - 1] - rises[1]) / (rises.length - 2);
    expect(period / (2 * 1.0025e-3 * Math.log(7 / 3))).toBeCloseTo(1, 1.7);
  });

  it('debounced analog switch clocks a counter', () => {
    const sim = new Simulator(netlist([
      ['V', 'vdc', [1, 0], { v: 5 }], ['S', 'switch', [1, 2], { closed: false }], ['R', 'resistor', [2, 0], { r: 1e4 }],
      ['C', 'counter4', [2, 0, 3, 4, 5, 6, 7, 8]], ['E', 'logicin', [3], { on: true }],
    ]));

    for (let index = 1; index <= 3; index += 1) {
      sim.update('S', { closed: true });
      sim.runUntil(index * 0.01);
      sim.update('S', { closed: false });
      sim.runUntil(index * 0.01 + 0.005);
    }

    expect(sim.logic.read(4) + 2 * sim.logic.read(5)).toBe(3);
  });
});
