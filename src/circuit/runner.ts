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
  for (let index = 0; index < list.length; index += 1) {
    if (Math.abs(list[index]) < floor) {
      list[index] = 0;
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

  handle(message: ToRunner): FromRunner[] {
    try {
      if (message.type === 'load') {
        const before = message.load.keep ? this.sim : null;
        this.sim = null;
        this.load = message.load;
        const sim = new Simulator(message.load.net, message.load);

        if (before) {
          sim.importState(before.exportState());
          sim.time = before.time;
          sim.logic.time = before.logic.time;
        } else if (message.load.steady) {
          sim.settle();
        }

        this.sim = sim;
        this.setPace();
        this.startTraces();
        sim.step();

        return [this.frame()];
      }

      if (message.type === 'run') {
        this.running = message.on;
      } else if (message.type === 'speed' && this.load) {
        this.load.speed = message.speed;
        this.debt = 0;
        this.setPace();
        this.startTraces();
      } else if (message.type === 'pace' && this.load) {
        this.load.screenHeat = message.screenHeat;
        this.load.aging = message.aging;
        this.setPace();
      } else if (message.type === 'repair' && this.sim) {
        for (const part of this.sim.net.parts) {
          if (message.id === undefined || part.id === message.id) {
            this.sim.repair(part.id);
          }
        }

        return [this.frame()];
      } else if (message.type === 'window' && this.load) {
        this.load.window = message.window;
        this.startTraces();
      } else if (message.type === 'prop' && this.sim) {
        const part = this.sim.net.parts.find((otherPart) => otherPart.id === message.id);

        if (part) {
          part.props = message.props;
          this.sim.update(message.id, message.props);
        }
      } else if (message.type === 'step' && this.sim) {
        this.advance();

        return [this.frame()];
      } else if (message.type === 'reset' && this.load) {
        return this.handle({ type: 'load', load: { ...this.load, keep: false } });
      }

      return [];
    } catch (error) {
      return [this.fail(error)];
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

  private fail(error: unknown): FromRunner {
    this.sim = null;

    return { type: 'error', message: error instanceof Error ? error.message : String(error), part: error instanceof SimulationError ? error.partId : undefined };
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

    for (const trace of this.traces) {
      if (sim.time >= trace.start + width) {
        if (trace.max >= trace.min) {
          trace.out.push(trace.start + width / 2, trace.min, trace.max);
        }

        trace.start = Math.floor(sim.time / width) * width;
        trace.min = Infinity;
        trace.max = -Infinity;
      }

      const raw = sim.probe(trace.probe, currents);
      const value = Math.abs(raw) < (trace.probe.kind === 'current' ? 10 * FLOOR_AMPS : FLOOR_VOLTS) ? 0 : raw;
      trace.min = Math.min(trace.min, value);
      trace.max = Math.max(trace.max, value);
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
        const time = this.sim.time;
        this.advance();
        this.debt -= this.sim.time - time;

        if (this.clock() > limit) {
          // Too heavy for real time: drop the backlog and just run slower.
          this.debt = Math.min(this.debt, 0);
          break;
        }
      }

      const reached = (this.sim.time - begin) / Math.max(elapsed, 1e-6);
      this.rate = this.rate * 0.9 + reached * 0.1;

      return [this.frame()];
    } catch (error) {
      return [this.fail(error)];
    }
  }

  private static health(sim: Simulator): Float32Array {
    const out = new Float32Array(sim.net.parts.length * 4);
    sim.net.parts.forEach((part, index) => {
      const rated = sim.health(part.id);

      if (rated) {
        out.set([rated.strain, rated.wear, rated.failure, rated.reading], index * 4);
      }
    });

    return out;
  }

  private frame(): FromRunner {
    const sim = this.sim!;
    const nodeCount = sim.net.nodeCount;
    const voltages = clean(Float64Array.from({ length: nodeCount }, (_, index) => sim.voltage(index)), FLOOR_VOLTS);
    const top = voltages.reduce((total, value) => Math.max(total, Math.abs(value)), 1);
    const visuals = Float64Array.from(sim.net.parts, (part) => {
      const value = sim.visual(part.id);

      return (part.type === 'ammeter' && Math.abs(value) < FLOOR_AMPS * top) || (part.type === 'voltmeter' && Math.abs(value) < FLOOR_VOLTS) ? 0 : value;
    });
    const scopes = this.traces.map((trace) => {
      const samples = trace.out;
      trace.out = [];

      return { id: trace.probe.id, samples };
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
        health: this.load?.damage ? Runner.health(sim) : null,
      },
    };
  }
}
