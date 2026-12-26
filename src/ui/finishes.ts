import * as THREE from 'three';
import type { Finish, Roof } from '../house/look';

/** Patterns are drawn in greys and tinted by the colour of the material. Size in metres of one repetition. */
const SIZE: Record<string, [number, number]> = { tijolo: [0.96, 0.6], azulejo: [0.6, 0.6], madeira: [0.96, 2.4], concreto: [2.4, 2.4], pedra: [1.8, 1.8], listras: [0.48, 1], taco: [1.2, 2.4], porcelanato: [1.2, 1.2], ladrilho: [0.8, 0.8], carpete: [0.6, 0.6], grama: [2, 2], ceramica: [0.88, 0.8], telhaplana: [1.32, 0.84], metal: [1, 2] };
const drawn = new Map<string, HTMLCanvasElement>();

function rough(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 16807) % 2147483647;

    return s / 2147483647;
  };
}

function draw(kind: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const [w, h] = [512, 512];
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  const r = rough(kind.length * 7919 + kind.charCodeAt(0));
  const grey = (v: number, a = 1): string => `rgba(${Math.round(v)},${Math.round(v)},${Math.round(v)},${a})`;
  const rect = (x: number, y: number, a: number, b: number, v: number, alpha = 1): void => {
    g.fillStyle = grey(v, alpha);
    g.fillRect(x, y, a, b);
  };
  const speckle = (n: number, size: number, low: number, high: number, alpha: number): void => {
    for (let k = 0; k < n; k += 1) {
      rect(r() * w, r() * h, size * (0.5 + r()), size * (0.5 + r()), low + r() * (high - low), alpha);
    }
  };
  rect(0, 0, w, h, 245);

  if (kind === 'tijolo') {
    rect(0, 0, w, h, 252);

    for (let row = 0; row < 8; row += 1) {
      for (let c = -1; c < 4; c += 1) {
        rect(c * 128 + (row % 2) * 64 + 3, row * 64 + 3, 122, 58, 190 + r() * 40);
      }
    }

    speckle(1600, 3, 120, 255, 0.18);
  } else if (kind === 'azulejo' || kind === 'porcelanato') {
    const n = kind === 'azulejo' ? 3 : 2;
    rect(0, 0, w, h, 196);

    for (let a = 0; a < n; a += 1) {
      for (let b = 0; b < n; b += 1) {
        const s = w / n;
        rect(a * s + 2, b * s + 2, s - 4, s - 4, 244 + r() * 9);
      }
    }

    if (kind === 'porcelanato') {
      speckle(500, 5, 200, 255, 0.16);
    }
  } else if (kind === 'ladrilho') {
    for (let a = 0; a < 2; a += 1) {
      for (let b = 0; b < 2; b += 1) {
        rect(a * 256, b * 256, 256, 256, (a + b) % 2 ? 128 : 250);
        g.strokeStyle = grey(90, 0.4);
        g.lineWidth = 2;
        g.strokeRect(a * 256, b * 256, 256, 256);
      }
    }
  } else if (kind === 'madeira' || kind === 'taco') {
    const n = kind === 'madeira' ? 8 : 6;
    const s = w / n;

    for (let c = 0; c < n; c += 1) {
      const cut = kind === 'taco' ? r() * h : -9;
      const tone = 215 + r() * 32;
      rect(c * s, 0, s, h, tone);

      if (cut > 0) {
        rect(c * s, cut, s, h - cut, 215 + r() * 32);
      }

      for (let k = 0; k < 14; k += 1) {
        const x = c * s + r() * s;
        g.strokeStyle = grey(120, 0.1 + r() * 0.1);
        g.lineWidth = 0.7 + r() * 1.6;
        g.beginPath();
        g.moveTo(x, 0);
        const bend = (r() - 0.5) * 12;
        g.bezierCurveTo(x + bend, h * 0.3, x - bend, h * 0.7, x, h);
        g.stroke();
      }

      if (cut > 0) {
        rect(c * s, cut, s, 2, 110, 0.7);
      }

      rect(c * s, 0, kind === 'madeira' ? 7 : 2, h, 95, 0.75);
    }
  } else if (kind === 'concreto') {
    for (let k = 0; k < 90; k += 1) {
      const [x, y, q] = [r() * w, r() * h, 40 + r() * 90];
      const v = r() > 0.5 ? 255 : 195;

      for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        const f = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, q);
        f.addColorStop(0, grey(v, 0.16));
        f.addColorStop(1, grey(v, 0));
        g.fillStyle = f;
        g.fillRect(0, 0, w, h);
      }
    }

    speckle(900, 2, 140, 255, 0.2);
  } else if (kind === 'pedra') {
    rect(0, 0, w, h, 176);
    const n = 5;
    const s = w / n;

    for (let a = 0; a < n; a += 1) {
      for (let b = 0; b < n; b += 1) {
        const v = 205 + r() * 45;
        const points = Array.from({ length: 9 }, (_, k) => {
          const t = (k / 9) * Math.PI * 2;
          const q = s * (0.45 + r() * 0.045);
          const c = Math.cos(t);
          const d = Math.sin(t);
          const m = 1 / Math.max(Math.abs(c), Math.abs(d)) ** 0.6;

          return [(a + 0.5) * s + c * q * m, (b + 0.5) * s + d * q * m];
        });
        g.fillStyle = grey(v);
        g.beginPath();
        points.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
        g.fill();
      }
    }

    speckle(1400, 3, 130, 255, 0.16);
  } else if (kind === 'listras') {
    [0, 1].forEach((k) => rect(k * 256, 0, 128, h, 212));
  } else if (kind === 'carpete' || kind === 'grama') {
    rect(0, 0, w, h, 228);
    speckle(kind === 'grama' ? 9000 : 12000, kind === 'grama' ? 6 : 3, 165, 255, 0.35);
  } else if (kind === 'ceramica') {
    for (let row = 0; row < 2; row += 1) {
      for (let c = 0; c < 4; c += 1) {
        const f = g.createLinearGradient(c * 128, 0, (c + 1) * 128, 0);
        const v = 0.88 + r() * 0.12;
        [[0, 118], [0.12, 185], [0.42, 255], [0.7, 215], [0.9, 140], [1, 112]].forEach(([t, q]) => f.addColorStop(t, grey(q * v)));
        g.fillStyle = f;
        g.fillRect(c * 128, row * 256, 128, 256);
      }

      const shade = g.createLinearGradient(0, row * 256, 0, row * 256 + 34);
      shade.addColorStop(0, grey(60, 0.6));
      shade.addColorStop(1, grey(60, 0));
      g.fillStyle = shade;
      g.fillRect(0, row * 256, w, 34);
    }
  } else if (kind === 'telhaplana') {
    for (let row = 0; row < 2; row += 1) {
      for (let c = -1; c < 4; c += 1) {
        rect(c * 128 + row * 64, row * 256, 128, 256, 215 + r() * 34);
        rect(c * 128 + row * 64, row * 256, 3, 256, 110, 0.7);
      }

      rect(0, row * 256, w, 9, 90, 0.75);
    }
  } else if (kind === 'metal') {
    for (let c = 0; c < 4; c += 1) {
      rect(c * 128, 0, 20, h, 255);
      rect(c * 128 + 20, 0, 10, h, 160);
    }
  }

  return canvas;
}

function canvasOf(kind: string): HTMLCanvasElement {
  const known = drawn.get(kind) ?? draw(kind);
  drawn.set(kind, known);

  return known;
}

const GLOSS: Record<string, number> = { azulejo: 0.25, porcelanato: 0.3, ladrilho: 0.45, taco: 0.55, metal: 0.4, concreto: 0.7 };

/** Material for geometry whose UVs are in metres. */
export function surface(f: Finish): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: f.color, roughness: GLOSS[f.kind] ?? 0.92, metalness: f.kind === 'metal' ? 0.35 : 0 });

  if (f.kind !== 'tinta') {
    const map = new THREE.CanvasTexture(canvasOf(f.kind));
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    map.repeat.set(1 / SIZE[f.kind][0], 1 / SIZE[f.kind][1]);
    m.map = map;
  }

  return m;
}

export const roofSurface = (r: Roof): THREE.MeshStandardMaterial => surface({ kind: { ceramica: 'ceramica', concreto: 'telhaplana', metal: 'metal' }[r.tile], color: r.color });
