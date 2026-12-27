import { tr } from '../i18n';
import * as THREE from 'three';
import type { Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { SEGMENTS } from '../engine/digital';
import { FUSE_OPEN } from '../engine/ratings';
import { bool, num } from '../engine/types';
import { canSize } from '../board/footprints';
import { MM, type Foot } from '../board/model';
import { alive, Builder, resistorBands, type Mat, type Model } from './parts3d';
import { LED_COLORS, LETTERS, LEVEL_COLORS } from './symbols';

/** How far the trimmed leads come out on the solder side. */
const TAIL = 1.3 * MM;
const EPOXY = '#34383a';

type V3 = [number, number, number];

/** Solid of revolution lying along x, from [position, radius] pairs in mm. */
function turnedX(builder: Builder, points: [number, number][], material: THREE.Material, y: number, x = 0): THREE.Mesh {
  return builder.add(new THREE.LatheGeometry(points.map(([at, radius]) => new THREE.Vector2(radius * MM, at * MM)), 32), material, x, y, 0, [0, 0, -Math.PI / 2]);
}

/** Solid of revolution standing up, from [height, radius] pairs in mm. */
function turnedY(builder: Builder, points: [number, number][], material: THREE.Material, x: number, z = 0, y = 0): THREE.Mesh {
  return builder.add(new THREE.LatheGeometry(points.map(([at, radius]) => new THREE.Vector2(radius * MM, at * MM)), 40), material, x, y, z);
}

function halo(builder: Builder, x: number, y: number, z: number, size: number): (color: THREE.Color, power: number) => void {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const otherCanvas = canvas.getContext('2d')!;
  const fade = otherCanvas.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,.75)');
  fade.addColorStop(0.35, 'rgba(255,255,255,.25)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  otherCanvas.fillStyle = fade;
  otherCanvas.fillRect(0, 0, 64, 64);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sprite.position.set(x, y, z);
  sprite.visible = false;
  // Light is not something you click on.
  sprite.raycast = () => undefined;
  builder.group.add(sprite);

  return (color, power) => {
    sprite.visible = power > 0.03;
    sprite.material.color.copy(color);
    sprite.material.opacity = Math.min(power, 1);
    sprite.scale.setScalar(size * (0.6 + 0.5 * Math.min(power, 1.6)));
  };
}

/** Model of a part as it is bought, in real proportions, standing on a board whose top is at y = 0. */
export function buildPackage(part: Part, foot: Foot, thickness: number): Model {
  const builder = new Builder();
  const { type, props } = part;
  const { pads, size, body } = foot;
  const under = -(thickness * MM + TAIL);
  const tin = builder.mat('#d2d5d3', { metalness: 0.85, roughness: 0.28 });
  const mid = (body[0] + body[2]) / 2;
  let height = 1.5;
  let update: Model['update'] = () => undefined;
  const lead = (x: number, z: number, top: number, radius = 0.3): void => builder.rod([x, under, z], [x, top, z], radius * MM, tin);
  const rods = (tall: number, reach: number, radius = 0.3): void => {
    lead(pads[0].x, 0, tall, radius);
    lead(pads[1].x, 0, tall, radius);
    builder.rod([pads[0].x, tall, 0], [mid - reach, tall, 0], radius * MM, tin);
    builder.rod([pads[1].x, tall, 0], [mid + reach, tall, 0], radius * MM, tin);
    [0, 1].forEach((side) => builder.add(new THREE.SphereGeometry(radius * MM, 10, 8), tin, pads[side].x, tall, 0));
  };
  const plastic = (color = EPOXY): Mat => builder.mat(color, { roughness: 0.62 });
  const nominal = num(props, 'inom', 0.02);

  switch (foot.kind) {
    case 'axial': {
      const radius = size / 2;
      const long = ((body[2] - body[0]) / MM) / 2;
      const tall = (radius + 0.35) * MM;
      rods(tall, long * MM * 0.96);
      const paint = builder.mat(size >= 4 ? '#8fa7ad' : size >= 3 ? '#78a6c4' : '#d9c092', { roughness: 0.42 });
      turnedX(builder, [[-long, 0.3], [-long + 0.15, radius * 0.7], [-long + 0.6, radius], [-long + 1.3, radius * 0.98], [-long + 1.9, radius * 0.84], [long - 1.9, radius * 0.84], [long - 1.3, radius * 0.98], [long - 0.6, radius], [long - 0.15, radius * 0.7], [long, 0.3]], paint, tall, mid);
      const colors = resistorBands(num(props, 'r', 1e3));
      const span = long * 2 - 1.9;
      colors.forEach((color, index) => {
        const at = index === 3 ? long - 0.95 : index === 0 ? -long + 0.95 : -span * 0.22 + (index - 1) * span * 0.24;
        const thick = index === 0 || index === 3 ? radius * 1.012 : radius * 0.86;
        turnedX(builder, [[at - 0.32, thick], [at + 0.32, thick]], builder.mat(color, index === 3 ? { metalness: 0.5, roughness: 0.35 } : { roughness: 0.42 }), tall, mid);
      });
      height = tall + radius * MM;
      break;
    }

    case 'cement':
      rods(4.5 * MM, (body[2] - body[0]) / 2, 0.4);
      builder.box(body[2] - body[0], 9 * MM, 9 * MM, builder.mat('#e9e5da', { roughness: 0.9 }), mid, 4.8 * MM, 0);
      builder.text([formatValue(size, 'W'), formatValue(num(props, 'r', 1e3), 'Ω')], mid, 9.35 * MM, 0, 9 * MM, '#3a3f3c');
      height = 9.5 * MM;
      break;
    case 'diode': {
      const radius = size / 2;
      const long = ((body[2] - body[0]) / MM) / 2;
      const tall = (radius + 0.3) * MM;
      rods(tall, long * MM * 0.97, size > 5 ? 0.6 : size > 2 ? 0.4 : 0.25);
      const glass = size < 2;
      turnedX(builder, [[-long, 0.3], [-long + 0.15, radius * (glass ? 0.75 : 0.94)], [-long + 0.5, radius], [long - 0.5, radius], [long - 0.15, radius * (glass ? 0.75 : 0.94)], [long, 0.3]], glass ? builder.mat('#d9793a', { transparent: true, opacity: 0.72, roughness: 0.08 }) : plastic(), tall, mid);

      if (glass) {
        turnedX(builder, [[-long * 0.6, 0.35], [-0.1, 0.35]], tin, tall, mid);
        turnedX(builder, [[0.1, 0.35], [long * 0.6, 0.35]], tin, tall, mid);
      }

      turnedX(builder, [[long * 0.5, radius * 1.012], [long * 0.75, radius * 1.012]], builder.mat(glass ? '#2e3133' : '#d6d9d7', { roughness: 0.5 }), tall, mid);
      height = tall + radius * MM;
      break;
    }

    case 'fuse': {
      const tall = 5 * MM;
      const glass = builder.mat('#e3eef0', { transparent: true, opacity: 0.32, roughness: 0.04 });
      turnedX(builder, [[-9.6, 2.4], [9.6, 2.4]], glass, tall, mid);
      const cap = builder.mat('#d6d2c4', { metalness: 0.85, roughness: 0.25 });
      [-1, 1].forEach((sign) => {
        turnedX(builder, [[sign * 10, 0.01], [sign * 10, 2.55], [sign * 5.2, 2.55], [sign * 5.2, 0.01]].sort((left, right) => left[0] - right[0]) as [number, number][], cap, tall, mid);
        const x = mid + sign * 7.6 * MM;
        builder.box(5 * MM, 0.4 * MM, 6 * MM, tin, x, 0.3 * MM, 0);
        [-1, 1].forEach((side) => builder.box(5 * MM, 7.4 * MM, 0.35 * MM, tin, x, 4 * MM, side * 2.8 * MM));
      });
      lead(pads[0].x, 0, 0.2, 0.5);
      lead(pads[1].x, 0, 0.2, 0.5);
      const wire = builder.box(10.4 * MM, 0.12 * MM, 0.12 * MM, builder.mat('#c9ccca', { metalness: 0.8, roughness: 0.3 }), mid, tall, 0);
      update = (live) => {
        wire.visible = live?.failure !== FUSE_OPEN && (live?.visual ?? 0) !== 1;
        glass.color.set(wire.visible ? '#e3eef0' : '#77695c');
      };
      height = 8 * MM;
      break;
    }

    case 'disc': {
      const radius = size / 2;
      const y = (radius + 2) * MM;
      pads.forEach((pad) => {
        lead(pad.x, 0, 1.2 * MM, 0.25);
        builder.rod([pad.x, 1.2 * MM, 0], [mid + (pad.x - mid) * 0.45, y - radius * 0.5 * MM, 0], 0.25 * MM, tin);
      });
      const paint = builder.mat(type === 'varistor' ? '#2f6da8' : type === 'ntc' ? '#3d4a44' : '#cf7f32', { roughness: 0.38 });
      const mesh = builder.add(new THREE.SphereGeometry(radius * MM, 32, 20), paint, mid, y, 0);
      mesh.scale.set(1, 1, type === 'varistor' ? 0.3 : 0.36);
      height = y + radius * MM;
      const code = type === 'capacitor' ? capCode(num(props, 'c', 1e-6)) : '';

      if (code) {
        builder.text([code], mid, y, 0, radius * 1.1 * MM, '#4a2f16');
        const face = builder.group.children.at(-1)!;
        face.rotation.set(0, 0, 0);
        face.position.z = radius * 0.37 * MM;
      }

      break;
    }

    case 'film': {
      pads.forEach((pad) => lead(pad.x, 0, 0.1, 0.35));
      const [width, depth] = [body[2] - body[0], body[3] - body[1]];
      builder.add(rounded(width, 12 * MM, depth, 0.5 * MM), builder.mat('#b8392c', { roughness: 0.35 }), mid, 6.2 * MM, 0);
      builder.text([formatValue(num(props, 'c', 1e-6), 'F'), `${formatValue(num(props, 'vmax', 250), 'V')}`], mid, 12.25 * MM, 0, width * 0.42, '#f3ddd4');
      height = 12.3 * MM;
      break;
    }

    case 'electrolytic': {
      const [diameter, tall] = canSize(num(props, 'c', 1e-6));
      const radius = diameter / 2;
      pads.forEach((pad) => lead(pad.x, 0, 0.3 * MM, 0.3));
      const sleeve = builder.mat(diameter > 12 ? '#2d3f5c' : '#32527a', { roughness: 0.34 });
      const can = builder.mat('#d5d8d6', { metalness: 0.85, roughness: 0.3 });
      turnedY(builder, [[0.3, 0.01], [0.3, radius * 0.94], [0.7, radius], [1.6, radius], [2, radius * 0.93], [2.5, radius], [tall - 0.6, radius], [tall - 0.15, radius * 0.96], [tall, radius * 0.86]], sleeve, mid);
      turnedY(builder, [[tall - 0.1, radius * 0.87], [tall - 0.12, 0.01]], can, mid);
      [0, Math.PI / 2].forEach((turn) => {
        const mesh = builder.box(radius * 1.3 * MM, 0.04 * MM, 0.16 * MM, builder.mat('#8d9492', { metalness: 0.6, roughness: 0.5 }), mid, (tall - 0.06) * MM, 0);
        mesh.rotation.y = turn;
      });
      height = tall * MM;

      if (!bool(props, 'polar')) {
        break;
      }

      const stripe = builder.mat('#d8dde0', { roughness: 0.4, side: THREE.DoubleSide });
      builder.add(new THREE.CylinderGeometry(radius * 1.008 * MM, radius * 1.008 * MM, (tall - 3.4) * MM, 12, 1, true, Math.PI / 2 - 0.42, 0.84), stripe, mid, (tall / 2 + 0.95) * MM, 0);

      for (let y = 4; y < tall - 1.6; y += Math.max(tall / 5, 2.2)) {
        builder.box(0.06 * MM, 0.3 * MM, radius * 0.42 * MM, builder.mat('#34506e'), mid + radius * 1.01 * MM, y * MM, 0);
      }

      break;
    }

    case 'radialcoil': {
      const radius = size / 2;
      pads.forEach((pad) => lead(pad.x, 0, 0.8 * MM, 0.4));
      const ferrite = builder.mat('#4b4f50', { roughness: 0.75 });
      turnedY(builder, [[0.4, 0.01], [0.4, radius], [1.8, radius], [1.9, radius * 0.55]], ferrite, mid);
      turnedY(builder, [[radius * 1.5 - 0.1, radius * 0.55], [radius * 1.5, radius], [radius * 1.5 + 1.3, radius], [radius * 1.5 + 1.4, 0.01]], ferrite, mid);
      const copper = builder.mat('#c1682f', { metalness: 0.75, roughness: 0.32 });

      for (let y = 2.1; y < radius * 1.5 - 0.1; y += 0.62) {
        builder.add(new THREE.TorusGeometry(radius * 0.82 * MM, 0.32 * MM, 8, 40), copper, mid, y * MM, 0, [Math.PI / 2, 0, 0]);
      }

      builder.text([capCode(num(props, 'l', 1e-3) * 1e-6)], mid, (radius * 1.5 + 1.45) * MM, 0, radius * MM, '#d5d8d6');
      height = (radius * 1.5 + 1.5) * MM;
      break;
    }

    case 'pot': {
      pads.forEach((pad) => {
        lead(pad.x, pad.y, 1.5 * MM, 0.4);
        builder.rod([pad.x, 1.5 * MM, pad.y], [pad.x, 1.5 * MM, 2], 0.4 * MM, tin);
      });
      builder.add(rounded(4.6, 5 * MM, 4.6, 0.12), builder.mat('#4a6a4e', { roughness: 0.5 }), 0, 2.7 * MM, 0);
      builder.box(4.3, 0.4 * MM, 4.3, tin, 0, 5.3 * MM, 0);
      turnedY(builder, [[5.4, 3.4], [9, 3.4], [9, 0.01]], builder.mat('#d5d8d6', { metalness: 0.85, roughness: 0.3 }), 0);
      const knob = new THREE.Group();
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(5.6 * MM, 6.2 * MM, 9 * MM, 24, 1), builder.mat('#454b4e', { roughness: 0.5, flatShading: true }));
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.8 * MM, 0.3 * MM, 5 * MM), builder.mat('#f0efe8'));
      cap.position.y = 14 * MM;
      cap.castShadow = true;
      mark.position.set(0, 18.6 * MM, -2.8 * MM);
      knob.add(cap, mark);
      knob.rotation.y = (0.5 - num(props, 'pos', 0.5)) * 4.7;
      builder.group.add(knob);
      height = 18.8 * MM;
      break;
    }

    case 'transformer': {
      pads.forEach((pad) => lead(pad.x, pad.y, MM, 0.5));
      builder.box(11.4, 1.6 * MM, 9.4, plastic('#3f4546'), 0, 1.1 * MM, 0);
      const steel = builder.mat('#9aa09f', { metalness: 0.7, roughness: 0.45 });

      for (let index = 0; index < 9; index += 1) {
        builder.box(11.4, 24 * MM, MM, index % 2 ? steel : builder.mat('#868c8b', { metalness: 0.7, roughness: 0.5 }), 0, 14 * MM, (index - 4) * 1.05 * MM);
      }

      builder.add(rounded(7.4, 15 * MM, 8.6, 0.3), builder.mat('#d6a93c', { roughness: 0.5 }), 0, 14 * MM, 0);
      builder.text([tr('XFMR')], 0, 26.1 * MM, 0, 9 * MM, '#3a3f3c');
      height = 26.5 * MM;
      break;
    }

    case 'led': {
      if (type === 'ldr') {
        pads.forEach((pad) => lead(pad.x, 0, 3 * MM, 0.25));
        turnedY(builder, [[3, 0.01], [3, 2.5], [4.6, 2.5], [4.7, 0.01]], builder.mat('#e0ddd2', { roughness: 0.5 }), mid);
        turnedY(builder, [[4.72, 2.1], [4.73, 0.01]], builder.mat('#c99c46', { roughness: 0.6 }), mid);
        [-1.4, -0.7, 0, 0.7, 1.4].forEach((z, index) => builder.box(3 * MM, 0.05 * MM, 0.22 * MM, builder.mat('#b5532c'), mid + (index % 2 ? 0.2 : -0.2) * MM, 4.76 * MM, z * MM));
        height = 5 * MM;
        break;
      }

      const sensor = type === 'phototransistor';
      const first = sensor ? '#6e7b86' : type === 'probe' ? '#ff4b3e' : LED_COLORS[String(props.color)] ?? LED_COLORS.red;
      const second = LED_COLORS[String(props.color2)] ?? first;
      const radius = size / 2;
      const base = 4 * MM;
      const lens = builder.mat(type === 'ledbi' ? '#f0f1ee' : first, { transparent: true, opacity: 0.66, roughness: 0.12, emissive: first, emissiveIntensity: 0, depthWrite: false });
      turnedY(builder, [[0, 0.01], [0, radius * 1.16], [1, radius * 1.16], [1.05, radius], [size * 1.12, radius], ...[0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.55].map((at): [number, number] => [size * 1.12 + radius * Math.sin(at), Math.max(radius * Math.cos(at), 0.01)])], lens, mid, 0, base);
      // Anvil and post inside the lens.
      builder.rod([pads[0].x, under, 0], [pads[0].x, base, 0], 0.25 * MM, tin);
      builder.rod([pads[1].x, under, 0], [pads[1].x, base, 0], 0.25 * MM, tin);
      builder.box(0.5 * MM, size * 0.75 * MM, 0.4 * MM, tin, mid - 0.22 * radius * MM * 2, base + size * 0.38 * MM, 0);
      builder.box(radius * 0.8 * MM, size * 0.62 * MM, 0.4 * MM, tin, mid + radius * 0.42 * MM, base + size * 0.36 * MM, 0);
      const glow = halo(builder, mid, base + size * MM, 0, size * 1.5 * MM * 2);
      const tone = new THREE.Color();
      update = (live) => {
        const current = live?.i[0] ?? 0;
        const power = sensor || props.color === 'ir' ? 0 : type === 'probe' ? (live?.level[0] === 1 ? 1 : 0) : Math.min(Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(current) : current, 0) / nominal), 1.8) * (1 - 0.6 * (live?.wear ?? 0));
        lens.emissive.set(current < 0 ? second : first);
        lens.emissiveIntensity = power * 1.3;
        lens.opacity = 0.66 + 0.2 * Math.min(power, 1);
        glow(tone.set(current < 0 ? second : first), live?.failure ? 0 : power);
      };
      height = base + size * 1.7 * MM;
      break;
    }

    case 'smdled':
    case 'powerled':
    case 'filament': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
      const shine = builder.mat(color, { roughness: 0.25, emissive: color, emissiveIntensity: 0 });
      let glowAt = 0.8;

      if (foot.kind === 'smdled') {
        builder.add(rounded(3.5 * MM, 1.1 * MM, 2.8 * MM, 0.08), builder.mat('#eceae2'), mid, 0.65 * MM, 0);
        builder.box(2.4 * MM, 0.1 * MM, 2 * MM, shine, mid, 1.22 * MM, 0);
        pads.forEach((pad) => lead(pad.x, 0, 0.2 * MM, 0.2));
      } else if (foot.kind === 'powerled') {
        builder.add(new THREE.CylinderGeometry(10 * MM, 10 * MM, 1.6 * MM, 6), builder.mat('#dfe2e0', { metalness: 0.5, roughness: 0.35 }), mid, 0.9 * MM, 0);
        turnedY(builder, [[1.7, 4], [3.6, 4], [3.7, 0.01]], builder.mat('#ecebe4'), mid);
        builder.add(new THREE.SphereGeometry(2.8 * MM, 28, 14, 0, 7, 0, Math.PI / 2), shine, mid, 3.6 * MM, 0);
        pads.forEach((pad) => {
          lead(pad.x, 0, 1.4, 0.4);
          builder.rod([pad.x, 1.4, 0], [mid + Math.sign(pad.x - mid) * 7 * MM, 1.8 * MM, 0], 0.5 * MM, builder.mat(pad.x < mid ? '#c2412f' : '#44494b'));
        });
        glowAt = 6 * MM;
      } else {
        rods(3 * MM, 13 * MM, 0.35);
        builder.add(new THREE.CapsuleGeometry(0.9 * MM, 24 * MM, 6, 14), shine, mid, 3 * MM, 0, [0, 0, Math.PI / 2]);
        glowAt = 3 * MM;
      }

      const glow = halo(builder, mid, glowAt, 0, foot.kind === 'powerled' ? 11 : 5);
      const tone = new THREE.Color(color);
      update = (live) => {
        const power = props.color === 'ir' ? 0 : Math.min(Math.sqrt(Math.max(live?.i[0] ?? 0, 0) / nominal), 1.8);
        shine.emissiveIntensity = power * 1.5;
        glow(tone, live?.failure ? 0 : power);
      };
      height = 1.4;
      break;
    }

    case 'rgbled': {
      const lens = builder.mat('#eef0ee', { transparent: true, opacity: 0.6, roughness: 0.12, emissiveIntensity: 0, depthWrite: false });
      turnedY(builder, [[0, 0.01], [0, 2.9], [1, 2.9], [1.05, 2.5], [5.6, 2.5], ...[0.2, 0.5, 0.8, 1.1, 1.35, 1.55].map((at): [number, number] => [5.6 + 2.5 * Math.sin(at), Math.max(2.5 * Math.cos(at), 0.01)])], lens, mid, 0, 4 * MM);
      pads.forEach((pad) => {
        lead(pad.x, 0, 1.5 * MM, 0.25);
        builder.rod([pad.x, 1.5 * MM, 0], [mid + (pad.x - mid) * 0.5, 4 * MM, 0], 0.25 * MM, tin);
        builder.rod([mid + (pad.x - mid) * 0.5, 4 * MM, 0], [mid + (pad.x - mid) * 0.5, 7 * MM, 0], 0.22 * MM, tin);
      });
      const glow = halo(builder, mid, 9 * MM, 0, 7);
      update = (live) => {
        const share = [0, 1, 2].map((channel) => Math.min(Math.sqrt(Math.abs(live?.i[channel] ?? 0) / nominal), 1.4));
        const top = Math.max(...share, 1e-6);
        lens.emissive.setRGB(share[0] / top, share[1] / top, share[2] / top);
        lens.emissiveIntensity = top > 0.02 ? top * 1.4 : 0;
        glow(lens.emissive, live?.failure ? 0 : top);
      };
      height = 13 * MM;
      break;
    }

    case 'to92': {
      pads.forEach((pad) => {
        lead(pad.x, 0, 2.5 * MM, 0.25);
        builder.rod([pad.x, 2.5 * MM, 0], [pad.x * 0.5, 5 * MM, 0], 0.25 * MM, tin);
      });
      const shape = new THREE.Shape();
      const radius = 2.3 * MM;
      shape.absarc(0, 0, radius, -0.62, Math.PI + 0.62, false);
      shape.closePath();
      builder.add(new THREE.ExtrudeGeometry(shape, { depth: 4.6 * MM, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 28 }), plastic(), 0, 4.8 * MM, 0, [-Math.PI / 2, 0, 0]);
      const name = LETTERS[type] ?? type.toUpperCase();
      builder.text([name], 0, 7.1 * MM, 0, Math.min(3.2, name.length * 1.1) * MM, '#cdd2cf');
      const face = builder.group.children.at(-1)!;
      face.rotation.set(0, 0, 0);
      face.position.z = radius * Math.sin(0.62) + 0.03;
      height = 9.6 * MM;
      break;
    }

    case 'to220': {
      pads.forEach((pad) => {
        lead(pad.x, 0, 4 * MM, 0.42);
        builder.box(1.3 * MM, 3 * MM, 0.5 * MM, tin, pad.x, 3.4 * MM, 0);
      });
      builder.add(rounded(10 * MM, 9 * MM, 4.4 * MM, 0.08), plastic(), 0, 9.4 * MM, -0.2 * MM);
      const tab = new THREE.Shape();
      tab.moveTo(-5 * MM, 0);
      tab.lineTo(5 * MM, 0);
      tab.lineTo(5 * MM, 15.4 * MM);
      tab.lineTo(-5 * MM, 15.4 * MM);
      tab.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 12.6 * MM, 1.9 * MM, 0, Math.PI * 2);
      tab.holes.push(hole);
      builder.add(new THREE.ExtrudeGeometry(tab, { depth: 1.2 * MM, bevelEnabled: false, curveSegments: 24 }), tin, 0, 5 * MM, -3.4 * MM);
      builder.text([type === 'regulator' ? `78${String(Math.round(num(props, 'vout', 5))).padStart(2, '0')}` : LETTERS[type] ?? type.toUpperCase()], 0, 9.8 * MM, 0, 6 * MM, '#cdd2cf');
      const face = builder.group.children.at(-1)!;
      face.rotation.set(0, 0, 0);
      face.position.z = 2.05 * MM;
      height = 20 * MM;
      break;
    }

    case 'dip':
    case 'ledbar':
    case 'display':
      height = inline(builder, part, foot, under, tin, plastic, (along) => {
        update = along;
      });
      break;
    case 'bridge':
      pads.forEach((pad) => lead(pad.x, 0, 3 * MM, 0.45));
      builder.add(rounded(body[2] - body[0], 11 * MM, 3.6 * MM, 0.1), plastic(), mid, 8.4 * MM, 0);
      builder.text(['+  ~  ~  -'], mid, 9 * MM, 0, 14 * MM, '#cdd2cf');
      builder.group.children.at(-1)!.rotation.set(0, 0, 0);
      builder.group.children.at(-1)!.position.z = 1.9 * MM;
      height = 14 * MM;
      break;
    case 'relay': {
      pads.forEach((pad) => lead(pad.x, pad.y, 0.1, 0.45));
      builder.add(rounded(19 * MM, 15.4 * MM, 15.5 * MM, 0.18), builder.mat('#2f6fb3', { roughness: 0.32 }), 0, 8 * MM, 0);
      builder.text([tr('RELAY'), formatValue(num(props, 'r', 200), 'Ω')], 0, 15.8 * MM, 0, 10 * MM, '#eef3f6');
      const lamp = builder.mat('#7c2f28', { emissive: '#ff5a4d', emissiveIntensity: 0 });
      builder.add(new THREE.SphereGeometry(0.9 * MM, 14, 10), lamp, 3, 15.8 * MM, 2.3);
      update = (live) => {
        lamp.emissiveIntensity = live?.visual === 1 ? 1.6 : 0;
      };
      height = 16 * MM;
      break;
    }

    case 'slide': {
      pads.forEach((pad) => lead(pad.x, 0, 0.1, 0.35));
      builder.box(8.6 * MM, 4 * MM, 4.3 * MM, builder.mat('#d0d3d1', { metalness: 0.75, roughness: 0.35 }), 0, 2.2 * MM, 0);
      builder.box(5.4 * MM, 0.1 * MM, 2.2 * MM, plastic(), 0, 4.25 * MM, 0);
      const on = type === 'logicin' ? bool(props, 'on') : bool(props, 'closed');
      builder.add(rounded(2.6 * MM, 4 * MM, 2 * MM, 0.05), builder.mat('#eceae2'), (on ? 1.35 : -1.35) * MM, 6 * MM, 0);

      if (type === 'logicin') {
        builder.text(['0', '1'], 0, 0, 0, 0.01);
        const lamp = builder.mat('#5c7a6d', { emissive: LEVEL_COLORS[1], emissiveIntensity: 0 });
        builder.add(new THREE.SphereGeometry(0.7 * MM, 12, 8), lamp, 1.45, 4.2 * MM, 0);
        update = (live) => {
          lamp.emissiveIntensity = live?.level[0] === 1 ? 1.4 : 0;
        };
      }

      height = 8 * MM;
      break;
    }

    case 'tact': {
      pads.forEach((pad) => {
        lead(pad.x, pad.y, 0.8 * MM, 0.35);
        builder.rod([pad.x, 0.8 * MM, pad.y], [0.5 + Math.sign(pad.x - 0.5) * 3 * MM, 1.4 * MM, pad.y * 0.8], 0.35 * MM, tin);
      });
      builder.add(rounded(6 * MM, 3.4 * MM, 6 * MM, 0.08), plastic('#3b4043'), mid, 2 * MM, 0);
      builder.box(6 * MM, 0.25 * MM, 6 * MM, tin, mid, 3.8 * MM, 0);
      [-1, 1].forEach((x) => [-1, 1].forEach((z) => builder.add(new THREE.SphereGeometry(0.5 * MM, 10, 6), plastic(), mid + x * 2.3 * MM, 3.9 * MM, z * 2.3 * MM)));
      turnedY(builder, [[0, 1.75], [2.2, 1.75], [2.4, 1.5], [2.4, 0.01]], builder.mat('#c2412f', { roughness: 0.45 }), mid, 0, (bool(props, 'closed') ? 3.2 : 3.8) * MM);
      height = 6.4 * MM;
      break;
    }

    case 'terminal':
      buildTerminal(builder, under, tin);
      height = 10 * MM;
      break;
    case 'buzzer': {
      pads.forEach((pad) => lead(pad.x, 0, 0.1, 0.35));
      turnedY(builder, [[0.3, 0.01], [0.3, 6], [8.6, 6], [9.3, 5.4], [9.4, 1.3], [8, 1.2], [8, 0.01]], plastic('#3a3f41'), mid);
      builder.text(['+'], mid - 1.6, 9.5 * MM, 0, 2 * MM, '#e8ebe9');
      height = 9.6 * MM;
      break;
    }

    case 'oscillator':
      pads.forEach((pad) => lead(pad.x, pad.y, 0.1, 0.25));
      builder.add(rounded(12.6 * MM, 5.4 * MM, 12.6 * MM, 0.35), builder.mat('#d4d7d5', { metalness: 0.88, roughness: 0.26 }), 0.5, 3 * MM, 0.5);
      builder.text(['OSC', formatValue(num(props, 'freq', 1), 'Hz')], 0.5, 5.75 * MM, 0.5, 7 * MM, '#4a504d');
      height = 5.8 * MM;
      break;
    default:
  }

  return alive(builder, update, height, mid);
}

