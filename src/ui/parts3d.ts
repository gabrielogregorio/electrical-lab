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

  mat(color: string, meshStandardMaterialParameters: THREE.MeshStandardMaterialParameters = {}): Mat {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...meshStandardMaterialParameters });
    this.owned.push(material);

    return material;
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, turn?: [number, number, number]): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);

    if (turn) {
      mesh.rotation.set(...turn);
    }

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    return mesh;
  }

  box(width: number, height: number, depth: number, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    return this.add(new THREE.BoxGeometry(width, height, depth), material, x, y, z);
  }

  rod(from: [number, number, number], to: [number, number, number], radius: number, material: THREE.Material): void {
    const vector = new THREE.Vector3(...from);
    const otherVector = new THREE.Vector3(...to).sub(vector);
    const len = otherVector.length();

    if (len > 1e-3) {
      const mesh = this.add(new THREE.CylinderGeometry(radius, radius, len, 8), material);
      mesh.position.copy(vector).addScaledVector(otherVector, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), otherVector.normalize());
    }
  }

  /** Leg from the board at a pin, up and across to the body. */
  leg(x: number, z: number, tx: number, height: number, tz: number): void {
    this.rod([x, 0, z], [x, height, z], LEG, this.metal);
    this.rod([x, height, z], [tx, height, tz], LEG, this.metal);
  }

  text(lines: string[], x: number, y: number, z: number, width: number, color = '#e4ece8', minimum = 0): (fresh: string[]) => void {
    const art = textArt(lines, color, null, minimum);
    const mesh = this.add(new THREE.PlaneGeometry(width, width / art.aspect), new THREE.MeshBasicMaterial({ map: art.texture, transparent: true }), x, y, z, [-Math.PI / 2, 0, 0]);
    mesh.castShadow = false;

    return art.write;
  }
}

function ledBody(builder: Builder, color: string, body: string, x = 0, z = 0): Mat {
  const shine = builder.mat(color, { transparent: true, opacity: 0.82, roughness: 0.2, emissive: color, emissiveIntensity: 0 });

  if (body === 'smd') {
    builder.box(1.3, 0.35, 1, builder.mat('#efece2'), x, 0.35, z);
    builder.box(0.9, 0.08, 0.7, shine, x, 0.55, z);
  } else if (body === 'power') {
    builder.add(new THREE.CylinderGeometry(1.25, 1.25, 0.16, 6), builder.mat('#d8dcda', { metalness: 0.4 }), x, 0.2, z);
    builder.add(new THREE.CylinderGeometry(0.7, 0.7, 0.3, 24), builder.mat('#efece2'), x, 0.42, z);
    builder.add(new THREE.SphereGeometry(0.52, 24, 12, 0, 7, 0, Math.PI / 2), shine, x, 0.56, z);
  } else if (body === 'filament') {
    builder.add(new THREE.CapsuleGeometry(0.16, 2.2, 6, 12), shine, x, 0.7, z, [0, 0, Math.PI / 2]);
  } else {
    const radius = body === '3mm' ? 0.44 : 0.66;
    builder.add(new THREE.CylinderGeometry(radius * 1.16, radius * 1.16, 0.14, 24), shine, x, 0.78, z);
    builder.add(new THREE.CylinderGeometry(radius, radius, radius * 1.3, 24), shine, x, 0.8 + radius * 0.65, z);
    builder.add(new THREE.SphereGeometry(radius, 24, 12, 0, 7, 0, Math.PI / 2), shine, x, 0.8 + radius * 1.3, z);
  }

  return shine;
}

