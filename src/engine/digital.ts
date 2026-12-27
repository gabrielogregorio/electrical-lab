import { bool, num, type NetPart, type Props } from './types';

/**
 * Event-driven logic simulator with four values and inertial delay (Ulrich, 1969; Breuer & Friedman, 1976).
 * Only what changes is evaluated, so the cost follows the activity and not the size of the circuit.
 */
export const L0 = 0;
export const L1 = 1;
export const LX = 2;
export const LZ = 3;
export type Level = 0 | 1 | 2 | 3;

const NANOSECONDS = 1e-9;
const LEAST_DELAY = 0.001;
const MOST_GATE_INPUTS = 8;
/** Hz */
const SLOWEST_CLOCK = 1e-6;
const PERCENT = 100;
const SHORTEST_DUTY = 0.01;
const BYTE = 0xff;
const ROM_BYTES = 256;
const NIBBLE_VALUES = 16;

const delayOf = (props: Props): number => Math.max(num(props, 'delay', 10), LEAST_DELAY) * NANOSECONDS;
const modulusOf = (props: Props): number => Math.min(Math.max(Math.round(num(props, 'mod', NIBBLE_VALUES)), 2), NIBBLE_VALUES);

export interface DigitalDef {
  inputs: (props: Props) => number;
  outputs: (props: Props) => number;
  memory?: (props: Props) => number;
  init?: (otherGate: DigitalPart) => void;
  eval: (otherGate: DigitalPart, sim: DigitalSim) => void;
  wake?: (otherGate: DigitalPart, sim: DigitalSim) => void;
}

export class DigitalPart {
  props: Props;
  inputs: number[];
  outputs: number[] = [];
  mem: Float64Array;
  delay = 10 * NANOSECONDS;

  constructor(readonly part: NetPart, readonly def: DigitalDef, readonly sim: DigitalSim) {
    this.props = part.props;
    const ni = def.inputs(this.props);
    this.inputs = part.nodes.slice(0, ni);
    this.mem = new Float64Array(def.memory ? def.memory(this.props) : 0);
    this.delay = delayOf(this.props);
  }

  in(pin: number): Level {
    const level = this.sim.read(this.inputs[pin]);

    return level === LZ ? LX : level;
  }

  out(pin: number, level: Level): void {
    this.sim.schedule(this.outputs[pin], level, this.delay);
  }

  /** Unsigned number from `count` inputs starting at `from`, least significant first; -1 if any is unknown. */
  word(from: number, count: number): number {
    let word = 0;

    for (let index = 0; index < count; index += 1) {
      const level = this.in(from + index);

      if (level === LX) {
        return -1;
      }

      word += level * 2 ** index;
    }

    return word;
  }

  outWord(from: number, count: number, word: number): void {
    for (let index = 0; index < count; index += 1) {
      this.out(from + index, word < 0 ? LX : ((Math.floor(word / 2 ** index) % 2) as Level));
    }
  }

  /** Rising edge on input i; mem[slot] remembers the previous level. */
  rose(pin: number, slot = 0): boolean {
    const now = this.in(pin);
    const before = this.mem[slot];
    this.mem[slot] = now;

    return before === L0 && now === L1;
  }
}

interface Ev {
  t: number;
  seq: number;
  driver: number;
  value: Level;
  part: number;
}

class EventHeap {
  private entries: Ev[] = [];

  get size(): number {
    return this.entries.length;
  }

  get top(): Ev | undefined {
    return this.entries[0];
  }

  private static less(x: Ev, y: Ev): boolean {
    return x.t < y.t || (x.t === y.t && x.seq < y.seq);
  }

  push(entry: Ev): void {
    const heap = this.entries;
    let length = heap.length;
    heap.push(entry);

    while (length > 0) {
      const up = (length - 1) >> 1;

      if (!EventHeap.less(entry, heap[up])) {
        break;
      }

      heap[length] = heap[up];
      length = up;
    }

    heap[length] = entry;
  }

