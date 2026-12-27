import { tr } from '../i18n';
import type { Props } from '../engine/types';
import { CATALOG, defaults } from './catalog';
import { emptyCircuit, nextId, type CircuitDoc, type ScopeSpec } from './document';

class Draft {
  private taken = new Set<string>();
  readonly doc: CircuitDoc;

  constructor(settings: Partial<CircuitDoc>) {
    this.doc = { ...emptyCircuit(), ...settings };
  }

  add(type: string, x: number, y: number, props: Props = {}, rot = 0, flip = false, id = ''): string {
    const name = id || nextId(this.taken, CATALOG[type].prefix);
    this.taken.add(name);
    this.doc.parts.push({ id: name, type, x, y, rot, flip, props: { ...defaults(type), ...props } });

    return name;
  }

  /** Polyline: x, y, x, y... */
  wire(...path: number[]): void {
    for (let index = 0; index + 3 < path.length; index += 2) {
      this.doc.wires.push({ id: nextId(this.taken, 'w'), x1: path[index], y1: path[index + 1], x2: path[index + 2], y2: path[index + 3] });
    }
  }

  label(name: string, x: number, y: number, left = false): void {
    this.add('label', x, y, { name }, left ? 2 : 0);
  }

  scope(kind: ScopeSpec['kind'], part: string): void {
    this.doc.scopes.push({ id: `s${this.doc.scopes.length + 1}`, kind, part });
  }

  point(x: number, y: number): void {
    this.doc.scopes.push({ id: `s${this.doc.scopes.length + 1}`, kind: 'point', x, y });
  }

  /** Joins two columns of pins at different heights without overlapping any run. */
  fan(xs: number, ys: number[], xt: number, yt: number[]): void {
    const down = ys.map((_, index) => index).filter((row) => ys[row] < yt[row]);
    const up = ys.map((_, index) => index).filter((row) => ys[row] > yt[row]);
    const column = new Map<number, number>();
    down.forEach((row, index) => column.set(row, xt - 1 - index));
    [...up].reverse().forEach((row, index) => column.set(row, xt - 1 - index));
    ys.forEach((y, index) => {
      if (y === yt[index]) {
        this.wire(xs, y, xt, y);
      } else {
        this.wire(xs, y, column.get(index)!, y, column.get(index)!, yt[index], xt, yt[index]);
      }
    });
  }
}

const UPRIGHT = 1;
const UP = 3;

function led(): CircuitDoc {
  const draft = new Draft({ name: tr('LED with a switch'), speed: 1, window: 2 });
  draft.add('battery', 0, 4, { v: 9 }, UPRIGHT);
  draft.add('switch', 6, 0, { closed: true });
  draft.add('resistor', 10, 0, { r: 330 });
  const light = draft.add('led', 12, 2, {}, UPRIGHT);
  draft.wire(0, 2, 0, 0, 4, 0);
  draft.wire(12, 4, 12, 8, 0, 8, 0, 6);
  draft.add('ground', 0, 8);
  draft.scope('current', light);

  return draft.doc;
}

function rc(): CircuitDoc {
  const draft = new Draft({ name: tr('RC charge and discharge'), speed: 0.005, window: 0.02 });
  const generator = draft.add('function', 0, 4, { wave: 'pulse', amp: 5, freq: 100 }, UPRIGHT);
  draft.add('resistor', 4, 2, { r: 1000 });
  const capacitor = draft.add('capacitor', 8, 4, { c: 1e-6 }, UPRIGHT);
  draft.wire(0, 2, 2, 2);
  draft.wire(6, 2, 8, 2);
  draft.wire(0, 6, 8, 6);
  draft.add('ground', 0, 6);
  draft.scope('voltage', generator);
  draft.scope('voltage', capacitor);

  return draft.doc;
}

