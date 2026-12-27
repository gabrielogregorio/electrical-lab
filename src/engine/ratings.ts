import { tr } from '../i18n';
import { bool, num, type Props } from './types';

/** `v` and `i` hold the voltage of each pin and the current entering it. */
export type Read = (v: ArrayLike<number>, i: ArrayLike<number>, p: Props) => number;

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
  limits: (p: Props) => Limit[];
  /** Seconds to approach the final temperature. */
  tau: number;
  /** Temperature of the hot spot at 100% strain, °C. */
  hot: number;
  /** Strain, as a multiple of the limit, that destroys the part when sustained. */
  failAt: number;
  /** What is left after it burns: an open circuit, a short between two pins, or the same part with other values. */
  after: 'open' | [number, number] | ((p: Props) => Props);
  /** Hours at 100% strain. */
  life?: number;
  /** Life consumed, relative to the rated point. The default halves the life every 10 °C (Arrhenius rule of thumb). */
  pace?: (strain: number) => number;
  worn?: (p: Props, wear: number) => Props;
  /** A junction far above its voltage breaks at once, without waiting for heat. */
  punch?: boolean;
}

export const LIFE_OVER = 200;
export const FUSE_OPEN = 201;
export const AMBIENT = 25;

const across = (a = 0, b = 1): Read => (v) => Math.abs(v[a] - v[b]);
const backwards = (a = 0, b = 1): Read => (v) => Math.max(v[b] - v[a], 0);
const amps = (k = 0): Read => (_v, i) => Math.abs(i[k]);
/** Power entering through all pins; what leaves as heat for anything that stores no energy. */
export const power: Read = (v, i) => {
  let p = 0;

  for (let k = 0; k < i.length; k += 1) {
    p += v[k] * i[k];
  }

  return Math.abs(p);
};
const most = (count: number): Read => (_v, i) => {
  let top = 0;

  for (let k = 0; k < count; k += 1) {
    top = Math.max(top, Math.abs(i[k]));
  }

  return top;
};

const watts = (p: Props, fallback: number): Limit => ({ label: tr('Power'), unit: 'W', max: num(p, 'pmax', fallback), read: power, law: 'heat' });
const dim = (p: Props, w: number): Props => ({ ...p, vf: num(p, 'vf', 2) * (1 + 0.04 * w) });

function diodeLed(read: Read, vf: Limit | null, reverse: Limit | null): Pick<Rating, 'limits' | 'tau' | 'hot' | 'failAt' | 'after' | 'life' | 'worn'> {
  return {
    limits: (p) => [
      { label: tr('Current'), unit: 'A', ideal: num(p, 'inom', 0.02), max: num(p, 'imax', 0.03), read, law: 'heat' },
      ...(vf ? [{ ...vf, ideal: num(p, 'vf', 2) }] : []),
      ...(reverse ? [{ ...reverse, max: num(p, 'vr', 5) }] : []),
    ],
    tau: 1.2,
    hot: 100,
    failAt: 2,
    after: 'open',
    life: 50000,
    worn: dim,
  };
}

const forward: Limit = { label: tr('Forward voltage'), unit: 'V', read: (v) => Math.max(v[0] - v[1], 0), law: 'info' };
const reverse: Limit = { label: tr('Reverse voltage'), unit: 'V', read: backwards(), law: 'volts' };
const rectifier: Rating = {
  punch: true,
  limits: (p) => [
    { label: tr('Current'), unit: 'A', max: num(p, 'imax', 1), read: amps(), law: 'heat' },
    { label: tr('Reverse voltage'), unit: 'V', max: num(p, 'vr', 1000), read: backwards(), law: 'volts' },
  ],
  tau: 1.5,
  hot: 150,
  failAt: 2,
  after: [0, 1],
};
const bipolar: Rating = {
  punch: true,
  limits: (p) => [
    { label: tr('Collector current'), unit: 'A', max: num(p, 'imax', 0.1), read: amps(1), law: 'heat' },
    { label: tr('Collector-emitter voltage'), unit: 'V', max: num(p, 'vmax', 45), read: across(1, 2), law: 'volts' },
    watts(p, 0.5),
  ],
  tau: 1.5,
  hot: 150,
  failAt: 1.8,
  after: [1, 2],
};
const fet: Rating = {
  punch: true,
  limits: (p) => [
    { label: tr('Drain current'), unit: 'A', max: num(p, 'imax', 5), read: amps(1), law: 'heat' },
    { label: tr('Drain-source voltage'), unit: 'V', max: num(p, 'vmax', 60), read: across(1, 2), law: 'volts' },
    { label: tr('Gate-source voltage'), unit: 'V', max: num(p, 'vgmax', 20), read: across(0, 2), law: 'volts' },
    watts(p, 2),
  ],
  tau: 1.5,
  hot: 150,
  failAt: 1.8,
  after: [1, 2],
};
const thyristor: Rating = {
  limits: (p) => [
    { label: tr('Current'), unit: 'A', max: num(p, 'imax', 4), read: amps(), law: 'heat' },
    { label: tr('Blocking voltage'), unit: 'V', max: num(p, 'vmax', 600), read: across(), law: 'volts' },
    { label: tr('Gate current'), unit: 'A', ideal: num(p, 'igt', 5e-3), read: amps(2), law: 'info' },
  ],
  tau: 1.5,
  hot: 125,
  failAt: 2,
  after: [0, 1],
};
const small = (fallback: number): Rating => ({ limits: (p) => [watts(p, fallback)], tau: 1.5, hot: 125, failAt: 2.5, after: 'open' });