  pop(): Ev {
    const heap = this.entries;
    const first = heap[0];
    const entry = heap.pop()!;

    if (heap.length > 0) {
      let at = 0;

      for (;;) {
        let child = 2 * at + 1;

        if (child >= heap.length) {
          break;
        }

        if (child + 1 < heap.length && EventHeap.less(heap[child + 1], heap[child])) {
          child += 1;
        }

        if (!EventHeap.less(heap[child], entry)) {
          break;
        }

        heap[at] = heap[child];
        at = child;
      }

      heap[at] = entry;
    }

    return first;
  }
}

export class DigitalSim {
  time = 0;
  parts: DigitalPart[] = [];
  byId = new Map<string, DigitalPart>();
  /** Level seen by inputs. */
  net: Uint8Array;
  /** Level imposed by outputs; differs from `net` only on nets shared with analog parts. */
  driven: Uint8Array;
  private bridged: Uint8Array;
  private drivers: number[][];
  private listeners: number[][];
  private driverNet: number[] = [];
  private driverValue: number[] = [];
  private pendingSeq: number[] = [];
  private pendingValue: number[] = [];
  private heap = new EventHeap();
  private seq = 0;
  private queue: number[] = [];
  private queued: Uint8Array = new Uint8Array(0);
  events = 0;

  constructor(readonly nets: number) {
    this.net = new Uint8Array(nets).fill(LZ);
    this.driven = new Uint8Array(nets).fill(LZ);
    this.bridged = new Uint8Array(nets);
    this.drivers = Array.from({ length: nets }, () => []);
    this.listeners = Array.from({ length: nets }, () => []);
  }

  add(part: NetPart, def: DigitalDef): DigitalPart {
    const otherGate = new DigitalPart(part, def, this);
    const index = this.parts.length;
    this.parts.push(otherGate);
    this.byId.set(part.id, otherGate);
    const ni = def.inputs(part.props);
    const no = def.outputs(part.props);

    for (const net of new Set(otherGate.inputs)) {
      this.listeners[net].push(index);
    }

    for (let inner = 0; inner < no; inner += 1) {
      const node = part.nodes[ni + inner];
      const driver = this.driverNet.length;
      this.driverNet.push(node);
      this.driverValue.push(LZ);
      this.pendingSeq.push(-1);
      this.pendingValue.push(LZ);
      this.drivers[node].push(driver);
      otherGate.outputs.push(driver);
    }

    return otherGate;
  }

  hasDriver(net: number): boolean {
    return this.drivers[net].length > 0;
  }

  setBridged(net: number, level: Level): void {
    this.bridged[net] = 1;
    this.net[net] = level;
  }

  start(): void {
    this.queued = new Uint8Array(this.parts.length);

    for (const otherGate of this.parts) {
      otherGate.def.init?.(otherGate);
    }

    this.parts.forEach((otherGate, index) => {
      otherGate.def.eval(otherGate, this);

      if (otherGate.def.wake) {
        this.wakeAt(index, this.time);
      }
    });
  }

  read(net: number): Level {
    return this.net[net] as Level;
  }

  wakeAt(part: number, time: number): void {
    this.seq += 1;
    this.heap.push({ t: time, seq: this.seq, driver: -1, value: LX, part });
  }

  wakePart(otherGate: DigitalPart, time: number): void {
    this.wakeAt(this.parts.indexOf(otherGate), time);
  }

  schedule(driver: number, value: Level, delay: number): void {
    if (this.pendingSeq[driver] >= 0) {
      if (this.pendingValue[driver] === value) {
        return;
      }

      // Inertial delay: a pulse shorter than the gate delay never comes out.
      this.pendingSeq[driver] = -1;
    }

    if (this.driverValue[driver] === value) {
      return;
    }

    this.seq += 1;
    this.pendingSeq[driver] = this.seq;
    this.pendingValue[driver] = value;
    this.heap.push({ t: this.time + delay, seq: this.seq, driver, value, part: -1 });
  }

  setExternal(net: number, level: Level): void {
    if (this.net[net] !== level) {
      this.net[net] = level;
      this.touch(net);
      this.flush();
    }
  }

  private touch(net: number): void {
    for (const listener of this.listeners[net]) {
      if (!this.queued[listener]) {
        this.queued[listener] = 1;
        this.queue.push(listener);
      }
    }
  }

