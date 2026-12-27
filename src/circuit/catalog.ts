import { tr } from '../i18n';
import type { Props, PropValue } from '../engine/types';
import { num } from '../engine/types';

export interface Pin {
  x: number;
  y: number;
  name: string;
}

export interface PropDef {
  key: string;
  label: string;
  unit?: string;
  def: PropValue;
  kind?: 'num' | 'bool' | 'select' | 'text' | 'memory';
  options?: [string, string][];
  /** Shows a slider next to the field. */
  range?: [number, number];
  /** Listed apart, as what the part withstands. */
  limit?: boolean;
}

export interface PartDef {
  type: string;
  label: string;
  category: Category;
  prefix: string;
  pins: (props: Props) => Pin[];
  /** Body box: x0, y0, x1, y1 in grid units. */
  box: (props: Props) => [number, number, number, number];
  props: PropDef[];
  show?: string;
  chip?: boolean;
  words?: string;
  /** Ready-made specifications, with typical datasheet values. */
  models?: [string, Props][];
}

export const CATEGORIES = [tr('Connection'), tr('Sources'), tr('Passives'), tr('Switches and protection'), 'LEDs', tr('Semiconductors'), tr('Integrated circuits'), tr('Outputs'), tr('Measurement'), tr('Logic input and output'), tr('Logic gates'), tr('Flip-flops and memory'), tr('Logic blocks')] as const;
export type Category = (typeof CATEGORIES)[number];

const two = (first = '1', second = '2'): (() => Pin[]) => () => [{ x: -2, y: 0, name: first }, { x: 2, y: 0, name: second }];
const box2 = (): [number, number, number, number] => [-2, -1, 2, 1];
const numeric = (key: string, label: string, unit: string, fallback: number, range?: [number, number]): PropDef => ({ key, label, unit, def: fallback, kind: 'num', range });
const max = (key: string, label: string, unit: string, fallback: number): PropDef => ({ key, label, unit, def: fallback, kind: 'num', limit: true });
const life = (hours: number): PropDef => max('life', tr('Lifetime at the limit'), 'h', hours);
const delay = numeric('delay', tr('Delay (ns)'), '', 10);

export const CATALOG: Record<string, PartDef> = {};

function def(type: string, category: Category, label: string, prefix: string, pins: (otherProps: Props) => Pin[], box: (otherProps: Props) => [number, number, number, number], props: PropDef[], extra: Partial<PartDef> = {}): void {
  CATALOG[type] = { type, category, label, prefix, pins, box, props, ...extra };
}

function chip(type: string, category: Category, label: string, prefix: string, left: string[], right: string[], props: PropDef[] = [], half = 2): void {
  const rows = Math.max(left.length, right.length);
  const top = -Math.floor((rows - 1) / 2);
  const pins = [
    ...left.map((name, index) => ({ x: -half - 1, y: top + index, name })),
    ...right.map((name, index) => ({ x: half + 1, y: top + index, name })),
  ];
  def(type, category, label, prefix, () => pins, () => [-half, top - 1, half, top + rows], [...props, delay], { chip: true });
}

