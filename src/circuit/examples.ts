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
  wire(...p: number[]): void {
    for (let k = 0; k + 3 < p.length; k += 2) {
      this.doc.wires.push({ id: nextId(this.taken, 'w'), x1: p[k], y1: p[k + 1], x2: p[k + 2], y2: p[k + 3] });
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
    const down = ys.map((_, k) => k).filter((k) => ys[k] < yt[k]);
    const up = ys.map((_, k) => k).filter((k) => ys[k] > yt[k]);
    const column = new Map<number, number>();
    down.forEach((k, i) => column.set(k, xt - 1 - i));
    [...up].reverse().forEach((k, i) => column.set(k, xt - 1 - i));
    ys.forEach((y, k) => {
      if (y === yt[k]) {
        this.wire(xs, y, xt, y);
      } else {
        this.wire(xs, y, column.get(k)!, y, column.get(k)!, yt[k], xt, yt[k]);
      }
    });
  }
}

const V = 1;
const UP = 3;

function led(): CircuitDoc {
  const d = new Draft({ name: tr('LED with a switch'), speed: 1, window: 2 });
  d.add('battery', 0, 4, { v: 9 }, V);
  d.add('switch', 6, 0, { closed: true });
  d.add('resistor', 10, 0, { r: 330 });
  const l = d.add('led', 12, 2, {}, V);
  d.wire(0, 2, 0, 0, 4, 0);
  d.wire(12, 4, 12, 8, 0, 8, 0, 6);
  d.add('ground', 0, 8);
  d.scope('current', l);

  return d.doc;
}

function rc(): CircuitDoc {
  const d = new Draft({ name: tr('RC charge and discharge'), speed: 0.005, window: 0.02 });
  const g = d.add('function', 0, 4, { wave: 'pulse', amp: 5, freq: 100 }, V);
  d.add('resistor', 4, 2, { r: 1000 });
  const c = d.add('capacitor', 8, 4, { c: 1e-6 }, V);
  d.wire(0, 2, 2, 2);
  d.wire(6, 2, 8, 2);
  d.wire(0, 6, 8, 6);
  d.add('ground', 0, 6);
  d.scope('voltage', g);
  d.scope('voltage', c);

  return d.doc;
}

function rectifier(): CircuitDoc {
  const d = new Draft({ name: tr('Bridge rectifier with filter'), speed: 0.02, window: 0.05 });
  const s = d.add('vac', 0, 6, { amp: 17, freq: 60 }, V);

  for (const x of [6, 10]) {
    d.add('diode', x, 4, {}, UP);
    d.add('diode', x, 8, {}, UP);
  }

  d.wire(6, 2, 10, 2, 16, 2, 20, 2);
  d.wire(6, 10, 10, 10, 16, 10, 20, 10);
  d.wire(0, 4, 4, 4, 4, 6, 6, 6);
  d.wire(0, 8, 0, 12, 8, 12, 8, 6, 10, 6);
  d.add('capacitor', 16, 4, { c: 470e-6 }, V);
  d.wire(16, 6, 16, 10);
  const r = d.add('resistor', 20, 4, { r: 220, pmax: 2 }, V);
  d.wire(20, 6, 20, 10);
  d.add('ground', 16, 10);
  d.scope('voltage', s);
  d.scope('voltage', r);

  return d.doc;
}