  private flush(): void {
    const queue = this.queue;
    this.queue = [];

    for (const waiting of queue) {
      this.queued[waiting] = 0;
    }

    for (const waiting of queue) {
      this.parts[waiting].def.eval(this.parts[waiting], this);
    }
  }

  private resolve(net: number): void {
    let level: number = LZ;

    for (const driver of this.drivers[net]) {
      const x = this.driverValue[driver];

      if (x === LZ || x === level) {
        continue;
      }

      level = level === LZ ? x : LX;
    }

    if (this.driven[net] === level) {
      return;
    }

    this.driven[net] = level;

    if (!this.bridged[net]) {
      this.net[net] = level;
      this.touch(net);
    }
  }

  get nextEvent(): number {
    return this.heap.top ? this.heap.top.t : Infinity;
  }

  /** Runs events up to time t. Stops early and returns false when `maxEvents` is reached. */
  advance(time: number, maxEvents = Infinity): boolean {
    let budget = maxEvents;

    while (this.heap.size > 0 && this.heap.top!.t <= time) {
      if (budget <= 0) {
        return false;
      }

      const now = this.heap.top!.t;
      this.time = now;
      const wakes: number[] = [];

      while (this.heap.size > 0 && this.heap.top!.t === now) {
        const entry = this.heap.pop();
        budget -= 1;
        this.events += 1;

        if (entry.driver < 0) {
          wakes.push(entry.part);
          continue;
        }

        if (this.pendingSeq[entry.driver] !== entry.seq) {
          continue;
        }

        this.pendingSeq[entry.driver] = -1;
        this.driverValue[entry.driver] = entry.value;
        this.resolve(this.driverNet[entry.driver]);
      }

      this.flush();

      for (const wake of wakes) {
        this.parts[wake].def.wake!(this.parts[wake], this);
      }
    }

    this.time = Math.max(this.time, time);

    return true;
  }

  update(id: string, props: Props): void {
    const otherGate = this.byId.get(id);

    if (otherGate) {
      otherGate.props = props;
      otherGate.delay = delayOf(props);
      otherGate.def.eval(otherGate, this);
    }
  }
}

const gateInputs = (props: Props): number => Math.min(Math.max(Math.round(num(props, 'inputs', 2)), 2), MOST_GATE_INPUTS);
const not = (level: Level): Level => (level === L0 ? L1 : level === L1 ? L0 : LX);

function and(otherGate: DigitalPart, count: number): Level {
  let result: Level = L1;

  for (let index = 0; index < count; index += 1) {
    const level = otherGate.in(index);

    if (level === L0) {
      return L0;
    }

    if (level !== L1) {
      result = LX;
    }
  }

  return result;
}

function or(otherGate: DigitalPart, count: number): Level {
  let result: Level = L0;

  for (let index = 0; index < count; index += 1) {
    const level = otherGate.in(index);

    if (level === L1) {
      return L1;
    }

    if (level !== L0) {
      result = LX;
    }
  }

  return result;
}

function xor(otherGate: DigitalPart, count: number): Level {
  let result = 0;

  for (let index = 0; index < count; index += 1) {
    const level = otherGate.in(index);

    if (level === LX) {
      return LX;
    }

    result ^= level;
  }

  return result as Level;
}

function gate(evaluate: (part: DigitalPart, inputs: number) => Level, invert: boolean): DigitalDef {
  return {
    inputs: gateInputs,
    outputs: () => 1,
    eval: (otherGate) => {
      const level = evaluate(otherGate, otherGate.inputs.length);
      otherGate.out(0, invert ? not(level) : level);
    },
  };
}

function fixed(inputs: number, outputs: number, memory: number, evaluate: (otherGate: DigitalPart) => void, init?: (otherGate: DigitalPart) => void): DigitalDef {
  return { inputs: () => inputs, outputs: () => outputs, memory: () => memory, eval: evaluate, init };
}

/** Flip-flop skeleton. mem: previous clock, Q. */
function flipFlop(data: number, next: (otherGate: DigitalPart, state: number) => number): DigitalDef {
  return fixed(data + 2, 2, 2, (otherGate) => {
    const rose = otherGate.rose(data);

    if (otherGate.in(data + 1) === L1) {
      otherGate.mem[1] = 0;
    } else if (rose) {
      otherGate.mem[1] = next(otherGate, otherGate.mem[1]);
    }

    const state = otherGate.mem[1] as Level;
    otherGate.out(0, state);
    otherGate.out(1, not(state));
  });
}

