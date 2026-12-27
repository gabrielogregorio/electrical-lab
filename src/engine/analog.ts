import { AMBIENT_KELVIN, THERMAL_VOLTAGE, ZERO_CELSIUS, filamentRadiation, filamentResistance, filamentTemperature, junctionVoltage, ledJunction } from './physics';
import { AMP_TOLERANCE, CYCLE_SLACK, LARGEST_EXPONENT, LEAST_OHMS, SMALLEST_SATURATION, TIME_SLACK, TINY, VANISHING, VOLT_TOLERANCE, stillMoving } from './numerics';
import { SparseSystem } from './sparse';
import { num, bool, type NetPart, type Props } from './types';

export interface Step {
  /** Time at the end of the step. */
  t: number;
  dt: number;
  mode: 'dc' | 'tran';
  trap: boolean;
}

export const VT = THERMAL_VOLTAGE;
export const GMIN = 1e-12;
const R_CLOSED = 1e-3;

/** What elements see of the system being solved. Index `n` is ground: x[n] is always 0 and rhs[n] is discarded. */
export interface Ctx {
  A: SparseSystem;
  x: Float64Array;
  rhs: Float64Array;
  n: number;
  /** Set to false by a nonlinear element that is still moving. */
  converged: boolean;
  iteration: number;
}

type Slots4 = [number, number, number, number];

export abstract class Element {
  readonly id: string;
  props: Props;
  /** Matrix/vector indices of the pins, ground already mapped to n. */
  pins: number[] = [];
  /** First extra unknown (branch current) of this element. */
  br = 0;
  branches = 0;
  nonlinear = false;
  /** Raised when a value that lives in the constant part of the matrix changed. */
  dirty = true;
  /** Everything that must survive an edit of the drawing. */
  state = new Float64Array(0);

  constructor(readonly part: NetPart) {
    this.id = part.id;
    this.props = part.props;
  }

  /** Pins that conduct between themselves. `null` marks a path to ground. */
  groups(): (number | null)[][] {
    return [this.part.nodes.map((_, index) => index)];
  }

  update(props: Props): void {
    this.props = props;
    this.dirty = true;
    this.configure();
  }

  /* eslint-disable @typescript-eslint/class-methods-use-this -- what a part does when it has nothing to say */
  configure(): void {}
  abstract reserve(context: Ctx): void;
  stampMatrix(_c: Ctx, _s: Step): void {}
  stampRhs(_c: Ctx, _s: Step): void {}
  stampNonlinear(_c: Ctx, _s: Step): void {}
  /** Local truncation error divided by the tolerance; above 1 the step is redone smaller. */
  error(_c: Ctx, _s: Step, _prevDt: number): number {
    return 0;
  }

  /** True when a threshold is crossed inside this step, so the step should shrink around it. */
  crossing(_c: Ctx, _s: Step): boolean {
    return false;
  }

  /** Commits the step. Returns true on a discontinuity. */
  accept(_c: Ctx, _s: Step): boolean {
    return false;
  }

  nextBreakpoint(_t: number): number {
    return Infinity;
  }

  /** Highest frequency the element imposes, used to pick the maximum step. */
  frequency(): number {
    return 0;
  }

  /** Imaginary part (ω·C and friends) and excitation for small-signal analysis. */
  stampAc(_c: Ctx, _omega: number, _imag: (row: number, col: number, value: number) => void): void {}
  acSource(_c: Ctx, _re: Float64Array): void {}
  /** Current entering each pin. */
  abstract currents(context: Ctx, out: Float64Array, at: number): void;
  /** Heat of a part that models its own temperature, relative to the rated one. */
  thermalLoad(): number | null {
    return null;
  }

  /** One number for the screen: brightness, speed, contact position. */
  visual(_c: Ctx): number {
    return 0;
  }

  /* eslint-enable @typescript-eslint/class-methods-use-this */
  protected across(context: Ctx, from: number, to: number): number {
    return context.x[this.pins[from]] - context.x[this.pins[to]];
  }
}

export function reserveG(matrix: SparseSystem, from: number, to: number): Slots4 {
  return [matrix.reserve(from, from), matrix.reserve(to, to), matrix.reserve(from, to), matrix.reserve(to, from)];
}

export function put(matrix: SparseSystem, slot: number, value: number): void {
  matrix.values[slot < 0 ? matrix.trash : slot] += value;
}

export function addG(matrix: SparseSystem, slots4: Slots4, conductance: number): void {
  put(matrix, slots4[0], conductance);
  put(matrix, slots4[1], conductance);
  put(matrix, slots4[2], -conductance);
  put(matrix, slots4[3], -conductance);
}

/** Two-terminal conductance whose value comes from a function of the props. */
class Resistive extends Element {
  private slots!: Slots4;
  private conductance = 0;

  constructor(part: NetPart, private ohms: (props: Props) => number, private look?: (voltage: number, current: number, props: Props) => number) {
    super(part);
    this.configure();
  }

  configure(): void {
    if (this.ohms) {
      this.conductance = 1 / Math.max(this.ohms(this.props), LEAST_OHMS);
    }
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  stampMatrix(context: Ctx): void {
    addG(context.A, this.slots, this.conductance);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = this.across(context, 0, 1) * this.conductance;
    out[at] = current;
    out[at + 1] = -current;
  }

  visual(context: Ctx): number {
    const voltage = this.across(context, 0, 1);

    return this.look ? this.look(voltage, voltage * this.conductance, this.props) : 0;
  }
}

const LEAST_FARADS = 1e-18;
const LEAST_HENRIES = 1e-15;
const LEAST_RATIO = 1e-6;
/** Perfect coupling would make the matrix singular. */
const CLOSEST_COUPLING = 0.999999;
const LARGEST_HEATING = 0.05;

/** Tungsten filament: cold it draws about 14 times the rated current. state: temperature, K (0 = room) */
class Filament extends Element {
  private slots!: Slots4;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
    this.state = new Float64Array(1);
  }

  private get temperature(): number {
    return Math.max(this.state[0], AMBIENT_KELVIN);
  }

  private conductance(kelvin: number): number {
    const rated = num(this.props, 'v', 12);

    return Math.max(num(this.props, 'w', 5), GMIN) / (rated * rated) / filamentResistance(kelvin);
  }

  private next(context: Ctx, step: Step): number {
    return filamentTemperature(this.temperature, this.across(context, 0, 1) / num(this.props, 'v', 12), step.mode === 'dc' ? Infinity : step.dt);
  }

