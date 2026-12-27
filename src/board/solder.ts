import { tr } from '../i18n';
import type { CircuitDoc, Extraction } from '../circuit/document';
import type { NetPart } from '../engine/types';
import { footprint } from './footprints';

export const jointKey = (part: string, pin: number): string => `${part}.${pin}`;

/** Pin of the same part that a blob of solder would reach first; -1 when none is close enough. */
export function neighbour(part: { type: string; props: CircuitDoc['parts'][number]['props'] }, pin: number): number {
  const pads = footprint(part)?.pads ?? [];
  const at = pads.find((pad) => pad.pin === pin);
  let found = -1;
  let least = 1.5;

  for (const pad of at ? pads : []) {
    const distance = Math.hypot(pad.x - at!.x, pad.y - at!.y);

    if (pad.pin >= 0 && pad.pin !== pin && distance < least) {
      least = distance;
      found = pad.pin;
    }
  }

  return found;
}

/** Puts bad joints into the circuit: a missing one opens the pin, a cold one adds resistance and a bridge shorts two pins. */
export function applySolder(ex: Extraction, doc: CircuitDoc): Extraction {
  const { board } = doc;
  const bad = Object.entries(board.joints).filter(([, jointState]) => jointState === 'open' || jointState === 'cold' || jointState === 'bridge');

  if (!board.on || bad.length === 0) {
    return ex;
  }

  let nodes = ex.net.nodeCount;
  const parts = [...ex.net.parts];
  const pins = new Map(ex.pins);
  const extra: NetPart[] = [];
  // Never burns: it is not a part.
  const link = (id: string, from: number, to: number, ohms: number): void => {
    extra.push({ id, type: 'resistor', nodes: [from, to], props: { r: ohms, pmax: 1e12 } });
  };

  for (const [key, state] of bad) {
    const dot = key.lastIndexOf('.');
    const [id, pin] = [key.slice(0, dot), Number(key.slice(dot + 1))];
    const at = parts.findIndex((otherPart) => otherPart.id === id);
    const part = doc.parts.find((otherPart) => otherPart.id === id);

    if (at < 0 || !part || !(pin < parts[at].nodes.length) || !(pin < (ex.pins.get(id)?.length ?? 0))) {
      continue;
    }

    if (state === 'bridge') {
      const other = neighbour(part, pin);

      if (other >= 0 && parts[at].nodes[pin] !== parts[at].nodes[other]) {
        link(tr('solder {0}', key), parts[at].nodes[pin], parts[at].nodes[other], 0.01);
      }

      continue;
    }

    const cut = nodes;
    nodes += 1;

    if (state === 'cold') {
      link(tr('solder {0}', key), parts[at].nodes[pin], cut, board.coldOhms);
    }

    parts[at] = { ...parts[at], nodes: parts[at].nodes.map((node, index) => (index === pin ? cut : node)) };

    if (part.type !== 'rail') {
      pins.set(id, parts[at].nodes);
    }
  }

  return { ...ex, pins, net: { ...ex.net, parts: [...parts, ...extra], nodeCount: nodes } };
}
