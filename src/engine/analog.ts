import { SparseSystem } from './sparse';
import { num, bool, type NetPart, type Props } from './types';

export interface Step {
  /** Time at the end of the step. */
  t: number;
  dt: number;
  mode: 'dc' | 'tran';
  trap: boolean;
}

export const VT = 0.025852;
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
  p: number[] = [];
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
    return [this.part.nodes.map((_, i) => i)];
  }

  update(props: Props): void {
    this.props = props;
    this.dirty = true;
    this.configure();
  }

  configure(): void {}
  abstract reserve(c: Ctx): void;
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
  stampAc(_c: Ctx, _omega: number, _imag: (r: number, col: number, v: number) => void): void {}
  acSource(_c: Ctx, _re: Float64Array): void {}
  /** Current entering each pin. */
  abstract currents(c: Ctx, out: Float64Array, at: number): void;
  /** One number for the screen: brightness, speed, contact position. */
  visual(_c: Ctx): number {
    return 0;
  }

  protected v(c: Ctx, a: number, b: number): number {
    return c.x[this.p[a]] - c.x[this.p[b]];
  }
}

export function reserveG(A: SparseSystem, a: number, b: number): Slots4 {
  return [A.reserve(a, a), A.reserve(b, b), A.reserve(a, b), A.reserve(b, a)];
}

export function put(A: SparseSystem, slot: number, v: number): void {
  A.values[slot < 0 ? A.trash : slot] += v;
}

export function addG(A: SparseSystem, s: Slots4, g: number): void {
  put(A, s[0], g);
  put(A, s[1], g);
  put(A, s[2], -g);
  put(A, s[3], -g);
}

/** Two-terminal conductance whose value comes from a function of the props. */
class Resistive extends Element {
  private s!: Slots4;
  private g = 0;

  constructor(part: NetPart, private ohms: (p: Props) => number, private look?: (v: number, i: number, p: Props) => number) {
    super(part);
    this.configure();
  }

  configure(): void {
    if (this.ohms) {
      this.g = 1 / Math.max(this.ohms(this.props), 1e-6);
    }
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], this.p[1]);
  }

  stampMatrix(c: Ctx): void {
    addG(c.A, this.s, this.g);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i = this.v(c, 0, 1) * this.g;
    out[at] = i;
    out[at + 1] = -i;
  }

  visual(c: Ctx): number {
    const v = this.v(c, 0, 1);

    return this.look ? this.look(v, v * this.g, this.props) : 0;
  }
}

class Potentiometer extends Element {
  private a!: Slots4;
  private b!: Slots4;
  private ga = 0;
  private gb = 0;

  constructor(part: NetPart) {
    super(part);
    this.configure();
  }

  configure(): void {
    const r = num(this.props, 'r', 1e4);
    const k = Math.min(Math.max(num(this.props, 'pos', 0.5), 0), 1);
    this.ga = 1 / Math.max(r * k, 1e-2);
    this.gb = 1 / Math.max(r * (1 - k), 1e-2);
  }

  reserve(c: Ctx): void {
    this.a = reserveG(c.A, this.p[0], this.p[1]);
    this.b = reserveG(c.A, this.p[1], this.p[2]);
  }

  stampMatrix(c: Ctx): void {
    addG(c.A, this.a, this.ga);
    addG(c.A, this.b, this.gb);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i1 = this.v(c, 0, 1) * this.ga;
    const i2 = this.v(c, 1, 2) * this.gb;
    out[at] = i1;
    out[at + 1] = i2 - i1;
    out[at + 2] = -i2;
  }
}

const LTE_REL = 3e-4;

/** Compares the trapezoidal result with an Adams-Bashforth predictor (Milne's device) to estimate the local error. */
function milne(now: number, before: number, slope: number, slopePrev: number, dt: number, prevDt: number, scale: number, abs: number): number {
  const r = dt / prevDt;
  const predicted = before + (dt / 2) * ((2 + r) * slope - r * slopePrev);

  return Math.abs(now - predicted) / (3 * (1 + 1 / r)) / (LTE_REL * scale + abs);
}

/**
 * Right after a jump there is no slope history to compare with. Backward Euler errs by about Δ²/2 relative to the full swing, so holding each step to 2% of the swing keeps the error near 2e-4.
 */
function eulerError(now: number, before: number, scale: number, abs: number): number {
  return Math.abs(now - before) / (0.02 * scale + abs);
}

