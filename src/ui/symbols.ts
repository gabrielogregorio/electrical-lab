import { withFont } from './canvasText';
import { tr } from '../i18n';
import { CATALOG, gateRows } from '../circuit/catalog';
import { transform, type Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { SEGMENTS } from '../engine/digital';
import { FUSE_OPEN } from '../engine/ratings';
import { bool, num } from '../engine/types';

export interface Live {
  /** Voltage of each pin. */
  v: number[];
  /** Logic level of each pin: 0, 1, 2 unknown, 3 floating. */
  level: number[];
  visual: number;
  current: number;
  time: number;
  /** Current entering each pin. */
  i: number[];
  /** 1 = at the limit. */
  strain?: number;
  wear?: number;
  /** 0 while the part works. */
  failure?: number;
}

export interface Ink {
  stroke: string;
  body: string;
  text: string;
  soft: string;
}

type G = CanvasRenderingContext2D;
export const LED_COLORS: Record<string, string> = { red: '#ff5a4d', orange: '#ff9340', green: '#4fe08a', yellow: '#ffd34d', blue: '#5aa9ff', white: '#f4f6ff', warm: '#ffe2b0', pink: '#ff8fc4', uv: '#a98bff', ir: '#7a4a48' };
export const LEVEL_COLORS = ['#747474', '#4fe08a', '#e36bd0', '#d9a441'];

function path(canvas: G, ...points: number[]): void {
  canvas.beginPath();
  canvas.moveTo(points[0], points[1]);

  for (let at = 2; at < points.length; at += 2) {
    canvas.lineTo(points[at], points[at + 1]);
  }

  canvas.stroke();
}

function circle(canvas: G, x: number, y: number, radius: number, fill = false): void {
  canvas.beginPath();
  canvas.arc(x, y, radius, 0, Math.PI * 2);

  if (fill) {
    canvas.fill();
  }

  canvas.stroke();
}

function shape(canvas: G, fill: string, ...points: number[]): void {
  canvas.beginPath();
  canvas.moveTo(points[0], points[1]);

  for (let at = 2; at < points.length; at += 2) {
    canvas.lineTo(points[at], points[at + 1]);
  }

  canvas.closePath();
  canvas.fillStyle = fill;
  canvas.fill();
  canvas.stroke();
}

function leads(canvas: G, inner: number): void {
  path(canvas, -2, 0, -inner, 0);
  path(canvas, inner, 0, 2, 0);
}

function arrow(canvas: G, x1: number, y1: number, x2: number, y2: number, size = 0.35): void {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  path(canvas, x1, y1, x2, y2);
  canvas.beginPath();
  canvas.moveTo(x2, y2);
  canvas.lineTo(x2 - size * Math.cos(angle - 0.45), y2 - size * Math.sin(angle - 0.45));
  canvas.lineTo(x2 - size * Math.cos(angle + 0.45), y2 - size * Math.sin(angle + 0.45));
  canvas.closePath();
  canvas.fillStyle = canvas.strokeStyle;
  canvas.fill();
}

function glow(canvas: G, x: number, y: number, radius: number, color: string, power: number): void {
  if (power <= 0.01) {
    return;
  }

  canvas.save();
  canvas.globalAlpha = Math.min(power, 1) * 0.55;
  const canvasGradient = canvas.createRadialGradient(x, y, 0, x, y, radius);
  canvasGradient.addColorStop(0, color);
  canvasGradient.addColorStop(1, 'transparent');
  canvas.fillStyle = canvasGradient;
  canvas.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  canvas.restore();
}

function waveIcon(canvas: G, kind: string): void {
  const width = 0.55;

  if (kind === 'square' || kind === 'pulse') {
    path(canvas, -width, 0.3, -width, -0.3, 0, -0.3, 0, 0.3, width, 0.3, width, -0.3);
  } else if (kind === 'triangle') {
    path(canvas, -width, 0, -width / 2, -0.35, width / 2, 0.35, width, 0);
  } else if (kind === 'saw') {
    path(canvas, -width, 0.3, 0, -0.3, 0, 0.3, width, -0.3);
  } else {
    canvas.beginPath();

    for (let index = 0; index <= 16; index += 1) {
      canvas.lineTo(-width + (2 * width * index) / 16, -0.35 * Math.sin((2 * Math.PI * index) / 16));
    }

    canvas.stroke();
  }
}

function diode(canvas: G, ink: Ink): void {
  leads(canvas, 0.7);
  shape(canvas, ink.body, -0.7, -0.75, -0.7, 0.75, 0.7, 0);
}

function bipolar(canvas: G, ink: Ink, pnp: boolean): void {
  canvas.fillStyle = ink.body;
  circle(canvas, 0.3, 0, 1.45, true);
  path(canvas, -2, 0, -0.4, 0);
  canvas.lineWidth *= 2;
  path(canvas, -0.4, -0.85, -0.4, 0.85);
  canvas.lineWidth /= 2;
  path(canvas, 1, -2, 1, -1.2, -0.4, -0.4);
  path(canvas, 1, 2, 1, 1.2, -0.4, 0.4);

  if (pnp) {
    arrow(canvas, 0.95, -1.17, 0.05, -0.66);
  } else {
    arrow(canvas, -0.05, 0.6, 0.8, 1.09);
  }
}

function mosfet(canvas: G, ink: Ink, isP: boolean): void {
  canvas.fillStyle = ink.body;
  circle(canvas, 0.3, 0, 1.45, true);
  path(canvas, -2, 0, -0.65, 0);
  path(canvas, -0.65, -0.8, -0.65, 0.8);
  path(canvas, -0.3, -1, -0.3, -0.45);
  path(canvas, -0.3, -0.25, -0.3, 0.25);
  path(canvas, -0.3, 0.45, -0.3, 1);
  path(canvas, 1, -2, 1, -0.75, -0.3, -0.75);
  path(canvas, 1, 2, 1, 0.75, -0.3, 0.75);

  if (isP) {
    path(canvas, -0.3, 0, 1, 0, 1, -0.75);
    arrow(canvas, 0, 0, 0.75, 0, 0.3);
  } else {
    path(canvas, 1, 0.75, 1, 0, -0.3, 0);
    arrow(canvas, 0.6, 0, -0.25, 0, 0.3);
  }
}

function gate(canvas: G, ink: Ink, type: string, count: number): void {
  const half = Math.max(1.5, Math.floor(count / 2) + 0.5);
  const kind = type.replace(/^n(?=and|or)/, '').replace('xnor', 'xor');
  const inverted = ['nand', 'nor', 'xnor', 'not'].includes(type);
  const tip = inverted ? 1.6 : 2;
  canvas.fillStyle = ink.body;
  canvas.beginPath();

  if (kind === 'and') {
    canvas.moveTo(-2, -half);
    canvas.lineTo(0, -half);
    canvas.bezierCurveTo(tip * 1.3, -half, tip * 1.3, half, 0, half);
    canvas.lineTo(-2, half);
    canvas.closePath();
  } else if (kind === 'or' || kind === 'xor') {
    canvas.moveTo(-2, -half);
    canvas.quadraticCurveTo(0.6, -half, tip, 0);
    canvas.quadraticCurveTo(0.6, half, -2, half);
    canvas.quadraticCurveTo(-1, 0, -2, -half);
  } else {
    canvas.moveTo(-2, -1.4);
    canvas.lineTo(tip, 0);
    canvas.lineTo(-2, 1.4);
    canvas.closePath();
  }

  canvas.fill();
  canvas.stroke();

  if (kind === 'xor') {
    canvas.beginPath();
    canvas.moveTo(-2.4, -half);
    canvas.quadraticCurveTo(-1.4, 0, -2.4, half);
    canvas.stroke();
  }

  const end = kind === 'and' ? tip * 0.975 : tip;

  if (inverted) {
    circle(canvas, end + 0.2, 0, 0.2);
    path(canvas, end + 0.4, 0, 3, 0);
  } else {
    path(canvas, end, 0, 3, 0);
  }

  const rows = ['not', 'buffer', 'tristate'].includes(type) ? [0] : gateRows(count);

  for (const y of rows) {
    const reach = kind === 'or' || kind === 'xor' ? -1.5 - 0.5 * (y / half) ** 2 : -2;
    path(canvas, -3, y, reach, y);
  }

  if (type === 'tristate') {
    path(canvas, 0, 2, 0, 0.72);
  }
}

function sevenSegments(canvas: G, x: number, y: number, height: number, mask: number, on: string, off: string): void {
  const width = height * 0.5;
  const strokes: [number, number, number, number][] = [[0, 0, width, 0], [width, 0, width, height / 2], [width, height / 2, width, height], [0, height, width, height], [0, height / 2, 0, height], [0, 0, 0, height / 2], [0, height / 2, width, height / 2]];
  canvas.save();
  canvas.lineCap = 'round';
  canvas.lineWidth = height * 0.1;
  const gap = height * 0.08;
  strokes.forEach(([x1, y1, x2, y2], index) => {
    canvas.strokeStyle = (mask >> index) & 1 ? on : off;
    const horizontal = y1 === y2;
    path(canvas, x + x1 + (horizontal ? gap : 0), y + y1 + (horizontal ? 0 : gap), x + x2 - (horizontal ? gap : 0), y + y2 - (horizontal ? 0 : gap));
  });
  canvas.restore();
}

/** Draws in grid units, around the origin, before rotation. */
function drawBody(canvas: G, part: Pick<Part, 'type' | 'props'>, ink: Ink, live: Live | null): void {
  const { type, props } = part;
  canvas.fillStyle = ink.body;

  switch (type) {
    case 'ground':
      path(canvas, 0, 0, 0, 0.6);
      path(canvas, -0.8, 0.6, 0.8, 0.6);
      path(canvas, -0.5, 0.9, 0.5, 0.9);
      path(canvas, -0.2, 1.2, 0.2, 1.2);

      return;
    case 'rail':
      path(canvas, 0, 0, 0, -0.8);
      path(canvas, -0.6, -0.8, 0.6, -0.8);

      return;
    case 'label':
      path(canvas, 0, 0, 0.4, 0);

      return;
    case 'resistor':
    case 'ldr':
    case 'ntc':
      leads(canvas, 1.2);
      path(canvas, -1.2, 0, -1, -0.45, -0.6, 0.45, -0.2, -0.45, 0.2, 0.45, 0.6, -0.45, 1, 0.45, 1.2, 0);

      if (type === 'ldr') {
        arrow(canvas, -1.3, -1.5, -0.6, -0.75, 0.3);
        arrow(canvas, -0.5, -1.5, 0.2, -0.75, 0.3);
      } else if (type === 'ntc') {
        path(canvas, -1.2, 0.8, -0.8, 0.8, 0.8, -0.8);
      }

      return;
    case 'potentiometer':
      leads(canvas, 1.2);
      path(canvas, -1.2, 0, -1, -0.45, -0.6, 0.45, -0.2, -0.45, 0.2, 0.45, 0.6, -0.45, 1, 0.45, 1.2, 0);
      arrow(canvas, 0, 2, 0, 0.45);

      return;
    case 'capacitor':
      leads(canvas, 0.25);
      path(canvas, -0.25, -0.85, -0.25, 0.85);
      path(canvas, 0.25, -0.85, 0.25, 0.85);

      if (bool(props, 'polar')) {
        path(canvas, -0.95, -0.7, -0.55, -0.7);
        path(canvas, -0.75, -0.9, -0.75, -0.5);
      }

      return;
    case 'inductor':
      leads(canvas, 1.4);
      canvas.beginPath();

      for (let index = 0; index < 4; index += 1) {
        canvas.arc(-1.05 + 0.7 * index, 0, 0.35, Math.PI, 0);
      }

      canvas.stroke();

      return;
    case 'transformer':
      for (const sign of [-1, 1]) {
        path(canvas, 2 * sign, -2, 0.7 * sign, -2, 0.7 * sign, -1.4);
        path(canvas, 2 * sign, 2, 0.7 * sign, 2, 0.7 * sign, 1.4);
        canvas.beginPath();

        for (let index = 0; index < 4; index += 1) {
          canvas.arc(0.7 * sign, -1.05 + 0.7 * index, 0.35, -Math.PI / 2, Math.PI / 2, sign > 0);
        }

        canvas.stroke();
        path(canvas, 0.1 * sign, -1.4, 0.1 * sign, 1.4);
        circle(canvas, 1.2 * sign, -1.5, 0.08, true);
      }

      return;
    case 'vdc':
    case 'vac':
    case 'function':
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);

      if (type === 'vdc') {
        path(canvas, -0.7, 0, -0.3, 0);
        path(canvas, -0.5, -0.2, -0.5, 0.2);
        path(canvas, 0.5, -0.2, 0.5, 0.2);
      } else {
        waveIcon(canvas, type === 'vac' ? 'sine' : String(props.wave));
      }

      return;
    case 'battery':
      leads(canvas, 0.6);
      path(canvas, -0.6, -0.9, -0.6, 0.9);
      path(canvas, 0.2, -0.9, 0.2, 0.9);
      canvas.lineWidth *= 2;
      path(canvas, -0.2, -0.45, -0.2, 0.45);
      path(canvas, 0.6, -0.45, 0.6, 0.45);
      canvas.lineWidth /= 2;

      return;
    case 'idc':
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);
      arrow(canvas, 0.6, 0, -0.6, 0);

      return;
    case 'vcvs':
    case 'vccs':
      path(canvas, 3, -1, 1, -1, 1, -0.7);
      path(canvas, 3, 1, 1, 1, 1, 0.7);
      shape(canvas, ink.body, 1, -0.9, 1.7, 0, 1, 0.9, 0.3, 0);
      path(canvas, -3, -1, -1.4, -1);
      path(canvas, -3, 1, -1.4, 1);
      canvas.strokeRect(-2, -2, 4, 4);

      return;
    case 'switch':
    case 'button': {
      const on = bool(props, 'closed');
      leads(canvas, 1);
      canvas.fillStyle = ink.stroke;
      circle(canvas, -1, 0, 0.12, true);
      circle(canvas, 1, 0, 0.12, true);

      if (type === 'button') {
        const y = on ? -0.12 : -0.6;
        path(canvas, -1, y, 1, y);
        path(canvas, 0, y, 0, y - 0.55);
        path(canvas, -0.35, y - 0.55, 0.35, y - 0.55);
      } else {
        path(canvas, -1, 0, on ? 1 : 0.8, on ? 0 : -0.9);
      }

      return;
    }

    case 'spdt': {
      const y = bool(props, 'closed') ? 1 : -1;
      canvas.fillStyle = ink.stroke;
      path(canvas, -2, 0, -1, 0);
      path(canvas, 1, -1, 2, -1);
      path(canvas, 1, 1, 2, 1);
      circle(canvas, -1, 0, 0.12, true);
      circle(canvas, 1, -1, 0.12, true);
      circle(canvas, 1, 1, 0.12, true);
      path(canvas, -1, 0, 1, y);

      return;
    }

    case 'relay': {
      const on = (live?.visual ?? 0) === 1;
      path(canvas, -3, -1, -1.8, -1, -1.8, -0.8);
      path(canvas, -3, 1, -1.8, 1, -1.8, 0.8);
      canvas.fillRect(-2.3, -0.8, 1, 1.6);
      canvas.strokeRect(-2.3, -0.8, 1, 1.6);
      path(canvas, 3, 0, 0.4, 0);
      path(canvas, 3, -2, 1.8, -2, 1.8, -1);
      path(canvas, 3, 2, 1.8, 2, 1.8, 1);
      path(canvas, 0.4, 0, 1.8, on ? 1 : -1);
      canvas.save();
      canvas.setLineDash([0.2, 0.2]);
      path(canvas, -1.3, 0, 0.8, on ? 0.3 : -0.3);
      canvas.restore();

      return;
    }

    case 'fuse':
      leads(canvas, 1.2);
      canvas.strokeRect(-1.2, -0.4, 2.4, 0.8);

      if ((live?.visual ?? 0) === 1) {
        path(canvas, -1.2, 0, -0.4, 0);
        path(canvas, 0.4, 0, 1.2, 0);
        path(canvas, -0.3, -0.3, 0.3, 0.3);
      } else {
        path(canvas, -1.2, 0, 1.2, 0);
      }

      return;
    case 'diode':
      diode(canvas, ink);
      path(canvas, 0.7, -0.75, 0.7, 0.75);

      return;
    case 'schottky':
      diode(canvas, ink);
      path(canvas, 0.4, -0.5, 0.4, -0.75, 0.7, -0.75, 0.7, 0.75, 1, 0.75, 1, 0.5);

      return;
    case 'zener':
      diode(canvas, ink);
      path(canvas, 0.4, -0.95, 0.7, -0.75, 0.7, 0.75, 1, 0.95);

      return;
    case 'led':
    case 'ledblink':
    case 'ledbi': {
      const back = type === 'ledbi' && (live?.i[0] ?? 0) < 0;
      const color = LED_COLORS[String(back ? props.color2 : props.color)] ?? LED_COLORS.red;
      const power = props.color === 'ir' && !back ? 0 : Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(live?.i[0] ?? 0) : live?.visual ?? 0, 0) / num(props, 'inom', 0.02)) * (1 - 0.6 * (live?.wear ?? 0));
      glow(canvas, 0, 0, 2.6, color, power);
      diode(canvas, { ...ink, body: power > 0.02 ? color : ink.body });
      path(canvas, 0.7, -0.75, 0.7, 0.75);
      arrow(canvas, 0, -0.95, 0.5, -1.5, 0.28);
      arrow(canvas, 0.5, -0.8, 1, -1.35, 0.28);

      if (type === 'ledbi') {
        path(canvas, -0.7, -0.75, -0.7, 0.75);
      } else if (type === 'ledblink') {
        path(canvas, -0.5, 1.15, -0.2, 1.15, -0.2, 0.9, 0.2, 0.9, 0.2, 1.15, 0.5, 1.15);
      }

      return;
    }

    case 'ledrgb': {
      [['#ff5a4d', -1], ['#4fe08a', 0], ['#5aa9ff', 1]].forEach(([color, y], index) => {
        const power = Math.sqrt(Math.abs(live?.i[index] ?? 0) / num(props, 'inom', 0.02));
        glow(canvas, 0, Number(y) * 0.5, 2.4, String(color), power);
        path(canvas, -3, Number(y), -1.4, Number(y) * 0.9);
      });
      path(canvas, 1.6, 0, 3, 0);
      canvas.fillStyle = ink.body;
      canvas.globalAlpha = 0.75;
      circle(canvas, 0, 0, 1.6, true);
      canvas.globalAlpha = 1;
      ['#ff5a4d', '#4fe08a', '#5aa9ff'].forEach((color, index) => {
        canvas.fillStyle = Math.abs(live?.i[index] ?? 0) > 2e-4 ? color : ink.body;
        circle(canvas, 0, (index - 1) * 0.85, 0.36, true);
      });

      return;
    }

    case 'ledstrip': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
      const power = Math.sqrt(Math.max(live?.i[0] ?? 0, 0) / num(props, 'inom', 0.02));
      leads(canvas, 1.6);
      canvas.fillRect(-1.6, -0.5, 3.2, 1);
      canvas.strokeRect(-1.6, -0.5, 3.2, 1);

      for (const x of [-1, 0, 1]) {
        glow(canvas, x, 0, 1.4, color, power);
        canvas.fillStyle = power > 0.05 ? color : ink.body;
        canvas.fillRect(x - 0.3, -0.3, 0.6, 0.6);
        canvas.strokeRect(x - 0.3, -0.3, 0.6, 0.6);
      }

      return;
    }

    case 'ledbar': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.red;
      canvas.fillRect(-1, -4.6, 2, 10.2);
      canvas.strokeRect(-1, -4.6, 2, 10.2);

      for (let index = 0; index < 10; index += 1) {
        const power = Math.sqrt(Math.max(live?.i[index] ?? 0, 0) / num(props, 'inom', 0.02));
        path(canvas, -2, index - 4, -1, index - 4);
        path(canvas, 1, index - 4, 2, index - 4);
        glow(canvas, 0, index - 4, 1.2, color, power * 0.7);
        canvas.fillStyle = power > 0.05 ? color : '#1f1f1f';
        canvas.fillRect(-0.7, index - 4.3, 1.4, 0.6);
      }

      return;
    }

    case 'solar':
      leads(canvas, 1.4);
      canvas.fillStyle = '#1d3a5c';
      canvas.fillRect(-1.4, -0.9, 2.8, 1.8);
      canvas.strokeRect(-1.4, -0.9, 2.8, 1.8);
      path(canvas, -0.47, -0.9, -0.47, 0.9);
      path(canvas, 0.47, -0.9, 0.47, 0.9);
      path(canvas, -1.4, 0, 1.4, 0);

      return;
    case 'varistor':
      leads(canvas, 1.2);
      canvas.strokeRect(-1.2, -0.45, 2.4, 0.9);
      path(canvas, -1.4, 0.95, -0.9, 0.95, 0.9, -0.95);

      return;
    case 'scr':
      diode(canvas, ink);
      path(canvas, 0.7, -0.75, 0.7, 0.75);
      path(canvas, 1, 2, 1, 1.1, 0.7, 0.3);

      return;
    case 'triac':
      leads(canvas, 0.7);
      path(canvas, -0.7, -1.2, -0.7, 1.2);
      path(canvas, 0.7, -1.2, 0.7, 1.2);
      shape(canvas, ink.body, -0.7, -1.1, -0.7, 0, 0.7, -0.55);
      shape(canvas, ink.body, 0.7, 0, 0.7, 1.1, -0.7, 0.55);
      path(canvas, 1, 2, 1, 1.4, 0.7, 1);

      return;
    case 'phototransistor':
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);
      path(canvas, -0.5, 0.3, 0.5, 0.3);
      path(canvas, -1, 0, -0.35, 0.3);
      arrow(canvas, 0.35, 0.3, 0.95, 0, 0.3);
      arrow(canvas, -0.9, -1.7, -0.3, -1.05, 0.28);
      arrow(canvas, -0.2, -1.7, 0.4, -1.05, 0.28);

      return;
    case 'optocoupler':
      canvas.fillRect(-2, -1.8, 4, 3.6);
      canvas.strokeRect(-2, -1.8, 4, 3.6);
      path(canvas, -3, -1, -1.2, -1, -1.2, 1, -3, 1);
      shape(canvas, (live?.visual ?? 0) > 2e-4 ? '#ff5a4d' : ink.body, -1.6, -0.35, -0.8, -0.35, -1.2, 0.35);
      path(canvas, -1.6, 0.35, -0.8, 0.35);
      arrow(canvas, -0.6, -0.3, 0.3, -0.3, 0.25);
      arrow(canvas, -0.6, 0.2, 0.3, 0.2, 0.25);
      path(canvas, 0.7, -0.8, 0.7, 0.8);
      path(canvas, 3, -1, 1.4, -1, 0.7, -0.3);
      path(canvas, 3, 1, 1.4, 1);
      arrow(canvas, 0.7, 0.3, 1.4, 1, 0.3);

      return;
    case 'darlington':
      bipolar(canvas, ink, false);
      path(canvas, -0.1, -0.85, -0.1, -0.35);

      return;
    case 'npn':
    case 'pnp':
      bipolar(canvas, ink, type === 'pnp');

      return;
    case 'nmos':
    case 'pmos':
      mosfet(canvas, ink, type === 'pmos');

      return;
    case 'opamp':
      shape(canvas, ink.body, -2, -2, 2, 0, -2, 2);
      path(canvas, -3, -1, -2, -1);
      path(canvas, -3, 1, -2, 1);
      path(canvas, 2, 0, 3, 0);
      path(canvas, -1.7, -1, -1.2, -1);
      path(canvas, -1.7, 1, -1.2, 1);
      path(canvas, -1.45, 0.75, -1.45, 1.25);

      return;
    case 'lamp': {
      const power = live?.visual ?? 0;
      glow(canvas, 0, 0, 3, '#ffd98a', Math.sqrt(Math.max(power, 0)));
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);
      path(canvas, -0.7, -0.7, 0.7, 0.7);
      path(canvas, -0.7, 0.7, 0.7, -0.7);

      return;
    }

    case 'motor': {
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);
      const turn = ((live?.visual ?? 0) * (live?.time ?? 0)) % (2 * Math.PI);
      const shown = Math.abs(live?.visual ?? 0) > 1 ? performance.now() / 150 : turn;
      canvas.save();
      canvas.rotate(shown);
      path(canvas, -0.65, 0, 0.65, 0);
      path(canvas, 0, -0.65, 0, 0.65);
      canvas.restore();

      return;
    }

    case 'buzzer': {
      leads(canvas, 0.9);
      canvas.beginPath();
      canvas.arc(0, 0, 0.9, 0, Math.PI, true);
      canvas.closePath();
      canvas.fill();
      canvas.stroke();

      if ((live?.visual ?? 0) > 0.5) {
        for (const radius of [1.2, 1.5]) {
          canvas.beginPath();
          canvas.arc(0, 0, radius, -2.3, -0.8);
          canvas.stroke();
        }
      }

      return;
    }

    case 'voltmeter':
    case 'ammeter':
      leads(canvas, 1);
      circle(canvas, 0, 0, 1, true);

      return;
    case 'logicin':
    case 'clock': {
      const high = live ? live.level[0] === 1 : bool(props, 'on');
      path(canvas, 1, 0, 2, 0);
      canvas.save();
      canvas.fillStyle = high ? LEVEL_COLORS[1] : ink.body;
      canvas.fillRect(-1, -1, 2, 2);
      canvas.strokeRect(-1, -1, 2, 2);

      if (type === 'clock') {
        canvas.strokeStyle = high ? '#0a0a0a' : ink.stroke;
        waveIcon(canvas, 'square');
      }

      canvas.restore();

      return;
    }

    case 'probe': {
      const level = live ? live.level[0] : 3;
      path(canvas, -2, 0, -1, 0);
      glow(canvas, 0, 0, 2.4, LEVEL_COLORS[1], level === 1 ? 1 : 0);
      canvas.save();
      canvas.fillStyle = level === 0 || !live ? ink.body : LEVEL_COLORS[level];
      circle(canvas, 0, 0, 1, true);
      canvas.restore();

      return;
    }

    case 'hexdisplay':
    case 'display7': {
      const [x0, y0, x1, y1] = CATALOG[type].box(props);
      CATALOG[type].pins(props).forEach((pin) => path(canvas, pin.x, pin.y, x0, pin.y));
      canvas.fillStyle = '#1c0f0e';
      canvas.fillRect(x0, y0, x1 - x0, y1 - y0);
      canvas.strokeRect(x0, y0, x1 - x0, y1 - y0);
      const level = live?.level ?? [];
      const word = level.slice(0, 4).reduce((total, bit, index) => total + (bit === 1 ? 2 ** index : 0), 0);
      const known = level.length > 0 && level.slice(0, 4).every((bit) => bit < 2);
      const mask = type === 'hexdisplay' ? (known ? SEGMENTS[word] : 0) : level.slice(0, 7).reduce((total, bit, index) => total + (bit === 1 ? 2 ** index : 0), 0);
      const height = (y1 - y0) * 0.66;
      sevenSegments(canvas, (x0 + x1) / 2 - height * 0.25, (y0 + y1) / 2 - height / 2, height, mask, '#ff5a4d', '#3a1f1c');

      return;
    }

    default:
  }

  if (['and', 'or', 'nand', 'nor', 'xor', 'xnor', 'not', 'buffer', 'tristate'].includes(type)) {
    gate(canvas, ink, type, Math.min(Math.max(Math.round(num(props, 'inputs', 2)), 2), 8));

    return;
  }

  const [x0, y0, x1, y1] = CATALOG[type].box(props);
  canvas.fillRect(x0, y0, x1 - x0, y1 - y0);
  canvas.strokeRect(x0, y0, x1 - x0, y1 - y0);

  for (const pin of CATALOG[type].pins(props)) {
    path(canvas, pin.x, pin.y, Math.min(Math.max(pin.x, x0), x1), Math.min(Math.max(pin.y, y0), y1));
  }
}

