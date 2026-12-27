import { tr } from '../i18n';
import type { Device, HouseDoc } from './model';

/** How a point gets its power: chosen by the calculation, through a chosen point, joined to the wires of a chosen point, or not at all. */
export type Feed = 'auto' | 'path' | 'splice' | 'off';

export interface Feeds {
  /** Points without power and the reason. */
  dead: Map<string, string>;
  /** Point → point its conduit has to come from. */
  parent: Map<string, string>;
  /** Spliced point → point that lends its circuit. */
  host: Map<string, string>;
}

const loose = (d: Device): boolean => d.feed === 'path' || d.feed === 'splice';

/** Would taking power from `from` close a loop that never gets to the board? */
export function loops(devices: Device[], id: string, from: string): boolean {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const seen = new Set<string>();

  for (let at: string | undefined = from; at !== undefined && !seen.has(at); ) {
    if (at === id) {
      return true;
    }

    seen.add(at);
    const d = byId.get(at);
    at = d && loose(d) ? d.from : undefined;
  }

  return false;
}

export function readFeeds(doc: HouseDoc): Feeds {
  const byId = new Map(doc.devices.map((d) => [d.id, d]));
  const out: Feeds = { dead: new Map(), parent: new Map(), host: new Map() };
  const done = new Set<string>();
  const open = new Set<string>();
  const fail = (d: Device, reason: string): void => {
    out.dead.set(d.id, reason);
  };

  const visit = (d: Device): void => {
    if (done.has(d.id) || d.kind === 'board') {
      return;
    }

    open.add(d.id);
    settle(d);
    open.delete(d.id);
    done.add(d.id);
  };

  /** Point that owns the circuit behind `d`; empty when there is none. */
  const owner = (d: Device): string => {
    if (d.kind !== 'switch') {
      return out.host.get(d.id) ?? d.id;
    }

    const source = d.feed === 'splice' ? byId.get(d.from) : undefined;

    // Hung on the wires of another point: it passes that circuit on.
    if (source && source.kind !== 'board') {
      return owner(source);
    }

    for (const id of d.controls) {
      const light = byId.get(id);

      if (light && !open.has(id)) {
        visit(light);

        if (!out.dead.has(id)) {
          return out.host.get(id) ?? id;
        }
      }
    }

    return '';
  };

  const settle = (d: Device): void => {
    if (d.feed === 'off') {
      fail(d, tr('left disconnected'));

      return;
    }

    if (!loose(d)) {
      return;
    }

    const source = byId.get(d.from);

    if (!source) {
      fail(d, tr('its source point no longer exists'));

      return;
    }

    if (open.has(source.id)) {
      fail(d, tr('the connection loops through {0} and never reaches the panel', source.id));

      return;
    }

    visit(source);

    if (out.dead.has(source.id)) {
      fail(d, tr('fed from {0}, which has no power', source.id));

      return;
    }

    // A switch has no load, and the board has no circuit to lend: both are only a path.
    if (d.feed === 'splice' && d.kind !== 'switch' && source.kind !== 'board') {
      const host = owner(source);

      // A light fed through a switch that has no borrowed circuit keeps its own.
      if (!host && source.controls.includes(d.id)) {
        out.parent.set(d.id, source.id);

        return;
      }

      if (!host) {
        fail(d, tr('{0} has no circuit to splice into', source.id));

        return;
      }

      out.host.set(d.id, host);
    }

    out.parent.set(d.id, source.id);
  };

  doc.devices.forEach(visit);

  return out;
}

/** The house without the points that have no power, which is what the calculation sees. */
export function powered(doc: HouseDoc, dead: Map<string, string>): HouseDoc {
  if (dead.size === 0) {
    return doc;
  }

  return { ...doc, devices: doc.devices.filter((d) => !dead.has(d.id)).map((d) => (d.controls.some((c) => dead.has(c)) ? { ...d, controls: d.controls.filter((c) => !dead.has(c)) } : d)) };
}

const isLight = (d: Device): boolean => d.kind === 'light' || d.kind === 'sconce';

