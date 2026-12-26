import { ANALOG, Diode, Element, GMIN, VT, addG, limitJunction, reserveG, type Ctx, type Step } from './analog';
import { num, type NetPart, type Props } from './types';

interface Child {
  type: string;
  /** Pins of the whole part; numbers from the pin count up are inner nodes. */
  pins: number[];
  props: (p: Props) => Props;
}

/** Several simple elements sold as one part. */
class Composite extends Element {
  private readonly kids: Element[];
  private readonly buffers: Float64Array[];

  constructor(part: NetPart, private readonly plan: Child[], inner = 0) {
    super(part);
    this.branches = inner;
    this.kids = plan.map((k, n) => ANALOG[k.type]({ id: `${part.id}/${n}`, type: k.type, nodes: k.pins.map(() => 0), props: k.props(part.props) }));
    this.nonlinear = this.kids.some((k) => k.nonlinear);
    this.buffers = plan.map((k) => new Float64Array(k.pins.length));
  }

  update(props: Props): void {
    this.props = props;
    this.dirty = true;
    this.kids.forEach((k, n) => k.update(this.plan[n].props(props)));
  }

  reserve(c: Ctx): void {
    this.kids.forEach((k, n) => {
      k.p = this.plan[n].pins.map((q) => (q < this.p.length ? this.p[q] : this.br + q - this.p.length));
      k.reserve(c);
    });
  }

  stampMatrix(c: Ctx, s: Step): void {
    this.kids.forEach((k) => k.stampMatrix(c, s));
  }

  stampRhs(c: Ctx, s: Step): void {
    this.kids.forEach((k) => k.stampRhs(c, s));
  }

  stampNonlinear(c: Ctx, s: Step): void {
    this.kids.forEach((k) => k.nonlinear && k.stampNonlinear(c, s));
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    out.fill(0, at, at + this.p.length);
    this.kids.forEach((k, n) => {
      k.currents(c, this.buffers[n], 0);
      this.plan[n].pins.forEach((q, j) => {
        if (q < this.p.length) {
          out[at + q] += this.buffers[n][j];
        }
      });
    });
  }
}

/** Two-terminal curve i(v) solved by Newton. */
abstract class Curve extends Element {
  protected s!: ReturnType<typeof reserveG>;
  protected last = 0;
  /** Just switched: the voltage still belongs to the previous state, so no current is reported. */
  protected fresh = false;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], this.p[1]);
  }

  /** Thermal voltage, saturation current and whether it conducts both ways. */
  protected abstract shape(): [vt: number, is: number, both: boolean];

  protected eval(v: number): [number, number] {
    const [vt, is, both] = this.shape();
    const e = Math.exp(Math.min(v / vt, 200));
    const r = both ? Math.exp(Math.min(-v / vt, 200)) : 1;

    return [is * (e - r) + GMIN * v, (is * (e + (both ? r : 0))) / vt + GMIN];
  }

  stampNonlinear(c: Ctx, _s: Step): void {
    const [vt, is] = this.shape();
    const vcrit = vt * Math.log(vt / (Math.SQRT2 * Math.max(is, 1e-300)));
    const wanted = this.v(c, 0, 1);
    const sign = wanted < 0 ? -1 : 1;
    const v = sign * limitJunction(sign * wanted, Math.max(sign * this.last, 0), vt, vcrit);

    if (Math.abs(v - wanted) > 1e-6 + 1e-4 * Math.abs(wanted)) {
      c.converged = false;
    }

    this.last = v;
    this.fresh = false;
    const [i, g] = this.eval(v);
    addG(c.A, this.s, g);
    c.rhs[this.p[0]] -= i - g * v;
    c.rhs[this.p[1]] += i - g * v;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const i = this.fresh ? 0 : this.eval(this.v(c, 0, 1))[0];
    out[at] = i;
    out[at + 1] = -i;
  }
}

/** Zinc oxide or TVS: 1 mA at the nominal voltage, both ways. */
class Varistor extends Curve {
  protected shape(): [number, number, boolean] {
    const vt = Math.max(num(this.props, 'vc', 24), 0.5) / Math.max(num(this.props, 'alpha', 25), 2);

    return [vt, 1e-3 / Math.exp(Math.max(num(this.props, 'alpha', 25), 2)), true];
  }
}

const RG = 100;

/** SCR and TRIAC. Pins: anode/MT2, cathode/MT1, gate. state: latched */
class Thyristor extends Curve {
  private gate!: ReturnType<typeof reserveG>;

