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

function path(g: G, ...p: number[]): void {
  g.beginPath();
  g.moveTo(p[0], p[1]);

  for (let k = 2; k < p.length; k += 2) {
    g.lineTo(p[k], p[k + 1]);
  }

  g.stroke();
}

function circle(g: G, x: number, y: number, r: number, fill = false): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);

  if (fill) {
    g.fill();
  }

  g.stroke();
}

function shape(g: G, fill: string, ...p: number[]): void {
  g.beginPath();
  g.moveTo(p[0], p[1]);

  for (let k = 2; k < p.length; k += 2) {
    g.lineTo(p[k], p[k + 1]);
  }

  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.stroke();
}

function leads(g: G, inner: number): void {
  path(g, -2, 0, -inner, 0);
  path(g, inner, 0, 2, 0);
}

function arrow(g: G, x1: number, y1: number, x2: number, y2: number, size = 0.35): void {
  const a = Math.atan2(y2 - y1, x2 - x1);
  path(g, x1, y1, x2, y2);
  g.beginPath();
  g.moveTo(x2, y2);
  g.lineTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
  g.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
  g.closePath();
  g.fillStyle = g.strokeStyle;
  g.fill();
}

function glow(g: G, x: number, y: number, r: number, color: string, power: number): void {
  if (power <= 0.01) {
    return;
  }

  g.save();
  g.globalAlpha = Math.min(power, 1) * 0.55;
  const f = g.createRadialGradient(x, y, 0, x, y, r);
  f.addColorStop(0, color);
  f.addColorStop(1, 'transparent');
  g.fillStyle = f;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
  g.restore();
}

function waveIcon(g: G, kind: string): void {
  const w = 0.55;

  if (kind === 'square' || kind === 'pulse') {
    path(g, -w, 0.3, -w, -0.3, 0, -0.3, 0, 0.3, w, 0.3, w, -0.3);
  } else if (kind === 'triangle') {
    path(g, -w, 0, -w / 2, -0.35, w / 2, 0.35, w, 0);
  } else if (kind === 'saw') {
    path(g, -w, 0.3, 0, -0.3, 0, 0.3, w, -0.3);
  } else {
    g.beginPath();

    for (let k = 0; k <= 16; k += 1) {
      g.lineTo(-w + (2 * w * k) / 16, -0.35 * Math.sin((2 * Math.PI * k) / 16));
    }

    g.stroke();
  }
}

function diode(g: G, ink: Ink): void {
  leads(g, 0.7);
  shape(g, ink.body, -0.7, -0.75, -0.7, 0.75, 0.7, 0);
}

function bipolar(g: G, ink: Ink, pnp: boolean): void {
  g.fillStyle = ink.body;
  circle(g, 0.3, 0, 1.45, true);
  path(g, -2, 0, -0.4, 0);
  g.lineWidth *= 2;
  path(g, -0.4, -0.85, -0.4, 0.85);
  g.lineWidth /= 2;
  path(g, 1, -2, 1, -1.2, -0.4, -0.4);
  path(g, 1, 2, 1, 1.2, -0.4, 0.4);

  if (pnp) {
    arrow(g, 0.95, -1.17, 0.05, -0.66);
  } else {
    arrow(g, -0.05, 0.6, 0.8, 1.09);
  }
}

function mosfet(g: G, ink: Ink, p: boolean): void {
  g.fillStyle = ink.body;
  circle(g, 0.3, 0, 1.45, true);
  path(g, -2, 0, -0.65, 0);
  path(g, -0.65, -0.8, -0.65, 0.8);
  path(g, -0.3, -1, -0.3, -0.45);
  path(g, -0.3, -0.25, -0.3, 0.25);
  path(g, -0.3, 0.45, -0.3, 1);
  path(g, 1, -2, 1, -0.75, -0.3, -0.75);
  path(g, 1, 2, 1, 0.75, -0.3, 0.75);

  if (p) {
    path(g, -0.3, 0, 1, 0, 1, -0.75);
    arrow(g, 0, 0, 0.75, 0, 0.3);
  } else {
    path(g, 1, 0.75, 1, 0, -0.3, 0);
    arrow(g, 0.6, 0, -0.25, 0, 0.3);
  }
}