  thermalLoad(): number {
    return filamentRadiation(this.temperature);
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  stampNonlinear(context: Ctx, step: Step): void {
    addG(context.A, this.slots, this.conductance(step.mode === 'dc' ? this.next(context, step) : this.temperature));
  }

  error(context: Ctx, step: Step): number {
    return Math.abs(this.next(context, step) / this.temperature - 1) / LARGEST_HEATING;
  }

  accept(context: Ctx, step: Step): boolean {
    this.state[0] = this.next(context, step);

    return false;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = this.across(context, 0, 1) * this.conductance(this.temperature);
    out[at] = current;
    out[at + 1] = -current;
  }

  visual(context: Ctx): number {
    const voltage = this.across(context, 0, 1);

    return (voltage * voltage * this.conductance(this.temperature)) / Math.max(num(this.props, 'w', 5), GMIN);
  }
}

const WIPER_OHMS = 1e-2;

class Potentiometer extends Element {
  private upper!: Slots4;
  private lower!: Slots4;
  private ga = 0;
  private gb = 0;

  constructor(part: NetPart) {
    super(part);
    this.configure();
  }

  configure(): void {
    const ohms = num(this.props, 'r', 1e4);
    const position = Math.min(Math.max(num(this.props, 'pos', 0.5), 0), 1);
    this.ga = 1 / Math.max(ohms * position, WIPER_OHMS);
    this.gb = 1 / Math.max(ohms * (1 - position), WIPER_OHMS);
  }

  reserve(context: Ctx): void {
    this.upper = reserveG(context.A, this.pins[0], this.pins[1]);
    this.lower = reserveG(context.A, this.pins[1], this.pins[2]);
  }

  stampMatrix(context: Ctx): void {
    addG(context.A, this.upper, this.ga);
    addG(context.A, this.lower, this.gb);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const i1 = this.across(context, 0, 1) * this.ga;
    const i2 = this.across(context, 1, 2) * this.gb;
    out[at] = i1;
    out[at + 1] = i2 - i1;
    out[at + 2] = -i2;
  }
}

const LTE_REL = 3e-4;
const EULER_STEP = 0.02;
const MILNE_DIVISOR = 3;

/** Compares the trapezoidal result with an Adams-Bashforth predictor (Milne's device) to estimate the local error. */
function milne(now: number, before: number, slope: number, slopePrev: number, dt: number, prevDt: number, scale: number, abs: number): number {
  const ratio = dt / prevDt;
  const predicted = before + (dt / 2) * ((2 + ratio) * slope - ratio * slopePrev);

  return Math.abs(now - predicted) / (MILNE_DIVISOR * (1 + 1 / ratio)) / (LTE_REL * scale + abs);
}

/**
 * Right after a jump there is no slope history to compare with. Backward Euler errs by about Δ²/2 relative to the full swing, so holding each step to 2% of the swing keeps the error near 2e-4.
 */
function eulerError(now: number, before: number, scale: number, abs: number): number {
  return Math.abs(now - before) / (EULER_STEP * scale + abs);
}

/** state: v, i, previous i, peak |v| */
class Capacitor extends Element {
  private slots!: Slots4;
  private conductance = 0;

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(4);
    this.state[0] = num(part.props, 'v0', 0);
  }

  private get capacitance(): number {
    return Math.max(num(this.props, 'c', 1e-6), LEAST_FARADS);
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  stampMatrix(context: Ctx, step: Step): void {
    this.conductance = step.mode === 'dc' ? 0 : ((step.trap ? 2 : 1) * this.capacitance) / step.dt;
    addG(context.A, this.slots, this.conductance);
  }

  private history(step: Step): number {
    return step.mode === 'dc' ? 0 : this.conductance * this.state[0] + (step.trap ? this.state[1] : 0);
  }

  stampRhs(context: Ctx, step: Step): void {
    const history = this.history(step);
    context.rhs[this.pins[0]] += history;
    context.rhs[this.pins[1]] -= history;
  }

  error(context: Ctx, step: Step, prevDt: number): number {
    const voltage = this.across(context, 0, 1);

    if (!step.trap) {
      return eulerError(voltage, this.state[0], Math.max(this.state[3], Math.abs(voltage)), VOLT_TOLERANCE);
    }

    return milne(voltage, this.state[0], this.state[1] / this.capacitance, this.state[2] / this.capacitance, step.dt, prevDt, Math.max(this.state[3], Math.abs(voltage)), VOLT_TOLERANCE);
  }

  accept(context: Ctx, step: Step): boolean {
    const voltage = this.across(context, 0, 1);
    const current = this.conductance * voltage - this.history(step);
    this.state[2] = this.state[1];
    this.state[0] = voltage;
    this.state[1] = current;
    this.state[3] = Math.max(this.state[3], Math.abs(voltage));

    return false;
  }

  stampAc(_c: Ctx, omega: number, imag: (row: number, col: number, value: number) => void): void {
    const [from, to] = this.pins;
    imag(from, from, omega * this.capacitance);
    imag(to, to, omega * this.capacitance);
    imag(from, to, -omega * this.capacitance);
    imag(to, from, -omega * this.capacitance);
  }

  currents(_c: Ctx, out: Float64Array, at: number): void {
    out[at] = this.state[1];
    out[at + 1] = -this.state[1];
  }
}

/** Reserves the usual voltage-defined branch: KCL columns for the current and the row v(a) - v(b). */
class Branch {
  ka = 0;
  kb = 0;
  ra = 0;
  rb = 0;
  rr = 0;

  constructor(readonly from: number, readonly to: number, readonly row: number) {}

  reserve(matrix: SparseSystem): void {
    this.ka = matrix.reserve(this.from, this.row);
    this.kb = matrix.reserve(this.to, this.row);
    this.ra = matrix.reserve(this.row, this.from);
    this.rb = matrix.reserve(this.row, this.to);
    this.rr = matrix.reserve(this.row, this.row);
  }

  stampKcl(matrix: SparseSystem): void {
    put(matrix, this.ka, 1);
    put(matrix, this.kb, -1);
  }

  stampV(matrix: SparseSystem, factor = 1): void {
    put(matrix, this.ra, factor);
    put(matrix, this.rb, -factor);
  }
}

/** state: i, v, previous v, peak |i| */
class Inductor extends Element {
  protected branch!: Branch;

  constructor(part: NetPart, private series: (props: Props) => number = (props) => num(props, 'rs', 0)) {
    super(part);
    this.branches = 1;
    this.state = new Float64Array(5);
    this.state[0] = num(part.props, 'i0', 0);
  }

  protected get inductance(): number {
    return Math.max(num(this.props, 'l', 1e-3), LEAST_HENRIES);
  }

  reserve(context: Ctx): void {
    this.branch = new Branch(this.pins[0], this.pins[1], this.br);
    this.branch.reserve(context.A);
  }