/**
 * Joins two things by hand, from the one that has power to the one that will get it.
 * A switch and a light: the switch commands it, and feeds it when the switch itself hangs on another point. From the board: a run of its own. Between other points: the same wires go on.
 * Null when it makes no sense or would close a loop.
 */
export function join(doc: HouseDoc, a: string, b: string): HouseDoc | null {
  const [one, two] = [a, b].map((id) => doc.devices.find((d) => d.id === id));
  const item = doc.items.find((i) => i.id === a || i.id === b);

  if (item) {
    const socket = one ?? two;

    return socket && item.watts > 0 && (socket.kind === 'outlet' || socket.kind === 'light') ? { ...doc, items: doc.items.map((i) => (i === item ? { ...i, plug: socket.id } : i)) } : null;
  }

  if (!one || !two || one === two) {
    return null;
  }

  const sw = [one, two].find((d) => d.kind === 'switch');
  const light = [one, two].find(isLight);
  const change = (d: Device, next: Partial<Device>): HouseDoc => ({ ...doc, devices: doc.devices.map((q) => (q === d ? { ...q, ...next } : q)) });

  if (sw && light) {
    // The switch comes back to life if it was loose.
    const next = change(sw, { controls: sw.controls.includes(light.id) ? sw.controls : [...sw.controls, light.id], ...(sw.feed === 'off' ? { feed: 'auto' as const, from: '' } : {}) });

    return sw.feed === 'splice' ? carryOn(next, sw.id, [light.id]) : next;
  }

  const [from, to] = two.kind === 'board' ? [two, one] : [one, two];

  if (to.kind === 'board' || loops(doc.devices, to.id, from.id)) {
    return null;
  }

  if (to.kind === 'switch' && from.kind !== 'board') {
    return carryOn(change(to, { feed: 'splice', from: from.id }), to.id, to.controls);
  }

  const own = from.kind === 'board' || (from.kind === 'switch' && from.controls.length === 0);

  return change(to, { feed: own ? 'path' : 'splice', from: from.id });
}

/** The lights go on from the switch, on the wires that reach it. A light that is itself the source of the switch stays as it is. */
function carryOn(doc: HouseDoc, sw: string, lights: string[]): HouseDoc {
  return { ...doc, devices: doc.devices.map((d) => (lights.includes(d.id) && !loops(doc.devices, d.id, sw) ? { ...d, feed: 'splice', from: sw } : d)) };
}

/** Undoes a connection between two things. `runs` are the conduits in place, so the ones the app chose can be undone too. Null when they are not joined. */
export function unjoin(doc: HouseDoc, a: string, b: string, runs: { a: string; b: string }[] = []): HouseDoc | null {
  const item = doc.items.find((i) => (i.id === a && i.plug === b) || (i.id === b && i.plug === a));

  if (item) {
    return detach(doc, item.id);
  }

  const sw = doc.devices.find((d) => d.kind === 'switch' && ((d.id === a && d.controls.includes(b)) || (d.id === b && d.controls.includes(a))));

  if (sw) {
    return { ...doc, devices: doc.devices.map((d) => (d === sw ? { ...d, controls: d.controls.filter((c) => c !== a && c !== b) } : (d.id === a || d.id === b) && d.feed === 'splice' && d.from === sw.id ? { ...d, feed: 'off', from: '' } : d)) };
  }

  const end = doc.devices.find((d) => loose(d) && ((d.id === b && d.from === a) || (d.id === a && d.from === b)))?.id ?? runs.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))?.b;

  return end ? detach(doc, end) : null;
}

/** Leaves a point without wires, or a gadget out of the socket. */
export function detach(doc: HouseDoc, id: string): HouseDoc {
  return {
    ...doc,
    devices: doc.devices.map((d) => (d.id === id && d.kind !== 'board' ? { ...d, feed: 'off', from: '' } : d)),
    items: doc.items.map((i) => (i.id === id ? { ...i, plug: '' } : i)),
  };
}
