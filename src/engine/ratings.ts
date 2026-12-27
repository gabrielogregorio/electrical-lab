import { tr } from '../i18n';
import { cellVoltage, filamentRadiation, filamentWear } from './physics';
import { bool, num, type Props } from './types';

/** `v` and `i` hold the voltage of each pin and the current entering it. */
export type Read = (volts: ArrayLike<number>, currents: ArrayLike<number>, props: Props) => number;

export interface Limit {
  label: string;
  unit: string;
  ideal?: number;
  max?: number;
  read: Read;
  /** heat: strain grows with the reading. square: with its square (I²R). volts: harmless until 15% above the limit. info: only shown. */
  law: 'heat' | 'square' | 'volts' | 'info';
}

export interface Rating {
  limits: (props: Props) => Limit[];
  /** Seconds to approach the final temperature. */
  tau: number;
  /** Temperature of the hot spot at 100% strain, °C. */
  hot: number;
  /** Strain, as a multiple of the limit, that destroys the part when sustained. */
  failAt: number;
  /** What is left after it burns: an open circuit, a short between two pins, or the same part with other values. */
  after: 'open' | [number, number] | ((props: Props) => Props);
  /** Hours at 100% strain. */
  life?: number;
  /** Life consumed, relative to the rated point. The default halves the life every 10 °C (Arrhenius rule of thumb). */
  pace?: (strain: number) => number;
  worn?: (props: Props, wear: number) => Props;
  /** A junction far above its voltage breaks at once, without waiting for heat. */
  punch?: boolean;
}

export const LIFE_OVER = 200;
export const FUSE_OPEN = 201;
export const AMBIENT = 25;

const across = (positive = 0, negative = 1): Read => (volts) => Math.abs(volts[positive] - volts[negative]);
const backwards = (positive = 0, negative = 1): Read => (volts) => Math.max(volts[negative] - volts[positive], 0);
const amps = (pin = 0): Read => (_v, currents) => Math.abs(currents[pin]);
/** Power entering through all pins; what leaves as heat for anything that stores no energy. */
export const power: Read = (volts, currents) => {
  let total = 0;

  for (let index = 0; index < currents.length; index += 1) {
    total += volts[index] * currents[index];
  }

  return Math.abs(total);
};
const most = (count: number): Read => (_v, currents) => {
  let top = 0;

  for (let index = 0; index < count; index += 1) {
    top = Math.max(top, Math.abs(currents[index]));
  }

  return top;
};

const watts = (props: Props, fallback: number): Limit => ({ label: tr('Power'), unit: 'W', max: num(props, 'pmax', fallback), read: power, law: 'heat' });
const dim = (props: Props, wear: number): Props => ({ ...props, vf: num(props, 'vf', 2) * (1 + 0.04 * wear) });

function diodeLed(read: Read, vf: Limit | null, reverse: Limit | null): Pick<Rating, 'limits' | 'tau' | 'hot' | 'failAt' | 'after' | 'life' | 'worn'> {
  return {
    limits: (props) => [
      { label: tr('Current'), unit: 'A', ideal: num(props, 'inom', 0.02), max: num(props, 'imax', 0.03), read, law: 'heat' },
      ...(vf ? [{ ...vf, ideal: num(props, 'vf', 2) }] : []),
      ...(reverse ? [{ ...reverse, max: num(props, 'vr', 5) }] : []),
    ],
    tau: 1.2,
    hot: 100,
    failAt: 2,
    after: 'open',
    life: 50000,
    worn: dim,
  };
}

const forward: Limit = { label: tr('Forward voltage'), unit: 'V', read: (volts) => Math.max(volts[0] - volts[1], 0), law: 'info' };
const reverse: Limit = { label: tr('Reverse voltage'), unit: 'V', read: backwards(), law: 'volts' };
const rectifier: Rating = {
  punch: true,
  limits: (props) => [
    { label: tr('Current'), unit: 'A', max: num(props, 'imax', 1), read: amps(), law: 'heat' },
    { label: tr('Reverse voltage'), unit: 'V', max: num(props, 'vr', 1000), read: backwards(), law: 'volts' },
  ],
  tau: 1.5,
  hot: 150,
  failAt: 2,
  after: [0, 1],
};
const bipolar: Rating = {
  punch: true,
  limits: (props) => [
    { label: tr('Collector current'), unit: 'A', max: num(props, 'imax', 0.1), read: amps(1), law: 'heat' },
    { label: tr('Collector-emitter voltage'), unit: 'V', max: num(props, 'vmax', 45), read: across(1, 2), law: 'volts' },
    watts(props, 0.5),
  ],
  tau: 1.5,
  hot: 150,
  failAt: 1.8,
  after: [1, 2],
};
const fet: Rating = {
  punch: true,
  limits: (props) => [
    { label: tr('Drain current'), unit: 'A', max: num(props, 'imax', 5), read: amps(1), law: 'heat' },
    { label: tr('Drain-source voltage'), unit: 'V', max: num(props, 'vmax', 60), read: across(1, 2), law: 'volts' },
    { label: tr('Gate-source voltage'), unit: 'V', max: num(props, 'vgmax', 20), read: across(0, 2), law: 'volts' },
    watts(props, 2),
  ],
  tau: 1.5,
  hot: 150,
  failAt: 1.8,
  after: [1, 2],
};
const thyristor: Rating = {
  limits: (props) => [
    { label: tr('Current'), unit: 'A', max: num(props, 'imax', 4), read: amps(), law: 'heat' },
    { label: tr('Blocking voltage'), unit: 'V', max: num(props, 'vmax', 600), read: across(), law: 'volts' },
    { label: tr('Gate current'), unit: 'A', ideal: num(props, 'igt', 5e-3), read: amps(2), law: 'info' },
  ],
  tau: 1.5,
  hot: 125,
  failAt: 2,
  after: [0, 1],
};
const small = (fallback: number): Rating => ({ limits: (props) => [watts(props, fallback)], tau: 1.5, hot: 125, failAt: 2.5, after: 'open' });