function amplifier(): CircuitDoc {
  const d = new Draft({ name: tr('Common-emitter amplifier'), speed: 0.002, window: 0.004, steady: true });
  const s = d.add('vac', -4, 8, { amp: 0.005, freq: 1000 }, V);
  d.add('resistor', 4, 2, { r: 47e3 }, V);
  d.add('resistor', 4, 8, { r: 10e3 }, V);
  d.add('npn', 9, 5);
  d.add('resistor', 10, 1, { r: 3300 }, V);
  d.add('resistor', 10, 9, { r: 1000 }, V);
  d.add('capacitor', 15, 9, { c: 1e-4 }, V);
  d.add('capacitor', 1, 5, { c: 1e-6 });
  d.add('capacitor', 18, 3, { c: 1e-6 });
  const load = d.add('resistor', 20, 5, { r: 1e5 }, V);
  d.add('rail', 7, -1, { v: 12 });
  d.add('ground', 10, 11);
  d.wire(4, 4, 4, 6);
  d.wire(4, 5, 7, 5);
  d.wire(4, 0, 4, -1, 10, -1);
  d.wire(10, 7, 15, 7);
  d.wire(-4, 10, -4, 11, 20, 11, 20, 7);
  d.wire(4, 10, 4, 11);
  d.wire(3, 5, 4, 5);
  d.wire(-4, 6, -4, 5, -1, 5);
  d.wire(10, 3, 16, 3);
  d.scope('voltage', s);
  d.scope('voltage', load);

  return d.doc;
}

function inverting(): CircuitDoc {
  const d = new Draft({ name: tr('Inverting op-amp (gain -10)'), speed: 0.002, window: 0.004 });
  const s = d.add('vac', -1, 7, { amp: 0.5, freq: 1000 }, V);
  d.add('resistor', 1, 4, { r: 1000 });
  d.add('resistor', 8, 1, { r: 10000 });
  d.add('opamp', 8, 5);
  d.add('ground', 5, 8);
  d.add('ground', -1, 9);
  d.wire(5, 6, 5, 8);
  d.wire(3, 4, 5, 4);
  d.wire(4, 4, 4, 1, 6, 1);
  d.wire(10, 1, 12, 1, 12, 5, 11, 5);
  d.wire(-1, 5, -1, 4);
  d.scope('voltage', s);
  d.point(11, 5);

  return d.doc;
}

function astable(): CircuitDoc {
  const d = new Draft({ name: tr('Blinker with a 555'), speed: 1, window: 3 });
  d.add('battery', -5, 8, { v: 9 }, V);
  d.add('timer555', 10, 10);
  d.add('resistor', 1, 6, { r: 1e4 }, V);
  d.add('resistor', 1, 10, { r: 47e3 }, V);
  const c = d.add('capacitor', 1, 14, { c: 1e-5 }, V);
  d.add('capacitor', 14, 14, { c: 1e-8 }, V);
  d.add('resistor', 16, 10, { r: 470 });
  const l = d.add('led', 18, 12, { color: 'green' }, V);
  d.wire(-5, 6, -5, 4, 12, 4, 12, 6);
  d.wire(10, 6, 10, 4);
  d.wire(1, 8, 6, 8);
  d.wire(1, 12, 5, 12, 5, 11, 6, 11);
  d.wire(5, 11, 5, 10, 6, 10);
  d.wire(-5, 10, -5, 16, 18, 16, 18, 14);
  d.wire(10, 14, 10, 16);
  d.add('ground', -5, 16);
  d.scope('voltage', c);
  d.scope('current', l);

  return d.doc;
}

function buck(): CircuitDoc {
  const d = new Draft({ name: tr('Buck converter 12 V to 5 V'), speed: 2e-4, window: 4e-4 });
  d.add('vdc', 0, 4, { v: 12 }, V);
  d.add('nmos', 5, 1, { k: 5, vth: 2 }, 1, true);
  d.add('function', 7, -1, { wave: 'pulse', amp: 10, freq: 5e4, duty: 45 });
  d.add('schottky', 9, 4, {}, UP);
  const l = d.add('inductor', 13, 2, { l: 1e-4 });
  d.add('capacitor', 15, 4, { c: 4.7e-5 }, V);
  const r = d.add('resistor', 19, 4, { r: 5, pmax: 10 }, V);
  d.wire(0, 2, 3, 2);
  d.wire(9, -1, 9, 2);
  d.wire(7, 2, 11, 2);
  d.wire(15, 2, 19, 2);
  d.wire(0, 6, 19, 6);
  d.add('ground', 0, 6);
  d.scope('current', l);
  d.scope('voltage', r);

  return d.doc;
}

