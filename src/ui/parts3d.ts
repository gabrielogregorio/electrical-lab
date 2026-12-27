import { tr } from '../i18n';
import * as THREE from 'three';
import { CATALOG } from '../circuit/catalog';
import type { Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { SEGMENTS } from '../engine/digital';
import { FUSE_OPEN } from '../engine/ratings';
import { bool, num } from '../engine/types';
import { textArt } from './stage3d';
import { LED_COLORS, LETTERS, LEVEL_COLORS, type Live } from './symbols';

export interface Model {
  group: THREE.Group;
  /** Follows the simulation. */
  update: (live: Live | null, now: number) => void;
  height: number;
}

export type Mat = THREE.MeshStandardMaterial;
const LEG = 0.09;

/** Digits, multiplier and tolerance, as painted on the part. */
export function resistorBands(ohms: number): string[] {
  const colors = ['#2b2624', '#7a4a2a', '#d43c2c', '#ef8a2c', '#f0cf3a', '#3c9a52', '#3a66c4', '#8a55b8', '#9aa09c', '#f4f2ec'];

  if (!(ohms > 0)) {
    return [colors[0]];
  }

  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);

  if (digits === 100) {
    digits = 10;
    exp += 1;
  }

  const multiplier = exp >= 0 ? colors[Math.min(exp, 9)] : exp === -1 ? '#c9a24a' : '#c3c8c6';

  return [colors[Math.floor(digits / 10)], colors[digits % 10], multiplier, '#c9a24a'];
}

export class Builder {
  readonly group = new THREE.Group();
  readonly owned: Mat[] = [];
  readonly metal = this.mat('#c6ccc9', { metalness: 0.55, roughness: 0.35 });

  mat(color: string, o: THREE.MeshStandardMaterialParameters = {}): Mat {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });
    this.owned.push(m);

    return m;
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, turn?: [number, number, number]): THREE.Mesh {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);

    if (turn) {
      m.rotation.set(...turn);
    }

    m.castShadow = true;
    m.receiveShadow = true;
    this.group.add(m);

    return m;
  }

  box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    return this.add(new THREE.BoxGeometry(w, h, d), material, x, y, z);
  }

  rod(a: [number, number, number], b: [number, number, number], r: number, material: THREE.Material): void {
    const p = new THREE.Vector3(...a);
    const d = new THREE.Vector3(...b).sub(p);
    const len = d.length();

    if (len > 1e-3) {
      const m = this.add(new THREE.CylinderGeometry(r, r, len, 8), material);
      m.position.copy(p).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    }
  }

  /** Leg from the board at a pin, up and across to the body. */
  leg(x: number, z: number, tx: number, h: number, tz: number): void {
    this.rod([x, 0, z], [x, h, z], LEG, this.metal);
    this.rod([x, h, z], [tx, h, tz], LEG, this.metal);
  }

  text(lines: string[], x: number, y: number, z: number, width: number, color = '#e4ece8', minimum = 0): (l: string[]) => void {
    const art = textArt(lines, color, null, minimum);
    const m = this.add(new THREE.PlaneGeometry(width, width / art.aspect), new THREE.MeshBasicMaterial({ map: art.texture, transparent: true }), x, y, z, [-Math.PI / 2, 0, 0]);
    m.castShadow = false;

    return art.write;
  }
}