/** state: v, i, previous i, peak |v| */
class Capacitor extends Element {
  private s!: Slots4;
  private g = 0;

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(4);
    this.state[0] = num(part.props, 'v0', 0);
  }

  private get c(): number {
    return Math.max(num(this.props, 'c', 1e-6), 1e-18);
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], this.p[1]);
  }

  stampMatrix(c: Ctx, s: Step): void {
    this.g = s.mode === 'dc' ? 0 : ((s.trap ? 2 : 1) * this.c) / s.dt;
    addG(c.A, this.s, this.g);
  }

  private history(s: Step): number {
    return s.mode === 'dc' ? 0 : this.g * this.state[0] + (s.trap ? this.state[1] : 0);
  }

  stampRhs(c: Ctx, s: Step): void {
    const h = this.history(s);
    c.rhs[this.p[0]] += h;
    c.rhs[this.p[1]] -= h;
  }

  error(c: Ctx, s: Step, prevDt: number): number {
    const v = this.v(c, 0, 1);

    if (!s.trap) {
      return eulerError(v, this.state[0], Math.max(this.state[3], Math.abs(v)), 1e-6);
    }

    return milne(v, this.state[0], this.state[1] / this.c, this.state[2] / this.c, s.dt, prevDt, Math.max(this.state[3], Math.abs(v)), 1e-6);
  }

  accept(c: Ctx, s: Step): boolean {
    const v = this.v(c, 0, 1);
    const i = this.g * v - this.history(s);
    this.state[2] = this.state[1];
    this.state[0] = v;
    this.state[1] = i;
    this.state[3] = Math.max(this.state[3], Math.abs(v));

    return false;
  }

  stampAc(_c: Ctx, w: number, imag: (r: number, col: number, v: number) => void): void {
    const [a, b] = this.p;
    imag(a, a, w * this.c);
    imag(b, b, w * this.c);
    imag(a, b, -w * this.c);
    imag(b, a, -w * this.c);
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

  constructor(readonly a: number, readonly b: number, readonly row: number) {}

  reserve(A: SparseSystem): void {
    this.ka = A.reserve(this.a, this.row);
    this.kb = A.reserve(this.b, this.row);
    this.ra = A.reserve(this.row, this.a);
    this.rb = A.reserve(this.row, this.b);
    this.rr = A.reserve(this.row, this.row);
  }

  stampKcl(A: SparseSystem): void {
    put(A, this.ka, 1);
    put(A, this.kb, -1);
  }

  stampV(A: SparseSystem, k = 1): void {
    put(A, this.ra, k);
    put(A, this.rb, -k);
  }
}

/** state: i, v, previous v, peak |i| */
class Inductor extends Element {
  protected b!: Branch;

  constructor(part: NetPart, private series: (p: Props) => number = (p) => num(p, 'rs', 0)) {
    super(part);
    this.branches = 1;
    this.state = new Float64Array(5);
    this.state[0] = num(part.props, 'i0', 0);
  }

  protected get l(): number {
    return Math.max(num(this.props, 'l', 1e-3), 1e-15);
  }

  reserve(c: Ctx): void {
    this.b = new Branch(this.p[0], this.p[1], this.br);
    this.b.reserve(c.A);
  }

  stampMatrix(c: Ctx, s: Step): void {
    this.b.stampKcl(c.A);
    this.b.stampV(c.A);
    const k = s.mode === 'dc' ? 0 : ((s.trap ? 2 : 1) * this.l) / s.dt;
    put(c.A, this.b.rr, -(k + Math.max(this.series(this.props), 1e-6)));
  }

  stampRhs(c: Ctx, s: Step): void {
    if (s.mode === 'dc') {
      return;
    }

    const k = ((s.trap ? 2 : 1) * this.l) / s.dt;
    c.rhs[this.br] -= k * this.state[0] + (s.trap ? this.state[1] : 0);
  }

  private coilVoltage(c: Ctx): number {
    return this.v(c, 0, 1) - Math.max(this.series(this.props), 1e-6) * c.x[this.br];
  }

  error(c: Ctx, s: Step, prevDt: number): number {
    const i = c.x[this.br];

    if (!s.trap) {
      return eulerError(i, this.state[0], Math.max(this.state[3], Math.abs(i)), 1e-9);
    }

    return milne(i, this.state[0], this.state[1] / this.l, this.state[2] / this.l, s.dt, prevDt, Math.max(this.state[3], Math.abs(i)), 1e-9);
  }

  accept(c: Ctx, _s: Step): boolean {
    this.state[2] = this.state[1];
    this.state[0] = c.x[this.br];
    this.state[1] = this.coilVoltage(c);
    this.state[3] = Math.max(this.state[3], Math.abs(this.state[0]));

    return false;
  }