/** 104 for 100 nF: two digits and the number of zeros, in picofarads. */
function capCode(farads: number): string {
  const pico = farads * 1e12;

  if (!(pico >= 10)) {
    return String(Math.max(Math.round(pico), 1));
  }

  const zeros = Math.floor(Math.log10(pico) + 1e-9) - 1;
  const digits = Math.round(pico / 10 ** zeros);

  return digits >= 100 ? `10${zeros + 1}` : `${digits}${zeros}`;
}

function rounded(width: number, height: number, depth: number, radius: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const [x, y] = [width / 2 - radius, depth / 2 - radius];
  shape.absarc(x, y, radius, 0, Math.PI / 2);
  shape.absarc(-x, y, radius, Math.PI / 2, Math.PI);
  shape.absarc(-x, -y, radius, Math.PI, Math.PI * 1.5);
  shape.absarc(x, -y, radius, Math.PI * 1.5, Math.PI * 2);
  shape.closePath();
  const edge = Math.min(radius, height / 4, 0.06);

  return new THREE.ExtrudeGeometry(shape, { depth: height - 2 * edge, bevelEnabled: true, bevelSize: 0, bevelThickness: edge, bevelSegments: 1, curveSegments: 5 }).translate(0, 0, -(height - 2 * edge) / 2).rotateX(-Math.PI / 2);
}

