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
const POINTS_PER_DECADE = 40;
const HALF_TURN = 180;
/** 20·log10 turns a ratio of voltages into decibels. */
const DECIBELS = 20;
const SMALLEST_GAIN = 1e-15;
/** 2^10 rows is as much as a table can show. */
const MOST_INPUTS = 10;
/** s */
const SETTLE_PER_GATE = 2e-7;
const SETTLE_BASE = 1e-6;
const EVENT_LIMIT = 1e6;

export function acSweep(net: Netlist, node: number, from: number, to: number, perDecade = POINTS_PER_DECADE, options: SimOptions = {}, reference = -1): BodePoint[] {
  const sim = new Simulator(net, options);
  const { n: size, entries, imag, source } = sim.smallSignal();

  if (!source.some((value) => value !== 0)) {
    throw new SimulationError(tr('Place an AC source or a function generator to excite the circuit.'));
  }

  const matrix = new SparseSystem(2 * size);
  const real = entries.map(([row, column, value]) => [matrix.reserve(row, column), matrix.reserve(row + size, column + size), value] as const);
  const imaginary = imag(1).map(([row, column]) => [matrix.reserve(row + size, column), matrix.reserve(row, column + size)] as const);
  matrix.finalize();
  const rhs = new Float64Array(2 * size + 1);
  rhs.set(source.subarray(0, size));
  const x = new Float64Array(2 * size + 1);
  const count = Math.max(Math.round(Math.log10(to / from) * perDecade), 1);
  const points: BodePoint[] = [];
  let last = 0;

  for (let inner = 0; inner <= count; inner += 1) {
    const frequency = from * (to / from) ** (inner / count);
    matrix.values.fill(0);

    for (const [slot, mirror, value] of real) {
      matrix.values[slot] += value;
      matrix.values[mirror] += value;
    }

    imag(2 * Math.PI * frequency).forEach(([, , value], index) => {
      matrix.values[imaginary[index][0]] += value;
      matrix.values[imaginary[index][1]] -= value;
    });
    matrix.factor();
    matrix.solve(rhs, x);
    const at = (point: number, part: number): number => (point < 0 || (net.hasGround && point === 0) ? 0 : x[point + part]);
    const re = at(node, 0) - at(reference, 0);
    const im = at(node, size) - at(reference, size);
    let phase = (Math.atan2(im, re) * HALF_TURN) / Math.PI;

    while (inner > 0 && phase - last > HALF_TURN) {
      phase -= 2 * HALF_TURN;
    }

    while (inner > 0 && phase - last < -HALF_TURN) {
      phase += 2 * HALF_TURN;
    }

    last = phase;
    points.push({ f: frequency, db: DECIBELS * Math.log10(Math.max(Math.hypot(re, im), SMALLEST_GAIN)), phase });
  }

  return points;
}

export function dcSweep(net: Netlist, partId: string, prop: string, from: number, to: number, count: number, read: (sim: Simulator) => number, options: SimOptions = {}): { x: number; y: number }[] {
  const sim = new Simulator(net, options);
  const part = net.parts.find((otherPart) => otherPart.id === partId);

  if (!part) {
    throw new SimulationError(tr('Component {0} not found.', partId));
  }

  return Array.from({ length: count + 1 }, (_, index) => {
    const x = from + ((to - from) * index) / count;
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

export function truthTable(net: Netlist, options: SimOptions = {}): TruthTable {
  const inputs = net.parts.filter((part) => part.type === 'logicin');
  const outputs = net.parts.filter((part) => part.type === 'probe');

  if (inputs.length === 0 || outputs.length === 0) {
    throw new SimulationError(tr('The truth table needs logic inputs and logic probes on the drawing.'));
  }

  if (inputs.length > MOST_INPUTS) {
    throw new SimulationError(tr('The truth table goes up to 10 inputs.'));
  }

  const sim = new Simulator(net, options);
  const settle = net.parts.filter((part) => DIGITAL[part.type]).length * SETTLE_PER_GATE + SETTLE_BASE;
  const rows: TruthTable['rows'] = [];

  for (let word = 0; word < 2 ** inputs.length; word += 1) {
    const bits = inputs.map((_, index) => (word >> (inputs.length - 1 - index)) & 1);
    inputs.forEach((part, index) => sim.update(part.id, { ...part.props, on: bits[index] === 1 }));

    if (sim.hasAnalog) {
      sim.operatingPoint();
    } else {
      sim.logic.advance(sim.logic.time + settle, EVENT_LIMIT);
    }

    const out = outputs.map((part) => {
      const level = sim.logic.read(part.nodes[0]);

      return level === LX || level === LZ ? 'X' : level === L1 ? '1' : '0';
    });
    rows.push({ in: bits.join(''), out: out.join('') });
  }

  return { inputs: inputs.map((part) => part.id), outputs: outputs.map((part) => part.id), rows };
}