  stampMatrix(context: Ctx, step: Step): void {
    this.branch.stampKcl(context.A);
    this.branch.stampV(context.A);
    const companion = step.mode === 'dc' ? 0 : ((step.trap ? 2 : 1) * this.inductance) / step.dt;
    put(context.A, this.branch.rr, -(companion + Math.max(this.series(this.props), LEAST_OHMS)));
  }

  stampRhs(context: Ctx, step: Step): void {
    if (step.mode === 'dc') {
      return;
    }

    const companion = ((step.trap ? 2 : 1) * this.inductance) / step.dt;
    context.rhs[this.br] -= companion * this.state[0] + (step.trap ? this.state[1] : 0);
  }

  private coilVoltage(context: Ctx): number {
    return this.across(context, 0, 1) - Math.max(this.series(this.props), LEAST_OHMS) * context.x[this.br];
  }

  error(context: Ctx, step: Step, prevDt: number): number {
    const current = context.x[this.br];

    if (!step.trap) {
      return eulerError(current, this.state[0], Math.max(this.state[3], Math.abs(current)), AMP_TOLERANCE);
    }

    return milne(current, this.state[0], this.state[1] / this.inductance, this.state[2] / this.inductance, step.dt, prevDt, Math.max(this.state[3], Math.abs(current)), AMP_TOLERANCE);
  }

  accept(context: Ctx, _s: Step): boolean {
    this.state[2] = this.state[1];
    this.state[0] = context.x[this.br];
    this.state[1] = this.coilVoltage(context);
    this.state[3] = Math.max(this.state[3], Math.abs(this.state[0]));

    return false;
  }

  stampAc(_c: Ctx, omega: number, imag: (row: number, col: number, value: number) => void): void {
    imag(this.br, this.br, -omega * this.inductance);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
  }
}

/** Two coupled inductors. state: i1, i2, v1, v2 */
class Transformer extends Element {
  private b1!: Branch;
  private b2!: Branch;
  private m12 = 0;
  private m21 = 0;

  constructor(part: NetPart) {
    super(part);
    this.branches = 2;
    this.state = new Float64Array(4);
  }

  groups(): (number | null)[][] {
    return [[0, 1], [2, 3]];
  }

  /** Inductances, mutual and the copper of each side: with the same window for both, the resistance goes with the square of the turns. */
  private coils(): [number, number, number, number, number] {
    const l1 = Math.max(num(this.props, 'l', 1), VANISHING);
    const ratio = Math.max(num(this.props, 'ratio', 0.1), LEAST_RATIO);
    const l2 = l1 * ratio * ratio;
    const coupling = Math.min(Math.max(num(this.props, 'k', 0.999), 0), CLOSEST_COUPLING);

    const copper = num(this.props, 'rw', 0.01);

    return [l1, l2, coupling * Math.sqrt(l1 * l2), Math.max(copper, LEAST_OHMS), Math.max(copper * ratio * ratio, LEAST_OHMS)];
  }

  reserve(context: Ctx): void {
    this.b1 = new Branch(this.pins[0], this.pins[1], this.br);
    this.b2 = new Branch(this.pins[2], this.pins[3], this.br + 1);
    this.b1.reserve(context.A);
    this.b2.reserve(context.A);
    this.m12 = context.A.reserve(this.br, this.br + 1);
    this.m21 = context.A.reserve(this.br + 1, this.br);
  }

  stampMatrix(context: Ctx, step: Step): void {
    const [l1, l2, mutual, primary, secondary] = this.coils();
    const rate = step.mode === 'dc' ? 0 : (step.trap ? 2 : 1) / step.dt;
    this.b1.stampKcl(context.A);
    this.b1.stampV(context.A);
    this.b2.stampKcl(context.A);
    this.b2.stampV(context.A);
    put(context.A, this.b1.rr, -(rate * l1 + primary));
    put(context.A, this.b2.rr, -(rate * l2 + secondary));
    put(context.A, this.m12, -rate * mutual);
    put(context.A, this.m21, -rate * mutual);
  }

  stampRhs(context: Ctx, step: Step): void {
    if (step.mode === 'dc') {
      return;
    }

    const [l1, l2, mutual] = this.coils();
    const rate = (step.trap ? 2 : 1) / step.dt;
    const [i1, i2, v1, v2] = this.state;
    context.rhs[this.br] -= rate * (l1 * i1 + mutual * i2) + (step.trap ? v1 : 0);
    context.rhs[this.br + 1] -= rate * (mutual * i1 + l2 * i2) + (step.trap ? v2 : 0);
  }

  accept(context: Ctx): boolean {
    const [, , , primary, secondary] = this.coils();
    this.state[0] = context.x[this.br];
    this.state[1] = context.x[this.br + 1];
    this.state[2] = this.across(context, 0, 1) - primary * this.state[0];
    this.state[3] = this.across(context, 2, 3) - secondary * this.state[1];

    return false;
  }

  stampAc(_c: Ctx, omega: number, imag: (row: number, col: number, value: number) => void): void {
    const [l1, l2, mutual] = this.coils();
    imag(this.br, this.br, -omega * l1);
    imag(this.br + 1, this.br + 1, -omega * l2);
    imag(this.br, this.br + 1, -omega * mutual);
    imag(this.br + 1, this.br, -omega * mutual);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
    out[at + 2] = context.x[this.br + 1];
    out[at + 3] = -context.x[this.br + 1];
  }
}

const FULL_TURN = 360;
const PERCENT = 100;
const SHORTEST_DUTY = 0.001;
const QUARTER = 0.25;
/** Wider than the slack of the waveform, so the next edge is always ahead of the current one. */
const EDGE_SLACK = 1e-7;

const dutyOf = (props: Props): number => Math.min(Math.max(num(props, 'duty', 50) / PERCENT, SHORTEST_DUTY), 1 - SHORTEST_DUTY);

/** From 0 up to 1, down to -1 and back to 0 in one cycle. */
function triangle(phase: number): number {
  if (phase < QUARTER) {
    return phase / QUARTER;
  }

  return phase < 1 - QUARTER ? 2 - phase / QUARTER : (phase - 1) / QUARTER;
}

/** Waveform value just before time t, so that a step that lands on an edge still sees the old level. */
export function waveform(props: Props, time: number): number {
  const amp = num(props, 'amp', 5);
  const offset = num(props, 'offset', 0);
  const frequency = Math.max(num(props, 'freq', 60), TINY);
  const wave = String(props.wave ?? 'sine');
  const shift = num(props, 'phase', 0) / FULL_TURN;

  if (wave === 'sine') {
    return offset + amp * Math.sin(2 * Math.PI * (frequency * time + shift));
  }

  const cycle = frequency * time + shift - CYCLE_SLACK;
  const phase = cycle - Math.floor(cycle);
  const duty = dutyOf(props);

  if (wave === 'square') {
    return offset + (phase < duty ? amp : -amp);
  }

  if (wave === 'pulse') {
    return offset + (phase < duty ? amp : 0);
  }

  if (wave === 'saw') {
    return offset + amp * (2 * phase - 1);
  }

  return offset + amp * triangle(phase);
}

export function waveBreakpoint(props: Props, time: number): number {
  const wave = String(props.wave ?? 'sine');

  if (wave === 'sine') {
    return Infinity;
  }

  const frequency = Math.max(num(props, 'freq', 60), TINY);
  const shift = num(props, 'phase', 0) / FULL_TURN;
  const duty = dutyOf(props);
  const edges = wave === 'saw' ? [0, 1] : wave === 'triangle' ? [QUARTER, 1 - QUARTER, 1 + QUARTER] : [0, duty, 1];
  // The margin goes in before the floor: at t = edge, rounding may leave the cycle at 6.9999999 and return the same edge forever.
  const cycle = frequency * time + shift + EDGE_SLACK;
  const base = Math.floor(cycle);

  for (const edge of edges) {
    if (base + edge > cycle) {
      return (base + edge - shift) / frequency;
    }
  }

  return (base + 1 + edges[0] - shift) / frequency;
}

class VoltageSource extends Element {
  private branch!: Branch;
  private nextEdge = 0;

