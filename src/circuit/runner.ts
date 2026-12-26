import { Simulator } from '../engine/simulator';
import { SimulationError, type Netlist, type Probe, type Props } from '../engine/types';

export interface LoadMessage {
  net: Netlist;
  probes: Probe[];
  maxStep: number;
  logicVoltage: number;
  speed: number;
  window: number;
  /** Carries charge and flip-flops over from the circuit that was running. */
  keep: boolean;
  /** Starts from the DC operating point. */
  steady?: boolean;
  damage?: boolean;
  screenHeat?: boolean;
  /** Hours of use per second on the screen. */
  aging?: number;
}

export interface Frame {
  time: number;
  voltages: Float64Array;
  levels: Uint8Array;
  currents: Float64Array;
  visuals: Float64Array;
  /** Per probe: triples of time, minimum, maximum. */
  scopes: { id: string; samples: number[] }[];
  /** Simulated seconds per real second actually reached. */
  rate: number;
  steps: number;
  unknowns: number;
  /** Per part, only when parts can burn: strain, wear, failure code and the reading that caused it. */
  health: Float32Array | null;
}

export type ToRunner =
  | { type: 'load'; load: LoadMessage }
  | { type: 'run'; on: boolean }
  | { type: 'speed'; speed: number }
  | { type: 'window'; window: number }
  | { type: 'prop'; id: string; props: Props }
  | { type: 'pace'; screenHeat: boolean; aging: number }
  | { type: 'repair'; id?: string }
  | { type: 'step' }
  | { type: 'reset' };

export type FromRunner = { type: 'frame'; frame: Frame } | { type: 'error'; message: string; part?: string };

const BUCKETS = 500;

interface Trace {
  probe: Probe;
  start: number;
  min: number;
  max: number;
  out: number[];
}

/** Runs the simulator against the wall clock in small slices. Has no dependency on Worker, so it can be tested directly. */
/** An open contact is a resistor of 10^12 Ω for the solver. What passes through it is arithmetic, not current. */
const FLOOR_AMPS = 2e-11;
const FLOOR_VOLTS = 1e-7;

function clean(list: Float64Array, floor: number): Float64Array {
  for (let k = 0; k < list.length; k += 1) {
    if (Math.abs(list[k]) < floor) {
      list[k] = 0;
    }
  }

  return list;
}

export class Runner {
  sim: Simulator | null = null;
  running = true;
  private load: LoadMessage | null = null;
  private traces: Trace[] = [];
  private debt = 0;
  private rate = 0;

  constructor(private clock: () => number = () => performance.now()) {}

  handle(m: ToRunner): FromRunner[] {
    try {
      if (m.type === 'load') {
        const before = m.load.keep ? this.sim : null;
        this.sim = null;
        this.load = m.load;
        const sim = new Simulator(m.load.net, m.load);

        if (before) {
          sim.importState(before.exportState());
          sim.time = before.time;
          sim.logic.time = before.logic.time;
        } else if (m.load.steady) {
          sim.settle();
        }

        this.sim = sim;
        this.setPace();
        this.startTraces();
        sim.step();

        return [this.frame()];
      }

      if (m.type === 'run') {
        this.running = m.on;
      } else if (m.type === 'speed' && this.load) {
        this.load.speed = m.speed;
        this.debt = 0;
        this.setPace();
        this.startTraces();
      } else if (m.type === 'pace' && this.load) {
        this.load.screenHeat = m.screenHeat;
        this.load.aging = m.aging;
        this.setPace();
      } else if (m.type === 'repair' && this.sim) {
        for (const p of this.sim.net.parts) {
          if (m.id === undefined || p.id === m.id) {
            this.sim.repair(p.id);
          }
        }

        return [this.frame()];
      } else if (m.type === 'window' && this.load) {
        this.load.window = m.window;
        this.startTraces();
      } else if (m.type === 'prop' && this.sim) {
        const part = this.sim.net.parts.find((p) => p.id === m.id);

        if (part) {
          part.props = m.props;
          this.sim.update(m.id, m.props);
        }
      } else if (m.type === 'step' && this.sim) {
        this.advance();

        return [this.frame()];
      } else if (m.type === 'reset' && this.load) {
        return this.handle({ type: 'load', load: { ...this.load, keep: false } });
      }

      return [];
    } catch (e) {
      return [this.fail(e)];
    }
  }