export function buildTerminal(builder: Builder, under: number, tin: THREE.Material): void {
  const green = builder.mat('#2f8a57', { roughness: 0.45 });
  builder.box(7.6 * MM, 5 * MM, 10.2 * MM, green, 0, 2.6 * MM, 0);
  builder.box(5.2 * MM, 5 * MM, 10.2 * MM, green, 0.4 * MM, 7.4 * MM, 0);

  [-1, 1].forEach((z) => {
    builder.rod([0, under, z], [0, 0.2, z], 0.5 * MM, tin);
    builder.box(0.3 * MM, 3 * MM, 3.4 * MM, builder.mat('#4c5452'), -3.75 * MM, 2.8 * MM, z);
    builder.add(new THREE.CylinderGeometry(1.8 * MM, 1.8 * MM, 0.6 * MM, 20), tin, 0.4 * MM, 9.9 * MM, z);
    builder.box(3 * MM, 0.3 * MM, 0.5 * MM, builder.mat('#6d7472'), 0.4 * MM, 10.15 * MM, z);
  });
}

function inline(builder: Builder, part: Part, foot: Foot, under: number, tin: THREE.Material, plastic: (centre?: string) => Mat, follow: (along: Model['update']) => void): number {
  const { type, props } = part;
  const { pads, body } = foot;
  const [width, depth] = [body[2] - body[0], body[3] - body[1]];
  const [cx, cz] = [(body[0] + body[2]) / 2, (body[1] + body[3]) / 2];

  if (type === 'display7') {
    pads.forEach((pad) => builder.rod([pad.x, under, pad.y], [pad.x, 0.2, pad.y], 0.25 * MM, tin));
    builder.box(width, 7.6 * MM, depth, builder.mat('#ddddd4', { roughness: 0.6 }), cx, 4 * MM, cz);
    builder.box(width, 0.4 * MM, depth, plastic('#474c4e'), cx, 8 * MM, cz);
  } else {
    const inside = Math.sign;
    pads.forEach((pad) => {
      const spot = inside(pad.x - cx);
      builder.box(0.28 * MM, 0.35 - under, 0.5 * MM, tin, pad.x, (0.35 + under) / 2 + 0, pad.y);
      builder.box(0.28 * MM, 1.9 * MM, 1.4 * MM, tin, pad.x, 2.2 * MM, pad.y);
      builder.box(0.5, 0.28 * MM, 1.4 * MM, tin, pad.x - spot * 0.2, 3.1 * MM, pad.y);
    });

    if (foot.kind === 'dip') {
      const epoxy = plastic();
      builder.box(width * 0.98, 1.5 * MM, depth, epoxy, cx, 2.25 * MM, cz);
      builder.box(width * 0.93, 1.6 * MM, depth * 0.985, epoxy, cx, 3.75 * MM, cz);
      builder.add(new THREE.CylinderGeometry(0.8 * MM, 0.8 * MM, 0.05, 20, 1, false, -Math.PI / 2, Math.PI), plastic('#262a2b'), cx, 4.56 * MM, cz - depth / 2 + 0.04);
      builder.add(new THREE.CylinderGeometry(0.45 * MM, 0.45 * MM, 0.02, 16), plastic('#4a5052'), cx - width * 0.32, 4.57 * MM, cz - depth / 2 + 0.4);
      const name = { timer555: 'NE555', opamp: tr('OP-AMP'), optocoupler: 'PC817' }[type] ?? LETTERS[type] ?? type.toUpperCase();
      builder.text([name], cx, 4.6 * MM, cz, Math.min(depth * 0.7, 0.42 * name.length + 0.3), '#d3d8d5');
      // Reads along the chip, as printed ones do.
      builder.group.children.at(-1)!.rotation.set(-Math.PI / 2, 0, Math.PI / 2);

      return 4.7 * MM;
    }

    builder.box(width, 6 * MM, depth, plastic('#474c4e'), cx, 5 * MM, cz);
  }

  if (foot.kind === 'ledbar') {
    const color = LED_COLORS[String(props.color)] ?? LED_COLORS.red;
    const nominal = num(props, 'inom', 0.02);
    const cells = Array.from({ length: 10 }, (_, index) => {
      const material = builder.mat(color, { emissive: color, emissiveIntensity: 0, roughness: 0.3 });
      builder.box(width * 0.7, 0.06, 0.55, material, cx, 8.05 * MM, pads[index].y);

      return material;
    });
    follow((live) => cells.forEach((material, index) => {
      material.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[index] ?? 0, 0) / nominal), 1.8) * 1.5;
    }));

    return 8.2 * MM;
  }

  const height = Math.min(depth * 0.33, 2.5);
  const size = Math.min(height, width * 0.55);
  const top = type === 'display7' ? 8.3 * MM : 8.1 * MM;
  const bars = [[0, -height, 1], [size / 2, -height / 2, 0], [size / 2, height / 2, 0], [0, height, 1], [-size / 2, height / 2, 0], [-size / 2, -height / 2, 0], [0, 0, 1]].map(([x, z, flat]) => {
    const material = builder.mat('#7a6662', { emissive: '#ff4436', emissiveIntensity: 0, roughness: 0.4 });
    builder.box(flat ? size * 0.78 : 0.17 * size, 0.04, flat ? 0.17 * size : height * 0.8, material, cx + x + (z < 0 ? 0.08 : z > 0 ? -0.08 : 0), top, cz + z);

    return material;
  });
  follow((live) => {
    const level = live?.level ?? [];
    const bits = (count: number): number => level.slice(0, count).reduce((sum, bit, index) => sum + (bit === 1 ? 2 ** index : 0), 0);
    const mask = type === 'hexdisplay' ? (level.length > 0 && level.slice(0, 4).every((bit) => bit < 2) ? SEGMENTS[bits(4)] : 0) : bits(7);
    bars.forEach((material, index) => {
      material.emissiveIntensity = (mask >> index) & 1 ? 1.7 : 0;
    });
  });

  return top;
}

