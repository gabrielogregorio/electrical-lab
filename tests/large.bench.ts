import { expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import { netlist, type Row } from './helpers';

function mesh(side: number, extra: (k: number) => Row[]): Row[] {
  const at = (r: number, c: number): number => 1 + r * side + c;
  const rows: Row[] = [['V', 'vac', [1, 0], { amp: 5, freq: 60 }]];

  for (let r = 0; r < side; r += 1) {
    for (let c = 0; c < side; c += 1) {
      if (c + 1 < side) {
        rows.push([`H${r}_${c}`, 'resistor', [at(r, c), at(r, c + 1)], { r: 1e3 }]);
      }

      if (r + 1 < side) {
        rows.push([`W${r}_${c}`, 'resistor', [at(r, c), at(r + 1, c)], { r: 1e3 }]);
      }

      rows.push(...extra(at(r, c)));
    }
  }

  return rows;
}

function report(name: string, sim: Simulator, build: number, seconds: number): void {
  const t0 = performance.now();
  sim.runUntil(seconds);
  const ms = performance.now() - t0;
  console.log(`${name}: ${sim.net.parts.length} peças, ${sim.matrixInfo.unknowns} incógnitas, LU ${sim.matrixInfo.factorNonZeros} | montagem ${build.toFixed(0)} ms | ${sim.steps} passos em ${ms.toFixed(0)} ms (${(ms / Math.max(sim.steps, 1)).toFixed(2)} ms/passo) | rejeitados ${sim.rejected}`);
}

for (const side of [20, 50, 100]) {
  it(`RC mesh ${side}x${side}`, () => {
    const t0 = performance.now();
    const sim = new Simulator(netlist(mesh(side, (k) => [[`C${k}`, 'capacitor', [k, 0], { c: 1e-8 }]])));
    report(`malha RC ${side}x${side}`, sim, performance.now() - t0, 1 / 60);
    expect(sim.time).toBeGreaterThan(0.016);
  });
}

it('diode mesh 40x40', () => {
  const t0 = performance.now();
  const sim = new Simulator(netlist(mesh(40, (k) => [[`D${k}`, 'diode', [k, 0]]])));
  report('malha com 1600 diodos', sim, performance.now() - t0, 1 / 60);
  expect(sim.time).toBeGreaterThan(0.016);
});

it('10 thousand flip-flops', () => {
  const rows: Row[] = [['K', 'clock', [0], { freq: 1e4 }], ['D', 'logicin', [1], { on: true }], ['Z', 'logicin', [2], { on: false }]];
  let from = 1;

  for (let k = 0; k < 10000; k += 1) {
    rows.push([`F${k}`, 'tff', [from, 0, 2, 3 + 2 * k, 4 + 2 * k]]);
    from = k % 50 === 49 ? 1 : 3 + 2 * k;
  }

  const t0 = performance.now();
  const sim = new Simulator(netlist(rows, false));
  const build = performance.now() - t0;
  const t1 = performance.now();
  sim.runUntil(0.01);
  const ms = performance.now() - t1;
  console.log(`10 mil flip-flops: montagem ${build.toFixed(0)} ms | 100 ciclos de clock, ${sim.logic.events} eventos em ${ms.toFixed(0)} ms (${(sim.logic.events / ms / 1000).toFixed(2)} M eventos/s)`);
  expect(sim.logic.events).toBeGreaterThan(1e5);
});
