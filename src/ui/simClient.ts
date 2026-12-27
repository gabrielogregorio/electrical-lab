import { language, tr } from '../i18n';
import { applySolder } from '../board/solder';
import { extract, pointKey, type CircuitDoc, type Extraction, type ScopeSpec } from '../circuit/document';
import type { Frame, FromRunner, LoadMessage, ToRunner } from '../circuit/runner';
import { formatValue } from '../circuit/units';
import { FUSE_OPEN, LIFE_OVER, RATINGS } from '../engine/ratings';
import type { Probe, Props } from '../engine/types';

export interface TraceData {
  id: string;
  label: string;
  unit: 'V' | 'A';
  /** Time, minimum, maximum, repeated. */
  samples: number[];
}

export interface Health {
  /** 1 = at the limit. */
  strain: number;
  /** 0 new, 1 end of life. */
  wear: number;
  /** 0 fine; otherwise which limit was broken. */
  failure: number;
  reading: number;
}

/** Why a part stopped working, in one sentence. */
export function failureText(type: string, props: Props, h: Health): string {
  if (h.failure === LIFE_OVER) {
    return tr('reached the end of its life');
  }

  if (h.failure === FUSE_OPEN) {
    return tr('opened at {0}. It protected the circuit', formatValue(h.reading, 'A'));
  }

  const l = RATINGS[type].limits(props)[h.failure - 1];

  return l ? tr('burned by {0}: {1}, the maximum is {2}', l.label.toLowerCase(), formatValue(h.reading, l.unit), formatValue(l.max ?? 0, l.unit)) : tr('burned');
}

export function scopeLabel(s: ScopeSpec): string {
  return s.kind === 'point' ? tr('V at ({0}, {1})', s.x, s.y) : `${s.kind === 'current' ? 'I' : 'V'}(${s.part})`;
}