  stampAc(_c: Ctx, w: number, imag: (r: number, col: number, v: number) => void): void {
    imag(this.br, this.br, -w * this.l);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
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

  private coils(): [number, number, number, number] {
    const l1 = Math.max(num(this.props, 'l', 1), 1e-12);
    const ratio = Math.max(num(this.props, 'ratio', 0.1), 1e-6);
    const l2 = l1 * ratio * ratio;
    const k = Math.min(Math.max(num(this.props, 'k', 0.999), 0), 0.999999);

    return [l1, l2, k * Math.sqrt(l1 * l2), Math.max(num(this.props, 'rw', 0.01), 1e-6)];
  }

  reserve(c: Ctx): void {
    this.b1 = new Branch(this.p[0], this.p[1], this.br);
    this.b2 = new Branch(this.p[2], this.p[3], this.br + 1);
    this.b1.reserve(c.A);
    this.b2.reserve(c.A);
    this.m12 = c.A.reserve(this.br, this.br + 1);
    this.m21 = c.A.reserve(this.br + 1, this.br);
  }

  stampMatrix(c: Ctx, s: Step): void {
    const [l1, l2, m, rw] = this.coils();
    const k = s.mode === 'dc' ? 0 : (s.trap ? 2 : 1) / s.dt;
    this.b1.stampKcl(c.A);
    this.b1.stampV(c.A);
    this.b2.stampKcl(c.A);
    this.b2.stampV(c.A);
    put(c.A, this.b1.rr, -(k * l1 + rw));
    put(c.A, this.b2.rr, -(k * l2 + rw));
    put(c.A, this.m12, -k * m);
    put(c.A, this.m21, -k * m);
  }

  stampRhs(c: Ctx, s: Step): void {
    if (s.mode === 'dc') {
      return;
    }

    const [l1, l2, m] = this.coils();
    const k = (s.trap ? 2 : 1) / s.dt;
    const [i1, i2, v1, v2] = this.state;
    c.rhs[this.br] -= k * (l1 * i1 + m * i2) + (s.trap ? v1 : 0);
    c.rhs[this.br + 1] -= k * (m * i1 + l2 * i2) + (s.trap ? v2 : 0);
  }

  accept(c: Ctx): boolean {
    const rw = this.coils()[3];
    this.state[0] = c.x[this.br];
    this.state[1] = c.x[this.br + 1];
    this.state[2] = this.v(c, 0, 1) - rw * this.state[0];
    this.state[3] = this.v(c, 2, 3) - rw * this.state[1];

    return false;
  }

  stampAc(_c: Ctx, w: number, imag: (r: number, col: number, v: number) => void): void {
    const [l1, l2, m] = this.coils();
    imag(this.br, this.br, -w * l1);
    imag(this.br + 1, this.br + 1, -w * l2);
    imag(this.br, this.br + 1, -w * m);
    imag(this.br + 1, this.br, -w * m);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
    out[at + 2] = c.x[this.br + 1];
    out[at + 3] = -c.x[this.br + 1];
  }
}

/** Waveform value just before time t, so that a step that lands on an edge still sees the old level. */
export function waveform(props: Props, t: number): number {
  const amp = num(props, 'amp', 5);
  const offset = num(props, 'offset', 0);
  const f = Math.max(num(props, 'freq', 60), 1e-9);
  const wave = String(props.wave ?? 'sine');
  const shift = num(props, 'phase', 0) / 360;

  if (wave === 'sine') {
    return offset + amp * Math.sin(2 * Math.PI * (f * t + shift));
  }

  const cycle = f * t + shift - 1e-9;
  const u = cycle - Math.floor(cycle);
  const duty = Math.min(Math.max(num(props, 'duty', 50) / 100, 0.001), 0.999);

  if (wave === 'square') {
    return offset + (u < duty ? amp : -amp);
  }

  if (wave === 'pulse') {
    return offset + (u < duty ? amp : 0);
  }

  if (wave === 'saw') {
    return offset + amp * (2 * u - 1);
  }

  return offset + amp * (u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4);
}

export function waveBreakpoint(props: Props, t: number): number {
  const wave = String(props.wave ?? 'sine');

  if (wave === 'sine') {
    return Infinity;
  }

  const f = Math.max(num(props, 'freq', 60), 1e-9);
  const shift = num(props, 'phase', 0) / 360;
  const duty = Math.min(Math.max(num(props, 'duty', 50) / 100, 0.001), 0.999);
  const edges = wave === 'saw' ? [0, 1] : wave === 'triangle' ? [0.25, 0.75, 1.25] : [0, duty, 1];
  // The margin goes in before the floor: at t = edge, rounding may leave the cycle at 6.9999999 and return the same edge forever.
  const cycle = f * t + shift + 1e-7;
  const base = Math.floor(cycle);

  for (const e of edges) {
    if (base + e > cycle) {
      return (base + e - shift) / f;
    }
  }

  return (base + 1 + edges[0] - shift) / f;
}

class VoltageSource extends Element {
  private b!: Branch;
  private nextEdge = 0;

  constructor(part: NetPart, private value: (p: Props, t: number) => number, private wave: boolean, private minR = 0) {
    super(part);
    this.branches = 1;
  }

  reserve(c: Ctx): void {
    this.b = new Branch(this.p[0], this.p[1], this.br);
    this.b.reserve(c.A);
  }

  stampMatrix(c: Ctx): void {
    this.b.stampKcl(c.A);
    this.b.stampV(c.A);
    // KCL column carries the current entering pin 0, so the drop inside the source is -rs·i.
    put(c.A, this.b.rr, -Math.max(num(this.props, 'rs', this.minR), 0));
  }

  stampRhs(c: Ctx, s: Step): void {
    c.rhs[this.br] += this.value(this.props, s.mode === 'dc' ? 0 : s.t);
  }

  nextBreakpoint(t: number): number {
    this.nextEdge = this.wave ? waveBreakpoint(this.props, t) : Infinity;

    return this.nextEdge;
  }

  accept(_c: Ctx, s: Step): boolean {
    return s.t >= this.nextEdge * (1 - 1e-12);
  }

  frequency(): number {
    return this.wave ? num(this.props, 'freq', 60) : 0;
  }

  acSource(_c: Ctx, re: Float64Array): void {
    if (this.wave) {
      re[this.br] += num(this.props, 'acMag', 1);
    }
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
  }
}

class CurrentSource extends Element {
  reserve(): void {}

  stampRhs(c: Ctx): void {
    const i = num(this.props, 'i', 1e-3);
    c.rhs[this.p[0]] += i;
    c.rhs[this.p[1]] -= i;
  }