  /** At 2 ms of circuit per second nobody would live to see a resistor heat up, so heat may follow the wall clock. */
  private setPace(): void {
    const { screenHeat, aging, speed } = this.load!;

    if (this.sim) {
      this.sim.pace.heat = screenHeat ? 1 / speed : 1;
      this.sim.pace.age = (aging ?? 0) / speed;

      if (!this.load!.maxStep) {
        this.sim.stride(Math.min(speed / 240, 1));
      }
    }
  }

  private fail(e: unknown): FromRunner {
    this.sim = null;

    return { type: 'error', message: e instanceof Error ? e.message : String(e), part: e instanceof SimulationError ? e.partId : undefined };
  }

  private startTraces(): void {
    const width = this.load!.window / BUCKETS;

    // Smooth curves are only worth the extra steps while the circuit is cheap to solve.
    if (this.sim && this.load!.probes.length > 0 && this.sim.size < 400) {
      this.sim.limitStep(width * 2);
    }

    this.traces = this.load!.probes.map((probe) => ({ probe, start: Math.floor((this.sim?.time ?? 0) / width) * width, min: Infinity, max: -Infinity, out: [] }));
  }

  private advance(): void {
    const sim = this.sim!;
    sim.step();

    if (this.traces.length === 0) {
      return;
    }

    let cached: Float64Array | null = null;
    const currents = (): Float64Array => {
      cached ??= sim.currents();

      return cached;
    };
    const width = this.load!.window / BUCKETS;

    for (const t of this.traces) {
      if (sim.time >= t.start + width) {
        if (t.max >= t.min) {
          t.out.push(t.start + width / 2, t.min, t.max);
        }

        t.start = Math.floor(sim.time / width) * width;
        t.min = Infinity;
        t.max = -Infinity;
      }

      const raw = sim.probe(t.probe, currents);
      const v = Math.abs(raw) < (t.probe.kind === 'current' ? 10 * FLOOR_AMPS : FLOOR_VOLTS) ? 0 : raw;
      t.min = Math.min(t.min, v);
      t.max = Math.max(t.max, v);
    }
  }

  /** Advances `elapsed` real seconds, spending at most `budget` milliseconds of processing. */
  tick(elapsed: number, budget = 12): FromRunner[] {
    if (!this.sim || !this.running) {
      return [];
    }

    try {
      const wanted = elapsed * this.load!.speed;
      this.debt += wanted;
      const begin = this.sim.time;
      const limit = this.clock() + budget;

      while (this.debt > 0) {
        const t = this.sim.time;
        this.advance();
        this.debt -= this.sim.time - t;

        if (this.clock() > limit) {
          // Too heavy for real time: drop the backlog and just run slower.
          this.debt = Math.min(this.debt, 0);
          break;
        }
      }

      const reached = (this.sim.time - begin) / Math.max(elapsed, 1e-6);
      this.rate = this.rate * 0.9 + reached * 0.1;

      return [this.frame()];
    } catch (e) {
      return [this.fail(e)];
    }
  }

  private health(sim: Simulator): Float32Array {
    const out = new Float32Array(sim.net.parts.length * 4);
    sim.net.parts.forEach((p, k) => {
      const h = sim.health(p.id);

      if (h) {
        out.set([h.strain, h.wear, h.failure, h.reading], k * 4);
      }
    });

    return out;
  }

  private frame(): FromRunner {
    const sim = this.sim!;
    const n = sim.net.nodeCount;
    const voltages = clean(Float64Array.from({ length: n }, (_, k) => sim.voltage(k)), FLOOR_VOLTS);
    const top = voltages.reduce((m, v) => Math.max(m, Math.abs(v)), 1);
    const visuals = Float64Array.from(sim.net.parts, (p) => {
      const v = sim.visual(p.id);

      return (p.type === 'ammeter' && Math.abs(v) < FLOOR_AMPS * top) || (p.type === 'voltmeter' && Math.abs(v) < FLOOR_VOLTS) ? 0 : v;
    });
    const scopes = this.traces.map((t) => {
      const samples = t.out;
      t.out = [];

      return { id: t.probe.id, samples };
    });

    return {
      type: 'frame',
      frame: {
        time: sim.time,
        voltages,
        levels: sim.logic.net.slice(),
        currents: clean(sim.currents(), FLOOR_AMPS * top),
        visuals,
        scopes,
        rate: this.rate,
        steps: sim.steps,
        unknowns: sim.matrixInfo.unknowns,
        health: this.load?.damage ? this.health(sim) : null,
      },
    };
  }
}
