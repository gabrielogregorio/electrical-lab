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

export interface DigitalDef {
  inputs: (p: Props) => number;
  outputs: (p: Props) => number;
  /** Numbers kept between evaluations. */
  memory?: (p: Props) => number;
  init?: (d: DigitalPart) => void;
  eval: (d: DigitalPart, sim: DigitalSim) => void;
  wake?: (d: DigitalPart, sim: DigitalSim) => void;
}

export class DigitalPart {
  props: Props;
  inputs: number[];
  /** Driver indices. */
  outputs: number[] = [];
  mem: Float64Array;
  delay = 1e-8;

  constructor(readonly part: NetPart, readonly def: DigitalDef, readonly sim: DigitalSim) {
    this.props = part.props;
    const ni = def.inputs(this.props);
    this.inputs = part.nodes.slice(0, ni);
    this.mem = new Float64Array(def.memory ? def.memory(this.props) : 0);
    this.delay = Math.max(num(this.props, 'delay', 10), 0.001) * 1e-9;
  }

  in(i: number): Level {
    const v = this.sim.read(this.inputs[i]);

    return v === LZ ? LX : v;
  }

  out(i: number, v: Level): void {
    this.sim.schedule(this.outputs[i], v, this.delay);
  }

  /** Unsigned number from `count` inputs starting at `from`, least significant first; -1 if any is unknown. */
  word(from: number, count: number): number {
    let w = 0;

    for (let k = 0; k < count; k += 1) {
      const v = this.in(from + k);

      if (v === LX) {
        return -1;
      }

      w += v * 2 ** k;
    }

    return w;
  }

  outWord(from: number, count: number, w: number): void {
    for (let k = 0; k < count; k += 1) {
      this.out(from + k, w < 0 ? LX : ((Math.floor(w / 2 ** k) % 2) as Level));
    }
  }

