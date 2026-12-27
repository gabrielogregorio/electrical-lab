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

export function failureText(type: string, props: Props, health: Health): string {
  if (health.failure === LIFE_OVER) {
    return tr('reached the end of its life');
  }

  if (health.failure === FUSE_OPEN) {
    return tr('opened at {0}. It protected the circuit', formatValue(health.reading, 'A'));
  }

  const limit = RATINGS[type].limits(props)[health.failure - 1];

  return limit ? tr('burned by {0}: {1}, the maximum is {2}', limit.label.toLowerCase(), formatValue(health.reading, limit.unit), formatValue(limit.max ?? 0, limit.unit)) : tr('burned');
}

export function scopeLabel(scope: ScopeSpec): string {
  return scope.kind === 'point' ? tr('V at ({0}, {1})', scope.x, scope.y) : `${scope.kind === 'current' ? 'I' : 'V'}(${scope.part})`;
}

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
    this.worker.onmessage = (messageEvent: MessageEvent<FromRunner>) => this.receive(messageEvent.data);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  private send(message: ToRunner): void {
    this.worker.postMessage(message);
  }

  private receive(message: FromRunner): void {
    if (message.type === 'error') {
      this.error = { message: message.message, part: message.part };
      this.frame = null;
      this.notify();

      return;
    }

    // A frame computed before the last edit has other sizes.
    if (message.frame.voltages.length !== this.extraction.net.nodeCount || message.frame.visuals.length !== this.extraction.net.parts.length) {
      return;
    }

    this.frame = message.frame;
    this.extraction.wireCurrents(message.frame.currents, this.wireCurrents);

    for (const scope of message.frame.scopes) {
      const otherTrace = this.traces.find((trace) => trace.id === scope.id);

      if (otherTrace) {
        otherTrace.samples.push(...scope.samples);
        const extra = otherTrace.samples.length - 3 * 2600;

        if (extra > 0) {
          otherTrace.samples.splice(0, extra);
        }
      }
    }

    this.notify();
  }

  /** Sends only what changed: a new property goes alone, a new connection reloads the circuit keeping its charge. */
  sync(doc: CircuitDoc, fresh = false): void {
    const ex = applySolder(extract(doc), doc);
    const structure = JSON.stringify([ex.net.hasGround, ex.net.nodeCount, ex.net.parts.map((part) => [part.id, part.type, part.nodes, part.props.data]), doc.scopes]);
    const settings = JSON.stringify([doc.maxStep, doc.logicVoltage, doc.burn]);
    this.extraction = ex;

    if (fresh || structure !== this.structure || settings !== this.settings || this.error) {
      this.wireCurrents = new Float64Array(ex.segments.length);
      this.partIndex = new Map(ex.net.parts.map((part, index) => [part.id, index]));
      this.pinOffset = new Map();
      let at = 0;

      for (const part of ex.net.parts) {
        this.pinOffset.set(part.id, at);
        at += part.nodes.length;
      }

      const probes = doc.scopes.flatMap((scope): Probe[] => {
        if (scope.kind === 'point') {
          const node = ex.pointNet.get(pointKey(scope.x!, scope.y!));

          return node === undefined ? [] : [{ id: scope.id, kind: 'node', node }];
        }

        const nodes = ex.pins.get(scope.part!);

        if (!nodes) {
          return [];
        }

        return scope.kind === 'current' ? [{ id: scope.id, kind: 'current', part: scope.part!, pin: 0 }] : [{ id: scope.id, kind: 'voltage', part: scope.part!, a: nodes[0], b: nodes[1] }];
      });
      const old = new Map(this.traces.map((trace) => [trace.id + trace.label, trace.samples]));
      this.traces = doc.scopes.map((scope) => {
        const label = scopeLabel(scope);

        return { id: scope.id, label, unit: scope.kind === 'current' ? 'A' : 'V', samples: fresh ? [] : old.get(scope.id + label) ?? [] };
      });
      const load: LoadMessage = { net: ex.net, probes, maxStep: doc.maxStep, logicVoltage: doc.logicVoltage, speed: doc.speed, window: doc.window, keep: !fresh, steady: doc.steady, damage: doc.burn, screenHeat: doc.screenHeat, aging: doc.aging };
      this.error = null;
      this.frame = null;
      this.structure = structure;
      this.settings = settings;
      this.sent = new Map(ex.net.parts.map((part) => [part.id, JSON.stringify(part.props)]));
      this.send({ type: 'load', load });
      this.notify();

      return;
    }

    for (const part of ex.net.parts) {
      const text = JSON.stringify(part.props);

      if (this.sent.get(part.id) !== text) {
        this.sent.set(part.id, text);
        this.send({ type: 'prop', id: part.id, props: part.props });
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
    this.traces.forEach((trace) => {
      trace.samples = [];
    });
    this.send({ type: 'window', window });
  }

  setPace(screenHeat: boolean, aging: number): void {
    this.send({ type: 'pace', screenHeat, aging });
  }

  repair(id?: string): void {
    this.send({ type: 'repair', id });
  }

  health(id: string): Health | null {
    const at = this.partIndex.get(id);
    const health = this.frame?.health;

    return health && at !== undefined ? { strain: health[4 * at], wear: health[4 * at + 1], failure: health[4 * at + 2], reading: health[4 * at + 3] } : null;
  }

  /** Voltage of each pin and current entering it. */
  pins(id: string): { v: number[]; i: number[] } | null {
    const at = this.pinOffset.get(id);
    const nodes = this.extraction.pins.get(id);

    if (!this.frame || at === undefined || !nodes) {
      return null;
    }

    const frame = this.frame;

    return { v: nodes.map((node) => frame.voltages[node]), i: nodes.map((_, index) => frame.currents[at + index]) };
  }

  burnt(): string[] {
    const health = this.frame?.health;

    return health ? this.extraction.net.parts.filter((_, index) => health[4 * index + 2] > 0).map((part) => part.id) : [];
  }

  step(): void {
    this.send({ type: 'step' });
  }

  reading(id: string): { v: number; i: number; p: number } | null {
    const at = this.pinOffset.get(id);
    const nodes = this.extraction.pins.get(id);

    if (!this.frame || at === undefined || !nodes || nodes.length !== 2) {
      return null;
    }

    const voltage = this.frame.voltages[nodes[0]] - this.frame.voltages[nodes[1]];
    const current = this.frame.currents[at];

    return { v: voltage, i: current, p: voltage * current };
  }
}