/** LED body of the chosen shape; returns the materials that shine. */
function ledBody(b: Builder, color: string, body: string, x = 0, z = 0): Mat {
  const shine = b.mat(color, { transparent: true, opacity: 0.82, roughness: 0.2, emissive: color, emissiveIntensity: 0 });

  if (body === 'smd') {
    b.box(1.3, 0.35, 1, b.mat('#efece2'), x, 0.35, z);
    b.box(0.9, 0.08, 0.7, shine, x, 0.55, z);
  } else if (body === 'power') {
    b.add(new THREE.CylinderGeometry(1.25, 1.25, 0.16, 6), b.mat('#d8dcda', { metalness: 0.4 }), x, 0.2, z);
    b.add(new THREE.CylinderGeometry(0.7, 0.7, 0.3, 24), b.mat('#efece2'), x, 0.42, z);
    b.add(new THREE.SphereGeometry(0.52, 24, 12, 0, 7, 0, Math.PI / 2), shine, x, 0.56, z);
  } else if (body === 'filament') {
    b.add(new THREE.CapsuleGeometry(0.16, 2.2, 6, 12), shine, x, 0.7, z, [0, 0, Math.PI / 2]);
  } else {
    const r = body === '3mm' ? 0.44 : 0.66;
    b.add(new THREE.CylinderGeometry(r * 1.16, r * 1.16, 0.14, 24), shine, x, 0.78, z);
    b.add(new THREE.CylinderGeometry(r, r, r * 1.3, 24), shine, x, 0.8 + r * 0.65, z);
    b.add(new THREE.SphereGeometry(r, 24, 12, 0, 7, 0, Math.PI / 2), shine, x, 0.8 + r * 1.3, z);
  }

  return shine;
}