  constructor(part: NetPart, private value: (props: Props, time: number) => number, private wave: boolean, private minR = 0) {
    super(part);
    this.branches = 1;
  }

  reserve(context: Ctx): void {
    this.branch = new Branch(this.pins[0], this.pins[1], this.br);
    this.branch.reserve(context.A);
  }

  stampMatrix(context: Ctx): void {
    this.branch.stampKcl(context.A);
    this.branch.stampV(context.A);
    // KCL column carries the current entering pin 0, so the drop inside the source is -rs·i.
    put(context.A, this.branch.rr, -Math.max(num(this.props, 'rs', this.minR), 0));
  }

  stampRhs(context: Ctx, step: Step): void {
    context.rhs[this.br] += this.value(this.props, step.mode === 'dc' ? 0 : step.t);
  }

  nextBreakpoint(time: number): number {
    this.nextEdge = this.wave ? waveBreakpoint(this.props, time) : Infinity;

    return this.nextEdge;
  }

  accept(_c: Ctx, step: Step): boolean {
    return step.t >= this.nextEdge * (1 - TIME_SLACK);
  }

  frequency(): number {
    return this.wave ? num(this.props, 'freq', 60) : 0;
  }

  acSource(_c: Ctx, re: Float64Array): void {
    if (this.wave) {
      re[this.br] += num(this.props, 'acMag', 1);
    }
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
  }
}

class CurrentSource extends Element {
  reserve(): void {}

  stampRhs(context: Ctx): void {
    const current = num(this.props, 'i', 1e-3);
    context.rhs[this.pins[0]] += current;
    context.rhs[this.pins[1]] -= current;
  }

  currents(_c: Ctx, out: Float64Array, at: number): void {
    const current = num(this.props, 'i', 1e-3);
    out[at] = -current;
    out[at + 1] = current;
  }
}

/** Zero-volt branch. */
class Ammeter extends Element {
  private branch!: Branch;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
  }

  reserve(context: Ctx): void {
    this.branch = new Branch(this.pins[0], this.pins[1], this.br);
    this.branch.reserve(context.A);
  }

  stampMatrix(context: Ctx): void {
    this.branch.stampKcl(context.A);
    this.branch.stampV(context.A);
    put(context.A, this.branch.rr, -LEAST_OHMS);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
  }

  visual(context: Ctx): number {
    return context.x[this.br];
  }
}

/** Pins: out+, out-, in+, in-. */
class ControlledVoltage extends Element {
  private branch!: Branch;
  private ca = 0;
  private cb = 0;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
  }

  groups(): (number | null)[][] {
    return [[0, 1]];
  }

  reserve(context: Ctx): void {
    this.branch = new Branch(this.pins[0], this.pins[1], this.br);
    this.branch.reserve(context.A);
    this.ca = context.A.reserve(this.br, this.pins[2]);
    this.cb = context.A.reserve(this.br, this.pins[3]);
  }

  stampMatrix(context: Ctx): void {
    const gain = num(this.props, 'gain', 1);
    this.branch.stampKcl(context.A);
    this.branch.stampV(context.A);
    put(context.A, this.ca, -gain);
    put(context.A, this.cb, gain);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
    out[at + 2] = 0;
    out[at + 3] = 0;
  }
}

class ControlledCurrent extends Element {
  private slots: number[] = [];

  groups(): (number | null)[][] {
    return [[0, 1]];
  }

  reserve(context: Ctx): void {
    const [o1, o2, i1, i2] = this.pins;
    this.slots = [context.A.reserve(o1, i1), context.A.reserve(o1, i2), context.A.reserve(o2, i1), context.A.reserve(o2, i2)];
  }

  stampMatrix(context: Ctx): void {
    const conductance = num(this.props, 'gain', 1e-3);
    put(context.A, this.slots[0], -conductance);
    put(context.A, this.slots[1], conductance);
    put(context.A, this.slots[2], conductance);
    put(context.A, this.slots[3], -conductance);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = num(this.props, 'gain', 1e-3) * this.across(context, 2, 3);
    out[at] = -current;
    out[at + 1] = current;
    out[at + 2] = 0;
    out[at + 3] = 0;
  }
}

/** Contacts: list of [pin a, pin b, closed?]. */
class Contacts extends Element {
  private slots: Slots4[] = [];

  constructor(part: NetPart, private map: (props: Props) => [number, number, boolean][]) {
    super(part);
  }

  reserve(context: Ctx): void {
    this.slots = this.map(this.props).map(([from, to]) => reserveG(context.A, this.pins[from], this.pins[to]));
  }

  private static conductanceOf(closed: boolean): number {
    return closed ? 1 / R_CLOSED : GMIN;
  }

  stampMatrix(context: Ctx): void {
    this.map(this.props).forEach(([, , on], index) => addG(context.A, this.slots[index], Contacts.conductanceOf(on)));
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    for (let index = 0; index < this.pins.length; index += 1) {
      out[at + index] = 0;
    }

    for (const [from, to, on] of this.map(this.props)) {
      const current = this.across(context, from, to) * Contacts.conductanceOf(on);
      out[at + from] += current;
      out[at + to] -= current;
    }
  }
}

/** state: heat, blown */
const FUSE_OHMS = 1e-4;
const LEAST_AMPS = 1e-6;
const SHORTEST_MELT = 1e-6;
/** Heat, relative to what the rated current gives, that melts the element. */
const MELTS_AT = 1.05;