function motor(): CircuitDoc {
  const d = new Draft({ name: tr('DC motor with PWM'), speed: 0.05, window: 0.02 });
  d.add('rail', 8, 0, { v: 12 });
  const m = d.add('motor', 8, 2, {}, V);
  d.add('schottky', 11, 2, {}, UP);
  d.add('nmos', 7, 6, { k: 2 });
  d.add('resistor', 2, 6, { r: 100 });
  const g = d.add('function', 0, 9, { wave: 'pulse', amp: 10, freq: 500, duty: 60 }, V);
  d.wire(8, 0, 11, 0);
  d.wire(8, 4, 11, 4);
  d.wire(4, 6, 5, 6);
  d.wire(0, 6, 0, 7);
  d.add('ground', 8, 8);
  d.add('ground', 0, 11);
  d.scope('voltage', g);
  d.scope('current', m);

  return d.doc;
}

function resonance(): CircuitDoc {
  const d = new Draft({ name: tr('RLC filter (open the Bode)'), speed: 5e-4, window: 1e-3 });
  const s = d.add('vac', 0, 4, { amp: 1, freq: 15915 }, V);
  d.add('resistor', 4, 2, { r: 20 });
  d.add('inductor', 8, 2, { l: 1e-3 });
  const c = d.add('capacitor', 10, 4, { c: 1e-7 }, V);
  d.wire(0, 2, 2, 2);
  d.wire(0, 6, 10, 6);
  d.add('ground', 0, 6);
  d.scope('voltage', s);
  d.scope('voltage', c);

  return d.doc;
}

function threeWay(): CircuitDoc {
  const d = new Draft({ name: tr('Lamp with two three-way switches'), speed: 0.02, window: 0.05 });
  d.add('vac', 0, 4, { amp: 180, freq: 60 }, V);
  d.add('spdt', 4, 2);
  d.add('spdt', 12, 2, {}, 2, true);
  const l = d.add('lamp', 14, 4, { v: 127, w: 60 }, V);
  d.wire(0, 2, 2, 2);
  d.wire(6, 1, 10, 1);
  d.wire(6, 3, 10, 3);
  d.wire(0, 6, 14, 6);
  d.add('ground', 0, 6);
  d.scope('current', l);

  return d.doc;
}

function adder(): CircuitDoc {
  const d = new Draft({ name: tr('4-bit adder'), speed: 1 });
  const on = [1, 0, 1, 0, 1, 1, 0, 0, 0];
  const names = ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'CIN'];
  on.forEach((v, k) => d.add('logicin', -6, 2 * k - 2, { on: v === 1 }, 0, false, names[k]));
  d.add('adder4', 8, 6);
  d.fan(-4, on.map((_, k) => 2 * k - 2), 5, on.map((_, k) => 2 + k));
  d.add('hexdisplay', 17, 3);

  for (let k = 0; k < 4; k += 1) {
    d.wire(11, 2 + k, 14, 2 + k);
  }

  d.wire(11, 6, 12, 6, 12, 8, 14, 8);
  d.add('probe', 16, 8, {}, 0, false, 'COUT');

  return d.doc;
}

function counter(): CircuitDoc {
  const d = new Draft({ name: tr('Decade counter with display'), speed: 1 });
  d.add('clock', 1, 2, { freq: 2 });
  d.add('logicin', 1, 5, { on: true }, 0, false, 'EN');
  d.add('logicin', 1, 8, {}, 0, false, 'RST');
  d.add('counter4', 8, 4, { mod: 10 });
  d.add('bcd7seg', 17, 5);
  d.add('display7', 26, 5);
  d.wire(3, 2, 5, 2);
  d.wire(3, 5, 3, 4, 5, 4);
  d.wire(3, 8, 4, 8, 4, 3, 5, 3);

  for (let k = 0; k < 4; k += 1) {
    d.wire(11, 2 + k, 14, 2 + k);
  }

  for (let k = 0; k < 7; k += 1) {
    d.wire(20, 2 + k, 23, 2 + k);
  }

  return d.doc;
}