/** Model of a part in grid units, with its pins where the drawing has them. The y axis points up and z follows the y of the drawing. */
export function buildPart(part: Part): Model {
  const { type, props } = part;
  const def = CATALOG[type];
  const pins = def.pins(props);
  const [x0, y0, x1, y1] = def.box(props);
  const b = new Builder();
  const nominal = num(props, 'inom', 0.02);
  let update: Model['update'] = () => undefined;
  let height = 1.6;
  const axial = (len: number, r: number, body: Mat, h = 0.6): void => {
    b.leg(-2, 0, -len / 2, h, 0);
    b.leg(2, 0, len / 2, h, 0);
    b.add(new THREE.CapsuleGeometry(r, len - 2 * r, 6, 18), body, 0, h, 0, [0, 0, Math.PI / 2]);
  };
  const ring = (x: number, r: number, color: string, w = 0.14, h = 0.6): void => {
    b.add(new THREE.CylinderGeometry(r, r, w, 18), b.mat(color), x, h, 0, [0, 0, Math.PI / 2]);
  };
  const disc = (color: string, r = 0.85): void => {
    b.leg(-2, 0, -0.4, 0.4, 0);
    b.leg(2, 0, 0.4, 0.4, 0);
    b.add(new THREE.CylinderGeometry(r, r, 0.3, 24), b.mat(color), 0, 0.4 + r * 0.95, 0, [Math.PI / 2, 0, 0]);
    height = 0.6 + 2 * r;
  };
  const chip = (color = '#3a403d', name = LETTERS[type] ?? type.toUpperCase()): void => {
    const [w, d] = [Math.max(x1 - x0, 1.6), Math.max(y1 - y0, 1.6)];
    const [cx, cz] = [(x0 + x1) / 2, (y0 + y1) / 2];
    b.box(w * 0.92, 0.7, d * 0.96, b.mat(color), cx, 0.62, cz);
    pins.forEach((p) => {
      const tx = Math.min(Math.max(p.x, x0 + 0.1), x1 - 0.1);
      const tz = Math.min(Math.max(p.y, y0 + 0.1), y1 - 0.1);
      b.leg(p.x, p.y, tx, 0.45, tz);
    });
    b.add(new THREE.CylinderGeometry(0.13, 0.13, 0.03, 12), b.mat('#6d7672'), x0 + 0.4, 0.98, y0 + 0.4);
    b.text([name], cx, 0.985, cz, Math.min(w * 0.72, 0.55 * name.length + 0.5));
    height = 1.4;
  };
  const bench = (name: string, color = '#54645b'): ((l: string[]) => void) => {
    pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.9, 0.4, p.y * 0.5));
    b.box(2.2, 1.5, 1.7, b.mat(color), 0, 0.85, 0);
    b.box(1.8, 0.04, 1.1, b.mat('#1f2a25'), 0, 1.62, 0);
    height = 2;

    return b.text([name], 0, 1.65, 0, 1.7, '#ffcf9f', 150);
  };
  const transistor = (power: boolean): void => {
    pins.forEach((p, k) => b.leg(p.x, p.y, 0.3 + (k - 1) * 0.35, 0.6, 0));

    if (power) {
      b.box(1.7, 1.5, 0.6, b.mat('#363c39'), 0.3, 1.4, 0);
      b.box(1.7, 2.3, 0.16, b.metal, 0.3, 1.8, -0.36);
      height = 3.2;
    } else {
      b.add(new THREE.CylinderGeometry(0.72, 0.72, 1.3, 24, 1, false, -Math.PI / 2, Math.PI), b.mat('#363c39', { side: THREE.DoubleSide }), 0.3, 1.25, 0);
      b.box(1.44, 1.3, 0.05, b.mat('#363c39'), 0.3, 1.25, 0);
      b.add(new THREE.CircleGeometry(0.72, 24, 0, Math.PI), b.mat('#3f4643', { side: THREE.DoubleSide }), 0.3, 1.9, 0, [Math.PI / 2, 0, 0]);
      height = 2.1;
    }
  };

  switch (type) {
    case 'resistor': {
      const w = num(props, 'pmax', 0.25);

      if (w >= 5) {
        b.leg(-2, 0, -1.3, 0.6, 0);
        b.leg(2, 0, 1.3, 0.6, 0);
        b.box(2.8, 0.9, 0.9, b.mat('#ece8dd'), 0, 0.6, 0);
        b.text([formatValue(num(props, 'r', 1e3), 'Ω'), formatValue(w, 'W')], 0, 1.07, 0, 1.6, '#33413a');
      } else {
        const r = w >= 1 ? 0.5 : w >= 0.5 ? 0.4 : w >= 0.25 ? 0.32 : 0.25;
        axial(1.5 + 2 * r, r, b.mat(w >= 0.5 ? '#9fb8bd' : '#dcc79c'));
        resistorBands(num(props, 'r', 1e3)).forEach((c, k) => ring(-0.6 + k * 0.35 + (k === 3 ? 0.15 : 0), r * 1.03, c));
      }

      break;
    }

    case 'diode':
    case 'schottky':
    case 'zener': {
      const r = num(props, 'imax', 1) >= 3 || num(props, 'pmax', 0) >= 5 ? 0.5 : num(props, 'imax', 1) >= 1 && type !== 'zener' ? 0.36 : 0.26;
      axial(1.2 + 1.2 * r, r, r > 0.3 ? b.mat('#3b4240') : b.mat('#e08a4a', { transparent: true, opacity: 0.75, roughness: 0.2 }));
      ring(0.4, r * 1.04, r > 0.3 ? '#dfe4e1' : '#2f3633', 0.2);
      break;
    }

    case 'fuse': {
      const glass = b.mat('#dcebf0', { transparent: true, opacity: 0.35, roughness: 0.1 });
      axial(2.2, 0.36, glass);
      ring(-0.95, 0.4, '#c6ccc9', 0.5);
      ring(0.95, 0.4, '#c6ccc9', 0.5);
      const wire = b.box(1.6, 0.05, 0.05, b.mat('#b98a4a'), 0, 0.6, 0);
      update = (live) => {
        wire.visible = (live?.visual ?? 0) !== 1;
        glass.color.set(wire.visible ? '#dcebf0' : '#6b625a');
      };
      break;
    }

    case 'capacitor':
      if (bool(props, 'polar')) {
        const size = Math.min(Math.max(0.75 + 0.16 * Math.log10(num(props, 'c', 1e-6) / 1e-5), 0.55), 1.5);
        b.leg(-2, 0, -0.3, 0.12, 0);
        b.leg(2, 0, 0.3, 0.12, 0);
        b.add(new THREE.CylinderGeometry(size, size, size * 2.4, 32), b.mat('#2f4a66'), 0, 0.2 + size * 1.2, 0);
        b.add(new THREE.CylinderGeometry(size * 0.9, size * 0.9, 0.05, 32), b.metal, 0, 0.22 + size * 2.4, 0);
        b.add(new THREE.CylinderGeometry(size * 1.01, size * 1.01, size * 2.3, 12, 1, true, Math.PI / 2 - 0.35, 0.7), b.mat('#cfd8d8', { side: THREE.DoubleSide }), 0, 0.2 + size * 1.2, 0);
        height = 0.6 + size * 2.4;
      } else if (num(props, 'vmax', 50) >= 100) {
        b.leg(-2, 0, -0.8, 0.3, 0);
        b.leg(2, 0, 0.8, 0.3, 0);
        b.box(2.1, 1.3, 0.8, b.mat('#b3402f'), 0, 0.95, 0);
      } else {
        disc('#d58b3e', 0.6);
      }

      break;
    case 'varistor':
      disc('#3f7fae');
      break;
    case 'ntc':
      disc('#3d4a44', 0.5);
      break;
    case 'ldr':
      disc('#c9a24a', 0.7);
      [-0.3, -0.1, 0.1, 0.3].forEach((x) => b.box(0.07, 0.9, 0.05, b.mat('#a5402c'), x, 1.06, 0.17));
      break;
    case 'inductor':
      axial(2.4, 0.42, b.mat('#6a706c'));
      [-0.8, -0.5, -0.2, 0.1, 0.4, 0.7].forEach((x) => b.add(new THREE.TorusGeometry(0.5, 0.11, 8, 24), b.mat('#c77a3f', { metalness: 0.4 }), x + 0.05, 0.6, 0, [0, Math.PI / 2, 0]));
      break;
    case 'potentiometer': {
      pins.forEach((p) => b.leg(p.x, p.y, p.x * 0.4, 0.3, p.y * 0.4));
      b.add(new THREE.CylinderGeometry(1.15, 1.15, 0.7, 32), b.mat('#4f6b8a'), 0, 0.6, 0);
      const knob = new THREE.Group();
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.9, 24), b.mat('#e7e3d6'));
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.6), b.mat('#b3402f'));
      cap.position.y = 1.4;
      mark.position.set(0, 1.87, -0.3);
      knob.add(cap, mark);
      knob.rotation.y = (0.5 - num(props, 'pos', 0.5)) * 4.7;
      b.group.add(knob);
      height = 2.2;
      break;
    }

    case 'transformer':
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.8, 0.4, Math.sign(p.y) * 1.3));
      b.box(3, 2.4, 0.9, b.mat('#8d9590', { metalness: 0.4 }), 0, 1.5, 0);
      [-0.8, 0.8].forEach((x) => b.add(new THREE.CylinderGeometry(0.62, 0.62, 1.7, 24), b.mat('#c77a3f'), x, 1.5, 0, [Math.PI / 2, 0, 0]));
      height = 3;
      break;
    case 'battery': {
      const v = num(props, 'v', 9);

      if (v >= 7 && v <= 10) {
        pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 1.3, 0.5, 0));
        b.box(3, 1.5, 1.7, b.mat('#46524c'), 0.2, 0.9, 0);
        b.box(0.7, 1.52, 1.72, b.mat('#c98a3e'), -1.35, 0.9, 0);
        b.add(new THREE.CylinderGeometry(0.28, 0.28, 0.25, 6), b.metal, -1.8, 0.95, -0.4, [0, 0, Math.PI / 2]);
        b.add(new THREE.CylinderGeometry(0.22, 0.22, 0.25, 16), b.metal, -1.8, 0.95, 0.4, [0, 0, Math.PI / 2]);
      } else if (v > 10) {
        pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 1.3, 0.5, 0));
        b.box(3.6, 2.2, 2.2, b.mat('#55625b'), 0, 1.25, 0);
        b.box(0.4, 0.3, 0.4, b.mat('#c5402f'), -1.3, 2.45, 0.6);
        b.box(0.4, 0.3, 0.4, b.mat('#3d4743'), 1.3, 2.45, 0.6);
      } else {
        const cells = v >= 5 ? 4 : v >= 4 ? 3 : v > 1.8 && num(props, 'mah', 500) < 1000 ? 0 : v > 1.8 && v < 3.3 ? 2 : 1;

        if (cells === 0) {
          pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.9, 0.2, 0));
          b.add(new THREE.CylinderGeometry(1.1, 1.1, 0.36, 40), b.metal, 0, 0.45, 0);
        } else {
          pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 1.5, 0.5, 0));

          for (let k = 0; k < cells; k += 1) {
            const z = (k - (cells - 1) / 2) * 0.95;
            b.add(new THREE.CylinderGeometry(0.45, 0.45, 2.4, 24), b.mat('#46524c'), 0.25, 0.6, z, [0, 0, Math.PI / 2]);
            b.add(new THREE.CylinderGeometry(0.455, 0.455, 0.7, 24), b.mat('#c98a3e'), -1.1, 0.6, z, [0, 0, Math.PI / 2]);
            b.add(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 12), b.metal, -1.55, 0.6, z, [0, 0, Math.PI / 2]);
          }
        }
      }

      height = 2.4;
      break;
    }

    case 'vdc':
    case 'vac':
    case 'function':
    case 'idc': {
      const text = type === 'idc' ? formatValue(num(props, 'i', 0), 'A') : type === 'vdc' ? formatValue(num(props, 'v', 5), 'V') : `~${formatValue(num(props, 'freq', 60), 'Hz')}`;
      bench(text, type === 'vac' ? '#7a5c4a' : '#54645b');
      break;
    }

    case 'voltmeter':
    case 'ammeter': {
      const write = bench('0', type === 'voltmeter' ? '#c9a13a' : '#5b7f9c');
      update = (live) => write([live ? formatValue(live.visual, type === 'voltmeter' ? 'V' : 'A') : '---']);
      break;
    }

    case 'solar':
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 1.2, 0.5, 0));
      b.add(new THREE.BoxGeometry(3.4, 0.12, 2.6), b.mat('#24466e', { roughness: 0.25 }), 0, 1.1, 0, [0.45, 0, 0]);
      [-0.85, 0, 0.85].forEach((x) => b.add(new THREE.BoxGeometry(0.05, 0.14, 2.6), b.metal, x, 1.105, 0, [0.45, 0, 0]));
      height = 2;
      break;
    case 'switch':
    case 'button':
    case 'spdt': {
      const on = bool(props, 'closed');
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.9, 0.3, p.y * 0.4));
      b.box(2, 0.8, 1.5, b.mat('#5f6f67'), 0, 0.55, 0);

      if (type === 'button') {
        b.add(new THREE.CylinderGeometry(0.5, 0.5, 0.5, 24), b.mat('#d0483a'), 0, on ? 0.95 : 1.15, 0);
      } else {
        b.add(new THREE.CylinderGeometry(0.3, 0.36, 0.25, 16), b.metal, 0, 1.05, 0);
        const side = type === 'spdt' ? (on ? 1 : -1) : on ? -1 : 1;
        b.rod([0, 1.1, 0], type === 'spdt' ? [0, 2, side * 0.55] : [side * 0.6, 2, 0], 0.13, b.metal);
        b.add(new THREE.SphereGeometry(0.2, 16, 12), b.metal, type === 'spdt' ? 0 : side * 0.6, 2, type === 'spdt' ? side * 0.55 : 0);
      }

      height = 2.3;
      break;
    }

    case 'relay': {
      chip('#3e78b0', tr('RELAY'));
      const lamp = b.mat('#6b2a24', { emissive: '#ff5a4d', emissiveIntensity: 0 });
      b.add(new THREE.SphereGeometry(0.16, 12, 8), lamp, x1 - 0.5, 1, y0 + 0.5);
      update = (live) => {
        lamp.emissiveIntensity = live?.visual === 1 ? 1.6 : 0;
      };
      break;
    }

    case 'led':
    case 'ledblink':
    case 'ledbi': {
      const body = type === 'led' ? String(props.body ?? '5mm') : '5mm';
      const first = LED_COLORS[String(props.color)] ?? LED_COLORS.red;
      const second = LED_COLORS[String(props.color2)] ?? first;
      const shine = ledBody(b, type === 'ledbi' ? '#f1f1ec' : first, body);
      const reach = body === 'power' ? 1 : body === 'filament' ? 1.2 : 0.3;
      const h = body === 'filament' ? 0.7 : body === 'smd' || body === 'power' ? 0.25 : 0.55;
      b.leg(-2, 0, -reach, h, 0);
      b.leg(2, 0, reach, h, 0);

      if (h === 0.55) {
        b.rod([-0.3, h, 0], [-0.3, 0.9, 0], LEG, b.metal);
        b.rod([0.3, h, 0], [0.3, 0.9, 0], LEG, b.metal);
      }

      update = (live) => {
        const i = live?.i[0] ?? 0;
        shine.emissive.set(i < 0 ? second : first);
        shine.emissiveIntensity = props.color === 'ir' ? 0 : Math.min(Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(i) : i, 0) / nominal), 1.8) * 1.5 * (1 - 0.6 * (live?.wear ?? 0));
      };
      height = 2.3;
      break;
    }

    case 'ledrgb': {
      const shine = ledBody(b, '#f1f1ec', '5mm');
      pins.forEach((p, k) => {
        b.leg(p.x, p.y, (k - 1.5) * 0.25, 0.45, 0);
        b.rod([(k - 1.5) * 0.25, 0.45, 0], [(k - 1.5) * 0.25, 0.9, 0], LEG * 0.8, b.metal);
      });
      update = (live) => {
        const part3 = [0, 1, 2].map((k) => Math.min(Math.sqrt(Math.abs(live?.i[k] ?? 0) / nominal), 1.4));
        const top = Math.max(...part3, 1e-6);
        shine.emissive.setRGB(part3[0] / top, part3[1] / top, part3[2] / top);
        shine.emissiveIntensity = top > 0.02 ? top * 1.6 : 0;
      };
      height = 2.3;
      break;
    }

    case 'ledstrip':
    case 'ledbar': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
      const strip = type === 'ledstrip';
      b.box(strip ? 3.6 : 1.8, strip ? 0.12 : 0.7, strip ? 1.1 : 10.2, b.mat(strip ? '#ece8dd' : '#3a403d'), 0, strip ? 0.2 : 0.5, strip ? 0 : 0.5);
      const cells = Array.from({ length: strip ? 3 : 10 }, (_, k) => {
        const m = b.mat(color, { emissive: color, emissiveIntensity: 0 });
        b.box(strip ? 0.6 : 1.2, 0.12, 0.6, m, strip ? k - 1 : 0, strip ? 0.3 : 0.88, strip ? 0 : k - 4);

        return m;
      });
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * (strip ? 1.7 : 0.8), strip ? 0.2 : 0.4, p.y));
      update = (live) => cells.forEach((m, k) => {
        m.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[strip ? 0 : k] ?? 0, 0) / nominal), 1.8) * 1.5;
      });
      break;
    }

    case 'npn':
    case 'pnp':
    case 'nmos':
    case 'pmos':
    case 'darlington':
    case 'scr':
    case 'triac':
      transistor(num(props, 'pmax', num(props, 'imax', 0) >= 1 ? 2 : 0.5) > 1);
      break;
    case 'phototransistor': {
      ledBody(b, '#5a6570', '3mm');
      b.leg(-2, 0, -0.2, 0.7, 0);
      b.leg(2, 0, 0.2, 0.7, 0);
      break;
    }

    case 'lamp': {
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.4, 0.3, 0));
      b.add(new THREE.CylinderGeometry(0.5, 0.42, 0.9, 24), b.metal, 0, 0.6, 0);
      const glass = b.mat('#f4f0e2', { transparent: true, opacity: 0.4, roughness: 0.1, emissive: '#ffc76a', emissiveIntensity: 0 });
      b.add(new THREE.SphereGeometry(1.05, 28, 20), glass, 0, 1.9, 0);
      const wire = b.mat('#8a7a62', { emissive: '#ffb347', emissiveIntensity: 0 });
      b.add(new THREE.TorusGeometry(0.3, 0.05, 8, 20, Math.PI), wire, 0, 1.75, 0);
      update = (live) => {
        const p = Math.sqrt(Math.max(live?.visual ?? 0, 0));
        glass.emissiveIntensity = Math.min(p, 1.4) * 0.8;
        glass.opacity = 0.4 + 0.45 * Math.min(p, 1);
        wire.emissiveIntensity = 3 * p;
      };
      height = 3.1;
      break;
    }

    case 'motor': {
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.7, 0.4, 0));
      b.add(new THREE.CylinderGeometry(0.95, 0.95, 1.9, 32), b.metal, 0, 1.2, 0);
      const fan = new THREE.Group();
      const blade = b.mat('#c98a3e');

      for (let k = 0; k < 3; k += 1) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.4), blade);
        m.position.set(Math.cos((k * 2 * Math.PI) / 3) * 0.7, 0, Math.sin((k * 2 * Math.PI) / 3) * 0.7);
        m.rotation.set(0.3, (-k * 2 * Math.PI) / 3, 0);
        fan.add(m);
      }

      fan.position.y = 2.5;
      b.group.add(fan);
      b.rod([0, 2.1, 0], [0, 2.6, 0], 0.1, b.metal);
      let last = 0;
      update = (live, now) => {
        const w = live && !live.failure ? live.visual : 0;
        // Slowed down on the screen, otherwise it would look still or turning backwards.
        fan.rotation.y -= Math.sign(w) * Math.min(Math.abs(w) * 0.1, 14) * Math.min(now - last, 0.1);
        last = now;
      };
      height = 3;
      break;
    }

    case 'buzzer':
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.6, 0.2, 0));
      b.add(new THREE.CylinderGeometry(1.05, 1.05, 1.1, 32), b.mat('#3f4643'), 0, 0.8, 0);
      b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 16), b.mat('#8d9691'), 0, 1.37, 0);
      break;
    case 'logicin':
    case 'clock':
    case 'probe': {
      const x = type === 'probe' ? 0 : 0;
      const shine = b.mat('#5f7a70', { emissive: LEVEL_COLORS[1], emissiveIntensity: 0 });
      pins.forEach((p) => b.leg(p.x, p.y, Math.sign(p.x) * 0.8, 0.4, p.y));
      b.box(1.9, 0.7, 1.9, b.mat('#54645b'), x, 0.5, 0);
      b.add(type === 'probe' ? new THREE.SphereGeometry(0.7, 24, 12, 0, 7, 0, Math.PI / 2) : new THREE.BoxGeometry(1.3, 0.3, 1.3), shine, x, type === 'probe' ? 0.85 : 0.95, 0);
      update = (live) => {
        shine.emissiveIntensity = live?.level[0] === 1 ? 1.2 : 0;
      };
      break;
    }

    case 'hexdisplay':
    case 'display7': {
      const [w, d] = [x1 - x0, y1 - y0];
      const [cx, cz] = [(x0 + x1) / 2, (y0 + y1) / 2];
      pins.forEach((p) => b.leg(p.x, p.y, Math.min(Math.max(p.x, x0 + 0.1), x1 - 0.1), 0.4, Math.min(Math.max(p.y, y0 + 0.1), y1 - 0.1)));
      b.box(w, 0.8, d, b.mat('#4a3330'), cx, 0.6, cz);
      const h = d * 0.33;
      const s = Math.min(h, w * 0.5);
      const bars = [[0, -h, 1], [s / 2, -h / 2, 0], [s / 2, h / 2, 0], [0, h, 1], [-s / 2, h / 2, 0], [-s / 2, -h / 2, 0], [0, 0, 1]].map(([x, z, flat]) => {
        const m = b.mat('#6a4a45', { emissive: '#ff5a4d', emissiveIntensity: 0 });
        b.box(flat ? s * 0.8 : 0.16 * s, 0.05, flat ? 0.16 * s : h * 0.8, m, cx + x, 1.02, cz + z);

        return m;
      });
      update = (live) => {
        const level = live?.level ?? [];
        const word = level.slice(0, 4).reduce((n, l, k) => n + (l === 1 ? 2 ** k : 0), 0);
        const mask = type === 'hexdisplay' ? (level.length > 0 && level.slice(0, 4).every((l) => l < 2) ? SEGMENTS[word] : 0) : level.slice(0, 7).reduce((n, l, k) => n + (l === 1 ? 2 ** k : 0), 0);
        bars.forEach((m, k) => {
          m.emissiveIntensity = (mask >> k) & 1 ? 1.6 : 0;
        });
      };
      break;
    }

    case 'ground':
    case 'rail':
      b.add(new THREE.CylinderGeometry(0.28, 0.34, 0.7, 16), b.mat(type === 'ground' ? '#5a6962' : '#c5402f'), 0, 0.4, 0);
      height = 1;
      break;
    case 'label':
      b.add(new THREE.SphereGeometry(0.22, 12, 8), b.mat('#c98a3e'), 0, 0.2, 0);
      height = 0.6;
      break;
    case 'text':
      height = 0.2;
      break;
    default:
      chip();
  }

  return alive(b, update, height, (Math.max(x0, -2.5) + Math.min(x1, 2.5)) / 2);
}