class Fuse extends Element {
  private slots!: Slots4;

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(2);
  }

  private get conductance(): number {
    return this.state[1] ? GMIN : 1 / Math.max(num(this.props, 'r', 0.01), FUSE_OHMS);
  }

  update(props: Props): void {
    super.update(props);
    this.state.fill(0);
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  stampMatrix(context: Ctx): void {
    addG(context.A, this.slots, this.conductance);
  }

  accept(context: Ctx, step: Step): boolean {
    if (this.state[1] || step.mode === 'dc') {
      return false;
    }

    const load = (this.across(context, 0, 1) * this.conductance) / Math.max(num(this.props, 'imax', 1), LEAST_AMPS);
    const tau = Math.max(num(this.props, 'tau', 0.02), SHORTEST_MELT);
    this.state[0] += (load * load - this.state[0]) * (1 - Math.exp(-step.dt / tau));

    if (this.state[0] > MELTS_AT) {
      this.state[1] = 1;
      this.dirty = true;

      return true;
    }

    return false;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = this.across(context, 0, 1) * this.conductance;
    out[at] = current;
    out[at + 1] = -current;
  }

  visual(): number {
    return this.state[1];
  }
}

/** Limits how far a junction voltage may move in one Newton iteration (Nagel, SPICE2, 1975). */
export function limitJunction(next: number, last: number, vt: number, vcrit: number): number {
  if (next > vcrit && Math.abs(next - last) > 2 * vt) {
    if (last > 0) {
      const arg = 1 + (next - last) / vt;

      return arg > 0 ? last + vt * Math.log(arg) : vcrit;
    }

    return vt * Math.log(Math.max(next / vt, TINY));
  }

  return next;
}


const BODY_SATURATION = 1e-14;
/** Current at which datasheets give the zener voltage, A. */
const ZENER_TEST_AMPS = 5e-3;
const LEAST_BETA = 0.1;
const LEAST_EARLY = 0.05;

export class Diode extends Element {
  private slots!: Slots4;
  private is = BODY_SATURATION;
  private vt = VT;
  private vcrit = 0;
  private zener = 0;
  private series = 0;
  private last = 0;

  constructor(part: NetPart, private kind: 'diode' | 'zener' | 'led') {
    super(part);
    this.nonlinear = true;
    this.configure();
  }

  configure(): void {
    if (this.kind === 'led') {
      const { emission, series, saturation } = ledJunction(this.props);
      this.vt = VT * emission;
      this.series = series;
      this.is = saturation;
    } else {
      this.vt = VT * num(this.props, 'n', 1);
      this.series = num(this.props, 'rs', 0);
      this.is = Math.max(num(this.props, 'is', 1e-14), SMALLEST_SATURATION);
    }

    this.vcrit = this.vt * Math.log(this.vt / (Math.SQRT2 * this.is));
    this.zener = 0;

    if (this.kind === 'zener') {
      // Shifts the breakdown exponential so that 5 mA flow at the nominal voltage.
      this.zener = num(this.props, 'vz', 5.1) - this.vt * Math.log(1 + ZENER_TEST_AMPS / this.is);
    }
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  protected eval(voltage: number): [number, number] {
    const junction = junctionVoltage(voltage, this.series, this.is, this.vt);
    const exponential = Math.exp(Math.min(junction / this.vt, LARGEST_EXPONENT));
    const slope = (this.is * exponential) / this.vt;
    let current = this.is * (exponential - 1) + GMIN * voltage;
    let conductance = slope / (1 + slope * this.series) + GMIN;

    if (this.zener > 0) {
      const breakdown = Math.exp(Math.min(-(voltage + this.zener) / this.vt, LARGEST_EXPONENT));
      current -= this.is * breakdown;
      conductance += (this.is * breakdown) / this.vt;
    }

    return [current, conductance];
  }

  stampNonlinear(context: Ctx): void {
    const wanted = this.across(context, 0, 1);
    let voltage = limitJunction(wanted, this.last, this.vt, this.vcrit);

    if (this.zener > 0 && wanted < 0) {
      voltage = -limitJunction(-wanted - this.zener, -this.last - this.zener, this.vt, this.vcrit) - this.zener;
    }

    if (stillMoving(voltage, wanted)) {
      context.converged = false;
    }

    this.last = voltage;
    const [current, conductance] = this.eval(voltage);
    addG(context.A, this.slots, conductance);
    const eq = current - conductance * voltage;
    context.rhs[this.pins[0]] -= eq;
    context.rhs[this.pins[1]] += eq;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = this.eval(this.across(context, 0, 1))[0];
    out[at] = current;
    out[at + 1] = -current;
  }

  visual(context: Ctx): number {
    return Math.max(this.eval(this.across(context, 0, 1))[0], 0);
  }
}

/** Ebers-Moll transport model with Early effect. Pins: base, collector, emitter. */
class Bipolar extends Element {
  private slots: number[] = [];
  private lastBe = 0;
  private lastBc = 0;

  constructor(part: NetPart, private sign: 1 | -1) {
    super(part);
    this.nonlinear = true;
  }

  reserve(context: Ctx): void {
    this.slots = [];

    for (const row of this.pins) {
      for (const col of this.pins) {
        this.slots.push(context.A.reserve(row, col));
      }
    }
  }

  private eval(vbe: number, vbc: number): { ic: number; ib: number; ce: number; cc: number; be: number; bc: number } {
    const is = Math.max(num(this.props, 'is', 1e-14), SMALLEST_SATURATION);
    const bf = Math.max(num(this.props, 'beta', 100), LEAST_BETA);
    const br = 1;
    const va = Math.max(num(this.props, 'va', 100), 1);
    const e1 = Math.exp(Math.min(vbe / VT, LARGEST_EXPONENT));
    const e2 = Math.exp(Math.min(vbc / VT, LARGEST_EXPONENT));
    const g1 = (is * e1) / VT;
    const g2 = (is * e2) / VT;
    const early = Math.max(1 - vbc / va, LEAST_EARLY);
    const dq = early > LEAST_EARLY ? -1 / va : 0;
    const it = is * (e1 - e2);

    return {
      ic: it * early - (is / br) * (e2 - 1) - GMIN * vbc,
      ib: (is / bf) * (e1 - 1) + (is / br) * (e2 - 1) + GMIN * (vbe + vbc),
      ce: g1 * early,
      cc: -g2 * early + it * dq - g2 / br - GMIN,
      be: g1 / bf + GMIN,
      bc: g2 / br + GMIN,
    };
  }

