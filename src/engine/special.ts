import { ANALOG, Diode, Element, GMIN, VT, addG, limitJunction, reserveG, type Ctx, type Step } from './analog';
import { LARGEST_EXPONENT, TIME_SLACK, stillMoving } from './numerics';
import { num, type NetPart, type Props } from './types';

const PERCENT = 100;
/** Datasheets give the varistor voltage at 1 mA. */
const VARISTOR_TEST_AMPS = 1e-3;
const LEAST_CLAMP = 0.5;
/** Gives about 1 V across a conducting thyristor. */
const THYRISTOR_SATURATION = 4e-9;
const LATCH_VOLTS = 0.7;
/** Stands for a saturation current of zero, which has no logarithm. */
const NO_SATURATION = 1e-300;
/** The infrared LED of an optocoupler takes 10 mA at 1.2 V. */
const OPTO_TEST_AMPS = 0.01;
const INFRARED_VOLTS = 1.2;
/** Collector-emitter voltage where the phototransistor leaves saturation. */
const KNEE_VOLTS = 0.15;
const REVERSE_SHARE = 0.01;
const DARK_SIEMENS = 1e-9;
const SLOWEST_BLINK = 1e-3;
const BLINK_SLACK = 1e-6;
/** Between flashes the chip still draws a little. */
const BLINK_OFF_SIEMENS = 1e-7;

interface Child {
  type: string;
  /** Pins of the whole part; numbers from the pin count up are inner nodes. */
  pins: number[];
  props: (props: Props) => Props;
}

class Composite extends Element {
  private readonly kids: Element[];
  private readonly buffers: Float64Array[];

  constructor(part: NetPart, private readonly plan: Child[], inner = 0) {
    super(part);
    this.branches = inner;
    this.kids = plan.map((child, index) => ANALOG[child.type]({ id: `${part.id}/${index}`, type: child.type, nodes: child.pins.map(() => 0), props: child.props(part.props) }));
    this.nonlinear = this.kids.some((element) => element.nonlinear);
    this.buffers = plan.map((child) => new Float64Array(child.pins.length));
  }

  update(props: Props): void {
    this.props = props;
    this.dirty = true;
    this.kids.forEach((element, index) => element.update(this.plan[index].props(props)));
  }

  reserve(context: Ctx): void {
    this.kids.forEach((element, index) => {
      element.pins = this.plan[index].pins.map((pin) => (pin < this.pins.length ? this.pins[pin] : this.br + pin - this.pins.length));
      element.reserve(context);
    });
  }

  stampMatrix(context: Ctx, step: Step): void {
    this.kids.forEach((element) => element.stampMatrix(context, step));
  }

  stampRhs(context: Ctx, step: Step): void {
    this.kids.forEach((element) => element.stampRhs(context, step));
  }

  stampNonlinear(context: Ctx, step: Step): void {
    this.kids.forEach((element) => element.nonlinear && element.stampNonlinear(context, step));
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    out.fill(0, at, at + this.pins.length);
    this.kids.forEach((element, position) => {
      element.currents(context, this.buffers[position], 0);
      this.plan[position].pins.forEach((pin, index) => {
        if (pin < this.pins.length) {
          out[at + pin] += this.buffers[position][index];
        }
      });
    });
  }
}

/** Two-terminal curve i(v) solved by Newton. */
abstract class Curve extends Element {
  protected slots!: ReturnType<typeof reserveG>;
  protected last = 0;
  /** Just switched: the voltage still belongs to the previous state, so no current is reported. */
  protected fresh = false;

  constructor(part: NetPart) {
    super(part);
    this.nonlinear = true;
  }

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], this.pins[1]);
  }

  /** Thermal voltage, saturation current and whether it conducts both ways. */
  protected abstract shape(): [vt: number, is: number, both: boolean];

  protected eval(voltage: number): [number, number] {
    const [vt, is, both] = this.shape();
    const forward = Math.exp(Math.min(voltage / vt, LARGEST_EXPONENT));
    const reverse = both ? Math.exp(Math.min(-voltage / vt, LARGEST_EXPONENT)) : 1;

    return [is * (forward - reverse) + GMIN * voltage, (is * (forward + (both ? reverse : 0))) / vt + GMIN];
  }

  stampNonlinear(context: Ctx, _s: Step): void {
    const [vt, is] = this.shape();
    const vcrit = vt * Math.log(vt / (Math.SQRT2 * Math.max(is, NO_SATURATION)));
    const wanted = this.across(context, 0, 1);
    const sign = wanted < 0 ? -1 : 1;
    const voltage = sign * limitJunction(sign * wanted, Math.max(sign * this.last, 0), vt, vcrit);

    if (stillMoving(voltage, wanted)) {
      context.converged = false;
    }

    this.last = voltage;
    this.fresh = false;
    const [current, conductance] = this.eval(voltage);
    addG(context.A, this.slots, conductance);
    context.rhs[this.pins[0]] -= current - conductance * voltage;
    context.rhs[this.pins[1]] += current - conductance * voltage;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const current = this.fresh ? 0 : this.eval(this.across(context, 0, 1))[0];
    out[at] = current;
    out[at + 1] = -current;
  }
}