function ladder(): CircuitDoc {
  const d = new Draft({ name: tr('R-2R D/A converter with counter'), speed: 0.005, window: 0.04 });
  d.add('clock', 1, 2, { freq: 1000 });
  d.add('logicin', 1, 5, { on: true }, 0, false, 'EN');
  d.add('logicin', 1, 8, {}, 0, false, 'RST');
  d.add('counter4', 8, 4);
  d.wire(3, 2, 5, 2);
  d.wire(3, 5, 3, 4, 5, 4);
  d.wire(3, 8, 4, 8, 4, 3, 5, 3);

  for (let k = 0; k < 4; k += 1) {
    const x = 16 + 4 * k;
    d.wire(11, 2 + k, x, 2 + k, x, 9);
    d.add('resistor', x, 11, { r: 2e4 }, V);

    if (k < 3) {
      d.add('resistor', x + 2, 13, { r: 1e4 });
    }
  }

  d.add('resistor', 16, 15, { r: 2e4 }, V);
  d.add('ground', 16, 17);
  d.wire(28, 13, 31, 13);
  d.label(tr('OUTPUT'), 31, 13);
  d.point(28, 13);

  return d.doc;
}

function bigAdder(bits: number): CircuitDoc {
  const d = new Draft({ name: tr('{0}-bit adder in logic gates', bits), speed: 1 });
  d.label('C0', -14, -6);
  d.add('logicin', -16, -6, {}, 0, false, 'CIN');

  for (let k = 0; k < bits; k += 1) {
    // Blocks of 16 bits side by side; labels carry the signals between them.
    const y = 12 * (k % 16);
    const dx = 62 * Math.floor(k / 16);
    d.add('logicin', dx - 16, y, { on: k % 2 === 0 }, 0, false, `A${k}`);
    d.add('logicin', dx - 16, y + 5, { on: k % 3 === 0 }, 0, false, `B${k}`);
    d.label(`A${k}`, dx - 14, y);
    d.label(`B${k}`, dx - 14, y + 5);
    const gates: [string, number, number, string, string, string][] = [
      ['xor', dx, y, `A${k}`, `B${k}`, `X${k}`],
      ['xor', dx + 14, y, `X${k}`, `C${k}`, ''],
      ['and', dx, y + 5, `A${k}`, `B${k}`, `G${k}`],
      ['and', dx + 14, y + 5, `X${k}`, `C${k}`, `P${k}`],
      ['or', dx + 28, y + 5, `G${k}`, `P${k}`, `C${k + 1}`],
    ];

    for (const [type, x, cy, a, b, out] of gates) {
      d.add(type, x, cy);
      d.label(a, x - 3, cy - 1, true);
      d.label(b, x - 3, cy + 1, true);

      if (out) {
        d.label(out, x + 3, cy);
      }
    }

    d.add('probe', dx + 19, y, {}, 0, false, `S${k}`);
  }

  const right = 62 * Math.floor((bits - 1) / 16);
  const bottom = 12 * ((bits - 1) % 16) + 5;
  d.label(`C${bits}`, right + 40, bottom, true);
  d.add('probe', right + 42, bottom, {}, 0, false, 'COUT');

  return d.doc;
}