  stampNonlinear(context: Ctx): void {
    const is = Math.max(num(this.props, 'is', 1e-14), SMALLEST_SATURATION);
    const vcrit = VT * Math.log(VT / (Math.SQRT2 * is));
    const wantBe = this.sign * this.across(context, 0, 2);
    const wantBc = this.sign * this.across(context, 0, 1);
    const vbe = limitJunction(wantBe, this.lastBe, VT, vcrit);
    const vbc = limitJunction(wantBc, this.lastBc, VT, vcrit);

    if (stillMoving(vbe, wantBe) || stillMoving(vbc, wantBc)) {
      context.converged = false;
    }

    this.lastBe = vbe;
    this.lastBc = vbc;
    const model = this.eval(vbe, vbc);
    const matrix = context.A;
    const slots = this.slots;
    put(matrix, slots[0], model.be + model.bc);
    put(matrix, slots[1], -model.bc);
    put(matrix, slots[2], -model.be);
    put(matrix, slots[3], model.ce + model.cc);
    put(matrix, slots[4], -model.cc);
    put(matrix, slots[5], -model.ce);
    put(matrix, slots[6], -(model.be + model.bc + model.ce + model.cc));
    put(matrix, slots[7], model.bc + model.cc);
    put(matrix, slots[8], model.be + model.ce);
    const eqB = this.sign * (model.ib - model.be * vbe - model.bc * vbc);
    const eqC = this.sign * (model.ic - model.ce * vbe - model.cc * vbc);
    context.rhs[this.pins[0]] -= eqB;
    context.rhs[this.pins[1]] -= eqC;
    context.rhs[this.pins[2]] += eqB + eqC;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const model = this.eval(this.sign * this.across(context, 0, 2), this.sign * this.across(context, 0, 1));
    out[at] = this.sign * model.ib;
    out[at + 1] = this.sign * model.ic;
    out[at + 2] = -this.sign * (model.ib + model.ic);
  }
}

/** Shichman-Hodges (level 1) model with body diode. Pins: gate, drain, source. */
/** Drain leakage with the channel off, S. */
const CHANNEL_LEAK = 1e-9;
/** The gate moves at most this many volts per Newton round, during the first ones. */
const GATE_STRIDE = 3;
const STRIDE_ROUNDS = 12;

class Mosfet extends Element {
  private slots: number[] = [];
  private lastGs = 0;
  private lastBody = 0;

  constructor(part: NetPart, private sign: 1 | -1) {
    super(part);
    this.nonlinear = true;
  }

  groups(): (number | null)[][] {
    return [[1, 2]];
  }

  reserve(context: Ctx): void {
    this.slots = [];

    for (const row of [this.pins[1], this.pins[2]]) {
      for (const col of this.pins) {
        this.slots.push(context.A.reserve(row, col));
      }
    }
  }

  /** Channel current for vds >= 0 and its derivatives. */
  private channel(vgs: number, vds: number): [number, number, number] {
    const factor = Math.max(num(this.props, 'k', 0.02), TINY);
    const lambda = num(this.props, 'lambda', 0.01);
    const ov = vgs - num(this.props, 'vth', 2);

    if (ov <= 0) {
      return [0, 0, 0];
    }

    const modulation = 1 + lambda * vds;

    if (vds < ov) {
      const shape = ov * vds - (vds * vds) / 2;

      return [factor * shape * modulation, factor * vds * modulation, factor * ((ov - vds) * modulation + shape * lambda)];
    }

    const saturated = (ov * ov) / 2;

    return [factor * saturated * modulation, factor * ov * modulation, factor * saturated * lambda];
  }

  /** Drain current (n-channel convention) and derivatives with respect to vgs and vds, any polarity. */
  private eval(vgs: number, vds: number, body: number): [number, number, number, number, number] {
    let id: number;
    let gm: number;
    let gds: number;

    if (vds >= 0) {
      [id, gm, gds] = this.channel(vgs, vds);
    } else {
      const [current, transconductance, slope] = this.channel(vgs - vds, -vds);
      id = -current;
      gm = -transconductance;
      gds = transconductance + slope;
    }

    const exponential = Math.exp(Math.min(body / VT, LARGEST_EXPONENT));

    return [id + CHANNEL_LEAK * vds, gm, gds + CHANNEL_LEAK, BODY_SATURATION * (exponential - 1), (BODY_SATURATION * exponential) / VT + GMIN];
  }

  stampNonlinear(context: Ctx): void {
    const wantGs = this.sign * this.across(context, 0, 2);
    const vds = this.sign * this.across(context, 1, 2);
    const step = wantGs - this.lastGs;
    const vgs = Math.abs(step) > GATE_STRIDE && context.iteration < STRIDE_ROUNDS ? this.lastGs + Math.sign(step) * GATE_STRIDE : wantGs;
    const body = limitJunction(-vds, this.lastBody, VT, VT * Math.log(VT / (Math.SQRT2 * BODY_SATURATION)));

    if (Math.abs(vgs - wantGs) > VOLT_TOLERANCE || stillMoving(body, -vds)) {
      context.converged = false;
    }

    this.lastGs = vgs;
    this.lastBody = body;
    const [id, gm, gds, ib, gb] = this.eval(vgs, vds, body);
    const matrix = context.A;
    const slots = this.slots;
    put(matrix, slots[0], gm);
    put(matrix, slots[1], gds + gb);
    put(matrix, slots[2], -(gm + gds + gb));
    put(matrix, slots[3], -gm);
    put(matrix, slots[4], -(gds + gb));
    put(matrix, slots[5], gm + gds + gb);
    // Body diode conducts from source to drain: its current enters the drain row with a minus sign.
    const eq = this.sign * (id - gm * vgs - gds * vds - (ib - gb * body));
    context.rhs[this.pins[1]] -= eq;
    context.rhs[this.pins[2]] += eq;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const vds = this.sign * this.across(context, 1, 2);
    const [id, , , ib] = this.eval(this.sign * this.across(context, 0, 2), vds, -vds);
    out[at] = 0;
    out[at + 1] = this.sign * (id - ib);
    out[at + 2] = -out[at + 1];
  }
}

/** Output resistance of the regulator, Ω. */
const REGULATOR_OHMS = 0.01;
const MICROSECONDS = 1e6;
const LEAST_SLEW = 1e-6;

/** Single-pole op amp with slew rate and rail clamp. Pins: in+, in-, out. state: internal voltage */
class OpAmp extends Element {
  private row: number[] = [];
  private region = 0;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
    this.branches = 1;
    this.state = new Float64Array(1);
  }

  groups(): (number | null)[][] {
    return [[2, null]];
  }

  private coefficients(step: Step): [number, number] {
    const a0 = Math.max(num(this.props, 'gain', 1e5), 1);

    if (step.mode === 'dc') {
      return [0, a0];
    }

    const pole = (2 * Math.PI * Math.max(num(this.props, 'gbw', 1e6), 1)) / a0;
    const decay = 1 / (1 + step.dt * pole);

    return [decay * this.state[0], a0 * step.dt * pole * decay];
  }

