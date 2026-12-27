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

function mix(a: number[], b: number[], t: number): string {
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(',')})`;
}

/** Zero is grey, positive warms up to copper, negative cools down to blue. */
export function voltageColor(v: number, range: number): string {
  const t = Math.min(Math.abs(v) / Math.max(range, 1e-9), 1) ** 0.7;

  return mix([122, 138, 130], v >= 0 ? [255, 158, 92] : [92, 170, 255], t);
}

export class CircuitView {
  tool: Tool = { kind: 'select' };
  scale = 16;
  ox = 200;
  oy = 200;
  private g: CanvasRenderingContext2D;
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
    this.g = canvas.getContext('2d')!;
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
    this.stops.forEach((s) => s());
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

  private menu = (e: Event): void => e.preventDefault();

  private leave = (): void => {
    this.over = false;
    this.dirty = true;
  };

  private world(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();

    return [(e.clientX - r.left - this.ox) / this.scale, (e.clientY - r.top - this.oy) / this.scale];
  }

  fit(): void {
    const [a, b, c, d] = docBounds(this.store.doc);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.scale = Math.min(Math.max(Math.min(w / (c - a + 6), h / (d - b + 6)), 0.8), 26);
    this.ox = w / 2 - ((a + c) / 2) * this.scale;
    this.oy = h / 2 - ((b + d) / 2) * this.scale;
    this.dirty = true;
  }

  zoom(factor: number, px = this.canvas.clientWidth / 2, py = this.canvas.clientHeight / 2): void {
    const next = Math.min(Math.max(this.scale * factor, 0.8), 80);
    this.ox = px - ((px - this.ox) * next) / this.scale;
    this.oy = py - ((py - this.oy) * next) / this.scale;
    this.scale = next;
    this.dirty = true;
  }

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    this.zoom(Math.exp(-e.deltaY * 0.0014), e.clientX - r.left, e.clientY - r.top);
  };

  /** Pin or wire end under the pointer, where a wire can start. */
  private anchorAt(x: number, y: number): [number, number] | null {
    const gx = Math.round(x);
    const gy = Math.round(y);

    if (Math.hypot(x - gx, y - gy) > Math.min(0.42, 9 / this.scale)) {
      return null;
    }

    const doc = this.store.doc;

    if (doc.parts.some((p) => Math.abs(p.x - gx) < 18 && Math.abs(p.y - gy) < 18 && pinsOf(p).some((q) => q.x === gx && q.y === gy))) {
      return [gx, gy];
    }

    return doc.wires.some((w) => (w.x1 === gx && w.y1 === gy) || (w.x2 === gx && w.y2 === gy)) ? [gx, gy] : null;
  }

  private partAt(x: number, y: number): Part | null {
    const list = this.store.doc.parts;

    for (let k = list.length - 1; k >= 0; k -= 1) {
      const [a, b, c, d] = boundsOf(list[k]);

      if (x >= a - 0.2 && x <= c + 0.2 && y >= b - 0.2 && y <= d + 0.2) {
        return list[k];
      }
    }

    return null;
  }

  private get reach(): number {
    return Math.max(0.35, 5 / this.scale);
  }

  private wireAt(x: number, y: number): Wire | null {
    const { reach } = this;

    return this.store.doc.wires.find((w) => {
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const t = Math.min(Math.max(((x - w.x1) * dx + (y - w.y1) * dy) / (dx * dx + dy * dy || 1), 0), 1);

      return Math.hypot(w.x1 + t * dx - x, w.y1 + t * dy - y) < reach;
    }) ?? null;
  }

  private down = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus();
    const [x, y] = this.world(e);
    this.dirty = true;

    if (e.button === 1 || e.button === 2) {
      this.drag = { kind: 'pan', x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy };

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

    if (this.tool.kind === 'wire' || (anchor && !e.shiftKey)) {
      const [ax, ay] = anchor ?? [Math.round(x), Math.round(y)];
      this.drag = { kind: 'wire', x: ax, y: ay, clicked: false };

      return;
    }

    const part = this.partAt(x, y);
    const id = part?.id ?? this.wireAt(x, y)?.id ?? '';

    if (part?.type === 'button' && !e.shiftKey) {
      this.store.select([part.id]);
      this.setProp(part.id, 'closed', true, true);
      this.drag = { kind: 'press', id: part.id };

      return;
    }

    if (!id) {
      if (!e.shiftKey) {
        this.store.select([]);
      }

      this.drag = { kind: 'box', x, y, add: e.shiftKey };

      return;
    }

    if (e.shiftKey) {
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

  private movePointer = (e: PointerEvent): void => {
    const [x, y] = this.world(e);
    this.mx = x;
    this.my = y;
    this.over = true;
    this.dirty = true;
    const d = this.drag;

    if (d?.kind === 'pan') {
      this.ox = d.ox + e.clientX - d.x;
      this.oy = d.oy + e.clientY - d.y;
    } else if (d?.kind === 'move') {
      d.dx = Math.round(x - d.x);
      d.dy = Math.round(y - d.y);
    }

    if (!d) {
      const wire = this.wireAt(x, y);
      this.hover = this.partAt(x, y)?.id ?? wire?.id ?? '';
      this.canvas.style.cursor = this.tool.kind !== 'select' || this.anchorAt(x, y) ? 'crosshair' : this.hover ? 'move' : 'default';
      this.onStatus(this.describe());
    }
  };

  private up = (e: PointerEvent): void => {
    const d = this.drag;
    this.dirty = true;

    if (!d) {
      return;
    }

    const [x, y] = this.world(e);

    if (d.kind === 'wire') {
      const gx = Math.round(x);
      const gy = Math.round(y);

      // Released where it began: keep going, the next click finishes it.
      if (gx === d.x && gy === d.y) {
        d.clicked = true;
      } else if (!d.clicked) {
        this.finishWire(d, gx, gy, false);
      }

      return;
    }

    this.drag = null;

    if (d.kind === 'cut') {
      const list = edit.snips(this.store.doc, d.x, d.y, x, y, this.reach);

      if (list.length > 0) {
        this.store.selection = new Set();
        this.store.commit(edit.cutWires(this.store.doc, list));
      }
    } else if (d.kind === 'press') {
      this.setProp(d.id, 'closed', false, true);
    } else if (d.kind === 'move') {
      if (d.dx !== 0 || d.dy !== 0) {
        this.store.commit(edit.move(this.store.doc, this.store.selection, d.dx, d.dy));
      } else {
        this.click(d.clicked);
      }
    } else if (d.kind === 'box') {
      const [a, b, c, f] = [Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)];

      if (c - a > 0.3 || f - b > 0.3) {
        const doc = this.store.doc;
        const ids = [
          ...doc.parts.filter((p) => {
            const [p0, p1, p2, p3] = boundsOf(p);

            return p0 >= a && p1 >= b && p2 <= c && p3 <= f;
          }),
          ...doc.wires.filter((w) => Math.min(w.x1, w.x2) >= a && Math.max(w.x1, w.x2) <= c && Math.min(w.y1, w.y2) >= b && Math.max(w.y1, w.y2) <= f),
        ].map((i) => i.id);
        this.store.select(d.add ? [...this.store.selection, ...ids] : ids);
      }
    }
  };

  /** A click without dragging operates switches and logic inputs. */
  click(id: string): void {
    const p = this.store.doc.parts.find((q) => q.id === id);

    if (p && (p.type === 'switch' || p.type === 'spdt')) {
      this.setProp(id, 'closed', !bool(p.props, 'closed'));
    } else if (p?.type === 'logicin') {
      this.setProp(id, 'on', !bool(p.props, 'on'));
    }

    this.store.select([id]);
  }

  setProp(id: string, key: string, value: string | number | boolean, quiet = false): void {
    this.setProps(id, { [key]: value }, quiet);
  }

  setProps(id: string, props: Props, quiet = false): void {
    const doc = this.store.doc;
    this.store.commit({ ...doc, parts: doc.parts.map((p) => (p.id === id ? { ...p, props: { ...p.props, ...props } } : p)) }, quiet);
  }

  private wirePieces(d: { x: number; y: number }, x: number, y: number): Omit<Wire, 'id'>[] {
    return edit.elbow(d.x, d.y, x, y, Math.abs(x - d.x) >= Math.abs(y - d.y));
  }

  private finishWire(d: Extract<Drag, { kind: 'wire' }>, x: number, y: number, chain: boolean): void {
    const pieces = this.wirePieces(d, x, y);
    // Reaching something ends the wire; in open space the next piece starts here.
    const landed = this.sim.extraction.pointNet.has(pointKey(x, y)) || this.wireAt(x, y) !== null;
    this.store.commit(edit.addWires(this.store.doc, pieces));
    this.drag = chain && !landed && pieces.length > 0 ? { kind: 'wire', x, y, clicked: true } : null;
  }

  // Commands shared by the keyboard and the toolbar.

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
    const [a, b] = docBounds(this.clip);
    const [dx, dy] = this.over ? [Math.round(this.mx - a), Math.round(this.my - b)] : [2 * this.pasted, 2 * this.pasted];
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
    this.store.select([...this.store.doc.parts, ...this.store.doc.wires].map((i) => i.id));
  }

  describe(): string {
    const { sim } = this;
    const f = sim.frame;

    if (!this.hover || !f) {
      return '';
    }

    const wire = this.store.doc.wires.findIndex((w) => w.id === this.hover);

    if (wire >= 0) {
      const k = sim.extraction.segments.findIndex((s) => s.wire === wire);
      const s = sim.extraction.segments[k];

      return s ? tr('Wire  V = {0}  I = {1}', formatValue(f.voltages[s.net], 'V', 4), formatValue(Math.abs(sim.wireCurrents[k]), 'A', 3)) : '';
    }

    const part = this.store.doc.parts.find((p) => p.id === this.hover);
    const r = sim.reading(this.hover);

    if (!part) {
      return '';
    }

    const h = sim.health(part.id);

    if (h && h.failure > 0) {
      return `${part.id}  ${failureText(part.type, part.props, h)}`;
    }

    return r ? `${part.id}  V = ${formatValue(r.v, 'V', 4)}  I = ${formatValue(r.i, 'A', 3)}  P = ${formatValue(r.p, 'W', 3)}${h && h.strain > 0 ? tr('  {0}% of the limit', Math.round(h.strain * 100)) : ''}` : `${part.id}  ${CATALOG[part.type].label}`;
  }

  live(part: Part): Live | null {
    const f = this.sim.frame;
    const nodes = this.sim.extraction.pins.get(part.id);

    if (!f || !nodes) {
      return null;
    }

    const at = this.sim.partIndex.get(part.id);
    const pin = this.sim.pinOffset.get(part.id);

    return { v: nodes.map((n) => f.voltages[n]), level: nodes.map((n) => f.levels[n]), visual: at === undefined ? 0 : f.visuals[at], current: pin === undefined ? 0 : f.currents[pin], time: f.time, i: pin === undefined ? [] : nodes.map((_, k) => f.currents[pin + k]), ...this.sim.health(part.id) };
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
      this.draw(this.g, this.canvas.clientWidth, this.canvas.clientHeight, window.devicePixelRatio || 1);
    }
  };

  private draw(g: CanvasRenderingContext2D, w: number, h: number, ratio: number): void {
    const canvas = g.canvas;

    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }

    const { doc, selection } = this.store;
    const { sim, scale } = this;
    const f = sim.frame;
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#000000';
    g.fillRect(0, 0, w, h);
    this.grid(g, w, h);
    g.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * this.ox, ratio * this.oy);
    const view = [-this.ox / scale - 1, -this.oy / scale - 1, (w - this.ox) / scale + 1, (h - this.oy) / scale + 1];
    const seen = (a: number, b: number, c: number, d: number): boolean => c >= view[0] && a <= view[2] && d >= view[1] && b <= view[3];
    const moving = this.drag?.kind === 'move' && (this.drag.dx !== 0 || this.drag.dy !== 0) ? this.drag : null;
    const shown = moving ? edit.move(doc, selection, moving.dx, moving.dy) : doc;

    if (f) {
      let top = 0.1;

      for (const v of f.voltages) {
        top = Math.max(top, Math.abs(v));
      }

      this.range += (top - this.range) * 0.08;
    }

    g.lineCap = 'round';
    g.lineWidth = Math.max(0.15, 1 / scale);

    if (moving || !f) {
      for (const wire of shown.wires) {
        g.strokeStyle = selection.has(wire.id) ? PICKED.stroke : '#868686';
        line(g, wire.x1, wire.y1, wire.x2, wire.y2);
      }
    } else {
      this.liveWires(g, dt, seen);
    }

    const analog = this.analogNets(sim.extraction.net.nodeCount);
    const ink = (id: string): Ink => (sim.error?.part === id ? BROKEN : selection.has(id) ? PICKED : INK);

    for (const p of shown.parts) {
      const [a, b, c, d] = boundsOf(p);

      if (!seen(a, b, c, d)) {
        continue;
      }

      if (scale < 3) {
        // Seen from afar each part is a block in the colour of its signal: the drawing becomes a map.
        const nodes = sim.extraction.pins.get(p.id);
        const last = nodes ? nodes[nodes.length - 1] : -1;
        const special = sim.error?.part === p.id || selection.has(p.id);
        const dead = (sim.health(p.id)?.failure ?? 0) > 0;
        g.fillStyle = dead ? '#ff5a4d' : special || !f || !nodes || last < 0 ? ink(p.id).stroke : analog[last] ? voltageColor(nodes.length === 2 ? (f.voltages[nodes[0]] + f.voltages[last]) / 2 : f.voltages[last], this.range) : LEVEL_COLORS[f.levels[last]];
        g.fillRect(a, b, Math.max(c - a, 0.8), Math.max(d - b, 0.8));
        continue;
      }

      drawPart(g, p, ink(p.id), this.live(p), { scale, labels: scale >= 9 });
    }

    if (scale >= 7 && !moving) {
      g.fillStyle = '#d3d3d3';
      sim.extraction.junctions.forEach(([x, y]) => dot(g, x, y, 0.2));
      g.strokeStyle = '#e0a63a';
      g.lineWidth = 0.1;

      for (const o of sim.extraction.open) {
        const part = doc.parts.find((p) => p.id === o.part);
        const pin = part && pinsOf(part)[o.pin];

        if (pin && seen(pin.x, pin.y, pin.x, pin.y)) {
          g.beginPath();
          g.arc(pin.x, pin.y, 0.22, 0, 7);
          g.stroke();
        }
      }
    }

    this.overlay(g);
  }

  private grid(g: CanvasRenderingContext2D, w: number, h: number): void {
    const step = this.scale >= 9 ? 1 : this.scale >= 2.2 ? 5 : 20;
    const gap = step * this.scale;
    g.fillStyle = '#1f1f1f';
    const x0 = ((this.ox % gap) + gap) % gap;
    const y0 = ((this.oy % gap) + gap) % gap;

    for (let x = x0; x < w; x += gap) {
      for (let y = y0; y < h; y += gap) {
        g.fillRect(x - 0.5, y - 0.5, 1.2, 1.2);
      }
    }
  }

  private liveWires(g: CanvasRenderingContext2D, dt: number, seen: (a: number, b: number, c: number, d: number) => boolean): void {
    const { doc, selection } = this.store;
    const { sim } = this;
    const f = sim.frame!;
    const { segments, net } = sim.extraction;

    if (this.phase.length !== segments.length) {
      this.phase = new Float64Array(segments.length);
    }

    // Below 1 nA nothing is shown moving.
    let biggest = 1e-6;

    for (const i of sim.wireCurrents) {
      biggest = Math.max(biggest, Math.abs(i));
    }

    const analog = this.analogNets(net.nodeCount);

    segments.forEach((s, k) => {
      const wire = doc.wires[s.wire];

      if (!wire) {
        return;
      }

      const x1 = wire.x1 + (wire.x2 - wire.x1) * s.from;
      const y1 = wire.y1 + (wire.y2 - wire.y1) * s.from;
      const x2 = wire.x1 + (wire.x2 - wire.x1) * s.to;
      const y2 = wire.y1 + (wire.y2 - wire.y1) * s.to;

      if (!seen(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2))) {
        return;
      }

      g.strokeStyle = selection.has(wire.id) ? '#ffe0c2' : analog[s.net] ? voltageColor(f.voltages[s.net], this.range) : LEVEL_COLORS[f.levels[s.net]];
      line(g, x1, y1, x2, y2);
      const i = sim.wireCurrents[k];
      const share = Math.abs(i) / biggest;

      if (share < 1e-3 || this.scale < 6) {
        return;
      }

      if (sim.running) {
        // Square root keeps small currents visible beside large ones.
        this.phase[k] = (((this.phase[k] + Math.sign(i) * Math.sqrt(share) * 5 * dt) % 1) + 1) % 1;
      }

      const length = Math.hypot(x2 - x1, y2 - y1);
      g.fillStyle = '#fff3c4';

      for (let at = this.phase[k]; at < length; at += 1) {
        const t = at / length;
        g.fillRect(x1 + (x2 - x1) * t - 0.1, y1 + (y2 - y1) * t - 0.1, 0.2, 0.2);
      }
    });
  }

  private netKind: { key: unknown; list: Uint8Array } = { key: null, list: new Uint8Array(0) };

  private analogNets(count: number): Uint8Array {
    const { extraction } = this.sim;

    if (this.netKind.key !== extraction) {
      const list = new Uint8Array(count);

      for (const p of extraction.net.parts) {
        const logic = /l[oó]gic|flip/i.test(CATALOG[p.type]?.category ?? '');

        if (!logic) {
          p.nodes.forEach((n) => {
            list[n] = 1;
          });
        }
      }

      this.netKind = { key: extraction, list };
    }

    return this.netKind.list;
  }

  private overlay(g: CanvasRenderingContext2D): void {
    const d = this.drag;
    const gx = Math.round(this.mx);
    const gy = Math.round(this.my);

    if (this.tool.kind === 'cut' && this.over && (!d || d.kind === 'cut')) {
      const [ax, ay] = d ? [d.x, d.y] : [this.mx, this.my];
      g.strokeStyle = '#ff7a6b';
      g.lineWidth = 0.34;
      edit.snips(this.store.doc, ax, ay, this.mx, this.my, this.reach).map((s) => edit.snipLine(this.store.doc, s)).forEach((s) => line(g, s.x1, s.y1, s.x2, s.y2));

      if (d) {
        g.lineWidth = 1.5 / this.scale;
        g.setLineDash([0.4, 0.3]);
        line(g, ax, ay, this.mx, this.my);
        g.setLineDash([]);
      }
    } else if (d?.kind === 'wire') {
      g.strokeStyle = '#ffb27a';
      g.lineWidth = 0.16;
      this.wirePieces(d, gx, gy).forEach((p) => line(g, p.x1, p.y1, p.x2, p.y2));
      g.fillStyle = '#ffb27a';
      dot(g, gx, gy, 0.25);
    } else if (d?.kind === 'box') {
      g.strokeStyle = '#ffb27a';
      g.fillStyle = 'rgba(255,178,122,.08)';
      g.lineWidth = 1 / this.scale;
      g.fillRect(d.x, d.y, this.mx - d.x, this.my - d.y);
      g.strokeRect(d.x, d.y, this.mx - d.x, this.my - d.y);
    } else if (this.over && this.tool.kind === 'place') {
      const { type, rot, flip } = this.tool;
      g.globalAlpha = 0.65;
      drawPart(g, { id: '', type, x: gx, y: gy, rot, flip, props: defaults(type) }, PICKED, null, { scale: this.scale, labels: false });
      g.globalAlpha = 1;
    } else if (this.over && !d) {
      const a = this.anchorAt(this.mx, this.my);

      if (a) {
        g.strokeStyle = '#ffb27a';
        g.lineWidth = 0.14;
        g.beginPath();
        g.arc(a[0], a[1], 0.38, 0, 7);
        g.stroke();
      }
    }
  }

  /** Picture of the whole drawing, in high resolution. */
  async picture(): Promise<Blob> {
    const [a, b, c, d] = docBounds(this.store.doc);
    const scale = Math.min(32, 8000 / Math.max(c - a + 6, d - b + 6));
    const w = Math.ceil((c - a + 6) * scale);
    const h = Math.ceil((d - b + 6) * scale);
    const canvas = document.createElement('canvas');
    const keep = [this.scale, this.ox, this.oy];
    this.scale = scale;
    this.ox = (3 - a) * scale;
    this.oy = (3 - b) * scale;
    this.over = false;
    this.draw(canvas.getContext('2d')!, w, h, 1);
    [this.scale, this.ox, this.oy] = keep;
    this.dirty = true;

    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(tr('The browser did not produce the image.')))), 'image/png'));
  }
}

function line(g: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
}
