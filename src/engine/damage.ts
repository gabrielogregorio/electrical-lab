import { Element, addG, reserveG, type Ctx, type Step } from './analog';
import { FUSE_OPEN, LIFE_OVER, RATINGS, strain, temperature, type Limit, type Rating } from './ratings';
import { num, type Props } from './types';

export interface Pace {
  /** Seconds of heating per simulated second. */
  heat: number;
  /** Extra hours of use per simulated second. */
  age: number;
}

const HEAD = 4;
const SHORT = 0.1;
/** Wear changes the values of the part in this many steps over its life. */
const WEAR_STAGES = 200;
/** An insulation breaks at once this far above its rated voltage. */
const PUNCH_THROUGH = 1.5;
const SECONDS_PER_HOUR = 3600;
const MILLI = 1000;
const LEAST_MAH = 1e-3;
const IDLE = 1e-3;
/** Life halves for each 10 °C, the usual rule for electrolytics and semiconductors. */
const ARRHENIUS_DEGREES = 10;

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

  private get gone(): boolean {
    return this.state[2] > 0 && typeof this.rating.after !== 'function';
  }

  /** Changes whenever the values given to the inner part have to be recomputed. */
  private get stage(): number {
    return this.state[2] > 0 ? -1 : Math.floor(this.state[1] * WEAR_STAGES);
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

    if (this.part.type === 'fuse' || this.part.type === 'lamp') {
      this.inner.state.fill(0);
    }

    this.apply();
  }

  reserve(context: Ctx): void {
    this.inner.pins = this.pins;
    this.inner.br = this.br;
    this.inner.reserve(context);
    const { after } = this.rating;
    this.short = Array.isArray(after) ? reserveG(context.A, this.pins[after[0]], this.pins[after[1]]) : null;
    this.diagonal = Array.from({ length: this.branches }, (_, index) => context.A.reserve(this.br + index, this.br + index));
  }

  stampMatrix(context: Ctx, step: Step): void {
    // A restored state may bring wear that the fresh part does not know about.
    if (this.applied !== this.stage) {
      this.apply();
    }

    if (!this.gone) {
      this.inner.stampMatrix(context, step);
      this.inner.dirty = false;

      return;
    }

    for (const slot of this.diagonal) {
      context.A.values[slot] += 1;
    }

    if (this.short) {
      addG(context.A, this.short, 1 / SHORT);
    }
  }

  stampRhs(context: Ctx, step: Step): void {
    if (!this.gone) {
      this.inner.stampRhs(context, step);
    }
  }

  stampNonlinear(context: Ctx, step: Step): void {
    if (!this.gone) {
      this.inner.stampNonlinear(context, step);
    }
  }

  error(context: Ctx, step: Step, prevDt: number): number {
    return this.gone ? 0 : this.inner.error(context, step, prevDt);
  }

  crossing(context: Ctx, step: Step): boolean {
    return !this.gone && this.inner.crossing(context, step);
  }

  nextBreakpoint(time: number): number {
    return this.gone ? Infinity : this.inner.nextBreakpoint(time);
  }

  frequency(): number {
    return this.inner.frequency();
  }

  accept(context: Ctx, step: Step): boolean {
    if (this.gone) {
      return false;
    }

    // Read before the part reacts: afterwards its new state would be paired with the old voltage.
    this.pins.forEach((node, index) => {
      this.volts[index] = context.x[node];
    });
    this.inner.currents(context, this.amps, 0);
    let jump = this.inner.accept(context, step);
    this.dirty ||= this.inner.dirty;

    if (step.mode === 'dc' || this.state[2] > 0) {
      return jump;
    }

    const now = strain(this.limits, this.volts, this.amps, this.props);
    this.state[0] = this.heated(now.x, step.dt);

    if (this.part.type === 'fuse') {
      if (this.inner.state[1]) {
        this.fail(FUSE_OPEN, this.limits[0].read(this.volts, this.amps, this.props));
      }

      return jump;
    }

    this.age(step.dt);

    const limit = this.limits[now.which];
    const punched = this.rating.punch && limit.law === 'volts' && now.reading > PUNCH_THROUGH * (limit.max ?? Infinity);

    if (punched || this.state[0] > this.rating.failAt) {
      this.fail(1 + now.which, now.reading);
      jump = true;
    } else if (this.applied !== this.stage) {
      this.dirty = true;
    }

    return jump;
  }

  /** Strain after `dt`: the part's own temperature when it models one, a first-order lag otherwise. */
  private heated(target: number, dt: number): number {
    const own = this.inner.thermalLoad();
    const { max = 1, ideal = 1 } = this.limits[0];

    if (own !== null) {
      return (own * ideal) / max;
    }

    return this.state[0] + (target - this.state[0]) * -Math.expm1((-dt * this.pace.heat) / this.rating.tau);
  }

  private age(dt: number): void {
    const { pace } = this.rating;
    const life = this.rating.life && num(this.props, 'life', this.rating.life);

    if (this.part.type === 'battery') {
      // Charge drawn, in ampere-hours; a current going in recharges it.
      const hours = dt / SECONDS_PER_HOUR + dt * this.pace.age;
      this.state[1] = Math.min(Math.max(this.state[1] - (this.amps[0] * hours * MILLI) / Math.max(num(this.props, 'mah', 500), LEAST_MAH), 0), 1);

      return;
    }

    if (!life || this.pace.age === 0 || (this.part.type === 'capacitor' && !this.props.polar)) {
      return;
    }

    const x = this.state[0];
    const active = x > IDLE || this.part.type === 'capacitor';
    const rate = !active ? 0 : pace ? pace(x) : 2 ** ((temperature(this.part.type, x) - this.rating.hot) / ARRHENIUS_DEGREES);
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

  stampAc(context: Ctx, omega: number, imag: (row: number, col: number, value: number) => void): void {
    if (!this.gone) {
      this.inner.stampAc(context, omega, imag);
    }
  }

  acSource(context: Ctx, re: Float64Array): void {
    this.inner.acSource(context, re);
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    if (!this.gone) {
      this.inner.currents(context, out, at);

      return;
    }

    out.fill(0, at, at + this.pins.length);
    const { after } = this.rating;

    if (Array.isArray(after)) {
      const current = this.across(context, after[0], after[1]) / SHORT;
      out[at + after[0]] = current;
      out[at + after[1]] = -current;
    }
  }

  visual(context: Ctx): number {
    if (this.part.type === 'fuse') {
      return this.inner.visual(context);
    }

    return this.gone ? 0 : this.inner.visual(context);
  }
}