/** Typical catalogue behaviour, meant for learning: a real part has its own datasheet. */
export const RATINGS: Record<string, Rating> = {
  resistor: { ...small(0.25), hot: 155 },
  potentiometer: small(0.5),
  ldr: small(0.1),
  ntc: small(0.1),
  capacitor: {
    limits: (p) => [
      { label: tr('Voltage'), unit: 'V', max: num(p, 'vmax', 50), read: across(), law: 'volts' },
      ...(bool(p, 'polar') ? [{ label: tr('Inverted voltage'), unit: 'V', max: 1, read: backwards(), law: 'volts' as const }] : []),
    ],
    tau: 1,
    hot: 105,
    failAt: 2,
    after: [0, 1],
    life: 2000,
    // Dry capacitors do not age; the electrolyte does, by the 10 °C rule.
    worn: (p, w) => (bool(p, 'polar') ? { ...p, c: num(p, 'c', 1e-6) * (1 - 0.5 * w) } : p),
  },
  inductor: { limits: (p) => [{ label: tr('Current'), unit: 'A', max: num(p, 'imax', 3), read: amps(), law: 'square' }], tau: 2.5, hot: 130, failAt: 2.5, after: 'open' },
  transformer: { limits: (p) => [{ label: tr('Secondary power'), unit: 'VA', max: num(p, 'smax', 100), read: (v, i) => Math.abs((v[2] - v[3]) * i[2]), law: 'square' }], tau: 3, hot: 130, failAt: 2.5, after: 'open' },
  battery: {
    limits: (p) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(p, 'v', 9), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', max: num(p, 'imax', 2), read: amps(), law: 'square' },
    ],
    tau: 2.5,
    hot: 60,
    failAt: 4,
    after: 'open',
    worn: (p, w) => ({ ...p, v: num(p, 'v', 9) * (1 - 0.14 * w) * (1 - w ** 14), rs: num(p, 'rs', 0.05) * (1 + 6 * w * w) }),
  },
  lamp: {
    limits: (p) => [
      { label: tr('Power'), unit: 'W', ideal: num(p, 'w', 5), max: num(p, 'w', 5) * 1.15, read: power, law: 'heat' },
      { label: tr('Voltage'), unit: 'V', ideal: num(p, 'v', 12), read: across(), law: 'info' },
    ],
    tau: 0.6,
    hot: 2500,
    failAt: 1.8,
    after: 'open',
    life: 1000,
    // Filament life falls with about the 13th power of voltage, 6.5 of power.
    pace: (x) => (1.15 * x) ** 6.5,
  },
  buzzer: { limits: (p) => [{ label: tr('Voltage'), unit: 'V', ideal: 5, max: num(p, 'vmax', 12), read: across(), law: 'volts' }], tau: 1.5, hot: 85, failAt: 2, after: 'open' },
  motor: {
    limits: (p) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(p, 'vnom', 12), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', max: num(p, 'imax', 2), read: amps(), law: 'square' },
    ],
    tau: 3,
    hot: 120,
    failAt: 2.2,
    after: (p) => ({ ...p, r: 1e9 }),
    life: 3000,
    // Brushes wear by turning, even without load.
    pace: (x) => 0.3 + 0.7 * x,
    worn: (p, w) => ({ ...p, r: num(p, 'r', 5) * (1 + w * w) }),
  },
  relay: { limits: (p) => [{ label: tr('Coil current'), unit: 'A', ideal: num(p, 'ion', 0.02) * 1.5, read: amps(), law: 'info' }, { label: tr('Coil power'), unit: 'W', max: num(p, 'pmax', 1.5), read: (v, i) => Math.abs((v[0] - v[1]) * i[0]), law: 'heat' }], tau: 3, hot: 130, failAt: 2, after: (p) => ({ ...p, r: 1e12 }) },
  fuse: { limits: (p) => [{ label: tr('Current'), unit: 'A', max: num(p, 'imax', 1), read: amps(), law: 'info' }], tau: 1, hot: 90, failAt: 1e9, after: 'open' },
  diode: rectifier,
  schottky: rectifier,
  zener: { limits: (p) => [{ label: tr('Zener voltage'), unit: 'V', ideal: num(p, 'vz', 5.1), read: backwards(), law: 'info' }, watts(p, 0.5)], tau: 1.5, hot: 150, failAt: 2, after: [0, 1] },
  bridge: {
    limits: (p) => [
      { label: tr('Output current'), unit: 'A', max: num(p, 'imax', 1), read: amps(2), law: 'heat' },
      { label: tr('Peak voltage'), unit: 'V', max: num(p, 'vr', 1000), read: across(), law: 'volts' },
    ],
    tau: 1.5,
    hot: 150,
    failAt: 2,
    after: [0, 1],
  },
  led: { ...diodeLed((v, i) => Math.max(i[0], 0), forward, reverse) },
  ledblink: { ...diodeLed((v, i) => Math.max(i[0], 0), forward, reverse) },
  ledbi: { ...diodeLed(amps(), { ...forward, label: tr('Voltage'), read: across() }, null) },
  ledrgb: { ...diodeLed(most(3), null, null), worn: undefined },
  ledbar: { ...diodeLed(most(10), null, null) },
  ledstrip: {
    ...diodeLed(amps(), null, null),
    limits: (p) => [
      { label: tr('Voltage'), unit: 'V', ideal: num(p, 'v', 12), read: across(), law: 'info' },
      { label: tr('Current'), unit: 'A', ideal: num(p, 'inom', 0.02), max: num(p, 'imax', 0.03), read: amps(), law: 'heat' },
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
  varistor: { limits: (p) => [{ label: tr('Voltage'), unit: 'V', ideal: num(p, 'vc', 24), read: across(), law: 'info' }, watts(p, 1)], tau: 1.5, hot: 125, failAt: 3, after: [0, 1] },
  optocoupler: {
    limits: (p) => [
      { label: tr('LED current'), unit: 'A', ideal: 0.01, max: num(p, 'imax', 0.05), read: amps(), law: 'heat' },
      { label: tr('Collector-emitter voltage'), unit: 'V', max: num(p, 'vmax', 35), read: across(2, 3), law: 'volts' },
      { label: tr('Output power'), unit: 'W', max: num(p, 'pmax', 0.15), read: (v, i) => Math.abs((v[2] - v[3]) * i[2]), law: 'heat' },
    ],
    tau: 1.2,
    hot: 110,
    failAt: 2,
    after: 'open',
  },
  phototransistor: { limits: (p) => [{ label: tr('Voltage'), unit: 'V', max: num(p, 'vmax', 30), read: across(), law: 'volts' }, watts(p, 0.1)], tau: 1.2, hot: 100, failAt: 2, after: [0, 1] },
  regulator: {
    limits: (p) => [
      { label: tr('Input voltage'), unit: 'V', ideal: num(p, 'vout', 5) + num(p, 'drop', 2) + 1, max: num(p, 'vmax', 35), read: across(0, 1), law: 'volts' },
      { label: tr('Output current'), unit: 'A', max: num(p, 'imax', 1), read: amps(2), law: 'heat' },
      { label: tr('Power'), unit: 'W', max: num(p, 'pmax', 2), read: (v, i) => Math.abs((v[0] - v[2]) * i[0]), law: 'heat' },
    ],
    tau: 2,
    hot: 125,
    failAt: 2,
    after: 'open',
  },
  timer555: { limits: (p) => [{ label: tr('Supply'), unit: 'V', ideal: 9, max: num(p, 'vmax', 16), read: across(7, 0), law: 'volts' }], tau: 1, hot: 125, failAt: 2, after: 'open' },
};

/** Strain relative to the limit (1 = at the limit) and which limit rules. */
export function strain(limits: Limit[], v: ArrayLike<number>, i: ArrayLike<number>, p: Props): { x: number; which: number; reading: number } {
  let x = 0;
  let which = 0;
  let reading = 0;

  limits.forEach((l, k) => {
    if (l.law === 'info' || l.max === undefined) {
      return;
    }

    const now = l.read(v, i, p);
    const r = now / Math.max(l.max, 1e-12);
    const s = l.law === 'heat' ? r : l.law === 'square' ? r * r : r > 1.15 ? 2.5 + 10 * (r - 1.15) : 0;

    if (s > x) {
      x = s;
      which = k;
      reading = now;
    }
  });

  return { x, which, reading };
}

/** Hot spot temperature. The filament radiates, so its temperature follows the fourth root. */
export function temperature(type: string, x: number): number {
  const r = RATINGS[type];

  return AMBIENT + (r.hot - AMBIENT) * (type === 'lamp' ? x ** 0.25 : x);
}
