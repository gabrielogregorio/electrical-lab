import { describe, expect, it } from 'vitest';
import { acSweep, dcSweep } from '../src/engine/analysis';
import { VT, waveBreakpoint } from '../src/engine/analog';
import { Simulator } from '../src/engine/simulator';
import { SimulationError } from '../src/engine/types';
import { netlist, random, type Row } from './helpers';

function op(rows: Row[], hasGround = true): Simulator {
  const sim = new Simulator(netlist(rows, hasGround));
  sim.operatingPoint();

  return sim;
}

/** Largest error against a closed-form solution, sampled on every accepted step. */
function worst(sim: Simulator, until: number, node: number, exact: (time: number) => number): number {
  let error = 0;
  sim.runUntil(until, (simulator) => {
    error = Math.max(error, Math.abs(simulator.voltage(node) - exact(simulator.time)));
  });

  return error;
}

describe('DC', () => {
  it('voltage divider: 12·10k/24k = 5 V', () => {
    const sim = op([['V', 'vdc', [1, 0], { v: 12 }], ['R1', 'resistor', [1, 2], { r: 14e3 }], ['R2', 'resistor', [2, 0], { r: 10e3 }]]);
    expect(sim.voltage(2)).toBeCloseTo(5, 7);
    expect(sim.current('R1')).toBeCloseTo(0.5e-3, 9);
    expect(sim.current('V')).toBeCloseTo(-0.5e-3, 9);
  });

  it('unbalanced Wheatstone bridge, solved by hand with Thévenin', () => {
    const sim = op([
      ['V', 'vdc', [1, 0], { v: 10 }],
      ['R1', 'resistor', [1, 2], { r: 100 }],
      ['R2', 'resistor', [2, 0], { r: 200 }],
      ['R3', 'resistor', [1, 3], { r: 300 }],
      ['R4', 'resistor', [3, 0], { r: 100 }],
      ['R5', 'resistor', [2, 3], { r: 50 }],
    ]);
    const vth = 10 * (200 / 300 - 100 / 400);
    const rth = (100 * 200) / 300 + (300 * 100) / 400;
    expect(sim.current('R5')).toBeCloseTo(vth / (rth + 50), 8);
  });

  it('works without a ground symbol', () => {
    const sim = op([['B', 'vdc', [0, 1], { v: 9 }], ['R', 'resistor', [0, 1], { r: 90 }]], false);
    expect(sim.current('R')).toBeCloseTo(0.1, 8);
    expect(sim.voltage(1)).toBeCloseTo(0, 9);
  });

  it('diode current satisfies the Shockley equation', () => {
    const sim = op([['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 2], { r: 1e3 }], ['D', 'diode', [2, 0], { is: 1e-14, n: 1 }]]);
    const value = sim.voltage(2);
    expect(value).toBeGreaterThan(0.6);
    expect(value).toBeLessThan(0.75);
    expect((5 - value) / 1e3 / (1e-14 * (Math.exp(value / VT) - 1))).toBeCloseTo(1, 3);
  });

  it('LED drops its nominal voltage at 20 mA', () => {
    const sim = op([['V', 'vdc', [1, 0], { v: 12 }], ['R', 'resistor', [1, 2], { r: 500 }], ['D', 'led', [2, 0], { vf: 2 }]]);
    expect(sim.voltage(2)).toBeCloseTo(2, 3);
    expect(sim.visual('D')).toBeCloseTo(0.02, 4);
  });

  it('zener regulates and blocks', () => {
    const rows = (value: number): Row[] => [['V', 'vdc', [1, 0], { v: value }], ['R', 'resistor', [1, 2], { r: 1e3 }], ['Z', 'zener', [0, 2], { vz: 5.1 }]];
    expect(op(rows(12)).voltage(2)).toBeGreaterThan(5.0);
    expect(op(rows(12)).voltage(2)).toBeLessThan(5.2);
    expect(op(rows(3)).voltage(2)).toBeCloseTo(3, 4);
  });

  it('common-emitter stage: Ic = β·Ib with Early effect, and PNP mirrors NPN', () => {
    const props = { beta: 100, va: 1e9 };
    const simulator = op([['V', 'vdc', [1, 0], { v: 12 }], ['RB', 'resistor', [1, 2], { r: 1.13e6 }], ['RC', 'resistor', [1, 3], { r: 4700 }], ['Q', 'npn', [2, 3, 0], props]]);
    expect(simulator.current('Q', 1) / simulator.current('Q', 0)).toBeCloseTo(100, 1);
    expect(simulator.voltage(3)).toBeCloseTo(12 - 4700 * simulator.current('Q', 1), 5);
    const otherSimulator = op([['V', 'vdc', [0, 1], { v: 12 }], ['RB', 'resistor', [1, 2], { r: 1.13e6 }], ['RC', 'resistor', [1, 3], { r: 4700 }], ['Q', 'pnp', [2, 3, 0], props]]);
    expect(otherSimulator.voltage(3)).toBeCloseTo(-simulator.voltage(3), 6);
  });

  it('MOSFET follows the square law in saturation and the triode equation when on', () => {
    const match = { k: 0.02, vth: 2, lambda: 0 };
    const sat = op([['V', 'vdc', [1, 0], { v: 12 }], ['G', 'vdc', [2, 0], { v: 3 }], ['R', 'resistor', [1, 3], { r: 100 }], ['M', 'nmos', [2, 3, 0], match]]);
    expect(sat.current('M', 1)).toBeCloseTo(0.01, 6);
    const on = op([['V', 'vdc', [1, 0], { v: 12 }], ['G', 'vdc', [2, 0], { v: 10 }], ['R', 'resistor', [1, 3], { r: 1e3 }], ['M', 'nmos', [2, 3, 0], match]]);
    const value = on.voltage(3);
    expect((12 - value) / 1e3).toBeCloseTo(0.02 * (8 * value - (value * value) / 2), 7);
  });

  it('body diode of the MOSFET conducts in reverse', () => {
    const sim = op([['V', 'vdc', [0, 1], { v: 5 }], ['R', 'resistor', [1, 2], { r: 100 }], ['M', 'nmos', [0, 2, 0], {}]]);
    expect(sim.voltage(2)).toBeLessThan(-0.6);
    expect(sim.voltage(2)).toBeGreaterThan(-0.9);
  });

  it('op amp: inverting gain -10 and saturation at the rail', () => {
    const rows = (value: number): Row[] => [['V', 'vdc', [1, 0], { v: value }], ['R1', 'resistor', [1, 2], { r: 1e3 }], ['R2', 'resistor', [2, 3], { r: 1e4 }], ['U', 'opamp', [0, 2, 3], { vmin: -12, vmax: 12, gain: 1e5 }]];
    expect(op(rows(0.5)).voltage(3)).toBeCloseTo(-5, 2);
    expect(op(rows(3)).voltage(3)).toBeCloseTo(-12, 6);
  });

  it('7805 regulates, and drops out with low input', () => {
    const rows = (value: number): Row[] => [['V', 'vdc', [1, 0], { v: value }], ['U', 'regulator', [1, 0, 2], { vout: 5, drop: 2 }], ['R', 'resistor', [2, 0], { r: 100 }]];
    expect(op(rows(12)).voltage(2)).toBeCloseTo(5, 2);
    expect(op(rows(5)).voltage(2)).toBeCloseTo(3, 2);
  });

  it('names the part behind a short circuit', () => {
    expect(() => op([['V1', 'vdc', [1, 0], { v: 5 }], ['V2', 'vdc', [1, 0], { v: 9 }], ['R', 'resistor', [1, 0]]])).toThrow(SimulationError);
  });

  it('Kirchhoff holds on random resistor networks', () => {
    const rnd = random(42);

    for (let inner = 0; inner < 20; inner += 1) {
      const count = 5 + Math.floor(rnd() * 40);
      const rows: Row[] = [['V', 'vdc', [1, 0], { v: 10 }]];

      for (let index = 1; index < count; index += 1) {
        rows.push([`A${index}`, 'resistor', [index, Math.floor(rnd() * index)], { r: 10 ** (1 + rnd() * 5) }]);
        rows.push([`B${index}`, 'resistor', [index, Math.floor(rnd() * count)], { r: 10 ** (1 + rnd() * 5) }]);
      }

      const net = netlist(rows);
      const sim = new Simulator(net);
      sim.operatingPoint();
      const entry = sim.currents();
      const sum = new Float64Array(net.nodeCount);
      net.parts.forEach((part) => part.nodes.forEach((node, pin) => {
        sum[node] += entry[sim.pinOffset.get(part.id)! + pin];
      }));
      expect(Math.max(...sum.map(Math.abs))).toBeLessThan(1e-9);
    }
  });
});

describe('transient', () => {
  it('RC charge matches 1 - e^(-t/RC)', () => {
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 10 }], ['R', 'resistor', [1, 2], { r: 1e3 }], ['C', 'capacitor', [2, 0], { c: 1e-6 }]]));
    expect(worst(sim, 5e-3, 2, (time) => 10 * (1 - Math.exp(-time / 1e-3)))).toBeLessThan(0.02);
  });

  it('RL current rises with L/R', () => {
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 10 }], ['R', 'resistor', [1, 2], { r: 10 }], ['L', 'inductor', [2, 0], { l: 0.01 }]]));
    expect(worst(sim, 5e-3, 2, (time) => 10 * Math.exp(-time / 1e-3))).toBeLessThan(0.02);
  });

  it('underdamped RLC keeps amplitude and frequency', () => {
    const [row, line, cap] = [10, 1e-3, 1e-7];
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 1 }], ['R', 'resistor', [1, 2], { r: row }], ['L', 'inductor', [2, 3], { l: line }], ['C', 'capacitor', [3, 0], { c: cap }]]));
    const first = row / (2 * line);
    const word = Math.sqrt(1 / (line * cap) - first * first);
    const exact = (time: number): number => 1 - Math.exp(-first * time) * (Math.cos(word * time) + (first / word) * Math.sin(word * time));
    expect(worst(sim, 6.3e-4, 3, exact)).toBeLessThan(0.06);
  });

  it('step control finds a fast time constant on its own', () => {
    // hMax is 1 ms, the time constant is 1 µs.
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 2], { r: 1e3 }], ['C', 'capacitor', [2, 0], { c: 1e-9 }]]));
    expect(worst(sim, 2e-5, 2, (time) => 5 * (1 - Math.exp(-time / 1e-6)))).toBeLessThan(0.1);
    expect(sim.steps).toBeLessThan(400);
  });

  it('half-wave rectifier peak and ripple', () => {
    const sim = new Simulator(netlist([['V', 'vac', [1, 0], { amp: 17, freq: 60 }], ['D', 'diode', [1, 2]], ['C', 'capacitor', [2, 0], { c: 1e-3 }], ['R', 'resistor', [2, 0], { r: 100 }]]));
    let hi = -Infinity;
    let lo = Infinity;
    sim.runUntil(0.1, (simulator) => {
      if (simulator.time > 0.06) {
        hi = Math.max(hi, simulator.voltage(2));
        lo = Math.min(lo, simulator.voltage(2));
      }
    });
    expect(hi).toBeGreaterThan(15.9);
    expect(hi).toBeLessThan(16.5);
    // Upper bound I/(f·C), always a little pessimistic.
    expect(hi - lo).toBeGreaterThan(1.8);
    expect(hi - lo).toBeLessThan(hi / 100 / (60 * 1e-3));
  });

  it('transformer steps the voltage by the turns ratio', () => {
    const sim = new Simulator(netlist([['V', 'vac', [1, 0], { amp: 100, freq: 60 }], ['T', 'transformer', [1, 0, 2, 0], { l: 10, ratio: 0.1, k: 0.9999 }], ['R', 'resistor', [2, 0], { r: 100 }]]));
    let peak = 0;
    sim.runUntil(0.05, (simulator) => {
      peak = Math.max(peak, Math.abs(simulator.voltage(2)));
    });
    expect(peak).toBeGreaterThan(9.8);
    expect(peak).toBeLessThan(10.1);
  });

  it('astable 555 runs at 1.44/((RA + 2·RB)·C)', () => {
    const sim = new Simulator(netlist([
      ['V', 'vdc', [1, 0], { v: 9 }],
      ['RA', 'resistor', [1, 2], { r: 1e3 }],
      ['RB', 'resistor', [2, 3], { r: 1e4 }],
      ['C', 'capacitor', [3, 0], { c: 1e-7 }],
      ['U', 'timer555', [0, 3, 4, 1, 5, 3, 2, 1]],
    ]));
    const rises: number[] = [];
    let last = 0;
    sim.runUntil(0.012, (simulator) => {
      const entity = simulator.visual('U');

      if (entity > last) {
        rises.push(simulator.time);
      }

      last = entity;
    });
    const file = (rises.length - 2) / (rises[rises.length - 1] - rises[1]);
    // The 10 Ω discharge switch lifts the low end a little, which slows the real circuit by about 1%.
    expect(Math.abs(file * Math.LN2 * 21e3 * 1e-7 - 1)).toBeLessThan(0.02);
  });

  it('square wave lands exactly on its edges', () => {
    const sim = new Simulator(netlist([['V', 'function', [1, 0], { wave: 'square', amp: 1, freq: 1e3 }], ['R', 'resistor', [1, 0]]]));
    const flips: number[] = [];
    let last = 1;
    sim.runUntil(3.2e-3, (simulator) => {
      const value = simulator.voltage(1);

      if (value !== last) {
        flips.push(simulator.time);
      }

      last = value;
    });
    expect(flips).toHaveLength(6);
    flips.forEach((flip, index) => expect(Math.abs(flip - 0.5e-3 * (index + 1))).toBeLessThan(3e-6));
  });

  it('the next edge is always ahead, whatever the rounding', () => {
    for (const wave of ['square', 'pulse', 'saw', 'triangle']) {
      for (const freq of [50, 60, 1e3, 5e4, 333.3, 1e6]) {
        const props = { wave, freq, duty: 45 };
        let time = 0;

        for (let index = 0; index < 3000; index += 1) {
          const next = waveBreakpoint(props, time);
          expect(next - time).toBeGreaterThan(0.01 / freq);
          time = next;
        }
      }
    }
  });

  it('relay pulls in and the fuse blows', () => {
    const relay = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 12 }], ['K', 'relay', [1, 0, 1, 2, 3], { r: 100, ion: 0.05 }], ['A', 'resistor', [2, 0]], ['B', 'resistor', [3, 0]]]));
    relay.runUntil(0.01);
    expect(relay.voltage(3)).toBeCloseTo(12, 3);
    expect(relay.voltage(2)).toBeLessThan(1e-3);
    const fuse = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 12 }], ['F', 'fuse', [1, 2], { imax: 1 }], ['R', 'resistor', [2, 0], { r: 4 }]]));
    fuse.runUntil(0.1);
    expect(fuse.visual('F')).toBe(1);
    expect(fuse.voltage(2)).toBeLessThan(1e-6);
  });

  it('DC motor settles at the speed given by the torque balance', () => {
    const [value, row, ke, second] = [12, 5, 0.02, 1e-5];
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: value }], ['M', 'motor', [1, 0], { r: row, ke, b: second, j: 1e-6 }]]));
    sim.runUntil(0.5);
    expect(sim.visual('M')).toBeCloseTo((value * ke) / (ke * ke + row * second), 0);
  });

  it('keeps the charge of a capacitor after an edit', () => {
    const rows: Row[] = [['V', 'vdc', [1, 0], { v: 10 }], ['R', 'resistor', [1, 2], { r: 1e3 }], ['C', 'capacitor', [2, 0], { c: 1e-6 }]];
    const simulator = new Simulator(netlist(rows));
    simulator.runUntil(1e-2);
    const otherSimulator = new Simulator(netlist([...rows, ['R9', 'resistor', [2, 0], { r: 1e6 }]]));
    otherSimulator.importState(simulator.exportState());
    otherSimulator.step();
    expect(otherSimulator.voltage(2)).toBeGreaterThan(9.9);
  });
});

