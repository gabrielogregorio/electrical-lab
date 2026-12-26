import { Element, addG, reserveG, type Ctx, type Step } from './analog';
import { FUSE_OPEN, LIFE_OVER, RATINGS, strain, temperature, type Limit, type Rating } from './ratings';
import { num, type Props } from './types';

/** Shared by all parts of one simulation. */
export interface Pace {
  /** Seconds of heating per simulated second. */
  heat: number;
  /** Extra hours of use per simulated second. */
  age: number;
}

const HEAD = 4;
const SHORT = 0.1;

/**
 * Wraps a part with its limits: heats it, wears it out and replaces it by an open circuit or a short when it burns.
 * state: strain (filtered), wear 0..1, failure code (0 = fine, 1 + limit), reading that caused it, then the state of the part itself.
 */
export class Rated extends Element {
  private readonly rating: Rating;
  private limits: Limit[];
  private readonly volts: Float64Array;
  private readonly amps: Float64Array;
  private short: ReturnType<typeof reserveG> | null = null;
  private diagonal: number[] = [];
  private applied = 0;

  constructor(readonly inner: Element, private readonly pace: Pace) {
    super(inner.part);
    this.rating = RATINGS[inner.part.type];
    this.branches = inner.branches;
    this.nonlinear = inner.nonlinear;
    this.state = new Float64Array(HEAD + inner.state.length);
    this.state.set(inner.state, HEAD);
    inner.state = this.state.subarray(HEAD);
    this.limits = this.rating.limits(this.props);
    this.volts = new Float64Array(inner.part.nodes.length);
    this.amps = new Float64Array(inner.part.nodes.length);
  }

  get strain(): number {
    return this.state[0];
  }

  get wear(): number {
    return this.state[1];
  }

  get failure(): number {
    return this.state[2];
  }

  get reading(): number {
    return this.state[3];
  }

  /** True when the part no longer behaves as itself. */
  private get gone(): boolean {
    return this.state[2] > 0 && typeof this.rating.after !== 'function';
  }

  /** Changes whenever the values given to the inner part have to be recomputed. */
  private get stage(): number {
    return this.state[2] > 0 ? -1 : Math.floor(this.state[1] * 200);
  }

  private apply(): void {
    this.applied = this.stage;
    const worn = this.rating.worn && this.wear > 0 ? this.rating.worn(this.props, this.wear) : this.props;
    this.inner.update(this.state[2] > 0 && typeof this.rating.after === 'function' ? this.rating.after(worn) : worn);
    this.dirty = true;
  }

  groups(): (number | null)[][] {
    return this.inner.groups();
  }

  /** Editing a burnt part counts as putting a new one in its place. */
  update(props: Props): void {
    this.props = props;
    this.limits = this.rating.limits(props);

    if (this.state[2] > 0) {
      this.repair();
    } else {
      this.apply();
    }
  }

  repair(): void {
    this.state.fill(0, 0, HEAD);

    if (this.part.type === 'fuse') {
      this.inner.state.fill(0);
    }

    this.apply();
  }

  reserve(c: Ctx): void {
    this.inner.p = this.p;
    this.inner.br = this.br;
    this.inner.reserve(c);
    const { after } = this.rating;
    this.short = Array.isArray(after) ? reserveG(c.A, this.p[after[0]], this.p[after[1]]) : null;
    this.diagonal = Array.from({ length: this.branches }, (_, k) => c.A.reserve(this.br + k, this.br + k));
  }

  stampMatrix(c: Ctx, s: Step): void {
    // A restored state may bring wear that the fresh part does not know about.
    if (this.applied !== this.stage) {
      this.apply();
    }

    if (!this.gone) {
      this.inner.stampMatrix(c, s);
      this.inner.dirty = false;

      return;
    }

    for (const slot of this.diagonal) {
      c.A.values[slot] += 1;
    }

    if (this.short) {
      addG(c.A, this.short, 1 / SHORT);
    }
  }

  stampRhs(c: Ctx, s: Step): void {
    if (!this.gone) {
      this.inner.stampRhs(c, s);
    }
  }