function rectifier(): CircuitDoc {
  const draft = new Draft({ name: tr('Bridge rectifier with filter'), speed: 0.02, window: 0.05 });
  const source = draft.add('vac', 0, 6, { amp: 17, freq: 60 }, UPRIGHT);

  for (const x of [6, 10]) {
    draft.add('diode', x, 4, {}, UP);
    draft.add('diode', x, 8, {}, UP);
  }

  draft.wire(6, 2, 10, 2, 16, 2, 20, 2);
  draft.wire(6, 10, 10, 10, 16, 10, 20, 10);
  draft.wire(0, 4, 4, 4, 4, 6, 6, 6);
  draft.wire(0, 8, 0, 12, 8, 12, 8, 6, 10, 6);
  draft.add('capacitor', 16, 4, { c: 470e-6 }, UPRIGHT);
  draft.wire(16, 6, 16, 10);
  const resistor = draft.add('resistor', 20, 4, { r: 220, pmax: 2 }, UPRIGHT);
  draft.wire(20, 6, 20, 10);
  draft.add('ground', 16, 10);
  draft.scope('voltage', source);
  draft.scope('voltage', resistor);

  return draft.doc;
}

function amplifier(): CircuitDoc {
  const draft = new Draft({ name: tr('Common-emitter amplifier'), speed: 0.002, window: 0.004, steady: true });
  const source = draft.add('vac', -4, 8, { amp: 0.005, freq: 1000 }, UPRIGHT);
  draft.add('resistor', 4, 2, { r: 47e3 }, UPRIGHT);
  draft.add('resistor', 4, 8, { r: 10e3 }, UPRIGHT);
  draft.add('npn', 9, 5);
  draft.add('resistor', 10, 1, { r: 3300 }, UPRIGHT);
  draft.add('resistor', 10, 9, { r: 1000 }, UPRIGHT);
  draft.add('capacitor', 15, 9, { c: 1e-4 }, UPRIGHT);
  draft.add('capacitor', 1, 5, { c: 1e-6 });
  draft.add('capacitor', 18, 3, { c: 1e-6 });
  const load = draft.add('resistor', 20, 5, { r: 1e5 }, UPRIGHT);
  draft.add('rail', 7, -1, { v: 12 });
  draft.add('ground', 10, 11);
  draft.wire(4, 4, 4, 6);
  draft.wire(4, 5, 7, 5);
  draft.wire(4, 0, 4, -1, 10, -1);
  draft.wire(10, 7, 15, 7);
  draft.wire(-4, 10, -4, 11, 20, 11, 20, 7);
  draft.wire(4, 10, 4, 11);
  draft.wire(3, 5, 4, 5);
  draft.wire(-4, 6, -4, 5, -1, 5);
  draft.wire(10, 3, 16, 3);
  draft.scope('voltage', source);
  draft.scope('voltage', load);

  return draft.doc;
}

function inverting(): CircuitDoc {
  const draft = new Draft({ name: tr('Inverting op-amp (gain -10)'), speed: 0.002, window: 0.004 });
  const source = draft.add('vac', -1, 7, { amp: 0.5, freq: 1000 }, UPRIGHT);
  draft.add('resistor', 1, 4, { r: 1000 });
  draft.add('resistor', 8, 1, { r: 10000 });
  draft.add('opamp', 8, 5);
  draft.add('ground', 5, 8);
  draft.add('ground', -1, 9);
  draft.wire(5, 6, 5, 8);
  draft.wire(3, 4, 5, 4);
  draft.wire(4, 4, 4, 1, 6, 1);
  draft.wire(10, 1, 12, 1, 12, 5, 11, 5);
  draft.wire(-1, 5, -1, 4);
  draft.scope('voltage', source);
  draft.point(11, 5);

  return draft.doc;
}