  /** Rising edge on input i; mem[slot] remembers the previous level. */
  rose(i: number, slot = 0): boolean {
    const now = this.in(i);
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
  private a: Ev[] = [];

  get size(): number {
    return this.a.length;
  }

  get top(): Ev | undefined {
    return this.a[0];
  }

  private less(x: Ev, y: Ev): boolean {
    return x.t < y.t || (x.t === y.t && x.seq < y.seq);
  }

  push(e: Ev): void {
    const a = this.a;
    let i = a.length;
    a.push(e);

    while (i > 0) {
      const up = (i - 1) >> 1;

      if (!this.less(e, a[up])) {
        break;
      }

      a[i] = a[up];
      i = up;
    }

    a[i] = e;
  }

  pop(): Ev {
    const a = this.a;
    const first = a[0];
    const e = a.pop()!;

    if (a.length > 0) {
      let i = 0;

      for (;;) {
        let child = 2 * i + 1;

        if (child >= a.length) {
          break;
        }

        if (child + 1 < a.length && this.less(a[child + 1], a[child])) {
          child += 1;
        }

        if (!this.less(a[child], e)) {
          break;
        }

        a[i] = a[child];
        i = child;
      }

      a[i] = e;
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
    const d = new DigitalPart(part, def, this);
    const index = this.parts.length;
    this.parts.push(d);
    this.byId.set(part.id, d);
    const ni = def.inputs(part.props);
    const no = def.outputs(part.props);

    for (const n of new Set(d.inputs)) {
      this.listeners[n].push(index);
    }

    for (let k = 0; k < no; k += 1) {
      const node = part.nodes[ni + k];
      const driver = this.driverNet.length;
      this.driverNet.push(node);
      this.driverValue.push(LZ);
      this.pendingSeq.push(-1);
      this.pendingValue.push(LZ);
      this.drivers[node].push(driver);
      d.outputs.push(driver);
    }

    return d;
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

    for (const d of this.parts) {
      d.def.init?.(d);
    }

    this.parts.forEach((d, i) => {
      d.def.eval(d, this);

      if (d.def.wake) {
        this.wakeAt(i, this.time);
      }
    });
  }

  read(net: number): Level {
    return this.net[net] as Level;
  }

  wakeAt(part: number, t: number): void {
    this.seq += 1;
    this.heap.push({ t, seq: this.seq, driver: -1, value: LX, part });
  }

  wakePart(d: DigitalPart, t: number): void {
    this.wakeAt(this.parts.indexOf(d), t);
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

  /** Level change coming from the analog side. */
  setExternal(net: number, level: Level): void {
    if (this.net[net] !== level) {
      this.net[net] = level;
      this.touch(net);
      this.flush();
    }
  }

  private touch(net: number): void {
    for (const l of this.listeners[net]) {
      if (!this.queued[l]) {
        this.queued[l] = 1;
        this.queue.push(l);
      }
    }
  }

  private flush(): void {
    const q = this.queue;
    this.queue = [];

    for (const l of q) {
      this.queued[l] = 0;
    }

    for (const l of q) {
      this.parts[l].def.eval(this.parts[l], this);
    }
  }

  private resolve(net: number): void {
    let v: number = LZ;

    for (const d of this.drivers[net]) {
      const x = this.driverValue[d];

      if (x === LZ || x === v) {
        continue;
      }

      v = v === LZ ? x : LX;
    }

    if (this.driven[net] === v) {
      return;
    }

    this.driven[net] = v;

    if (!this.bridged[net]) {
      this.net[net] = v;
      this.touch(net);
    }
  }

  get nextEvent(): number {
    return this.heap.top ? this.heap.top.t : Infinity;
  }

  /** Runs events up to time t. Stops early and returns false when `maxEvents` is reached. */
  advance(t: number, maxEvents = Infinity): boolean {
    let budget = maxEvents;

    while (this.heap.size > 0 && this.heap.top!.t <= t) {
      if (budget <= 0) {
        return false;
      }

      const now = this.heap.top!.t;
      this.time = now;
      const wakes: number[] = [];

      while (this.heap.size > 0 && this.heap.top!.t === now) {
        const e = this.heap.pop();
        budget -= 1;
        this.events += 1;

        if (e.driver < 0) {
          wakes.push(e.part);
          continue;
        }

        if (this.pendingSeq[e.driver] !== e.seq) {
          continue;
        }

        this.pendingSeq[e.driver] = -1;
        this.driverValue[e.driver] = e.value;
        this.resolve(this.driverNet[e.driver]);
      }

      this.flush();

      for (const w of wakes) {
        this.parts[w].def.wake!(this.parts[w], this);
      }
    }

    this.time = Math.max(this.time, t);

    return true;
  }

  update(id: string, props: Props): void {
    const d = this.byId.get(id);

    if (d) {
      d.props = props;
      d.delay = Math.max(num(props, 'delay', 10), 0.001) * 1e-9;
      d.def.eval(d, this);
    }
  }
}

const gateInputs = (p: Props): number => Math.min(Math.max(Math.round(num(p, 'inputs', 2)), 2), 8);
const not = (v: Level): Level => (v === L0 ? L1 : v === L1 ? L0 : LX);

function and(d: DigitalPart, n: number): Level {
  let r: Level = L1;

  for (let i = 0; i < n; i += 1) {
    const v = d.in(i);

    if (v === L0) {
      return L0;
    }

    if (v !== L1) {
      r = LX;
    }
  }

  return r;
}

function or(d: DigitalPart, n: number): Level {
  let r: Level = L0;

  for (let i = 0; i < n; i += 1) {
    const v = d.in(i);

    if (v === L1) {
      return L1;
    }

    if (v !== L0) {
      r = LX;
    }
  }

  return r;
}

function xor(d: DigitalPart, n: number): Level {
  let r = 0;

  for (let i = 0; i < n; i += 1) {
    const v = d.in(i);

    if (v === LX) {
      return LX;
    }

    r ^= v;
  }

  return r as Level;
}

function gate(f: (d: DigitalPart, n: number) => Level, invert: boolean): DigitalDef {
  return {
    inputs: gateInputs,
    outputs: () => 1,
    eval: (d) => {
      const v = f(d, d.inputs.length);
      d.out(0, invert ? not(v) : v);
    },
  };
}

function fixed(inputs: number, outputs: number, memory: number, evaluate: (d: DigitalPart) => void, init?: (d: DigitalPart) => void): DigitalDef {
  return { inputs: () => inputs, outputs: () => outputs, memory: () => memory, eval: evaluate, init };
}

/** Flip-flop skeleton. mem: previous clock, Q. */
function flipFlop(data: number, next: (d: DigitalPart, q: number) => number): DigitalDef {
  return fixed(data + 2, 2, 2, (d) => {
    const rose = d.rose(data);

    if (d.in(data + 1) === L1) {
      d.mem[1] = 0;
    } else if (rose) {
      d.mem[1] = next(d, d.mem[1]);
    }

    const q = d.mem[1] as Level;
    d.out(0, q);
    d.out(1, not(q));
  });
}

/** Segments a..g, bit 0 = a. */
export const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

export function parseMemory(text: string, size: number): number[] {
  const words = text.trim().split(/[\s,;]+/).filter(Boolean).map((w) => parseInt(w, 16) & 0xff);

  return Array.from({ length: size }, (_, i) => (Number.isFinite(words[i]) ? words[i] : 0));
}

export const DIGITAL: Record<string, DigitalDef> = {
  and: gate(and, false),
  nand: gate(and, true),
  or: gate(or, false),
  nor: gate(or, true),
  xor: gate(xor, false),
  xnor: gate(xor, true),
  not: fixed(1, 1, 0, (d) => d.out(0, not(d.in(0)))),
  buffer: fixed(1, 1, 0, (d) => d.out(0, d.in(0))),
  tristate: fixed(2, 1, 0, (d) => d.out(0, d.in(1) === L1 ? d.in(0) : d.in(1) === L0 ? LZ : LX)),
  logicin: {
    inputs: () => 0,
    outputs: () => 1,
    eval: (d) => d.out(0, bool(d.props, 'on') ? L1 : L0),
  },
  clock: {
    inputs: () => 0,
    outputs: () => 1,
    memory: () => 1,
    eval: () => undefined,
    wake: (d, sim) => {
      const f = Math.max(num(d.props, 'freq', 1), 1e-6);
      const duty = Math.min(Math.max(num(d.props, 'duty', 50) / 100, 0.01), 0.99);
      const high = d.mem[0] === 1;
      d.out(0, high ? L1 : L0);
      d.mem[0] = high ? 0 : 1;
      sim.wakePart(d, sim.time + (high ? duty : 1 - duty) / f);
    },
  },
  probe: fixed(1, 0, 0, () => undefined),
  dff: flipFlop(1, (d) => d.in(0)),
  tff: flipFlop(1, (d, q) => (d.in(0) === LX ? LX : d.in(0) === L1 ? not(q as Level) : q)),
  jkff: flipFlop(2, (d, q) => {
    const j = d.in(0);
    const k = d.in(1);

    if (j === LX || k === LX) {
      return LX;
    }

    return j && k ? not(q as Level) : j ? 1 : k ? 0 : q;
  }),
  srlatch: fixed(2, 2, 1, (d) => {
    const s = d.in(0);
    const r = d.in(1);

    if (s === L1 && r === L1) {
      d.mem[0] = LX;
    } else if (s === L1) {
      d.mem[0] = 1;
    } else if (r === L1) {
      d.mem[0] = 0;
    } else if (s === LX || r === LX) {
      d.mem[0] = LX;
    }

    d.out(0, d.mem[0] as Level);
    d.out(1, not(d.mem[0] as Level));
  }),
  /** CLK, RST, EN → Q0..Q3, carry. */
  counter4: fixed(3, 5, 2, (d) => {
    const rose = d.rose(0);

    if (d.in(1) === L1) {
      d.mem[1] = 0;
    } else if (rose && d.in(2) !== L0) {
      d.mem[1] = (d.mem[1] + 1) % Math.min(Math.max(Math.round(num(d.props, 'mod', 16)), 2), 16);
    }

    const mod = Math.min(Math.max(Math.round(num(d.props, 'mod', 16)), 2), 16);
    d.outWord(0, 4, d.mem[1]);
    d.out(4, d.mem[1] === mod - 1 ? L1 : L0);
  }),
  /** DATA, CLK, RST → Q0..Q7. */
  shift8: fixed(3, 8, 2, (d) => {
    const rose = d.rose(1);

    if (d.in(2) === L1) {
      d.mem[1] = 0;
    } else if (rose) {
      d.mem[1] = ((d.mem[1] * 2) & 0xff) | (d.in(0) === L1 ? 1 : 0);
    }

    d.outWord(0, 8, d.mem[1]);
  }),
  /** D0..D7, CLK, EN → Q0..Q7. */
  register8: fixed(10, 8, 2, (d) => {
    if (d.rose(8) && d.in(9) !== L0) {
      d.mem[1] = d.word(0, 8);
    }

    d.outWord(0, 8, d.mem[1]);
  }),
  /** A0..A2, EN → Y0..Y7 (active high). */
  decoder3: fixed(4, 8, 0, (d) => {
    const w = d.word(0, 3);

    for (let k = 0; k < 8; k += 1) {
      d.out(k, d.in(3) === L0 ? L0 : w < 0 ? LX : k === w ? L1 : L0);
    }
  }),
  /** D0..D3, S0, S1 → Y. */
  mux4: fixed(6, 1, 0, (d) => {
    const s = d.word(4, 2);
    d.out(0, s < 0 ? LX : d.in(s));
  }),
  /** D, S0, S1 → Y0..Y3. */
  demux4: fixed(3, 4, 0, (d) => {
    const s = d.word(1, 2);

    for (let k = 0; k < 4; k += 1) {
      d.out(k, s < 0 ? LX : k === s ? d.in(0) : L0);
    }
  }),
  /** A, B, Cin → S, Cout. */
  fulladder: fixed(3, 2, 0, (d) => {
    const v = [d.in(0), d.in(1), d.in(2)];
    const sum = v.includes(LX) ? -1 : v[0] + v[1] + v[2];
    d.outWord(0, 2, sum);
  }),
  /** A0..A3, B0..B3, Cin → S0..S3, Cout. */
  adder4: fixed(9, 5, 0, (d) => {
    const a = d.word(0, 4);
    const b = d.word(4, 4);
    const c = d.word(8, 1);
    d.outWord(0, 5, a < 0 || b < 0 || c < 0 ? -1 : a + b + c);
  }),
  /** A0..A3, B0..B3 → A>B, A=B, A<B. */
  comparator4: fixed(8, 3, 0, (d) => {
    const a = d.word(0, 4);
    const b = d.word(4, 4);
    const bad = a < 0 || b < 0;
    d.out(0, bad ? LX : a > b ? L1 : L0);
    d.out(1, bad ? LX : a === b ? L1 : L0);
    d.out(2, bad ? LX : a < b ? L1 : L0);
  }),
  /** A0..A3 → a..g. */
  bcd7seg: fixed(4, 7, 0, (d) => {
    const w = d.word(0, 4);
    d.outWord(0, 7, w < 0 ? -1 : SEGMENTS[w]);
  }),
  display7: fixed(8, 0, 0, () => undefined),
  hexdisplay: fixed(4, 0, 0, () => undefined),
  /** A0..A7 → D0..D7. Contents in hex. */
  rom256: fixed(8, 8, 256, (d) => {
    const a = d.word(0, 8);
    d.outWord(0, 8, a < 0 ? -1 : d.mem[a]);
  }, (d) => d.mem.set(parseMemory(String(d.props.data ?? ''), 256))),
  /** A0..A3, D0..D7, CLK, WE → Q0..Q7. mem: 16 words + clock. */
  ram16: fixed(14, 8, 17, (d) => {
    const a = d.word(0, 4);

    if (d.rose(12, 16) && d.in(13) === L1 && a >= 0) {
      d.mem[a] = d.word(4, 8);
    }

    d.outWord(0, 8, a < 0 ? -1 : d.mem[a]);
  }),
};