  currents(_c: Ctx, out: Float64Array, at: number): void {
    const i = num(this.props, 'i', 1e-3);
    out[at] = -i;
    out[at + 1] = i;
  }
}

/** Zero-volt branch. */
class Ammeter extends Element {
  private b!: Branch;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
  }

  reserve(c: Ctx): void {
    this.b = new Branch(this.p[0], this.p[1], this.br);
    this.b.reserve(c.A);
  }

  stampMatrix(c: Ctx): void {
    this.b.stampKcl(c.A);
    this.b.stampV(c.A);
    put(c.A, this.b.rr, -1e-6);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
  }

  visual(c: Ctx): number {
    return c.x[this.br];
  }
}

/** Pins: out+, out-, in+, in-. */
class ControlledVoltage extends Element {
  private b!: Branch;
  private ca = 0;
  private cb = 0;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
  }

  groups(): (number | null)[][] {
    return [[0, 1]];
  }

  reserve(c: Ctx): void {
    this.b = new Branch(this.p[0], this.p[1], this.br);
    this.b.reserve(c.A);
    this.ca = c.A.reserve(this.br, this.p[2]);
    this.cb = c.A.reserve(this.br, this.p[3]);
  }

  stampMatrix(c: Ctx): void {
    const k = num(this.props, 'gain', 1);
    this.b.stampKcl(c.A);
    this.b.stampV(c.A);
    put(c.A, this.ca, -k);
    put(c.A, this.cb, k);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
    out[at + 2] = 0;
    out[at + 3] = 0;
  }
}

class ControlledCurrent extends Element {
  private s: number[] = [];

  groups(): (number | null)[][] {
    return [[0, 1]];
  }

  reserve(c: Ctx): void {
    const [o1, o2, i1, i2] = this.p;
    this.s = [c.A.reserve(o1, i1), c.A.reserve(o1, i2), c.A.reserve(o2, i1), c.A.reserve(o2, i2)];
  }

  stampMatrix(c: Ctx): void {
    const g = num(this.props, 'gain', 1e-3);
    put(c.A, this.s[0], -g);
    put(c.A, this.s[1], g);
    put(c.A, this.s[2], g);
    put(c.A, this.s[3], -g);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i = num(this.props, 'gain', 1e-3) * this.v(c, 2, 3);
    out[at] = -i;
    out[at + 1] = i;
    out[at + 2] = 0;
    out[at + 3] = 0;
  }
}

/** Contacts: list of [pin a, pin b, closed?]. */
class Contacts extends Element {
  private s: Slots4[] = [];

  constructor(part: NetPart, private map: (p: Props) => [number, number, boolean][]) {
    super(part);
  }

  reserve(c: Ctx): void {
    this.s = this.map(this.props).map(([a, b]) => reserveG(c.A, this.p[a], this.p[b]));
  }

  private g(closed: boolean): number {
    return closed ? 1 / R_CLOSED : GMIN;
  }

  stampMatrix(c: Ctx): void {
    this.map(this.props).forEach(([, , on], k) => addG(c.A, this.s[k], this.g(on)));
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    for (let k = 0; k < this.p.length; k += 1) {
      out[at + k] = 0;
    }

    for (const [a, b, on] of this.map(this.props)) {
      const i = this.v(c, a, b) * this.g(on);
      out[at + a] += i;
      out[at + b] -= i;
    }
  }
}

/** state: heat, blown */
class Fuse extends Element {
  private s!: Slots4;

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(2);
  }

  private get g(): number {
    return this.state[1] ? GMIN : 1 / Math.max(num(this.props, 'r', 0.01), 1e-4);
  }

  update(props: Props): void {
    super.update(props);
    this.state.fill(0);
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], this.p[1]);
  }

  stampMatrix(c: Ctx): void {
    addG(c.A, this.s, this.g);
  }

  accept(c: Ctx, s: Step): boolean {
    if (this.state[1] || s.mode === 'dc') {
      return false;
    }

    const load = (this.v(c, 0, 1) * this.g) / Math.max(num(this.props, 'imax', 1), 1e-6);
    const tau = Math.max(num(this.props, 'tau', 0.02), 1e-6);
    this.state[0] += (load * load - this.state[0]) * (1 - Math.exp(-s.dt / tau));

    if (this.state[0] > 1.05) {
      this.state[1] = 1;
      this.dirty = true;

      return true;
    }

    return false;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i = this.v(c, 0, 1) * this.g;
    out[at] = i;
    out[at + 1] = -i;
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

    return vt * Math.log(Math.max(next / vt, 1e-9));
  }

  return next;
}

export class Diode extends Element {
  private s!: Slots4;
  private is = 1e-14;
  private vt = VT;
  private vcrit = 0.6;
  private zener = 0;
  private last = 0;

  constructor(part: NetPart, private kind: 'diode' | 'zener' | 'led') {
    super(part);
    this.nonlinear = true;
    this.configure();
  }

