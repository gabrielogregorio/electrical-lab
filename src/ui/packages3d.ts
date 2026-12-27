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
function turnedX(b: Builder, points: [number, number][], material: THREE.Material, y: number, x = 0): THREE.Mesh {
  return b.add(new THREE.LatheGeometry(points.map(([at, r]) => new THREE.Vector2(r * MM, at * MM)), 32), material, x, y, 0, [0, 0, -Math.PI / 2]);
}

/** Solid of revolution standing up, from [height, radius] pairs in mm. */
function turnedY(b: Builder, points: [number, number][], material: THREE.Material, x: number, z = 0, y = 0): THREE.Mesh {
  return b.add(new THREE.LatheGeometry(points.map(([at, r]) => new THREE.Vector2(r * MM, at * MM)), 40), material, x, y, z);
}

function halo(b: Builder, x: number, y: number, z: number, size: number): (color: THREE.Color, power: number) => void {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d')!;
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,.75)');
  fade.addColorStop(0.35, 'rgba(255,255,255,.25)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.position.set(x, y, z);
  s.visible = false;
  // Light is not something you click on.
  s.raycast = () => undefined;
  b.group.add(s);

  return (color, power) => {
    s.visible = power > 0.03;
    s.material.color.copy(color);
    s.material.opacity = Math.min(power, 1);
    s.scale.setScalar(size * (0.6 + 0.5 * Math.min(power, 1.6)));
  };
}

