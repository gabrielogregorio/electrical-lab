import { CATALOG, defaults } from './catalog';
import { boundsOf, nextId, pinsOf, pointKey, type CircuitDoc, type Part, type Wire } from './document';

export type Clip = Pick<CircuitDoc, 'parts' | 'wires'>;

const allIds = (doc: Clip): Set<string> => new Set([...doc.parts, ...doc.wires].map((i) => i.id));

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

  return pieces.length === 0 ? doc : { ...doc, wires: [...doc.wires, ...pieces.map((p) => ({ ...p, id: nextId(taken, 'w') }))] };
}

export function addPart(doc: CircuitDoc, type: string, x: number, y: number, rot: number, flip: boolean, props = {}): { doc: CircuitDoc; id: string } {
  const id = nextId(allIds(doc), CATALOG[type].prefix);

  return { id, doc: { ...doc, parts: [...doc.parts, { id, type, x, y, rot, flip, props: { ...defaults(type), ...props } }] } };
}

export function remove(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  // A new part with the same name must not inherit the joints and place of the old one.
  const joints = Object.fromEntries(Object.entries(doc.board.joints).filter(([key]) => !ids.has(key.slice(0, key.lastIndexOf('.')))));
  const place = Object.fromEntries(Object.entries(doc.board.place).filter(([id]) => !ids.has(id)));

  return { ...doc, board: { ...doc.board, joints, place }, parts: doc.parts.filter((p) => !ids.has(p.id)), wires: doc.wires.filter((w) => !ids.has(w.id)), scopes: doc.scopes.filter((s) => !s.part || !ids.has(s.part)) };
}

/** Moves parts and wires; loose wires that touch a moved pin stretch with it and stay orthogonal. */
export function move(doc: CircuitDoc, ids: Set<string>, dx: number, dy: number): CircuitDoc {
  if (dx === 0 && dy === 0) {
    return doc;
  }

  const moving = new Set<number>();
  const fixed = new Set<number>();

  for (const p of doc.parts) {
    pinsOf(p).forEach((q) => (ids.has(p.id) ? moving : fixed).add(pointKey(q.x, q.y)));
  }

  for (const w of doc.wires) {
    if (ids.has(w.id)) {
      moving.add(pointKey(w.x1, w.y1)).add(pointKey(w.x2, w.y2));
    }
  }

  const taken = allIds(doc);
  const drags = (x: number, y: number): boolean => moving.has(pointKey(x, y)) && !fixed.has(pointKey(x, y));
  const wires = doc.wires.flatMap((w) => {
    if (ids.has(w.id)) {
      return [{ ...w, x1: w.x1 + dx, y1: w.y1 + dy, x2: w.x2 + dx, y2: w.y2 + dy }];
    }

    const a = drags(w.x1, w.y1);
    const b = drags(w.x2, w.y2);

    if (!a && !b) {
      return [w];
    }

    const horizontal = w.y1 === w.y2;
    const pieces = elbow(w.x1 + (a ? dx : 0), w.y1 + (a ? dy : 0), w.x2 + (b ? dx : 0), w.y2 + (b ? dy : 0), a ? !horizontal : horizontal);

    return pieces.map((p, k) => ({ ...p, id: k === 0 ? w.id : nextId(taken, 'w') }));
  });

  return { ...doc, parts: doc.parts.map((p) => (ids.has(p.id) ? { ...p, x: p.x + dx, y: p.y + dy } : p)), wires };
}

/** Turns the selection around its centre. */
export function rotate(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  const parts = doc.parts.filter((p) => ids.has(p.id));

  if (parts.length === 1 && !doc.wires.some((w) => ids.has(w.id))) {
    return { ...doc, parts: doc.parts.map((p) => (ids.has(p.id) ? { ...p, rot: (p.rot + 1) & 3 } : p)) };
  }

  const boxes = parts.map(boundsOf);
  const wires = doc.wires.filter((w) => ids.has(w.id));
  const xs = [...boxes.flatMap((b) => [b[0], b[2]]), ...wires.flatMap((w) => [w.x1, w.x2])];
  const ys = [...boxes.flatMap((b) => [b[1], b[3]]), ...wires.flatMap((w) => [w.y1, w.y2])];

  if (xs.length === 0) {
    return doc;
  }

  const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
  const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
  const turn = (x: number, y: number): [number, number] => [cx - (y - cy), cy + (x - cx)];

  return {
    ...doc,
    parts: doc.parts.map((p) => {
      const [x, y] = turn(p.x, p.y);

      return ids.has(p.id) ? { ...p, x, y, rot: (p.rot + 1) & 3 } : p;
    }),
    wires: doc.wires.map((w) => {
      const [x1, y1] = turn(w.x1, w.y1);
      const [x2, y2] = turn(w.x2, w.y2);

      return ids.has(w.id) ? { ...w, x1, y1, x2, y2 } : w;
    }),
  };
}

export function flip(doc: CircuitDoc, ids: Set<string>): CircuitDoc {
  return { ...doc, parts: doc.parts.map((p) => (ids.has(p.id) ? { ...p, flip: !p.flip } : p)) };
}

export function copy(doc: CircuitDoc, ids: Set<string>): Clip {
  return structuredClone({ parts: doc.parts.filter((p) => ids.has(p.id)), wires: doc.wires.filter((w) => ids.has(w.id)) });
}

