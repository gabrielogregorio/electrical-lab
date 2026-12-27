import * as THREE from 'three';
import { withFont } from './canvasText';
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

export function silkText(part: Part | undefined, id: string): string[] {
  if (!part) {
    return [id];
  }

  const def = CATALOG[part.type];
  const show = def.props.find((definition) => definition.key === def.show);

  return show ? [part.id, formatValue(Number(part.props[show.key]), show.unit ?? '')] : [part.id];
}

function lines(paint: Paint, layout: Layout, side: 0 | 1, color: string, width: number, only?: (net: number) => boolean): void {
  paint.g.strokeStyle = color;
  paint.g.lineWidth = width;
  paint.g.lineCap = 'round';
  paint.g.lineJoin = 'round';

  for (const trace of layout.traces) {
    if (trace.layer === side && (!only || only(trace.net))) {
      paint.g.beginPath();
      trace.points.forEach(([x, y], index) => (index === 0 ? paint.g.moveTo(x, y) : paint.g.lineTo(x, y)));
      paint.g.stroke();
    }
  }
}

function dot(canvas: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  canvas.fillStyle = color;
  canvas.beginPath();
  canvas.arc(x, y, radius, 0, 7);
  canvas.fill();
}

function pad(canvas: CanvasRenderingContext2D, item: Item, pin: number, radius: number, color: string): void {
  const { x, y } = item.pads[pin];

  // Pin 1 is square, as usual.
  if (pin === 0 && item.pads.length > 2) {
    canvas.fillStyle = color;
    canvas.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  } else {
    dot(canvas, x, y, radius, color);
  }
}