/** Model of a part as it is bought, in real proportions, standing on a board whose top is at y = 0. */
export function buildPackage(part: Part, foot: Foot, thickness: number): Model {
  const b = new Builder();
  const { type, props } = part;
  const { pads, size, body } = foot;
  const under = -(thickness * MM + TAIL);
  const tin = b.mat('#d2d5d3', { metalness: 0.85, roughness: 0.28 });
  const mid = (body[0] + body[2]) / 2;
  let height = 1.5;
  let update: Model['update'] = () => undefined;
  const lead = (x: number, z: number, top: number, r = 0.3): void => b.rod([x, under, z], [x, top, z], r * MM, tin);
  const rods = (h: number, reach: number, r = 0.3): void => {
    lead(pads[0].x, 0, h, r);
    lead(pads[1].x, 0, h, r);
    b.rod([pads[0].x, h, 0], [mid - reach, h, 0], r * MM, tin);
    b.rod([pads[1].x, h, 0], [mid + reach, h, 0], r * MM, tin);
    [0, 1].forEach((k) => b.add(new THREE.SphereGeometry(r * MM, 10, 8), tin, pads[k].x, h, 0));
  };
  const plastic = (color = EPOXY): Mat => b.mat(color, { roughness: 0.62 });
  const nominal = num(props, 'inom', 0.02);

  switch (foot.kind) {
    case 'axial': {
      const r = size / 2;
      const long = ((body[2] - body[0]) / MM) / 2;
      const h = (r + 0.35) * MM;
      rods(h, long * MM * 0.96);
      const paint = b.mat(size >= 4 ? '#8fa7ad' : size >= 3 ? '#78a6c4' : '#d9c092', { roughness: 0.42 });
      turnedX(b, [[-long, 0.3], [-long + 0.15, r * 0.7], [-long + 0.6, r], [-long + 1.3, r * 0.98], [-long + 1.9, r * 0.84], [long - 1.9, r * 0.84], [long - 1.3, r * 0.98], [long - 0.6, r], [long - 0.15, r * 0.7], [long, 0.3]], paint, h, mid);
      const colors = resistorBands(num(props, 'r', 1e3));
      const span = long * 2 - 1.9;
      colors.forEach((c, k) => {
        const at = k === 3 ? long - 0.95 : k === 0 ? -long + 0.95 : -span * 0.22 + (k - 1) * span * 0.24;
        const thick = k === 0 || k === 3 ? r * 1.012 : r * 0.86;
        turnedX(b, [[at - 0.32, thick], [at + 0.32, thick]], b.mat(c, k === 3 ? { metalness: 0.5, roughness: 0.35 } : { roughness: 0.42 }), h, mid);
      });
      height = h + r * MM;
      break;
    }

    case 'cement':
      rods(4.5 * MM, (body[2] - body[0]) / 2, 0.4);
      b.box(body[2] - body[0], 9 * MM, 9 * MM, b.mat('#e9e5da', { roughness: 0.9 }), mid, 4.8 * MM, 0);
      b.text([formatValue(size, 'W'), formatValue(num(props, 'r', 1e3), 'Ω')], mid, 9.35 * MM, 0, 9 * MM, '#3a3f3c');
      height = 9.5 * MM;
      break;
    case 'diode': {
      const r = size / 2;
      const long = ((body[2] - body[0]) / MM) / 2;
      const h = (r + 0.3) * MM;
      rods(h, long * MM * 0.97, size > 5 ? 0.6 : size > 2 ? 0.4 : 0.25);
      const glass = size < 2;
      turnedX(b, [[-long, 0.3], [-long + 0.15, r * (glass ? 0.75 : 0.94)], [-long + 0.5, r], [long - 0.5, r], [long - 0.15, r * (glass ? 0.75 : 0.94)], [long, 0.3]], glass ? b.mat('#d9793a', { transparent: true, opacity: 0.72, roughness: 0.08 }) : plastic(), h, mid);

      if (glass) {
        turnedX(b, [[-long * 0.6, 0.35], [-0.1, 0.35]], tin, h, mid);
        turnedX(b, [[0.1, 0.35], [long * 0.6, 0.35]], tin, h, mid);
      }

      turnedX(b, [[long * 0.5, r * 1.012], [long * 0.75, r * 1.012]], b.mat(glass ? '#2e3133' : '#d6d9d7', { roughness: 0.5 }), h, mid);
      height = h + r * MM;
      break;
    }

    case 'fuse': {
      const h = 5 * MM;
      const glass = b.mat('#e3eef0', { transparent: true, opacity: 0.32, roughness: 0.04 });
      turnedX(b, [[-9.6, 2.4], [9.6, 2.4]], glass, h, mid);
      const cap = b.mat('#d6d2c4', { metalness: 0.85, roughness: 0.25 });
      [-1, 1].forEach((s) => {
        turnedX(b, [[s * 10, 0.01], [s * 10, 2.55], [s * 5.2, 2.55], [s * 5.2, 0.01]].sort((p, q) => p[0] - q[0]) as [number, number][], cap, h, mid);
        const x = mid + s * 7.6 * MM;
        b.box(5 * MM, 0.4 * MM, 6 * MM, tin, x, 0.3 * MM, 0);
        [-1, 1].forEach((k) => b.box(5 * MM, 7.4 * MM, 0.35 * MM, tin, x, 4 * MM, k * 2.8 * MM));
      });
      lead(pads[0].x, 0, 0.2, 0.5);
      lead(pads[1].x, 0, 0.2, 0.5);
      const wire = b.box(10.4 * MM, 0.12 * MM, 0.12 * MM, b.mat('#c9ccca', { metalness: 0.8, roughness: 0.3 }), mid, h, 0);
      update = (live) => {
        wire.visible = live?.failure !== FUSE_OPEN && (live?.visual ?? 0) !== 1;
        glass.color.set(wire.visible ? '#e3eef0' : '#77695c');
      };
      height = 8 * MM;
      break;
    }

    case 'disc': {
      const r = size / 2;
      const y = (r + 2) * MM;
      pads.forEach((p) => {
        lead(p.x, 0, 1.2 * MM, 0.25);
        b.rod([p.x, 1.2 * MM, 0], [mid + (p.x - mid) * 0.45, y - r * 0.5 * MM, 0], 0.25 * MM, tin);
      });
      const paint = b.mat(type === 'varistor' ? '#2f6da8' : type === 'ntc' ? '#3d4a44' : '#cf7f32', { roughness: 0.38 });
      const m = b.add(new THREE.SphereGeometry(r * MM, 32, 20), paint, mid, y, 0);
      m.scale.set(1, 1, type === 'varistor' ? 0.3 : 0.36);
      height = y + r * MM;
      const code = type === 'capacitor' ? capCode(num(props, 'c', 1e-6)) : '';

      if (code) {
        b.text([code], mid, y, 0, r * 1.1 * MM, '#4a2f16');
        const face = b.group.children.at(-1)!;
        face.rotation.set(0, 0, 0);
        face.position.z = r * 0.37 * MM;
      }

      break;
    }

    case 'film': {
      pads.forEach((p) => lead(p.x, 0, 0.1, 0.35));
      const [w, d] = [body[2] - body[0], body[3] - body[1]];
      b.add(rounded(w, 12 * MM, d, 0.5 * MM), b.mat('#b8392c', { roughness: 0.35 }), mid, 6.2 * MM, 0);
      b.text([formatValue(num(props, 'c', 1e-6), 'F'), `${formatValue(num(props, 'vmax', 250), 'V')}`], mid, 12.25 * MM, 0, w * 0.42, '#f3ddd4');
      height = 12.3 * MM;
      break;
    }

    case 'electrolytic': {
      const [d, h] = canSize(num(props, 'c', 1e-6));
      const r = d / 2;
      pads.forEach((p) => lead(p.x, 0, 0.3 * MM, 0.3));
      const sleeve = b.mat(d > 12 ? '#2d3f5c' : '#32527a', { roughness: 0.34 });
      const can = b.mat('#d5d8d6', { metalness: 0.85, roughness: 0.3 });
      turnedY(b, [[0.3, 0.01], [0.3, r * 0.94], [0.7, r], [1.6, r], [2, r * 0.93], [2.5, r], [h - 0.6, r], [h - 0.15, r * 0.96], [h, r * 0.86]], sleeve, mid);
      turnedY(b, [[h - 0.1, r * 0.87], [h - 0.12, 0.01]], can, mid);
      [0, Math.PI / 2].forEach((t) => {
        const m = b.box(r * 1.3 * MM, 0.04 * MM, 0.16 * MM, b.mat('#8d9492', { metalness: 0.6, roughness: 0.5 }), mid, (h - 0.06) * MM, 0);
        m.rotation.y = t;
      });
      height = h * MM;

      if (!bool(props, 'polar')) {
        break;
      }

      const stripe = b.mat('#d8dde0', { roughness: 0.4, side: THREE.DoubleSide });
      b.add(new THREE.CylinderGeometry(r * 1.008 * MM, r * 1.008 * MM, (h - 3.4) * MM, 12, 1, true, Math.PI / 2 - 0.42, 0.84), stripe, mid, (h / 2 + 0.95) * MM, 0);

      for (let y = 4; y < h - 1.6; y += Math.max(h / 5, 2.2)) {
        b.box(0.06 * MM, 0.3 * MM, r * 0.42 * MM, b.mat('#34506e'), mid + r * 1.01 * MM, y * MM, 0);
      }

      break;
    }

    case 'radialcoil': {
      const r = size / 2;
      pads.forEach((p) => lead(p.x, 0, 0.8 * MM, 0.4));
      const ferrite = b.mat('#4b4f50', { roughness: 0.75 });
      turnedY(b, [[0.4, 0.01], [0.4, r], [1.8, r], [1.9, r * 0.55]], ferrite, mid);
      turnedY(b, [[r * 1.5 - 0.1, r * 0.55], [r * 1.5, r], [r * 1.5 + 1.3, r], [r * 1.5 + 1.4, 0.01]], ferrite, mid);
      const copper = b.mat('#c1682f', { metalness: 0.75, roughness: 0.32 });

      for (let y = 2.1; y < r * 1.5 - 0.1; y += 0.62) {
        b.add(new THREE.TorusGeometry(r * 0.82 * MM, 0.32 * MM, 8, 40), copper, mid, y * MM, 0, [Math.PI / 2, 0, 0]);
      }

      b.text([capCode(num(props, 'l', 1e-3) * 1e-6)], mid, (r * 1.5 + 1.45) * MM, 0, r * MM, '#d5d8d6');
      height = (r * 1.5 + 1.5) * MM;
      break;
    }

    case 'pot': {
      pads.forEach((p) => {
        lead(p.x, p.y, 1.5 * MM, 0.4);
        b.rod([p.x, 1.5 * MM, p.y], [p.x, 1.5 * MM, 2], 0.4 * MM, tin);
      });
      b.add(rounded(4.6, 5 * MM, 4.6, 0.12), b.mat('#4a6a4e', { roughness: 0.5 }), 0, 2.7 * MM, 0);
      b.box(4.3, 0.4 * MM, 4.3, tin, 0, 5.3 * MM, 0);
      turnedY(b, [[5.4, 3.4], [9, 3.4], [9, 0.01]], b.mat('#d5d8d6', { metalness: 0.85, roughness: 0.3 }), 0);
      const knob = new THREE.Group();
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(5.6 * MM, 6.2 * MM, 9 * MM, 24, 1), b.mat('#454b4e', { roughness: 0.5, flatShading: true }));
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.8 * MM, 0.3 * MM, 5 * MM), b.mat('#f0efe8'));
      cap.position.y = 14 * MM;
      cap.castShadow = true;
      mark.position.set(0, 18.6 * MM, -2.8 * MM);
      knob.add(cap, mark);
      knob.rotation.y = (0.5 - num(props, 'pos', 0.5)) * 4.7;
      b.group.add(knob);
      height = 18.8 * MM;
      break;
    }

    case 'transformer': {
      pads.forEach((p) => lead(p.x, p.y, 1 * MM, 0.5));
      b.box(11.4, 1.6 * MM, 9.4, plastic('#3f4546'), 0, 1.1 * MM, 0);
      const steel = b.mat('#9aa09f', { metalness: 0.7, roughness: 0.45 });

      for (let k = 0; k < 9; k += 1) {
        b.box(11.4, 24 * MM, 1 * MM, k % 2 ? steel : b.mat('#868c8b', { metalness: 0.7, roughness: 0.5 }), 0, 14 * MM, (k - 4) * 1.05 * MM);
      }

      b.add(rounded(7.4, 15 * MM, 8.6, 0.3), b.mat('#d6a93c', { roughness: 0.5 }), 0, 14 * MM, 0);
      b.text([tr('XFMR')], 0, 26.1 * MM, 0, 9 * MM, '#3a3f3c');
      height = 26.5 * MM;
      break;
    }

    case 'led': {
      if (type === 'ldr') {
        pads.forEach((p) => lead(p.x, 0, 3 * MM, 0.25));
        turnedY(b, [[3, 0.01], [3, 2.5], [4.6, 2.5], [4.7, 0.01]], b.mat('#e0ddd2', { roughness: 0.5 }), mid);
        turnedY(b, [[4.72, 2.1], [4.73, 0.01]], b.mat('#c99c46', { roughness: 0.6 }), mid);
        [-1.4, -0.7, 0, 0.7, 1.4].forEach((z, k) => b.box(3 * MM, 0.05 * MM, 0.22 * MM, b.mat('#b5532c'), mid + (k % 2 ? 0.2 : -0.2) * MM, 4.76 * MM, z * MM));
        height = 5 * MM;
        break;
      }

      const sensor = type === 'phototransistor';
      const first = sensor ? '#6e7b86' : type === 'probe' ? '#ff4b3e' : LED_COLORS[String(props.color)] ?? LED_COLORS.red;
      const second = LED_COLORS[String(props.color2)] ?? first;
      const r = size / 2;
      const base = 4 * MM;
      const lens = b.mat(type === 'ledbi' ? '#f0f1ee' : first, { transparent: true, opacity: 0.66, roughness: 0.12, emissive: first, emissiveIntensity: 0, depthWrite: false });
      turnedY(b, [[0, 0.01], [0, r * 1.16], [1, r * 1.16], [1.05, r], [size * 1.12, r], ...[0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.55].map((t): [number, number] => [size * 1.12 + r * Math.sin(t), Math.max(r * Math.cos(t), 0.01)])], lens, mid, 0, base);
      // Anvil and post inside the lens.
      b.rod([pads[0].x, under, 0], [pads[0].x, base, 0], 0.25 * MM, tin);
      b.rod([pads[1].x, under, 0], [pads[1].x, base, 0], 0.25 * MM, tin);
      b.box(0.5 * MM, size * 0.75 * MM, 0.4 * MM, tin, mid - 0.22 * r * MM * 2, base + size * 0.38 * MM, 0);
      b.box(r * 0.8 * MM, size * 0.62 * MM, 0.4 * MM, tin, mid + r * 0.42 * MM, base + size * 0.36 * MM, 0);
      const glow = halo(b, mid, base + size * MM, 0, size * 1.5 * MM * 2);
      const tone = new THREE.Color();
      update = (live) => {
        const i = live?.i[0] ?? 0;
        const power = sensor || props.color === 'ir' ? 0 : type === 'probe' ? (live?.level[0] === 1 ? 1 : 0) : Math.min(Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(i) : i, 0) / nominal), 1.8) * (1 - 0.6 * (live?.wear ?? 0));
        lens.emissive.set(i < 0 ? second : first);
        lens.emissiveIntensity = power * 1.3;
        lens.opacity = 0.66 + 0.2 * Math.min(power, 1);
        glow(tone.set(i < 0 ? second : first), live?.failure ? 0 : power);
      };
      height = base + size * 1.7 * MM;
      break;
    }

    case 'smdled':
    case 'powerled':
    case 'filament': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
      const shine = b.mat(color, { roughness: 0.25, emissive: color, emissiveIntensity: 0 });
      let glowAt = 0.8;

      if (foot.kind === 'smdled') {
        b.add(rounded(3.5 * MM, 1.1 * MM, 2.8 * MM, 0.08), b.mat('#eceae2'), mid, 0.65 * MM, 0);
        b.box(2.4 * MM, 0.1 * MM, 2 * MM, shine, mid, 1.22 * MM, 0);
        pads.forEach((p) => lead(p.x, 0, 0.2 * MM, 0.2));
      } else if (foot.kind === 'powerled') {
        b.add(new THREE.CylinderGeometry(10 * MM, 10 * MM, 1.6 * MM, 6), b.mat('#dfe2e0', { metalness: 0.5, roughness: 0.35 }), mid, 0.9 * MM, 0);
        turnedY(b, [[1.7, 4], [3.6, 4], [3.7, 0.01]], b.mat('#ecebe4'), mid);
        b.add(new THREE.SphereGeometry(2.8 * MM, 28, 14, 0, 7, 0, Math.PI / 2), shine, mid, 3.6 * MM, 0);
        pads.forEach((p) => {
          lead(p.x, 0, 1.4, 0.4);
          b.rod([p.x, 1.4, 0], [mid + Math.sign(p.x - mid) * 7 * MM, 1.8 * MM, 0], 0.5 * MM, b.mat(p.x < mid ? '#c2412f' : '#44494b'));
        });
        glowAt = 6 * MM;
      } else {
        rods(3 * MM, 13 * MM, 0.35);
        b.add(new THREE.CapsuleGeometry(0.9 * MM, 24 * MM, 6, 14), shine, mid, 3 * MM, 0, [0, 0, Math.PI / 2]);
        glowAt = 3 * MM;
      }

      const glow = halo(b, mid, glowAt, 0, foot.kind === 'powerled' ? 11 : 5);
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
      const lens = b.mat('#eef0ee', { transparent: true, opacity: 0.6, roughness: 0.12, emissiveIntensity: 0, depthWrite: false });
      turnedY(b, [[0, 0.01], [0, 2.9], [1, 2.9], [1.05, 2.5], [5.6, 2.5], ...[0.2, 0.5, 0.8, 1.1, 1.35, 1.55].map((t): [number, number] => [5.6 + 2.5 * Math.sin(t), Math.max(2.5 * Math.cos(t), 0.01)])], lens, mid, 0, 4 * MM);
      pads.forEach((p) => {
        lead(p.x, 0, 1.5 * MM, 0.25);
        b.rod([p.x, 1.5 * MM, 0], [mid + (p.x - mid) * 0.5, 4 * MM, 0], 0.25 * MM, tin);
        b.rod([mid + (p.x - mid) * 0.5, 4 * MM, 0], [mid + (p.x - mid) * 0.5, 7 * MM, 0], 0.22 * MM, tin);
      });
      const glow = halo(b, mid, 9 * MM, 0, 7);
      update = (live) => {
        const share = [0, 1, 2].map((k) => Math.min(Math.sqrt(Math.abs(live?.i[k] ?? 0) / nominal), 1.4));
        const top = Math.max(...share, 1e-6);
        lens.emissive.setRGB(share[0] / top, share[1] / top, share[2] / top);
        lens.emissiveIntensity = top > 0.02 ? top * 1.4 : 0;
        glow(lens.emissive, live?.failure ? 0 : top);
      };
      height = 13 * MM;
      break;
    }

    case 'to92': {
      pads.forEach((p) => {
        lead(p.x, 0, 2.5 * MM, 0.25);
        b.rod([p.x, 2.5 * MM, 0], [p.x * 0.5, 5 * MM, 0], 0.25 * MM, tin);
      });
      const shape = new THREE.Shape();
      const r = 2.3 * MM;
      // Round towards the top of the drawing, flat face to the viewer.
      shape.absarc(0, 0, r, -0.62, Math.PI + 0.62, false);
      shape.closePath();
      b.add(new THREE.ExtrudeGeometry(shape, { depth: 4.6 * MM, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 28 }), plastic(), 0, 4.8 * MM, 0, [-Math.PI / 2, 0, 0]);
      const name = LETTERS[type] ?? type.toUpperCase();
      b.text([name], 0, 7.1 * MM, 0, Math.min(3.2, name.length * 1.1) * MM, '#cdd2cf');
      const face = b.group.children.at(-1)!;
      face.rotation.set(0, 0, 0);
      face.position.z = r * Math.sin(0.62) + 0.03;
      height = 9.6 * MM;
      break;
    }

    case 'to220': {
      pads.forEach((p) => {
        lead(p.x, 0, 4 * MM, 0.42);
        b.box(1.3 * MM, 3 * MM, 0.5 * MM, tin, p.x, 3.4 * MM, 0);
      });
      b.add(rounded(10 * MM, 9 * MM, 4.4 * MM, 0.08), plastic(), 0, 9.4 * MM, -0.2 * MM);
      const tab = new THREE.Shape();
      tab.moveTo(-5 * MM, 0);
      tab.lineTo(5 * MM, 0);
      tab.lineTo(5 * MM, 15.4 * MM);
      tab.lineTo(-5 * MM, 15.4 * MM);
      tab.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 12.6 * MM, 1.9 * MM, 0, Math.PI * 2);
      tab.holes.push(hole);
      b.add(new THREE.ExtrudeGeometry(tab, { depth: 1.2 * MM, bevelEnabled: false, curveSegments: 24 }), tin, 0, 5 * MM, -3.4 * MM);
      b.text([type === 'regulator' ? `78${String(Math.round(num(props, 'vout', 5))).padStart(2, '0')}` : LETTERS[type] ?? type.toUpperCase()], 0, 9.8 * MM, 0, 6 * MM, '#cdd2cf');
      const face = b.group.children.at(-1)!;
      face.rotation.set(0, 0, 0);
      face.position.z = 2.05 * MM;
      height = 20 * MM;
      break;
    }

    case 'dip':
    case 'ledbar':
    case 'display':
      height = inline(b, part, foot, under, tin, plastic, (u) => {
        update = u;
      });
      break;
    case 'bridge':
      pads.forEach((p) => lead(p.x, 0, 3 * MM, 0.45));
      b.add(rounded(body[2] - body[0], 11 * MM, 3.6 * MM, 0.1), plastic(), mid, 8.4 * MM, 0);
      b.text(['+  ~  ~  -'], mid, 9 * MM, 0, 14 * MM, '#cdd2cf');
      b.group.children.at(-1)!.rotation.set(0, 0, 0);
      b.group.children.at(-1)!.position.z = 1.9 * MM;
      height = 14 * MM;
      break;
    case 'relay': {
      pads.forEach((p) => lead(p.x, p.y, 0.1, 0.45));
      b.add(rounded(19 * MM, 15.4 * MM, 15.5 * MM, 0.18), b.mat('#2f6fb3', { roughness: 0.32 }), 0, 8 * MM, 0);
      b.text([tr('RELAY'), formatValue(num(props, 'r', 200), 'Ω')], 0, 15.8 * MM, 0, 10 * MM, '#eef3f6');
      const lamp = b.mat('#7c2f28', { emissive: '#ff5a4d', emissiveIntensity: 0 });
      b.add(new THREE.SphereGeometry(0.9 * MM, 14, 10), lamp, 3, 15.8 * MM, 2.3);
      update = (live) => {
        lamp.emissiveIntensity = live?.visual === 1 ? 1.6 : 0;
      };
      height = 16 * MM;
      break;
    }

    case 'slide': {
      pads.forEach((p) => lead(p.x, 0, 0.1, 0.35));
      b.box(8.6 * MM, 4 * MM, 4.3 * MM, b.mat('#d0d3d1', { metalness: 0.75, roughness: 0.35 }), 0, 2.2 * MM, 0);
      b.box(5.4 * MM, 0.1 * MM, 2.2 * MM, plastic(), 0, 4.25 * MM, 0);
      const on = type === 'logicin' ? bool(props, 'on') : bool(props, 'closed');
      b.add(rounded(2.6 * MM, 4 * MM, 2 * MM, 0.05), b.mat('#eceae2'), (on ? 1.35 : -1.35) * MM, 6 * MM, 0);

      if (type === 'logicin') {
        b.text(['0', '1'], 0, 0, 0, 0.01);
        const lamp = b.mat('#5c7a6d', { emissive: LEVEL_COLORS[1], emissiveIntensity: 0 });
        b.add(new THREE.SphereGeometry(0.7 * MM, 12, 8), lamp, 1.45, 4.2 * MM, 0);
        update = (live) => {
          lamp.emissiveIntensity = live?.level[0] === 1 ? 1.4 : 0;
        };
      }

      height = 8 * MM;
      break;
    }

    case 'tact': {
      pads.forEach((p) => {
        lead(p.x, p.y, 0.8 * MM, 0.35);
        b.rod([p.x, 0.8 * MM, p.y], [0.5 + Math.sign(p.x - 0.5) * 3 * MM, 1.4 * MM, p.y * 0.8], 0.35 * MM, tin);
      });
      b.add(rounded(6 * MM, 3.4 * MM, 6 * MM, 0.08), plastic('#3b4043'), mid, 2 * MM, 0);
      b.box(6 * MM, 0.25 * MM, 6 * MM, tin, mid, 3.8 * MM, 0);
      [-1, 1].forEach((x) => [-1, 1].forEach((z) => b.add(new THREE.SphereGeometry(0.5 * MM, 10, 6), plastic(), mid + x * 2.3 * MM, 3.9 * MM, z * 2.3 * MM)));
      turnedY(b, [[0, 1.75], [2.2, 1.75], [2.4, 1.5], [2.4, 0.01]], b.mat('#c2412f', { roughness: 0.45 }), mid, 0, (bool(props, 'closed') ? 3.2 : 3.8) * MM);
      height = 6.4 * MM;
      break;
    }

    case 'terminal':
      buildTerminal(b, under, tin);
      height = 10 * MM;
      break;
    case 'buzzer': {
      pads.forEach((p) => lead(p.x, 0, 0.1, 0.35));
      turnedY(b, [[0.3, 0.01], [0.3, 6], [8.6, 6], [9.3, 5.4], [9.4, 1.3], [8, 1.2], [8, 0.01]], plastic('#3a3f41'), mid);
      b.text(['+'], mid - 1.6, 9.5 * MM, 0, 2 * MM, '#e8ebe9');
      height = 9.6 * MM;
      break;
    }

    case 'oscillator':
      pads.forEach((p) => lead(p.x, p.y, 0.1, 0.25));
      b.add(rounded(12.6 * MM, 5.4 * MM, 12.6 * MM, 0.35), b.mat('#d4d7d5', { metalness: 0.88, roughness: 0.26 }), 0.5, 3 * MM, 0.5);
      b.text(['OSC', formatValue(num(props, 'freq', 1), 'Hz')], 0.5, 5.75 * MM, 0.5, 7 * MM, '#4a504d');
      height = 5.8 * MM;
      break;
    default:
  }

  return alive(b, update, height, mid);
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