function mesh(side: number): CircuitDoc {
  const d = new Draft({ name: tr('RC mesh {0}x{1}', side, side), speed: 0.002, window: 0.05 });
  const step = 6;
  const s = d.add('function', -4, 2, { wave: 'square', amp: 10, freq: 50 }, V);
  d.wire(-4, 0, 0, 0);
  d.add('ground', -4, 4);

  for (let r = 0; r < side; r += 1) {
    for (let c = 0; c < side; c += 1) {
      const x = c * step;
      const y = r * step;

      if (c + 1 < side) {
        d.add('resistor', x + 2, y, { r: 100 });
        d.wire(x + 4, y, x + 6, y);
      }

      if (r + 1 < side) {
        d.add('resistor', x, y + 2, { r: 100 }, V);
        d.wire(x, y + 4, x, y + 6);
      }

      if ((r + c) % 2 === 1) {
        d.wire(x, y, x + 1, y + 1);
        d.add('capacitor', x + 3, y + 1, { c: 1e-7 });
        d.add('ground', x + 5, y + 1);
      }
    }
  }

  d.scope('voltage', s);
  d.point((side - 1) * step, (side - 1) * step);

  return d.doc;
}

/** Several cells side by side, each one closed on its own. */
function ledZoo(): CircuitDoc {
  const d = new Draft({ name: tr('Types of LED'), speed: 1, window: 2 });
  const names = [tr('Red 5 mm'), tr('Green 5 mm'), tr('Blue 5 mm'), tr('White 5 mm high brightness'), tr('Ultraviolet 5 mm'), tr('SMD 2835 white 0.2 W'), tr('Power 1 W white')];
  names.forEach((name, k) => {
    const props = CATALOG.led.models!.find((m) => m[0] === name)![1];
    const r = (9 - Number(props.vf)) / Number(props.inom);
    d.add('resistor', 4 + 5 * k, 2, { r: Math.round(r), pmax: 5 }, V);
    d.add('led', 4 + 5 * k, 6, props, V);
  });
  d.wire(-2, 0, 44, 0);
  d.wire(-2, 8, 44, 8);
  d.add('battery', -2, 4, { v: 9, rs: 0.05, imax: 5, mah: 7000 }, V);
  d.wire(-2, 0, -2, 2);
  d.wire(-2, 6, -2, 8);
  d.add('resistor', 39, 2, { r: 300, pmax: 1 }, V);
  d.add('ledblink', 39, 6, {}, V);
  d.add('ledstrip', 44, 4, { v: 9 }, V);
  d.wire(44, 0, 44, 2);
  d.wire(44, 6, 44, 8);
  d.add('ground', -2, 8);

  return d.doc;
}

function burnLed(): CircuitDoc {
  const d = new Draft({ name: tr('LED without a resistor'), speed: 1, window: 2 });
  d.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, V);
  d.wire(0, 2, 0, 0, 12, 0);
  d.wire(0, 6, 0, 8, 20, 8);
  d.add('switch', 6, 2, { closed: false }, V);
  const a = d.add('led', 6, 6, {}, V);
  d.add('switch', 12, 2, { closed: true }, V);
  d.add('resistor', 16, 4, { r: 330 });
  d.wire(12, 4, 14, 4);
  d.wire(18, 4, 20, 4);
  d.add('led', 20, 6, {}, V);
  d.add('ground', 0, 8);
  d.add('text', 2, -2, { text: tr('Close S1: the LED without a resistor burns. The other one survives.') });
  d.scope('current', a);

  return d.doc;
}

function reversedCap(): CircuitDoc {
  const d = new Draft({ name: tr('Reversed electrolytic'), speed: 1, window: 5 });
  d.add('vdc', 0, 4, { v: 12 }, V);
  d.add('switch', 4, 0, { closed: false });
  d.add('resistor', 8, 0, { r: 47, pmax: 5 });
  d.wire(0, 2, 0, 0, 2, 0);
  d.wire(10, 0, 12, 0, 12, 2);
  const c = d.add('capacitor', 12, 4, { c: 1e-4, polar: true, vmax: 16 }, UP);
  d.wire(12, 6, 12, 8, 0, 8, 0, 6);
  d.add('ground', 0, 8);
  d.add('text', -1, -2, { text: tr('The capacitor\'s + is on the negative side. Close S1.') });
  d.scope('voltage', c);

  return d.doc;
}