function astable(): CircuitDoc {
  const draft = new Draft({ name: tr('Blinker with a 555'), speed: 1, window: 3 });
  draft.add('battery', -5, 8, { v: 9 }, UPRIGHT);
  draft.add('timer555', 10, 10);
  draft.add('resistor', 1, 6, { r: 1e4 }, UPRIGHT);
  draft.add('resistor', 1, 10, { r: 47e3 }, UPRIGHT);
  const capacitor = draft.add('capacitor', 1, 14, { c: 1e-5 }, UPRIGHT);
  draft.add('capacitor', 14, 14, { c: 1e-8 }, UPRIGHT);
  draft.add('resistor', 16, 10, { r: 470 });
  const light = draft.add('led', 18, 12, { color: 'green' }, UPRIGHT);
  draft.wire(-5, 6, -5, 4, 12, 4, 12, 6);
  draft.wire(10, 6, 10, 4);
  draft.wire(1, 8, 6, 8);
  draft.wire(1, 12, 5, 12, 5, 11, 6, 11);
  draft.wire(5, 11, 5, 10, 6, 10);
  draft.wire(-5, 10, -5, 16, 18, 16, 18, 14);
  draft.wire(10, 14, 10, 16);
  draft.add('ground', -5, 16);
  draft.scope('voltage', capacitor);
  draft.scope('current', light);

  return draft.doc;
}

function buck(): CircuitDoc {
  const draft = new Draft({ name: tr('Buck converter 12 V to 5 V'), speed: 2e-4, window: 4e-4 });
  draft.add('vdc', 0, 4, { v: 12 }, UPRIGHT);
  draft.add('nmos', 5, 1, { k: 5, vth: 2 }, 1, true);
  draft.add('function', 7, -1, { wave: 'pulse', amp: 10, freq: 5e4, duty: 45 });
  draft.add('schottky', 9, 4, {}, UP);
  const inductor = draft.add('inductor', 13, 2, { l: 1e-4 });
  draft.add('capacitor', 15, 4, { c: 4.7e-5 }, UPRIGHT);
  const resistor = draft.add('resistor', 19, 4, { r: 5, pmax: 10 }, UPRIGHT);
  draft.wire(0, 2, 3, 2);
  draft.wire(9, -1, 9, 2);
  draft.wire(7, 2, 11, 2);
  draft.wire(15, 2, 19, 2);
  draft.wire(0, 6, 19, 6);
  draft.add('ground', 0, 6);
  draft.scope('current', inductor);
  draft.scope('voltage', resistor);

  return draft.doc;
}

function motor(): CircuitDoc {
  const draft = new Draft({ name: tr('DC motor with PWM'), speed: 0.05, window: 0.02 });
  draft.add('rail', 8, 0, { v: 12 });
  const machine = draft.add('motor', 8, 2, {}, UPRIGHT);
  draft.add('schottky', 11, 2, {}, UP);
  draft.add('nmos', 7, 6, { k: 2 });
  draft.add('resistor', 2, 6, { r: 100 });
  const generator = draft.add('function', 0, 9, { wave: 'pulse', amp: 10, freq: 500, duty: 60 }, UPRIGHT);
  draft.wire(8, 0, 11, 0);
  draft.wire(8, 4, 11, 4);
  draft.wire(4, 6, 5, 6);
  draft.wire(0, 6, 0, 7);
  draft.add('ground', 8, 8);
  draft.add('ground', 0, 11);
  draft.scope('voltage', generator);
  draft.scope('current', machine);

  return draft.doc;
}

function resonance(): CircuitDoc {
  const draft = new Draft({ name: tr('RLC filter (open the Bode)'), speed: 5e-4, window: 1e-3 });
  const source = draft.add('vac', 0, 4, { amp: 1, freq: 15915 }, UPRIGHT);
  draft.add('resistor', 4, 2, { r: 20 });
  draft.add('inductor', 8, 2, { l: 1e-3 });
  const capacitor = draft.add('capacitor', 10, 4, { c: 1e-7 }, UPRIGHT);
  draft.wire(0, 2, 2, 2);
  draft.wire(0, 6, 10, 6);
  draft.add('ground', 0, 6);
  draft.scope('voltage', source);
  draft.scope('voltage', capacitor);

  return draft.doc;
}

function threeWay(): CircuitDoc {
  const draft = new Draft({ name: tr('Lamp with two three-way switches'), speed: 0.02, window: 0.05 });
  draft.add('vac', 0, 4, { amp: 180, freq: 60 }, UPRIGHT);
  draft.add('spdt', 4, 2);
  draft.add('spdt', 12, 2, {}, 2, true);
  const load = draft.add('lamp', 14, 4, { v: 127, w: 60 }, UPRIGHT);
  draft.wire(0, 2, 2, 2);
  draft.wire(6, 1, 10, 1);
  draft.wire(6, 3, 10, 3);
  draft.wire(0, 6, 14, 6);
  draft.add('ground', 0, 6);
  draft.scope('current', load);

  return draft.doc;
}