/** Box with softened vertical edges, centred. */
function rounded(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const [x, y] = [w / 2 - r, d / 2 - r];
  s.absarc(x, y, r, 0, Math.PI / 2);
  s.absarc(-x, y, r, Math.PI / 2, Math.PI);
  s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5);
  s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2);
  s.closePath();
  const e = Math.min(r, h / 4, 0.06);

  return new THREE.ExtrudeGeometry(s, { depth: h - 2 * e, bevelEnabled: true, bevelSize: 0, bevelThickness: e, bevelSegments: 1, curveSegments: 5 }).translate(0, 0, -(h - 2 * e) / 2).rotateX(-Math.PI / 2);
}

export function buildTerminal(b: Builder, under: number, tin: THREE.Material): void {
  const green = b.mat('#2f8a57', { roughness: 0.45 });
  b.box(7.6 * MM, 5 * MM, 10.2 * MM, green, 0, 2.6 * MM, 0);
  b.box(5.2 * MM, 5 * MM, 10.2 * MM, green, 0.4 * MM, 7.4 * MM, 0);

  [-1, 1].forEach((z) => {
    b.rod([0, under, z], [0, 0.2, z], 0.5 * MM, tin);
    b.box(0.3 * MM, 3 * MM, 3.4 * MM, b.mat('#4c5452'), -3.75 * MM, 2.8 * MM, z);
    b.add(new THREE.CylinderGeometry(1.8 * MM, 1.8 * MM, 0.6 * MM, 20), tin, 0.4 * MM, 9.9 * MM, z);
    b.box(3 * MM, 0.3 * MM, 0.5 * MM, b.mat('#6d7472'), 0.4 * MM, 10.15 * MM, z);
  });
}