function gate(g: G, ink: Ink, type: string, count: number): void {
  const half = Math.max(1.5, Math.floor(count / 2) + 0.5);
  const kind = type.replace(/^n(?=and|or)/, '').replace('xnor', 'xor');
  const inverted = ['nand', 'nor', 'xnor', 'not'].includes(type);
  const tip = inverted ? 1.6 : 2;
  g.fillStyle = ink.body;
  g.beginPath();

  if (kind === 'and') {
    g.moveTo(-2, -half);
    g.lineTo(0, -half);
    g.bezierCurveTo(tip * 1.3, -half, tip * 1.3, half, 0, half);
    g.lineTo(-2, half);
    g.closePath();
  } else if (kind === 'or' || kind === 'xor') {
    g.moveTo(-2, -half);
    g.quadraticCurveTo(0.6, -half, tip, 0);
    g.quadraticCurveTo(0.6, half, -2, half);
    g.quadraticCurveTo(-1, 0, -2, -half);
  } else {
    g.moveTo(-2, -1.4);
    g.lineTo(tip, 0);
    g.lineTo(-2, 1.4);
    g.closePath();
  }

  g.fill();
  g.stroke();

  if (kind === 'xor') {
    g.beginPath();
    g.moveTo(-2.4, -half);
    g.quadraticCurveTo(-1.4, 0, -2.4, half);
    g.stroke();
  }

  const end = kind === 'and' ? tip * 0.975 : tip;

  if (inverted) {
    circle(g, end + 0.2, 0, 0.2);
    path(g, end + 0.4, 0, 3, 0);
  } else {
    path(g, end, 0, 3, 0);
  }

  const rows = ['not', 'buffer', 'tristate'].includes(type) ? [0] : gateRows(count);

  for (const y of rows) {
    const reach = kind === 'or' || kind === 'xor' ? -1.5 - 0.5 * (y / half) ** 2 : -2;
    path(g, -3, y, reach, y);
  }

  if (type === 'tristate') {
    path(g, 0, 2, 0, 0.72);
  }
}

function sevenSegments(g: G, x: number, y: number, h: number, mask: number, on: string, off: string): void {
  const w = h * 0.5;
  const s: [number, number, number, number][] = [[0, 0, w, 0], [w, 0, w, h / 2], [w, h / 2, w, h], [0, h, w, h], [0, h / 2, 0, h], [0, 0, 0, h / 2], [0, h / 2, w, h / 2]];
  g.save();
  g.lineCap = 'round';
  g.lineWidth = h * 0.1;
  const gap = h * 0.08;
  s.forEach(([a, b, c, d], k) => {
    g.strokeStyle = (mask >> k) & 1 ? on : off;
    const horizontal = b === d;
    path(g, x + a + (horizontal ? gap : 0), y + b + (horizontal ? 0 : gap), x + c - (horizontal ? gap : 0), y + d - (horizontal ? 0 : gap));
  });
  g.restore();
}