  configure(): void {
    const n = num(this.props, 'n', this.kind === 'led' ? Math.max(2, num(this.props, 'vf', 2) / 1.7) : 1);
    this.vt = VT * n;
    this.is = this.kind === 'led' ? num(this.props, 'inom', 0.02) / (Math.exp(num(this.props, 'vf', 2) / this.vt) - 1) : Math.max(num(this.props, 'is', 1e-14), 1e-30);
    this.vcrit = this.vt * Math.log(this.vt / (Math.SQRT2 * this.is));
    this.zener = 0;

    if (this.kind === 'zener') {
      // Shifts the breakdown exponential so that 5 mA flow at the nominal voltage.
      this.zener = num(this.props, 'vz', 5.1) - this.vt * Math.log(1 + 5e-3 / this.is);
    }
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], this.p[1]);
  }

  protected eval(v: number): [number, number] {
    const e = Math.exp(Math.min(v / this.vt, 200));
    let i = this.is * (e - 1) + GMIN * v;
    let g = (this.is * e) / this.vt + GMIN;

    if (this.zener > 0) {
      const z = Math.exp(Math.min(-(v + this.zener) / this.vt, 200));
      i -= this.is * z;
      g += (this.is * z) / this.vt;
    }

    return [i, g];
  }

  stampNonlinear(c: Ctx): void {
    const wanted = this.v(c, 0, 1);
    let v = limitJunction(wanted, this.last, this.vt, this.vcrit);

    if (this.zener > 0 && wanted < 0) {
      v = -limitJunction(-wanted - this.zener, -this.last - this.zener, this.vt, this.vcrit) - this.zener;
    }

    if (Math.abs(v - wanted) > 1e-6 + 1e-4 * Math.abs(wanted)) {
      c.converged = false;
    }

    this.last = v;
    const [i, g] = this.eval(v);
    addG(c.A, this.s, g);
    const eq = i - g * v;
    c.rhs[this.p[0]] -= eq;
    c.rhs[this.p[1]] += eq;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i = this.eval(this.v(c, 0, 1))[0];
    out[at] = i;
    out[at + 1] = -i;
  }

  visual(c: Ctx): number {
    return Math.max(this.eval(this.v(c, 0, 1))[0], 0);
  }
}

/** Ebers-Moll transport model with Early effect. Pins: base, collector, emitter. */
class Bipolar extends Element {
  private s: number[] = [];
  private lastBe = 0;
  private lastBc = 0;

  constructor(part: NetPart, private sign: 1 | -1) {
    super(part);
    this.nonlinear = true;
  }

  reserve(c: Ctx): void {
    this.s = [];

    for (const r of this.p) {
      for (const col of this.p) {
        this.s.push(c.A.reserve(r, col));
      }
    }
  }

  private eval(vbe: number, vbc: number): { ic: number; ib: number; ce: number; cc: number; be: number; bc: number } {
    const is = Math.max(num(this.props, 'is', 1e-14), 1e-30);
    const bf = Math.max(num(this.props, 'beta', 100), 0.1);
    const br = 1;
    const va = Math.max(num(this.props, 'va', 100), 1);
    const e1 = Math.exp(Math.min(vbe / VT, 200));
    const e2 = Math.exp(Math.min(vbc / VT, 200));
    const g1 = (is * e1) / VT;
    const g2 = (is * e2) / VT;
    const q = Math.max(1 - vbc / va, 0.05);
    const dq = q > 0.05 ? -1 / va : 0;
    const it = is * (e1 - e2);

    return {
      ic: it * q - (is / br) * (e2 - 1) - GMIN * vbc,
      ib: (is / bf) * (e1 - 1) + (is / br) * (e2 - 1) + GMIN * (vbe + vbc),
      ce: g1 * q,
      cc: -g2 * q + it * dq - g2 / br - GMIN,
      be: g1 / bf + GMIN,
      bc: g2 / br + GMIN,
    };
  }

  stampNonlinear(c: Ctx): void {
    const is = Math.max(num(this.props, 'is', 1e-14), 1e-30);
    const vcrit = VT * Math.log(VT / (Math.SQRT2 * is));
    const wantBe = this.sign * this.v(c, 0, 2);
    const wantBc = this.sign * this.v(c, 0, 1);
    const vbe = limitJunction(wantBe, this.lastBe, VT, vcrit);
    const vbc = limitJunction(wantBc, this.lastBc, VT, vcrit);

    if (Math.abs(vbe - wantBe) > 1e-6 + 1e-4 * Math.abs(wantBe) || Math.abs(vbc - wantBc) > 1e-6 + 1e-4 * Math.abs(wantBc)) {
      c.converged = false;
    }

    this.lastBe = vbe;
    this.lastBc = vbc;
    const m = this.eval(vbe, vbc);
    const A = c.A;
    const s = this.s;
    put(A, s[0], m.be + m.bc);
    put(A, s[1], -m.bc);
    put(A, s[2], -m.be);
    put(A, s[3], m.ce + m.cc);
    put(A, s[4], -m.cc);
    put(A, s[5], -m.ce);
    put(A, s[6], -(m.be + m.bc + m.ce + m.cc));
    put(A, s[7], m.bc + m.cc);
    put(A, s[8], m.be + m.ce);
    const eqB = this.sign * (m.ib - m.be * vbe - m.bc * vbc);
    const eqC = this.sign * (m.ic - m.ce * vbe - m.cc * vbc);
    c.rhs[this.p[0]] -= eqB;
    c.rhs[this.p[1]] -= eqC;
    c.rhs[this.p[2]] += eqB + eqC;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const m = this.eval(this.sign * this.v(c, 0, 2), this.sign * this.v(c, 0, 1));
    out[at] = this.sign * m.ib;
    out[at + 1] = this.sign * m.ic;
    out[at + 2] = -this.sign * (m.ib + m.ic);
  }
}