/** Zinc oxide or TVS: 1 mA at the nominal voltage, both ways. */
class Varistor extends Curve {
  protected shape(): [number, number, boolean] {
    const vt = Math.max(num(this.props, 'vc', 24), LEAST_CLAMP) / Math.max(num(this.props, 'alpha', 25), 2);

    return [vt, VARISTOR_TEST_AMPS / Math.exp(Math.max(num(this.props, 'alpha', 25), 2)), true];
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

  reserve(context: Ctx): void {
    super.reserve(context);
    this.gate = reserveG(context.A, this.pins[2], this.pins[1]);
  }

  protected shape(): [number, number, boolean] {
    return [2 * VT, this.state[0] ? THYRISTOR_SATURATION : 0, this.both];
  }

  stampMatrix(context: Ctx): void {
    addG(context.A, this.gate, 1 / RG);
  }

  accept(context: Ctx): boolean {
    const voltage = this.across(context, 0, 1);
    const ig = this.across(context, 2, 1) / RG;
    const asked = (this.both ? Math.abs(ig) : ig) > num(this.props, 'igt', 5e-3);
    const current = this.eval(voltage)[0];

    if (!this.state[0] && asked && (this.both ? Math.abs(voltage) : voltage) > LATCH_VOLTS) {
      this.state[0] = 1;
      this.last = 0;
      this.fresh = true;

      return true;
    }

    if (this.state[0] && !asked && (this.both ? Math.abs(current) : current) < num(this.props, 'ih', 5e-3)) {
      this.state[0] = 0;

      return true;
    }

    return false;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    super.currents(context, out, at);
    const ig = this.across(context, 2, 1) / RG;
    out[at + 1] -= ig;
    out[at + 2] = ig;
  }

  visual(): number {
    return this.state[0];
  }
}

/** Collector current set by light: from a built-in LED (pins A, K, C, E) or from the room (pins C, E). */
class Photo extends Element {
  private slots: number[] = [];
  private led: ReturnType<typeof reserveG> | null = null;
  private last = 0;

  constructor(part: NetPart, private readonly coupled: boolean) {
    super(part);
    this.nonlinear = true;
  }

  groups(): (number | null)[][] {
    return this.coupled ? [[0, 1], [2, 3]] : [[0, 1]];
  }

  reserve(context: Ctx): void {
    const [anode, cathode] = this.pins;
    const [col, em] = this.pins.slice(-2);
    this.led = this.coupled ? reserveG(context.A, anode, cathode) : null;
    this.slots = [...reserveG(context.A, col, em), ...(this.coupled ? [context.A.reserve(col, anode), context.A.reserve(col, cathode), context.A.reserve(em, anode), context.A.reserve(em, cathode)] : [])];
  }

  private static diode(voltage: number): [number, number] {
    const is = OPTO_TEST_AMPS / Math.exp(INFRARED_VOLTS / (2 * VT));
    const forward = Math.exp(Math.min(voltage / (2 * VT), LARGEST_EXPONENT));

    return [is * (forward - 1) + GMIN * voltage, (is * forward) / (2 * VT) + GMIN];
  }

  private static output(light: number, vce: number): [i: number, g: number, share: number] {
    const saturation = Math.tanh(vce / KNEE_VOLTS);
    const share = vce > 0 ? saturation : REVERSE_SHARE * saturation;
    const slope = ((vce > 0 ? 1 : REVERSE_SHARE) * (1 - saturation * saturation)) / KNEE_VOLTS;

    return [light * share + DARK_SIEMENS * vce, light * slope + DARK_SIEMENS, share];
  }

  stampNonlinear(context: Ctx): void {
    const [col, em] = this.pins.slice(-2);
    const vce = context.x[col] - context.x[em];
    let light = (num(this.props, 'sens', 1e-5) * num(this.props, 'lux', 100));
    let gm = 0;
    let vd = 0;

    if (this.led) {
      const wanted = this.across(context, 0, 1);
      vd = limitJunction(wanted, this.last, 2 * VT, 1);

      if (stillMoving(vd, wanted)) {
        context.converged = false;
      }

      this.last = vd;
      const [current, conductance] = Photo.diode(vd);
      addG(context.A, this.led, conductance);
      context.rhs[this.pins[0]] -= current - conductance * vd;
      context.rhs[this.pins[1]] += current - conductance * vd;
      const ctr = num(this.props, 'ctr', 100) / PERCENT;
      light = Math.max(current, 0) * ctr;
      gm = current > 0 ? conductance * ctr : 0;
    }

    const [amps, outputSlope, share] = Photo.output(light, vce);
    addG(context.A, this.slots as unknown as ReturnType<typeof reserveG>, outputSlope);
    let eq = amps - outputSlope * vce;

    if (this.led) {
      const transfer = gm * share;
      [transfer, -transfer, -transfer, transfer].forEach((value, index) => {
        const slot = this.slots[4 + index];
        context.A.values[slot < 0 ? context.A.trash : slot] += value;
      });
      eq -= transfer * vd;
    }

    context.rhs[col] -= eq;
    context.rhs[em] += eq;
  }