/** Draws in grid units, around the origin, before rotation. */
function drawBody(g: G, part: Pick<Part, 'type' | 'props'>, ink: Ink, live: Live | null): void {
  const { type, props } = part;
  g.fillStyle = ink.body;

  switch (type) {
    case 'ground':
      path(g, 0, 0, 0, 0.6);
      path(g, -0.8, 0.6, 0.8, 0.6);
      path(g, -0.5, 0.9, 0.5, 0.9);
      path(g, -0.2, 1.2, 0.2, 1.2);

      return;
    case 'rail':
      path(g, 0, 0, 0, -0.8);
      path(g, -0.6, -0.8, 0.6, -0.8);

      return;
    case 'label':
      path(g, 0, 0, 0.4, 0);

      return;
    case 'resistor':
    case 'ldr':
    case 'ntc':
      leads(g, 1.2);
      path(g, -1.2, 0, -1, -0.45, -0.6, 0.45, -0.2, -0.45, 0.2, 0.45, 0.6, -0.45, 1, 0.45, 1.2, 0);

      if (type === 'ldr') {
        arrow(g, -1.3, -1.5, -0.6, -0.75, 0.3);
        arrow(g, -0.5, -1.5, 0.2, -0.75, 0.3);
      } else if (type === 'ntc') {
        path(g, -1.2, 0.8, -0.8, 0.8, 0.8, -0.8);
      }

      return;
    case 'potentiometer':
      leads(g, 1.2);
      path(g, -1.2, 0, -1, -0.45, -0.6, 0.45, -0.2, -0.45, 0.2, 0.45, 0.6, -0.45, 1, 0.45, 1.2, 0);
      arrow(g, 0, 2, 0, 0.45);

      return;
    case 'capacitor':
      leads(g, 0.25);
      path(g, -0.25, -0.85, -0.25, 0.85);
      path(g, 0.25, -0.85, 0.25, 0.85);

      if (bool(props, 'polar')) {
        path(g, -0.95, -0.7, -0.55, -0.7);
        path(g, -0.75, -0.9, -0.75, -0.5);
      }

      return;
    case 'inductor':
      leads(g, 1.4);
      g.beginPath();

      for (let k = 0; k < 4; k += 1) {
        g.arc(-1.05 + 0.7 * k, 0, 0.35, Math.PI, 0);
      }

      g.stroke();

      return;
    case 'transformer':
      for (const s of [-1, 1]) {
        path(g, 2 * s, -2, 0.7 * s, -2, 0.7 * s, -1.4);
        path(g, 2 * s, 2, 0.7 * s, 2, 0.7 * s, 1.4);
        g.beginPath();

        for (let k = 0; k < 4; k += 1) {
          g.arc(0.7 * s, -1.05 + 0.7 * k, 0.35, -Math.PI / 2, Math.PI / 2, s > 0);
        }

        g.stroke();
        path(g, 0.1 * s, -1.4, 0.1 * s, 1.4);
        circle(g, 1.2 * s, -1.5, 0.08, true);
      }

      return;
    case 'vdc':
    case 'vac':
    case 'function':
      leads(g, 1);
      circle(g, 0, 0, 1, true);

      if (type === 'vdc') {
        path(g, -0.7, 0, -0.3, 0);
        path(g, -0.5, -0.2, -0.5, 0.2);
        path(g, 0.5, -0.2, 0.5, 0.2);
      } else {
        waveIcon(g, type === 'vac' ? 'sine' : String(props.wave));
      }

      return;
    case 'battery':
      leads(g, 0.6);
      path(g, -0.6, -0.9, -0.6, 0.9);
      path(g, 0.2, -0.9, 0.2, 0.9);
      g.lineWidth *= 2;
      path(g, -0.2, -0.45, -0.2, 0.45);
      path(g, 0.6, -0.45, 0.6, 0.45);
      g.lineWidth /= 2;

      return;
    case 'idc':
      leads(g, 1);
      circle(g, 0, 0, 1, true);
      arrow(g, 0.6, 0, -0.6, 0);

      return;
    case 'vcvs':
    case 'vccs':
      path(g, 3, -1, 1, -1, 1, -0.7);
      path(g, 3, 1, 1, 1, 1, 0.7);
      shape(g, ink.body, 1, -0.9, 1.7, 0, 1, 0.9, 0.3, 0);
      path(g, -3, -1, -1.4, -1);
      path(g, -3, 1, -1.4, 1);
      g.strokeRect(-2, -2, 4, 4);

      return;
    case 'switch':
    case 'button': {
      const on = bool(props, 'closed');
      leads(g, 1);
      g.fillStyle = ink.stroke;
      circle(g, -1, 0, 0.12, true);
      circle(g, 1, 0, 0.12, true);

      if (type === 'button') {
        const y = on ? -0.12 : -0.6;
        path(g, -1, y, 1, y);
        path(g, 0, y, 0, y - 0.55);
        path(g, -0.35, y - 0.55, 0.35, y - 0.55);
      } else {
        path(g, -1, 0, on ? 1 : 0.8, on ? 0 : -0.9);
      }

      return;
    }

    case 'spdt': {
      const y = bool(props, 'closed') ? 1 : -1;
      g.fillStyle = ink.stroke;
      path(g, -2, 0, -1, 0);
      path(g, 1, -1, 2, -1);
      path(g, 1, 1, 2, 1);
      circle(g, -1, 0, 0.12, true);
      circle(g, 1, -1, 0.12, true);
      circle(g, 1, 1, 0.12, true);
      path(g, -1, 0, 1, y);

      return;
    }

    case 'relay': {
      const on = (live?.visual ?? 0) === 1;
      path(g, -3, -1, -1.8, -1, -1.8, -0.8);
      path(g, -3, 1, -1.8, 1, -1.8, 0.8);
      g.fillRect(-2.3, -0.8, 1, 1.6);
      g.strokeRect(-2.3, -0.8, 1, 1.6);
      path(g, 3, 0, 0.4, 0);
      path(g, 3, -2, 1.8, -2, 1.8, -1);
      path(g, 3, 2, 1.8, 2, 1.8, 1);
      path(g, 0.4, 0, 1.8, on ? 1 : -1);
      g.save();
      g.setLineDash([0.2, 0.2]);
      path(g, -1.3, 0, 0.8, on ? 0.3 : -0.3);
      g.restore();

      return;
    }

    case 'fuse':
      leads(g, 1.2);
      g.strokeRect(-1.2, -0.4, 2.4, 0.8);

      if ((live?.visual ?? 0) === 1) {
        path(g, -1.2, 0, -0.4, 0);
        path(g, 0.4, 0, 1.2, 0);
        path(g, -0.3, -0.3, 0.3, 0.3);
      } else {
        path(g, -1.2, 0, 1.2, 0);
      }

      return;
    case 'diode':
      diode(g, ink);
      path(g, 0.7, -0.75, 0.7, 0.75);

      return;
    case 'schottky':
      diode(g, ink);
      path(g, 0.4, -0.5, 0.4, -0.75, 0.7, -0.75, 0.7, 0.75, 1, 0.75, 1, 0.5);

      return;
    case 'zener':
      diode(g, ink);
      path(g, 0.4, -0.95, 0.7, -0.75, 0.7, 0.75, 1, 0.95);

      return;
    case 'led':
    case 'ledblink':
    case 'ledbi': {
      const back = type === 'ledbi' && (live?.i[0] ?? 0) < 0;
      const color = LED_COLORS[String(back ? props.color2 : props.color)] ?? LED_COLORS.red;
      const power = props.color === 'ir' && !back ? 0 : Math.sqrt(Math.max(type === 'ledbi' ? Math.abs(live?.i[0] ?? 0) : live?.visual ?? 0, 0) / num(props, 'inom', 0.02)) * (1 - 0.6 * (live?.wear ?? 0));
      glow(g, 0, 0, 2.6, color, power);
      diode(g, { ...ink, body: power > 0.02 ? color : ink.body });
      path(g, 0.7, -0.75, 0.7, 0.75);
      arrow(g, 0, -0.95, 0.5, -1.5, 0.28);
      arrow(g, 0.5, -0.8, 1, -1.35, 0.28);

      if (type === 'ledbi') {
        path(g, -0.7, -0.75, -0.7, 0.75);
      } else if (type === 'ledblink') {
        path(g, -0.5, 1.15, -0.2, 1.15, -0.2, 0.9, 0.2, 0.9, 0.2, 1.15, 0.5, 1.15);
      }

      return;
    }

    case 'ledrgb': {
      [['#ff5a4d', -1], ['#4fe08a', 0], ['#5aa9ff', 1]].forEach(([color, y], k) => {
        const power = Math.sqrt(Math.abs(live?.i[k] ?? 0) / num(props, 'inom', 0.02));
        glow(g, 0, Number(y) * 0.5, 2.4, String(color), power);
        path(g, -3, Number(y), -1.4, Number(y) * 0.9);
      });
      path(g, 1.6, 0, 3, 0);
      g.fillStyle = ink.body;
      g.globalAlpha = 0.75;
      circle(g, 0, 0, 1.6, true);
      g.globalAlpha = 1;
      ['#ff5a4d', '#4fe08a', '#5aa9ff'].forEach((color, k) => {
        g.fillStyle = Math.abs(live?.i[k] ?? 0) > 2e-4 ? color : ink.body;
        circle(g, 0, (k - 1) * 0.85, 0.36, true);
      });

      return;
    }

    case 'ledstrip': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.white;
      const power = Math.sqrt(Math.max(live?.i[0] ?? 0, 0) / num(props, 'inom', 0.02));
      leads(g, 1.6);
      g.fillRect(-1.6, -0.5, 3.2, 1);
      g.strokeRect(-1.6, -0.5, 3.2, 1);

      for (const x of [-1, 0, 1]) {
        glow(g, x, 0, 1.4, color, power);
        g.fillStyle = power > 0.05 ? color : ink.body;
        g.fillRect(x - 0.3, -0.3, 0.6, 0.6);
        g.strokeRect(x - 0.3, -0.3, 0.6, 0.6);
      }

      return;
    }

    case 'ledbar': {
      const color = LED_COLORS[String(props.color)] ?? LED_COLORS.red;
      g.fillRect(-1, -4.6, 2, 10.2);
      g.strokeRect(-1, -4.6, 2, 10.2);

      for (let k = 0; k < 10; k += 1) {
        const power = Math.sqrt(Math.max(live?.i[k] ?? 0, 0) / num(props, 'inom', 0.02));
        path(g, -2, k - 4, -1, k - 4);
        path(g, 1, k - 4, 2, k - 4);
        glow(g, 0, k - 4, 1.2, color, power * 0.7);
        g.fillStyle = power > 0.05 ? color : '#1f1f1f';
        g.fillRect(-0.7, k - 4.3, 1.4, 0.6);
      }

      return;
    }

    case 'solar':
      leads(g, 1.4);
      g.fillStyle = '#1d3a5c';
      g.fillRect(-1.4, -0.9, 2.8, 1.8);
      g.strokeRect(-1.4, -0.9, 2.8, 1.8);
      path(g, -0.47, -0.9, -0.47, 0.9);
      path(g, 0.47, -0.9, 0.47, 0.9);
      path(g, -1.4, 0, 1.4, 0);

      return;
    case 'varistor':
      leads(g, 1.2);
      g.strokeRect(-1.2, -0.45, 2.4, 0.9);
      path(g, -1.4, 0.95, -0.9, 0.95, 0.9, -0.95);

      return;
    case 'scr':
      diode(g, ink);
      path(g, 0.7, -0.75, 0.7, 0.75);
      path(g, 1, 2, 1, 1.1, 0.7, 0.3);

      return;
    case 'triac':
      leads(g, 0.7);
      path(g, -0.7, -1.2, -0.7, 1.2);
      path(g, 0.7, -1.2, 0.7, 1.2);
      shape(g, ink.body, -0.7, -1.1, -0.7, 0, 0.7, -0.55);
      shape(g, ink.body, 0.7, 0, 0.7, 1.1, -0.7, 0.55);
      path(g, 1, 2, 1, 1.4, 0.7, 1);

      return;
    case 'phototransistor':
      leads(g, 1);
      circle(g, 0, 0, 1, true);
      path(g, -0.5, 0.3, 0.5, 0.3);
      path(g, -1, 0, -0.35, 0.3);
      arrow(g, 0.35, 0.3, 0.95, 0, 0.3);
      arrow(g, -0.9, -1.7, -0.3, -1.05, 0.28);
      arrow(g, -0.2, -1.7, 0.4, -1.05, 0.28);

      return;
    case 'optocoupler':
      g.fillRect(-2, -1.8, 4, 3.6);
      g.strokeRect(-2, -1.8, 4, 3.6);
      path(g, -3, -1, -1.2, -1, -1.2, 1, -3, 1);
      shape(g, (live?.visual ?? 0) > 2e-4 ? '#ff5a4d' : ink.body, -1.6, -0.35, -0.8, -0.35, -1.2, 0.35);
      path(g, -1.6, 0.35, -0.8, 0.35);
      arrow(g, -0.6, -0.3, 0.3, -0.3, 0.25);
      arrow(g, -0.6, 0.2, 0.3, 0.2, 0.25);
      path(g, 0.7, -0.8, 0.7, 0.8);
      path(g, 3, -1, 1.4, -1, 0.7, -0.3);
      path(g, 3, 1, 1.4, 1);
      arrow(g, 0.7, 0.3, 1.4, 1, 0.3);

      return;
    case 'darlington':
      bipolar(g, ink, false);
      path(g, -0.1, -0.85, -0.1, -0.35);

      return;
    case 'npn':
    case 'pnp':
      bipolar(g, ink, type === 'pnp');

      return;
    case 'nmos':
    case 'pmos':
      mosfet(g, ink, type === 'pmos');

      return;
    case 'opamp':
      shape(g, ink.body, -2, -2, 2, 0, -2, 2);
      path(g, -3, -1, -2, -1);
      path(g, -3, 1, -2, 1);
      path(g, 2, 0, 3, 0);
      path(g, -1.7, -1, -1.2, -1);
      path(g, -1.7, 1, -1.2, 1);
      path(g, -1.45, 0.75, -1.45, 1.25);

      return;
    case 'lamp': {
      const power = live?.visual ?? 0;
      glow(g, 0, 0, 3, '#ffd98a', Math.sqrt(Math.max(power, 0)));
      leads(g, 1);
      circle(g, 0, 0, 1, true);
      path(g, -0.7, -0.7, 0.7, 0.7);
      path(g, -0.7, 0.7, 0.7, -0.7);

      return;
    }

    case 'motor': {
      leads(g, 1);
      circle(g, 0, 0, 1, true);
      const turn = ((live?.visual ?? 0) * (live?.time ?? 0)) % (2 * Math.PI);
      const shown = Math.abs(live?.visual ?? 0) > 1 ? performance.now() / 150 : turn;
      g.save();
      g.rotate(shown);
      path(g, -0.65, 0, 0.65, 0);
      path(g, 0, -0.65, 0, 0.65);
      g.restore();

      return;
    }

    case 'buzzer': {
      leads(g, 0.9);
      g.beginPath();
      g.arc(0, 0, 0.9, 0, Math.PI, true);
      g.closePath();
      g.fill();
      g.stroke();

      if ((live?.visual ?? 0) > 0.5) {
        for (const r of [1.2, 1.5]) {
          g.beginPath();
          g.arc(0, 0, r, -2.3, -0.8);
          g.stroke();
        }
      }

      return;
    }

    case 'voltmeter':
    case 'ammeter':
      leads(g, 1);
      circle(g, 0, 0, 1, true);

      return;
    case 'logicin':
    case 'clock': {
      const high = live ? live.level[0] === 1 : bool(props, 'on');
      path(g, 1, 0, 2, 0);
      g.save();
      g.fillStyle = high ? LEVEL_COLORS[1] : ink.body;
      g.fillRect(-1, -1, 2, 2);
      g.strokeRect(-1, -1, 2, 2);

      if (type === 'clock') {
        g.strokeStyle = high ? '#0a0a0a' : ink.stroke;
        waveIcon(g, 'square');
      }

      g.restore();

      return;
    }

    case 'probe': {
      const level = live ? live.level[0] : 3;
      path(g, -2, 0, -1, 0);
      glow(g, 0, 0, 2.4, LEVEL_COLORS[1], level === 1 ? 1 : 0);
      g.save();
      g.fillStyle = level === 0 || !live ? ink.body : LEVEL_COLORS[level];
      circle(g, 0, 0, 1, true);
      g.restore();

      return;
    }

    case 'hexdisplay':
    case 'display7': {
      const [x0, y0, x1, y1] = CATALOG[type].box(props);
      CATALOG[type].pins(props).forEach((p) => path(g, p.x, p.y, x0, p.y));
      g.fillStyle = '#1c0f0e';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      const level = live?.level ?? [];
      const word = level.slice(0, 4).reduce((w, l, k) => w + (l === 1 ? 2 ** k : 0), 0);
      const known = level.length > 0 && level.slice(0, 4).every((l) => l < 2);
      const mask = type === 'hexdisplay' ? (known ? SEGMENTS[word] : 0) : level.slice(0, 7).reduce((w, l, k) => w + (l === 1 ? 2 ** k : 0), 0);
      const h = (y1 - y0) * 0.66;
      sevenSegments(g, (x0 + x1) / 2 - h * 0.25, (y0 + y1) / 2 - h / 2, h, mask, '#ff5a4d', '#3a1f1c');

      return;
    }

    default:
  }

  if (['and', 'or', 'nand', 'nor', 'xor', 'xnor', 'not', 'buffer', 'tristate'].includes(type)) {
    gate(g, ink, type, Math.min(Math.max(Math.round(num(props, 'inputs', 2)), 2), 8));

    return;
  }

  const [x0, y0, x1, y1] = CATALOG[type].box(props);
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  g.strokeRect(x0, y0, x1 - x0, y1 - y0);

  for (const p of CATALOG[type].pins(props)) {
    path(g, p.x, p.y, Math.min(Math.max(p.x, x0), x1), Math.min(Math.max(p.y, y0), y1));
  }
}

