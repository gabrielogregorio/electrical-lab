import { expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import { netlist, type Row } from './helpers';

function mesh(side: number, extra: (index: number) => Row[]): Row[] {
  const at = (row: number, circuit: number): number => 1 + row * side + circuit;
  const rows: Row[] = [['V', 'vac', [1, 0], { amp: 5, freq: 60 }]];

  for (let row = 0; row < side; row += 1) {
    for (let circuit = 0; circuit < side; circuit += 1) {
      if (circuit + 1 < side) {
        rows.push([`H${row}_${circuit}`, 'resistor', [at(row, circuit), at(row, circuit + 1)], { r: 1e3 }]);
      }

      if (row + 1 < side) {
        rows.push([`W${row}_${circuit}`, 'resistor', [at(row, circuit), at(row + 1, circuit)], { r: 1e3 }]);
      }

      rows.push(...extra(at(row, circuit)));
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
    const sim = new Simulator(netlist(mesh(side, (index) => [[`C${index}`, 'capacitor', [index, 0], { c: 1e-8 }]])));
    report(`malha RC ${side}x${side}`, sim, performance.now() - t0, 1 / 60);
    expect(sim.time).toBeGreaterThan(0.016);
  });
}

it('diode mesh 40x40', () => {
  const t0 = performance.now();
  const sim = new Simulator(netlist(mesh(40, (index) => [[`D${index}`, 'diode', [index, 0]]])));
  report('malha com 1600 diodos', sim, performance.now() - t0, 1 / 60);
  expect(sim.time).toBeGreaterThan(0.016);
});

it('10 thousand flip-flops', () => {
  const rows: Row[] = [['K', 'clock', [0], { freq: 1e4 }], ['D', 'logicin', [1], { on: true }], ['Z', 'logicin', [2], { on: false }]];
  let from = 1;

  for (let index = 0; index < 10000; index += 1) {
    rows.push([`F${index}`, 'tff', [from, 0, 2, 3 + 2 * index, 4 + 2 * index]]);
    from = index % 50 === 49 ? 1 : 3 + 2 * index;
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
