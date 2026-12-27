import * as THREE from 'three';
import { CATALOG } from '../circuit/catalog';
import type { Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { turned, type Item, type Layout } from '../board/layout';
import { MASKS, MM, type Board } from '../board/model';

/** Copper on each side: a phenolic board has it only underneath, and a perfboard has one island per hole. */
export const PAD = 0.8 * MM;

interface Paint {
  g: CanvasRenderingContext2D;
  /** Pixels per tenth of an inch. */
  k: number;
}

const SUBSTRATE = { fr4: '#c9bd8a', phenolic: '#b98d58', perfboard: '#c39a63' };

/** What is printed next to a part: name and value. */
export function silkText(part: Part | undefined, id: string): string[] {
  if (!part) {
    return [id];
  }

  const def = CATALOG[part.type];
  const show = def.props.find((q) => q.key === def.show);

  return show ? [part.id, formatValue(Number(part.props[show.key]), show.unit ?? '')] : [part.id];
}

function lines(p: Paint, l: Layout, side: 0 | 1, color: string, width: number, only?: (net: number) => boolean): void {
  p.g.strokeStyle = color;
  p.g.lineWidth = width;
  p.g.lineCap = 'round';
  p.g.lineJoin = 'round';

  for (const t of l.traces) {
    if (t.layer === side && (!only || only(t.net))) {
      p.g.beginPath();
      t.points.forEach(([x, y], k) => (k === 0 ? p.g.moveTo(x, y) : p.g.lineTo(x, y)));
      p.g.stroke();
    }
  }
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
}

function pad(g: CanvasRenderingContext2D, item: Item, k: number, r: number, color: string): void {
  const { x, y } = item.pads[k];

  // Pin 1 is square, as usual.
  if (k === 0 && item.pads.length > 2) {
    g.fillStyle = color;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  } else {
    dot(g, x, y, r, color);
  }
}

function silkscreen(p: Paint, l: Layout, parts: Map<string, Part>, color: string): void {
  const { g } = p;
  g.strokeStyle = color;
  g.lineWidth = 0.15 * MM * 1.3;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  for (const i of l.items) {
    const [a, b, c, d] = i.foot.body;
    const corners = [[a, b], [c, b], [c, d], [a, d]].map(([x, y]) => turned(x, y, i.rot));
    const x0 = i.x + Math.min(...corners.map((q) => q[0]));
    const x1 = i.x + Math.max(...corners.map((q) => q[0]));
    const y0 = i.y + Math.min(...corners.map((q) => q[1]));
    const y1 = i.y + Math.max(...corners.map((q) => q[1]));
    const round = i.foot.kind === 'electrolytic' || i.foot.kind === 'led' || i.foot.kind === 'buzzer' || i.foot.kind === 'radialcoil' || i.foot.kind === 'rgbled';
    g.beginPath();

    if (round) {
      g.arc((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + 0.08, 0, 7);
    } else {
      g.roundRect(x0 - 0.06, y0 - 0.06, x1 - x0 + 0.12, y1 - y0 + 0.12, 0.1);
    }

    g.stroke();

    if (i.foot.kind === 'dip') {
      dot(g, i.x + turned(a - 0.65, i.foot.pads[0].y - 0.6, i.rot)[0], i.y + turned(a - 0.65, i.foot.pads[0].y - 0.6, i.rot)[1], 0.12, color);
    }

    const mark = i.foot.kind === 'electrolytic' && parts.get(i.id)?.props.polar === true ? '+' : i.foot.kind === 'terminal' && i.type !== 'lamp' && i.type !== 'motor' ? '+' : '';

    if (mark) {
      const [ux, uy] = i.foot.kind === 'terminal' ? turned(2.1, -1, i.rot) : turned(a - 0.4, 0, i.rot);
      g.fillStyle = color;
      g.font = '700 0.9px "IBM Plex Mono", monospace';
      g.fillText(mark, i.x + ux, i.y + uy);
    }

    const text = silkText(parts.get(i.id), i.id).join(' ');
    const size = 0.62;
    const above = l.items.some((o) => o !== i && Math.abs(o.x - i.x) < 2 && o.y < y0 && o.y > y0 - 1.6);
    g.fillStyle = color;
    g.font = `600 ${size}px "IBM Plex Mono", monospace`;
    const half = g.measureText(text).width / 2;
    const pads = i.pads.map((q) => q.y);
    const top = Math.min(y0, Math.min(...pads) - PAD);
    const bottom = Math.max(y1, Math.max(...pads) + PAD);
    g.fillText(text, Math.min(Math.max((x0 + x1) / 2, l.edge[0] + half + 0.3), l.edge[2] - half - 0.3), above ? bottom + 0.5 : top - 0.45);
  }
}

export interface FaceArt {
  color: THREE.CanvasTexture;
  /** Roughness in green, metalness in blue, as the renderer reads them. */
  surface: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

/** Paints one side of the board, always as seen from above. */
export function faceArt(l: Layout, board: Board, side: 0 | 1, parts: Map<string, Part>, title: string): FaceArt {
  const [x0, y0, x1, y1] = l.edge;
  const k = Math.min(56, 4096 / Math.max(x1 - x0, y1 - y0));
  const make = (paint: (p: Paint) => void, base: string): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((x1 - x0) * k);
    canvas.height = Math.round((y1 - y0) * k);
    const g = canvas.getContext('2d')!;
    g.fillStyle = base;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
    paint({ g, k });
    const t = new THREE.CanvasTexture(canvas);
    t.anisotropy = 8;

    return t;
  };
  const masked = board.kind === 'fr4';
  const copper = masked || side === 1;
  const { mask, trace } = MASKS[board.color];
  const plate = board.kind === 'fr4' ? (board.finish === 'enig' ? '#dcb052' : '#c9cdca') : board.kind === 'perfboard' ? '#c98352' : '#c9cdca';
  const bare = board.kind === 'phenolic' ? '#c9cdca' : '#cfd2cf';
  const silk = board.color === 'white' && masked ? '#2b2f31' : '#f2f3ee';
  const w = board.trace * MM;
  const draw = (p: Paint, c: { body: string; pour: string; gap: string; trace: string; pad: string; silk: string; hole: string }): void => {
    const { g } = p;

    if (copper && board.pour && board.kind !== 'perfboard' && l.items.some((i) => i.pads.some((q) => q.net === l.ground))) {
      const inset = 0.35;
      g.fillStyle = c.pour;
      g.beginPath();
      g.roundRect(x0 + inset, y0 + inset, x1 - x0 - 2 * inset, y1 - y0 - 2 * inset, Math.max(board.corner * MM - inset, 0));
      g.fill();
      l.holes.forEach((h) => dot(g, h.x, h.y, 1.45, c.gap));
      lines(p, l, side, c.gap, w + 0.32, (n) => n !== l.ground);
      l.items.forEach((i) => i.pads.forEach((q, n) => q.net !== l.ground && pad(g, i, n, PAD + 0.16, c.gap)));
      l.vias.filter((v) => v.net !== l.ground).forEach((v) => dot(g, v.x, v.y, 0.5 * MM + 0.16, c.gap));
    }

    if (board.kind === 'perfboard') {
      for (let y = Math.ceil(y0) + 1; y < y1; y += 1) {
        for (let x = Math.ceil(x0) + 1; x < x1; x += 1) {
          if (!l.holes.some((h) => Math.hypot(h.x - x, h.y - y) < 1.3)) {
            if (side === 1) {
              dot(g, x, y, 0.36, c.pad);
            }

            dot(g, x, y, 0.2, c.hole);
          }
        }
      }

      if (side === 1) {
        lines(p, l, 1, c.trace, 0.3);
      }
    } else if (copper) {
      lines(p, l, side, c.trace, w);
      l.vias.forEach((v) => {
        dot(g, v.x, v.y, 0.5 * MM, c.trace);
        dot(g, v.x, v.y, 0.22 * MM, c.hole);
      });
    }

    if (side === 0 && (board.silk || !masked)) {
      if (board.silk) {
        silkscreen(p, l, parts, c.silk);
        g.font = '600 0.7px "IBM Plex Mono", monospace';
        g.textAlign = 'center';
        g.fillStyle = c.silk;
        g.fillText(title, (x0 + x1) / 2, y1 - 0.8, x1 - x0 - 8);
      }
    }

    for (const i of l.items) {
      i.pads.forEach((q, n) => {
        if (copper && board.kind !== 'perfboard') {
          pad(g, i, n, PAD, c.pad);
        }

        dot(g, q.x, q.y, 0.45 * MM, c.hole);
      });
    }
  };
  const color = make((p) => draw(p, { body: '', pour: masked ? trace : bare, gap: masked ? mask : SUBSTRATE[board.kind], trace: masked ? trace : bare, pad: plate, silk, hole: '#3a3630' }), masked ? mask : SUBSTRATE[board.kind]);
  color.colorSpace = THREE.SRGBColorSpace;
  const gloss = masked ? 'rgb(0,95,20)' : 'rgb(0,190,0)';
  const metal = 'rgb(0,85,230)';
  const surface = make((p) => draw(p, { body: '', pour: masked ? gloss : metal, gap: gloss, trace: masked ? 'rgb(0,90,45)' : metal, pad: metal, silk: 'rgb(0,200,0)', hole: 'rgb(0,255,0)' }), gloss);
  const bump = make((p) => draw(p, { body: '', pour: '#a8a8a8', gap: '#707070', trace: '#a8a8a8', pad: '#b4b4b4', silk: '#808080', hole: '#202020' }), '#707070');

  return { color, surface, bump };
}
