import { describe, expect, it } from 'vitest';
import { AMBIENT_KELVIN, FILAMENT_KELVIN, THERMAL_VOLTAGE, cellVoltage, filamentResistance, filamentTemperature, junctionVoltage } from '../src/engine/physics';
import { Simulator } from '../src/engine/simulator';
import type { Props } from '../src/engine/types';
import { longestProtected } from '../src/house/norm';
import { netlist, type Row } from './helpers';

const steady = (rows: Row[]): Simulator => {
  const sim = new Simulator(netlist(rows));
  sim.settle();
  sim.step();

  return sim;
};

describe('tungsten filament', () => {
  const lamp = (volts: number, props: Props = { v: 120, w: 60 }): Row[] => [['V', 'vdc', [1, 0], { v: volts }], ['L', 'lamp', [1, 0], props]];

  it('ten times the cold resistance at 2000 K, and 18 Ω cold for 240 Ω hot in a 60 W, 120 V lamp', () => {
    expect(filamentResistance(2000) / filamentResistance(300)).toBeCloseTo(10, 0);
    const cold = 240 * filamentResistance(AMBIENT_KELVIN);
    expect(cold).toBeGreaterThan(16);
    expect(cold).toBeLessThan(19);
  });

  it('settles on the rated current at the rated voltage', () => {
    expect(filamentTemperature(AMBIENT_KELVIN, 1, Infinity)).toBeCloseTo(FILAMENT_KELVIN, 3);
    expect(steady(lamp(120)).current('L')).toBeCloseTo(0.5, 5);
  });

  it('draws more than half of the current at half the voltage: the power goes with V^1.54', () => {
    const power = 60 * steady(lamp(60)).visual('L');
    expect(power / 60).toBeCloseTo(0.5 ** 1.54, 2);
  });

  it('starts with the inrush of a cold filament and is hot within a tenth of a second', () => {
    const sim = new Simulator(netlist(lamp(120)));
    sim.step();
    expect(sim.current('L')).toBeGreaterThan(6);
    sim.runUntil(0.02);
    expect(sim.current('L')).toBeGreaterThan(0.6);
    sim.runUntil(0.3);
    expect(sim.current('L')).toBeCloseTo(0.5, 2);
  });

  it('rated voltage never burns it, two and a half times does', () => {
    const run = (volts: number): number => {
      const sim = new Simulator(netlist(lamp(volts)), { damage: true });
      sim.runUntil(1);

      return sim.health('L')!.failure;
    };

    expect(run(120)).toBe(0);
    expect(run(300)).toBeGreaterThan(0);
  });
});

describe('cell discharge', () => {
  it('drops fast at first, stays flat, and falls off at the end', () => {
    expect(cellVoltage(0)).toBeCloseTo(1, 9);
    expect(cellVoltage(0) - cellVoltage(0.2)).toBeGreaterThan(cellVoltage(0.2) - cellVoltage(0.6));
    expect(cellVoltage(0.9) - cellVoltage(0.98)).toBeGreaterThan(0.3);
    expect(cellVoltage(1)).toBe(0);

    for (let used = 0; used < 1; used += 0.01) {
      expect(cellVoltage(used + 0.01)).toBeLessThan(cellVoltage(used));
    }
  });
});

describe('junction behind a series resistance', () => {
  it('solves v = vj + R·Is·(exp(vj/nVt) - 1)', () => {
    for (const applied of [0.3, 0.7, 1, 5, 50]) {
      const slope = 1.752 * THERMAL_VOLTAGE;
      const junction = junctionVoltage(applied, 0.568, 2.52e-9, slope);
      expect(junction + 0.568 * 2.52e-9 * Math.expm1(junction / slope)).toBeCloseTo(applied, 9);
    }
  });

  it('an LED takes its rated current at its rated voltage, and the resistance holds the excess', () => {
    const at = (volts: number): number => steady([['V', 'vdc', [1, 0], { v: volts }], ['D', 'led', [1, 0], { vf: 2, inom: 0.02 }]]).current('D');
    expect(at(2)).toBeCloseTo(0.02, 5);
    expect(at(3)).toBeLessThan(0.12);
  });
});

describe('integrated circuits and transformer', () => {
  it('a follower climbs at the slew rate of the op amp', () => {
    const sim = new Simulator(netlist([['V', 'vac', [1, 0], { wave: 'pulse', amp: 10, freq: 100 }], ['U', 'opamp', [1, 2, 2], { sr: 0.5, gbw: 1e8 }], ['R', 'resistor', [2, 0], { r: 1e4 }]]));
    sim.runUntil(10e-6);
    // It stops at the first step past the target, so the time comes from the simulator.
    expect(sim.voltage(2)).toBeLessThan(9);
    expect(sim.voltage(2) / (sim.time * 1e6)).toBeCloseTo(0.5, 6);
    sim.runUntil(40e-6);
    expect(sim.voltage(2)).toBeCloseTo(10, 2);
  });

  it('a regulator takes its quiescent current besides the load', () => {
    const sim = steady([['V', 'vdc', [1, 0], { v: 12 }], ['U', 'regulator', [1, 0, 2], { vout: 5, drop: 2, iq: 5e-3 }], ['R', 'resistor', [2, 0], { r: 100 }]]);
    expect(-sim.current('V')).toBeCloseTo(5 / 100 + 5e-3, 4);
  });

  it('the copper of the secondary goes with the square of the turns', () => {
    const peak = (copper: number): number => {
      const sim = new Simulator(netlist([['V', 'vac', [1, 0], { amp: 10, freq: 60 }], ['T', 'transformer', [1, 0, 2, 0], { l: 100, ratio: 10, k: 0.999999, rw: copper }], ['R', 'resistor', [2, 0], { r: 1000 }]]));
      let highest = 0;
      sim.runUntil(0.05, (now) => {
        highest = Math.max(highest, now.time > 1 / 60 ? Math.abs(now.voltage(2)) : 0);
      });

      return highest;
    };

    // Seen from the secondary, 1 Ω on each side is 2 · 1 · 10² = 200 Ω in series with the 1 kΩ load.
    expect(peak(1) / peak(1e-6)).toBeCloseTo(1000 / 1200, 2);
  });
});

describe('fault at the end of a circuit', () => {
  const base = { volts: 220, toEarth: 220, section: 2.5, breaker: 20, curve: 'C', residual: true } as const;

  it('follows L = 0.8·U·S / (2·ρ·Ia)', () => {
    expect(longestProtected(base)).toBeCloseTo((0.8 * 220 * 2.5) / (2 * 0.027 * 200), 6);
    expect(longestProtected({ ...base, curve: 'B' })).toBeCloseTo(2 * longestProtected(base), 6);
  });

  it('without an RCD the fault to earth rules when the phase is at 127 V', () => {
    expect(longestProtected({ ...base, toEarth: 127, residual: false })).toBeCloseTo((0.8 * 127 * 2.5) / (0.0225 * 2 * 200), 6);
  });
});