function damage(canvas: G, part: Part, live: Live, scale: number): void {
  const { strain = 0, wear = 0, failure = 0 } = live;
  const [x0, y0, x1, y1] = CATALOG[part.type].box(part.props);
  const [cx, cy] = transform(part, (x0 + x1) / 2, (y0 + y1) / 2);
  const radius = Math.max(Math.min(x1 - x0, y1 - y0) * 0.55, 1.1);
  const burnt = failure > 0 && failure !== FUSE_OPEN;
  const now = performance.now() / 1000;

  if (!burnt && strain > 0.8 && failure === 0) {
    glow(canvas, cx, cy, radius * 2, '#ff6a2c', Math.min((strain - 0.8) * 0.9, 1));
  }

  if (burnt) {
    const canvasGradient = canvas.createRadialGradient(cx, cy, 0, cx, cy, radius * 1.7);
    canvasGradient.addColorStop(0, 'rgba(58,46,40,.95)');
    canvasGradient.addColorStop(0.55, 'rgba(58,46,40,.7)');
    canvasGradient.addColorStop(1, 'rgba(58,46,40,0)');
    canvas.fillStyle = canvasGradient;
    canvas.fillRect(cx - radius * 2, cy - radius * 2, 4 * radius, 4 * radius);
    canvas.strokeStyle = '#ff7a6b';
    canvas.lineWidth = Math.max(0.2, 1.4 / scale);
    path(canvas, cx - 0.65, cy - 0.65, cx + 0.65, cy + 0.65);
    path(canvas, cx - 0.65, cy + 0.65, cx + 0.65, cy - 0.65);
  }

  if (scale >= 6 && (burnt || strain > 1.15)) {
    for (let index = 0; index < 5; index += 1) {
      const phase = (now * 0.45 + index / 5) % 1;
      canvas.fillStyle = `rgba(196,204,199,${(burnt ? 0.2 : 0.3) * Math.sin(Math.PI * phase)})`;
      canvas.beginPath();
      canvas.arc(cx + Math.sin(now * 1.3 + index * 2.1) * 0.35 * (0.4 + phase), cy - 0.5 - phase * 3.2, 0.25 + phase * 0.65, 0, 7);
      canvas.fill();
    }
  }

  if (scale >= 9 && wear > 0.01 && failure === 0) {
    canvas.fillStyle = '#2e2e2e';
    canvas.fillRect(cx - 1, cy + radius + 0.35, 2, 0.24);
    canvas.fillStyle = wear > 0.8 ? '#ff8a7a' : wear > 0.5 ? '#e8b451' : '#9e9e9e';
    canvas.fillRect(cx - 1, cy + radius + 0.35, 2 * (1 - wear), 0.24);
  }
}

