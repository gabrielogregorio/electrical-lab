import { CATALOG, defaults } from './catalog';
import { boundsOf, nextId, pinsOf, pointKey, type CircuitDoc, type Part, type Wire } from './document';

export type Clip = Pick<CircuitDoc, 'parts' | 'wires'>;

const allIds = (doc: Clip): Set<string> => new Set([...doc.parts, ...doc.wires].map((piece) => piece.id));

/** Orthogonal path between two points; `horizontalFirst` picks the elbow. */
export function elbow(x1: number, y1: number, x2: number, y2: number, horizontalFirst: boolean): Omit<Wire, 'id'>[] {
  if (x1 === x2 && y1 === y2) {
    return [];
  }

  if (x1 === x2 || y1 === y2) {
    return [{ x1, y1, x2, y2 }];
  }

  return horizontalFirst ? [{ x1, y1, x2, y2: y1 }, { x1: x2, y1, x2, y2 }] : [{ x1, y1, x2: x1, y2 }, { x1, y1: y2, x2, y2 }];
}

export function addWires(doc: CircuitDoc, pieces: Omit<Wire, 'id'>[]): CircuitDoc {
  const taken = allIds(doc);

  return pieces.length === 0 ? doc : { ...doc, wires: [...doc.wires, ...pieces.map((piece) => ({ ...piece, id: nextId(taken, 'w') }))] };
}

export function addPart(doc: CircuitDoc, type: string, x: number, y: number, rot: number, flipped: boolean, props = {}): { doc: CircuitDoc; id: string } {
  const id = nextId(allIds(doc), CATALOG[type].prefix);

  return { id, doc: { ...doc, parts: [...doc.parts, { id, type, x, y, rot, flip: flipped, props: { ...defaults(type), ...props } }] } };
}

export function remove(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  // A new part with the same name must not inherit the joints and place of the old one.
  const joints = Object.fromEntries(Object.entries(doc.board.joints).filter(([key]) => !ids.has(key.slice(0, key.lastIndexOf('.')))));
  const place = Object.fromEntries(Object.entries(doc.board.place).filter(([id]) => !ids.has(id)));

  return { ...doc, board: { ...doc.board, joints, place }, parts: doc.parts.filter((part) => !ids.has(part.id)), wires: doc.wires.filter((wire) => !ids.has(wire.id)), scopes: doc.scopes.filter((scope) => !scope.part || !ids.has(scope.part)) };
}

/** Moves parts and wires; loose wires that touch a moved pin stretch with it and stay orthogonal. */
export function move(doc: CircuitDoc, ids: Set<string>, dx: number, dy: number): CircuitDoc {
  if (dx === 0 && dy === 0) {
    return doc;
  }

  const moving = new Set<number>();
  const fixed = new Set<number>();

  for (const part of doc.parts) {
    pinsOf(part).forEach((pin) => (ids.has(part.id) ? moving : fixed).add(pointKey(pin.x, pin.y)));
  }

  for (const wire of doc.wires) {
    if (ids.has(wire.id)) {
      moving.add(pointKey(wire.x1, wire.y1)).add(pointKey(wire.x2, wire.y2));
    }
  }

  const taken = allIds(doc);
  const drags = (x: number, y: number): boolean => moving.has(pointKey(x, y)) && !fixed.has(pointKey(x, y));
  const wires = doc.wires.flatMap((wire) => {
    if (ids.has(wire.id)) {
      return [{ ...wire, x1: wire.x1 + dx, y1: wire.y1 + dy, x2: wire.x2 + dx, y2: wire.y2 + dy }];
    }

    const start = drags(wire.x1, wire.y1);
    const end = drags(wire.x2, wire.y2);

    if (!start && !end) {
      return [wire];
    }

    const horizontal = wire.y1 === wire.y2;
    const pieces = elbow(wire.x1 + (start ? dx : 0), wire.y1 + (start ? dy : 0), wire.x2 + (end ? dx : 0), wire.y2 + (end ? dy : 0), start ? !horizontal : horizontal);

    return pieces.map((piece, index) => ({ ...piece, id: index === 0 ? wire.id : nextId(taken, 'w') }));
  });

  return { ...doc, parts: doc.parts.map((part) => (ids.has(part.id) ? { ...part, x: part.x + dx, y: part.y + dy } : part)), wires };
}