  /** Lowest and highest output of this step: the supply rails, or as far as the slew rate lets it go. */
  private reach(step: Step): [number, number] {
    const lowest = num(this.props, 'vmin', -12);
    const highest = num(this.props, 'vmax', 12);

    if (step.mode === 'dc') {
      return [lowest, highest];
    }

    const swing = Math.max(num(this.props, 'sr', 0.5), LEAST_SLEW) * MICROSECONDS * step.dt;

    return [Math.max(lowest, Math.min(this.state[0] - swing, highest)), Math.min(highest, Math.max(this.state[0] + swing, lowest))];
  }

  reserve(context: Ctx): void {
    this.row = [
      context.A.reserve(this.pins[2], this.br),
      context.A.reserve(this.br, this.pins[2]),
      context.A.reserve(this.br, this.pins[0]),
      context.A.reserve(this.br, this.pins[1]),
      context.A.reserve(this.br, this.br),
    ];
  }

  stampNonlinear(context: Ctx, step: Step): void {
    const [history, slope] = this.coefficients(step);
    const [lo, hi] = this.reach(step);
    const output = history + slope * this.across(context, 0, 1);
    let region = output > hi ? 1 : output < lo ? -1 : 0;

    // Jumping from one rail to the other always passes through the linear region first.
    if (region * this.region < 0) {
      region = 0;
    }

    if (region !== this.region) {
      context.converged = false;
      this.region = region;
    }

    put(context.A, this.row[0], 1);
    put(context.A, this.row[1], 1);

    if (region === 0) {
      put(context.A, this.row[2], -slope);
      put(context.A, this.row[3], slope);
      context.rhs[this.br] += history;
    } else {
      context.rhs[this.br] += region > 0 ? hi : lo;
    }
  }

  accept(context: Ctx, step: Step): boolean {
    const [history, slope] = this.coefficients(step);
    const [lo, hi] = this.reach(step);
    this.state[0] = Math.min(Math.max(history + slope * this.across(context, 0, 1), lo), hi);

    return false;
  }

  stampAc(_c: Ctx, omega: number, imag: (row: number, col: number, value: number) => void): void {
    if (this.region === 0) {
      const pole = (2 * Math.PI * Math.max(num(this.props, 'gbw', 1e6), 1)) / Math.max(num(this.props, 'gain', 1e5), 1);
      imag(this.br, this.pins[2], omega / pole);
    }
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = 0;
    out[at + 1] = 0;
    out[at + 2] = context.x[this.br];
  }
}

/** Linear regulator with the quiescent current that leaves through its ground pin. Pins: in, gnd, out. */
class Regulator extends Element {
  private row: number[] = [];
  private region = 0;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
    this.branches = 1;
  }

  reserve(context: Ctx): void {
    const [input, ground, output] = this.pins;
    this.row = [context.A.reserve(input, this.br), context.A.reserve(output, this.br), context.A.reserve(this.br, output), context.A.reserve(this.br, input), context.A.reserve(this.br, ground), context.A.reserve(this.br, this.br)];
  }

  stampNonlinear(context: Ctx): void {
    const vreg = num(this.props, 'vout', 5);
    const drop = num(this.props, 'drop', 2);
    const vin = this.across(context, 0, 1);
    const region = vin - drop >= vreg ? 0 : vin > drop ? 1 : 2;

    if (region !== this.region) {
      context.converged = false;
      this.region = region;
    }

    put(context.A, this.row[0], 1);
    put(context.A, this.row[1], -1);

    if (region === 2) {
      put(context.A, this.row[5], 1);

      return;
    }

    const quiescent = num(this.props, 'iq', 5e-3);
    context.rhs[this.pins[0]] -= quiescent;
    context.rhs[this.pins[1]] += quiescent;
    put(context.A, this.row[2], 1);
    put(context.A, this.row[5], REGULATOR_OHMS);

    if (region === 0) {
      put(context.A, this.row[4], -1);
      context.rhs[this.br] += vreg;
    } else {
      put(context.A, this.row[3], -1);
      context.rhs[this.br] -= drop;
    }
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const quiescent = this.region === 2 ? 0 : num(this.props, 'iq', 5e-3);
    out[at] = context.x[this.br] + quiescent;
    out[at + 1] = -quiescent;
    out[at + 2] = -context.x[this.br];
  }
}

const [GND, TRIGGER, OUT, RESET, CTRL, THRESHOLD, DISCHARGE, VCC] = [0, 1, 2, 3, 4, 5, 6, 7];
/** Three of these from supply to ground set the thresholds at 1/3 and 2/3, and give the chip its name. */
const DIVIDER_OHMS = 5e3;
const RESET_PULL_UP = 1e5;
const RESET_VOLTS = 0.7;
const OUTPUT_SIEMENS = 0.1;
const INPUT_SIEMENS = 1e-9;

/** Behavioural 555, pins in the order above. state: flip-flop */
class Timer555 extends Element {
  private slots: Slots4[] = [];

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(1);
  }

  private pairs(): [number, number, number][] {
    const high = this.state[0] === 1;

    return [
      [VCC, CTRL, 1 / DIVIDER_OHMS],
      [CTRL, GND, 1 / (2 * DIVIDER_OHMS)],
      [VCC, RESET, 1 / RESET_PULL_UP],
      [OUT, VCC, high ? OUTPUT_SIEMENS : GMIN],
      [OUT, GND, high ? GMIN : OUTPUT_SIEMENS],
      [DISCHARGE, GND, high ? GMIN : OUTPUT_SIEMENS],
      [TRIGGER, GND, INPUT_SIEMENS],
      [THRESHOLD, GND, INPUT_SIEMENS],
    ];
  }

  reserve(context: Ctx): void {
    this.slots = this.pairs().map(([from, to]) => reserveG(context.A, this.pins[from], this.pins[to]));
  }

  stampMatrix(context: Ctx): void {
    this.pairs().forEach(([, , conductance], index) => addG(context.A, this.slots[index], conductance));
  }

  private next(context: Ctx): number {
    const ctrl = this.across(context, CTRL, GND);

    if (this.across(context, RESET, GND) < RESET_VOLTS) {
      return 0;
    }

    if (this.across(context, TRIGGER, GND) < ctrl / 2) {
      return 1;
    }

    return this.across(context, THRESHOLD, GND) > ctrl ? 0 : this.state[0];
  }

  crossing(context: Ctx): boolean {
    return this.next(context) !== this.state[0];
  }

  accept(context: Ctx): boolean {
    const next = this.next(context);

    if (next === this.state[0]) {
      return false;
    }

    this.state[0] = next;
    this.dirty = true;

    return true;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out.fill(0, at, at + this.pins.length);

    for (const [from, to, conductance] of this.pairs()) {
      const current = this.across(context, from, to) * conductance;
      out[at + from] += current;
      out[at + to] -= current;
    }
  }

  visual(): number {
    return this.state[0];
  }
}