/** Heat, smoke, soot and wear over the symbol. Drawn upright: smoke rises whatever the rotation. */
function damage(g: G, part: Part, live: Live, scale: number): void {
  const { strain = 0, wear = 0, failure = 0 } = live;
  const [x0, y0, x1, y1] = CATALOG[part.type].box(part.props);
  const [cx, cy] = transform(part, (x0 + x1) / 2, (y0 + y1) / 2);
  const r = Math.max(Math.min(x1 - x0, y1 - y0) * 0.55, 1.1);
  const burnt = failure > 0 && failure !== FUSE_OPEN;
  const now = performance.now() / 1000;

  if (!burnt && strain > 0.8 && failure === 0) {
    glow(g, cx, cy, r * 2, '#ff6a2c', Math.min((strain - 0.8) * 0.9, 1));
  }

  if (burnt) {
    const f = g.createRadialGradient(cx, cy, 0, cx, cy, r * 1.7);
    f.addColorStop(0, 'rgba(58,46,40,.95)');
    f.addColorStop(0.55, 'rgba(58,46,40,.7)');
    f.addColorStop(1, 'rgba(58,46,40,0)');
    g.fillStyle = f;
    g.fillRect(cx - r * 2, cy - r * 2, 4 * r, 4 * r);
    g.strokeStyle = '#ff7a6b';
    g.lineWidth = Math.max(0.2, 1.4 / scale);
    path(g, cx - 0.65, cy - 0.65, cx + 0.65, cy + 0.65);
    path(g, cx - 0.65, cy + 0.65, cx + 0.65, cy - 0.65);
  }

  if (scale >= 6 && (burnt || strain > 1.15)) {
    for (let k = 0; k < 5; k += 1) {
      const t = (now * 0.45 + k / 5) % 1;
      g.fillStyle = `rgba(196,204,199,${(burnt ? 0.2 : 0.3) * Math.sin(Math.PI * t)})`;
      g.beginPath();
      g.arc(cx + Math.sin(now * 1.3 + k * 2.1) * 0.35 * (0.4 + t), cy - 0.5 - t * 3.2, 0.25 + t * 0.65, 0, 7);
      g.fill();
    }
  }

  if (scale >= 9 && wear > 0.01 && failure === 0) {
    g.fillStyle = '#2e2e2e';
    g.fillRect(cx - 1, cy + r + 0.35, 2, 0.24);
    g.fillStyle = wear > 0.8 ? '#ff8a7a' : wear > 0.5 ? '#e8b451' : '#9e9e9e';
    g.fillRect(cx - 1, cy + r + 0.35, 2 * (1 - wear), 0.24);
  }
}

