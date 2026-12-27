import { tr } from '../i18n';
import { ledJunction } from '../engine/physics';
import { num, type Netlist, type NetPart } from '../engine/types';

const DIGITS = 6;
const LEAST_OHMS = 0.01;
/** Rise and fall of a square wave, as a share of the period. */
const EDGE = 1e-4;
/** SPICE reads a width of zero as "until the end of the run". */
const LEAST_WIDTH = 1e-6;
const SAW_RISE = 0.999;
const TRIANGLE_LOW = 0.25;
const PERCENT = 100;
const TURN = 360;

const short = (value: number): string => Number(value.toPrecision(DIGITS)).toString();
const named = (part: NetPart, letter: string): string => (part.id.toUpperCase().startsWith(letter) ? part.id : `${letter}${part.id}`);

interface Entry {
  part: NetPart;
  nodes: string[];
  value: (key: string, fallback?: number) => number;
}

/** Lines of a part and, when it needs one, its `.model`. */
interface Written {
  lines: string[];
  model?: string;
}

type Writer = (entry: Entry) => Written;

const line = (...words: string[]): Written => ({ lines: [words.join(' ')] });

/** A two-terminal part with its internal resistance in series, through a node of its own. */
function behindResistance({ part, nodes: [first, second], value }: Entry, letter: string, text: string): Written {
  const ohms = value('rs');

  if (ohms <= 0) {
    return line(named(part, letter), first, second, text);
  }

  const inner = `${part.id}_i`;

  return { lines: [`${named(part, letter)} ${inner} ${second} ${text}`, `R${part.id}_s ${first} ${inner} ${short(ohms)}`] };
}

function modelled({ part }: Entry, letter: string, nodes: string[], kind: string, params: string): Written {
  return { lines: [`${named(part, letter)} ${nodes.join(' ')} M_${part.id}`], model: `.model M_${part.id} ${kind}(${params})` };
}

const sine = ({ value }: Entry): string => `DC ${short(value('offset'))} AC 1 SIN(${[value('offset'), value('amp', 5), value('freq', 60), 0, 0, value('phase')].map(short).join(' ')})`;

function waveText(entry: Entry): string {
  const { part, value } = entry;
  const wave = String(part.props.wave ?? 'sine');

  if (wave === 'sine') {
    return sine(entry);
  }

  const [offset, amp, period] = [value('offset'), value('amp', 5), 1 / value('freq', 60)];
  const shift = value('phase') / TURN;
  const pulse = (low: number, start: number, rise: number, fall: number, width: number): string => {
    const delay = -(((start + shift) % 1) + 1) % 1;

    return `PULSE(${[low, offset + amp, delay * period, rise * period, fall * period, width * period, period].map(short).join(' ')})`;
  };

  if (wave === 'square' || wave === 'pulse') {
    return pulse(wave === 'pulse' ? offset : offset - amp, 0, EDGE, EDGE, value('duty', 50) / PERCENT - EDGE);
  }

  const rise = wave === 'saw' ? SAW_RISE : 1 / 2;

  return pulse(offset - amp, wave === 'saw' ? 0 : TRIANGLE_LOW, rise, 1 - rise - LEAST_WIDTH, LEAST_WIDTH);
}

const source: Writer = (entry) => behindResistance(entry, 'V', `DC ${short(entry.value('v'))}`);
const generator: Writer = (entry) => behindResistance(entry, 'V', waveText(entry));
const contact: Writer = ({ part, nodes: [first, second] }) => line(`R${part.id}`, first, second, part.props.closed === true ? '1m' : '1T');
const rectifier: Writer = (entry) => modelled(entry, 'D', entry.nodes, 'D', `IS=${short(entry.value('is'))} N=${short(entry.value('n', 1))} RS=${short(entry.value('rs'))}`);
const bipolar: Writer = (entry) => {
  const [base, collector, emitter] = entry.nodes;

  return modelled(entry, 'Q', [collector, base, emitter], entry.part.type.toUpperCase(), `IS=${short(entry.value('is'))} BF=${short(entry.value('beta'))} VAF=${short(entry.value('va'))}`);
};
const mosfet: Writer = (entry) => {
  const [gate, drain, supply] = entry.nodes;
  const sign = entry.part.type === 'nmos' ? 1 : -1;

  const written = modelled(entry, 'M', [drain, gate, supply, supply], entry.part.type.toUpperCase(), `VTO=${short(sign * entry.value('vth'))} KP=${short(entry.value('k'))} LAMBDA=${short(entry.value('lambda'))}`);

  return { ...written, lines: written.lines.map((text) => `${text} L=1u W=1u`) };
};