  stampNonlinear(c: Ctx, s: Step): void {
    if (!this.gone) {
      this.inner.stampNonlinear(c, s);
    }
  }

  error(c: Ctx, s: Step, prevDt: number): number {
    return this.gone ? 0 : this.inner.error(c, s, prevDt);
  }

  crossing(c: Ctx, s: Step): boolean {
    return !this.gone && this.inner.crossing(c, s);
  }

  nextBreakpoint(t: number): number {
    return this.gone ? Infinity : this.inner.nextBreakpoint(t);
  }

  frequency(): number {
    return this.inner.frequency();
  }

  accept(c: Ctx, s: Step): boolean {
    if (this.gone) {
      return false;
    }

    // Read before the part reacts: afterwards its new state would be paired with the old voltage.
    this.p.forEach((n, k) => {
      this.volts[k] = c.x[n];
    });
    this.inner.currents(c, this.amps, 0);
    let jump = this.inner.accept(c, s);
    this.dirty ||= this.inner.dirty;

    if (s.mode === 'dc' || this.state[2] > 0) {
      return jump;
    }

    const now = strain(this.limits, this.volts, this.amps, this.props);
    this.state[0] += (now.x - this.state[0]) * -Math.expm1((-s.dt * this.pace.heat) / this.rating.tau);

    if (this.part.type === 'fuse') {
      if (this.inner.state[1]) {
        this.fail(FUSE_OPEN, this.limits[0].read(this.volts, this.amps, this.props));
      }

      return jump;
    }

    this.age(s.dt);

    const l = this.limits[now.which];
    const punched = this.rating.punch && l.law === 'volts' && now.reading > 1.5 * (l.max ?? Infinity);

    if (punched || this.state[0] > this.rating.failAt) {
      this.fail(1 + now.which, now.reading);
      jump = true;
    } else if (this.applied !== this.stage) {
      this.dirty = true;
    }

    return jump;
  }

  private age(dt: number): void {
    const { pace } = this.rating;
    const life = this.rating.life && num(this.props, 'life', this.rating.life);

    if (this.part.type === 'battery') {
      // Charge drawn, in ampere-hours; a current going in recharges it.
      const hours = dt / 3600 + dt * this.pace.age;
      this.state[1] = Math.min(Math.max(this.state[1] - (this.amps[0] * hours * 1000) / Math.max(num(this.props, 'mah', 500), 1e-3), 0), 1);

      return;
    }

    if (!life || this.pace.age === 0 || (this.part.type === 'capacitor' && !this.props.polar)) {
      return;
    }

    const x = this.state[0];
    const active = x > 1e-3 || this.part.type === 'capacitor';
    const rate = !active ? 0 : pace ? pace(x) : 2 ** ((temperature(this.part.type, x) - this.rating.hot) / 10);
    this.state[1] += (rate * dt * this.pace.age) / life;

    if (this.state[1] >= 1) {
      this.state[1] = 1;
      this.fail(LIFE_OVER, 0);
    }
  }

  private fail(code: number, reading: number): void {
    this.state[2] = code;
    this.state[3] = reading;
    this.dirty = true;
  }

  stampAc(c: Ctx, w: number, imag: (r: number, col: number, v: number) => void): void {
    if (!this.gone) {
      this.inner.stampAc(c, w, imag);
    }
  }

  acSource(c: Ctx, re: Float64Array): void {
    this.inner.acSource(c, re);
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    if (!this.gone) {
      this.inner.currents(c, out, at);

      return;
    }

    out.fill(0, at, at + this.p.length);
    const { after } = this.rating;

    if (Array.isArray(after)) {
      const i = this.v(c, after[0], after[1]) / SHORT;
      out[at + after[0]] = i;
      out[at + after[1]] = -i;
    }
  }

  visual(c: Ctx): number {
    if (this.part.type === 'fuse') {
      return this.inner.visual(c);
    }

    return this.gone ? 0 : this.inner.visual(c);
  }
}