function silkscreen(paint: Paint, layout: Layout, parts: Map<string, Part>, color: string): void {
  const { g: canvas } = paint;
  canvas.strokeStyle = color;
  canvas.lineWidth = 0.15 * MM * 1.3;
  canvas.textAlign = 'center';
  canvas.textBaseline = 'middle';

  for (const otherItem of layout.items) {
    const [left, minY, right, maxY] = otherItem.foot.body;
    const corners = [[left, minY], [right, minY], [right, maxY], [left, maxY]].map(([x, y]) => turned(x, y, otherItem.rot));
    const x0 = otherItem.x + Math.min(...corners.map((corner) => corner[0]));
    const x1 = otherItem.x + Math.max(...corners.map((corner) => corner[0]));
    const y0 = otherItem.y + Math.min(...corners.map((corner) => corner[1]));
    const y1 = otherItem.y + Math.max(...corners.map((corner) => corner[1]));
    const round = otherItem.foot.kind === 'electrolytic' || otherItem.foot.kind === 'led' || otherItem.foot.kind === 'buzzer' || otherItem.foot.kind === 'radialcoil' || otherItem.foot.kind === 'rgbled';
    canvas.beginPath();

    if (round) {
      canvas.arc((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + 0.08, 0, 7);
    } else {
      canvas.roundRect(x0 - 0.06, y0 - 0.06, x1 - x0 + 0.12, y1 - y0 + 0.12, 0.1);
    }

    canvas.stroke();

    if (otherItem.foot.kind === 'dip') {
      dot(canvas, otherItem.x + turned(left - 0.65, otherItem.foot.pads[0].y - 0.6, otherItem.rot)[0], otherItem.y + turned(left - 0.65, otherItem.foot.pads[0].y - 0.6, otherItem.rot)[1], 0.12, color);
    }

    const mark = otherItem.foot.kind === 'electrolytic' && parts.get(otherItem.id)?.props.polar === true ? '+' : otherItem.foot.kind === 'terminal' && otherItem.type !== 'lamp' && otherItem.type !== 'motor' ? '+' : '';

    if (mark) {
      const [ux, uy] = otherItem.foot.kind === 'terminal' ? turned(2.1, -1, otherItem.rot) : turned(left - 0.4, 0, otherItem.rot);
      canvas.fillStyle = color;
      withFont(canvas, { x: otherItem.x + ux, y: otherItem.y + uy, size: 0.9, weight: 700 }, () => canvas.fillText(mark, 0, 0));
    }

    const text = silkText(parts.get(otherItem.id), otherItem.id).join(' ');
    const above = layout.items.some((item) => item !== otherItem && Math.abs(item.x - otherItem.x) < 2 && item.y < y0 && item.y > y0 - 1.6);
    canvas.fillStyle = color;
    const pads = otherItem.pads.map((otherPad) => otherPad.y);
    const top = Math.min(y0, Math.min(...pads) - PAD);
    const bottom = Math.max(y1, Math.max(...pads) + PAD);
    withFont(canvas, { x: 0, y: above ? bottom + 0.5 : top - 0.45, size: 0.62, weight: 600 }, (unit) => {
      const half = canvas.measureText(text).width / 2 / unit;
      canvas.fillText(text, unit * Math.min(Math.max((x0 + x1) / 2, layout.edge[0] + half + 0.3), layout.edge[2] - half - 0.3), 0);
    });
  }
}

export interface FaceArt {
  color: THREE.CanvasTexture;
  /** Roughness in green, metalness in blue, as the renderer reads them. */
  surface: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

export function faceArt(layout: Layout, board: Board, side: 0 | 1, parts: Map<string, Part>, title: string): FaceArt {
  const [x0, y0, x1, y1] = layout.edge;
  const scale = Math.min(56, 4096 / Math.max(x1 - x0, y1 - y0));
  const make = (paint: (otherPaint: Paint) => void, base: string): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((x1 - x0) * scale);
    canvas.height = Math.round((y1 - y0) * scale);
    const otherCanvas = canvas.getContext('2d')!;
    otherCanvas.fillStyle = base;
    otherCanvas.fillRect(0, 0, canvas.width, canvas.height);
    otherCanvas.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    paint({ g: otherCanvas, k: scale });
    const canvasTexture = new THREE.CanvasTexture(canvas);
    canvasTexture.anisotropy = 8;

    return canvasTexture;
  };
  const masked = board.kind === 'fr4';
  const copper = masked || side === 1;
  const { mask, trace } = MASKS[board.color];
  const plate = board.kind === 'fr4' ? (board.finish === 'enig' ? '#dcb052' : '#c9cdca') : board.kind === 'perfboard' ? '#c98352' : '#c9cdca';
  const bare = board.kind === 'phenolic' ? '#c9cdca' : '#cfd2cf';
  const silk = board.color === 'white' && masked ? '#2b2f31' : '#f2f3ee';
  const width = board.trace * MM;
  const draw = (paint: Paint, colors: { body: string; pour: string; gap: string; trace: string; pad: string; silk: string; hole: string }): void => {
    const { g: canvas } = paint;

    if (copper && board.pour && board.kind !== 'perfboard' && layout.items.some((item) => item.pads.some((otherPad) => otherPad.net === layout.ground))) {
      const inset = 0.35;
      canvas.fillStyle = colors.pour;
      canvas.beginPath();
      canvas.roundRect(x0 + inset, y0 + inset, x1 - x0 - 2 * inset, y1 - y0 - 2 * inset, Math.max(board.corner * MM - inset, 0));
      canvas.fill();
      layout.holes.forEach((hole) => dot(canvas, hole.x, hole.y, 1.45, colors.gap));
      lines(paint, layout, side, colors.gap, width + 0.32, (net) => net !== layout.ground);
      layout.items.forEach((item) => item.pads.forEach((otherPad, index) => otherPad.net !== layout.ground && pad(canvas, item, index, PAD + 0.16, colors.gap)));
      layout.vias.filter((via) => via.net !== layout.ground).forEach((via) => dot(canvas, via.x, via.y, 0.5 * MM + 0.16, colors.gap));
    }

    if (board.kind === 'perfboard') {
      for (let y = Math.ceil(y0) + 1; y < y1; y += 1) {
        for (let x = Math.ceil(x0) + 1; x < x1; x += 1) {
          if (!layout.holes.some((hole) => Math.hypot(hole.x - x, hole.y - y) < 1.3)) {
            if (side === 1) {
              dot(canvas, x, y, 0.36, colors.pad);
            }

            dot(canvas, x, y, 0.2, colors.hole);
          }
        }
      }

      if (side === 1) {
        lines(paint, layout, 1, colors.trace, 0.3);
      }
    } else if (copper) {
      lines(paint, layout, side, colors.trace, width);
      layout.vias.forEach((via) => {
        dot(canvas, via.x, via.y, 0.5 * MM, colors.trace);
        dot(canvas, via.x, via.y, 0.22 * MM, colors.hole);
      });
    }

    if (side === 0 && (board.silk || !masked)) {
      if (board.silk) {
        silkscreen(paint, layout, parts, colors.silk);
        canvas.textAlign = 'center';
        canvas.fillStyle = colors.silk;
        withFont(canvas, { x: (x0 + x1) / 2, y: y1 - 0.8, size: 0.7, weight: 600 }, (unit) => canvas.fillText(title, 0, 0, (x1 - x0 - 8) * unit));
      }
    }

    for (const item of layout.items) {
      item.pads.forEach((otherPad, index) => {
        if (copper && board.kind !== 'perfboard') {
          pad(canvas, item, index, PAD, colors.pad);
        }

        dot(canvas, otherPad.x, otherPad.y, 0.45 * MM, colors.hole);
      });
    }
  };
  const color = make((paint) => draw(paint, { body: '', pour: masked ? trace : bare, gap: masked ? mask : SUBSTRATE[board.kind], trace: masked ? trace : bare, pad: plate, silk, hole: '#3a3630' }), masked ? mask : SUBSTRATE[board.kind]);
  color.colorSpace = THREE.SRGBColorSpace;
  const gloss = masked ? 'rgb(0,95,20)' : 'rgb(0,190,0)';
  const metal = 'rgb(0,85,230)';
  const surface = make((paint) => draw(paint, { body: '', pour: masked ? gloss : metal, gap: gloss, trace: masked ? 'rgb(0,90,45)' : metal, pad: metal, silk: 'rgb(0,200,0)', hole: 'rgb(0,255,0)' }), gloss);
  const bump = make((paint) => draw(paint, { body: '', pour: '#a8a8a8', gap: '#707070', trace: '#a8a8a8', pad: '#b4b4b4', silk: '#808080', hole: '#202020' }), '#707070');

  return { color, surface, bump };
}
