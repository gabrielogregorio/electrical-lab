import { tr } from '../i18n';
import { ANALOG, GMIN, addG, put, reserveG, Element, type Ctx, type Step } from './analog';
import { Rated, type Pace } from './damage';
import { AMP_TOLERANCE } from './numerics';
import { RATINGS } from './ratings';
import './special';
import { DIGITAL, DigitalSim, L0, L1, LX, LZ, type Level } from './digital';
import { SingularMatrixError, SparseSystem } from './sparse';
import { SimulationError, num, type Netlist, type NetPart, type Probe, type Props } from './types';

export interface SimOptions {
  /** Maximum time step in seconds; 0 picks one from the sources. */
  maxStep?: number;
  logicVoltage?: number;
  damage?: boolean;
}

const MAX_NEWTON = 60;
const REL = 1e-4;
const V_ABS = 1e-6;
const MAX_LEVEL = 30;
const RESTART_LEVEL = 9;
const R_OUT = 25;
const INPUT_SIEMENS = 1e-9;
/** CMOS thresholds, as a share of the supply. */
const READS_HIGH = 0.7;
const READS_LOW = 0.3;
const LOGIC_VOLTS = 5;

/** s */
const LONGEST_STEP = 1e-3;
const STEPS_PER_CYCLE = 60;
const SHORTEST_STEP = 1e-15;
const SHORTEST_LANDING = 1e-18;
/** A step that ends this close to an edge lands on it. */
const LANDING_SLACK = 1e-4;
/** Halvings the error estimate and a threshold crossing may ask for. */
const ERROR_LEVELS = 22;
const CROSSING_LEVELS = 10;
/** Error, relative to the tolerance, that cuts the step by four, and the one that lets it grow. */
const HOPELESS_ERROR = 30;
const CALM_ERROR = 0.12;

const SETTLING_ROUNDS = 50;
const SETTLING_TIME = 1e-5;
const EVENT_LIMIT = 1e6;
const EVENTS_PER_STEP = 20000;

/** Joins a logic net to the analog matrix: outputs become a 25 Ω source, inputs become a comparator with hysteresis. */
class Bridge extends Element {
  private slots!: ReturnType<typeof reserveG>;
  private conductance = INPUT_SIEMENS;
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

  reserve(context: Ctx): void {
    this.slots = reserveG(context.A, this.pins[0], context.n);
  }

  /** Copies the logic level to the analog side. Returns true when something changed. */
  pull(): boolean {
    const reading = this.logic.driven[this.net];
    const conductance = reading === LZ ? INPUT_SIEMENS : 1 / R_OUT;
    const level = reading === L1 ? this.vdd : reading === LX ? this.vdd / 2 : 0;
    const changed = conductance !== this.conductance || (level !== this.level && reading !== LZ);

    if (conductance !== this.conductance) {
      this.conductance = conductance;
      this.dirty = true;
    }

    this.level = reading === LZ ? 0 : level;

    return changed;
  }

  stampMatrix(context: Ctx): void {
    addG(context.A, this.slots, this.conductance + INPUT_SIEMENS);
  }

  stampRhs(context: Ctx): void {
    context.rhs[this.pins[0]] += this.conductance * this.level;
  }

  private read(context: Ctx): Level {
    const voltage = context.x[this.pins[0]];

    return voltage > READS_HIGH * this.vdd ? L1 : voltage < READS_LOW * this.vdd ? L0 : this.adc;
  }

  crossing(context: Ctx): boolean {
    return this.read(context) !== this.adc;
  }

  accept(context: Ctx): boolean {
    const value = this.read(context);

    if (value !== this.adc) {
      this.adc = value;
      this.logic.setExternal(this.net, value);
    }

    return false;
  }