/** Model of a part in grid units, with its pins where the drawing has them. The y axis points up and z follows the y of the drawing. */
export function buildPart(part: Part): Model {
  const { type, props } = part;
  const def = CATALOG[type];
  const pins = def.pins(props);
  const [x0, y0, x1, y1] = def.box(props);
  const builder = new Builder();
  const nominal = num(props, 'inom', 0.02);
  let update: Model['update'] = () => undefined;
  let height = 1.6;
  const axial = (len: number, radius: number, body: Mat, tall = 0.6): void => {
    builder.leg(-2, 0, -len / 2, tall, 0);
    builder.leg(2, 0, len / 2, tall, 0);
    builder.add(new THREE.CapsuleGeometry(radius, len - 2 * radius, 6, 18), body, 0, tall, 0, [0, 0, Math.PI / 2]);
  };
  const ring = (x: number, radius: number, color: string, width = 0.14, tall = 0.6): void => {
    builder.add(new THREE.CylinderGeometry(radius, radius, width, 18), builder.mat(color), x, tall, 0, [0, 0, Math.PI / 2]);
  };
  const disc = (color: string, radius = 0.85): void => {
    builder.leg(-2, 0, -0.4, 0.4, 0);
    builder.leg(2, 0, 0.4, 0.4, 0);
    builder.add(new THREE.CylinderGeometry(radius, radius, 0.3, 24), builder.mat(color), 0, 0.4 + radius * 0.95, 0, [Math.PI / 2, 0, 0]);
    height = 0.6 + 2 * radius;
  };
  const chip = (color = '#3a403d', name = LETTERS[type] ?? type.toUpperCase()): void => {
    const [width, depth] = [Math.max(x1 - x0, 1.6), Math.max(y1 - y0, 1.6)];
    const [cx, cz] = [(x0 + x1) / 2, (y0 + y1) / 2];
    builder.box(width * 0.92, 0.7, depth * 0.96, builder.mat(color), cx, 0.62, cz);
    pins.forEach((pin) => {
      const tx = Math.min(Math.max(pin.x, x0 + 0.1), x1 - 0.1);
      const tz = Math.min(Math.max(pin.y, y0 + 0.1), y1 - 0.1);
      builder.leg(pin.x, pin.y, tx, 0.45, tz);
    });
    builder.add(new THREE.CylinderGeometry(0.13, 0.13, 0.03, 12), builder.mat('#6d7672'), x0 + 0.4, 0.98, y0 + 0.4);
    builder.text([name], cx, 0.985, cz, Math.min(width * 0.72, 0.55 * name.length + 0.5));
    height = 1.4;
  };
  const bench = (name: string, color = '#54645b'): ((lines: string[]) => void) => {
    pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.9, 0.4, pin.y * 0.5));
    builder.box(2.2, 1.5, 1.7, builder.mat(color), 0, 0.85, 0);
    builder.box(1.8, 0.04, 1.1, builder.mat('#1f2a25'), 0, 1.62, 0);
    height = 2;

    return builder.text([name], 0, 1.65, 0, 1.7, '#ffcf9f', 150);
  };
  const transistor = (power: boolean): void => {
    pins.forEach((pin, index) => builder.leg(pin.x, pin.y, 0.3 + (index - 1) * 0.35, 0.6, 0));

    if (power) {
      builder.box(1.7, 1.5, 0.6, builder.mat('#363c39'), 0.3, 1.4, 0);
      builder.box(1.7, 2.3, 0.16, builder.metal, 0.3, 1.8, -0.36);
      height = 3.2;
    } else {
      builder.add(new THREE.CylinderGeometry(0.72, 0.72, 1.3, 24, 1, false, -Math.PI / 2, Math.PI), builder.mat('#363c39', { side: THREE.DoubleSide }), 0.3, 1.25, 0);
      builder.box(1.44, 1.3, 0.05, builder.mat('#363c39'), 0.3, 1.25, 0);
      builder.add(new THREE.CircleGeometry(0.72, 24, 0, Math.PI), builder.mat('#3f4643', { side: THREE.DoubleSide }), 0.3, 1.9, 0, [Math.PI / 2, 0, 0]);
      height = 2.1;
    }
  };

  switch (type) {
    case 'resistor': {
      const watts = num(props, 'pmax', 0.25);

      if (watts >= 5) {
        builder.leg(-2, 0, -1.3, 0.6, 0);
        builder.leg(2, 0, 1.3, 0.6, 0);
        builder.box(2.8, 0.9, 0.9, builder.mat('#ece8dd'), 0, 0.6, 0);
        builder.text([formatValue(num(props, 'r', 1e3), 'Ω'), formatValue(watts, 'W')], 0, 1.07, 0, 1.6, '#33413a');
      } else {
        const radius = watts >= 1 ? 0.5 : watts >= 0.5 ? 0.4 : watts >= 0.25 ? 0.32 : 0.25;
        axial(1.5 + 2 * radius, radius, builder.mat(watts >= 0.5 ? '#9fb8bd' : '#dcc79c'));
        resistorBands(num(props, 'r', 1e3)).forEach((color, index) => ring(-0.6 + index * 0.35 + (index === 3 ? 0.15 : 0), radius * 1.03, color));
      }

      break;
    }

    case 'diode':
    case 'schottky':
    case 'zener': {
      const radius = num(props, 'imax', 1) >= 3 || num(props, 'pmax', 0) >= 5 ? 0.5 : num(props, 'imax', 1) >= 1 && type !== 'zener' ? 0.36 : 0.26;
      axial(1.2 + 1.2 * radius, radius, radius > 0.3 ? builder.mat('#3b4240') : builder.mat('#e08a4a', { transparent: true, opacity: 0.75, roughness: 0.2 }));
      ring(0.4, radius * 1.04, radius > 0.3 ? '#dfe4e1' : '#2f3633', 0.2);
      break;
    }

    case 'fuse': {
      const glass = builder.mat('#dcebf0', { transparent: true, opacity: 0.35, roughness: 0.1 });
      axial(2.2, 0.36, glass);
      ring(-0.95, 0.4, '#c6ccc9', 0.5);
      ring(0.95, 0.4, '#c6ccc9', 0.5);
      const wire = builder.box(1.6, 0.05, 0.05, builder.mat('#b98a4a'), 0, 0.6, 0);
      update = (live) => {
        wire.visible = (live?.visual ?? 0) !== 1;
        glass.color.set(wire.visible ? '#dcebf0' : '#6b625a');
      };
      break;
    }

    case 'capacitor':
      if (bool(props, 'polar')) {
        const size = Math.min(Math.max(0.75 + 0.16 * Math.log10(num(props, 'c', 1e-6) / 1e-5), 0.55), 1.5);
        builder.leg(-2, 0, -0.3, 0.12, 0);
        builder.leg(2, 0, 0.3, 0.12, 0);
        builder.add(new THREE.CylinderGeometry(size, size, size * 2.4, 32), builder.mat('#2f4a66'), 0, 0.2 + size * 1.2, 0);
        builder.add(new THREE.CylinderGeometry(size * 0.9, size * 0.9, 0.05, 32), builder.metal, 0, 0.22 + size * 2.4, 0);
        builder.add(new THREE.CylinderGeometry(size * 1.01, size * 1.01, size * 2.3, 12, 1, true, Math.PI / 2 - 0.35, 0.7), builder.mat('#cfd8d8', { side: THREE.DoubleSide }), 0, 0.2 + size * 1.2, 0);
        height = 0.6 + size * 2.4;
      } else if (num(props, 'vmax', 50) >= 100) {
        builder.leg(-2, 0, -0.8, 0.3, 0);
        builder.leg(2, 0, 0.8, 0.3, 0);
        builder.box(2.1, 1.3, 0.8, builder.mat('#b3402f'), 0, 0.95, 0);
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
      [-0.3, -0.1, 0.1, 0.3].forEach((x) => builder.box(0.07, 0.9, 0.05, builder.mat('#a5402c'), x, 1.06, 0.17));
      break;
    case 'inductor':
      axial(2.4, 0.42, builder.mat('#6a706c'));
      [-0.8, -0.5, -0.2, 0.1, 0.4, 0.7].forEach((x) => builder.add(new THREE.TorusGeometry(0.5, 0.11, 8, 24), builder.mat('#c77a3f', { metalness: 0.4 }), x + 0.05, 0.6, 0, [0, Math.PI / 2, 0]));
      break;
    case 'potentiometer': {
      pins.forEach((pin) => builder.leg(pin.x, pin.y, pin.x * 0.4, 0.3, pin.y * 0.4));
      builder.add(new THREE.CylinderGeometry(1.15, 1.15, 0.7, 32), builder.mat('#4f6b8a'), 0, 0.6, 0);
      const knob = new THREE.Group();
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.9, 24), builder.mat('#e7e3d6'));
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.6), builder.mat('#b3402f'));
      cap.position.y = 1.4;
      mark.position.set(0, 1.87, -0.3);
      knob.add(cap, mark);
      knob.rotation.y = (0.5 - num(props, 'pos', 0.5)) * 4.7;
      builder.group.add(knob);
      height = 2.2;
      break;
    }

    case 'transformer':
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.8, 0.4, Math.sign(pin.y) * 1.3));
      builder.box(3, 2.4, 0.9, builder.mat('#8d9590', { metalness: 0.4 }), 0, 1.5, 0);
      [-0.8, 0.8].forEach((x) => builder.add(new THREE.CylinderGeometry(0.62, 0.62, 1.7, 24), builder.mat('#c77a3f'), x, 1.5, 0, [Math.PI / 2, 0, 0]));
      height = 3;
      break;
    case 'battery': {
      const volts = num(props, 'v', 9);

      if (volts >= 7 && volts <= 10) {
        pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 1.3, 0.5, 0));
        builder.box(3, 1.5, 1.7, builder.mat('#46524c'), 0.2, 0.9, 0);
        builder.box(0.7, 1.52, 1.72, builder.mat('#c98a3e'), -1.35, 0.9, 0);
        builder.add(new THREE.CylinderGeometry(0.28, 0.28, 0.25, 6), builder.metal, -1.8, 0.95, -0.4, [0, 0, Math.PI / 2]);
        builder.add(new THREE.CylinderGeometry(0.22, 0.22, 0.25, 16), builder.metal, -1.8, 0.95, 0.4, [0, 0, Math.PI / 2]);
      } else if (volts > 10) {
        pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 1.3, 0.5, 0));
        builder.box(3.6, 2.2, 2.2, builder.mat('#55625b'), 0, 1.25, 0);
        builder.box(0.4, 0.3, 0.4, builder.mat('#c5402f'), -1.3, 2.45, 0.6);
        builder.box(0.4, 0.3, 0.4, builder.mat('#3d4743'), 1.3, 2.45, 0.6);
      } else {
        const cells = volts >= 5 ? 4 : volts >= 4 ? 3 : volts > 1.8 && num(props, 'mah', 500) < 1000 ? 0 : volts > 1.8 && volts < 3.3 ? 2 : 1;

        if (cells === 0) {
          pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.9, 0.2, 0));
          builder.add(new THREE.CylinderGeometry(1.1, 1.1, 0.36, 40), builder.metal, 0, 0.45, 0);
        } else {
          pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 1.5, 0.5, 0));

          for (let index = 0; index < cells; index += 1) {
            const z = (index - (cells - 1) / 2) * 0.95;
            builder.add(new THREE.CylinderGeometry(0.45, 0.45, 2.4, 24), builder.mat('#46524c'), 0.25, 0.6, z, [0, 0, Math.PI / 2]);
            builder.add(new THREE.CylinderGeometry(0.455, 0.455, 0.7, 24), builder.mat('#c98a3e'), -1.1, 0.6, z, [0, 0, Math.PI / 2]);
            builder.add(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 12), builder.metal, -1.55, 0.6, z, [0, 0, Math.PI / 2]);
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
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 1.2, 0.5, 0));
      builder.add(new THREE.BoxGeometry(3.4, 0.12, 2.6), builder.mat('#24466e', { roughness: 0.25 }), 0, 1.1, 0, [0.45, 0, 0]);
      [-0.85, 0, 0.85].forEach((x) => builder.add(new THREE.BoxGeometry(0.05, 0.14, 2.6), builder.metal, x, 1.105, 0, [0.45, 0, 0]));
      height = 2;
      break;
    case 'switch':
    case 'button':
    case 'spdt': {
      const on = bool(props, 'closed');
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.9, 0.3, pin.y * 0.4));
      builder.box(2, 0.8, 1.5, builder.mat('#5f6f67'), 0, 0.55, 0);

      if (type === 'button') {
        builder.add(new THREE.CylinderGeometry(0.5, 0.5, 0.5, 24), builder.mat('#d0483a'), 0, on ? 0.95 : 1.15, 0);
      } else {
        builder.add(new THREE.CylinderGeometry(0.3, 0.36, 0.25, 16), builder.metal, 0, 1.05, 0);
        const side = type === 'spdt' ? (on ? 1 : -1) : on ? -1 : 1;
        builder.rod([0, 1.1, 0], type === 'spdt' ? [0, 2, side * 0.55] : [side * 0.6, 2, 0], 0.13, builder.metal);
        builder.add(new THREE.SphereGeometry(0.2, 16, 12), builder.metal, type === 'spdt' ? 0 : side * 0.6, 2, type === 'spdt' ? side * 0.55 : 0);
      }

      height = 2.3;
      break;
    }

    case 'relay': {
      chip('#3e78b0', tr('RELAY'));
      const lamp = builder.mat('#6b2a24', { emissive: '#ff5a4d', emissiveIntensity: 0 });
      builder.add(new THREE.SphereGeometry(0.16, 12, 8), lamp, x1 - 0.5, 1, y0 + 0.5);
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
      const shine = ledBody(builder, type === 'ledbi' ? '#f1f1ec' : first, body);
      const reach = body === 'power' ? 1 : body === 'filament' ? 1.2 : 0.3;
      const tall = body === 'filament' ? 0.7 : body === 'smd' || body === 'power' ? 0.25 : 0.55;
      builder.leg(-2, 0, -reach, tall, 0);
      builder.leg(2, 0, reach, tall, 0);

      if (tall === 0.55) {
        builder.rod([-0.3, tall, 0], [-0.3, 0.9, 0], LEG, builder.metal);
        builder.rod([0.3, tall, 0], [0.3, 0.9, 0], LEG, builder.metal);
      }

      update = (live) => {
        const current = live?.i[0] ?? 0;
        shine.emissive.set(current < 0 ? second : first);
        shine.emissiveIntensity = props.color === 'ir' ? 0 : Math.min(Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(current) : current, 0) / nominal), 1.8) * 1.5 * (1 - 0.6 * (live?.wear ?? 0));
      };
      height = 2.3;
      break;
    }

    case 'ledrgb': {
      const shine = ledBody(builder, '#f1f1ec', '5mm');
      pins.forEach((pin, index) => {
        builder.leg(pin.x, pin.y, (index - 1.5) * 0.25, 0.45, 0);
        builder.rod([(index - 1.5) * 0.25, 0.45, 0], [(index - 1.5) * 0.25, 0.9, 0], LEG * 0.8, builder.metal);
      });
      update = (live) => {
        const part3 = [0, 1, 2].map((channel) => Math.min(Math.sqrt(Math.abs(live?.i[channel] ?? 0) / nominal), 1.4));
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
      builder.box(strip ? 3.6 : 1.8, strip ? 0.12 : 0.7, strip ? 1.1 : 10.2, builder.mat(strip ? '#ece8dd' : '#3a403d'), 0, strip ? 0.2 : 0.5, strip ? 0 : 0.5);
      const cells = Array.from({ length: strip ? 3 : 10 }, (_, index) => {
        const material = builder.mat(color, { emissive: color, emissiveIntensity: 0 });
        builder.box(strip ? 0.6 : 1.2, 0.12, 0.6, material, strip ? index - 1 : 0, strip ? 0.3 : 0.88, strip ? 0 : index - 4);

        return material;
      });
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * (strip ? 1.7 : 0.8), strip ? 0.2 : 0.4, pin.y));
      update = (live) => cells.forEach((material, index) => {
        material.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[strip ? 0 : index] ?? 0, 0) / nominal), 1.8) * 1.5;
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
      ledBody(builder, '#5a6570', '3mm');
      builder.leg(-2, 0, -0.2, 0.7, 0);
      builder.leg(2, 0, 0.2, 0.7, 0);
      break;
    }

    case 'lamp': {
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.4, 0.3, 0));
      builder.add(new THREE.CylinderGeometry(0.5, 0.42, 0.9, 24), builder.metal, 0, 0.6, 0);
      const glass = builder.mat('#f4f0e2', { transparent: true, opacity: 0.4, roughness: 0.1, emissive: '#ffc76a', emissiveIntensity: 0 });
      builder.add(new THREE.SphereGeometry(1.05, 28, 20), glass, 0, 1.9, 0);
      const wire = builder.mat('#8a7a62', { emissive: '#ffb347', emissiveIntensity: 0 });
      builder.add(new THREE.TorusGeometry(0.3, 0.05, 8, 20, Math.PI), wire, 0, 1.75, 0);
      update = (live) => {
        const power = Math.sqrt(Math.max(live?.visual ?? 0, 0));
        glass.emissiveIntensity = Math.min(power, 1.4) * 0.8;
        glass.opacity = 0.4 + 0.45 * Math.min(power, 1);
        wire.emissiveIntensity = 3 * power;
      };
      height = 3.1;
      break;
    }

    case 'motor': {
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.7, 0.4, 0));
      builder.add(new THREE.CylinderGeometry(0.95, 0.95, 1.9, 32), builder.metal, 0, 1.2, 0);
      const fan = new THREE.Group();
      const blade = builder.mat('#c98a3e');

      for (let index = 0; index < 3; index += 1) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.4), blade);
        mesh.position.set(Math.cos((index * 2 * Math.PI) / 3) * 0.7, 0, Math.sin((index * 2 * Math.PI) / 3) * 0.7);
        mesh.rotation.set(0.3, (-index * 2 * Math.PI) / 3, 0);
        fan.add(mesh);
      }

      fan.position.y = 2.5;
      builder.group.add(fan);
      builder.rod([0, 2.1, 0], [0, 2.6, 0], 0.1, builder.metal);
      let last = 0;
      update = (live, now) => {
        const speed = live && !live.failure ? live.visual : 0;
        // Slowed down on the screen, otherwise it would look still or turning backwards.
        fan.rotation.y -= Math.sign(speed) * Math.min(Math.abs(speed) * 0.1, 14) * Math.min(now - last, 0.1);
        last = now;
      };
      height = 3;
      break;
    }

    case 'buzzer':
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.6, 0.2, 0));
      builder.add(new THREE.CylinderGeometry(1.05, 1.05, 1.1, 32), builder.mat('#3f4643'), 0, 0.8, 0);
      builder.add(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 16), builder.mat('#8d9691'), 0, 1.37, 0);
      break;
    case 'logicin':
    case 'clock':
    case 'probe': {
      const x = type === 'probe' ? 0 : 0;
      const shine = builder.mat('#5f7a70', { emissive: LEVEL_COLORS[1], emissiveIntensity: 0 });
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.sign(pin.x) * 0.8, 0.4, pin.y));
      builder.box(1.9, 0.7, 1.9, builder.mat('#54645b'), x, 0.5, 0);
      builder.add(type === 'probe' ? new THREE.SphereGeometry(0.7, 24, 12, 0, 7, 0, Math.PI / 2) : new THREE.BoxGeometry(1.3, 0.3, 1.3), shine, x, type === 'probe' ? 0.85 : 0.95, 0);
      update = (live) => {
        shine.emissiveIntensity = live?.level[0] === 1 ? 1.2 : 0;
      };
      break;
    }

    case 'hexdisplay':
    case 'display7': {
      const [width, depth] = [x1 - x0, y1 - y0];
      const [cx, cz] = [(x0 + x1) / 2, (y0 + y1) / 2];
      pins.forEach((pin) => builder.leg(pin.x, pin.y, Math.min(Math.max(pin.x, x0 + 0.1), x1 - 0.1), 0.4, Math.min(Math.max(pin.y, y0 + 0.1), y1 - 0.1)));
      builder.box(width, 0.8, depth, builder.mat('#4a3330'), cx, 0.6, cz);
      const tall = depth * 0.33;
      const size = Math.min(tall, width * 0.5);
      const bars = [[0, -tall, 1], [size / 2, -tall / 2, 0], [size / 2, tall / 2, 0], [0, tall, 1], [-size / 2, tall / 2, 0], [-size / 2, -tall / 2, 0], [0, 0, 1]].map(([x, z, flat]) => {
        const material = builder.mat('#6a4a45', { emissive: '#ff5a4d', emissiveIntensity: 0 });
        builder.box(flat ? size * 0.8 : 0.16 * size, 0.05, flat ? 0.16 * size : tall * 0.8, material, cx + x, 1.02, cz + z);

        return material;
      });
      update = (live) => {
        const level = live?.level ?? [];
        const word = level.slice(0, 4).reduce((total, bit, index) => total + (bit === 1 ? 2 ** index : 0), 0);
        const mask = type === 'hexdisplay' ? (level.length > 0 && level.slice(0, 4).every((bit) => bit < 2) ? SEGMENTS[word] : 0) : level.slice(0, 7).reduce((total, bit, index) => total + (bit === 1 ? 2 ** index : 0), 0);
        bars.forEach((material, index) => {
          material.emissiveIntensity = (mask >> index) & 1 ? 1.6 : 0;
        });
      };
      break;
    }

    case 'ground':
    case 'rail':
      builder.add(new THREE.CylinderGeometry(0.28, 0.34, 0.7, 16), builder.mat(type === 'ground' ? '#5a6962' : '#c5402f'), 0, 0.4, 0);
      height = 1;
      break;
    case 'label':
      builder.add(new THREE.SphereGeometry(0.22, 12, 8), builder.mat('#c98a3e'), 0, 0.2, 0);
      height = 0.6;
      break;
    case 'text':
      height = 0.2;
      break;
    default:
      chip();
  }

  return alive(builder, update, height, (Math.max(x0, -2.5) + Math.min(x1, 2.5)) / 2);
}