function adder(): CircuitDoc {
  const draft = new Draft({ name: tr('4-bit adder'), speed: 1 });
  const on = [1, 0, 1, 0, 1, 1, 0, 0, 0];
  const names = ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'CIN'];
  on.forEach((level, index) => draft.add('logicin', -6, 2 * index - 2, { on: level === 1 }, 0, false, names[index]));
  draft.add('adder4', 8, 6);
  draft.fan(-4, on.map((_, index) => 2 * index - 2), 5, on.map((_, index) => 2 + index));
  draft.add('hexdisplay', 17, 3);

  for (let index = 0; index < 4; index += 1) {
    draft.wire(11, 2 + index, 14, 2 + index);
  }

  draft.wire(11, 6, 12, 6, 12, 8, 14, 8);
  draft.add('probe', 16, 8, {}, 0, false, 'COUT');

  return draft.doc;
}

function counter(): CircuitDoc {
  const draft = new Draft({ name: tr('Decade counter with display'), speed: 1 });
  draft.add('clock', 1, 2, { freq: 2 });
  draft.add('logicin', 1, 5, { on: true }, 0, false, 'EN');
  draft.add('logicin', 1, 8, {}, 0, false, 'RST');
  draft.add('counter4', 8, 4, { mod: 10 });
  draft.add('bcd7seg', 17, 5);
  draft.add('display7', 26, 5);
  draft.wire(3, 2, 5, 2);
  draft.wire(3, 5, 3, 4, 5, 4);
  draft.wire(3, 8, 4, 8, 4, 3, 5, 3);

  for (let index = 0; index < 4; index += 1) {
    draft.wire(11, 2 + index, 14, 2 + index);
  }

  for (let index = 0; index < 7; index += 1) {
    draft.wire(20, 2 + index, 23, 2 + index);
  }

  return draft.doc;
}

function ladder(): CircuitDoc {
  const draft = new Draft({ name: tr('R-2R D/A converter with counter'), speed: 0.005, window: 0.04 });
  draft.add('clock', 1, 2, { freq: 1000 });
  draft.add('logicin', 1, 5, { on: true }, 0, false, 'EN');
  draft.add('logicin', 1, 8, {}, 0, false, 'RST');
  draft.add('counter4', 8, 4);
  draft.wire(3, 2, 5, 2);
  draft.wire(3, 5, 3, 4, 5, 4);
  draft.wire(3, 8, 4, 8, 4, 3, 5, 3);

  for (let index = 0; index < 4; index += 1) {
    const x = 16 + 4 * index;
    draft.wire(11, 2 + index, x, 2 + index, x, 9);
    draft.add('resistor', x, 11, { r: 2e4 }, UPRIGHT);

    if (index < 3) {
      draft.add('resistor', x + 2, 13, { r: 1e4 });
    }
  }

  draft.add('resistor', 16, 15, { r: 2e4 }, UPRIGHT);
  draft.add('ground', 16, 17);
  draft.wire(28, 13, 31, 13);
  draft.label(tr('OUTPUT'), 31, 13);
  draft.point(28, 13);

  return draft.doc;
}

