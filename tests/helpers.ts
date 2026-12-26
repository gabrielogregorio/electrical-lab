import type { Netlist, Props } from '../src/engine/types';

export type Row = [id: string, type: string, nodes: number[], props?: Props];

/** Node 0 is ground. */
export function netlist(rows: Row[], hasGround = true): Netlist {
  const parts = rows.map(([id, type, nodes, props = {}]) => ({ id, type, nodes, props }));

  return { parts, hasGround, nodeCount: Math.max(...parts.flatMap((p) => p.nodes)) + 1 };
}

/** Small deterministic generator (mulberry32) so that random tests always repeat. */
export function random(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