export function rotate(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  const parts = doc.parts.filter((part) => ids.has(part.id));

  if (parts.length === 1 && !doc.wires.some((wire) => ids.has(wire.id))) {
    return { ...doc, parts: doc.parts.map((part) => (ids.has(part.id) ? { ...part, rot: (part.rot + 1) & 3 } : part)) };
  }

  const boxes = parts.map(boundsOf);
  const wires = doc.wires.filter((wire) => ids.has(wire.id));
  const xs = [...boxes.flatMap((box) => [box[0], box[2]]), ...wires.flatMap((wire) => [wire.x1, wire.x2])];
  const ys = [...boxes.flatMap((box) => [box[1], box[3]]), ...wires.flatMap((wire) => [wire.y1, wire.y2])];

  if (xs.length === 0) {
    return doc;
  }

  const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
  const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
  const turn = (x: number, y: number): [number, number] => [cx - (y - cy), cy + (x - cx)];

  return {
    ...doc,
    parts: doc.parts.map((part) => {
      const [x, y] = turn(part.x, part.y);

      return ids.has(part.id) ? { ...part, x, y, rot: (part.rot + 1) & 3 } : part;
    }),
    wires: doc.wires.map((wire) => {
      const [x1, y1] = turn(wire.x1, wire.y1);
      const [x2, y2] = turn(wire.x2, wire.y2);

      return ids.has(wire.id) ? { ...wire, x1, y1, x2, y2 } : wire;
    }),
  };
}

export function flip(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  return { ...doc, parts: doc.parts.map((part) => (ids.has(part.id) ? { ...part, flip: !part.flip } : part)) };
}

export function copy(doc: CircuitDoc, ids: Set<string>): Clip {
  return structuredClone({ parts: doc.parts.filter((part) => ids.has(part.id)), wires: doc.wires.filter((wire) => ids.has(wire.id)) });
}

export function paste(doc: CircuitDoc, clip: Clip, dx: number, dy: number): { doc: CircuitDoc; ids: Set<string> } {
  const taken = allIds(doc);
  const ids = new Set<string>();
  const parts: Part[] = clip.parts.map((part) => {
    const id = nextId(taken, CATALOG[part.type].prefix);
    ids.add(id);

    return { ...structuredClone(part), id, x: part.x + dx, y: part.y + dy };
  });
  const wires: Wire[] = clip.wires.map((wire) => {
    const id = nextId(taken, 'w');
    ids.add(id);

    return { id, x1: wire.x1 + dx, y1: wire.y1 + dy, x2: wire.x2 + dx, y2: wire.y2 + dy };
  });

  return { ids, doc: { ...doc, parts: [...doc.parts, ...parts], wires: [...doc.wires, ...wires] } };
}

/** Distance along a wire (0..1) of the point nearest to x, y, and how far it is. */
function nearest(wire: Omit<Wire, 'id'>, x: number, y: number): [t: number, distance: number] {
  const dx = wire.x2 - wire.x1;
  const dy = wire.y2 - wire.y1;
  const share = Math.min(Math.max(((x - wire.x1) * dx + (y - wire.y1) * dy) / (dx * dx + dy * dy || 1), 0), 1);

  return [share, Math.hypot(wire.x1 + share * dx - x, wire.y1 + share * dy - y)];
}

export type Snip = Omit<Wire, 'id'>;

/** Stretch of `w` around `t`, between the nearest joints: pins, wire ends and corners. */
function stretch(doc: CircuitDoc, otherWire: Wire, share: number): [from: number, to: number] {
  let from = 0;
  let to = 1;
  const joint = (x: number, y: number): void => {
    const [at, off] = nearest(otherWire, x, y);

    if (off < 1e-6) {
      if (at <= share && at > from) {
        from = at;
      } else if (at > share && at < to) {
        to = at;
      }
    }
  };
  const reach = Math.abs(otherWire.x2 - otherWire.x1) + Math.abs(otherWire.y2 - otherWire.y1) + 20;
  doc.wires.forEach((wire) => {
    if (wire !== otherWire) {
      joint(wire.x1, wire.y1);
      joint(wire.x2, wire.y2);
    }
  });
  doc.parts.forEach((part) => {
    if (Math.abs(part.x - otherWire.x1) + Math.abs(part.y - otherWire.y1) < reach + 20) {
      pinsOf(part).forEach((pin) => joint(pin.x, pin.y));
    }
  });

  return [from, to];
}

