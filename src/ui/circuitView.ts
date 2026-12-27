import { tr } from '../i18n';
import { CATALOG, defaults } from '../circuit/catalog';
import { boundsOf, docBounds, pinsOf, pointKey, type CircuitDoc, type Part, type Wire } from '../circuit/document';
import * as edit from '../circuit/edit';
import { formatValue } from '../circuit/units';
import { bool, type Props } from '../engine/types';
import { LEVEL_COLORS, drawPart, type Ink, type Live } from './symbols';
import { failureText, type SimClient } from './simClient';
import type { DocStore } from './store';

export type Tool = { kind: 'select' } | { kind: 'wire' } | { kind: 'cut' } | { kind: 'place'; type: string; rot: number; flip: boolean };

const INK: Ink = { stroke: '#d3d3d3', body: '#242424', text: '#e6e6e6', soft: '#9e9e9e' };
const PICKED: Ink = { ...INK, stroke: '#ffb27a', text: '#ffcfa8' };
const BROKEN: Ink = { ...INK, stroke: '#ff7a6b', text: '#ffb0a6' };

type Drag =
  | { kind: 'pan'; x: number; y: number; ox: number; oy: number }
  | { kind: 'move'; x: number; y: number; dx: number; dy: number; clicked: string }
  | { kind: 'box'; x: number; y: number; add: boolean }
  | { kind: 'wire'; x: number; y: number; clicked: boolean }
  | { kind: 'cut'; x: number; y: number }
  | { kind: 'press'; id: string };

function mix(from: number[], to: number[], share: number): string {
  return `rgb(${from.map((channel, index) => Math.round(channel + (to[index] - channel) * share)).join(',')})`;
}

/** Zero is grey, positive warms up to copper, negative cools down to blue. */
export function voltageColor(voltage: number, range: number): string {
  const share = Math.min(Math.abs(voltage) / Math.max(range, 1e-9), 1) ** 0.7;

  return mix([122, 138, 130], voltage >= 0 ? [255, 158, 92] : [92, 170, 255], share);
}

const keepMenuClosed = (event: Event): void => event.preventDefault();

export class CircuitView {
  tool: Tool = { kind: 'select' };
  scale = 16;
  ox = 200;
  oy = 200;
  private pen: CanvasRenderingContext2D;
  private drag: Drag | null = null;
  private mx = 0;
  private my = 0;
  private over = false;
  private raf = 0;
  private phase = new Float64Array(0);
  private lastFrame = performance.now();
  private range = 5;
  private clip: edit.Clip | null = null;
  private dirty = true;
  private pasted = 0;
  hover = '';
  onStatus: (text: string) => void = () => undefined;
  onTool: () => void = () => undefined;