export function paste(doc: CircuitDoc, clip: Clip, dx: number, dy: number): { doc: CircuitDoc; ids: Set<string> } {
  const taken = allIds(doc);
  const ids = new Set<string>();
  const parts: Part[] = clip.parts.map((p) => {
    const id = nextId(taken, CATALOG[p.type].prefix);
    ids.add(id);

    return { ...structuredClone(p), id, x: p.x + dx, y: p.y + dy };
  });
  const wires: Wire[] = clip.wires.map((w) => {
    const id = nextId(taken, 'w');
    ids.add(id);

    return { id, x1: w.x1 + dx, y1: w.y1 + dy, x2: w.x2 + dx, y2: w.y2 + dy };
  });

  return { ids, doc: { ...doc, parts: [...doc.parts, ...parts], wires: [...doc.wires, ...wires] } };
}

/** Distance along a wire (0..1) of the point nearest to x, y, and how far it is. */
function nearest(w: Omit<Wire, 'id'>, x: number, y: number): [t: number, distance: number] {
  const dx = w.x2 - w.x1;
  const dy = w.y2 - w.y1;
  const t = Math.min(Math.max(((x - w.x1) * dx + (y - w.y1) * dy) / (dx * dx + dy * dy || 1), 0), 1);

  return [t, Math.hypot(w.x1 + t * dx - x, w.y1 + t * dy - y)];
}

export type Snip = Omit<Wire, 'id'>;

/** Stretch of `w` around `t`, between the nearest joints: pins, wire ends and corners. */
function stretch(doc: CircuitDoc, w: Wire, t: number): [from: number, to: number] {
  let from = 0;
  let to = 1;
  const joint = (x: number, y: number): void => {
    const [at, off] = nearest(w, x, y);

    if (off < 1e-6) {
      if (at <= t && at > from) {
        from = at;
      } else if (at > t && at < to) {
        to = at;
      }
    }
  };
  const reach = Math.abs(w.x2 - w.x1) + Math.abs(w.y2 - w.y1) + 20;
  doc.wires.forEach((o) => {
    if (o !== w) {
      joint(o.x1, o.y1);
      joint(o.x2, o.y2);
    }
  });
  doc.parts.forEach((p) => {
    if (Math.abs(p.x - w.x1) + Math.abs(p.y - w.y1) < reach + 20) {
      pinsOf(p).forEach((q) => joint(q.x, q.y));
    }
  });

  return [from, to];
}

/** Stretches a cut would take: the wire under a point, with any other lying on top of it, or everything a stroke crosses. */
export function snips(doc: CircuitDoc, ax: number, ay: number, bx: number, by: number, reach: number): { wire: string; from: number; to: number }[] {
  const found: { wire: string; from: number; to: number }[] = [];
  const take = (w: Wire, t: number): void => {
    const [from, to] = stretch(doc, w, t);

    if (!found.some((f) => f.wire === w.id && f.from === from)) {
      found.push({ wire: w.id, from, to });
    }
  };

  if (Math.hypot(bx - ax, by - ay) < 0.3) {
    let best: Wire | null = null;
    let least = reach;

    for (const w of doc.wires) {
      const [, d] = nearest(w, ax, ay);

      if (d < least) {
        least = d;
        best = w;
      }
    }

    if (best) {
      const w = best;
      const [t] = nearest(w, ax, ay);
      const [x, y] = [w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t];
      take(w, t);
      doc.wires.forEach((o) => {
        const cross = (o.x2 - o.x1) * (w.y2 - w.y1) - (o.y2 - o.y1) * (w.x2 - w.x1);
        const [at, off] = nearest(o, x, y);

        if (o !== w && cross === 0 && off < 1e-6 && at > 0 && at < 1) {
          take(o, at);
        }
      });
    }

    return found;
  }

  for (const w of doc.wires) {
    const [rx, ry, sx, sy] = [bx - ax, by - ay, w.x2 - w.x1, w.y2 - w.y1];
    const den = rx * sy - ry * sx;

    if (den !== 0) {
      const u = ((w.x1 - ax) * sy - (w.y1 - ay) * sx) / den;
      const t = ((w.x1 - ax) * ry - (w.y1 - ay) * rx) / den;

      if (u >= 0 && u <= 1 && t >= 0 && t <= 1) {
        take(w, t);
      }
    }
  }

  return found;
}

export function snipLine(doc: CircuitDoc, s: { wire: string; from: number; to: number }): Snip {
  const w = doc.wires.find((q) => q.id === s.wire)!;
  const at = (t: number): [number, number] => [w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t];
  const [[x1, y1], [x2, y2]] = [at(s.from), at(s.to)];

  return { x1, y1, x2, y2 };
}

/** Removes the stretches and keeps what is left of each wire. */
export function cutWires(doc: CircuitDoc, list: { wire: string; from: number; to: number }[]): CircuitDoc {
  const taken = allIds(doc);
  const wires = doc.wires.flatMap((w) => {
    const mine = list.filter((s) => s.wire === w.id).sort((a, b) => a.from - b.from);

    if (mine.length === 0) {
      return [w];
    }

    const kept: Wire[] = [];
    let at = 0;

    for (const s of [...mine, { from: 1, to: 1 }]) {
      if (s.from > at + 1e-9) {
        const { x1, y1, x2, y2 } = snipLine(doc, { wire: w.id, from: at, to: s.from });
        kept.push({ id: kept.length === 0 ? w.id : nextId(taken, 'w'), x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) });
      }

      at = Math.max(at, s.to);
    }

    return kept;
  });

  return { ...doc, wires };
}