/** Stretches a cut would take: the wire under a point, with any other lying on top of it, or everything a stroke crosses. */
export function snips(doc: CircuitDoc, ax: number, ay: number, bx: number, by: number, reach: number): { wire: string; from: number; to: number }[] {
  const found: { wire: string; from: number; to: number }[] = [];
  const take = (wire: Wire, share: number): void => {
    const [from, to] = stretch(doc, wire, share);

    if (!found.some((known) => known.wire === wire.id && known.from === from)) {
      found.push({ wire: wire.id, from, to });
    }
  };

  if (Math.hypot(bx - ax, by - ay) < 0.3) {
    let best: Wire | null = null;
    let least = reach;

    for (const wire of doc.wires) {
      const [, distance] = nearest(wire, ax, ay);

      if (distance < least) {
        least = distance;
        best = wire;
      }
    }

    if (best) {
      const otherWire = best;
      const [share] = nearest(otherWire, ax, ay);
      const [x, y] = [otherWire.x1 + (otherWire.x2 - otherWire.x1) * share, otherWire.y1 + (otherWire.y2 - otherWire.y1) * share];
      take(otherWire, share);
      doc.wires.forEach((wire) => {
        const cross = (wire.x2 - wire.x1) * (otherWire.y2 - otherWire.y1) - (wire.y2 - wire.y1) * (otherWire.x2 - otherWire.x1);
        const [at, off] = nearest(wire, x, y);

        if (wire !== otherWire && cross === 0 && off < 1e-6 && at > 0 && at < 1) {
          take(wire, at);
        }
      });
    }

    return found;
  }

  for (const wire of doc.wires) {
    const [rx, ry, sx, sy] = [bx - ax, by - ay, wire.x2 - wire.x1, wire.y2 - wire.y1];
    const den = rx * sy - ry * sx;

    if (den !== 0) {
      const along = ((wire.x1 - ax) * sy - (wire.y1 - ay) * sx) / den;
      const share = ((wire.x1 - ax) * ry - (wire.y1 - ay) * rx) / den;

      if (along >= 0 && along <= 1 && share >= 0 && share <= 1) {
        take(wire, share);
      }
    }
  }

  return found;
}

export function snipLine(doc: CircuitDoc, cut: { wire: string; from: number; to: number }): Snip {
  const otherWire = doc.wires.find((wire) => wire.id === cut.wire)!;
  const at = (share: number): [number, number] => [otherWire.x1 + (otherWire.x2 - otherWire.x1) * share, otherWire.y1 + (otherWire.y2 - otherWire.y1) * share];
  const [[x1, y1], [x2, y2]] = [at(cut.from), at(cut.to)];

  return { x1, y1, x2, y2 };
}

/** Removes the stretches and keeps what is left of each wire. */
export function cutWires(doc: CircuitDoc, list: { wire: string; from: number; to: number }[]): CircuitDoc {
  const taken = allIds(doc);
  const wires = doc.wires.flatMap((wire) => {
    const mine = list.filter((cut) => cut.wire === wire.id).sort((left, right) => left.from - right.from);

    if (mine.length === 0) {
      return [wire];
    }

    const kept: Wire[] = [];
    let at = 0;

    for (const cut of [...mine, { from: 1, to: 1 }]) {
      if (cut.from > at + 1e-9) {
        const { x1, y1, x2, y2 } = snipLine(doc, { wire: wire.id, from: at, to: cut.from });
        kept.push({ id: kept.length === 0 ? wire.id : nextId(taken, 'w'), x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) });
      }

      at = Math.max(at, cut.to);
    }

    return kept;
  });

  return { ...doc, wires };
}
