import { tr } from '../i18n';
import type { CircuitDoc, Extraction } from '../circuit/document';
import type { NetPart } from '../engine/types';
import { footprint } from './footprints';

export const jointKey = (part: string, pin: number): string => `${part}.${pin}`;

/** Pin of the same part that a blob of solder would reach first; -1 when none is close enough. */
export function neighbour(part: { type: string; props: CircuitDoc['parts'][number]['props'] }, pin: number): number {
  const pads = footprint(part)?.pads ?? [];
  const at = pads.find((p) => p.pin === pin);
  let found = -1;
  let least = 1.5;

  for (const p of at ? pads : []) {
    const d = Math.hypot(p.x - at!.x, p.y - at!.y);

    if (p.pin >= 0 && p.pin !== pin && d < least) {
      least = d;
      found = p.pin;
    }
  }

  return found;
}

/** Puts bad joints into the circuit: a missing one opens the pin, a cold one adds resistance and a bridge shorts two pins. */
export function applySolder(ex: Extraction, doc: CircuitDoc): Extraction {
  const { board } = doc;
  const bad = Object.entries(board.joints).filter(([, s]) => s === 'open' || s === 'cold' || s === 'bridge');

  if (!board.on || bad.length === 0) {
    return ex;
  }

  let nodes = ex.net.nodeCount;
  const parts = [...ex.net.parts];
  const pins = new Map(ex.pins);
  const extra: NetPart[] = [];
  // Never burns: it is not a part.
  const link = (id: string, a: number, b: number, r: number): void => {
    extra.push({ id, type: 'resistor', nodes: [a, b], props: { r, pmax: 1e12 } });
  };

  for (const [key, state] of bad) {
    const dot = key.lastIndexOf('.');
    const [id, pin] = [key.slice(0, dot), Number(key.slice(dot + 1))];
    const k = parts.findIndex((p) => p.id === id);
    const part = doc.parts.find((p) => p.id === id);

    if (k < 0 || !part || !(pin < parts[k].nodes.length) || !(pin < (ex.pins.get(id)?.length ?? 0))) {
      continue;
    }

    if (state === 'bridge') {
      const other = neighbour(part, pin);

      if (other >= 0 && parts[k].nodes[pin] !== parts[k].nodes[other]) {
        link(tr('solder {0}', key), parts[k].nodes[pin], parts[k].nodes[other], 0.01);
      }

      continue;
    }

    const cut = nodes;
    nodes += 1;

    if (state === 'cold') {
      link(tr('solder {0}', key), parts[k].nodes[pin], cut, board.coldOhms);
    }

    parts[k] = { ...parts[k], nodes: parts[k].nodes.map((n, i) => (i === pin ? cut : n)) };

    if (part.type !== 'rail') {
      pins.set(id, parts[k].nodes);
    }
  }

  return { ...ex, pins, net: { ...ex.net, parts: [...parts, ...extra], nodeCount: nodes } };
}