function flyback(): CircuitDoc {
  const d = new Draft({ name: tr('Coil without a diode'), speed: 0.05, window: 0.1 });
  d.add('rail', 8, 0, { v: 12 });
  d.add('inductor', 8, 2, { l: 0.1, rs: 150 }, V);
  d.add('npn', 7, 6, {});
  d.add('resistor', 2, 6, { r: 2200 });
  d.wire(4, 6, 5, 6);
  d.add('function', 0, 9, { wave: 'pulse', amp: 5, freq: 20, duty: 50 }, V);
  d.wire(0, 6, 0, 7);
  d.add('switch', 13, 0, { closed: true });
  d.add('diode', 15, 2, {}, UP);
  d.wire(8, 0, 11, 0);
  d.wire(8, 4, 15, 4);
  d.add('ground', 8, 8);
  d.add('ground', 0, 11);
  d.add('text', 1, -3, { text: tr('Open S1 to remove the diode: the coil\'s spike punches through the transistor.') });
  d.point(8, 4);

  return d.doc;
}

function drain(): CircuitDoc {
  const d = new Draft({ name: tr('Battery discharging'), speed: 1, window: 10, aging: 0.25 });
  const b = d.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, V);
  d.wire(0, 2, 0, 0, 14, 0, 14, 2);
  d.wire(0, 6, 0, 8, 14, 8, 14, 6);
  d.add('lamp', 14, 4, { v: 9, w: 0.7 }, V);
  d.add('resistor', 8, 2, { r: 330 }, V);
  d.add('led', 8, 6, {}, V);
  d.add('ground', 0, 8);
  d.add('text', 0, -2, { text: tr('Each second on the screen is worth 15 minutes of use.') });
  d.scope('voltage', b);
  d.scope('current', b);

  return d.doc;
}

function discharge(): CircuitDoc {
  const d = new Draft({ name: tr('Capacitor lighting an LED in real time'), speed: 1, window: 10 });
  d.add('battery', 0, 4, { v: 9, rs: 1.5, mah: 500, imax: 1 }, V);
  d.wire(0, 2, 0, 0, 2, 0);
  d.add('resistor', 4, 0, { r: 100, pmax: 1 });
  d.wire(6, 0, 7, 0);
  d.add('spdt', 9, 0, { closed: false }, 2);
  d.wire(7, 0, 7, 1);
  d.wire(7, -1, 5, -1, 5, -3, 17, -3, 17, 0);
  d.wire(11, 0, 13, 0, 13, 2);
  const c = d.add('capacitor', 13, 4, { c: 0.01, polar: true, vmax: 16 }, V);
  d.add('resistor', 17, 2, { r: 470 }, V);
  const l = d.add('led', 17, 6, {}, V);
  d.wire(0, 6, 0, 8, 17, 8);
  d.wire(13, 6, 13, 8);
  d.add('ground', 0, 8);
  d.scope('voltage', c);
  d.scope('current', l);

  return d.doc;
}

function dimmer(): CircuitDoc {
  const d = new Draft({ name: tr('Dimmer with TRIAC'), speed: 0.05, window: 0.05 });
  d.add('vac', 0, 6, { amp: 180, freq: 60 }, V);
  d.wire(0, 4, 0, 0, 4, 0);
  const l = d.add('lamp', 6, 0, { v: 127, w: 60 });
  d.wire(8, 0, 16, 0, 16, 4);
  d.add('potentiometer', 10, 2, { r: 2e5, pos: 0.3 }, V);
  d.wire(8, 2, 8, 4, 10, 4);
  d.add('triac', 16, 6, { igt: 1e-3, ih: 5e-3 }, V);
  d.wire(10, 4, 10, 7);
  d.add('resistor', 12, 7, { r: 4700, pmax: 1 });
  d.wire(16, 8, 16, 12, 0, 12, 0, 8);
  d.add('ground', 0, 12);
  d.scope('voltage', l);

  return d.doc;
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