/** Shichman-Hodges (level 1) model with body diode. Pins: gate, drain, source. */
class Mosfet extends Element {
  private s: number[] = [];
  private lastGs = 0;
  private lastBody = 0;

  constructor(part: NetPart, private sign: 1 | -1) {
    super(part);
    this.nonlinear = true;
  }

  groups(): (number | null)[][] {
    return [[1, 2]];
  }

  reserve(c: Ctx): void {
    this.s = [];

    for (const r of [this.p[1], this.p[2]]) {
      for (const col of this.p) {
        this.s.push(c.A.reserve(r, col));
      }
    }
  }

  /** Channel current for vds >= 0 and its derivatives. */
  private channel(vgs: number, vds: number): [number, number, number] {
    const k = Math.max(num(this.props, 'k', 0.02), 1e-9);
    const lambda = num(this.props, 'lambda', 0.01);
    const ov = vgs - num(this.props, 'vth', 2);

    if (ov <= 0) {
      return [0, 0, 0];
    }

    const m = 1 + lambda * vds;

    if (vds < ov) {
      const f = ov * vds - (vds * vds) / 2;

      return [k * f * m, k * vds * m, k * ((ov - vds) * m + f * lambda)];
    }

    const f = (ov * ov) / 2;

    return [k * f * m, k * ov * m, k * f * lambda];
  }

  /** Drain current (n-channel convention) and derivatives with respect to vgs and vds, any polarity. */
  private eval(vgs: number, vds: number, body: number): [number, number, number, number, number] {
    let id: number;
    let gm: number;
    let gds: number;

    if (vds >= 0) {
      [id, gm, gds] = this.channel(vgs, vds);
    } else {
      const [i, m, d] = this.channel(vgs - vds, -vds);
      id = -i;
      gm = -m;
      gds = m + d;
    }

    const e = Math.exp(Math.min(body / VT, 200));

    return [id + 1e-9 * vds, gm, gds + 1e-9, 1e-14 * (e - 1), (1e-14 * e) / VT + GMIN];
  }

  stampNonlinear(c: Ctx): void {
    const wantGs = this.sign * this.v(c, 0, 2);
    const vds = this.sign * this.v(c, 1, 2);
    const step = wantGs - this.lastGs;
    const vgs = Math.abs(step) > 3 && c.iteration < 12 ? this.lastGs + Math.sign(step) * 3 : wantGs;
    const body = limitJunction(-vds, this.lastBody, VT, VT * Math.log(VT / (Math.SQRT2 * 1e-14)));

    if (Math.abs(vgs - wantGs) > 1e-6 || Math.abs(body + vds) > 1e-6 + 1e-4 * Math.abs(vds)) {
      c.converged = false;
    }

    this.lastGs = vgs;
    this.lastBody = body;
    const [id, gm, gds, ib, gb] = this.eval(vgs, vds, body);
    const A = c.A;
    const s = this.s;
    put(A, s[0], gm);
    put(A, s[1], gds + gb);
    put(A, s[2], -(gm + gds + gb));
    put(A, s[3], -gm);
    put(A, s[4], -(gds + gb));
    put(A, s[5], gm + gds + gb);
    // Body diode conducts from source to drain: its current enters the drain row with a minus sign.
    const eq = this.sign * (id - gm * vgs - gds * vds - (ib - gb * body));
    c.rhs[this.p[1]] -= eq;
    c.rhs[this.p[2]] += eq;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const vds = this.sign * this.v(c, 1, 2);
    const [id, , , ib] = this.eval(this.sign * this.v(c, 0, 2), vds, -vds);
    out[at] = 0;
    out[at + 1] = this.sign * (id - ib);
    out[at + 2] = -out[at + 1];
  }
}

/** Single-pole op amp with rail clamp. Pins: in+, in-, out. state: internal voltage */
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

  private coefficients(s: Step): [number, number] {
    const a0 = Math.max(num(this.props, 'gain', 1e5), 1);

    if (s.mode === 'dc') {
      return [0, a0];
    }

    const pole = (2 * Math.PI * Math.max(num(this.props, 'gbw', 1e6), 1)) / a0;
    const a = 1 / (1 + s.dt * pole);

    return [a * this.state[0], a0 * s.dt * pole * a];
  }

  private rails(): [number, number] {
    return [num(this.props, 'vmin', -12), num(this.props, 'vmax', 12)];
  }

  reserve(c: Ctx): void {
    this.row = [
      c.A.reserve(this.p[2], this.br),
      c.A.reserve(this.br, this.p[2]),
      c.A.reserve(this.br, this.p[0]),
      c.A.reserve(this.br, this.p[1]),
      c.A.reserve(this.br, this.br),
    ];
  }

  stampNonlinear(c: Ctx, s: Step): void {
    const [h, b] = this.coefficients(s);
    const [lo, hi] = this.rails();
    const u = h + b * this.v(c, 0, 1);
    let region = u > hi ? 1 : u < lo ? -1 : 0;

    // Jumping from one rail to the other always passes through the linear region first.
    if (region * this.region < 0) {
      region = 0;
    }

    if (region !== this.region) {
      c.converged = false;
      this.region = region;
    }

    put(c.A, this.row[0], 1);
    put(c.A, this.row[1], 1);

    if (region === 0) {
      put(c.A, this.row[2], -b);
      put(c.A, this.row[3], b);
      c.rhs[this.br] += h;
    } else {
      c.rhs[this.br] += region > 0 ? hi : lo;
    }
  }

  accept(c: Ctx, s: Step): boolean {
    const [h, b] = this.coefficients(s);
    const [lo, hi] = this.rails();
    this.state[0] = Math.min(Math.max(h + b * this.v(c, 0, 1), lo), hi);

    return false;
  }

  stampAc(_c: Ctx, w: number, imag: (r: number, col: number, v: number) => void): void {
    if (this.region === 0) {
      const pole = (2 * Math.PI * Math.max(num(this.props, 'gbw', 1e6), 1)) / Math.max(num(this.props, 'gain', 1e5), 1);
      imag(this.br, this.p[2], w / pole);
    }
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = 0;
    out[at + 1] = 0;
    out[at + 2] = c.x[this.br];
  }
}

