import { CATALOG } from '../circuit/catalog';
import { bool, num } from '../engine/types';
import { MM, type Foot, type FootKind, type FootPart, type Pad } from './model';

const WAYS = [8, 14, 16, 18, 20, 24, 28, 40];

const row = (order: number[], pitch = 1): Pad[] => order.map((pin, index) => ({ x: (index - Math.floor((order.length - 1) / 2)) * pitch, y: 0, pin }));

/** Dual in-line package from its physical pins 1 to N: 1 at the top left, then counter-clockwise. */
function dip(pins: Omit<Pad, 'x' | 'y'>[], wide = pins.length >= 28 ? 6 : 3): Foot {
  const rows = pins.length / 2;
  const left = -Math.floor(wide / 2);
  const top = -Math.floor((rows - 1) / 2);
  const pads = pins.map((pin, index) => ({ ...pin, x: index < rows ? left : left + wide, y: index < rows ? top + index : top + pins.length - 1 - index }));

  return { kind: 'dip', pads, body: [left + 0.2, top - 0.75, left + wide - 0.2, top + rows - 0.25], size: pins.length };
}

/** Logic chip: signals on both sides, ground on the last pin of the left and supply on the first of the right. */
function logicChip(left: number[], right: number[]): Foot {
  const need = 2 * (Math.max(left.length, right.length) + 1);
  const ways = WAYS.find((count) => count >= need) ?? need;
  const half = ways / 2;
  const at = (pin: number | undefined): Omit<Pad, 'x' | 'y'> => ({ pin: pin ?? -1 });
  const leftPads = Array.from({ length: half - 1 }, (_, index) => at(left[index]));
  const rightPads = Array.from({ length: half - 1 }, (_, index) => at(right[index]));

  return dip([...leftPads, { pin: -1, tie: 'gnd' }, ...rightPads.reverse(), { pin: -1, tie: 'vcc' }]);
}

const twoLead = (kind: FootKind, span: number, width: number, depth: number, size: number): Foot => {
  const left = -Math.floor(span / 2);
  const mid = left + span / 2;

  return { kind, pads: [{ x: left, y: 0, pin: 0 }, { x: left + span, y: 0, pin: 1 }], body: [mid - width / 2, -depth / 2, mid + width / 2, depth / 2], size };
};

const terminal = (pads: Omit<Pad, 'x' | 'y'>[]): Foot => ({ kind: 'terminal', pads: [{ ...pads[0], x: 0, y: -1 }, { ...pads[1], x: 0, y: 1 }], body: [-1.6, -2, 1.6, 2], size: 2, remote: true });

export const SUPPLY: Foot = terminal([{ pin: -1, tie: 'vcc' }, { pin: -1, tie: 'gnd' }]);

const REMOTE = new Set(['vdc', 'battery', 'vac', 'function', 'idc', 'solar', 'lamp', 'motor', 'voltmeter', 'ammeter', 'ledstrip']);

/** Can diameter and height in mm, by capacitance. */
export function canSize(farads: number): [number, number] {
  const table: [number, number, number][] = [[1.1e-5, 5, 11], [5e-5, 6.3, 11], [2.3e-4, 8, 12], [5e-4, 10, 16], [1.1e-3, 12.5, 20], [2.5e-3, 16, 25], [1e-2, 18, 35]];
  const found = table.find(([top]) => farads <= top);

  return found ? [found[1], found[2]] : [22, 40];
}