export interface Remote extends Model {
  /** Where each wire ends, in the coordinates of the group. */
  posts: [V3, V3];
  /** Depth on the table. */
  depth: number;
}

export function buildRemote(part: Part | null, volts: number): Remote {
  const builder = new Builder();
  const type = part?.type ?? 'supply';
  const props = part?.props ?? {};
  let update: Model['update'] = () => undefined;
  let posts: Remote['posts'];
  let depth = 8;
  let height = 6;
  const steel = builder.mat('#d0d3d1', { metalness: 0.85, roughness: 0.3 });

  if (type === 'battery' && num(props, 'v', 9) >= 7 && num(props, 'v', 9) <= 10) {
    const [length, tall, width] = [46 * MM, 17 * MM, 26 * MM];
    builder.add(rounded(length, tall, width, 0.5), builder.mat('#4a5357', { roughness: 0.35, metalness: 0.25 }), -length / 2 - 1, tall / 2, 0);
    builder.add(rounded(length * 0.3, tall * 1.004, width * 1.004, 0.5), builder.mat('#c98439', { roughness: 0.32, metalness: 0.45 }), -length * 0.15 - 1, tall / 2, 0);
    builder.text([formatValue(num(props, 'v', 9), 'V')], -length * 0.62 - 1, tall + 0.02, 0, 5.5, '#f0ead9');
    builder.box(0.5, tall * 0.86, width * 0.8, builder.mat('#3a3f41'), -0.7, tall / 2, 0);
    posts = [[-0.45, tall / 2, -2], [-0.45, tall / 2, 2]];
    depth = 13;
  } else if (type === 'battery') {
    const rated = num(props, 'v', 9);
    const cells = Math.min(Math.max(Math.round(rated / (rated > 3.4 && rated < 4.4 ? 4 : 1.5)), 1), 8);
    const length = 50 * MM;
    const radius = 7 * MM;
    depth = cells * (2 * radius + 0.3) + 4;
    builder.box(length + 3, 1.2 * MM, cells * (2 * radius + 0.3) + 0.8, builder.mat('#3f4547'), -length / 2 - 2, 0.3, 0);

    for (let index = 0; index < cells; index += 1) {
      const z = (index - (cells - 1) / 2) * (2 * radius + 0.3);
      const mesh = builder.add(new THREE.CylinderGeometry(radius, radius, length, 32), builder.mat('#4a5357', { roughness: 0.35, metalness: 0.2 }), -length / 2 - 2, radius + 0.55, z, [0, 0, Math.PI / 2]);
      mesh.castShadow = true;
      const way = index % 2 ? -1 : 1;
      builder.add(new THREE.CylinderGeometry(radius * 1.004, radius * 1.004, length * 0.28, 32), builder.mat('#c98439', { roughness: 0.32, metalness: 0.45 }), -length / 2 - 2 + way * length * 0.36, radius + 0.55, z, [0, 0, Math.PI / 2]);
      builder.add(new THREE.CylinderGeometry(radius * 0.38, radius * 0.38, 0.5, 20), steel, -length / 2 - 2 + way * (length / 2 + 0.2), radius + 0.55, z, [0, 0, Math.PI / 2]);
    }

    posts = [[-0.8, 0.8, -Math.min(depth / 2 - 3, 2)], [-0.8, 0.8, Math.min(depth / 2 - 3, 2)]];
  } else if (type === 'motor') {
    const radius = 12 * MM;
    turnedX(builder, [[-16, 0.01], [-16, 11], [-15, 12], [15, 12], [16, 11], [16, 0.01]], steel, radius + 0.4, -8);
    builder.box(9, 0.5, 6, builder.mat('#8b9390'), -8, 0.25, 0);
    const fan = new THREE.Group();
    const blade = builder.mat('#d08a3a', { roughness: 0.4 });

    for (let index = 0; index < 3; index += 1) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 6, 2), blade);
      mesh.position.set(0, Math.cos((index * 2 * Math.PI) / 3) * 3.6, Math.sin((index * 2 * Math.PI) / 3) * 3.6);
      mesh.rotation.set((index * 2 * Math.PI) / 3, 0.5, 0, 'XYZ');
      mesh.castShadow = true;
      fan.add(mesh);
    }

    fan.position.set(-16, radius + 0.4, 0);
    builder.group.add(fan);
    builder.rod([-14, radius + 0.4, 0], [-16.4, radius + 0.4, 0], 0.4, steel);
    let last = 0;
    update = (live, now) => {
      const speed = live && !live.failure ? live.visual : 0;
      fan.rotation.x += Math.sign(speed) * Math.min(Math.abs(speed) * 0.1, 14) * Math.min(now - last, 0.1);
      last = now;
    };
    posts = [[-1.4, radius + 2, -1.6], [-1.4, radius + 2, 1.6]];
    depth = 14;
    height = 11;
  } else if (type === 'lamp') {
    const glass = builder.mat('#f6f3e9', { transparent: true, opacity: 0.35, roughness: 0.05, emissive: '#ffc76a', emissiveIntensity: 0, depthWrite: false });
    turnedY(builder, [[0, 0.01], [0, 12], [4, 12], [6, 8], [18, 7.6]], builder.mat('#e6e3da'), -6);
    builder.add(new THREE.SphereGeometry(14 * MM, 32, 22), glass, -6, 29 * MM, 0);
    const wire = builder.mat('#a89a80', { emissive: '#ffb347', emissiveIntensity: 0 });
    builder.add(new THREE.TorusGeometry(4 * MM, 0.3 * MM, 8, 24, Math.PI), wire, -6, 27 * MM, 0);
    const glow = halo(builder, -6, 29 * MM, 0, 26);
    const tone = new THREE.Color('#ffc76a');
    update = (live) => {
      const brightness = live?.failure ? 0 : Math.sqrt(Math.max(live?.visual ?? 0, 0));
      glass.emissiveIntensity = Math.min(brightness, 1.4) * 0.8;
      glass.opacity = 0.35 + 0.4 * Math.min(brightness, 1);
      wire.emissiveIntensity = 3 * brightness;
      glow(tone, brightness * 0.7);
    };
    posts = [[-1.4, 0.7, -1.4], [-1.4, 0.7, 1.4]];
    depth = 14;
    height = 17;
  } else if (type === 'solar') {
    builder.add(new THREE.BoxGeometry(26, 0.5, 18), builder.mat('#cfd3d1', { metalness: 0.6, roughness: 0.4 }), -14.5, 3.4, 0, [0.3, 0, 0]);
    builder.add(new THREE.BoxGeometry(25, 0.54, 17), builder.mat('#25466f', { roughness: 0.12, metalness: 0.3 }), -14.5, 3.42, 0, [0.3, 0, 0]);
    Array.from({ length: 9 }, (_, index) => builder.add(new THREE.BoxGeometry(0.1, 0.56, 17), builder.mat('#cfd6da'), -26.5 + index * 3, 3.43, 0, [0.3, 0, 0]));
    builder.box(1, 5, 1, builder.mat('#8b9390'), -24, 2.2, -7);
    builder.box(1, 5, 1, builder.mat('#8b9390'), -5, 2.2, -7);
    posts = [[-1.4, 2.6, -1.5], [-1.4, 2.6, 1.5]];
    depth = 20;
  } else if (type === 'ledstrip') {
    const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
    builder.box(20, 0.12, 4, builder.mat('#f0eee6'), -11, 0.1, 0);
    const cells = [0, 1, 2].map((cell) => {
      const material = builder.mat(color, { emissive: color, emissiveIntensity: 0, roughness: 0.3 });
      builder.box(2, 0.6, 2, builder.mat('#e8e6de'), -17 + cell * 6, 0.4, 0);
      builder.add(new THREE.CylinderGeometry(0.75, 0.75, 0.08, 24), material, -17 + cell * 6, 0.72, 0);

      return material;
    });
    update = (live) => cells.forEach((material) => {
      material.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[0] ?? 0, 0) / num(props, 'inom', 0.02)), 1.8) * 1.6;
    });
    posts = [[-1.2, 0.25, -1.2], [-1.2, 0.25, 1.2]];
    height = 1;
  } else {
    const meter = type === 'voltmeter' || type === 'ammeter';
    const [length, tall, width] = meter ? [18, 7, 13] : [24, 10, 17];
    builder.add(rounded(length, tall, width, 0.5), builder.mat(meter ? '#d0a22c' : '#8d9a95', { roughness: 0.5 }), -length / 2 - 1, tall / 2 + 0.3, 0);
    builder.box(length * 0.62, 0.06, width * 0.52, builder.mat('#26332d', { roughness: 0.25 }), -length * 0.62, tall + 0.32, -width * 0.08);
    const text = type === 'supply' ? formatValue(volts, 'V') : type === 'rail' ? formatValue(num(props, 'v', 5), 'V') : type === 'vdc' ? formatValue(num(props, 'v', 5), 'V') : type === 'idc' ? formatValue(num(props, 'i', 0), 'A') : type === 'vac' || type === 'function' ? `~${formatValue(num(props, 'freq', 60), 'Hz')}` : '0';
    const write = builder.text([text], -length * 0.62, tall + 0.37, -width * 0.08, length * 0.52, '#a9f0c4', 170);

    if (meter) {
      update = (live) => write([live ? formatValue(live.visual, type === 'voltmeter' ? 'V' : 'A') : '---']);
    }

    posts = [[-0.4, 2.6, -2], [-0.4, 2.6, 2]];
    [0, 1].forEach((side) => {
      builder.add(new THREE.CylinderGeometry(0.75, 0.75, 1.6, 20), builder.mat(side === 0 ? '#c2412f' : '#4a5053', { roughness: 0.4 }), -0.8, 2.6, side === 0 ? -2 : 2, [0, 0, Math.PI / 2]);
    });
    depth = width + 2;
    height = tall;
  }

  return { ...alive(builder, update, height, -8), posts, depth };
}