/** Linear regulator. Pins: in, gnd, out. */
class Regulator extends Element {
  private row: number[] = [];
  private region = 0;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
    this.branches = 1;
  }

  reserve(c: Ctx): void {
    const [i, g, o] = this.p;
    this.row = [c.A.reserve(i, this.br), c.A.reserve(o, this.br), c.A.reserve(this.br, o), c.A.reserve(this.br, i), c.A.reserve(this.br, g), c.A.reserve(this.br, this.br)];
  }

  stampNonlinear(c: Ctx): void {
    const vreg = num(this.props, 'vout', 5);
    const drop = num(this.props, 'drop', 2);
    const vin = this.v(c, 0, 1);
    const region = vin - drop >= vreg ? 0 : vin > drop ? 1 : 2;

    if (region !== this.region) {
      c.converged = false;
      this.region = region;
    }

    put(c.A, this.row[0], 1);
    put(c.A, this.row[1], -1);

    if (region === 2) {
      put(c.A, this.row[5], 1);

      return;
    }

    put(c.A, this.row[2], 1);
    put(c.A, this.row[5], 0.01);

    if (region === 0) {
      put(c.A, this.row[4], -1);
      c.rhs[this.br] += vreg;
    } else {
      put(c.A, this.row[3], -1);
      c.rhs[this.br] -= drop;
    }
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = 0;
    out[at + 2] = -c.x[this.br];
  }
}

/** Behavioural 555. Pins: GND, TRIG, OUT, RESET, CTRL, THRES, DISCH, VCC. state: flip-flop */
class Timer555 extends Element {
  private s: Slots4[] = [];

  constructor(part: NetPart) {
    super(part);
    this.state = new Float64Array(1);
  }

  private pairs(): [number, number, number][] {
    const q = this.state[0] === 1;

    return [
      [7, 4, 1 / 5e3],
      [4, 0, 1 / 1e4],
      [7, 3, 1 / 1e5],
      [2, 7, q ? 0.1 : GMIN],
      [2, 0, q ? GMIN : 0.1],
      [6, 0, q ? GMIN : 0.1],
      [1, 0, 1e-9],
      [5, 0, 1e-9],
    ];
  }

  reserve(c: Ctx): void {
    this.s = this.pairs().map(([a, b]) => reserveG(c.A, this.p[a], this.p[b]));
  }

  stampMatrix(c: Ctx): void {
    this.pairs().forEach(([, , g], k) => addG(c.A, this.s[k], g));
  }

  private next(c: Ctx): number {
    const ctrl = this.v(c, 4, 0);

    if (this.v(c, 3, 0) < 0.7) {
      return 0;
    }

    if (this.v(c, 1, 0) < ctrl / 2) {
      return 1;
    }

    return this.v(c, 5, 0) > ctrl ? 0 : this.state[0];
  }

  crossing(c: Ctx): boolean {
    return this.next(c) !== this.state[0];
  }

  accept(c: Ctx): boolean {
    const q = this.next(c);

    if (q === this.state[0]) {
      return false;
    }

    this.state[0] = q;
    this.dirty = true;

    return true;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out.fill(0, at, at + 8);

    for (const [a, b, g] of this.pairs()) {
      const i = this.v(c, a, b) * g;
      out[at + a] += i;
      out[at + b] -= i;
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
    super(part, (p) => num(p, 'r', 100));
  }

  protected get l(): number {
    return Math.max(num(this.props, 'l', 0.05), 1e-9);
  }

  groups(): (number | null)[][] {
    return [[0, 1], [2, 3, 4]];
  }

  reserve(c: Ctx): void {
    super.reserve(c);
    this.nc = reserveG(c.A, this.p[2], this.p[3]);
    this.no = reserveG(c.A, this.p[2], this.p[4]);
  }

  stampMatrix(c: Ctx, s: Step): void {
    super.stampMatrix(c, s);
    const on = this.state[4] === 1;
    addG(c.A, this.nc, on ? GMIN : 1 / R_CLOSED);
    addG(c.A, this.no, on ? 1 / R_CLOSED : GMIN);
  }

  accept(c: Ctx, s: Step): boolean {
    super.accept(c, s);
    const i = Math.abs(c.x[this.br]);
    const pull = num(this.props, 'ion', 0.02);
    const on = this.state[4] === 1 ? i > pull / 2 : i > pull;

    if (on === (this.state[4] === 1)) {
      return false;
    }

    this.state[4] = on ? 1 : 0;
    this.dirty = true;

    return true;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    super.currents(c, out, at);
    const on = this.state[4] === 1;
    const a = this.v(c, 2, 3) * (on ? GMIN : 1 / R_CLOSED);
    const b = this.v(c, 2, 4) * (on ? 1 / R_CLOSED : GMIN);
    out[at + 2] = a + b;
    out[at + 3] = -a;
    out[at + 4] = -b;
  }

  visual(): number {
    return this.state[4];
  }
}

/** Permanent-magnet DC motor. state: i, coil voltage, speed (rad/s), angle */
class Motor extends Element {
  private b!: Branch;