export const LETTERS: Record<string, string> = { bridge: '~ +', voltmeter: 'V', ammeter: 'A', timer555: '555', regulator: 'REG', counter4: tr('CNT'), shift8: tr('SHIFT'), register8: 'REG', adder4: tr('ADD'), fulladder: tr('ADD'), comparator4: 'COMP', decoder3: '3:8', mux4: 'MUX', demux4: 'DEMUX', bcd7seg: '7SEG', ram16: 'RAM', rom256: 'ROM', dff: 'D', tff: 'T', jkff: 'JK', srlatch: 'SR' };

export interface DrawOptions {
  /** Pixels per grid unit; small scales skip the text. */
  scale: number;
  labels: boolean;
}

export function drawPart(canvas: G, part: Part, ink: Ink, live: Live | null, drawOptions: DrawOptions): void {
  canvas.save();
  canvas.translate(part.x, part.y);
  canvas.rotate((part.rot * Math.PI) / 2);
  canvas.scale(1, part.flip ? -1 : 1);
  canvas.strokeStyle = ink.stroke;
  canvas.lineWidth = Math.max(0.13, 1 / drawOptions.scale);
  canvas.lineJoin = 'round';
  canvas.lineCap = 'round';
  drawBody(canvas, part, ink, live);
  canvas.restore();

  if (live && (live.failure || live.wear || (live.strain ?? 0) > 0.8)) {
    damage(canvas, part, live, drawOptions.scale);
  }

  if (drawOptions.scale < 7) {
    return;
  }

  const otherDefinition = CATALOG[part.type];
  const write = (text: string, x: number, y: number, size: number, align: CanvasTextAlign, color: string): void => {
    withFont(canvas, { x, y, size, weight: 400 }, (unit) => {
      canvas.textAlign = align;
      canvas.textBaseline = 'middle';

      // A halo in the board colour keeps text readable over wires.
      if (drawOptions.labels && !otherDefinition.chip && color !== '#0a0a0a') {
        canvas.strokeStyle = 'rgba(18,23,21,.85)';
        canvas.lineWidth = 0.25 * unit;
        canvas.strokeText(text, 0, 0);
      }

      canvas.fillStyle = color;
      canvas.fillText(text, 0, 0);
    });
  };
  const vertical = part.rot % 2 === 1;

  if (part.type === 'text') {
    write(String(part.props.text), part.x, part.y, 0.95, 'left', ink.text);

    return;
  }

  if (part.type === 'label') {
    const left = part.rot === 2;
    write(String(part.props.name), part.x + (left ? -0.55 : 0.55), part.y, 0.75, left ? 'right' : 'left', ink.text);

    return;
  }

  if (otherDefinition.chip) {
    const [x0, y0, x1, y1] = otherDefinition.box(part.props);
    const [cx, cy] = transform(part, (x0 + x1) / 2, (y0 + y1) / 2);
    write(LETTERS[part.type] ?? part.type.toUpperCase(), cx, cy - (part.type === 'regulator' ? 0.2 : 0), 0.7, 'center', ink.text);

    if (drawOptions.scale >= 11 && part.type !== 'regulator') {
      for (const pin of otherDefinition.pins(part.props)) {
        const ix = Math.min(Math.max(pin.x, x0 + 0.25), x1 - 0.25);
        const iy = Math.min(Math.max(pin.y, y0 + 0.5), y1 - 0.5);
        const [x, y] = transform(part, ix, iy);
        const [ox] = transform(part, 0, 0);
        const center = pin.x > x0 && pin.x < x1;
        write(pin.name, x, y, 0.52, center || vertical ? 'center' : x < ox ? 'left' : 'right', ink.soft);
      }
    }
  } else if (LETTERS[part.type]) {
    write(LETTERS[part.type], part.x, part.y, 0.95, 'center', ink.text);
  }

  if (part.type === 'logicin' && live) {
    write(live.level[0] === 1 ? '1' : '0', part.x, part.y, 1, 'center', live.level[0] === 1 ? '#0a0a0a' : ink.text);
  }

  if (!drawOptions.labels || part.type === 'ground') {
    return;
  }

  const [bx0, by0, bx1, by1] = otherDefinition.box(part.props);
  const corners = [transform(part, bx0, by0), transform(part, bx1, by1)];
  const right = Math.max(corners[0][0], corners[1][0]);
  const highest = Math.min(corners[0][1], corners[1][1]);
  const topPin = otherDefinition.chip && otherDefinition.pins(part.props).some((pin) => pin.y < by0);
  const shown = otherDefinition.props.find((definition) => definition.key === otherDefinition.show);
  let value = shown ? formatValue(Number(part.props[shown.key]), shown.unit ?? '') : '';

  if (part.type === 'voltmeter' && live) {
    value = formatValue(live.visual, 'V');
  } else if (part.type === 'ammeter' && live) {
    value = formatValue(live.visual, 'A');
  } else if (part.type === 'motor' && live) {
    value = `${Math.round((live.visual * 60) / (2 * Math.PI))} rpm`;
  }

  if (part.type === 'rail') {
    write(value, part.x, part.y - 1.35, 0.66, 'center', ink.text);

    return;
  }

  if (vertical) {
    const tall = part.type === 'led' || part.type === 'ldr' ? 0.9 : 0.25;
    write(part.id, right + tall, part.y - (value ? 0.45 : 0), 0.66, 'left', ink.soft);

    if (value) {
      write(value, right + tall, part.y + 0.45, 0.66, 'left', ink.text);
    }
  } else {
    const y = highest - 0.4;
    write(value ? `${part.id} ${value}` : part.id, topPin ? Math.min(corners[0][0], corners[1][0]) + 0.6 : (corners[0][0] + corners[1][0]) / 2, y, 0.66, 'center', ink.text);
  }
}
