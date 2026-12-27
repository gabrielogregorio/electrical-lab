import { num, type Props } from './types';

const BOLTZMANN = 1.380649e-23;
const ELEMENTARY_CHARGE = 1.602176634e-19;
/** Temperature the semiconductor models are written for, K. */
const JUNCTION_KELVIN = 300;
export const ZERO_CELSIUS = 273.15;
export const AMBIENT_KELVIN = 298.15;

/** kT/q, V. */
export const THERMAL_VOLTAGE = (BOLTZMANN * JUNCTION_KELVIN) / ELEMENTARY_CHARGE;

/** Rated temperature of a common vacuum or gas-filled filament, K. */
export const FILAMENT_KELVIN = 2700;
/** Fit of the resistivity of tungsten from 300 K to 3000 K: ten times the cold value at 2000 K. */
const TUNGSTEN_EXPONENT = 1.2;
const RADIATION_EXPONENT = 4;
/** Tungsten in a 60 W, 120 V lamp: 0.58 m of 46 µm wire, about 18.6 mg at 160 J/(kg·K). Per watt, J/K. */
const HEAT_CAPACITY_PER_WATT = 5e-5;
const HOTTEST_KELVIN = 6000;
const BISECTIONS = 40;

/** Resistance relative to the rated hot one. */
export const filamentResistance = (kelvin: number): number => (kelvin / FILAMENT_KELVIN) ** TUNGSTEN_EXPONENT;

/** Power radiated (Stefan-Boltzmann) less what comes back from the room, relative to the rated power. */
export function filamentRadiation(kelvin: number): number {
  const room = AMBIENT_KELVIN ** RADIATION_EXPONENT;

  return (kelvin ** RADIATION_EXPONENT - room) / (FILAMENT_KELVIN ** RADIATION_EXPONENT - room);
}

/**
 * Temperature after `dt` seconds with `drive` volts relative to the rated voltage: C·dT/dt = V²/R(T) - radiation.
 * Implicit, so any step is stable; an infinite one gives the steady state.
 */
export function filamentTemperature(before: number, drive: number, dt: number): number {
  const inertia = Number.isFinite(dt) ? HEAT_CAPACITY_PER_WATT / dt : 0;
  let low = AMBIENT_KELVIN;
  let high = HOTTEST_KELVIN;

  for (let step = 0; step < BISECTIONS; step += 1) {
    const middle = (low + high) / 2;
    const heating = (drive * drive) / filamentResistance(middle) - filamentRadiation(middle) - inertia * (middle - before);
    [low, high] = heating > 0 ? [middle, high] : [low, middle];
  }

  return (low + high) / 2;
}

/** Steady state of the two laws above: P ~ T^4 and V² ~ T^(4 + 1.2), so P ~ V^1.54. Measured lamps give about 1.6. */
const FILAMENT_POWER_EXPONENT = (2 * RADIATION_EXPONENT) / (RADIATION_EXPONENT + TUNGSTEN_EXPONENT);
const LIFE_VOLTAGE_EXPONENT = 13;

/** Filament life falls with about the 13th power of the voltage. Here by the power, relative to the rated one. */
export const filamentWear = (power: number): number => power ** (LIFE_VOLTAGE_EXPONENT / FILAMENT_POWER_EXPONENT);

const EXPONENTIAL_DROP = 0.07;
const EXPONENTIAL_CHARGE = 0.2;
/** After three time constants the exponential zone is over. */
const EXPONENTIAL_CONSTANTS = 3;
const EXPONENTIAL_RATE = EXPONENTIAL_CONSTANTS / EXPONENTIAL_CHARGE;
const POLARIZATION = 0.009;

/**
 * Open-circuit voltage of a cell by the share of charge already used, relative to a full one.
 * Shepherd's equation as in Tremblay and Dessaint (2009): E = E0 - K·Q/(Q - it) + A·exp(-B·it), with B = 3/Qexp.
 */
export function cellVoltage(used: number): number {
  const constant = 1 - EXPONENTIAL_DROP + POLARIZATION;
  const left = 1 - used;

  return left <= 0 ? 0 : Math.max(constant - POLARIZATION / left + EXPONENTIAL_DROP * Math.exp(-EXPONENTIAL_RATE * used), 0);
}

const JUNCTION_ITERATIONS = 30;
const JUNCTION_TOLERANCE = 1e-12;

/** Voltage left on a junction i = Is·(exp(v/nVt) - 1) behind a series resistance. Newton from the right, where it never overshoots. */
export function junctionVoltage(applied: number, ohms: number, saturation: number, slopeVoltage: number): number {
  if (applied <= 0 || ohms <= 0) {
    return applied;
  }

  let junction = Math.min(applied, slopeVoltage * Math.log(1 + applied / (ohms * saturation)));

  for (let step = 0; step < JUNCTION_ITERATIONS; step += 1) {
    const exponential = saturation * Math.exp(junction / slopeVoltage);
    const change = (junction + ohms * (exponential - saturation) - applied) / (1 + (ohms * exponential) / slopeVoltage);
    junction -= change;

    if (Math.abs(change) < JUNCTION_TOLERANCE) {
      break;
    }
  }

  return junction;
}

/** Share of the forward voltage of an LED that is lost in its ohmic contacts and layers: about 10 Ω at 2 V and 20 mA. */
const LED_OHMIC_SHARE = 0.1;
const LED_LEAST_EMISSION = 2;
const LED_VOLTS_PER_EMISSION = 1.7;

/** Junction of an LED that takes the rated current exactly at its rated voltage. */
export function ledJunction(props: Props): { emission: number; series: number; saturation: number } {
  const rated = num(props, 'inom', 0.02);
  const forward = num(props, 'vf', 2);
  const emission = num(props, 'n', Math.max(LED_LEAST_EMISSION, forward / LED_VOLTS_PER_EMISSION));
  const series = num(props, 'rs', (LED_OHMIC_SHARE * forward) / rated);

  return { emission, series, saturation: rated / Math.expm1((forward - rated * series) / (THERMAL_VOLTAGE * emission)) };
}