  constructor(part: NetPart) {
    super(part);
    this.branches = 1;
    this.state = new Float64Array(4);
  }

  reserve(c: Ctx): void {
    this.b = new Branch(this.p[0], this.p[1], this.br);
    this.b.reserve(c.A);
  }

  private ratio(s: Step): number {
    return s.mode === 'dc' ? 0 : Math.max(num(this.props, 'l', 1e-3), 1e-9) / s.dt;
  }

  stampMatrix(c: Ctx, s: Step): void {
    this.b.stampKcl(c.A);
    this.b.stampV(c.A);
    put(c.A, this.b.rr, -(this.ratio(s) + Math.max(num(this.props, 'r', 5), 1e-6)));
  }

  stampRhs(c: Ctx, s: Step): void {
    c.rhs[this.br] += num(this.props, 'ke', 0.02) * this.state[2] - this.ratio(s) * this.state[0];
  }

  accept(c: Ctx, s: Step): boolean {
    this.state[0] = c.x[this.br];

    if (s.mode === 'tran') {
      const j = Math.max(num(this.props, 'j', 1e-5), 1e-12);
      const damp = num(this.props, 'b', 1e-6);
      this.state[2] = (this.state[2] + (s.dt / j) * num(this.props, 'ke', 0.02) * this.state[0]) / (1 + (s.dt / j) * damp);
      this.state[3] = (this.state[3] + this.state[2] * s.dt) % (2 * Math.PI);
    }

    return false;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out[at] = c.x[this.br];
    out[at + 1] = -c.x[this.br];
  }

  visual(): number {
    return this.state[2];
  }
}

export type Factory = (p: NetPart) => Element;

export const ANALOG: Record<string, Factory> = {
  resistor: (p) => new Resistive(p, (q) => num(q, 'r', 1e3)),
  ldr: (p) => new Resistive(p, (q) => num(q, 'r', 1e4) * Math.pow(Math.max(num(q, 'lux', 10), 0.01) / 10, -num(q, 'gamma', 0.7))),
  ntc: (p) => new Resistive(p, (q) => num(q, 'r', 1e4) * Math.exp(num(q, 'beta', 3950) * (1 / (num(q, 'temp', 25) + 273.15) - 1 / 298.15))),
  lamp: (p) => new Resistive(p, (q) => num(q, 'v', 12) ** 2 / Math.max(num(q, 'w', 5), 1e-6), (v, i, q) => (v * i) / Math.max(num(q, 'w', 5), 1e-6)),
  buzzer: (p) => new Resistive(p, (q) => num(q, 'r', 100), (v) => Math.abs(v)),
  voltmeter: (p) => new Resistive(p, () => 1e7, (v) => v),
  potentiometer: (p) => new Potentiometer(p),
  capacitor: (p) => new Capacitor(p),
  inductor: (p) => new Inductor(p),
  transformer: (p) => new Transformer(p),
  vdc: (p) => new VoltageSource(p, (q) => num(q, 'v', 5), false),
  battery: (p) => new VoltageSource(p, (q) => num(q, 'v', 9), false, 0.05),
  vac: (p) => new VoltageSource(p, waveform, true),
  function: (p) => new VoltageSource(p, waveform, true),
  idc: (p) => new CurrentSource(p),
  ammeter: (p) => new Ammeter(p),
  vcvs: (p) => new ControlledVoltage(p),
  vccs: (p) => new ControlledCurrent(p),
  switch: (p) => new Contacts(p, (q) => [[0, 1, bool(q, 'closed')]]),
  button: (p) => new Contacts(p, (q) => [[0, 1, bool(q, 'closed')]]),
  spdt: (p) => new Contacts(p, (q) => [[0, 1, !bool(q, 'closed')], [0, 2, bool(q, 'closed')]]),
  fuse: (p) => new Fuse(p),
  diode: (p) => new Diode(p, 'diode'),
  schottky: (p) => new Diode(p, 'diode'),
  zener: (p) => new Diode(p, 'zener'),
  led: (p) => new Diode(p, 'led'),
  npn: (p) => new Bipolar(p, 1),
  pnp: (p) => new Bipolar(p, -1),
  nmos: (p) => new Mosfet(p, 1),
  pmos: (p) => new Mosfet(p, -1),
  opamp: (p) => new OpAmp(p),
  regulator: (p) => new Regulator(p),
  timer555: (p) => new Timer555(p),
  relay: (p) => new Relay(p),
  motor: (p) => new Motor(p),

};