/** Real package of a part, or null for what is only a mark on the drawing. */
export function footprint(part: FootPart): Foot | null {
  const { type, props } = part;

  if (type === 'ground' || type === 'label' || type === 'text') {
    return null;
  }

  if (REMOTE.has(type)) {
    return terminal([{ pin: 0 }, { pin: 1 }]);
  }

  const strong = num(props, 'pmax', num(props, 'imax', 0) >= 1 ? 2 : 0.5) > 1;

  switch (type) {
    case 'rail':
      return terminal([{ pin: 0 }, { pin: -1, tie: 'gnd' }]);
    case 'resistor': {
      const watts = num(props, 'pmax', 0.25);

      if (watts >= 5) {
        return twoLead('cement', watts >= 10 ? 20 : 10, (watts >= 10 ? 48 : 22) * MM, 10 * MM, watts);
      }

      return watts >= 1 ? twoLead('axial', 6, 11 * MM, 4.5 * MM, 4.5) : watts >= 0.5 ? twoLead('axial', 5, 9 * MM, 3.2 * MM, 3.2) : watts >= 0.25 ? twoLead('axial', 4, 6.3 * MM, 2.4 * MM, 2.4) : twoLead('axial', 3, 3.6 * MM, 1.8 * MM, 1.8);
    }

    case 'diode':
    case 'schottky':
    case 'zener': {
      const amps = type === 'zener' ? 0 : num(props, 'imax', 1);
      const watts = type === 'zener' ? num(props, 'pmax', 0.5) : 0;

      return amps >= 3 || watts >= 5 ? twoLead('diode', 6, 9 * MM, 5.3 * MM, 5.3) : amps >= 1 || watts >= 1 ? twoLead('diode', 4, 5.2 * MM, 2.7 * MM, 2.7) : twoLead('diode', 3, 4 * MM, 1.9 * MM, 1.9);
    }

    case 'fuse':
      return twoLead('fuse', 9, 20 * MM + 1, 9 * MM, 5);
    case 'capacitor': {
      const farads = num(props, 'c', 1e-6);

      // Above 1 µF a plain capacitor is, in practice, a bipolar electrolytic.
      if (bool(props, 'polar') || (farads > 2e-6 && num(props, 'vmax', 50) < 100)) {
        const [diameter] = canSize(farads);

        return twoLead('electrolytic', diameter <= 6.3 ? 1 : diameter <= 12.5 ? 2 : diameter <= 18 ? 3 : 4, diameter * MM, diameter * MM, diameter);
      }

      return num(props, 'vmax', 50) >= 100 ? twoLead('film', 6, 18 * MM, 7 * MM, 13) : twoLead('disc', 2, (farads > 5e-8 ? 7 : 5) * MM, 3 * MM, farads > 5e-8 ? 7 : 5);
    }

    case 'varistor':
      return twoLead('disc', 3, 14 * MM, 4.5 * MM, 14);
    case 'ntc':
      return twoLead('disc', 2, 5 * MM, 3 * MM, 5);
    case 'ldr':
      return twoLead('led', 1, 5.2 * MM, 5.2 * MM, 5);
    case 'inductor':
      return twoLead('radialcoil', num(props, 'imax', 3) >= 5 ? 4 : 2, (num(props, 'imax', 3) >= 5 ? 16 : 10) * MM, (num(props, 'imax', 3) >= 5 ? 16 : 10) * MM, num(props, 'imax', 3) >= 5 ? 16 : 10);
    case 'potentiometer':
      return { kind: 'pot', pads: row([0, 1, 2], 2).map((pad) => ({ ...pad, y: 3 })), body: [-2.4, -2.4, 2.4, 2.3], size: 9 };
    case 'transformer':
      return { kind: 'transformer', pads: [{ x: -4, y: -3, pin: 0 }, { x: -4, y: 3, pin: 1 }, { x: 4, y: -3, pin: 2 }, { x: 4, y: 3, pin: 3 }], body: [-6, -5, 6, 5], size: 30 };
    case 'switch':
      return { kind: 'slide', pads: row([-1, 0, 1]), body: [-2, -0.9, 2, 0.9], size: 2 };
    case 'spdt':
      return { kind: 'slide', pads: row([1, 0, 2]), body: [-2, -0.9, 2, 0.9], size: 3 };
    case 'logicin':
      return { kind: 'slide', pads: [{ x: -1, y: 0, pin: -1, tie: 'gnd' }, { x: 0, y: 0, pin: 0 }, { x: 1, y: 0, pin: -1, tie: 'vcc' }], body: [-2, -0.9, 2, 0.9], size: 3 };
    case 'button':
      return { kind: 'tact', pads: [{ x: -1, y: -1, pin: 0 }, { x: 2, y: -1, pin: 1 }, { x: -1, y: 1, pin: -1 }, { x: 2, y: 1, pin: -1 }], body: [-0.7, -1.2, 1.7, 1.2], size: 6 };
    case 'relay':
      return { kind: 'relay', pads: [{ x: -2, y: -2, pin: 0 }, { x: -2, y: 2, pin: 1 }, { x: -3, y: 0, pin: 2 }, { x: 3, y: -2, pin: 3 }, { x: 3, y: 2, pin: 4 }], body: [-3.75, -3.05, 3.75, 3.05], size: 19 };
    case 'led':
    case 'ledblink':
    case 'ledbi': {
      const body = String(props.body ?? '5mm');

      return body === 'smd' ? twoLead('smdled', 1, 3.5 * MM, 2.8 * MM, 3) : body === 'power' ? twoLead('powerled', 10, 20 * MM, 20 * MM, 20) : body === 'filament' ? twoLead('filament', 12, 26 * MM, 2 * MM, 26) : twoLead('led', 1, (body === '3mm' ? 3.8 : 5.8) * MM, (body === '3mm' ? 3.8 : 5.8) * MM, body === '3mm' ? 3 : 5);
    }

    case 'phototransistor':
      return twoLead('led', 1, 3.8 * MM, 3.8 * MM, 3);
    case 'probe':
      return { ...twoLead('led', 1, 3.8 * MM, 3.8 * MM, 3), pads: [{ x: 0, y: 0, pin: 0 }, { x: 1, y: 0, pin: -1, tie: 'gnd' }] };
    case 'ledrgb':
      return { kind: 'rgbled', pads: row([0, 3, 1, 2]), body: [-0.65, -1.15, 1.65, 1.15], size: 5 };
    case 'ledbar':
      return { ...dip([...Array.from({ length: 10 }, (_, index) => ({ pin: index })), ...Array.from({ length: 10 }, (_, index) => ({ pin: 19 - index }))]), kind: 'ledbar' };
    case 'npn':
    case 'pnp':
    case 'darlington':
      // B, C, E on the drawing. A small one is C-B-E seen from the flat side, a power one is B-C-E.
      return strong ? to220([0, 1, 2]) : to92([1, 0, 2]);
    case 'nmos':
    case 'pmos':
      return strong ? to220([0, 1, 2]) : to92([2, 0, 1]);
    case 'scr':
      return strong ? to220([1, 0, 2]) : to92([1, 2, 0]);
    case 'triac':
      return strong ? to220([1, 0, 2]) : to92([1, 2, 0]);
    case 'regulator':
      return to220([0, 1, 2]);
    case 'bridge':
      return { kind: 'bridge', pads: row([2, 0, 1, 3], 2), body: [-3, -0.9, 5, 0.9], size: 15 };
    case 'optocoupler':
      return dip([{ pin: 0 }, { pin: 1 }, { pin: 3 }, { pin: 2 }]);
    case 'opamp':
      return dip([{ pin: -1 }, { pin: 1 }, { pin: 0 }, { pin: -1 }, { pin: -1 }, { pin: 2 }, { pin: -1 }, { pin: -1 }]);
    case 'timer555':
      return dip([0, 1, 2, 3, 4, 5, 6, 7].map((pin) => ({ pin })));
    case 'vcvs':
    case 'vccs':
      return dip([{ pin: 2 }, { pin: 3 }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: 1 }, { pin: 0 }]);
    case 'buzzer':
      return twoLead('buzzer', 3, 12 * MM, 12 * MM, 12);
    case 'clock':
      return { kind: 'oscillator', pads: [{ x: -1, y: -1, pin: -1 }, { x: -1, y: 2, pin: -1, tie: 'gnd' }, { x: 2, y: 2, pin: 0 }, { x: 2, y: -1, pin: -1, tie: 'vcc' }], body: [-2, -2, 3, 3], size: 13 };
    case 'hexdisplay':
      return { ...dip([{ pin: 1 }, { pin: 2 }, { pin: 3 }, { pin: 0 }, { pin: -1 }, { pin: -1 }, { pin: -1, tie: 'gnd' }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: -1 }, { pin: -1, tie: 'vcc' }]), kind: 'display' };

    case 'display7': {
      // e d COM c dp along the bottom, g f COM a b along the top.
      const line = (pins: number[], y: number): Pad[] => pins.map((pin, index) => ({ x: index - 2, y, pin, tie: pin < 0 ? 'gnd' : undefined }));

      return { kind: 'display', pads: [...line([4, 3, -1, 2, 7], 3), ...line([6, 5, -1, 0, 1], -3)], body: [-2.45, -3.7, 2.45, 3.7], size: 14 };
    }

    default: {
      const pins = CATALOG[type].pins(props);
      const left = pins.flatMap((pin, index) => (pin.x <= 0 ? [index] : []));
      const right = pins.flatMap((pin, index) => (pin.x > 0 ? [index] : []));

      return logicChip(left, right);
    }
  }
}

function to92(order: number[]): Foot {
  return { kind: 'to92', pads: row(order), body: [-0.95, -0.7, 0.95, 0.8], size: 4.6 };
}

function to220(order: number[]): Foot {
  return { kind: 'to220', pads: row(order), body: [-2, -1.1, 2, 0.75], size: 10 };
}
