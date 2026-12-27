import { tr } from '../i18n';
import type { Device, HouseDoc } from './model';

/** How a point gets its power: chosen by the calculation, through a chosen point, joined to the wires of a chosen point, or not at all. */
export type Feed = 'auto' | 'path' | 'splice' | 'off';

export interface Feeds {
  dead: Map<string, string>;
  /** Point → point its conduit has to come from. */
  parent: Map<string, string>;
  /** Spliced point → point that lends its circuit. */
  host: Map<string, string>;
}

const loose = (device: Device): boolean => device.feed === 'path' || device.feed === 'splice';

/** Would taking power from `from` close a loop that never gets to the board? */
export function loops(devices: Device[], id: string, from: string): boolean {
  const byId = new Map(devices.map((device) => [device.id, device]));
  const seen = new Set<string>();

  for (let at: string | undefined = from; at !== undefined && !seen.has(at); ) {
    if (at === id) {
      return true;
    }

    seen.add(at);
    const device = byId.get(at);
    at = device && loose(device) ? device.from : undefined;
  }

  return false;
}

export function readFeeds(doc: HouseDoc): Feeds {
  const byId = new Map(doc.devices.map((device) => [device.id, device]));
  const out: Feeds = { dead: new Map(), parent: new Map(), host: new Map() };
  const done = new Set<string>();
  const open = new Set<string>();
  const fail = (device: Device, reason: string): void => {
    out.dead.set(device.id, reason);
  };

  const visit = (device: Device): void => {
    if (done.has(device.id) || device.kind === 'board') {
      return;
    }

    open.add(device.id);
    settle(device);
    open.delete(device.id);
    done.add(device.id);
  };

  /** Point that owns the circuit behind `d`; empty when there is none. */
  const owner = (device: Device): string => {
    if (device.kind !== 'switch') {
      return out.host.get(device.id) ?? device.id;
    }

    const source = device.feed === 'splice' ? byId.get(device.from) : undefined;

    // Hung on the wires of another point: it passes that circuit on.
    if (source && source.kind !== 'board') {
      return owner(source);
    }

    for (const id of device.controls) {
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

  const settle = (device: Device): void => {
    if (device.feed === 'off') {
      fail(device, tr('left disconnected'));

      return;
    }

    if (!loose(device)) {
      return;
    }

    const source = byId.get(device.from);

    if (!source) {
      fail(device, tr('its source point no longer exists'));

      return;
    }

    if (open.has(source.id)) {
      fail(device, tr('the connection loops through {0} and never reaches the panel', source.id));

      return;
    }

    visit(source);

    if (out.dead.has(source.id)) {
      fail(device, tr('fed from {0}, which has no power', source.id));

      return;
    }

    // A switch has no load, and the board has no circuit to lend: both are only a path.
    if (device.feed === 'splice' && device.kind !== 'switch' && source.kind !== 'board') {
      const host = owner(source);

      // A light fed through a switch that has no borrowed circuit keeps its own.
      if (!host && source.controls.includes(device.id)) {
        out.parent.set(device.id, source.id);

        return;
      }

      if (!host) {
        fail(device, tr('{0} has no circuit to splice into', source.id));

        return;
      }

      out.host.set(device.id, host);
    }

    out.parent.set(device.id, source.id);
  };

  doc.devices.forEach(visit);

  return out;
}

/** The house without the points that have no power, which is what the calculation sees. */
export function powered(doc: HouseDoc, dead: Map<string, string>): HouseDoc {
  if (dead.size === 0) {
    return doc;
  }

  return { ...doc, devices: doc.devices.filter((device) => !dead.has(device.id)).map((device) => (device.controls.some((control) => dead.has(control)) ? { ...device, controls: device.controls.filter((control) => !dead.has(control)) } : device)) };
}

const isLight = (device: Device): boolean => device.kind === 'light' || device.kind === 'sconce';

/**
 * Joins two things by hand, from the one that has power to the one that will get it.
 * A switch and a light: the switch commands it, and feeds it when the switch itself hangs on another point. From the board: a run of its own. Between other points: the same wires go on.
 * Null when it makes no sense or would close a loop.
 */
export function join(doc: HouseDoc, source: string, target: string): HouseDoc | null {
  const [one, two] = [source, target].map((id) => doc.devices.find((device) => device.id === id));
  const item = doc.items.find((otherItem) => otherItem.id === source || otherItem.id === target);

  if (item) {
    const socket = one ?? two;

    return socket && item.watts > 0 && (socket.kind === 'outlet' || socket.kind === 'light') ? { ...doc, items: doc.items.map((otherItem) => (otherItem === item ? { ...otherItem, plug: socket.id } : otherItem)) } : null;
  }

  if (!one || !two || one === two) {
    return null;
  }

  const sw = [one, two].find((device) => device.kind === 'switch');
  const light = [one, two].find(isLight);
  const change = (otherDevice: Device, next: Partial<Device>): HouseDoc => ({ ...doc, devices: doc.devices.map((device) => (device === otherDevice ? { ...device, ...next } : device)) });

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
  return { ...doc, devices: doc.devices.map((device) => (lights.includes(device.id) && !loops(doc.devices, device.id, sw) ? { ...device, feed: 'splice', from: sw } : device)) };
}

/** Undoes a connection between two things. `runs` are the conduits in place, so the ones the app chose can be undone too. Null when they are not joined. */
export function unjoin(doc: HouseDoc, from: string, to: string, runs: { a: string; b: string }[] = []): HouseDoc | null {
  const item = doc.items.find((otherItem) => (otherItem.id === from && otherItem.plug === to) || (otherItem.id === to && otherItem.plug === from));

  if (item) {
    return detach(doc, item.id);
  }

  const sw = doc.devices.find((device) => device.kind === 'switch' && ((device.id === from && device.controls.includes(to)) || (device.id === to && device.controls.includes(from))));

  if (sw) {
    return { ...doc, devices: doc.devices.map((device) => (device === sw ? { ...device, controls: device.controls.filter((control) => control !== from && control !== to) } : (device.id === from || device.id === to) && device.feed === 'splice' && device.from === sw.id ? { ...device, feed: 'off', from: '' } : device)) };
  }

  const end = doc.devices.find((device) => loose(device) && ((device.id === to && device.from === from) || (device.id === from && device.from === to)))?.id ?? runs.find((run) => (run.a === from && run.b === to) || (run.a === to && run.b === from))?.b;

  return end ? detach(doc, end) : null;
}

export function detach(doc: HouseDoc, id: string): HouseDoc {
  return {
    ...doc,
    devices: doc.devices.map((device) => (device.id === id && device.kind !== 'board' ? { ...device, feed: 'off', from: '' } : device)),
    items: doc.items.map((item) => (item.id === id ? { ...item, plug: '' } : item)),
  };
}