export function alive(builder: Builder, own: Model['update'], height: number, cx: number): Model {
  const base = builder.owned.map((material) => ({ m: material, color: material.color.clone(), emissive: material.emissive.clone() }));
  const soot = new THREE.Color('#3b342f');
  const heat = new THREE.Color('#ff5a1e');
  const smoke = [0, 1, 2, 3].map(() => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: '#c4ccc7', transparent: true, opacity: 0, depthWrite: false }));
    mesh.visible = false;
    builder.group.add(mesh);

    return mesh;
  });
  let stained = false;

  return {
    group: builder.group,
    height,
    update: (live, now) => {
      own(live, now);
      const burnt = (live?.failure ?? 0) > 0 && live?.failure !== FUSE_OPEN;
      const hot = !live?.failure && (live?.strain ?? 0) > 1;

      if (burnt || hot || stained) {
        base.forEach(({ m: material, color, emissive }) => {
          material.color.copy(color);

          if (burnt) {
            material.color.lerp(soot, 0.82);
            material.emissiveIntensity = 0;
          } else if (hot && emissive.getHex() === 0) {
            material.emissive.copy(heat);
            material.emissiveIntensity = Math.min((live!.strain! - 1) * 0.5, 0.6);
          } else if (emissive.getHex() === 0) {
            material.emissive.copy(emissive);
          }
        });
        stained = burnt || hot;
      }

      const puffing = burnt || (live?.strain ?? 0) > 1.15;
      smoke.forEach((mesh, index) => {
        mesh.visible = puffing;
        const phase = (now * 0.4 + index / 4) % 1;
        mesh.position.set(cx + Math.sin(now + index * 2) * 0.3 * phase, height * 0.7 + phase * 3.2, Math.cos(now * 1.2 + index) * 0.25 * phase);
        mesh.scale.setScalar(0.6 + phase * 1.5);
        (mesh.material as THREE.MeshBasicMaterial).opacity = Math.sin(Math.PI * phase) * 0.34;
      });
    },
  };
}
