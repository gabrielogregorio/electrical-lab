import { tr } from '../i18n';
import { ANALOG, addG, put, reserveG, Element, type Ctx, type Step } from './analog';
import { Rated, type Pace } from './damage';
import { RATINGS } from './ratings';
import './special';
import { DIGITAL, DigitalSim, L0, L1, LX, LZ, type Level } from './digital';
import { SingularMatrixError, SparseSystem } from './sparse';
import { SimulationError, num, type Netlist, type NetPart, type Probe, type Props } from './types';

export interface SimOptions {
  /** Maximum time step in seconds; 0 picks one from the sources. */
  maxStep?: number;
  /** Voltage of a high logic level. */
  logicVoltage?: number;
  /** Parts heat up, wear out and burn. */
  damage?: boolean;
}

const MAX_NEWTON = 60;
const REL = 1e-4;
const V_ABS = 1e-6;
const MAX_LEVEL = 30;
const RESTART_LEVEL = 9;
const R_OUT = 25;

/** Joins a logic net to the analog matrix: outputs become a 25 Ω source, inputs become a comparator with hysteresis. */
class Bridge extends Element {
  private s!: ReturnType<typeof reserveG>;
  private g = 1e-9;
  private level = 0;
  adc: Level = L0;
  /** Index in the current vector that receives the output current, or -1. */
  driverPin = -1;

  constructor(readonly net: number, private logic: DigitalSim, private vdd: number) {
    super({ id: `bridge:${net}`, type: 'bridge', nodes: [net], props: {} });
  }

  groups(): (number | null)[][] {
    return [[0, null]];
  }

  reserve(c: Ctx): void {
    this.s = reserveG(c.A, this.p[0], c.n);
  }

  /** Copies the logic level to the analog side. Returns true when something changed. */
  pull(): boolean {
    const v = this.logic.driven[this.net];
    const g = v === LZ ? 1e-9 : 1 / R_OUT;
    const level = v === L1 ? this.vdd : v === LX ? this.vdd / 2 : 0;
    const changed = g !== this.g || (level !== this.level && v !== LZ);

    if (g !== this.g) {
      this.g = g;
      this.dirty = true;
    }

    this.level = v === LZ ? 0 : level;

    return changed;
  }

  stampMatrix(c: Ctx): void {
    addG(c.A, this.s, this.g + 1e-9);
  }

  stampRhs(c: Ctx): void {
    c.rhs[this.p[0]] += this.g * this.level;
  }

  private read(c: Ctx): Level {
    const v = c.x[this.p[0]];

    return v > 0.7 * this.vdd ? L1 : v < 0.3 * this.vdd ? L0 : this.adc;
  }

  crossing(c: Ctx): boolean {
    return this.read(c) !== this.adc;
  }

  accept(c: Ctx): boolean {
    const v = this.read(c);

    if (v !== this.adc) {
      this.adc = v;
      this.logic.setExternal(this.net, v);
    }

    return false;
  }

  currents(c: Ctx, out: Float64Array): void {
    if (this.driverPin >= 0) {
      out[this.driverPin] = (c.x[this.p[0]] - this.level) * this.g;
    }
  }
}

export class Simulator {
  readonly pace: Pace = { heat: 1, age: 0 };
  readonly elements: Element[] = [];
  readonly logic: DigitalSim;
  private byId = new Map<string, Element>();
  private bridges: Bridge[] = [];
  private references: number[] = [];
  private refSlots: number[] = [];
  private gminSlots: number[] = [];
  private ctx: Ctx;
  private base = new Float64Array(0);
  private baseRhs: Float64Array;
  private baseKey = '';
  private next: Float64Array;
  private xOld: Float64Array;
  private hasNonlinear = false;
  private factored = false;
  private level = RESTART_LEVEL;
  private calm = 0;
  private restart = 2;
  private prevDt = 0;
  hMax: number;
  private naturalStep: number;
  readonly vdd: number;
  /** Start of each part's pins in the current vector. */
  readonly pinOffset = new Map<string, number>();
  readonly pinCount: number;
  time = 0;
  steps = 0;
  rejected = 0;
  newton = 0;