function bigAdder(bits: number): CircuitDoc {
  const draft = new Draft({ name: tr('{0}-bit adder in logic gates', bits), speed: 1 });
  draft.label('C0', -14, -6);
  draft.add('logicin', -16, -6, {}, 0, false, 'CIN');

  for (let index = 0; index < bits; index += 1) {
    // Blocks of 16 bits side by side; labels carry the signals between them.
    const y = 12 * (index % 16);
    const dx = 62 * Math.floor(index / 16);
    draft.add('logicin', dx - 16, y, { on: index % 2 === 0 }, 0, false, `A${index}`);
    draft.add('logicin', dx - 16, y + 5, { on: index % 3 === 0 }, 0, false, `B${index}`);
    draft.label(`A${index}`, dx - 14, y);
    draft.label(`B${index}`, dx - 14, y + 5);
    const gates: [string, number, number, string, string, string][] = [
      ['xor', dx, y, `A${index}`, `B${index}`, `X${index}`],
      ['xor', dx + 14, y, `X${index}`, `C${index}`, ''],
      ['and', dx, y + 5, `A${index}`, `B${index}`, `G${index}`],
      ['and', dx + 14, y + 5, `X${index}`, `C${index}`, `P${index}`],
      ['or', dx + 28, y + 5, `G${index}`, `P${index}`, `C${index + 1}`],
    ];

    for (const [type, x, cy, first, second, out] of gates) {
      draft.add(type, x, cy);
      draft.label(first, x - 3, cy - 1, true);
      draft.label(second, x - 3, cy + 1, true);

      if (out) {
        draft.label(out, x + 3, cy);
      }
    }

    draft.add('probe', dx + 19, y, {}, 0, false, `S${index}`);
  }

  const right = 62 * Math.floor((bits - 1) / 16);
  const bottom = 12 * ((bits - 1) % 16) + 5;
  draft.label(`C${bits}`, right + 40, bottom, true);
  draft.add('probe', right + 42, bottom, {}, 0, false, 'COUT');

  return draft.doc;
}

function mesh(side: number): CircuitDoc {
  const draft = new Draft({ name: tr('RC mesh {0}x{1}', side, side), speed: 0.002, window: 0.05 });
  const step = 6;
  const source = draft.add('function', -4, 2, { wave: 'square', amp: 10, freq: 50 }, UPRIGHT);
  draft.wire(-4, 0, 0, 0);
  draft.add('ground', -4, 4);

  for (let row = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1) {
      const x = column * step;
      const y = row * step;

      if (column + 1 < side) {
        draft.add('resistor', x + 2, y, { r: 100 });
        draft.wire(x + 4, y, x + 6, y);
      }

      if (row + 1 < side) {
        draft.add('resistor', x, y + 2, { r: 100 }, UPRIGHT);
        draft.wire(x, y + 4, x, y + 6);
      }

      if ((row + column) % 2 === 1) {
        draft.wire(x, y, x + 1, y + 1);
        draft.add('capacitor', x + 3, y + 1, { c: 1e-7 });
        draft.add('ground', x + 5, y + 1);
      }
    }
  }

  draft.scope('voltage', source);
  draft.point((side - 1) * step, (side - 1) * step);

  return draft.doc;
}

function ledZoo(): CircuitDoc {
  const draft = new Draft({ name: tr('Types of LED'), speed: 1, window: 2 });
  const names = [tr('Red 5 mm'), tr('Green 5 mm'), tr('Blue 5 mm'), tr('White 5 mm high brightness'), tr('Ultraviolet 5 mm'), tr('SMD 2835 white 0.2 W'), tr('Power 1 W white')];
  names.forEach((name, index) => {
    const props = CATALOG.led.models!.find((model) => model[0] === name)![1];
    const ohms = (9 - Number(props.vf)) / Number(props.inom);
    draft.add('resistor', 4 + 5 * index, 2, { r: Math.round(ohms), pmax: 5 }, UPRIGHT);
    draft.add('led', 4 + 5 * index, 6, props, UPRIGHT);
  });
  draft.wire(-2, 0, 44, 0);
  draft.wire(-2, 8, 44, 8);
  draft.add('battery', -2, 4, { v: 9, rs: 0.05, imax: 5, mah: 7000 }, UPRIGHT);
  draft.wire(-2, 0, -2, 2);
  draft.wire(-2, 6, -2, 8);
  draft.add('resistor', 39, 2, { r: 300, pmax: 1 }, UPRIGHT);
  draft.add('ledblink', 39, 6, {}, UPRIGHT);
  draft.add('ledstrip', 44, 4, { v: 9 }, UPRIGHT);
  draft.wire(44, 0, 44, 2);
  draft.wire(44, 6, 44, 8);
  draft.add('ground', -2, 8);

  return draft.doc;
}