/** Talks to the simulation worker and keeps the last frame. */
export class SimClient {
  private worker = new Worker(new URL('../circuit/sim.worker.ts', import.meta.url), { type: 'module', name: language() });
  private structure = '';
  private settings = '';
  private sent = new Map<string, string>();
  private listeners = new Set<() => void>();
  extraction: Extraction = extract({ parts: [], wires: [] });
  partIndex = new Map<string, number>();
  pinOffset = new Map<string, number>();
  frame: Frame | null = null;
  wireCurrents = new Float64Array(0);
  traces: TraceData[] = [];
  error: { message: string; part?: string } | null = null;
  running = true;
  version = 0;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<FromRunner>) => this.receive(e.data);
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);

    return () => this.listeners.delete(f);
  };

  private notify(): void {
    this.version += 1;
    this.listeners.forEach((f) => f());
  }

  private send(m: ToRunner): void {
    this.worker.postMessage(m);
  }

  private receive(m: FromRunner): void {
    if (m.type === 'error') {
      this.error = { message: m.message, part: m.part };
      this.frame = null;
      this.notify();

      return;
    }

    // A frame computed before the last edit has other sizes.
    if (m.frame.voltages.length !== this.extraction.net.nodeCount || m.frame.visuals.length !== this.extraction.net.parts.length) {
      return;
    }

    this.frame = m.frame;
    this.extraction.wireCurrents(m.frame.currents, this.wireCurrents);

    for (const s of m.frame.scopes) {
      const t = this.traces.find((q) => q.id === s.id);

      if (t) {
        t.samples.push(...s.samples);
        const extra = t.samples.length - 3 * 2600;

        if (extra > 0) {
          t.samples.splice(0, extra);
        }
      }
    }

    this.notify();
  }

  /** Sends only what changed: a new property goes alone, a new connection reloads the circuit keeping its charge. */
  sync(doc: CircuitDoc, fresh = false): void {
    const ex = applySolder(extract(doc), doc);
    const structure = JSON.stringify([ex.net.hasGround, ex.net.nodeCount, ex.net.parts.map((p) => [p.id, p.type, p.nodes, p.props.data]), doc.scopes]);
    const settings = JSON.stringify([doc.maxStep, doc.logicVoltage, doc.burn]);
    this.extraction = ex;

    if (fresh || structure !== this.structure || settings !== this.settings || this.error) {
      this.wireCurrents = new Float64Array(ex.segments.length);
      this.partIndex = new Map(ex.net.parts.map((p, k) => [p.id, k]));
      this.pinOffset = new Map();
      let at = 0;

      for (const p of ex.net.parts) {
        this.pinOffset.set(p.id, at);
        at += p.nodes.length;
      }

      const probes = doc.scopes.flatMap((s): Probe[] => {
        if (s.kind === 'point') {
          const node = ex.pointNet.get(pointKey(s.x!, s.y!));

          return node === undefined ? [] : [{ id: s.id, kind: 'node', node }];
        }

        const nodes = ex.pins.get(s.part!);

        if (!nodes) {
          return [];
        }

        return s.kind === 'current' ? [{ id: s.id, kind: 'current', part: s.part!, pin: 0 }] : [{ id: s.id, kind: 'voltage', part: s.part!, a: nodes[0], b: nodes[1] }];
      });
      const old = new Map(this.traces.map((t) => [t.id + t.label, t.samples]));
      this.traces = doc.scopes.map((s) => {
        const label = scopeLabel(s);

        return { id: s.id, label, unit: s.kind === 'current' ? 'A' : 'V', samples: fresh ? [] : old.get(s.id + label) ?? [] };
      });
      const load: LoadMessage = { net: ex.net, probes, maxStep: doc.maxStep, logicVoltage: doc.logicVoltage, speed: doc.speed, window: doc.window, keep: !fresh, steady: doc.steady, damage: doc.burn, screenHeat: doc.screenHeat, aging: doc.aging };
      this.error = null;
      this.frame = null;
      this.structure = structure;
      this.settings = settings;
      this.sent = new Map(ex.net.parts.map((p) => [p.id, JSON.stringify(p.props)]));
      this.send({ type: 'load', load });
      this.notify();

      return;
    }

    for (const p of ex.net.parts) {
      const text = JSON.stringify(p.props);

      if (this.sent.get(p.id) !== text) {
        this.sent.set(p.id, text);
        this.send({ type: 'prop', id: p.id, props: p.props });
      }
    }
  }

  setRunning(on: boolean): void {
    this.running = on;
    this.send({ type: 'run', on });
    this.notify();
  }

  setSpeed(speed: number): void {
    this.send({ type: 'speed', speed });
  }

  setWindow(window: number): void {
    this.traces.forEach((t) => {
      t.samples = [];
    });
    this.send({ type: 'window', window });
  }

  setPace(screenHeat: boolean, aging: number): void {
    this.send({ type: 'pace', screenHeat, aging });
  }

  /** Puts a new part in place of a worn or burnt one; without an id, all of them. */
  repair(id?: string): void {
    this.send({ type: 'repair', id });
  }

  health(id: string): Health | null {
    const k = this.partIndex.get(id);
    const h = this.frame?.health;

    return h && k !== undefined ? { strain: h[4 * k], wear: h[4 * k + 1], failure: h[4 * k + 2], reading: h[4 * k + 3] } : null;
  }

  /** Voltage of each pin and current entering it. */
  pins(id: string): { v: number[]; i: number[] } | null {
    const at = this.pinOffset.get(id);
    const nodes = this.extraction.pins.get(id);

    if (!this.frame || at === undefined || !nodes) {
      return null;
    }

    const f = this.frame;

    return { v: nodes.map((n) => f.voltages[n]), i: nodes.map((_, k) => f.currents[at + k]) };
  }

  /** Ids of everything that burnt, in drawing order. */
  burnt(): string[] {
    const h = this.frame?.health;

    return h ? this.extraction.net.parts.filter((_, k) => h[4 * k + 2] > 0).map((p) => p.id) : [];
  }

  step(): void {
    this.send({ type: 'step' });
  }

  /** Voltage, current and power of a two-pin part. */
  reading(id: string): { v: number; i: number; p: number } | null {
    const at = this.pinOffset.get(id);
    const nodes = this.extraction.pins.get(id);

    if (!this.frame || at === undefined || !nodes || nodes.length !== 2) {
      return null;
    }

    const v = this.frame.voltages[nodes[0]] - this.frame.voltages[nodes[1]];
    const i = this.frame.currents[at];

    return { v, i, p: v * i };
  }
}