export const LETTERS: Record<string, string> = { bridge: '~ +', voltmeter: 'V', ammeter: 'A', timer555: '555', regulator: 'REG', counter4: tr('CNT'), shift8: tr('SHIFT'), register8: 'REG', adder4: tr('ADD'), fulladder: tr('ADD'), comparator4: 'COMP', decoder3: '3:8', mux4: 'MUX', demux4: 'DEMUX', bcd7seg: '7SEG', ram16: 'RAM', rom256: 'ROM', dff: 'D', tff: 'T', jkff: 'JK', srlatch: 'SR' };

export interface DrawOptions {
  /** Pixels per grid unit; small scales skip the text. */
  scale: number;
  labels: boolean;
}

export function drawPart(g: G, part: Part, ink: Ink, live: Live | null, o: DrawOptions): void {
  g.save();
  g.translate(part.x, part.y);
  g.rotate((part.rot * Math.PI) / 2);
  g.scale(1, part.flip ? -1 : 1);
  g.strokeStyle = ink.stroke;
  g.lineWidth = Math.max(0.13, 1 / o.scale);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  drawBody(g, part, ink, live);
  g.restore();

  if (live && (live.failure || live.wear || (live.strain ?? 0) > 0.8)) {
    damage(g, part, live, o.scale);
  }

  if (o.scale < 7) {
    return;
  }

  const d = CATALOG[part.type];
  const write = (text: string, x: number, y: number, size: number, align: CanvasTextAlign, color: string): void => {
    g.font = `${size}px "IBM Plex Mono", monospace`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    // A halo in the board colour keeps text readable over wires.
    g.strokeStyle = 'rgba(18,23,21,.85)';
    g.lineWidth = o.labels && !d.chip && color !== '#0a0a0a' ? 0.25 : 0;

    if (g.lineWidth === 0.25) {
      g.strokeText(text, x, y);
    }

    g.fillStyle = color;
    g.fillText(text, x, y);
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

  if (d.chip) {
    const [x0, y0, x1, y1] = d.box(part.props);
    const [cx, cy] = transform(part, (x0 + x1) / 2, (y0 + y1) / 2);
    write(LETTERS[part.type] ?? part.type.toUpperCase(), cx, cy - (part.type === 'regulator' ? 0.2 : 0), 0.7, 'center', ink.text);

    if (o.scale >= 11 && part.type !== 'regulator') {
      for (const p of d.pins(part.props)) {
        const ix = Math.min(Math.max(p.x, x0 + 0.25), x1 - 0.25);
        const iy = Math.min(Math.max(p.y, y0 + 0.5), y1 - 0.5);
        const [x, y] = transform(part, ix, iy);
        const [ox] = transform(part, 0, 0);
        const center = p.x > x0 && p.x < x1;
        write(p.name, x, y, 0.52, center || vertical ? 'center' : x < ox ? 'left' : 'right', ink.soft);
      }
    }
  } else if (LETTERS[part.type]) {
    write(LETTERS[part.type], part.x, part.y, 0.95, 'center', ink.text);
  }

  if (part.type === 'logicin' && live) {
    write(live.level[0] === 1 ? '1' : '0', part.x, part.y, 1, 'center', live.level[0] === 1 ? '#0a0a0a' : ink.text);
  }

  if (!o.labels || part.type === 'ground') {
    return;
  }

  const [bx0, by0, bx1, by1] = d.box(part.props);
  const corners = [transform(part, bx0, by0), transform(part, bx1, by1)];
  const right = Math.max(corners[0][0], corners[1][0]);
  const highest = Math.min(corners[0][1], corners[1][1]);
  const topPin = d.chip && d.pins(part.props).some((p) => p.y < by0);
  const shown = d.props.find((p) => p.key === d.show);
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