function burnLed(): CircuitDoc {
  const draft = new Draft({ name: tr('LED without a resistor'), speed: 1, window: 2 });
  draft.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, UPRIGHT);
  draft.wire(0, 2, 0, 0, 12, 0);
  draft.wire(0, 6, 0, 8, 20, 8);
  draft.add('switch', 6, 2, { closed: false }, UPRIGHT);
  const light = draft.add('led', 6, 6, {}, UPRIGHT);
  draft.add('switch', 12, 2, { closed: true }, UPRIGHT);
  draft.add('resistor', 16, 4, { r: 330 });
  draft.wire(12, 4, 14, 4);
  draft.wire(18, 4, 20, 4);
  draft.add('led', 20, 6, {}, UPRIGHT);
  draft.add('ground', 0, 8);
  draft.add('text', 2, -2, { text: tr('Close S1: the LED without a resistor burns. The other one survives.') });
  draft.scope('current', light);

  return draft.doc;
}

function reversedCap(): CircuitDoc {
  const draft = new Draft({ name: tr('Reversed electrolytic'), speed: 1, window: 5 });
  draft.add('vdc', 0, 4, { v: 12 }, UPRIGHT);
  draft.add('switch', 4, 0, { closed: false });
  draft.add('resistor', 8, 0, { r: 47, pmax: 5 });
  draft.wire(0, 2, 0, 0, 2, 0);
  draft.wire(10, 0, 12, 0, 12, 2);
  const capacitor = draft.add('capacitor', 12, 4, { c: 1e-4, polar: true, vmax: 16 }, UP);
  draft.wire(12, 6, 12, 8, 0, 8, 0, 6);
  draft.add('ground', 0, 8);
  draft.add('text', -1, -2, { text: tr('The capacitor\'s + is on the negative side. Close S1.') });
  draft.scope('voltage', capacitor);

  return draft.doc;
}

function flyback(): CircuitDoc {
  const draft = new Draft({ name: tr('Coil without a diode'), speed: 0.05, window: 0.1 });
  draft.add('rail', 8, 0, { v: 12 });
  draft.add('inductor', 8, 2, { l: 0.1, rs: 150 }, UPRIGHT);
  draft.add('npn', 7, 6, {});
  draft.add('resistor', 2, 6, { r: 2200 });
  draft.wire(4, 6, 5, 6);
  draft.add('function', 0, 9, { wave: 'pulse', amp: 5, freq: 20, duty: 50 }, UPRIGHT);
  draft.wire(0, 6, 0, 7);
  draft.add('switch', 13, 0, { closed: true });
  draft.add('diode', 15, 2, {}, UP);
  draft.wire(8, 0, 11, 0);
  draft.wire(8, 4, 15, 4);
  draft.add('ground', 8, 8);
  draft.add('ground', 0, 11);
  draft.add('text', 1, -3, { text: tr('Open S1 to remove the diode: the coil\'s spike punches through the transistor.') });
  draft.point(8, 4);

  return draft.doc;
}

function drain(): CircuitDoc {
  const draft = new Draft({ name: tr('Battery discharging'), speed: 1, window: 10, aging: 0.25 });
  const battery = draft.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, UPRIGHT);
  draft.wire(0, 2, 0, 0, 14, 0, 14, 2);
  draft.wire(0, 6, 0, 8, 14, 8, 14, 6);
  draft.add('lamp', 14, 4, { v: 9, w: 0.7 }, UPRIGHT);
  draft.add('resistor', 8, 2, { r: 330 }, UPRIGHT);
  draft.add('led', 8, 6, {}, UPRIGHT);
  draft.add('ground', 0, 8);
  draft.add('text', 0, -2, { text: tr('Each second on the screen is worth 15 minutes of use.') });
  draft.scope('voltage', battery);
  draft.scope('current', battery);

  return draft.doc;
}

