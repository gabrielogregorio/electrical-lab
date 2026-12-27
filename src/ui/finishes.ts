import * as THREE from 'three';
import type { Finish, Roof } from '../house/look';

/** Patterns are drawn in greys and tinted by the colour of the material. Size in metres of one repetition. */
const SIZE: Record<string, [number, number]> = { brick: [0.96, 0.6], tile: [0.6, 0.6], wood: [0.96, 2.4], concrete: [2.4, 2.4], stone: [1.8, 1.8], stripes: [0.48, 1], parquet: [1.2, 2.4], porcelain: [1.2, 1.2], checker: [0.8, 0.8], carpet: [0.6, 0.6], grass: [2, 2], clay: [0.88, 0.8], flattile: [1.32, 0.84], metal: [1, 2] };
const drawn = new Map<string, HTMLCanvasElement>();

function rough(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * 16807) % 2147483647;

    return state / 2147483647;
  };
}

function draw(kind: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const [span, tall] = [512, 512];
  canvas.width = span;
  canvas.height = tall;
  const otherCanvas = canvas.getContext('2d')!;
  const random = rough(kind.length * 7919 + kind.charCodeAt(0));
  const grey = (tone: number, alpha = 1): string => `rgba(${Math.round(tone)},${Math.round(tone)},${Math.round(tone)},${alpha})`;
  const rect = (x: number, y: number, width: number, height: number, tone: number, alpha = 1): void => {
    otherCanvas.fillStyle = grey(tone, alpha);
    otherCanvas.fillRect(x, y, width, height);
  };
  const speckle = (count: number, size: number, low: number, high: number, alpha: number): void => {
    for (let index = 0; index < count; index += 1) {
      rect(random() * span, random() * tall, size * (0.5 + random()), size * (0.5 + random()), low + random() * (high - low), alpha);
    }
  };
  rect(0, 0, span, tall, 245);

  if (kind === 'brick') {
    rect(0, 0, span, tall, 252);

    for (let row = 0; row < 8; row += 1) {
      for (let column = -1; column < 4; column += 1) {
        rect(column * 128 + (row % 2) * 64 + 3, row * 64 + 3, 122, 58, 190 + random() * 40);
      }
    }

    speckle(1600, 3, 120, 255, 0.18);
  } else if (kind === 'tile' || kind === 'porcelain') {
    const count = kind === 'tile' ? 3 : 2;
    rect(0, 0, span, tall, 196);

    for (let alpha = 0; alpha < count; alpha += 1) {
      for (let row = 0; row < count; row += 1) {
        const size = span / count;
        rect(alpha * size + 2, row * size + 2, size - 4, size - 4, 244 + random() * 9);
      }
    }

    if (kind === 'porcelain') {
      speckle(500, 5, 200, 255, 0.16);
    }
  } else if (kind === 'checker') {
    for (let alpha = 0; alpha < 2; alpha += 1) {
      for (let row = 0; row < 2; row += 1) {
        rect(alpha * 256, row * 256, 256, 256, (alpha + row) % 2 ? 128 : 250);
        otherCanvas.strokeStyle = grey(90, 0.4);
        otherCanvas.lineWidth = 2;
        otherCanvas.strokeRect(alpha * 256, row * 256, 256, 256);
      }
    }
  } else if (kind === 'wood' || kind === 'parquet') {
    const count = kind === 'wood' ? 8 : 6;
    const size = span / count;

    for (let column = 0; column < count; column += 1) {
      const cut = kind === 'parquet' ? random() * tall : -9;
      const tone = 215 + random() * 32;
      rect(column * size, 0, size, tall, tone);

      if (cut > 0) {
        rect(column * size, cut, size, tall - cut, 215 + random() * 32);
      }

      for (let index = 0; index < 14; index += 1) {
        const x = column * size + random() * size;
        otherCanvas.strokeStyle = grey(120, 0.1 + random() * 0.1);
        otherCanvas.lineWidth = 0.7 + random() * 1.6;
        otherCanvas.beginPath();
        otherCanvas.moveTo(x, 0);
        const bend = (random() - 0.5) * 12;
        otherCanvas.bezierCurveTo(x + bend, tall * 0.3, x - bend, tall * 0.7, x, tall);
        otherCanvas.stroke();
      }

      if (cut > 0) {
        rect(column * size, cut, size, 2, 110, 0.7);
      }

      rect(column * size, 0, kind === 'wood' ? 7 : 2, tall, 95, 0.75);
    }
  } else if (kind === 'concrete') {
    for (let index = 0; index < 90; index += 1) {
      const [x, y, reach] = [random() * span, random() * tall, 40 + random() * 90];
      const tone = random() > 0.5 ? 255 : 195;

      for (const [dx, dy] of [[0, 0], [span, 0], [-span, 0], [0, tall], [0, -tall]]) {
        const canvasGradient = otherCanvas.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, reach);
        canvasGradient.addColorStop(0, grey(tone, 0.16));
        canvasGradient.addColorStop(1, grey(tone, 0));
        otherCanvas.fillStyle = canvasGradient;
        otherCanvas.fillRect(0, 0, span, tall);
      }
    }

    speckle(900, 2, 140, 255, 0.2);
  } else if (kind === 'stone') {
    rect(0, 0, span, tall, 176);
    const count = 5;
    const size = span / count;

    for (let alpha = 0; alpha < count; alpha += 1) {
      for (let row = 0; row < count; row += 1) {
        const tone = 205 + random() * 45;
        const points = Array.from({ length: 9 }, (_, index) => {
          const angle = (index / 9) * Math.PI * 2;
          const reach = size * (0.45 + random() * 0.045);
          const cosine = Math.cos(angle);
          const sine = Math.sin(angle);
          const stretch = 1 / Math.max(Math.abs(cosine), Math.abs(sine)) ** 0.6;

          return [(alpha + 0.5) * size + cosine * reach * stretch, (row + 0.5) * size + sine * reach * stretch];
        });
        otherCanvas.fillStyle = grey(tone);
        otherCanvas.beginPath();
        points.forEach(([x, y], index) => (index ? otherCanvas.lineTo(x, y) : otherCanvas.moveTo(x, y)));
        otherCanvas.closePath();
        otherCanvas.fill();
      }
    }

    speckle(1400, 3, 130, 255, 0.16);
  } else if (kind === 'stripes') {
    [0, 1].forEach((half) => rect(half * 256, 0, 128, tall, 212));
  } else if (kind === 'carpet' || kind === 'grass') {
    rect(0, 0, span, tall, 228);
    speckle(kind === 'grass' ? 9000 : 12000, kind === 'grass' ? 6 : 3, 165, 255, 0.35);
  } else if (kind === 'clay') {
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        const canvasGradient = otherCanvas.createLinearGradient(column * 128, 0, (column + 1) * 128, 0);
        const lightness = 0.88 + random() * 0.12;
        [[0, 118], [0.12, 185], [0.42, 255], [0.7, 215], [0.9, 140], [1, 112]].forEach(([stop, tone]) => canvasGradient.addColorStop(stop, grey(tone * lightness)));
        otherCanvas.fillStyle = canvasGradient;
        otherCanvas.fillRect(column * 128, row * 256, 128, 256);
      }

      const shade = otherCanvas.createLinearGradient(0, row * 256, 0, row * 256 + 34);
      shade.addColorStop(0, grey(60, 0.6));
      shade.addColorStop(1, grey(60, 0));
      otherCanvas.fillStyle = shade;
      otherCanvas.fillRect(0, row * 256, span, 34);
    }
  } else if (kind === 'flattile') {
    for (let row = 0; row < 2; row += 1) {
      for (let column = -1; column < 4; column += 1) {
        rect(column * 128 + row * 64, row * 256, 128, 256, 215 + random() * 34);
        rect(column * 128 + row * 64, row * 256, 3, 256, 110, 0.7);
      }

      rect(0, row * 256, span, 9, 90, 0.75);
    }
  } else if (kind === 'metal') {
    for (let column = 0; column < 4; column += 1) {
      rect(column * 128, 0, 20, tall, 255);
      rect(column * 128 + 20, 0, 10, tall, 160);
    }
  }

  return canvas;
}

function canvasOf(kind: string): HTMLCanvasElement {
  const known = drawn.get(kind) ?? draw(kind);
  drawn.set(kind, known);

  return known;
}

const GLOSS: Record<string, number> = { tile: 0.25, porcelain: 0.3, checker: 0.45, parquet: 0.55, metal: 0.4, concrete: 0.7 };

/** Material for geometry whose UVs are in metres. */
export function surface(finish: Finish): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: finish.color, roughness: GLOSS[finish.kind] ?? 0.92, metalness: finish.kind === 'metal' ? 0.35 : 0 });

  if (finish.kind !== 'paint') {
    const map = new THREE.CanvasTexture(canvasOf(finish.kind));
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    map.repeat.set(1 / SIZE[finish.kind][0], 1 / SIZE[finish.kind][1]);
    material.map = map;
  }

  return material;
}

export const roofSurface = (roof: Roof): THREE.MeshStandardMaterial => surface({ kind: { clay: 'clay', concrete: 'flattile', metal: 'metal' }[roof.tile], color: roof.color });