  constructor(part: NetPart, private readonly both: boolean) {
    super(part);
    this.state = new Float64Array(1);
  }

  reserve(c: Ctx): void {
    super.reserve(c);
    this.gate = reserveG(c.A, this.p[2], this.p[1]);
  }

  protected shape(): [number, number, boolean] {
    return [2 * VT, this.state[0] ? 4e-9 : 0, this.both];
  }

  stampMatrix(c: Ctx): void {
    addG(c.A, this.gate, 1 / RG);
  }

  accept(c: Ctx): boolean {
    const v = this.v(c, 0, 1);
    const ig = this.v(c, 2, 1) / RG;
    const asked = (this.both ? Math.abs(ig) : ig) > num(this.props, 'igt', 5e-3);
    const i = this.eval(v)[0];

    if (!this.state[0] && asked && (this.both ? Math.abs(v) : v) > 0.7) {
      this.state[0] = 1;
      this.last = 0;
      this.fresh = true;

      return true;
    }

    if (this.state[0] && !asked && (this.both ? Math.abs(i) : i) < num(this.props, 'ih', 5e-3)) {
      this.state[0] = 0;

      return true;
    }

    return false;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    super.currents(c, out, at);
    const ig = this.v(c, 2, 1) / RG;
    out[at + 1] -= ig;
    out[at + 2] = ig;
  }

  visual(): number {
    return this.state[0];
  }
}

/** Collector current set by light: from a built-in LED (pins A, K, C, E) or from the room (pins C, E). */
class Photo extends Element {
  private s: number[] = [];
  private led: ReturnType<typeof reserveG> | null = null;
  private last = 0;

  constructor(part: NetPart, private readonly coupled: boolean) {
    super(part);
    this.nonlinear = true;
  }

  groups(): (number | null)[][] {
    return this.coupled ? [[0, 1], [2, 3]] : [[0, 1]];
  }

  reserve(c: Ctx): void {
    const [a, k] = this.p;
    const [col, em] = this.p.slice(-2);
    this.led = this.coupled ? reserveG(c.A, a, k) : null;
    this.s = [...reserveG(c.A, col, em), ...(this.coupled ? [c.A.reserve(col, a), c.A.reserve(col, k), c.A.reserve(em, a), c.A.reserve(em, k)] : [])];
  }

  private diode(v: number): [number, number] {
    const is = 0.01 / Math.exp(1.2 / (2 * VT));
    const e = Math.exp(Math.min(v / (2 * VT), 200));

    return [is * (e - 1) + GMIN * v, (is * e) / (2 * VT) + GMIN];
  }

  private output(light: number, vce: number): [i: number, g: number, share: number] {
    const t = Math.tanh(vce / 0.15);
    const share = vce > 0 ? t : 0.01 * t;
    const slope = ((vce > 0 ? 1 : 0.01) * (1 - t * t)) / 0.15;

    return [light * share + 1e-9 * vce, light * slope + 1e-9, share];
  }

  stampNonlinear(c: Ctx): void {
    const [col, em] = this.p.slice(-2);
    const vce = c.x[col] - c.x[em];
    let light = (num(this.props, 'sens', 1e-5) * num(this.props, 'lux', 100));
    let gm = 0;
    let vd = 0;

    if (this.led) {
      const wanted = this.v(c, 0, 1);
      vd = limitJunction(wanted, this.last, 2 * VT, 1);

      if (Math.abs(vd - wanted) > 1e-6 + 1e-4 * Math.abs(wanted)) {
        c.converged = false;
      }

      this.last = vd;
      const [i, g] = this.diode(vd);
      addG(c.A, this.led, g);
      c.rhs[this.p[0]] -= i - g * vd;
      c.rhs[this.p[1]] += i - g * vd;
      const ctr = num(this.props, 'ctr', 100) / 100;
      light = Math.max(i, 0) * ctr;
      gm = i > 0 ? g * ctr : 0;
    }

    const [i, g, share] = this.output(light, vce);
    addG(c.A, this.s as unknown as ReturnType<typeof reserveG>, g);
    let eq = i - g * vce;

    if (this.led) {
      const k = gm * share;
      [k, -k, -k, k].forEach((value, n) => {
        const slot = this.s[4 + n];
        c.A.values[slot < 0 ? c.A.trash : slot] += value;
      });
      eq -= k * vd;
    }

    c.rhs[col] -= eq;
    c.rhs[em] += eq;
  }

