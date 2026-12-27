export type PropValue = number | string | boolean;
export type Props = Record<string, PropValue>;

/** Node 0 is ground when `hasGround` is true. A pin that touches nothing still gets its own node. */
export interface NetPart {
  id: string;
  type: string;
  nodes: number[];
  props: Props;
}

export interface Netlist {
  parts: NetPart[];
  nodeCount: number;
  hasGround: boolean;
}

export type Probe =
  | { id: string; kind: 'node'; node: number }
  | { id: string; kind: 'voltage'; part: string; a: number; b: number }
  | { id: string; kind: 'current'; part: string; pin: number };

export class SimulationError extends Error {
  constructor(message: string, readonly partId?: string) {
    super(message);
  }
}

export function num(props: Props, key: string, fallback: number): number {
  const parsed = Number(props[key]);

  return props[key] === undefined || props[key] === '' || !Number.isFinite(parsed) ? fallback : parsed;
}

export function bool(props: Props, key: string): boolean {
  return props[key] === true || props[key] === 'true' || props[key] === 1;
}