describe('AC and sweeps', () => {
  it('RC low-pass: -3 dB and -45° at the corner, -20 dB per decade above', () => {
    const net = netlist([['V', 'vac', [1, 0], {}], ['R', 'resistor', [1, 2], { r: 1e3 }], ['C', 'capacitor', [2, 0], { c: 1e-6 }]]);
    const fc = 1 / (2 * Math.PI * 1e-3);
    const points = acSweep(net, 2, fc, fc * 1000, 1);
    expect(points[0].db).toBeCloseTo(-3.0103, 3);
    expect(points[0].phase).toBeCloseTo(-45, 3);
    expect(points[3].db - points[2].db).toBeCloseTo(-20, 2);
  });

  it('series RLC resonates with gain Q', () => {
    const [row, line, circuit] = [10, 1e-3, 1e-7];
    const f0 = 1 / (2 * Math.PI * Math.sqrt(line * circuit));
    const points = acSweep(netlist([['V', 'vac', [1, 0]], ['R', 'resistor', [1, 2], { r: row }], ['L', 'inductor', [2, 3], { l: line }], ['C', 'capacitor', [3, 0], { c: circuit }]]), 3, f0, f0 * 10, 1);
    expect(10 ** (points[0].db / 20)).toBeCloseTo(Math.sqrt(line / circuit) / row, 2);
  });

  it('op amp closed-loop bandwidth is GBW divided by the noise gain', () => {
    const net = netlist([['V', 'vac', [1, 0]], ['U', 'opamp', [1, 2, 3], { gbw: 1e6, gain: 1e5 }], ['R1', 'resistor', [2, 0], { r: 1e3 }], ['R2', 'resistor', [3, 2], { r: 9e3 }]]);
    const points = acSweep(net, 3, 1, 1e5, 1);
    expect(points[0].db).toBeCloseTo(20, 2);
    expect(points[5].db).toBeCloseTo(20 - 3.01, 1);
  });

  it('DC sweep draws the diode curve', () => {
    const curve = dcSweep(netlist([['V', 'vdc', [1, 0], { v: 0 }], ['D', 'diode', [1, 0]]]), 'V', 'v', 0, 0.7, 7, (simulator) => simulator.current('D'));
    expect(curve[7].y / curve[6].y).toBeCloseTo(Math.exp(0.1 / VT), 0);
  });
});