  currents(context: Ctx, out: Float64Array): void {
    if (this.driverPin >= 0) {
      out[this.driverPin] = (context.x[this.pins[0]] - this.level) * this.conductance;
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
    this.vdd = options.logicVoltage || LOGIC_VOLTS;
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
        const element = options.damage && RATINGS[part.type] ? new Rated(plain, this.pace) : plain;
        this.elements.push(element);
        this.byId.set(part.id, element);
        part.nodes.forEach((node) => {
          analogNet[node] = 1;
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
    let count = nNodes;

    for (const element of this.elements) {
      element.br = count;
      count += element.branches;
    }

    // Ground and logic-only nets keep their index but are pinned with a trivial equation.
    for (const element of this.elements) {
      element.pins = element.part.nodes.map((node) => (net.hasGround && node === 0 ? count : node));
    }

    const matrix = new SparseSystem(count);
    this.ctx = { A: matrix, n: count, x: new Float64Array(count + 1), rhs: new Float64Array(count + 1), converged: true, iteration: 0 };
    this.next = new Float64Array(count + 1);
    this.xOld = new Float64Array(count + 1);
    this.baseRhs = new Float64Array(count + 1);

    for (let index = 0; index < count; index += 1) {
      this.gminSlots.push(matrix.reserve(index, index));
    }

    for (const element of this.elements) {
      element.reserve(this.ctx);
      this.hasNonlinear ||= element.nonlinear;
    }

    this.references = this.findReferences(analogNet);
    this.refSlots = this.references.map((reference) => matrix.reserve(reference, reference));
    matrix.finalize();
    this.base = new Float64Array(matrix.values.length);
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

    for (const gate of this.logic.parts) {
      const ni = gate.inputs.length;
      const at = this.pinOffset.get(gate.part.id)!;
      gate.part.nodes.forEach((node, index) => {
        if (!analogNet[node]) {
          return;
        }

        if (!touched.has(node)) {
          touched.add(node);
          this.logic.setBridged(node, L0);
          const otherBridge = new Bridge(node, this.logic, this.vdd);
          this.bridges.push(otherBridge);
          this.elements.push(otherBridge);
        }

        const bridge = this.bridges.find((otherBridge) => otherBridge.net === node)!;

        if (index >= ni && bridge.driverPin < 0) {
          bridge.driverPin = at + index;
        }
      });
    }
  }

  /** One node per island without a path to ground gets a tie to it. The tie carries no current, so it changes nothing. */
  private findReferences(analogNet: Uint8Array): number[] {
    const nodeCount = this.net.nodeCount;
    const parent = Array.from({ length: nodeCount + 1 }, (_, index) => index);
    const find = (node: number): number => {
      while (parent[node] !== node) {
        parent[node] = parent[parent[node]];
        node = parent[node];
      }

      return node;
    };

    if (this.net.hasGround) {
      parent[0] = nodeCount;
    }

    for (const element of this.elements) {
      for (const group of element.groups()) {
        const nodes = group.map((pin) => (pin === null ? nodeCount : element.part.nodes[pin]));

        for (const node of nodes) {
          parent[find(node)] = find(nodes[0]);
        }
      }
    }

    const chosen = new Map<number, number>();

    // The negative pole of a source is the natural zero of an island.
    for (const element of this.elements) {
      if (/^(battery|vdc|vac|function)$/.test(element.part.type)) {
        const node = element.part.nodes[1];

        if (find(node) !== find(nodeCount) && !chosen.has(find(node))) {
          chosen.set(find(node), node);
        }
      }
    }

    for (let index = 0; index < nodeCount; index += 1) {
      if ((!analogNet[index] || find(index) !== find(nodeCount)) && !(this.net.hasGround && index === 0) && !chosen.has(find(index))) {
        chosen.set(find(index), index);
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
    if (this.pickStep() === LONGEST_STEP && !this.elements.some((element) => element.frequency() > 0)) {
      this.naturalStep = Math.max(ceiling, LONGEST_STEP);
      this.hMax = this.naturalStep;
      this.baseKey = '';
    }
  }

  private pickStep(): number {
    let highest = 0;

    for (const element of this.elements) {
      highest = Math.max(highest, element.frequency());
    }

    if (this.bridges.length > 0) {
      for (const gate of this.logic.parts) {
        if (gate.part.type === 'clock') {
          highest = Math.max(highest, num(gate.props, 'freq', 1));
        }
      }
    }

    return highest > 0 ? Math.min(1 / (STEPS_PER_CYCLE * highest), LONGEST_STEP) : LONGEST_STEP;
  }

  private buildBase(step: Step): void {
    const { A: matrix } = this.ctx;
    matrix.values.fill(0);

    for (const slot of this.gminSlots.slice(0, this.net.nodeCount)) {
      put(matrix, slot, GMIN);
    }

    for (const slot of this.refSlots) {
      put(matrix, slot, 1);
    }

    for (const element of this.elements) {
      element.stampMatrix(this.ctx, step);
      element.dirty = false;
    }

    this.base.set(matrix.values);
  }

  private describe(unknown: number): SimulationError {
    const owner = this.elements.find((element) => element.branches > 0 && unknown >= element.br && unknown < element.br + element.branches);

    if (owner) {
      return new SimulationError(tr('{0} is shorted or in parallel with another ideal source. Put a resistance in series.', owner.id), owner.id);
    }

    const at = this.elements.find((element) => element.part.nodes.includes(unknown));

    return new SimulationError(tr('Short circuit or loop of ideal sources. Check the connections.'), at?.id);
  }

  /** Solves one step into ctx.x. Returns false when Newton does not converge. */
  private solve(step: Step): boolean {
    const context = this.ctx;
    const key = `${step.mode}|${step.dt}|${step.trap}`;
    let rebuilt = false;

    if (key !== this.baseKey || this.elements.some((element) => element.dirty)) {
      this.buildBase(step);
      this.baseKey = key;
      this.factored = false;
      rebuilt = true;
    }

    context.rhs.fill(0);

    for (const element of this.elements) {
      element.stampRhs(context, step);
    }

    try {
      if (!this.hasNonlinear) {
        if (!this.factored) {
          if (!rebuilt) {
            context.A.values.set(this.base);
          }

          context.A.factor();
          this.factored = true;
        }

        context.A.solve(context.rhs, context.x);
        context.x[context.n] = 0;

        return context.x.every(Number.isFinite);
      }

      this.baseRhs.set(context.rhs);

      for (let inner = 0; inner < MAX_NEWTON; inner += 1) {
        this.newton += 1;
        context.iteration = inner;
        context.converged = true;
        context.A.values.set(this.base);
        context.rhs.set(this.baseRhs);

        for (const element of this.elements) {
          if (element.nonlinear) {
            element.stampNonlinear(context, step);
          }
        }

        context.A.factor();
        context.A.solve(context.rhs, this.next);
        this.next[context.n] = 0;

        for (let index = 0; index < context.n; index += 1) {
          const change = Math.abs(this.next[index] - context.x[index]);

          if (!(change <= REL * Math.max(Math.abs(this.next[index]), Math.abs(context.x[index])) + (index < this.net.nodeCount ? V_ABS : AMP_TOLERANCE))) {
            context.converged = false;

            if (!Number.isFinite(this.next[index])) {
              return false;
            }
          }
        }

        context.x.set(this.next);

        if (context.converged && inner > 0) {
          return true;
        }
      }

      return false;
    } catch (error) {
      this.baseKey = '';

      if (error instanceof SingularMatrixError) {
        throw this.describe(error.unknown);
      }

      throw error;
    }
  }

  /** DC operating point: capacitors open, inductors shorted, logic settled. */
  operatingPoint(): void {
    for (let round = 0; round < SETTLING_ROUNDS; round += 1) {
      this.logic.advance(this.logic.time + SETTLING_TIME, EVENT_LIMIT);
      this.bridges.forEach((bridge) => bridge.pull());

      if (!this.solve({ t: 0, dt: 1, mode: 'dc', trap: false })) {
        throw new SimulationError(tr('The operating point did not converge.'));
      }

      const events = this.logic.events;
      const moved = this.elements.map((element) => (element instanceof Bridge || element.part.type === 'timer555' ? element.accept(this.ctx, { t: 0, dt: 1, mode: 'dc', trap: false }) : false));

      if (!moved.includes(true) && this.logic.nextEvent > this.logic.time + SETTLING_TIME && events === this.logic.events) {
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
    this.elements.forEach((element) => element.accept(this.ctx, { t: 0, dt: 1, mode: 'dc', trap: false }));

    if (Number.isFinite(this.logic.nextEvent)) {
      this.time = this.logic.time;
    } else {
      this.logic.time = this.time;
    }

    this.discontinuity();
  }

  step(): void {
    if (!this.hasAnalog) {
      const target = this.time + this.hMax;
      this.time = this.logic.advance(target, EVENTS_PER_STEP) ? target : this.logic.time;
      this.steps += 1;

      return;
    }

    const context = this.ctx;

    for (const bridge of this.bridges) {
      if (bridge.pull()) {
        this.discontinuity();
      }
    }

    let edge = Infinity;

    for (const element of this.elements) {
      edge = Math.min(edge, element.nextBreakpoint(this.time));
    }

    this.xOld.set(context.x);

    for (;;) {
      let dt = this.hMax / 2 ** this.level;
      const landing = this.time + dt * (1 + LANDING_SLACK) >= edge;

      if (landing) {
        dt = Math.max(edge - this.time, SHORTEST_LANDING);
      }

      const step: Step = { t: landing ? edge : this.time + dt, dt, mode: 'tran', trap: this.restart === 0 };

      if (!this.solve(step)) {
        context.x.set(this.xOld);
        this.shrink(2);
        continue;
      }

      let error = 0;

      for (const element of this.elements) {
        error = Math.max(error, element.error(context, step, this.prevDt || dt));
      }

      if (error > 1 && this.level < ERROR_LEVELS && dt > SHORTEST_STEP) {
        context.x.set(this.xOld);
        this.shrink(error > HOPELESS_ERROR ? 2 : 1);
        continue;
      }

      if (this.level < CROSSING_LEVELS && !landing && this.elements.some((element) => element.crossing(context, step))) {
        context.x.set(this.xOld);
        this.shrink(2);
        continue;
      }

      let jump = false;

      for (const element of this.elements) {
        jump = element.accept(context, step) || jump;
      }

      this.time = step.t;
      this.steps += 1;
      this.prevDt = dt;
      this.restart = Math.max(this.restart - 1, 0);

      if (!this.logic.advance(this.time, 5 * EVENT_LIMIT)) {
        throw new SimulationError(tr('The digital part oscillates too fast for this step. Increase the delay of the gates in the loop.'));
      }

      if (jump) {
        this.discontinuity();
      } else if (error < CALM_ERROR) {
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

  runUntil(end: number, observe?: (sim: Simulator) => void): void {
    while (this.time < end) {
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

    const level = this.logic.read(node);

    return level === L1 ? this.vdd : level === L0 ? 0 : level === LX ? this.vdd / 2 : 0;
  }

  private analogNodes: Uint8Array | null = null;

  isAnalogNode(node: number): boolean {
    if (!this.analogNodes) {
      this.analogNodes = new Uint8Array(this.net.nodeCount);

      for (const element of this.elements) {
        for (const count of element.part.nodes) {
          this.analogNodes[count] = 1;
        }
      }
    }

    return this.analogNodes[node] === 1;
  }

  currents(out = new Float64Array(this.pinCount)): Float64Array {
    out.fill(0);

    for (const element of this.elements) {
      element.currents(this.ctx, out, this.pinOffset.get(element.id) ?? 0);
    }

    return out;
  }

  current(id: string, pin = 0): number {
    return this.currents()[this.pinOffset.get(id)! + pin];
  }

  visual(id: string): number {
    const element = this.byId.get(id);

    return element ? element.visual(this.ctx) : 0;
  }

  health(id: string): Rated | null {
    const element = this.byId.get(id);

    return element instanceof Rated ? element : null;
  }

  repair(id: string): void {
    const element = this.byId.get(id);

    if (element instanceof Rated) {
      element.repair();
      this.discontinuity();
    }
  }

  probe(otherProbe: Probe, currents: () => Float64Array): number {
    if (otherProbe.kind === 'node') {
      return this.voltage(otherProbe.node);
    }

    if (otherProbe.kind === 'voltage') {
      return this.voltage(otherProbe.a) - this.voltage(otherProbe.b);
    }

    return currents()[this.pinOffset.get(otherProbe.part)! + otherProbe.pin];
  }

  update(id: string, props: Props): void {
    const element = this.byId.get(id);

    if (element) {
      element.update(props);
      this.discontinuity();
    } else {
      this.logic.update(id, props);
    }
  }

  /** Charge, flux, flip-flops: what an edit of the drawing should not erase. */
  exportState(): Map<string, { type: string; state: Float64Array }> {
    const out = new Map<string, { type: string; state: Float64Array }>();

    for (const element of this.byId.values()) {
      out.set(element.id, { type: element.part.type, state: element.state.slice() });
    }

    for (const gate of this.logic.parts) {
      out.set(gate.part.id, { type: gate.part.type, state: gate.mem.slice() });
    }

    return out;
  }

  importState(saved: Map<string, { type: string; state: Float64Array }>): void {
    for (const part of this.net.parts as NetPart[]) {
      const kept = saved.get(part.id);
      const target = this.byId.get(part.id)?.state ?? this.logic.byId.get(part.id)?.mem;

      if (kept && target && kept.type === part.type && kept.state.length === target.length && part.type !== 'rom256') {
        target.set(kept.state);
      }
    }

    for (const gate of this.logic.parts) {
      gate.def.eval(gate, this.logic);
    }

    this.elements.forEach((element) => {
      element.dirty = true;
    });
  }

  /** Small-signal matrix G at the operating point, for the AC analysis. */
  smallSignal(): { n: number; entries: [number, number, number][]; imag: (omega: number) => [number, number, number][]; source: Float64Array } {
    this.operatingPoint();
    const { A: matrix, n: size } = this.ctx;
    const entries: [number, number, number][] = [];
    matrix.forEach((row, index, slot) => entries.push([row, index, matrix.values[slot]]));
    const source = new Float64Array(size + 1);
    this.elements.forEach((element) => element.acSource(this.ctx, source));

    return {
      n: size,
      entries,
      source,
      imag: (omega) => {
        const list: [number, number, number][] = [];

        for (const element of this.elements) {
          element.stampAc(this.ctx, omega, (row, column, value) => {
            if (row < size && column < size) {
              list.push([row, column, value]);
            }
          });
        }

        return list;
      },
    };
  }
}