const word = (letter: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${letter}${index}`);

def('ground', tr('Connection'), tr('Ground'), 'GND', () => [{ x: 0, y: 0, name: 'GND' }], () => [-1, 0, 1, 1.5], [], { words: tr('gnd earth negative zero') });
def('rail', tr('Connection'), tr('Supply'), 'VCC', () => [{ x: 0, y: 0, name: '+' }], () => [-1, -1.5, 1, 0], [numeric('v', tr('Voltage'), 'V', 5)], { show: 'v', words: tr('vcc vdd supply') });
def('label', tr('Connection'), tr('Node label'), 'N', () => [{ x: 0, y: 0, name: '' }], () => [0, -0.7, 3, 0.7], [{ key: 'name', label: tr('Name'), def: 'A', kind: 'text' }], { words: tr('net tag') });
def('text', tr('Connection'), tr('Text'), 'T', () => [], (props) => [0, -0.7, Math.max(String(props.text ?? '').length * 0.58, 2), 0.7], [{ key: 'text', label: tr('Text'), def: tr('Note'), kind: 'text' }], { words: tr('comment annotation') });

const wave: PropDef = { key: 'wave', label: tr('Waveform'), def: 'square', kind: 'select', options: [['sine', tr('Sine')], ['square', tr('Square')], ['triangle', tr('Triangle')], ['saw', tr('Sawtooth')], ['pulse', tr('Pulse (0 to A)')]] };
def('vdc', tr('Sources'), tr('DC voltage source'), 'V', two('+', '-'), box2, [numeric('v', tr('Voltage'), 'V', 5, [0, 30]), numeric('rs', tr('Internal resistance'), 'Ω', 0)], { show: 'v' });
def('battery', tr('Sources'), tr('Battery'), 'B', two('+', '-'), box2, [numeric('v', tr('Voltage'), 'V', 9), numeric('rs', tr('Internal resistance'), 'Ω', 0.05), numeric('mah', tr('Capacity (mAh)'), '', 500), max('imax', tr('Maximum current'), 'A', 2)], { show: 'v', words: tr('cell'), models: [[tr('9 V alkaline'), { v: 9, rs: 1.5, mah: 500, imax: 1 }], [tr('AA alkaline 1.5 V'), { v: 1.5, rs: 0.15, mah: 2500, imax: 3 }], [tr('AAA alkaline 1.5 V'), { v: 1.5, rs: 0.25, mah: 1100, imax: 1.5 }], ['4 x AA (6 V)', { v: 6, rs: 0.6, mah: 2500, imax: 3 }], ['CR2032 3 V', { v: 3, rs: 15, mah: 220, imax: 0.02 }], [tr('Li-ion 18650 3.7 V'), { v: 3.7, rs: 0.05, mah: 2500, imax: 10 }], [tr('Lead-acid 12 V 7 Ah'), { v: 12, rs: 0.03, mah: 7000, imax: 60 }]] });
def('vac', tr('Sources'), tr('AC source'), 'V', two('+', '-'), box2, [numeric('amp', tr('Peak'), 'V', 10), numeric('freq', tr('Frequency'), 'Hz', 60), numeric('offset', tr('DC level'), 'V', 0), numeric('phase', tr('Phase'), '°', 0), numeric('rs', tr('Internal resistance'), 'Ω', 0)], { show: 'freq', words: tr('sine alternating') });
def('function', tr('Sources'), tr('Function generator'), 'G', two('+', '-'), box2, [wave, numeric('amp', 'Amplitude', 'V', 5), numeric('freq', tr('Frequency'), 'Hz', 1000), numeric('duty', tr('Duty cycle (%)'), '', 50, [1, 99]), numeric('offset', tr('DC level'), 'V', 0), numeric('phase', tr('Phase'), '°', 0), numeric('rs', tr('Internal resistance'), 'Ω', 0)], { show: 'freq', words: tr('square triangle pwm') });
def('idc', tr('Sources'), tr('Current source'), 'I', two('+', '-'), box2, [numeric('i', tr('Current'), 'A', 1e-3)], { show: 'i' });
const control = (): Pin[] => [{ x: 3, y: -1, name: '+' }, { x: 3, y: 1, name: '-' }, { x: -3, y: -1, name: 'c+' }, { x: -3, y: 1, name: 'c-' }];
def('vcvs', tr('Sources'), tr('Voltage-controlled voltage source'), 'E', control, () => [-2, -2, 2, 2], [numeric('gain', tr('Gain (V/V)'), '', 10)], { show: 'gain' });
def('vccs', tr('Sources'), tr('Voltage-controlled current source'), 'G', control, () => [-2, -2, 2, 2], [numeric('gain', tr('Transconductance'), 'S', 1e-3)], { show: 'gain' });

def('resistor', tr('Passives'), 'Resistor', 'R', two(), box2, [numeric('r', tr('Resistance'), 'Ω', 1000), max('pmax', tr('Maximum power'), 'W', 0.25)], { show: 'r', models: [['1/8 W', { pmax: 0.125 }], ['1/4 W', { pmax: 0.25 }], ['1/2 W', { pmax: 0.5 }], ['1 W', { pmax: 1 }], [tr('5 W ceramic'), { pmax: 5 }], [tr('10 W ceramic'), { pmax: 10 }]] });
def('capacitor', tr('Passives'), 'Capacitor', 'C', two(), box2, [numeric('c', tr('Capacitance'), 'F', 1e-6), numeric('v0', tr('Initial voltage'), 'V', 0), { key: 'polar', label: tr('Electrolytic (polarised)'), def: false, kind: 'bool' }, max('vmax', tr('Maximum voltage'), 'V', 50), life(2000)], { show: 'c', models: [[tr('Ceramic 50 V'), { polar: false, vmax: 50 }], [tr('Polyester 250 V'), { polar: false, vmax: 250 }], [tr('Electrolytic 16 V'), { polar: true, vmax: 16, life: 2000 }], [tr('Electrolytic 25 V'), { polar: true, vmax: 25, life: 2000 }], [tr('Electrolytic 50 V'), { polar: true, vmax: 50, life: 2000 }], [tr('Electrolytic 400 V'), { polar: true, vmax: 400, life: 5000 }]] });
def('inductor', tr('Passives'), tr('Inductor'), 'L', two(), box2, [numeric('l', tr('Inductance'), 'H', 1e-3), numeric('rs', tr('Wire resistance'), 'Ω', 0), numeric('i0', tr('Initial current'), 'A', 0), max('imax', tr('Maximum current'), 'A', 3)], { show: 'l', words: tr('coil') });
def('potentiometer', tr('Passives'), tr('Potentiometer'), 'P', () => [{ x: -2, y: 0, name: '1' }, { x: 0, y: 2, name: tr('wiper') }, { x: 2, y: 0, name: '3' }], () => [-2, -1, 2, 2], [numeric('r', tr('Resistance'), 'Ω', 1e4), numeric('pos', tr('Position'), '', 0.5, [0, 1]), max('pmax', tr('Maximum power'), 'W', 0.5)], { show: 'r', words: tr('trimmer') });
def('transformer', tr('Passives'), tr('Transformer'), 'T', () => [{ x: -2, y: -2, name: 'P1' }, { x: -2, y: 2, name: 'P2' }, { x: 2, y: -2, name: 'S1' }, { x: 2, y: 2, name: 'S2' }], () => [-2, -2, 2, 2], [numeric('ratio', tr('Turns ratio N2/N1'), '', 0.1), numeric('l', tr('Primary inductance'), 'H', 1), numeric('k', tr('Coupling'), '', 0.999, [0, 1]), numeric('rw', tr('Winding resistance'), 'Ω', 0.01), max('smax', tr('Maximum power'), 'VA', 100)], { show: 'ratio' });
def('ldr', tr('Passives'), tr('LDR (light)'), 'R', two(), box2, [numeric('lux', tr('Light (lux)'), '', 10, [0.1, 1000]), numeric('r', tr('Resistance at 10 lux'), 'Ω', 1e4), numeric('gamma', tr('Gamma'), '', 0.7), max('pmax', tr('Maximum power'), 'W', 0.1)], { show: 'lux', words: tr('photoresistor') });
def('ntc', tr('Passives'), tr('NTC thermistor'), 'R', two(), box2, [numeric('temp', tr('Temperature (°C)'), '', 25, [-20, 120]), numeric('r', tr('Resistance at 25 °C'), 'Ω', 1e4), numeric('beta', 'Beta (K)', '', 3950), max('pmax', tr('Maximum power'), 'W', 0.1)], { show: 'temp', words: tr('temperature') });

const closed: PropDef = { key: 'closed', label: tr('Closed'), def: false, kind: 'bool' };
def('switch', tr('Switches and protection'), tr('Switch'), 'S', two(), box2, [closed], { words: tr('toggle') });
def('button', tr('Switches and protection'), tr('Button (hold)'), 'S', two(), box2, [{ ...closed, label: tr('Pressed') }], { words: 'push button' });
def('spdt', tr('Switches and protection'), tr('Two-way switch'), 'S', () => [{ x: -2, y: 0, name: 'C' }, { x: 2, y: -1, name: 'A' }, { x: 2, y: 1, name: 'B' }], () => [-2, -1.5, 2, 1.5], [{ ...closed, label: tr('Position B') }], { words: tr('spdt three way changeover') });
def('relay', tr('Switches and protection'), tr('Relay'), 'K', () => [{ x: -3, y: -1, name: 'A1' }, { x: -3, y: 1, name: 'A2' }, { x: 3, y: 0, name: 'C' }, { x: 3, y: -2, name: 'NF' }, { x: 3, y: 2, name: 'NA' }], () => [-2.5, -2, 2.5, 2], [numeric('r', tr('Coil resistance'), 'Ω', 200), numeric('l', tr('Coil inductance'), 'H', 0.05), numeric('ion', tr('Pull-in current'), 'A', 0.02), max('pmax', tr('Maximum coil power'), 'W', 1.5)]);
def('fuse', tr('Switches and protection'), tr('Fuse'), 'F', two(), box2, [numeric('imax', tr('Rated current'), 'A', 1), numeric('tau', tr('Thermal time'), 's', 0.02), numeric('r', tr('Resistance'), 'Ω', 0.01)], { show: 'imax' });

def('diode', tr('Semiconductors'), tr('Diode'), 'D', two('A', 'K'), box2, [numeric('is', tr('Saturation current'), 'A', 1e-14), numeric('n', tr('Ideality factor'), '', 1), numeric('rs', tr('Series resistance'), 'Ω', 0), max('imax', tr('Maximum current'), 'A', 1), max('vr', tr('Maximum reverse voltage'), 'V', 1000)], { words: '1n4148 1n4007', models: [['1N4148', { is: 2.52e-9, n: 1.752, rs: 0.568, imax: 0.3, vr: 100 }], ['1N4001', { is: 1e-9, n: 1.8, imax: 1, vr: 50 }], ['1N4007', { is: 7.03e-9, n: 1.808, rs: 0.034, imax: 1, vr: 1000 }], ['1N5408', { is: 3e-9, n: 1.8, imax: 3, vr: 1000 }], [tr('1N34A germanium'), { is: 2e-7, n: 1.3, imax: 0.05, vr: 60 }]] });
def('schottky', tr('Semiconductors'), tr('Schottky diode'), 'D', two('A', 'K'), box2, [numeric('is', tr('Saturation current'), 'A', 1e-7), numeric('n', tr('Ideality factor'), '', 1.05), max('imax', tr('Maximum current'), 'A', 1), max('vr', tr('Maximum reverse voltage'), 'V', 40)], { words: '1n5819', models: [['1N5819', { is: 1e-6, n: 1.05, imax: 1, vr: 40 }], ['1N5822', { is: 3e-6, n: 1.05, imax: 3, vr: 40 }], ['BAT85', { is: 2e-7, n: 1.05, imax: 0.2, vr: 30 }]] });
def('zener', tr('Semiconductors'), tr('Zener diode'), 'D', two('A', 'K'), box2, [numeric('vz', tr('Zener voltage'), 'V', 5.1), numeric('is', tr('Saturation current'), 'A', 1e-14), max('pmax', tr('Maximum power'), 'W', 0.5)], { show: 'vz', models: [['3,3 V 1/2 W', { vz: 3.3, pmax: 0.5 }], ['5,1 V 1/2 W', { vz: 5.1, pmax: 0.5 }], ['1N4733 5,1 V 1 W', { vz: 5.1, pmax: 1 }], ['1N4742 12 V 1 W', { vz: 12, pmax: 1 }], ['1N4746 18 V 1 W', { vz: 18, pmax: 1 }]] });
const ledColor: PropDef = { key: 'color', label: tr('Colour'), def: 'red', kind: 'select', options: [['red', tr('Red')], ['orange', tr('Orange')], ['yellow', tr('Yellow')], ['green', tr('Green')], ['blue', tr('Blue')], ['white', tr('Cool white')], ['warm', tr('Warm white')], ['pink', tr('Pink')], ['uv', tr('Ultraviolet')], ['ir', tr('Infrared (invisible)')]] };
const ledBody: PropDef = { key: 'body', label: tr('Shape'), def: '5mm', kind: 'select', options: [['5mm', tr('Round 5 mm')], ['3mm', tr('Round 3 mm')], ['smd', 'SMD'], ['power', tr('Power (star)')], ['filament', tr('Filament')]] };
const ledLimits = [numeric('inom', tr('Ideal current'), 'A', 0.02), max('imax', tr('Maximum current'), 'A', 0.03), max('vr', tr('Maximum reverse voltage'), 'V', 5), life(50000)];
const round = { body: '5mm', inom: 0.02, imax: 0.03, vr: 5, life: 50000 };
def('led', 'LEDs', 'LED', 'D', two('A', 'K'), box2, [ledColor, ledBody, numeric('vf', tr('Ideal voltage'), 'V', 2), ...ledLimits], {
  words: tr('diode light infrared ultraviolet power smd filament'),
  models: [
    [tr('Red 5 mm'), { ...round, color: 'red', vf: 2 }],
    [tr('Orange 5 mm'), { ...round, color: 'orange', vf: 2.1 }],
    [tr('Yellow 5 mm'), { ...round, color: 'yellow', vf: 2.1 }],
    [tr('Green 5 mm'), { ...round, color: 'green', vf: 2.2 }],
    [tr('Blue 5 mm'), { ...round, color: 'blue', vf: 3.2 }],
    [tr('White 5 mm high brightness'), { ...round, color: 'white', vf: 3.2 }],
    [tr('Pink 5 mm'), { ...round, color: 'pink', vf: 3.2 }],
    [tr('Red 3 mm low current'), { ...round, body: '3mm', color: 'red', vf: 1.8, inom: 0.002, imax: 0.007 }],
    [tr('Ultraviolet 5 mm'), { ...round, color: 'uv', vf: 3.4 }],
    [tr('Infrared 5 mm'), { ...round, color: 'ir', vf: 1.35, inom: 0.05, imax: 0.1 }],
    [tr('SMD 2835 white 0.2 W'), { ...round, body: 'smd', color: 'white', vf: 3.1, inom: 0.06, imax: 0.09 }],
    [tr('SMD 5730 white 0.5 W'), { ...round, body: 'smd', color: 'warm', vf: 3.2, inom: 0.15, imax: 0.18 }],
    [tr('Power 1 W white'), { ...round, body: 'power', color: 'white', vf: 3.3, inom: 0.35, imax: 0.5 }],
    [tr('Power 3 W red'), { ...round, body: 'power', color: 'red', vf: 2.4, inom: 0.7, imax: 1 }],
    [tr('Warm white filament 64 V'), { ...round, body: 'filament', color: 'warm', vf: 64, inom: 0.01, imax: 0.015, vr: 100 }],
  ],
});
def('ledrgb', 'LEDs', tr('RGB LED'), 'D', () => [{ x: -3, y: -1, name: 'R' }, { x: -3, y: 0, name: 'G' }, { x: -3, y: 1, name: 'B' }, { x: 3, y: 0, name: 'COM' }], () => [-2, -2, 2, 2], [{ key: 'common', label: tr('Common terminal'), def: 'cathode', kind: 'select', options: [['cathode', tr('Cathode (-)')], ['anode', tr('Anode (+)')]] }, numeric('vfr', tr('Ideal voltage of red'), 'V', 2), numeric('vfg', tr('Ideal voltage of green'), 'V', 3.1), numeric('vfb', tr('Ideal voltage of blue'), 'V', 3.2), ledLimits[0], ledLimits[1], life(50000)], { words: tr('colour three colors') });
def('ledbi', 'LEDs', tr('Two-colour LED'), 'D', two('1', '2'), box2, [{ ...ledColor, label: tr('Forward colour'), def: 'green' }, { ...ledColor, key: 'color2', label: tr('Reverse colour') }, numeric('vf', tr('Ideal forward voltage'), 'V', 2.2), numeric('vf2', tr('Ideal reverse voltage'), 'V', 2), ledLimits[0], ledLimits[1], life(50000)], { words: tr('two colours antiparallel') });
def('ledblink', 'LEDs', tr('Blinking LED'), 'D', two('A', 'K'), box2, [ledColor, numeric('freq', tr('Blinks per second'), '', 2, [0.5, 10]), numeric('vf', tr('Ideal voltage'), 'V', 3), ...ledLimits], { words: tr('automatic') });
def('ledstrip', 'LEDs', tr('LED strip (3 LEDs)'), 'D', two('+', '-'), box2, [{ ...ledColor, def: 'white' }, numeric('v', tr('Ideal voltage'), 'V', 12), ledLimits[0], ledLimits[1], life(50000)], { show: 'v', words: '12v 5050', models: [[tr('12 V white'), { color: 'white', v: 12, inom: 0.02, imax: 0.03 }], [tr('12 V warm white'), { color: 'warm', v: 12, inom: 0.02, imax: 0.03 }], [tr('24 V white'), { color: 'white', v: 24, inom: 0.02, imax: 0.03 }]] });
def('ledbar', 'LEDs', tr('10-LED bar'), 'D', () => [...word('A', 10).map((name, index) => ({ x: -2, y: index - 4, name })), ...word('K', 10).map((name, index) => ({ x: 2, y: index - 4, name }))], () => [-1, -5, 1, 6], [ledColor, numeric('vf', tr('Ideal voltage'), 'V', 2), ledLimits[0], ledLimits[1], life(50000)], { words: tr('bargraph vu meter') });
def('phototransistor', tr('Semiconductors'), tr('Phototransistor'), 'Q', two('C', 'E'), box2, [numeric('lux', tr('Light (lux)'), '', 100, [0, 1000]), numeric('sens', tr('Current per lux'), 'A', 1e-5), max('vmax', tr('Maximum voltage'), 'V', 30), max('pmax', tr('Maximum power'), 'W', 0.1)], { show: 'lux', words: 'til78 sensor' });
def('varistor', tr('Switches and protection'), tr('Varistor or TVS'), 'RV', two(), box2, [numeric('vc', tr('Clamping voltage (1 mA)'), 'V', 24), numeric('alpha', tr('Curve hardness'), '', 25), max('pmax', tr('Maximum average power'), 'W', 1)], { show: 'vc', words: tr('mov surge transient'), models: [['Varistor 14D471K (470 V)', { vc: 470, alpha: 30, pmax: 0.6 }], ['Varistor 14D221K (220 V)', { vc: 220, alpha: 30, pmax: 0.6 }], ['TVS 5 V', { vc: 6.4, alpha: 60, pmax: 5 }], ['TVS 24 V', { vc: 27, alpha: 60, pmax: 5 }]] });
const gated = (first: string, last: string) => (): Pin[] => [{ x: -2, y: 0, name: first }, { x: 2, y: 0, name: last }, { x: 1, y: 2, name: 'G' }];
const gatedProps = [numeric('igt', tr('Trigger current'), 'A', 5e-3), numeric('ih', tr('Holding current'), 'A', 5e-3), max('imax', tr('Maximum current'), 'A', 4), max('vmax', tr('Maximum blocking voltage'), 'V', 600)];
def('scr', tr('Semiconductors'), tr('SCR (thyristor)'), 'Q', gated('A', 'K'), () => [-2, -1, 2, 2], gatedProps, { words: 'tic106 bt151', models: [['TIC106D', { igt: 2e-4, ih: 5e-3, imax: 5, vmax: 400 }], ['BT151', { igt: 2e-3, ih: 7e-3, imax: 7.5, vmax: 500 }]] });
def('triac', tr('Semiconductors'), 'TRIAC', 'Q', gated('A2', 'A1'), () => [-2, -1, 2, 2], gatedProps, { words: 'dimmer bt137 bta', models: [['BT136', { igt: 1e-2, ih: 5e-3, imax: 4, vmax: 600 }], ['BTA16', { igt: 2.5e-2, ih: 2.5e-2, imax: 16, vmax: 600 }]] });
def('optocoupler', tr('Integrated circuits'), tr('Optocoupler'), 'U', () => [{ x: -3, y: -1, name: 'A' }, { x: -3, y: 1, name: 'K' }, { x: 3, y: -1, name: 'C' }, { x: 3, y: 1, name: 'E' }], () => [-2, -2, 2, 2], [numeric('ctr', tr('Transfer (CTR, %)'), '', 100, [10, 600]), max('imax', tr('Maximum LED current'), 'A', 0.05), max('vmax', tr('Maximum collector-emitter voltage'), 'V', 35), max('pmax', tr('Maximum output power'), 'W', 0.15)], { words: tr('pc817 4n25 isolator'), models: [['PC817', { ctr: 100, imax: 0.05, vmax: 35, pmax: 0.15 }], ['4N25', { ctr: 50, imax: 0.06, vmax: 30, pmax: 0.15 }]] });
def('bridge', tr('Semiconductors'), tr('Bridge rectifier'), 'BR', () => [{ x: -3, y: -1, name: '~' }, { x: -3, y: 1, name: '~' }, { x: 3, y: -1, name: '+' }, { x: 3, y: 1, name: '-' }], () => [-2, -2, 2, 2], [max('imax', tr('Maximum current'), 'A', 1), max('vr', tr('Maximum peak voltage'), 'V', 1000)], { chip: true, words: 'w10 kbpc', models: [['W10 1 A', { imax: 1, vr: 1000 }], ['KBU4M 4 A', { imax: 4, vr: 1000 }], ['KBPC3510 35 A', { imax: 35, vr: 1000 }]] });
def('solar', tr('Sources'), tr('Solar panel'), 'PV', two('+', '-'), box2, [numeric('sun', tr('Sun (0 to 1)'), '', 1, [0, 1]), numeric('voc', tr('Open-circuit voltage'), 'V', 6), numeric('isc', tr('Short-circuit current'), 'A', 0.1)], { show: 'voc', words: tr('photovoltaic cell'), models: [['6 V 0,6 W', { voc: 7.2, isc: 0.11 }], ['12 V 10 W', { voc: 21.6, isc: 0.6 }], ['550 W', { voc: 49.9, isc: 13.9 }]] });
const bjt = (): Pin[] => [{ x: -2, y: 0, name: 'B' }, { x: 1, y: -2, name: 'C' }, { x: 1, y: 2, name: 'E' }];
const bjtProps = [numeric('beta', tr('Gain β'), '', 100, [10, 500]), numeric('is', tr('Saturation current'), 'A', 1e-14), numeric('va', tr('Early voltage'), 'V', 100)];
def('npn', tr('Semiconductors'), tr('NPN transistor'), 'Q', bjt, () => [-2, -2, 1.5, 2], [...bjtProps, max('imax', tr('Maximum current'), 'A', 0.1), max('vmax', tr('Maximum collector-emitter voltage'), 'V', 45), max('pmax', tr('Maximum power'), 'W', 0.5)], { words: 'bc547 bjt', models: [['BC547', { beta: 200, imax: 0.1, vmax: 45, pmax: 0.5 }], ['2N2222A', { beta: 150, imax: 0.6, vmax: 40, pmax: 0.5 }], ['BC337', { beta: 250, imax: 0.8, vmax: 45, pmax: 0.625 }], ['BD139', { beta: 100, imax: 1.5, vmax: 80, pmax: 1.25 }], [tr('TIP31C without heatsink'), { beta: 40, imax: 3, vmax: 100, pmax: 2 }], [tr('TIP31C with heatsink'), { beta: 40, imax: 3, vmax: 100, pmax: 40 }], [tr('2N3055 with heatsink'), { beta: 50, imax: 15, vmax: 60, pmax: 115 }]] });
def('pnp', tr('Semiconductors'), tr('PNP transistor'), 'Q', () => [{ x: -2, y: 0, name: 'B' }, { x: 1, y: 2, name: 'C' }, { x: 1, y: -2, name: 'E' }], () => [-2, -2, 1.5, 2], [...bjtProps, max('imax', tr('Maximum current'), 'A', 0.1), max('vmax', tr('Maximum collector-emitter voltage'), 'V', 45), max('pmax', tr('Maximum power'), 'W', 0.5)], { words: 'bc557 bjt', models: [['BC557', { beta: 200, imax: 0.1, vmax: 45, pmax: 0.5 }], ['2N2907A', { beta: 150, imax: 0.6, vmax: 60, pmax: 0.4 }], ['BD140', { beta: 100, imax: 1.5, vmax: 80, pmax: 1.25 }], [tr('TIP32C without heatsink'), { beta: 40, imax: 3, vmax: 100, pmax: 2 }], [tr('TIP32C with heatsink'), { beta: 40, imax: 3, vmax: 100, pmax: 40 }]] });
def('darlington', tr('Semiconductors'), tr('NPN Darlington'), 'Q', bjt, () => [-2, -2, 1.5, 2], [numeric('beta', tr('Gain β'), '', 1000, [100, 10000]), max('imax', tr('Maximum current'), 'A', 5), max('vmax', tr('Maximum collector-emitter voltage'), 'V', 100), max('pmax', tr('Maximum power'), 'W', 2)], { words: 'tip120 tip122', models: [[tr('TIP122 without heatsink'), { beta: 1000, imax: 5, vmax: 100, pmax: 2 }], [tr('TIP122 with heatsink'), { beta: 1000, imax: 5, vmax: 100, pmax: 65 }]] });
const fetProps = [numeric('vth', tr('Threshold voltage'), 'V', 2), numeric('k', 'K (A/V²)', '', 0.02), numeric('lambda', 'Lambda (1/V)', '', 0.01)];
def('nmos', tr('Semiconductors'), tr('N-channel MOSFET'), 'M', () => [{ x: -2, y: 0, name: 'G' }, { x: 1, y: -2, name: 'D' }, { x: 1, y: 2, name: 'S' }], () => [-2, -2, 1.5, 2], [...fetProps, max('imax', tr('Maximum current'), 'A', 5), max('vmax', tr('Maximum drain-source voltage'), 'V', 60), max('vgmax', tr('Maximum gate-source voltage'), 'V', 20), max('pmax', tr('Maximum power'), 'W', 2)], { words: 'irf540 2n7000', models: [['2N7000', { vth: 2.1, k: 0.1, imax: 0.2, vmax: 60, vgmax: 20, pmax: 0.4 }], [tr('IRF540N without heatsink'), { vth: 3, k: 14, imax: 33, vmax: 100, vgmax: 20, pmax: 2 }], [tr('IRF540N with heatsink'), { vth: 3, k: 14, imax: 33, vmax: 100, vgmax: 20, pmax: 130 }], [tr('IRLZ44N without heatsink'), { vth: 1.5, k: 9, imax: 47, vmax: 55, vgmax: 16, pmax: 2 }]] });
def('pmos', tr('Semiconductors'), tr('P-channel MOSFET'), 'M', () => [{ x: -2, y: 0, name: 'G' }, { x: 1, y: 2, name: 'D' }, { x: 1, y: -2, name: 'S' }], () => [-2, -2, 1.5, 2], [...fetProps, max('imax', tr('Maximum current'), 'A', 5), max('vmax', tr('Maximum drain-source voltage'), 'V', 60), max('vgmax', tr('Maximum gate-source voltage'), 'V', 20), max('pmax', tr('Maximum power'), 'W', 2)], { models: [['BS250', { vth: 2, k: 0.1, imax: 0.23, vmax: 45, vgmax: 20, pmax: 0.8 }], [tr('IRF9540N without heatsink'), { vth: 3, k: 1.3, imax: 23, vmax: 100, vgmax: 20, pmax: 2 }]] });

def('opamp', tr('Integrated circuits'), tr('Operational amplifier'), 'U', () => [{ x: -3, y: 1, name: '+' }, { x: -3, y: -1, name: '-' }, { x: 3, y: 0, name: 'S' }], () => [-3, -2, 3, 2], [numeric('vmax', tr('Positive saturation'), 'V', 12), numeric('vmin', tr('Negative saturation'), 'V', -12), numeric('gain', tr('Open-loop gain'), '', 1e5), numeric('gbw', tr('Gain-bandwidth product'), 'Hz', 1e6), numeric('sr', tr('Slew rate'), 'V/µs', 0.5)], { words: tr('lm358 741 opamp comparator') });
def('timer555', tr('Integrated circuits'), tr('555 timer'), 'U', () => [{ x: 0, y: 4, name: 'GND' }, { x: -4, y: 1, name: 'TRIG' }, { x: 4, y: 0, name: 'OUT' }, { x: 2, y: -4, name: 'RST' }, { x: 4, y: 2, name: 'CTRL' }, { x: -4, y: 0, name: 'THR' }, { x: -4, y: -2, name: 'DIS' }, { x: 0, y: -4, name: 'VCC' }], () => [-3, -3, 3, 3], [max('vmax', tr('Maximum supply'), 'V', 16)], { chip: true, words: tr('ne555 oscillator'), models: [['NE555', { vmax: 16 }], ['TLC555 (CMOS)', { vmax: 15 }]] });
def('regulator', tr('Integrated circuits'), tr('Linear regulator'), 'U', () => [{ x: -3, y: 0, name: 'IN' }, { x: 0, y: 2, name: 'GND' }, { x: 3, y: 0, name: 'OUT' }], () => [-2, -1, 2, 1], [numeric('vout', tr('Output'), 'V', 5), numeric('drop', tr('Minimum drop'), 'V', 2), numeric('iq', tr('Quiescent current'), 'A', 5e-3), max('vmax', tr('Maximum input voltage'), 'V', 35), max('imax', tr('Maximum current'), 'A', 1), max('pmax', tr('Maximum power'), 'W', 2)], { show: 'vout', chip: true, words: '7805 lm317', models: [[tr('7805 without heatsink'), { vout: 5, drop: 2, vmax: 35, imax: 1, pmax: 2 }], [tr('7805 with heatsink'), { vout: 5, drop: 2, vmax: 35, imax: 1, pmax: 15 }], [tr('7809 without heatsink'), { vout: 9, drop: 2, vmax: 35, imax: 1, pmax: 2 }], [tr('7812 without heatsink'), { vout: 12, drop: 2, vmax: 35, imax: 1, pmax: 2 }], [tr('AMS1117 3.3 V'), { vout: 3.3, drop: 1.1, vmax: 15, imax: 0.8, pmax: 1.2 }]] });

def('lamp', tr('Outputs'), tr('Lamp'), 'LA', two(), box2, [numeric('v', tr('Rated voltage'), 'V', 12), numeric('w', tr('Power'), 'W', 5), life(1000)], { show: 'w', models: [['12 V 5 W', { v: 12, w: 5 }], ['12 V 21 W', { v: 12, w: 21 }], ['6 V 3 W', { v: 6, w: 3 }], [tr('Torch 2.5 V 0.75 W'), { v: 2.5, w: 0.75 }], ['127 V 60 W', { v: 127, w: 60 }], ['220 V 60 W', { v: 220, w: 60 }]] });
def('motor', tr('Outputs'), tr('DC motor'), 'M', two('+', '-'), box2, [numeric('r', tr('Resistance'), 'Ω', 5), numeric('l', tr('Inductance'), 'H', 1e-3), numeric('ke', tr('Ke constant (V·s/rad)'), '', 0.02), numeric('j', tr('Inertia (kg·m²)'), '', 1e-5), numeric('b', tr('Friction (N·m·s)'), '', 1e-6), numeric('vnom', tr('Rated voltage'), 'V', 12), max('imax', tr('Maximum current'), 'A', 2), life(3000)]);
def('buzzer', tr('Outputs'), 'Buzzer', 'BZ', two('+', '-'), box2, [numeric('r', tr('Resistance'), 'Ω', 100), max('vmax', tr('Maximum voltage'), 'V', 12)], { words: tr('sound beeper') });

def('voltmeter', tr('Measurement'), tr('Voltmeter'), 'VM', two('+', '-'), box2, []);
def('ammeter', tr('Measurement'), tr('Ammeter'), 'AM', two('+', '-'), box2, []);

def('logicin', tr('Logic input and output'), tr('Logic input'), 'I', () => [{ x: 2, y: 0, name: '' }], () => [-1, -1, 1, 1], [{ key: 'on', label: tr('High level'), def: false, kind: 'bool' }], { words: tr('switch bit') });
def('clock', tr('Logic input and output'), 'Clock', 'CK', () => [{ x: 2, y: 0, name: '' }], () => [-1, -1, 1, 1], [numeric('freq', tr('Frequency'), 'Hz', 1), numeric('duty', tr('Duty cycle (%)'), '', 50, [1, 99])], { show: 'freq' });
def('probe', tr('Logic input and output'), tr('Logic probe'), 'S', () => [{ x: -2, y: 0, name: '' }], () => [-1, -1, 1, 1], [], { words: tr('output led bit') });
def('hexdisplay', tr('Logic input and output'), tr('Hexadecimal display'), 'DS', () => word('D', 4).map((name, index) => ({ x: -3, y: index - 1, name })), () => [-2, -2, 2, 3], []);
def('display7', tr('Logic input and output'), tr('7-segment display'), 'DS', () => ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((name, index) => ({ x: -3, y: index - 3, name })), () => [-2, -4, 3, 5], []);

export function gateRows(count: number): number[] {
  const half = Math.floor(count / 2);

  return Array.from({ length: count }, (_, index) => (count % 2 === 1 ? index - half : index < half ? index - half : index - half + 1));
}

const gateCount = (props: Props): number => Math.min(Math.max(Math.round(num(props, 'inputs', 2)), 2), 8);
const gatePins = (props: Props): Pin[] => [...gateRows(gateCount(props)).map((y, index) => ({ x: -3, y, name: String.fromCharCode(65 + index) })), { x: 3, y: 0, name: 'Y' }];
const gateBox = (props: Props): [number, number, number, number] => {
  const half = Math.max(1.5, Math.floor(gateCount(props) / 2) + 0.5);

  return [-2, -half, 2.2, half];
};

for (const [type, label] of [['and', tr('AND')], ['or', tr('OR')], ['nand', tr('NAND')], ['nor', tr('NOR')], ['xor', tr('Exclusive OR (XOR)')], ['xnor', tr('Equality (XNOR)')]]) {
  def(type, tr('Logic gates'), label, 'U', gatePins, gateBox, [numeric('inputs', tr('Inputs'), '', 2), delay], { words: tr('gate {0}', type) });
}

const single = (): Pin[] => [{ x: -3, y: 0, name: 'A' }, { x: 3, y: 0, name: 'Y' }];
def('not', tr('Logic gates'), tr('Inverter (NOT)'), 'U', single, () => [-2, -1.5, 2, 1.5], [delay], { words: 'schmitt 7414' });
def('buffer', tr('Logic gates'), 'Buffer', 'U', single, () => [-2, -1.5, 2, 1.5], [delay]);
def('tristate', tr('Logic gates'), tr('Tri-state buffer'), 'U', () => [{ x: -3, y: 0, name: 'A' }, { x: 0, y: 2, name: 'EN' }, { x: 3, y: 0, name: 'Y' }], () => [-2, -1.5, 2, 2], [delay], { words: 'tri-state' });

const FF = tr('Flip-flops and memory');
chip('dff', FF, tr('D flip-flop'), 'FF', ['D', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('tff', FF, tr('T flip-flop'), 'FF', ['T', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('jkff', FF, tr('JK flip-flop'), 'FF', ['J', 'K', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('srlatch', FF, tr('SR latch'), 'FF', ['S', 'R'], ['Q', 'Q̅']);
chip('register8', FF, tr('8-bit register'), 'RG', [...word('D', 8), 'CLK', 'EN'], word('Q', 8));
chip('shift8', FF, tr('Shift register'), 'SR', ['SER', 'CLK', 'RST'], word('Q', 8));
chip('ram16', FF, 'RAM 16x8', 'RAM', [...word('A', 4), ...word('D', 8), 'CLK', 'WE'], word('Q', 8), [], 3);
chip('rom256', FF, 'ROM 256x8', 'ROM', word('A', 8), word('D', 8), [{ key: 'data', label: tr('Contents (hex)'), def: '00 01 02 03', kind: 'memory' }], 3);

const BL = tr('Logic blocks');
chip('counter4', BL, tr('4-bit counter'), 'CT', ['CLK', 'RST', 'EN'], [...word('Q', 4), 'CO'], [numeric('mod', tr('Counts to (modulo)'), '', 16, [2, 16])]);
chip('decoder3', BL, tr('3-to-8 decoder'), 'DC', ['A0', 'A1', 'A2', 'EN'], word('Y', 8));
chip('mux4', BL, tr('4:1 multiplexer'), 'MX', ['D0', 'D1', 'D2', 'D3', 'S0', 'S1'], ['Y']);
chip('demux4', BL, tr('1:4 demultiplexer'), 'DX', ['D', 'S0', 'S1'], word('Y', 4));
chip('fulladder', BL, tr('Full adder'), 'FA', ['A', 'B', 'Cin'], ['S', 'Cout']);
chip('adder4', BL, tr('4-bit adder'), 'AD', [...word('A', 4), ...word('B', 4), 'Cin'], [...word('S', 4), 'Cout']);
chip('comparator4', BL, tr('4-bit comparator'), 'CP', [...word('A', 4), ...word('B', 4)], ['A>B', 'A=B', 'A<B']);
chip('bcd7seg', BL, tr('7-segment decoder'), 'DC', word('A', 4), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);

export function defaults(type: string): Props {
  return Object.fromEntries(CATALOG[type].props.map((definition) => [definition.key, definition.def]));
}