const WRITERS: Record<string, Writer> = {
  resistor: ({ part, nodes: [first, second], value }) => line(named(part, 'R'), first, second, short(value('r', 1e3))),
  // Hot resistance: the filament at its rated voltage.
  lamp: ({ part, nodes: [first, second], value }) => line(named(part, 'R'), first, second, short(value('v', 12) ** 2 / value('w', 5))),
  potentiometer: ({ part, nodes: [first, wiper, last], value }) => {
    const [total, position] = [value('r'), value('pos')];

    return { lines: [`R${part.id}a ${first} ${wiper} ${short(Math.max(total * position, LEAST_OHMS))}`, `R${part.id}b ${wiper} ${last} ${short(Math.max(total * (1 - position), LEAST_OHMS))}`] };
  },
  capacitor: ({ part, nodes: [first, second], value }) => line(named(part, 'C'), first, second, short(value('c')), `IC=${short(value('v0'))}`),
  inductor: (entry) => behindResistance(entry, 'L', `${short(entry.value('l'))} IC=${short(entry.value('i0'))}`),
  vdc: source,
  battery: source,
  vac: generator,
  function: generator,
  idc: ({ part, nodes: [first, second], value }) => line(named(part, 'I'), second, first, 'DC', short(value('i'))),
  diode: rectifier,
  schottky: rectifier,
  zener: (entry) => modelled(entry, 'D', entry.nodes, 'D', `IS=${short(entry.value('is'))} BV=${short(entry.value('vz'))} IBV=5m`),
  led: (entry) => {
    const { saturation, emission, series } = ledJunction(entry.part.props);

    return modelled(entry, 'D', entry.nodes, 'D', `IS=${short(saturation)} N=${short(emission)} RS=${short(series)}`);
  },
  npn: bipolar,
  pnp: bipolar,
  nmos: mosfet,
  pmos: mosfet,
  opamp: ({ part, nodes: [plus, minus, out], value }) => line(`B${part.id}`, out, '0', `V=max(${short(value('vmin'))}, min(${short(value('vmax'))}, ${short(value('gain'))}*V(${plus},${minus})))`),
  vcvs: ({ part, nodes, value }) => line(named(part, 'E'), ...nodes, short(value('gain'))),
  vccs: ({ part, nodes: [first, second, ...control], value }) => line(named(part, 'G'), second, first, ...control, short(value('gain'))),
  switch: contact,
  button: contact,
  ammeter: ({ part, nodes: [first, second] }) => line(`V${part.id}`, first, second, '0'),
  voltmeter: ({ part, nodes: [first, second] }) => line(`R${part.id}`, first, second, '10Meg'),
};

/** SPICE3/ngspice netlist. Logic parts and behavioural blocks have no direct equivalent and leave as comments. */
export function toSpice(net: Netlist, title: string): string {
  const written = net.parts.map((part): Written => {
    const nodes = part.nodes.map(String);
    const writer = WRITERS[part.type];

    return writer ? writer({ part, nodes, value: (key, fallback = 0) => num(part.props, key, fallback) }) : { lines: [tr('* {0} ({1}) has no direct equivalent: nodes {2}', part.id, part.type, nodes.join(' '))] };
  });
  const models = written.flatMap((entry) => entry.model ?? []);

  return [`* ${title.replace(/\s+/g, ' ')}`, ...written.flatMap((entry) => entry.lines), ...models, '.tran 10u 20m UIC', '.end', ''].join('\n');
}
