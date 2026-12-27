import type { Netlist, Props } from '../src/engine/types';

export type Row = [id: string, type: string, nodes: number[], props?: Props];

/** Node 0 is ground. */
export function netlist(rows: Row[], hasGround = true): Netlist {
  const parts = rows.map(([id, type, nodes, props = {}]) => ({ id, type, nodes, props }));

  return { parts, hasGround, nodeCount: Math.max(...parts.flatMap((part) => part.nodes)) + 1 };
}

/** Small deterministic generator (mulberry32) so that random tests always repeat. */
export function random(seed: number): () => number {
  let first = seed;

  return () => {
    first = (first + 0x6d2b79f5) | 0;
    let time = Math.imul(first ^ (first >>> 15), 1 | first);
    time = (time + Math.imul(time ^ (time >>> 7), 61 | time)) ^ time;

    return ((time ^ (time >>> 14)) >>> 0) / 4294967296;
  };
}