/** Pins: coil+, coil-, common, NC, NO. state[4] of the coil inductor holds the armature position. */
class Relay extends Inductor {
  private nc!: Slots4;
  private no!: Slots4;

  constructor(part: NetPart) {
    super(part, (props) => num(props, 'r', 100));
  }

  protected get inductance(): number {
    return Math.max(num(this.props, 'l', 0.05), TINY);
  }

  groups(): (number | null)[][] {
    return [[0, 1], [2, 3, 4]];
  }

  reserve(context: Ctx): void {
    super.reserve(context);
    this.nc = reserveG(context.A, this.pins[2], this.pins[3]);
    this.no = reserveG(context.A, this.pins[2], this.pins[4]);
  }

  stampMatrix(context: Ctx, step: Step): void {
    super.stampMatrix(context, step);
    const on = this.state[4] === 1;
    addG(context.A, this.nc, on ? GMIN : 1 / R_CLOSED);
    addG(context.A, this.no, on ? 1 / R_CLOSED : GMIN);
  }

  accept(context: Ctx, step: Step): boolean {
    super.accept(context, step);
    const current = Math.abs(context.x[this.br]);
    const pull = num(this.props, 'ion', 0.02);
    const on = this.state[4] === 1 ? current > pull / 2 : current > pull;

    if (on === (this.state[4] === 1)) {
      return false;
    }

    this.state[4] = on ? 1 : 0;
    this.dirty = true;

    return true;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    super.currents(context, out, at);
    const on = this.state[4] === 1;
    const closed = this.across(context, 2, 3) * (on ? GMIN : 1 / R_CLOSED);
    const open = this.across(context, 2, 4) * (on ? 1 / R_CLOSED : GMIN);
    out[at + 2] = closed + open;
    out[at + 3] = -closed;
    out[at + 4] = -open;
  }

  visual(): number {
    return this.state[4];
  }
}

/** Permanent-magnet DC motor. state: i, coil voltage, speed (rad/s), angle */
class Motor extends Element {
  private branch!: Branch;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
    this.state = new Float64Array(4);
  }

  reserve(context: Ctx): void {
    this.branch = new Branch(this.pins[0], this.pins[1], this.br);
    this.branch.reserve(context.A);
  }

  private ratio(step: Step): number {
    return step.mode === 'dc' ? 0 : Math.max(num(this.props, 'l', 1e-3), TINY) / step.dt;
  }

  stampMatrix(context: Ctx, step: Step): void {
    this.branch.stampKcl(context.A);
    this.branch.stampV(context.A);
    put(context.A, this.branch.rr, -(this.ratio(step) + Math.max(num(this.props, 'r', 5), LEAST_OHMS)));
  }

  stampRhs(context: Ctx, step: Step): void {
    context.rhs[this.br] += num(this.props, 'ke', 0.02) * this.state[2] - this.ratio(step) * this.state[0];
  }

  accept(context: Ctx, step: Step): boolean {
    this.state[0] = context.x[this.br];

    if (step.mode === 'tran') {
      const inertia = Math.max(num(this.props, 'j', 1e-5), VANISHING);
      const damp = num(this.props, 'b', 1e-6);
      this.state[2] = (this.state[2] + (step.dt / inertia) * num(this.props, 'ke', 0.02) * this.state[0]) / (1 + (step.dt / inertia) * damp);
      this.state[3] = (this.state[3] + this.state[2] * step.dt) % (2 * Math.PI);
    }

    return false;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out[at] = context.x[this.br];
    out[at + 1] = -context.x[this.br];
  }

  visual(): number {
    return this.state[2];
  }
}

/** Datasheets give the resistance of an LDR at 10 lux. */
const LDR_REFERENCE_LUX = 10;
const DARKEST_LUX = 0.01;
const VOLTMETER_OHMS = 1e7;
const CELL_OHMS = 0.05;

export type Factory = (part: NetPart) => Element;

export const ANALOG: Record<string, Factory> = {
  resistor: (part) => new Resistive(part, (props) => num(props, 'r', 1e3)),
  ldr: (part) => new Resistive(part, (props) => num(props, 'r', 1e4) * Math.pow(Math.max(num(props, 'lux', 10), DARKEST_LUX) / LDR_REFERENCE_LUX, -num(props, 'gamma', 0.7))),
  ntc: (part) => new Resistive(part, (props) => num(props, 'r', 1e4) * Math.exp(num(props, 'beta', 3950) * (1 / (num(props, 'temp', 25) + ZERO_CELSIUS) - 1 / AMBIENT_KELVIN))),
  lamp: (part) => new Filament(part),
  buzzer: (part) => new Resistive(part, (props) => num(props, 'r', 100), (voltage) => Math.abs(voltage)),
  voltmeter: (part) => new Resistive(part, () => VOLTMETER_OHMS, (voltage) => voltage),
  potentiometer: (part) => new Potentiometer(part),
  capacitor: (part) => new Capacitor(part),
  inductor: (part) => new Inductor(part),
  transformer: (part) => new Transformer(part),
  vdc: (part) => new VoltageSource(part, (props) => num(props, 'v', 5), false),
  battery: (part) => new VoltageSource(part, (props) => num(props, 'v', 9), false, CELL_OHMS),
  vac: (part) => new VoltageSource(part, waveform, true),
  function: (part) => new VoltageSource(part, waveform, true),
  idc: (part) => new CurrentSource(part),
  ammeter: (part) => new Ammeter(part),
  vcvs: (part) => new ControlledVoltage(part),
  vccs: (part) => new ControlledCurrent(part),
  switch: (part) => new Contacts(part, (props) => [[0, 1, bool(props, 'closed')]]),
  button: (part) => new Contacts(part, (props) => [[0, 1, bool(props, 'closed')]]),
  spdt: (part) => new Contacts(part, (props) => [[0, 1, !bool(props, 'closed')], [0, 2, bool(props, 'closed')]]),
  fuse: (part) => new Fuse(part),
  diode: (part) => new Diode(part, 'diode'),
  schottky: (part) => new Diode(part, 'diode'),
  zener: (part) => new Diode(part, 'zener'),
  led: (part) => new Diode(part, 'led'),
  npn: (part) => new Bipolar(part, 1),
  pnp: (part) => new Bipolar(part, -1),
  nmos: (part) => new Mosfet(part, 1),
  pmos: (part) => new Mosfet(part, -1),
  opamp: (part) => new OpAmp(part),
  regulator: (part) => new Regulator(part),
  timer555: (part) => new Timer555(part),
  relay: (part) => new Relay(part),
  motor: (part) => new Motor(part),

};
