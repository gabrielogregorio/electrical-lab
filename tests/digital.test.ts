import { describe, expect, it } from 'vitest';
import { truthTable } from '../src/engine/analysis';
import { L0, L1, LX } from '../src/engine/digital';
import { Simulator } from '../src/engine/simulator';
import { netlist, random, type Row } from './helpers';

function table(type: string, n = 2): string {
  const inputs: Row[] = Array.from({ length: n }, (_, k) => [`I${k}`, 'logicin', [k]]);
  const t = truthTable(netlist([...inputs, ['G', type, [...inputs.keys(), n], { inputs: n }], ['P', 'probe', [n]]], false));

  return t.rows.map((r) => r.out).join('');
}

/** Drives a part with logic inputs and returns helpers to poke and read it. */
function harness(type: string, inputs: number, outputs: number, props = {}): { set: (w: Record<number, number>) => void; out: (from?: number, count?: number) => number; level: (k: number) => number } {
  const rows: Row[] = Array.from({ length: inputs }, (_, k) => [`I${k}`, 'logicin', [k]]);
  rows.push(['U', type, Array.from({ length: inputs + outputs }, (_, k) => k), props]);
  const sim = new Simulator(netlist(rows, false));
  const settle = (): void => {
    sim.logic.advance(sim.logic.time + 1e-6);
  };
  settle();

  return {
    set: (w) => {
      Object.entries(w).forEach(([k, v]) => sim.update(`I${k}`, { on: v === 1 }));
      settle();
    },
    level: (k) => sim.logic.read(inputs + k),
    out: (from = 0, count = outputs) => {
      let w = 0;

      for (let k = 0; k < count; k += 1) {
        w += sim.logic.read(inputs + from + k) * 2 ** k;
      }

      return w;
    },
  };
}

const bits = (from: number, count: number, w: number): Record<number, number> => Object.fromEntries(Array.from({ length: count }, (_, k) => [from + k, (w >> k) & 1]));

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
    const d = harness('dff', 3, 2);
    d.set({ 0: 1 });
    expect(d.level(0)).toBe(L0);
    d.set({ 1: 1 });
    expect([d.level(0), d.level(1)]).toEqual([L1, L0]);
    d.set({ 0: 0 });
    d.set({ 1: 0 });
    expect(d.level(0)).toBe(L1);
    d.set({ 2: 1 });
    expect(d.level(0)).toBe(L0);
  });

  it('JK: hold, set, reset, toggle', () => {
    const d = harness('jkff', 4, 2);
    const pulse = (j: number, k: number): number => {
      d.set({ 0: j, 1: k });
      d.set({ 2: 1 });
      d.set({ 2: 0 });

      return d.level(0);
    };
    expect([pulse(1, 0), pulse(0, 0), pulse(1, 1), pulse(1, 1), pulse(0, 1)]).toEqual([1, 1, 0, 1, 0]);
  });

  it('SR latch remembers and flags the forbidden state', () => {
    const d = harness('srlatch', 2, 2);
    d.set({ 0: 1 });
    d.set({ 0: 0 });
    expect(d.level(0)).toBe(L1);
    d.set({ 0: 1, 1: 1 });
    expect(d.level(0)).toBe(LX);
  });

  it('decade counter wraps at 10 and raises carry on 9', () => {
    const d = harness('counter4', 3, 5, { mod: 10 });
    d.set({ 2: 1 });
    const seen: number[] = [];

    for (let k = 0; k < 12; k += 1) {
      d.set({ 0: 1 });
      d.set({ 0: 0 });
      seen.push(d.out(0, 4));
      expect(d.level(4)).toBe(d.out(0, 4) === 9 ? 1 : 0);
    }

    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
  });

  it('shift register, register, RAM and ROM', () => {
    const s = harness('shift8', 3, 8);

    for (const b of [1, 0, 1, 1]) {
      s.set({ 0: b });
      s.set({ 1: 1 });
      s.set({ 1: 0 });
    }

    expect(s.out()).toBe(0b1011);
    const ram = harness('ram16', 14, 8);

    for (const [a, v] of [[3, 0xa5], [7, 0x3c]]) {
      ram.set({ ...bits(0, 4, a), ...bits(4, 8, v), 13: 1 });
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

    for (let a = 0; a < 16; a += 1) {
      for (let b = 0; b < 16; b += 1) {
        add.set({ ...bits(0, 4, a), ...bits(4, 4, b), 8: (a ^ b) & 1 });
        expect(add.out()).toBe(a + b + ((a ^ b) & 1));
        cmp.set({ ...bits(0, 4, a), ...bits(4, 4, b) });
        expect(cmp.out()).toBe(a > b ? 1 : a === b ? 2 : 4);
      }
    }
  });

  it('32-bit ripple adder built from 160 gates', () => {
    const n = 32;
    const rows: Row[] = [];
    let node = 0;
    const fresh = (): number => {
      node += 1;

      return node - 1;
    };
    const a = Array.from({ length: n }, fresh);
    const b = Array.from({ length: n }, fresh);
    let carry = fresh();
    rows.push(['CI', 'logicin', [carry], { on: false }]);
    const sum: number[] = [];

    for (let k = 0; k < n; k += 1) {
      rows.push([`A${k}`, 'logicin', [a[k]]], [`B${k}`, 'logicin', [b[k]]]);
      const [x, s, g, p, c] = Array.from({ length: 5 }, fresh);
      rows.push([`X${k}`, 'xor', [a[k], b[k], x]], [`S${k}`, 'xor', [x, carry, s]], [`G${k}`, 'and', [a[k], b[k], g]], [`P${k}`, 'and', [x, carry, p]], [`C${k}`, 'or', [g, p, c]]);
      sum.push(s);
      carry = c;
    }

    const sim = new Simulator(netlist(rows, false));
    const rnd = random(3);

    for (let k = 0; k < 50; k += 1) {
      const [x, y] = [Math.floor(rnd() * 2 ** n), Math.floor(rnd() * 2 ** n)];

      for (let i = 0; i < n; i += 1) {
        sim.update(`A${i}`, { on: Math.floor(x / 2 ** i) % 2 === 1 });
        sim.update(`B${i}`, { on: Math.floor(y / 2 ** i) % 2 === 1 });
      }

      sim.logic.advance(sim.logic.time + 2e-6);
      const got = sum.reduce((w, s, i) => w + sim.logic.read(s) * 2 ** i, 0) + sim.logic.read(carry) * 2 ** n;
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
    sim.runUntil(0.02, (s) => {
      const v = s.voltage(2);

      if (v > 2.5 && last < 2.5) {
        rises.push(s.time);
      }

      last = v;
    });
    const period = (rises[rises.length - 1] - rises[1]) / (rises.length - 2);
    expect(period / (2 * 1.0025e-3 * Math.log(7 / 3))).toBeCloseTo(1, 1.7);
  });

  it('debounced analog switch clocks a counter', () => {
    const sim = new Simulator(netlist([
      ['V', 'vdc', [1, 0], { v: 5 }], ['S', 'switch', [1, 2], { closed: false }], ['R', 'resistor', [2, 0], { r: 1e4 }],
      ['C', 'counter4', [2, 0, 3, 4, 5, 6, 7, 8]], ['E', 'logicin', [3], { on: true }],
    ]));

    for (let k = 1; k <= 3; k += 1) {
      sim.update('S', { closed: true });
      sim.runUntil(k * 0.01);
      sim.update('S', { closed: false });
      sim.runUntil(k * 0.01 + 0.005);
    }

    expect(sim.logic.read(4) + 2 * sim.logic.read(5)).toBe(3);
  });
});