  currents(c: Ctx, out: Float64Array, at: number): void {
    const n = this.p.length;
    let light = num(this.props, 'sens', 1e-5) * num(this.props, 'lux', 100);

    if (this.coupled) {
      const id = this.diode(this.v(c, 0, 1))[0];
      out[at] = id;
      out[at + 1] = -id;
      light = (Math.max(id, 0) * num(this.props, 'ctr', 100)) / 100;
    }

    const i = this.output(light, this.v(c, n - 2, n - 1))[0];
    out[at + n - 2] = i;
    out[at + n - 1] = -i;
  }

  visual(c: Ctx): number {
    return this.coupled ? Math.max(this.diode(this.v(c, 0, 1))[0], 0) : 0;
  }
}

/** LED with a flasher chip inside. */
class BlinkLed extends Diode {
  private edge = Infinity;
  private on = true;

  constructor(part: NetPart) {
    super(part, 'led');
  }

  nextBreakpoint(t: number): number {
    const half = 0.5 / Math.max(num(this.props, 'freq', 2), 1e-3);
    const k = Math.floor(t / half + 1e-6);
    this.on = k % 2 === 0;
    this.edge = (k + 1) * half;

    return this.edge;
  }

  accept(_c: Ctx, s: Step): boolean {
    return s.t >= this.edge * (1 - 1e-12);
  }

  protected eval(v: number): [number, number] {
    const [i, g] = super.eval(v);

    // Off, the chip still draws a little.
    return this.on ? [i, g] : [1e-7 * v, 1e-7];
  }
}

const led = (pins: number[], vf: string, fallback: number): Child => ({ type: 'led', pins, props: (p) => ({ vf: num(p, vf, fallback), inom: num(p, 'inom', 0.02) }) });
const plain = (pins: number[]): Child => ({ type: 'diode', pins, props: () => ({ is: 1e-9, n: 1.8 }) });

Object.assign(ANALOG, {
  ledblink: (p: NetPart) => new BlinkLed(p),
  ledbi: (p: NetPart) => new Composite(p, [led([0, 1], 'vf', 2), led([1, 0], 'vf2', 2.1)]),
  ledrgb: (p: NetPart) => new Composite(p, [['vfr', 2], ['vfg', 3.1], ['vfb', 3.2]].map(([key, vf], k) => led(p.props.common === 'anode' ? [3, k] : [k, 3], String(key), Number(vf)))),
  ledbar: (p: NetPart) => new Composite(p, Array.from({ length: 10 }, (_, k) => led([k, k + 10], 'vf', 2))),
  ledstrip: (p: NetPart) => new Composite(p, [
    { type: 'resistor', pins: [0, 2], props: (q) => ({ r: (num(q, 'v', 12) * 0.25) / num(q, 'inom', 0.02) }) },
    { type: 'led', pins: [2, 1], props: (q) => ({ vf: num(q, 'v', 12) * 0.75, n: (num(q, 'v', 12) * 0.75) / 1.5, inom: num(q, 'inom', 0.02) }) },
  ], 1),
  bridge: (p: NetPart) => new Composite(p, [plain([0, 2]), plain([1, 2]), plain([3, 0]), plain([3, 1])]),
  darlington: (p: NetPart) => new Composite(p, [
    { type: 'npn', pins: [0, 1, 3], props: (q) => ({ beta: Math.sqrt(num(q, 'beta', 1000)), va: 100 }) },
    { type: 'npn', pins: [3, 1, 2], props: (q) => ({ beta: Math.sqrt(num(q, 'beta', 1000)), va: 100 }) },
  ], 1),
  solar: (p: NetPart) => new Composite(p, [
    { type: 'idc', pins: [0, 1], props: (q) => ({ i: num(q, 'isc', 0.1) * num(q, 'sun', 1) }) },
    // The junction swallows the whole photocurrent at the open-circuit voltage.
    { type: 'diode', pins: [0, 1], props: (q) => ({ n: num(q, 'voc', 6) / 0.62, is: num(q, 'isc', 0.1) / Math.exp(0.62 / VT) }) },
  ]),
  varistor: (p: NetPart) => new Varistor(p),
  scr: (p: NetPart) => new Thyristor(p, false),
  triac: (p: NetPart) => new Thyristor(p, true),
  optocoupler: (p: NetPart) => new Photo(p, true),
  phototransistor: (p: NetPart) => new Photo(p, false),
});