  constructor(private canvas: HTMLCanvasElement, private store: DocStore<CircuitDoc>, private sim: SimClient) {
    this.pen = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.movePointer);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.up);
    canvas.addEventListener('pointerleave', this.leave);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('contextmenu', this.menu);
    this.stops = [store.subscribe(this.touch), sim.subscribe(this.touch)];
    this.observer = new ResizeObserver(this.touch);
    this.observer.observe(canvas);
    this.loop();
  }

  private stops: (() => void)[];
  private observer: ResizeObserver;

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.stops.forEach((stop) => stop());
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.movePointer);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.up);
    this.canvas.removeEventListener('pointerleave', this.leave);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('contextmenu', this.menu);
  }

  private touch = (): void => {
    this.dirty = true;
  };

  setTool(tool: Tool): void {
    this.tool = tool;
    this.drag = null;
    this.dirty = true;
    this.onTool();
  }

  private menu = keepMenuClosed;

  private leave = (): void => {
    this.over = false;
    this.dirty = true;
  };

  private world(event: { clientX: number; clientY: number }): [number, number] {
    const bounds = this.canvas.getBoundingClientRect();

    return [(event.clientX - bounds.left - this.ox) / this.scale, (event.clientY - bounds.top - this.oy) / this.scale];
  }

  fit(): void {
    const [left, top, right, drag] = docBounds(this.store.doc);
    const clientWidth = this.canvas.clientWidth;
    const clientHeight = this.canvas.clientHeight;
    this.scale = Math.min(Math.max(Math.min(clientWidth / (right - left + 6), clientHeight / (drag - top + 6)), 0.8), 26);
    this.ox = clientWidth / 2 - ((left + right) / 2) * this.scale;
    this.oy = clientHeight / 2 - ((top + drag) / 2) * this.scale;
    this.dirty = true;
  }

  zoom(factor: number, px = this.canvas.clientWidth / 2, py = this.canvas.clientHeight / 2): void {
    const next = Math.min(Math.max(this.scale * factor, 0.8), 80);
    this.ox = px - ((px - this.ox) * next) / this.scale;
    this.oy = py - ((py - this.oy) * next) / this.scale;
    this.scale = next;
    this.dirty = true;
  }

  private wheel = (event: WheelEvent): void => {
    event.preventDefault();
    const bounds = this.canvas.getBoundingClientRect();
    this.zoom(Math.exp(-event.deltaY * 0.0014), event.clientX - bounds.left, event.clientY - bounds.top);
  };

  /** Pin or wire end under the pointer, where a wire can start. */
  private anchorAt(x: number, y: number): [number, number] | null {
    const gx = Math.round(x);
    const gy = Math.round(y);

    if (Math.hypot(x - gx, y - gy) > Math.min(0.42, 9 / this.scale)) {
      return null;
    }

    const doc = this.store.doc;

    if (doc.parts.some((part) => Math.abs(part.x - gx) < 18 && Math.abs(part.y - gy) < 18 && pinsOf(part).some((pin) => pin.x === gx && pin.y === gy))) {
      return [gx, gy];
    }

    return doc.wires.some((wire) => (wire.x1 === gx && wire.y1 === gy) || (wire.x2 === gx && wire.y2 === gy)) ? [gx, gy] : null;
  }

  private partAt(x: number, y: number): Part | null {
    const list = this.store.doc.parts;

    for (let index = list.length - 1; index >= 0; index -= 1) {
      const [left, top, right, drag] = boundsOf(list[index]);

      if (x >= left - 0.2 && x <= right + 0.2 && y >= top - 0.2 && y <= drag + 0.2) {
        return list[index];
      }
    }

    return null;
  }

  private get reach(): number {
    return Math.max(0.35, 5 / this.scale);
  }

  private wireAt(x: number, y: number): Wire | null {
    const { reach } = this;

    return this.store.doc.wires.find((wire) => {
      const dx = wire.x2 - wire.x1;
      const dy = wire.y2 - wire.y1;
      const share = Math.min(Math.max(((x - wire.x1) * dx + (y - wire.y1) * dy) / (dx * dx + dy * dy || 1), 0), 1);

      return Math.hypot(wire.x1 + share * dx - x, wire.y1 + share * dy - y) < reach;
    }) ?? null;
  }

  private down = (event: PointerEvent): void => {
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.focus();
    const [x, y] = this.world(event);
    this.dirty = true;

    if (event.button === 1 || event.button === 2) {
      this.drag = { kind: 'pan', x: event.clientX, y: event.clientY, ox: this.ox, oy: this.oy };

      return;
    }

    if (this.tool.kind === 'place') {
      const { type, rot, flip } = this.tool;
      const made = edit.addPart(this.store.doc, type, Math.round(x), Math.round(y), rot, flip);
      this.store.selection = new Set([made.id]);
      this.store.commit(made.doc);

      return;
    }

    if (this.tool.kind === 'cut') {
      this.drag = { kind: 'cut', x, y };

      return;
    }

    if (this.drag?.kind === 'wire') {
      this.finishWire(this.drag, Math.round(x), Math.round(y), true);

      return;
    }

    const anchor = this.anchorAt(x, y);

    if (this.tool.kind === 'wire' || (anchor && !event.shiftKey)) {
      const [ax, ay] = anchor ?? [Math.round(x), Math.round(y)];
      this.drag = { kind: 'wire', x: ax, y: ay, clicked: false };

      return;
    }

    const part = this.partAt(x, y);
    const id = part?.id ?? this.wireAt(x, y)?.id ?? '';

    if (part?.type === 'button' && !event.shiftKey) {
      this.store.select([part.id]);
      this.setProp(part.id, 'closed', true, true);
      this.drag = { kind: 'press', id: part.id };

      return;
    }

    if (!id) {
      if (!event.shiftKey) {
        this.store.select([]);
      }

      this.drag = { kind: 'box', x, y, add: event.shiftKey };

      return;
    }

    if (event.shiftKey) {
      const next = new Set(this.store.selection);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      this.store.select(next);

      return;
    }

    const was = this.store.selection.has(id);

    if (!was) {
      this.store.select([id]);
    }

    this.drag = { kind: 'move', x, y, dx: 0, dy: 0, clicked: id };
  };

  private movePointer = (event: PointerEvent): void => {
    const [x, y] = this.world(event);
    this.mx = x;
    this.my = y;
    this.over = true;
    this.dirty = true;
    const drag = this.drag;

    if (drag?.kind === 'pan') {
      this.ox = drag.ox + event.clientX - drag.x;
      this.oy = drag.oy + event.clientY - drag.y;
    } else if (drag?.kind === 'move') {
      drag.dx = Math.round(x - drag.x);
      drag.dy = Math.round(y - drag.y);
    }

    if (!drag) {
      const wire = this.wireAt(x, y);
      this.hover = this.partAt(x, y)?.id ?? wire?.id ?? '';
      this.canvas.style.cursor = this.tool.kind !== 'select' || this.anchorAt(x, y) ? 'crosshair' : this.hover ? 'move' : 'default';
      this.onStatus(this.describe());
    }
  };

  private up = (event: PointerEvent): void => {
    const drag = this.drag;
    this.dirty = true;

    if (!drag) {
      return;
    }

    const [x, y] = this.world(event);

    if (drag.kind === 'wire') {
      const gx = Math.round(x);
      const gy = Math.round(y);

      // Released where it began: keep going, the next click finishes it.
      if (gx === drag.x && gy === drag.y) {
        drag.clicked = true;
      } else if (!drag.clicked) {
        this.finishWire(drag, gx, gy, false);
      }

      return;
    }

    this.drag = null;

    if (drag.kind === 'cut') {
      const list = edit.snips(this.store.doc, drag.x, drag.y, x, y, this.reach);

      if (list.length > 0) {
        this.store.selection = new Set();
        this.store.commit(edit.cutWires(this.store.doc, list));
      }
    } else if (drag.kind === 'press') {
      this.setProp(drag.id, 'closed', false, true);
    } else if (drag.kind === 'move') {
      if (drag.dx !== 0 || drag.dy !== 0) {
        this.store.commit(edit.move(this.store.doc, this.store.selection, drag.dx, drag.dy));
      } else {
        this.click(drag.clicked);
      }
    } else if (drag.kind === 'box') {
      const [left, top, right, bottom] = [Math.min(drag.x, x), Math.min(drag.y, y), Math.max(drag.x, x), Math.max(drag.y, y)];

      if (right - left > 0.3 || bottom - top > 0.3) {
        const doc = this.store.doc;
        const ids = [
          ...doc.parts.filter((part) => {
            const [p0, p1, p2, p3] = boundsOf(part);

            return p0 >= left && p1 >= top && p2 <= right && p3 <= bottom;
          }),
          ...doc.wires.filter((wire) => Math.min(wire.x1, wire.x2) >= left && Math.max(wire.x1, wire.x2) <= right && Math.min(wire.y1, wire.y2) >= top && Math.max(wire.y1, wire.y2) <= bottom),
        ].map((entry) => entry.id);
        this.store.select(drag.add ? [...this.store.selection, ...ids] : ids);
      }
    }
  };

  click(id: string): void {
    const otherPart = this.store.doc.parts.find((part) => part.id === id);

    if (otherPart && (otherPart.type === 'switch' || otherPart.type === 'spdt')) {
      this.setProp(id, 'closed', !bool(otherPart.props, 'closed'));
    } else if (otherPart?.type === 'logicin') {
      this.setProp(id, 'on', !bool(otherPart.props, 'on'));
    }

    this.store.select([id]);
  }

  setProp(id: string, key: string, value: string | number | boolean, quiet = false): void {
    this.setProps(id, { [key]: value }, quiet);
  }

  setProps(id: string, props: Props, quiet = false): void {
    const doc = this.store.doc;
    this.store.commit({ ...doc, parts: doc.parts.map((part) => (part.id === id ? { ...part, props: { ...part.props, ...props } } : part)) }, quiet);
  }

  private static wirePieces(start: { x: number; y: number }, x: number, y: number): Omit<Wire, 'id'>[] {
    return edit.elbow(start.x, start.y, x, y, Math.abs(x - start.x) >= Math.abs(y - start.y));
  }

  private finishWire(drag: Extract<Drag, { kind: 'wire' }>, x: number, y: number, chain: boolean): void {
    const pieces = CircuitView.wirePieces(drag, x, y);
    // Reaching something ends the wire; in open space the next piece starts here.
    const landed = this.sim.extraction.pointNet.has(pointKey(x, y)) || this.wireAt(x, y) !== null;
    this.store.commit(edit.addWires(this.store.doc, pieces));
    this.drag = chain && !landed && pieces.length > 0 ? { kind: 'wire', x, y, clicked: true } : null;
  }


  cancel(): void {
    if (this.drag) {
      this.drag = null;
      this.dirty = true;
    } else if (this.tool.kind !== 'select') {
      this.setTool({ kind: 'select' });
    } else {
      this.store.select([]);
    }
  }

  rotate(): void {
    if (this.tool.kind === 'place') {
      this.setTool({ ...this.tool, rot: (this.tool.rot + 1) & 3 });
    } else if (this.drag?.kind !== 'move' && this.store.selection.size > 0) {
      this.store.commit(edit.rotate(this.store.doc, this.store.selection));
    }
  }

  flip(): void {
    if (this.tool.kind === 'place') {
      this.setTool({ ...this.tool, flip: !this.tool.flip });
    } else if (this.store.selection.size > 0) {
      this.store.commit(edit.flip(this.store.doc, this.store.selection));
    }
  }

  erase(): void {
    if (this.store.selection.size > 0) {
      const ids = this.store.selection;
      this.store.selection = new Set();
      this.store.commit(edit.remove(this.store.doc, ids));
    }
  }

  copy(): void {
    if (this.store.selection.size > 0) {
      this.clip = edit.copy(this.store.doc, this.store.selection);
      this.pasted = 0;
    }
  }

  cut(): void {
    this.copy();
    this.erase();
  }

  get canPaste(): boolean {
    return this.clip !== null;
  }

  paste(): void {
    if (!this.clip) {
      return;
    }

    this.pasted += 1;
    const [left, top] = docBounds(this.clip);
    const [dx, dy] = this.over ? [Math.round(this.mx - left), Math.round(this.my - top)] : [2 * this.pasted, 2 * this.pasted];
    const { doc, ids } = edit.paste(this.store.doc, this.clip, dx, dy);
    this.store.selection = ids;
    this.store.commit(doc);
  }

  duplicate(): void {
    if (this.store.selection.size > 0) {
      const { doc, ids } = edit.paste(this.store.doc, edit.copy(this.store.doc, this.store.selection), 3, 3);
      this.store.selection = ids;
      this.store.commit(doc);
    }
  }

  selectAll(): void {
    this.store.select([...this.store.doc.parts, ...this.store.doc.wires].map((entry) => entry.id));
  }

  describe(): string {
    const { sim } = this;
    const frame = sim.frame;

    if (!this.hover || !frame) {
      return '';
    }

    const wire = this.store.doc.wires.findIndex((otherWire) => otherWire.id === this.hover);

    if (wire >= 0) {
      const at = sim.extraction.segments.findIndex((segment) => segment.wire === wire);
      const otherSegment = sim.extraction.segments[at];

      return otherSegment ? tr('Wire  V = {0}  I = {1}', formatValue(frame.voltages[otherSegment.net], 'V', 4), formatValue(Math.abs(sim.wireCurrents[at]), 'A', 3)) : '';
    }

    const part = this.store.doc.parts.find((otherPart) => otherPart.id === this.hover);
    const reading = sim.reading(this.hover);

    if (!part) {
      return '';
    }

    const health = sim.health(part.id);

    if (health && health.failure > 0) {
      return `${part.id}  ${failureText(part.type, part.props, health)}`;
    }

    return reading ? `${part.id}  V = ${formatValue(reading.v, 'V', 4)}  I = ${formatValue(reading.i, 'A', 3)}  P = ${formatValue(reading.p, 'W', 3)}${health && health.strain > 0 ? tr('  {0}% of the limit', Math.round(health.strain * 100)) : ''}` : `${part.id}  ${CATALOG[part.type].label}`;
  }

  live(part: Part): Live | null {
    const frame = this.sim.frame;
    const nodes = this.sim.extraction.pins.get(part.id);

    if (!frame || !nodes) {
      return null;
    }

    const at = this.sim.partIndex.get(part.id);
    const pin = this.sim.pinOffset.get(part.id);

    return { v: nodes.map((node) => frame.voltages[node]), level: nodes.map((node) => frame.levels[node]), visual: at === undefined ? 0 : frame.visuals[at], current: pin === undefined ? 0 : frame.currents[pin], time: frame.time, i: pin === undefined ? [] : nodes.map((_, index) => frame.currents[pin + index]), ...this.sim.health(part.id) };
  }

  private told = 0;

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);

    // The reading under a still mouse keeps up with the simulation.
    if (this.hover && performance.now() - this.told > 150) {
      this.told = performance.now();
      this.onStatus(this.describe());
    }

    if (this.dirty) {
      this.dirty = false;
      this.draw(this.pen, this.canvas.clientWidth, this.canvas.clientHeight, window.devicePixelRatio || 1);
    }
  };

  private draw(otherCanvas: CanvasRenderingContext2D, width: number, height: number, ratio: number): void {
    const canvas = otherCanvas.canvas;

    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }

    const { doc, selection } = this.store;
    const { sim, scale } = this;
    const frame = sim.frame;
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    otherCanvas.setTransform(ratio, 0, 0, ratio, 0, 0);
    otherCanvas.fillStyle = '#000000';
    otherCanvas.fillRect(0, 0, width, height);
    this.grid(otherCanvas, width, height);
    otherCanvas.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * this.ox, ratio * this.oy);
    const view = [-this.ox / scale - 1, -this.oy / scale - 1, (width - this.ox) / scale + 1, (height - this.oy) / scale + 1];
    const seen = (x1: number, y1: number, x2: number, y2: number): boolean => x2 >= view[0] && x1 <= view[2] && y2 >= view[1] && y1 <= view[3];
    const moving = this.drag?.kind === 'move' && (this.drag.dx !== 0 || this.drag.dy !== 0) ? this.drag : null;
    const shown = moving ? edit.move(doc, selection, moving.dx, moving.dy) : doc;

    if (frame) {
      let top = 0.1;

      for (const voltage of frame.voltages) {
        top = Math.max(top, Math.abs(voltage));
      }

      this.range += (top - this.range) * 0.08;
    }

    otherCanvas.lineCap = 'round';
    otherCanvas.lineWidth = Math.max(0.15, 1 / scale);

    if (moving || !frame) {
      for (const wire of shown.wires) {
        otherCanvas.strokeStyle = selection.has(wire.id) ? PICKED.stroke : '#868686';
        line(otherCanvas, wire.x1, wire.y1, wire.x2, wire.y2);
      }
    } else {
      this.liveWires(otherCanvas, dt, seen);
    }

    const analog = this.analogNets(sim.extraction.net.nodeCount);
    const ink = (id: string): Ink => (sim.error?.part === id ? BROKEN : selection.has(id) ? PICKED : INK);

    for (const part of shown.parts) {
      const [left, top, right, drag] = boundsOf(part);

      if (!seen(left, top, right, drag)) {
        continue;
      }

      if (scale < 3) {
        // Seen from afar each part is a block in the colour of its signal: the drawing becomes a map.
        const nodes = sim.extraction.pins.get(part.id);
        const last = nodes ? nodes[nodes.length - 1] : -1;
        const special = sim.error?.part === part.id || selection.has(part.id);
        const dead = (sim.health(part.id)?.failure ?? 0) > 0;
        otherCanvas.fillStyle = dead ? '#ff5a4d' : special || !frame || !nodes || last < 0 ? ink(part.id).stroke : analog[last] ? voltageColor(nodes.length === 2 ? (frame.voltages[nodes[0]] + frame.voltages[last]) / 2 : frame.voltages[last], this.range) : LEVEL_COLORS[frame.levels[last]];
        otherCanvas.fillRect(left, top, Math.max(right - left, 0.8), Math.max(drag - top, 0.8));
        continue;
      }

      drawPart(otherCanvas, part, ink(part.id), this.live(part), { scale, labels: scale >= 9 });
    }

    if (scale >= 7 && !moving) {
      otherCanvas.fillStyle = '#d3d3d3';
      sim.extraction.junctions.forEach(([x, y]) => dot(otherCanvas, x, y, 0.2));
      otherCanvas.strokeStyle = '#e0a63a';
      otherCanvas.lineWidth = 0.1;

      for (const loose of sim.extraction.open) {
        const part = doc.parts.find((otherPart) => otherPart.id === loose.part);
        const pin = part && pinsOf(part)[loose.pin];

        if (pin && seen(pin.x, pin.y, pin.x, pin.y)) {
          otherCanvas.beginPath();
          otherCanvas.arc(pin.x, pin.y, 0.22, 0, 7);
          otherCanvas.stroke();
        }
      }
    }

    this.overlay(otherCanvas);
  }

  private grid(canvas: CanvasRenderingContext2D, width: number, height: number): void {
    const step = this.scale >= 9 ? 1 : this.scale >= 2.2 ? 5 : 20;
    const gap = step * this.scale;
    canvas.fillStyle = '#1f1f1f';
    const x0 = ((this.ox % gap) + gap) % gap;
    const y0 = ((this.oy % gap) + gap) % gap;

    for (let x = x0; x < width; x += gap) {
      for (let y = y0; y < height; y += gap) {
        canvas.fillRect(x - 0.5, y - 0.5, 1.2, 1.2);
      }
    }
  }

  private liveWires(canvas: CanvasRenderingContext2D, dt: number, seen: (x1: number, y1: number, x2: number, y2: number) => boolean): void {
    const { doc, selection } = this.store;
    const { sim } = this;
    const frame = sim.frame!;
    const { segments, net } = sim.extraction;

    if (this.phase.length !== segments.length) {
      this.phase = new Float64Array(segments.length);
    }

    // Below 1 nA nothing is shown moving.
    let biggest = 1e-6;

    for (const wireCurrent of sim.wireCurrents) {
      biggest = Math.max(biggest, Math.abs(wireCurrent));
    }

    const analog = this.analogNets(net.nodeCount);

    segments.forEach((segment, index) => {
      const wire = doc.wires[segment.wire];

      if (!wire) {
        return;
      }

      const x1 = wire.x1 + (wire.x2 - wire.x1) * segment.from;
      const y1 = wire.y1 + (wire.y2 - wire.y1) * segment.from;
      const x2 = wire.x1 + (wire.x2 - wire.x1) * segment.to;
      const y2 = wire.y1 + (wire.y2 - wire.y1) * segment.to;

      if (!seen(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2))) {
        return;
      }

      canvas.strokeStyle = selection.has(wire.id) ? '#ffe0c2' : analog[segment.net] ? voltageColor(frame.voltages[segment.net], this.range) : LEVEL_COLORS[frame.levels[segment.net]];
      line(canvas, x1, y1, x2, y2);
      const current = sim.wireCurrents[index];
      const share = Math.abs(current) / biggest;

      if (share < 1e-3 || this.scale < 6) {
        return;
      }

      if (sim.running) {
        // Square root keeps small currents visible beside large ones.
        this.phase[index] = (((this.phase[index] + Math.sign(current) * Math.sqrt(share) * 5 * dt) % 1) + 1) % 1;
      }

      const length = Math.hypot(x2 - x1, y2 - y1);
      canvas.fillStyle = '#fff3c4';

      for (let at = this.phase[index]; at < length; at += 1) {
        const fraction = at / length;
        canvas.fillRect(x1 + (x2 - x1) * fraction - 0.1, y1 + (y2 - y1) * fraction - 0.1, 0.2, 0.2);
      }
    });
  }

  private netKind: { key: unknown; list: Uint8Array } = { key: null, list: new Uint8Array(0) };

  private analogNets(count: number): Uint8Array {
    const { extraction } = this.sim;

    if (this.netKind.key !== extraction) {
      const list = new Uint8Array(count);

      for (const part of extraction.net.parts) {
        const logic = /l[oó]gic|flip/i.test(CATALOG[part.type]?.category ?? '');

        if (!logic) {
          part.nodes.forEach((node) => {
            list[node] = 1;
          });
        }
      }

      this.netKind = { key: extraction, list };
    }

    return this.netKind.list;
  }

  private overlay(canvas: CanvasRenderingContext2D): void {
    const drag = this.drag;
    const gx = Math.round(this.mx);
    const gy = Math.round(this.my);

    if (this.tool.kind === 'cut' && this.over && (!drag || drag.kind === 'cut')) {
      const [ax, ay] = drag ? [drag.x, drag.y] : [this.mx, this.my];
      canvas.strokeStyle = '#ff7a6b';
      canvas.lineWidth = 0.34;
      edit.snips(this.store.doc, ax, ay, this.mx, this.my, this.reach).map((stretch) => edit.snipLine(this.store.doc, stretch)).forEach((snip) => line(canvas, snip.x1, snip.y1, snip.x2, snip.y2));

      if (drag) {
        canvas.lineWidth = 1.5 / this.scale;
        canvas.setLineDash([0.4, 0.3]);
        line(canvas, ax, ay, this.mx, this.my);
        canvas.setLineDash([]);
      }
    } else if (drag?.kind === 'wire') {
      canvas.strokeStyle = '#ffb27a';
      canvas.lineWidth = 0.16;
      CircuitView.wirePieces(drag, gx, gy).forEach((piece) => line(canvas, piece.x1, piece.y1, piece.x2, piece.y2));
      canvas.fillStyle = '#ffb27a';
      dot(canvas, gx, gy, 0.25);
    } else if (drag?.kind === 'box') {
      canvas.strokeStyle = '#ffb27a';
      canvas.fillStyle = 'rgba(255,178,122,.08)';
      canvas.lineWidth = 1 / this.scale;
      canvas.fillRect(drag.x, drag.y, this.mx - drag.x, this.my - drag.y);
      canvas.strokeRect(drag.x, drag.y, this.mx - drag.x, this.my - drag.y);
    } else if (this.over && this.tool.kind === 'place') {
      const { type, rot, flip } = this.tool;
      canvas.globalAlpha = 0.65;
      drawPart(canvas, { id: '', type, x: gx, y: gy, rot, flip, props: defaults(type) }, PICKED, null, { scale: this.scale, labels: false });
      canvas.globalAlpha = 1;
    } else if (this.over && !drag) {
      const anchor = this.anchorAt(this.mx, this.my);

      if (anchor) {
        canvas.strokeStyle = '#ffb27a';
        canvas.lineWidth = 0.14;
        canvas.beginPath();
        canvas.arc(anchor[0], anchor[1], 0.38, 0, 7);
        canvas.stroke();
      }
    }
  }

  async picture(): Promise<Blob> {
    const [left, top, right, drag] = docBounds(this.store.doc);
    const scale = Math.min(32, 8000 / Math.max(right - left + 6, drag - top + 6));
    const width = Math.ceil((right - left + 6) * scale);
    const height = Math.ceil((drag - top + 6) * scale);
    const canvas = document.createElement('canvas');
    const keep = [this.scale, this.ox, this.oy];
    this.scale = scale;
    this.ox = (3 - left) * scale;
    this.oy = (3 - top) * scale;
    this.over = false;
    this.draw(canvas.getContext('2d')!, width, height, 1);
    [this.scale, this.ox, this.oy] = keep;
    this.dirty = true;

    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(tr('The browser did not produce the image.')))), 'image/png'));
  }
}

function line(canvas: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  canvas.beginPath();
  canvas.moveTo(x1, y1);
  canvas.lineTo(x2, y2);
  canvas.stroke();
}

function dot(canvas: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  canvas.beginPath();
  canvas.arc(x, y, radius, 0, 7);
  canvas.fill();
}
