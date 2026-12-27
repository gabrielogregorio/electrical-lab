import { describe, expect, it } from 'vitest';
import { CATALOG, defaults } from '../src/circuit/catalog';
import { extract } from '../src/circuit/document';
import { EXAMPLES } from '../src/circuit/examples';
import { Runner } from '../src/circuit/runner';
import { FUSE_OPEN, LIFE_OVER, RATINGS } from '../src/engine/ratings';
import { Simulator } from '../src/engine/simulator';
import { netlist, type Row } from './helpers';

const full = (rows: Row[]): Row[] => rows.map(([id, type, nodes, props = {}]) => [id, type, nodes, { ...defaults(type), ...props }]);
const build = (rows: Row[], age = 0): Simulator => {
  const sim = new Simulator(netlist(full(rows)), { damage: true });
  sim.pace.age = age;

  return sim;
};

describe('burning', () => {
  it('a resistor within its power stays whole and reaches its rated temperature', () => {
    const sim = build([['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 0], { r: 100, pmax: 0.25 }]]);
    sim.runUntil(12);
    expect(sim.health('R')!.strain).toBeCloseTo(1, 2);
    expect(sim.health('R')!.failure).toBe(0);
  });

  it('ten times the power opens it, and the current stops', () => {
    const sim = build([['V', 'vdc', [1, 0], { v: 16 }], ['R', 'resistor', [1, 0], { r: 100, pmax: 0.25 }]]);
    sim.runUntil(0.1);
    expect(sim.health('R')!.failure).toBe(0);
    sim.runUntil(2);
    expect(sim.health('R')!.failure).toBe(1);
    expect(sim.health('R')!.reading).toBeCloseTo(2.56, 2);
    expect(sim.current('R')).toBe(0);
    sim.repair('R');
    sim.step();
    expect(sim.current('R')).toBeCloseTo(0.16, 6);
  });

  it('a LED burns without a resistor and lives with one', () => {
    const bad = build([['B', 'battery', [1, 0], { v: 9, rs: 1.5 }], ['D', 'led', [1, 0]]]);
    bad.runUntil(1);
    expect(bad.health('D')!.failure).toBe(1);
    const good = build([['B', 'battery', [1, 0], { v: 9, rs: 1.5 }], ['R', 'resistor', [1, 2], { r: 330 }], ['D', 'led', [2, 0]]]);
    good.runUntil(5);
    expect(good.health('D')!.failure).toBe(0);
    expect(good.current('D')).toBeCloseTo(0.021, 3);
  });

  it('every LED model runs at its ideal point without burning, and burns at three times its maximum', () => {
    for (const [name, props] of CATALOG.led.models!) {
      const at = (times: number): Simulator => {
        const sim = build([['I', 'idc', [1, 0], { i: times }], ['D', 'led', [1, 0], props]]);
        sim.runUntil(6);

        return sim;
      };
      const ideal = at(Number(props.inom));
      expect(ideal.health('D')!.failure, name).toBe(0);
      expect(ideal.voltage(1), name).toBeCloseTo(Number(props.vf), 2);
      expect(at(3 * Number(props.imax)).health('D')!.failure, name).toBe(1);
    }
  });

  it('an electrolytic capacitor fails reversed and shorts', () => {
    const rows = (polar: boolean): Row[] => [['V', 'vdc', [0, 1], { v: 12 }], ['R', 'resistor', [1, 2], { r: 100, pmax: 10 }], ['C', 'capacitor', [2, 0], { c: 1e-5, polar }]];
    const sim = build(rows(true));
    sim.runUntil(3);
    expect(sim.health('C')!.failure).toBe(2);
    expect(Math.abs(sim.voltage(2))).toBeLessThan(0.05);
    const film = build(rows(false));
    film.runUntil(3);
    expect(film.health('C')!.failure).toBe(0);
  });

  it('a fuse protects the part behind it, and says why it opened', () => {
    const sim = build([['V', 'vdc', [1, 0], { v: 12 }], ['F', 'fuse', [1, 2], { imax: 0.5 }], ['R', 'resistor', [2, 0], { r: 6, pmax: 5 }]]);
    sim.runUntil(3);
    expect(sim.health('F')!.failure).toBe(FUSE_OPEN);
    expect(sim.health('R')!.failure).toBe(0);
    sim.repair('F');
    sim.step();
    expect(sim.current('F')).toBeGreaterThan(1);
  });

  it('without a flyback diode the coil destroys the transistor; with it, not', () => {
    const rows: Row[] = [['V', 'vdc', [1, 0], { v: 12 }], ['L', 'inductor', [1, 2], { l: 0.1, rs: 120 }], ['Q', 'npn', [3, 2, 0]], ['G', 'function', [4, 0], { wave: 'pulse', amp: 5, freq: 20 }], ['RB', 'resistor', [4, 3], { r: 2200 }]];
    const bare = build(rows);
    bare.runUntil(0.2);
    expect(bare.health('Q')!.failure).toBe(2);
    const safe = build([...rows, ['D', 'diode', [2, 1]]]);
    safe.runUntil(0.5);
    expect(safe.health('Q')!.failure).toBe(0);
  });

  it('damage is off unless asked for', () => {
    const sim = new Simulator(netlist([['V', 'vdc', [1, 0], { v: 100 }], ['R', 'resistor', [1, 0], { r: 1 }]]));
    sim.runUntil(1);
    expect(sim.health('R')).toBeNull();
    expect(sim.current('R')).toBeCloseTo(100);
  });
});

describe('wear', () => {
  it('a battery empties by the charge it delivered', () => {
    // 100 mA from 1000 mAh: half of it is gone after 5 h.
    const sim = build([['B', 'battery', [1, 0], { v: 10, rs: 0, mah: 1000 }], ['I', 'idc', [0, 1], { i: 0.1 }]], 5);
    sim.runUntil(1);
    expect(sim.health('B')!.wear).toBeCloseTo(0.5, 2);
    expect(sim.voltage(1)).toBeLessThan(9.5);
    sim.runUntil(2.05);
    expect(sim.health('B')!.wear).toBe(1);
  });

  it('a lamp lasts its rated life at the rated voltage and far less 10% above it', () => {
    const hours = (value: number): number => {
      const sim = build([['V', 'vdc', [1, 0], { v: value }], ['L', 'lamp', [1, 0], { v: 12, w: 5, life: 1000 }]], 100);

      while (sim.health('L')!.failure === 0 && sim.time < 30) {
        sim.step();
      }

      expect(sim.health('L')!.failure).toBe(LIFE_OVER);

      return sim.time * 100;
    };
    expect(hours(12)).toBeGreaterThan(950);
    expect(hours(12)).toBeLessThan(1300);
    expect(hours(13.2)).toBeLessThan(500);
  });

  it('wear survives an edit of the drawing', () => {
    const rows: Row[] = [['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 2], { r: 150 }], ['D', 'led', [2, 0]]];
    const sim = build(rows, 5000);
    sim.runUntil(2);
    const { wear } = sim.health('D')!;
    expect(wear).toBeGreaterThan(0.001);
    const next = build(rows);
    next.importState(sim.exportState());
    next.step();
    expect(next.health('D')!.wear).toBeCloseTo(wear, 6);
  });
});

describe('new parts', () => {
  const run = (rows: Row[], time = 0.02): Simulator => {
    const sim = new Simulator(netlist(full(rows)));
    sim.runUntil(time);

    return sim;
  };

  it('the strip draws its ideal current at its ideal voltage', () => {
    expect(run([['V', 'vdc', [1, 0], { v: 12 }], ['D', 'ledstrip', [1, 0]]]).current('D')).toBeCloseTo(0.02, 4);
  });

  it('the RGB and two-colour LEDs light the right junction', () => {
    const rgb = run([['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 2], { r: 100 }], ['D', 'ledrgb', [3, 2, 4, 0]]]).currents();
    expect(rgb[5]).toBeGreaterThan(0.015);
    expect(Math.abs(rgb[4]) + Math.abs(rgb[6])).toBeLessThan(1e-6);
    expect(run([['V', 'vdc', [0, 1], { v: 5 }], ['R', 'resistor', [1, 2], { r: 150 }], ['D', 'ledbi', [2, 0]]]).current('D')).toBeLessThan(-0.015);
  });

  it('the blinking LED blinks at its frequency', () => {
    const sim = new Simulator(netlist(full([['V', 'vdc', [1, 0], { v: 5 }], ['R', 'resistor', [1, 2], { r: 100 }], ['D', 'ledblink', [2, 0], { freq: 2 }]])));
    let rises = 0;
    let before = 1;
    sim.runUntil(3, (simulator) => {
      const entry = simulator.current('D');
      rises += entry > 0.01 && before <= 0.01 ? 1 : 0;
      before = entry;
    });
    expect(rises).toBe(5);
  });

  it('the SCR latches after the pulse and the TRIAC lets both halves through', () => {
    const scr = (gate: number): number => {
      const sim = new Simulator(netlist(full([['V', 'vdc', [1, 0], { v: 12 }], ['R', 'resistor', [1, 2], { r: 100 }], ['Q', 'scr', [2, 0, 3]], ['G', 'vdc', [4, 0], { v: gate }], ['RG', 'resistor', [4, 3], { r: 100 }]])));
      sim.runUntil(0.01);
      sim.update('G', { v: 0 });
      sim.runUntil(0.03);

      return sim.current('R');
    };
    expect(scr(0)).toBeLessThan(1e-6);
    expect(scr(3)).toBeGreaterThan(0.1);
    let low = 0;
    let high = 0;
    new Simulator(netlist(full([['V', 'vac', [1, 0], { amp: 100, freq: 60 }], ['R', 'resistor', [1, 2], { r: 100 }], ['Q', 'triac', [2, 0, 3]], ['RG', 'resistor', [2, 3], { r: 1000 }]]))).runUntil(0.05, (simulator) => {
      low = Math.min(low, simulator.current('R'));
      high = Math.max(high, simulator.current('R'));
    });
    expect(high).toBeGreaterThan(0.9);
    expect(low).toBeLessThan(-0.9);
  });

  it('varistor clamps, optocoupler transfers, darlington multiplies, bridge rectifies, panel delivers', () => {
    const mov = run([['V', 'vdc', [1, 0], { v: 200 }], ['R', 'resistor', [1, 2], { r: 1000 }], ['M', 'varistor', [2, 0], { vc: 24 }]]);
    expect(mov.voltage(2)).toBeGreaterThan(24);
    expect(mov.voltage(2)).toBeLessThan(32);
    const opto = run([['V', 'vdc', [1, 0], { v: 12 }], ['I', 'idc', [2, 0], { i: 0.005 }], ['U', 'optocoupler', [2, 0, 3, 0], { ctr: 50 }], ['R', 'resistor', [1, 3], { r: 1000 }]]);
    expect(opto.current('R')).toBeCloseTo(0.0025, 4);
    const pair = run([['V', 'vdc', [1, 0], { v: 12 }], ['I', 'idc', [2, 0], { i: 1e-5 }], ['Q', 'darlington', [2, 3, 0]], ['R', 'resistor', [1, 3], { r: 100 }]]);
    expect(pair.current('R')).toBeGreaterThan(0.009);
    let least = Infinity;
    new Simulator(netlist(full([['V', 'vac', [1, 2], { amp: 20 }], ['B', 'bridge', [1, 2, 3, 0]], ['C', 'capacitor', [3, 0], { c: 1e-3 }], ['R', 'resistor', [3, 0], { r: 1000 }]]))).runUntil(0.1, (simulator) => {
      least = simulator.time > 0.05 ? Math.min(least, simulator.voltage(3)) : least;
    });
    expect(least).toBeGreaterThan(17);
    expect(run([['P', 'solar', [1, 0], { voc: 6, isc: 0.1 }], ['R', 'resistor', [1, 0], { r: 1e6 }]]).voltage(1)).toBeCloseTo(6, 1);
    expect(run([['P', 'solar', [1, 0], { voc: 6, isc: 0.1 }], ['R', 'resistor', [1, 0], { r: 1 }]]).voltage(1)).toBeCloseTo(0.1, 3);
  });
});

describe('ratings and catalogue', () => {
  it('models only set properties that exist, and every limit reads a finite number', () => {
    for (const otherDefinition of Object.values(CATALOG)) {
      const keys = new Set(otherDefinition.props.map((definition) => definition.key));
      otherDefinition.models?.forEach(([name, props]) => Object.keys(props).forEach((index) => expect(keys.has(index), `${otherDefinition.type} ${name} ${index}`).toBe(true)));
      const pins = otherDefinition.pins(defaults(otherDefinition.type)).length;
      RATINGS[otherDefinition.type]?.limits(defaults(otherDefinition.type)).forEach((limit) => expect(Number.isFinite(limit.read(new Array(pins).fill(1), new Array(pins).fill(0.1), {})), `${otherDefinition.type} ${limit.label}`).toBe(true));
    }
  });

  it('no example burns by accident', () => {
    for (const entry of EXAMPLES.filter((entity) => entity.group !== 'Queima e desgaste' && entity.group !== 'Grandes')) {
      const doc = entry.build();
      const runner = new Runner(() => 0);
      const { net } = extract(doc);
      runner.handle({ type: 'load', load: { net, probes: [], maxStep: doc.maxStep, logicVoltage: doc.logicVoltage, speed: doc.speed, window: doc.window, keep: false, steady: doc.steady, damage: true, screenHeat: true } });

      for (let index = 0; index < 40; index += 1) {
        runner.tick(0.1);
      }

      const dead = net.parts.filter((part) => (runner.sim?.health(part.id)?.failure ?? 0) > 0).map((part) => `${part.id} ${runner.sim!.health(part.id)!.failure} ${runner.sim!.health(part.id)!.reading}`);
      expect(dead, entry.title).toEqual([]);
    }
  });
});