function discharge(): CircuitDoc {
  const draft = new Draft({ name: tr('Capacitor lighting an LED in real time'), speed: 1, window: 10 });
  draft.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, UPRIGHT);
  draft.wire(0, 2, 0, 0, 2, 0);
  draft.add('resistor', 4, 0, { r: 100, pmax: 1 });
  draft.wire(6, 0, 7, 0);
  draft.add('spdt', 9, 0, { closed: false }, 2);
  draft.wire(7, 0, 7, 1);
  draft.wire(7, -1, 5, -1, 5, -3, 17, -3, 17, 0);
  draft.wire(11, 0, 13, 0, 13, 2);
  const capacitor = draft.add('capacitor', 13, 4, { c: 0.01, polar: true, vmax: 16 }, UPRIGHT);
  draft.add('resistor', 17, 2, { r: 470 }, UPRIGHT);
  const light = draft.add('led', 17, 6, {}, UPRIGHT);
  draft.wire(0, 6, 0, 8, 17, 8);
  draft.wire(13, 6, 13, 8);
  draft.add('ground', 0, 8);
  draft.scope('voltage', capacitor);
  draft.scope('current', light);

  return draft.doc;
}

function dimmer(): CircuitDoc {
  const draft = new Draft({ name: tr('Dimmer with TRIAC'), speed: 0.05, window: 0.05 });
  draft.add('vac', 0, 6, { amp: 180, freq: 60 }, UPRIGHT);
  draft.wire(0, 4, 0, 0, 4, 0);
  const load = draft.add('lamp', 6, 0, { v: 127, w: 60 });
  draft.wire(8, 0, 16, 0, 16, 4);
  draft.add('potentiometer', 10, 2, { r: 2e5, pos: 0.3 }, UPRIGHT);
  draft.wire(8, 2, 8, 4, 10, 4);
  draft.add('triac', 16, 6, { igt: 1e-3, ih: 5e-3 }, UPRIGHT);
  draft.wire(10, 4, 10, 7);
  draft.add('resistor', 12, 7, { r: 4700, pmax: 1 });
  draft.wire(16, 8, 16, 12, 0, 12, 0, 8);
  draft.add('ground', 0, 12);
  draft.scope('voltage', load);

  return draft.doc;
}

export const EXAMPLES: { group: string; title: string; build: () => CircuitDoc }[] = [
  { group: tr('First steps'), title: tr('LED with a switch'), build: led },
  { group: tr('First steps'), title: tr('RC charge and discharge'), build: rc },
  { group: tr('First steps'), title: tr('Two three-way switches'), build: threeWay },
  { group: tr('Analog'), title: tr('Bridge rectifier'), build: rectifier },
  { group: tr('Analog'), title: tr('Common-emitter amplifier'), build: amplifier },
  { group: tr('Analog'), title: tr('Inverting op-amp'), build: inverting },
  { group: tr('Analog'), title: tr('Blinker with a 555'), build: astable },
  { group: tr('Analog'), title: tr('RLC filter'), build: resonance },
  { group: tr('First steps'), title: tr('Types of LED'), build: ledZoo },
  { group: tr('First steps'), title: tr('Capacitor in real time'), build: discharge },
  { group: tr('Burning and wear'), title: tr('LED without a resistor'), build: burnLed },
  { group: tr('Burning and wear'), title: tr('Reversed electrolytic'), build: reversedCap },
  { group: tr('Burning and wear'), title: tr('Coil without a diode'), build: flyback },
  { group: tr('Burning and wear'), title: tr('Battery discharging'), build: drain },
  { group: tr('Power'), title: tr('Dimmer with TRIAC'), build: dimmer },
  { group: tr('Power'), title: tr('Buck converter'), build: buck },
  { group: tr('Power'), title: tr('DC motor with PWM'), build: motor },
  { group: 'Digital', title: tr('4-bit adder'), build: adder },
  { group: 'Digital', title: tr('Counter with display'), build: counter },
  { group: 'Digital', title: tr('R-2R D/A converter'), build: ladder },
  { group: tr('Large'), title: tr('64-bit adder in gates'), build: () => bigAdder(64) },
  { group: tr('Large'), title: tr('RC mesh 40x40'), build: () => mesh(40) },
];
