import { tr } from '../i18n';
import { Simulator, type SimOptions } from './simulator';
import { SparseSystem } from './sparse';
import { SimulationError, type Netlist } from './types';
import { DIGITAL, L1, LX, LZ } from './digital';

export interface BodePoint {
  f: number;
  db: number;
  phase: number;
}

/** AC sweep: solves (G + jB)·x = s as the real system [[G, -B], [B, G]]. */
export function acSweep(net: Netlist, node: number, from: number, to: number, perDecade = 40, options: SimOptions = {}, reference = -1): BodePoint[] {
  const sim = new Simulator(net, options);
  const { n, entries, imag, source } = sim.smallSignal();

  if (!source.some((v) => v !== 0)) {
    throw new SimulationError(tr('Place an AC source or a function generator to excite the circuit.'));
  }

  const A = new SparseSystem(2 * n);
  const g = entries.map(([r, c, v]) => [A.reserve(r, c), A.reserve(r + n, c + n), v] as const);
  const b = imag(1).map(([r, c]) => [A.reserve(r + n, c), A.reserve(r, c + n)] as const);
  A.finalize();
  const rhs = new Float64Array(2 * n + 1);
  rhs.set(source.subarray(0, n));
  const x = new Float64Array(2 * n + 1);
  const count = Math.max(Math.round(Math.log10(to / from) * perDecade), 1);
  const points: BodePoint[] = [];
  let last = 0;

  for (let k = 0; k <= count; k += 1) {
    const f = from * (to / from) ** (k / count);
    A.values.fill(0);

    for (const [p, q, v] of g) {
      A.values[p] += v;
      A.values[q] += v;
    }

    imag(2 * Math.PI * f).forEach(([, , v], i) => {
      A.values[b[i][0]] += v;
      A.values[b[i][1]] -= v;
    });
    A.factor();
    A.solve(rhs, x);
    const at = (m: number, part: number): number => (m < 0 || (net.hasGround && m === 0) ? 0 : x[m + part]);
    const re = at(node, 0) - at(reference, 0);
    const im = at(node, n) - at(reference, n);
    let phase = (Math.atan2(im, re) * 180) / Math.PI;

    while (k > 0 && phase - last > 180) {
      phase -= 360;
    }

    while (k > 0 && phase - last < -180) {
      phase += 360;
    }

    last = phase;
    points.push({ f, db: 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-15)), phase });
  }

  return points;
}

/** Repeats the operating point while one property of one part varies. */
export function dcSweep(net: Netlist, partId: string, prop: string, from: number, to: number, count: number, read: (sim: Simulator) => number, options: SimOptions = {}): { x: number; y: number }[] {
  const sim = new Simulator(net, options);
  const part = net.parts.find((p) => p.id === partId);

  if (!part) {
    throw new SimulationError(tr('Component {0} not found.', partId));
  }

  return Array.from({ length: count + 1 }, (_, k) => {
    const x = from + ((to - from) * k) / count;
    sim.update(partId, { ...part.props, [prop]: x });
    sim.operatingPoint();

    return { x, y: read(sim) };
  });
}

export interface TruthTable {
  inputs: string[];
  outputs: string[];
  rows: { in: string; out: string }[];
}

/** Applies every combination of the logic inputs and reads the logic probes. */
export function truthTable(net: Netlist, options: SimOptions = {}): TruthTable {
  const inputs = net.parts.filter((p) => p.type === 'logicin');
  const outputs = net.parts.filter((p) => p.type === 'probe');

  if (inputs.length === 0 || outputs.length === 0) {
    throw new SimulationError(tr('The truth table needs logic inputs and logic probes on the drawing.'));
  }

  if (inputs.length > 10) {
    throw new SimulationError(tr('The truth table goes up to 10 inputs.'));
  }

  const sim = new Simulator(net, options);
  const settle = net.parts.filter((p) => DIGITAL[p.type]).length * 2e-7 + 1e-6;
  const rows: TruthTable['rows'] = [];

  for (let w = 0; w < 2 ** inputs.length; w += 1) {
    const bits = inputs.map((_, k) => (w >> (inputs.length - 1 - k)) & 1);
    inputs.forEach((p, k) => sim.update(p.id, { ...p.props, on: bits[k] === 1 }));

    if (sim.hasAnalog) {
      sim.operatingPoint();
    } else {
      sim.logic.advance(sim.logic.time + settle, 1e6);
    }

    const out = outputs.map((p) => {
      const l = sim.logic.read(p.nodes[0]);

      return l === LX || l === LZ ? 'X' : l === L1 ? '1' : '0';
    });
    rows.push({ in: bits.join(''), out: out.join('') });
  }

  return { inputs: inputs.map((p) => p.id), outputs: outputs.map((p) => p.id), rows };
}