function inline(b: Builder, part: Part, foot: Foot, under: number, tin: THREE.Material, plastic: (c?: string) => Mat, follow: (u: Model['update']) => void): number {
  const { type, props } = part;
  const { pads, body } = foot;
  const [w, d] = [body[2] - body[0], body[3] - body[1]];
  const [cx, cz] = [(body[0] + body[2]) / 2, (body[1] + body[3]) / 2];

  if (type === 'display7') {
    pads.forEach((p) => b.rod([p.x, under, p.y], [p.x, 0.2, p.y], 0.25 * MM, tin));
    b.box(w, 7.6 * MM, d, b.mat('#ddddd4', { roughness: 0.6 }), cx, 4 * MM, cz);
    b.box(w, 0.4 * MM, d, plastic('#474c4e'), cx, 8 * MM, cz);
  } else {
    const inside = Math.sign;
    pads.forEach((p) => {
      const s = inside(p.x - cx);
      b.box(0.28 * MM, 0.35 - under, 0.5 * MM, tin, p.x, (0.35 + under) / 2 + 0, p.y);
      b.box(0.28 * MM, 1.9 * MM, 1.4 * MM, tin, p.x, 2.2 * MM, p.y);
      b.box(0.5, 0.28 * MM, 1.4 * MM, tin, p.x - s * 0.2, 3.1 * MM, p.y);
    });

    if (foot.kind === 'dip') {
      const epoxy = plastic();
      b.box(w * 0.98, 1.5 * MM, d, epoxy, cx, 2.25 * MM, cz);
      b.box(w * 0.93, 1.6 * MM, d * 0.985, epoxy, cx, 3.75 * MM, cz);
      b.add(new THREE.CylinderGeometry(0.8 * MM, 0.8 * MM, 0.05, 20, 1, false, -Math.PI / 2, Math.PI), plastic('#262a2b'), cx, 4.56 * MM, cz - d / 2 + 0.04);
      b.add(new THREE.CylinderGeometry(0.45 * MM, 0.45 * MM, 0.02, 16), plastic('#4a5052'), cx - w * 0.32, 4.57 * MM, cz - d / 2 + 0.4);
      const name = { timer555: 'NE555', opamp: tr('OP-AMP'), optocoupler: 'PC817' }[type] ?? LETTERS[type] ?? type.toUpperCase();
      b.text([name], cx, 4.6 * MM, cz, Math.min(d * 0.7, 0.42 * name.length + 0.3), '#d3d8d5');
      // Reads along the chip, as printed ones do.
      b.group.children.at(-1)!.rotation.set(-Math.PI / 2, 0, Math.PI / 2);

      return 4.7 * MM;
    }

    b.box(w, 6 * MM, d, plastic('#474c4e'), cx, 5 * MM, cz);
  }

  if (foot.kind === 'ledbar') {
    const color = LED_COLORS[String(props.color)] ?? LED_COLORS.red;
    const nominal = num(props, 'inom', 0.02);
    const cells = Array.from({ length: 10 }, (_, k) => {
      const m = b.mat(color, { emissive: color, emissiveIntensity: 0, roughness: 0.3 });
      b.box(w * 0.7, 0.06, 0.55, m, cx, 8.05 * MM, pads[k].y);

      return m;
    });
    follow((live) => cells.forEach((m, k) => {
      m.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[k] ?? 0, 0) / nominal), 1.8) * 1.5;
    }));

    return 8.2 * MM;
  }

  const h = Math.min(d * 0.33, 2.5);
  const s = Math.min(h, w * 0.55);
  const top = type === 'display7' ? 8.3 * MM : 8.1 * MM;
  const bars = [[0, -h, 1], [s / 2, -h / 2, 0], [s / 2, h / 2, 0], [0, h, 1], [-s / 2, h / 2, 0], [-s / 2, -h / 2, 0], [0, 0, 1]].map(([x, z, flat]) => {
    const m = b.mat('#7a6662', { emissive: '#ff4436', emissiveIntensity: 0, roughness: 0.4 });
    b.box(flat ? s * 0.78 : 0.17 * s, 0.04, flat ? 0.17 * s : h * 0.8, m, cx + x + (z < 0 ? 0.08 : z > 0 ? -0.08 : 0), top, cz + z);

    return m;
  });
  follow((live) => {
    const level = live?.level ?? [];
    const bits = (n: number): number => level.slice(0, n).reduce((sum, l, k) => sum + (l === 1 ? 2 ** k : 0), 0);
    const mask = type === 'hexdisplay' ? (level.length > 0 && level.slice(0, 4).every((l) => l < 2) ? SEGMENTS[bits(4)] : 0) : bits(7);
    bars.forEach((m, k) => {
      m.emissiveIntensity = (mask >> k) & 1 ? 1.7 : 0;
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

/** What stays off the board, on the table, with its two connections facing +x. */
export function buildRemote(part: Part | null, volts: number): Remote {
  const b = new Builder();
  const type = part?.type ?? 'supply';
  const props = part?.props ?? {};
  let update: Model['update'] = () => undefined;
  let posts: Remote['posts'];
  let depth = 8;
  let height = 6;
  const steel = b.mat('#d0d3d1', { metalness: 0.85, roughness: 0.3 });

  if (type === 'battery' && num(props, 'v', 9) >= 7 && num(props, 'v', 9) <= 10) {
    const [l, h, w] = [46 * MM, 17 * MM, 26 * MM];
    b.add(rounded(l, h, w, 0.5), b.mat('#4a5357', { roughness: 0.35, metalness: 0.25 }), -l / 2 - 1, h / 2, 0);
    b.add(rounded(l * 0.3, h * 1.004, w * 1.004, 0.5), b.mat('#c98439', { roughness: 0.32, metalness: 0.45 }), -l * 0.15 - 1, h / 2, 0);
    b.text([formatValue(num(props, 'v', 9), 'V')], -l * 0.62 - 1, h + 0.02, 0, 5.5, '#f0ead9');
    b.box(0.5, h * 0.86, w * 0.8, b.mat('#3a3f41'), -0.7, h / 2, 0);
    posts = [[-0.45, h / 2, -2], [-0.45, h / 2, 2]];
    depth = 13;
  } else if (type === 'battery') {
    const v = num(props, 'v', 9);
    const cells = Math.min(Math.max(Math.round(v / (v > 3.4 && v < 4.4 ? 4 : 1.5)), 1), 8);
    const l = 50 * MM;
    const r = 7 * MM;
    depth = cells * (2 * r + 0.3) + 4;
    b.box(l + 3, 1.2 * MM, cells * (2 * r + 0.3) + 0.8, b.mat('#3f4547'), -l / 2 - 2, 0.3, 0);

    for (let k = 0; k < cells; k += 1) {
      const z = (k - (cells - 1) / 2) * (2 * r + 0.3);
      const m = b.add(new THREE.CylinderGeometry(r, r, l, 32), b.mat('#4a5357', { roughness: 0.35, metalness: 0.2 }), -l / 2 - 2, r + 0.55, z, [0, 0, Math.PI / 2]);
      m.castShadow = true;
      const way = k % 2 ? -1 : 1;
      b.add(new THREE.CylinderGeometry(r * 1.004, r * 1.004, l * 0.28, 32), b.mat('#c98439', { roughness: 0.32, metalness: 0.45 }), -l / 2 - 2 + way * l * 0.36, r + 0.55, z, [0, 0, Math.PI / 2]);
      b.add(new THREE.CylinderGeometry(r * 0.38, r * 0.38, 0.5, 20), steel, -l / 2 - 2 + way * (l / 2 + 0.2), r + 0.55, z, [0, 0, Math.PI / 2]);
    }

    posts = [[-0.8, 0.8, -Math.min(depth / 2 - 3, 2)], [-0.8, 0.8, Math.min(depth / 2 - 3, 2)]];
  } else if (type === 'motor') {
    const r = 12 * MM;
    turnedX(b, [[-16, 0.01], [-16, 11], [-15, 12], [15, 12], [16, 11], [16, 0.01]], steel, r + 0.4, -8);
    b.box(9, 0.5, 6, b.mat('#8b9390'), -8, 0.25, 0);
    const fan = new THREE.Group();
    const blade = b.mat('#d08a3a', { roughness: 0.4 });

    for (let k = 0; k < 3; k += 1) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, 6, 2), blade);
      m.position.set(0, Math.cos((k * 2 * Math.PI) / 3) * 3.6, Math.sin((k * 2 * Math.PI) / 3) * 3.6);
      m.rotation.set((k * 2 * Math.PI) / 3, 0.5, 0, 'XYZ');
      m.castShadow = true;
      fan.add(m);
    }

    fan.position.set(-16, r + 0.4, 0);
    b.group.add(fan);
    b.rod([-14, r + 0.4, 0], [-16.4, r + 0.4, 0], 0.4, steel);
    let last = 0;
    update = (live, now) => {
      const w = live && !live.failure ? live.visual : 0;
      fan.rotation.x += Math.sign(w) * Math.min(Math.abs(w) * 0.1, 14) * Math.min(now - last, 0.1);
      last = now;
    };
    posts = [[-1.4, r + 2, -1.6], [-1.4, r + 2, 1.6]];
    depth = 14;
    height = 11;
  } else if (type === 'lamp') {
    const glass = b.mat('#f6f3e9', { transparent: true, opacity: 0.35, roughness: 0.05, emissive: '#ffc76a', emissiveIntensity: 0, depthWrite: false });
    turnedY(b, [[0, 0.01], [0, 12], [4, 12], [6, 8], [18, 7.6]], b.mat('#e6e3da'), -6);
    b.add(new THREE.SphereGeometry(14 * MM, 32, 22), glass, -6, 29 * MM, 0);
    const wire = b.mat('#a89a80', { emissive: '#ffb347', emissiveIntensity: 0 });
    b.add(new THREE.TorusGeometry(4 * MM, 0.3 * MM, 8, 24, Math.PI), wire, -6, 27 * MM, 0);
    const glow = halo(b, -6, 29 * MM, 0, 26);
    const tone = new THREE.Color('#ffc76a');
    update = (live) => {
      const p = live?.failure ? 0 : Math.sqrt(Math.max(live?.visual ?? 0, 0));
      glass.emissiveIntensity = Math.min(p, 1.4) * 0.8;
      glass.opacity = 0.35 + 0.4 * Math.min(p, 1);
      wire.emissiveIntensity = 3 * p;
      glow(tone, p * 0.7);
    };
    posts = [[-1.4, 0.7, -1.4], [-1.4, 0.7, 1.4]];
    depth = 14;
    height = 17;
  } else if (type === 'solar') {
    b.add(new THREE.BoxGeometry(26, 0.5, 18), b.mat('#cfd3d1', { metalness: 0.6, roughness: 0.4 }), -14.5, 3.4, 0, [0.3, 0, 0]);
    b.add(new THREE.BoxGeometry(25, 0.54, 17), b.mat('#25466f', { roughness: 0.12, metalness: 0.3 }), -14.5, 3.42, 0, [0.3, 0, 0]);
    Array.from({ length: 9 }, (_, k) => b.add(new THREE.BoxGeometry(0.1, 0.56, 17), b.mat('#cfd6da'), -26.5 + k * 3, 3.43, 0, [0.3, 0, 0]));
    b.box(1, 5, 1, b.mat('#8b9390'), -24, 2.2, -7);
    b.box(1, 5, 1, b.mat('#8b9390'), -5, 2.2, -7);
    posts = [[-1.4, 2.6, -1.5], [-1.4, 2.6, 1.5]];
    depth = 20;
  } else if (type === 'ledstrip') {
    const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
    b.box(20, 0.12, 4, b.mat('#f0eee6'), -11, 0.1, 0);
    const cells = [0, 1, 2].map((k) => {
      const m = b.mat(color, { emissive: color, emissiveIntensity: 0, roughness: 0.3 });
      b.box(2, 0.6, 2, b.mat('#e8e6de'), -17 + k * 6, 0.4, 0);
      b.add(new THREE.CylinderGeometry(0.75, 0.75, 0.08, 24), m, -17 + k * 6, 0.72, 0);

      return m;
    });
    update = (live) => cells.forEach((m) => {
      m.emissiveIntensity = Math.min(Math.sqrt(Math.max(live?.i[0] ?? 0, 0) / num(props, 'inom', 0.02)), 1.8) * 1.6;
    });
    posts = [[-1.2, 0.25, -1.2], [-1.2, 0.25, 1.2]];
    height = 1;
  } else {
    const meter = type === 'voltmeter' || type === 'ammeter';
    const [l, h, w] = meter ? [18, 7, 13] : [24, 10, 17];
    b.add(rounded(l, h, w, 0.5), b.mat(meter ? '#d0a22c' : '#8d9a95', { roughness: 0.5 }), -l / 2 - 1, h / 2 + 0.3, 0);
    b.box(l * 0.62, 0.06, w * 0.52, b.mat('#26332d', { roughness: 0.25 }), -l * 0.62, h + 0.32, -w * 0.08);
    const text = type === 'supply' ? formatValue(volts, 'V') : type === 'rail' ? formatValue(num(props, 'v', 5), 'V') : type === 'vdc' ? formatValue(num(props, 'v', 5), 'V') : type === 'idc' ? formatValue(num(props, 'i', 0), 'A') : type === 'vac' || type === 'function' ? `~${formatValue(num(props, 'freq', 60), 'Hz')}` : '0';
    const write = b.text([text], -l * 0.62, h + 0.37, -w * 0.08, l * 0.52, '#a9f0c4', 170);

    if (meter) {
      update = (live) => write([live ? formatValue(live.visual, type === 'voltmeter' ? 'V' : 'A') : '---']);
    }

    posts = [[-0.4, 2.6, -2], [-0.4, 2.6, 2]];
    [0, 1].forEach((k) => {
      b.add(new THREE.CylinderGeometry(0.75, 0.75, 1.6, 20), b.mat(k === 0 ? '#c2412f' : '#4a5053', { roughness: 0.4 }), -0.8, 2.6, k === 0 ? -2 : 2, [0, 0, Math.PI / 2]);
    });
    depth = w + 2;
    height = h;
  }

  return { ...alive(b, update, height, -8), posts, depth };
}