  constructor(readonly net: Netlist, options: SimOptions = {}) {
    this.vdd = options.logicVoltage || 5;
    this.logic = new DigitalSim(net.nodeCount);
    const analogNet = new Uint8Array(net.nodeCount);
    let pins = 0;

    if (net.hasGround) {
      analogNet[0] = 1;
    }

    for (const part of net.parts) {
      this.pinOffset.set(part.id, pins);
      pins += part.nodes.length;

      if (ANALOG[part.type]) {
        const plain = ANALOG[part.type](part);
        const e = options.damage && RATINGS[part.type] ? new Rated(plain, this.pace) : plain;
        this.elements.push(e);
        this.byId.set(part.id, e);
        part.nodes.forEach((n) => {
          analogNet[n] = 1;
        });
      } else if (DIGITAL[part.type]) {
        this.logic.add(part, DIGITAL[part.type]);
      } else {
        throw new SimulationError(tr('Unknown component: {0}', part.type), part.id);
      }
    }

    this.pinCount = pins;
    this.buildBridges(analogNet);
    const nNodes = net.nodeCount;
    let n = nNodes;

    for (const e of this.elements) {
      e.br = n;
      n += e.branches;
    }

    // Ground and logic-only nets keep their index but are pinned with a trivial equation.
    for (const e of this.elements) {
      e.p = e.part.nodes.map((k) => (net.hasGround && k === 0 ? n : k));
    }

    const A = new SparseSystem(n);
    this.ctx = { A, n, x: new Float64Array(n + 1), rhs: new Float64Array(n + 1), converged: true, iteration: 0 };
    this.next = new Float64Array(n + 1);
    this.xOld = new Float64Array(n + 1);
    this.baseRhs = new Float64Array(n + 1);

    for (let k = 0; k < n; k += 1) {
      this.gminSlots.push(A.reserve(k, k));
    }

    for (const e of this.elements) {
      e.reserve(this.ctx);
      this.hasNonlinear ||= e.nonlinear;
    }

    this.references = this.findReferences(analogNet);
    this.refSlots = this.references.map((k) => A.reserve(k, k));
    A.finalize();
    this.base = new Float64Array(A.values.length);
    this.hMax = options.maxStep && options.maxStep > 0 ? options.maxStep : this.pickStep();
    this.naturalStep = this.hMax;
    this.logic.start();
  }

  get size(): number {
    return this.ctx.n;
  }

  get hasAnalog(): boolean {
    return this.elements.length > 0;
  }

  get matrixInfo(): { unknowns: number; nonZeros: number; factorNonZeros: number } {
    return { unknowns: this.ctx.n, nonZeros: this.ctx.A.nonZeros, factorNonZeros: this.ctx.A.factorNonZeros };
  }

  private buildBridges(analogNet: Uint8Array): void {
    const touched = new Set<number>();

    for (const d of this.logic.parts) {
      const ni = d.inputs.length;
      const at = this.pinOffset.get(d.part.id)!;
      d.part.nodes.forEach((n, k) => {
        if (!analogNet[n]) {
          return;
        }

        if (!touched.has(n)) {
          touched.add(n);
          this.logic.setBridged(n, L0);
          const b = new Bridge(n, this.logic, this.vdd);
          this.bridges.push(b);
          this.elements.push(b);
        }

        const bridge = this.bridges.find((b) => b.net === n)!;

        if (k >= ni && bridge.driverPin < 0) {
          bridge.driverPin = at + k;
        }
      });
    }
  }