const LAMP_MARGIN = 1.15;
/** K */
const TUNGSTEN_MELTS = 3695;

/** Typical catalogue behaviour, meant for learning: a real part has its own datasheet. */
export const RATINGS: Record<string, Rating> = {
  resistor: { ...small(0.25), hot: 155 },
  potentiometer: small(0.5),
  ldr: small(0.1),
  ntc: small(0.1),
  capacitor: {
    limits: (props) => [
      { label: tr('Voltage'), unit: 'V', max: num(props, 'vmax', 50), read: across(), law: 'volts' },
      ...(bool(props, 'polar') ? [{ label: tr('Inverted voltage'), unit: 'V', max: 1, read: backwards(), law: 'volts' as const }] : []),
    ],
    tau: 1,
    hot: 105,
    failAt: 2,
    after: [0, 1],
    life: 2000,
    // Dry capacitors do not age; the electrolyte does, by the 10 °C rule.
    worn: (props, wear) => (bool(props, 'polar') ? { ...props, c: num(props, 'c', 1e-6) * (1 - 0.5 * wear) } : props),
  },
  inductor: { limits: (props) => [{ label: tr('Current'), unit: 'A', max: num(props, 'imax', 3), read: amps(), law: 'square' }], tau: 2.5, hot: 130, failAt: 2.5, after: 'open' },
  transformer: { limits: (props) => [{ label: tr('Secondary power'), unit: 'VA', max: num(props, 'smax', 100), read: (volts, currents) => Math.abs((volts[2] - volts[3]) * currents[2]), law: 'square' }], tau: 3, hot: 130, failAt: 2.5, after: 'open' },
  battery: {
    limits: (props) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(props, 'v', 9), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', max: num(props, 'imax', 2), read: amps(), law: 'square' },
    ],
    tau: 2.5,
    hot: 60,
    failAt: 4,
    after: 'open',
    worn: (props, wear) => ({ ...props, v: num(props, 'v', 9) * cellVoltage(wear), rs: num(props, 'rs', 0.05) * (1 + 6 * wear * wear) }),
  },
  lamp: {
    limits: (props) => [
      { label: tr('Power'), unit: 'W', ideal: num(props, 'w', 5), max: num(props, 'w', 5) * LAMP_MARGIN, read: power, law: 'heat' },
      { label: tr('Voltage'), unit: 'V', ideal: num(props, 'v', 12), read: across(), law: 'info' },
    ],
    tau: 0.6,
    hot: 2500,
    failAt: filamentRadiation(TUNGSTEN_MELTS) / LAMP_MARGIN,
    after: 'open',
    life: 1000,
    pace: (load) => filamentWear(LAMP_MARGIN * load),
  },
  buzzer: { limits: (props) => [{ label: tr('Voltage'), unit: 'V', ideal: 5, max: num(props, 'vmax', 12), read: across(), law: 'volts' }], tau: 1.5, hot: 85, failAt: 2, after: 'open' },
  motor: {
    limits: (props) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(props, 'vnom', 12), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', max: num(props, 'imax', 2), read: amps(), law: 'square' },
    ],
    tau: 3,
    hot: 120,
    failAt: 2.2,
    after: (props) => ({ ...props, r: 1e9 }),
    life: 3000,
    // Brushes wear by turning, even without load.
    pace: (x) => 0.3 + 0.7 * x,
    worn: (props, wear) => ({ ...props, r: num(props, 'r', 5) * (1 + wear * wear) }),
  },
  relay: { limits: (props) => [{ label: tr('Coil current'), unit: 'A', ideal: num(props, 'ion', 0.02) * 1.5, read: amps(), law: 'info' }, { label: tr('Coil power'), unit: 'W', max: num(props, 'pmax', 1.5), read: (volts, currents) => Math.abs((volts[0] - volts[1]) * currents[0]), law: 'heat' }], tau: 3, hot: 130, failAt: 2, after: (props) => ({ ...props, r: 1e12 }) },
  fuse: { limits: (props) => [{ label: tr('Current'), unit: 'A', max: num(props, 'imax', 1), read: amps(), law: 'info' }], tau: 1, hot: 90, failAt: 1e9, after: 'open' },
  diode: rectifier,
  schottky: rectifier,
  zener: { limits: (props) => [{ label: tr('Zener voltage'), unit: 'V', ideal: num(props, 'vz', 5.1), read: backwards(), law: 'info' }, watts(props, 0.5)], tau: 1.5, hot: 150, failAt: 2, after: [0, 1] },
  bridge: {
    limits: (props) => [
      { label: tr('Output current'), unit: 'A', max: num(props, 'imax', 1), read: amps(2), law: 'heat' },
      { label: tr('Peak voltage'), unit: 'V', max: num(props, 'vr', 1000), read: across(), law: 'volts' },
    ],
    tau: 1.5,
    hot: 150,
    failAt: 2,
    after: [0, 1],
  },
  led: { ...diodeLed((volts, currents) => Math.max(currents[0], 0), forward, reverse) },
  ledblink: { ...diodeLed((volts, currents) => Math.max(currents[0], 0), forward, reverse) },
  ledbi: { ...diodeLed(amps(), { ...forward, label: tr('Voltage'), read: across() }, null) },
  ledrgb: { ...diodeLed(most(3), null, null), worn: undefined },
  ledbar: { ...diodeLed(most(10), null, null) },
  ledstrip: {
    ...diodeLed(amps(), null, null),
    limits: (props) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(props, 'v', 12), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', ideal: num(props, 'inom', 0.02), max: num(props, 'imax', 0.03), read: amps(), law: 'heat' },
    ],
    worn: undefined,
  },
  npn: bipolar,
  pnp: bipolar,
  darlington: bipolar,
  nmos: fet,
  pmos: fet,
  scr: thyristor,
  triac: thyristor,
  varistor: { limits: (props) => [{ label: tr('Voltage'), unit: 'V', ideal: num(props, 'vc', 24), read: across(), law: 'info' }, watts(props, 1)], tau: 1.5, hot: 125, failAt: 3, after: [0, 1] },
  optocoupler: {
    limits: (props) => [
      { label: tr('LED current'), unit: 'A', ideal: 0.01, max: num(props, 'imax', 0.05), read: amps(), law: 'heat' },
      { label: tr('Collector-emitter voltage'), unit: 'V', max: num(props, 'vmax', 35), read: across(2, 3), law: 'volts' },
      { label: tr('Output power'), unit: 'W', max: num(props, 'pmax', 0.15), read: (volts, currents) => Math.abs((volts[2] - volts[3]) * currents[2]), law: 'heat' },
    ],
    tau: 1.2,
    hot: 110,
    failAt: 2,
    after: 'open',
  },
  phototransistor: { limits: (props) => [{ label: tr('Voltage'), unit: 'V', max: num(props, 'vmax', 30), read: across(), law: 'volts' }, watts(props, 0.1)], tau: 1.2, hot: 100, failAt: 2, after: [0, 1] },
  regulator: {
    limits: (props) => [
      { label: tr('Input voltage'), unit: 'V', ideal: num(props, 'vout', 5) + num(props, 'drop', 2) + 1, max: num(props, 'vmax', 35), read: across(0, 1), law: 'volts' },
      { label: tr('Output current'), unit: 'A', max: num(props, 'imax', 1), read: amps(2), law: 'heat' },
      { label: tr('Power'), unit: 'W', max: num(props, 'pmax', 2), read: (volts, currents) => Math.abs((volts[0] - volts[2]) * currents[0]), law: 'heat' },
    ],
    tau: 2,
    hot: 125,
    failAt: 2,
    after: 'open',
  },
  timer555: { limits: (props) => [{ label: tr('Supply'), unit: 'V', ideal: 9, max: num(props, 'vmax', 16), read: across(7, 0), law: 'volts' }], tau: 1, hot: 125, failAt: 2, after: 'open' },
};

/** Strain relative to the limit (1 = at the limit) and which limit rules. */
export function strain(limits: Limit[], volts: ArrayLike<number>, currents: ArrayLike<number>, props: Props): { x: number; which: number; reading: number } {
  let x = 0;
  let which = 0;
  let reading = 0;

  limits.forEach((limit, index) => {
    if (limit.law === 'info' || limit.max === undefined) {
      return;
    }

    const now = limit.read(volts, currents, props);
    const ratio = now / Math.max(limit.max, 1e-12);
    const load = limit.law === 'heat' ? ratio : limit.law === 'square' ? ratio * ratio : ratio > 1.15 ? 2.5 + 10 * (ratio - 1.15) : 0;

    if (load > x) {
      x = load;
      which = index;
      reading = now;
    }
  });

  return { x, which, reading };
}

/** Hot spot temperature. The filament radiates, so its temperature follows the fourth root. */
export function temperature(type: string, x: number): number {
  const rating = RATINGS[type];

  return AMBIENT + (rating.hot - AMBIENT) * (type === 'lamp' ? x ** 0.25 : x);
}