/** Segments a..g, bit 0 = a. */
export const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

export function parseMemory(text: string, size: number): number[] {
  const words = text.trim().split(/[\s,;]+/).filter(Boolean).map((word) => parseInt(word, 16) & BYTE);

  return Array.from({ length: size }, (_, index) => (Number.isFinite(words[index]) ? words[index] : 0));
}

export const DIGITAL: Record<string, DigitalDef> = {
  and: gate(and, false),
  nand: gate(and, true),
  or: gate(or, false),
  nor: gate(or, true),
  xor: gate(xor, false),
  xnor: gate(xor, true),
  not: fixed(1, 1, 0, (otherGate) => otherGate.out(0, not(otherGate.in(0)))),
  buffer: fixed(1, 1, 0, (otherGate) => otherGate.out(0, otherGate.in(0))),
  tristate: fixed(2, 1, 0, (otherGate) => otherGate.out(0, otherGate.in(1) === L1 ? otherGate.in(0) : otherGate.in(1) === L0 ? LZ : LX)),
  logicin: {
    inputs: () => 0,
    outputs: () => 1,
    eval: (otherGate) => otherGate.out(0, bool(otherGate.props, 'on') ? L1 : L0),
  },
  clock: {
    inputs: () => 0,
    outputs: () => 1,
    memory: () => 1,
    eval: () => undefined,
    wake: (otherGate, sim) => {
      const frequency = Math.max(num(otherGate.props, 'freq', 1), SLOWEST_CLOCK);
      const duty = Math.min(Math.max(num(otherGate.props, 'duty', 50) / PERCENT, SHORTEST_DUTY), 1 - SHORTEST_DUTY);
      const high = otherGate.mem[0] === 1;
      otherGate.out(0, high ? L1 : L0);
      otherGate.mem[0] = high ? 0 : 1;
      sim.wakePart(otherGate, sim.time + (high ? duty : 1 - duty) / frequency);
    },
  },
  probe: fixed(1, 0, 0, () => undefined),
  dff: flipFlop(1, (otherGate) => otherGate.in(0)),
  tff: flipFlop(1, (otherGate, state) => (otherGate.in(0) === LX ? LX : otherGate.in(0) === L1 ? not(state as Level) : state)),
  jkff: flipFlop(2, (otherGate, state) => {
    const set = otherGate.in(0);
    const reset = otherGate.in(1);

    if (set === LX || reset === LX) {
      return LX;
    }

    return set && reset ? not(state as Level) : set ? 1 : reset ? 0 : state;
  }),
  srlatch: fixed(2, 2, 1, (otherGate) => {
    const set = otherGate.in(0);
    const reset = otherGate.in(1);

    if (set === L1 && reset === L1) {
      otherGate.mem[0] = LX;
    } else if (set === L1) {
      otherGate.mem[0] = 1;
    } else if (reset === L1) {
      otherGate.mem[0] = 0;
    } else if (set === LX || reset === LX) {
      otherGate.mem[0] = LX;
    }

    otherGate.out(0, otherGate.mem[0] as Level);
    otherGate.out(1, not(otherGate.mem[0] as Level));
  }),
  /** CLK, RST, EN → Q0..Q3, carry. */
  counter4: fixed(3, 5, 2, (otherGate) => {
    const rose = otherGate.rose(0);

    if (otherGate.in(1) === L1) {
      otherGate.mem[1] = 0;
    } else if (rose && otherGate.in(2) !== L0) {
      otherGate.mem[1] = (otherGate.mem[1] + 1) % modulusOf(otherGate.props);
    }

    const mod = modulusOf(otherGate.props);
    otherGate.outWord(0, 4, otherGate.mem[1]);
    otherGate.out(4, otherGate.mem[1] === mod - 1 ? L1 : L0);
  }),
  /** DATA, CLK, RST → Q0..Q7. */
  shift8: fixed(3, 8, 2, (otherGate) => {
    const rose = otherGate.rose(1);

    if (otherGate.in(2) === L1) {
      otherGate.mem[1] = 0;
    } else if (rose) {
      otherGate.mem[1] = ((otherGate.mem[1] * 2) & BYTE) | (otherGate.in(0) === L1 ? 1 : 0);
    }

    otherGate.outWord(0, 8, otherGate.mem[1]);
  }),
  /** D0..D7, CLK, EN → Q0..Q7. */
  register8: fixed(10, 8, 2, (otherGate) => {
    if (otherGate.rose(8) && otherGate.in(9) !== L0) {
      otherGate.mem[1] = otherGate.word(0, 8);
    }

    otherGate.outWord(0, 8, otherGate.mem[1]);
  }),
  /** A0..A2, EN → Y0..Y7 (active high). */
  decoder3: fixed(4, 8, 0, (otherGate) => {
    const word = otherGate.word(0, 3);

    for (let index = 0; index < 8; index += 1) {
      otherGate.out(index, otherGate.in(3) === L0 ? L0 : word < 0 ? LX : index === word ? L1 : L0);
    }
  }),
  /** D0..D3, S0, S1 → Y. */
  mux4: fixed(6, 1, 0, (otherGate) => {
    const select = otherGate.word(4, 2);
    otherGate.out(0, select < 0 ? LX : otherGate.in(select));
  }),
  /** D, S0, S1 → Y0..Y3. */
  demux4: fixed(3, 4, 0, (otherGate) => {
    const select = otherGate.word(1, 2);

    for (let index = 0; index < 4; index += 1) {
      otherGate.out(index, select < 0 ? LX : index === select ? otherGate.in(0) : L0);
    }
  }),
  /** A, B, Cin → S, Cout. */
  fulladder: fixed(3, 2, 0, (otherGate) => {
    const bits = [otherGate.in(0), otherGate.in(1), otherGate.in(2)];
    const sum = bits.includes(LX) ? -1 : bits[0] + bits[1] + bits[2];
    otherGate.outWord(0, 2, sum);
  }),
  /** A0..A3, B0..B3, Cin → S0..S3, Cout. */
  adder4: fixed(9, 5, 0, (otherGate) => {
    const first = otherGate.word(0, 4);
    const second = otherGate.word(4, 4);
    const carry = otherGate.word(8, 1);
    otherGate.outWord(0, 5, first < 0 || second < 0 || carry < 0 ? -1 : first + second + carry);
  }),
  /** A0..A3, B0..B3 → A>B, A=B, A<B. */
  comparator4: fixed(8, 3, 0, (otherGate) => {
    const first = otherGate.word(0, 4);
    const second = otherGate.word(4, 4);
    const bad = first < 0 || second < 0;
    otherGate.out(0, bad ? LX : first > second ? L1 : L0);
    otherGate.out(1, bad ? LX : first === second ? L1 : L0);
    otherGate.out(2, bad ? LX : first < second ? L1 : L0);
  }),
  /** A0..A3 → a..g. */
  bcd7seg: fixed(4, 7, 0, (otherGate) => {
    const word = otherGate.word(0, 4);
    otherGate.outWord(0, 7, word < 0 ? -1 : SEGMENTS[word]);
  }),
  display7: fixed(8, 0, 0, () => undefined),
  hexdisplay: fixed(4, 0, 0, () => undefined),
  /** A0..A7 → D0..D7. Contents in hex. */
  rom256: fixed(8, 8, ROM_BYTES, (otherGate) => {
    const address = otherGate.word(0, 8);
    otherGate.outWord(0, 8, address < 0 ? -1 : otherGate.mem[address]);
  }, (otherGate) => otherGate.mem.set(parseMemory(String(otherGate.props.data ?? ''), ROM_BYTES))),
  /** A0..A3, D0..D7, CLK, WE → Q0..Q7. mem: 16 words + clock. */
  ram16: fixed(14, 8, 17, (otherGate) => {
    const address = otherGate.word(0, 4);

    if (otherGate.rose(12, 16) && otherGate.in(13) === L1 && address >= 0) {
      otherGate.mem[address] = otherGate.word(4, 8);
    }

    otherGate.outWord(0, 8, address < 0 ? -1 : otherGate.mem[address]);
  }),
};