  /** One node per island without a path to ground gets a tie to it. The tie carries no current, so it changes nothing. */
  private findReferences(analogNet: Uint8Array): number[] {
    const n = this.net.nodeCount;
    const parent = Array.from({ length: n + 1 }, (_, i) => i);
    const find = (a: number): number => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]];
        a = parent[a];
      }

      return a;
    };

    if (this.net.hasGround) {
      parent[0] = n;
    }

    for (const e of this.elements) {
      for (const g of e.groups()) {
        const nodes = g.map((k) => (k === null ? n : e.part.nodes[k]));

        for (const k of nodes) {
          parent[find(k)] = find(nodes[0]);
        }
      }
    }

    const chosen = new Map<number, number>();

    // The negative pole of a source is the natural zero of an island.
    for (const e of this.elements) {
      if (/^(battery|vdc|vac|function)$/.test(e.part.type)) {
        const k = e.part.nodes[1];

        if (find(k) !== find(n) && !chosen.has(find(k))) {
          chosen.set(find(k), k);
        }
      }
    }

    for (let k = 0; k < n; k += 1) {
      if ((!analogNet[k] || find(k) !== find(n)) && !(this.net.hasGround && k === 0) && !chosen.has(find(k))) {
        chosen.set(find(k), k);
      }
    }

    const list = [...chosen.values()];

    if (this.net.hasGround) {
      list.push(0);
    }

    return list;
  }

  /** Lower ceiling for the step, so that a plot has enough points. */
  limitStep(ceiling: number): void {
    this.hMax = Math.min(this.naturalStep, ceiling);
    this.baseKey = '';
  }

  /** With nothing oscillating, long watches (hours of discharge) may walk in larger steps; the error control still shortens them. */
  stride(ceiling: number): void {
    if (this.pickStep() === 1e-3 && !this.elements.some((e) => e.frequency() > 0)) {
      this.naturalStep = Math.max(ceiling, 1e-3);
      this.hMax = this.naturalStep;
      this.baseKey = '';
    }
  }

  private pickStep(): number {
    let f = 0;

    for (const e of this.elements) {
      f = Math.max(f, e.frequency());
    }

    if (this.bridges.length > 0) {
      for (const d of this.logic.parts) {
        if (d.part.type === 'clock') {
          f = Math.max(f, num(d.props, 'freq', 1));
        }
      }
    }

    return f > 0 ? Math.min(1 / (60 * f), 1e-3) : 1e-3;
  }

  private buildBase(s: Step): void {
    const { A } = this.ctx;
    A.values.fill(0);

    for (const slot of this.gminSlots.slice(0, this.net.nodeCount)) {
      put(A, slot, 1e-12);
    }

    for (const slot of this.refSlots) {
      put(A, slot, 1);
    }

    for (const e of this.elements) {
      e.stampMatrix(this.ctx, s);
      e.dirty = false;
    }

    this.base.set(A.values);
  }

  private describe(unknown: number): SimulationError {
    const owner = this.elements.find((e) => e.branches > 0 && unknown >= e.br && unknown < e.br + e.branches);

    if (owner) {
      return new SimulationError(tr('{0} is shorted or in parallel with another ideal source. Put a resistance in series.', owner.id), owner.id);
    }

    const at = this.elements.find((e) => e.part.nodes.includes(unknown));

    return new SimulationError(tr('Short circuit or loop of ideal sources. Check the connections.'), at?.id);
  }

  /** Solves one step into ctx.x. Returns false when Newton does not converge. */
  private solve(s: Step): boolean {
    const c = this.ctx;
    const key = `${s.mode}|${s.dt}|${s.trap}`;
    let rebuilt = false;

    if (key !== this.baseKey || this.elements.some((e) => e.dirty)) {
      this.buildBase(s);
      this.baseKey = key;
      this.factored = false;
      rebuilt = true;
    }

    c.rhs.fill(0);

    for (const e of this.elements) {
      e.stampRhs(c, s);
    }

    try {
      if (!this.hasNonlinear) {
        if (!this.factored) {
          if (!rebuilt) {
            c.A.values.set(this.base);
          }

          c.A.factor();
          this.factored = true;
        }

        c.A.solve(c.rhs, c.x);
        c.x[c.n] = 0;

        return c.x.every(Number.isFinite);
      }

      this.baseRhs.set(c.rhs);

      for (let k = 0; k < MAX_NEWTON; k += 1) {
        this.newton += 1;
        c.iteration = k;
        c.converged = true;
        c.A.values.set(this.base);
        c.rhs.set(this.baseRhs);

        for (const e of this.elements) {
          if (e.nonlinear) {
            e.stampNonlinear(c, s);
          }
        }

        c.A.factor();
        c.A.solve(c.rhs, this.next);
        this.next[c.n] = 0;

        for (let i = 0; i < c.n; i += 1) {
          const d = Math.abs(this.next[i] - c.x[i]);

          if (!(d <= REL * Math.max(Math.abs(this.next[i]), Math.abs(c.x[i])) + (i < this.net.nodeCount ? V_ABS : 1e-9))) {
            c.converged = false;

            if (!Number.isFinite(this.next[i])) {
              return false;
            }
          }
        }

        c.x.set(this.next);

        if (c.converged && k > 0) {
          return true;
        }
      }

      return false;
    } catch (e) {
      this.baseKey = '';

      if (e instanceof SingularMatrixError) {
        throw this.describe(e.unknown);
      }

      throw e;
    }
  }

  /** DC operating point: capacitors open, inductors shorted, logic settled. */
  operatingPoint(): void {
    for (let round = 0; round < 50; round += 1) {
      this.logic.advance(this.logic.time + 1e-5, 1e6);
      this.bridges.forEach((b) => b.pull());

      if (!this.solve({ t: 0, dt: 1, mode: 'dc', trap: false })) {
        throw new SimulationError(tr('The operating point did not converge.'));
      }

      const events = this.logic.events;
      const moved = this.elements.map((e) => (e instanceof Bridge || e.part.type === 'timer555' ? e.accept(this.ctx, { t: 0, dt: 1, mode: 'dc', trap: false }) : false));

      if (!moved.includes(true) && this.logic.nextEvent > this.logic.time + 1e-5 && events === this.logic.events) {
        return;
      }
    }
  }

  /** Charges capacitors and inductors to the DC operating point, so the run starts in steady state. */
  settle(): void {
    if (!this.hasAnalog) {
      return;
    }

    this.operatingPoint();
    this.elements.forEach((e) => e.accept(this.ctx, { t: 0, dt: 1, mode: 'dc', trap: false }));

    if (Number.isFinite(this.logic.nextEvent)) {
      this.time = this.logic.time;
    } else {
      this.logic.time = this.time;
    }

    this.discontinuity();
  }

  /** Advances one accepted time step. */
  step(): void {
    if (!this.hasAnalog) {
      const target = this.time + this.hMax;
      this.time = this.logic.advance(target, 20000) ? target : this.logic.time;
      this.steps += 1;

      return;
    }

    const c = this.ctx;

    for (const b of this.bridges) {
      if (b.pull()) {
        this.discontinuity();
      }
    }

    let edge = Infinity;

    for (const e of this.elements) {
      edge = Math.min(edge, e.nextBreakpoint(this.time));
    }

    this.xOld.set(c.x);

    for (;;) {
      let dt = this.hMax / 2 ** this.level;
      const landing = this.time + dt * 1.0001 >= edge;

      if (landing) {
        dt = Math.max(edge - this.time, 1e-18);
      }

      const s: Step = { t: landing ? edge : this.time + dt, dt, mode: 'tran', trap: this.restart === 0 };

      if (!this.solve(s)) {
        c.x.set(this.xOld);
        this.shrink(2);
        continue;
      }

      let error = 0;

      for (const e of this.elements) {
        error = Math.max(error, e.error(c, s, this.prevDt || dt));
      }

      if (error > 1 && this.level < 22 && dt > 1e-15) {
        c.x.set(this.xOld);
        this.shrink(error > 30 ? 2 : 1);
        continue;
      }

      if (this.level < 10 && !landing && this.elements.some((e) => e.crossing(c, s))) {
        c.x.set(this.xOld);
        this.shrink(2);
        continue;
      }

      let jump = false;

      for (const e of this.elements) {
        jump = e.accept(c, s) || jump;
      }

      this.time = s.t;
      this.steps += 1;
      this.prevDt = dt;
      this.restart = Math.max(this.restart - 1, 0);

      if (!this.logic.advance(this.time, 5e6)) {
        throw new SimulationError(tr('The digital part oscillates too fast for this step. Increase the delay of the gates in the loop.'));
      }

      if (jump) {
        this.discontinuity();
      } else if (error < 0.12) {
        this.calm += 1;

        if (this.calm >= 2 && this.level > 0) {
          this.level -= 1;
          this.calm = 0;
        }
      } else {
        this.calm = 0;
      }

      return;
    }
  }

  /** Backward Euler for two short steps after a jump: it damps the ringing the trapezoidal rule would show. */
  private discontinuity(): void {
    this.restart = 2;
    this.level = Math.max(this.level, RESTART_LEVEL);
    this.calm = 0;
  }

  private shrink(levels: number): void {
    this.rejected += 1;
    this.level += levels;
    this.calm = 0;

    if (this.level > MAX_LEVEL) {
      throw new SimulationError(tr('The simulation did not converge at t = {0} s.', this.time.toExponential(3)));
    }
  }

  runUntil(t: number, observe?: (sim: Simulator) => void): void {
    while (this.time < t) {
      this.step();
      observe?.(this);
    }
  }

  voltage(node: number): number {
    if (this.net.hasGround && node === 0) {
      return 0;
    }

    if (this.hasAnalog && this.isAnalogNode(node)) {
      return this.ctx.x[node];
    }

    const l = this.logic.read(node);

    return l === L1 ? this.vdd : l === L0 ? 0 : l === LX ? this.vdd / 2 : 0;
  }

  private analogNodes: Uint8Array | null = null;

  isAnalogNode(node: number): boolean {
    if (!this.analogNodes) {
      this.analogNodes = new Uint8Array(this.net.nodeCount);

      for (const e of this.elements) {
        for (const n of e.part.nodes) {
          this.analogNodes[n] = 1;
        }
      }
    }

    return this.analogNodes[node] === 1;
  }

  currents(out = new Float64Array(this.pinCount)): Float64Array {
    out.fill(0);

    for (const e of this.elements) {
      e.currents(this.ctx, out, this.pinOffset.get(e.id) ?? 0);
    }

    return out;
  }

  current(id: string, pin = 0): number {
    return this.currents()[this.pinOffset.get(id)! + pin];
  }

  visual(id: string): number {
    const e = this.byId.get(id);

    return e ? e.visual(this.ctx) : 0;
  }

  /** Strain, wear and failure of a part; null when damage is off or the part has no limits. */
  health(id: string): Rated | null {
    const e = this.byId.get(id);

    return e instanceof Rated ? e : null;
  }

  repair(id: string): void {
    const e = this.byId.get(id);

    if (e instanceof Rated) {
      e.repair();
      this.discontinuity();
    }
  }

  probe(p: Probe, currents: () => Float64Array): number {
    if (p.kind === 'node') {
      return this.voltage(p.node);
    }

    if (p.kind === 'voltage') {
      return this.voltage(p.a) - this.voltage(p.b);
    }

    return currents()[this.pinOffset.get(p.part)! + p.pin];
  }

  update(id: string, props: Props): void {
    const e = this.byId.get(id);

    if (e) {
      e.update(props);
      this.discontinuity();
    } else {
      this.logic.update(id, props);
    }
  }

  /** Charge, flux, flip-flops: what an edit of the drawing should not erase. */
  exportState(): Map<string, { type: string; state: Float64Array }> {
    const out = new Map<string, { type: string; state: Float64Array }>();

    for (const e of this.byId.values()) {
      out.set(e.id, { type: e.part.type, state: e.state.slice() });
    }

    for (const d of this.logic.parts) {
      out.set(d.part.id, { type: d.part.type, state: d.mem.slice() });
    }

    return out;
  }

  importState(saved: Map<string, { type: string; state: Float64Array }>): void {
    for (const part of this.net.parts as NetPart[]) {
      const s = saved.get(part.id);
      const target = this.byId.get(part.id)?.state ?? this.logic.byId.get(part.id)?.mem;

      if (s && target && s.type === part.type && s.state.length === target.length && part.type !== 'rom256') {
        target.set(s.state);
      }
    }

    for (const d of this.logic.parts) {
      d.def.eval(d, this.logic);
    }

    this.elements.forEach((e) => {
      e.dirty = true;
    });
  }

  /** Small-signal matrix G at the operating point, for the AC analysis. */
  smallSignal(): { n: number; entries: [number, number, number][]; imag: (w: number) => [number, number, number][]; source: Float64Array } {
    this.operatingPoint();
    const { A, n } = this.ctx;
    const entries: [number, number, number][] = [];
    A.forEach((r, c, slot) => entries.push([r, c, A.values[slot]]));
    const source = new Float64Array(n + 1);
    this.elements.forEach((e) => e.acSource(this.ctx, source));

    return {
      n,
      entries,
      source,
      imag: (w) => {
        const list: [number, number, number][] = [];

        for (const e of this.elements) {
          e.stampAc(this.ctx, w, (r, c, v) => {
            if (r < n && c < n) {
              list.push([r, c, v]);
            }
          });
        }

        return list;
      },
    };
  }
}