/** Soot, smoke and heat come on top of whatever the model does. */
export function alive(b: Builder, own: Model['update'], height: number, cx: number): Model {
  const base = b.owned.map((m) => ({ m, color: m.color.clone(), emissive: m.emissive.clone() }));
  const soot = new THREE.Color('#3b342f');
  const heat = new THREE.Color('#ff5a1e');
  const smoke = [0, 1, 2, 3].map(() => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: '#c4ccc7', transparent: true, opacity: 0, depthWrite: false }));
    s.visible = false;
    b.group.add(s);

    return s;
  });
  let stained = false;

  return {
    group: b.group,
    height,
    update: (live, now) => {
      own(live, now);
      const burnt = !!live?.failure && live.failure !== FUSE_OPEN;
      const hot = !live?.failure && (live?.strain ?? 0) > 1;

      if (burnt || hot || stained) {
        base.forEach(({ m, color, emissive }) => {
          m.color.copy(color);

          if (burnt) {
            m.color.lerp(soot, 0.82);
            m.emissiveIntensity = 0;
          } else if (hot && emissive.getHex() === 0) {
            m.emissive.copy(heat);
            m.emissiveIntensity = Math.min((live!.strain! - 1) * 0.5, 0.6);
          } else if (emissive.getHex() === 0) {
            m.emissive.copy(emissive);
          }
        });
        stained = burnt || hot;
      }

      const puffing = burnt || (live?.strain ?? 0) > 1.15;
      smoke.forEach((s, k) => {
        s.visible = puffing;
        const t = (now * 0.4 + k / 4) % 1;
        s.position.set(cx + Math.sin(now + k * 2) * 0.3 * t, height * 0.7 + t * 3.2, Math.cos(now * 1.2 + k) * 0.25 * t);
        s.scale.setScalar(0.6 + t * 1.5);
        (s.material as THREE.MeshBasicMaterial).opacity = Math.sin(Math.PI * t) * 0.34;
      });
    },
  };
}