  currents(context: Ctx, out: Float64Array, at: number): void {
    const length = this.pins.length;
    let light = num(this.props, 'sens', 1e-5) * num(this.props, 'lux', 100);

    if (this.coupled) {
      const id = Photo.diode(this.across(context, 0, 1))[0];
      out[at] = id;
      out[at + 1] = -id;
      light = (Math.max(id, 0) * num(this.props, 'ctr', 100)) / PERCENT;
    }

    const current = Photo.output(light, this.across(context, length - 2, length - 1))[0];
    out[at + length - 2] = current;
    out[at + length - 1] = -current;
  }

  visual(context: Ctx): number {
    return this.coupled ? Math.max(Photo.diode(this.across(context, 0, 1))[0], 0) : 0;
  }
}

class BlinkLed extends Diode {
  private edge = Infinity;
  private on = true;

  constructor(part: NetPart) {
    super(part, 'led');
  }

  nextBreakpoint(saturation: number): number {
    const half = 1 / 2 / Math.max(num(this.props, 'freq', 2), SLOWEST_BLINK);
    const halfCycle = Math.floor(saturation / half + BLINK_SLACK);
    this.on = halfCycle % 2 === 0;
    this.edge = (halfCycle + 1) * half;

    return this.edge;
  }

  accept(_c: Ctx, step: Step): boolean {
    return step.t >= this.edge * (1 - TIME_SLACK);
  }

  protected eval(voltage: number): [number, number] {
    const [current, conductance] = super.eval(voltage);

    return this.on ? [current, conductance] : [BLINK_OFF_SIEMENS * voltage, BLINK_OFF_SIEMENS];
  }
}

const BAR_LEDS = 10;
/** A 12 V strip has three LEDs in series, and its resistor takes the other quarter. */
const STRIP_LED_SHARE = 0.75;
const STRIP_VOLTS_PER_EMISSION = 1.5;
/** Open-circuit voltage of one silicon cell. */
const SILICON_CELL_VOLTS = 0.62;

/** Each transistor of the pair takes the square root of the total gain. */
const halfDarlington = (props: Props): Props => ({ beta: Math.sqrt(num(props, 'beta', 1000)), va: 100 });
const led = (pins: number[], vf: string, fallback: number): Child => ({ type: 'led', pins, props: (props) => ({ vf: num(props, vf, fallback), inom: num(props, 'inom', 0.02) }) });
const plain = (pins: number[]): Child => ({ type: 'diode', pins, props: () => ({ is: 1e-9, n: 1.8 }) });

Object.assign(ANALOG, {
  ledblink: (part: NetPart) => new BlinkLed(part),
  ledbi: (part: NetPart) => new Composite(part, [led([0, 1], 'vf', 2), led([1, 0], 'vf2', 2.1)]),
  ledrgb: (part: NetPart) => new Composite(part, [['vfr', 2], ['vfg', 3.1], ['vfb', 3.2]].map(([key, vf], index) => led(part.props.common === 'anode' ? [3, index] : [index, 3], String(key), Number(vf)))),
  ledbar: (part: NetPart) => new Composite(part, Array.from({ length: BAR_LEDS }, (_, index) => led([index, index + BAR_LEDS], 'vf', 2))),
  ledstrip: (part: NetPart) => new Composite(part, [
    { type: 'resistor', pins: [0, 2], props: (props) => ({ r: (num(props, 'v', 12) * (1 - STRIP_LED_SHARE)) / num(props, 'inom', 0.02) }) },
    { type: 'led', pins: [2, 1], props: (props) => ({ rs: 0, vf: num(props, 'v', 12) * STRIP_LED_SHARE, n: (num(props, 'v', 12) * STRIP_LED_SHARE) / STRIP_VOLTS_PER_EMISSION, inom: num(props, 'inom', 0.02) }) },
  ], 1),
  bridge: (part: NetPart) => new Composite(part, [plain([0, 2]), plain([1, 2]), plain([3, 0]), plain([3, 1])]),
  darlington: (part: NetPart) => new Composite(part, [
    { type: 'npn', pins: [0, 1, 3], props: halfDarlington },
    { type: 'npn', pins: [3, 1, 2], props: halfDarlington },
  ], 1),
  solar: (part: NetPart) => new Composite(part, [
    { type: 'idc', pins: [0, 1], props: (props) => ({ i: num(props, 'isc', 0.1) * num(props, 'sun', 1) }) },
    // The junction swallows the whole photocurrent at the open-circuit voltage.
    { type: 'diode', pins: [0, 1], props: (props) => ({ n: num(props, 'voc', 6) / SILICON_CELL_VOLTS, is: num(props, 'isc', 0.1) / Math.exp(SILICON_CELL_VOLTS / VT) }) },
  ]),
  varistor: (part: NetPart) => new Varistor(part),
  scr: (part: NetPart) => new Thyristor(part, false),
  triac: (part: NetPart) => new Thyristor(part, true),
  optocoupler: (part: NetPart) => new Photo(part, true),
  phototransistor: (part: NetPart) => new Photo(part, false),
});

