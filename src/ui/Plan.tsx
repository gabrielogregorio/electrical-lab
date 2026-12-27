import { localMark, tr } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ROLE_NAMES, SLACK, type CircuitKind, type Conduit, type Project } from '../house/electrical';
import { OPENING_SIZES, addWall, moveCorner, moveMany, moveWall, placeDevice, placeOpening, snap, snapCorner } from '../house/edit';
import { devicePoint, newDevice, nextHouseId, offWall, onCeiling, wallLength, wallPoint, type Device, type DeviceKind, type HouseDoc, type Item, type Opening, type Wall } from '../house/model';
import { detach, join, loops, unjoin } from '../house/feed';
import { ITEMS, newItem } from '../house/items';
import type { Problem } from '../house/problems';
import { hiddenIds, lockedIds } from '../house/sheets';
import { inside, type Point, type Room } from '../house/rooms';
import { ProblemMarks, type Spot } from './Marks';

export type HouseTool = { kind: 'select' | 'wall' | 'room' | 'measure' | 'link' | 'unlink' } | { kind: 'item'; item: string; turn: number } | { kind: 'opening'; opening: Opening['kind'] } | { kind: 'device'; device: DeviceKind; extra: Partial<Device> };
export type Layer = 'dims' | 'points' | 'conduits' | 'wires' | 'lengths' | 'cuts' | 'items';

/** What the drawing needs from a document, already cut to one floor. */
export interface FloorStore {
  readonly doc: HouseDoc;
  selection: Set<string>;
  commit: (next: HouseDoc) => void;
  select: (ids: Iterable<string>) => void;
}

/** Validated on the paper colour. */
export const KIND_COLORS: Record<CircuitKind, string> = { lighting: '#2a78d6', outlets: '#c2571a', wet: '#178a5f', dedicated: '#a8499c' };
export const KIND_NAMES: Record<CircuitKind, string> = { lighting: tr('Lighting'), outlets: tr('Outlets'), wet: tr('Wet-area outlets'), dedicated: tr('Dedicated use') };
const PREFIX: Record<DeviceKind, string> = { light: 'L', sconce: 'AR', switch: 'S', outlet: 'T', appliance: 'E', board: 'QD' };

export const metres = (cm: number, digits = 2): string => localMark((cm / 100).toFixed(digits));
/** Nominal section, written as on the cable: 1,5 and 10. */
export const gauge = (section: number): string => localMark(section);
export const decimal = (v: number, digits = 1): string => localMark(v.toFixed(digits));

/** a, b, c... for each commanded light, as in a drawn plan. */
export function lightLetters(doc: HouseDoc): Map<string, string> {
  const letters = new Map<string, string>();
  doc.devices.filter((d) => d.kind === 'light' || d.kind === 'sconce').forEach((d, k) => letters.set(d.id, String.fromCharCode(97 + (k % 26)) + (k >= 26 ? Math.floor(k / 26) : '')));

  return letters;
}

/** Direction from the wall into the room, in degrees. */
function facing(doc: HouseDoc, d: Device): number {
  const w = doc.walls.find((q) => q.id === d.wall);

  if (!w) {
    return 0;
  }

  const [x, y] = wallPoint(w, d.at, 0);
  const [a, b] = wallPoint(w, d.at, d.side * 10);

  return (Math.atan2(b - y, a - x) * 180) / Math.PI;
}

export function DeviceMark({ doc, d, letters, color, picked, dead }: { doc: HouseDoc; d: Device; letters: Map<string, string>; color: string; picked: boolean; dead?: boolean }): React.ReactNode {
  const [x, y] = devicePoint(doc, d);
  const angle = facing(doc, d);
  const rad = (angle * Math.PI) / 180;
  const [tx, ty] = offWall(d) ? [0, 0] : [Math.cos(rad) * 17, Math.sin(rad) * 17];
  const label = (text: string, dx: number, dy: number, size = 13): React.ReactNode => <text x={dx} y={dy + size * 0.35} fontSize={size} textAnchor="middle" className="tag">{text}</text>;
  const stroke = picked ? '#1c2a24' : color;

  return (
    <g transform={`translate(${x} ${y})`} data-id={d.id} className="item" stroke={stroke} strokeWidth={picked ? 4 : 2.4} strokeDasharray={dead ? '4 3' : undefined} fill="#eef0ea">
      <title>{d.name || d.id}</title>
      {d.kind === 'light' && <><circle r="15" /><path d="M-10.6-10.6 10.6 10.6M-10.6 10.6 10.6-10.6" strokeWidth="1.4" /><g transform="translate(24 -12)">{label(letters.get(d.id) ?? '', 0, 0, 15)}</g></>}
      {d.kind === 'outlet' && offWall(d) && <>{onCeiling(d) ? <circle r="14" /> : <rect x="-13" y="-13" width="26" height="26" />}<path d="M-8 7H8L0-8Z" /></>}
      {!offWall(d) && (
        <g transform={`rotate(${angle})`}>
          {d.kind === 'sconce' && <path d="M0-11A11 11 0 0 1 0 11Z" />}
          {d.kind === 'switch' && <><path d="M0 0H6" /><circle cx="12" r="6.5" /></>}
          {d.kind === 'outlet' && <><path d="M0 0H5M5-9V9L20 0Z" />{d.height > 60 && <path d={d.height > 150 ? 'M5-9V9L20 0Z' : 'M5 0V9L20 0Z'} fill={stroke} />}</>}
          {d.kind === 'appliance' && <path d="M0-11H22V11H0Z" />}
          {d.kind === 'board' && <><path d="M0-22H13V22H0Z" /><path d="M0-22H13L0 22Z" fill={stroke} /></>}
        </g>
      )}
      {d.kind === 'switch' && label(d.controls.map((c) => letters.get(c) ?? '').join(''), tx * 1.75, ty * 1.75, 14)}
      {d.kind === 'sconce' && label(letters.get(d.id) ?? '', tx * 1.4, ty * 1.4, 13)}
      {d.kind === 'appliance' && <text x={tx * 1.7} y={ty * 2.1 + 4} fontSize="11" textAnchor={Math.abs(tx) < 5 ? 'middle' : tx > 0 ? 'start' : 'end'} className="tag">{d.name || d.id}</text>}
      {d.kind === 'board' && label('QD', tx * 1.7, ty * 1.7, 14)}
    </g>
  );
}

export function OpeningMark({ wall, o, picked }: { wall: Wall; o: Opening; picked: boolean }): React.ReactNode {
  const [x, y] = wallPoint(wall, o.at);
  const angle = (Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180) / Math.PI;
  const w = o.width;
  const t = wall.thick;

  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} data-id={o.id} className="item" stroke={picked ? '#c76a2c' : '#33413a'} strokeWidth={picked ? 3 : 1.6} fill="none">
      <rect x={-w / 2} y={-t / 2 - 0.6} width={w} height={t + 1.2} fill="#eef0ea" stroke="none" />
      {o.kind === 'door' && <><path d={`M${-w / 2} ${t / 2}V${t / 2 + w}`} strokeWidth="3.4" /><path d={`M${-w / 2} ${t / 2 + w}A${w} ${w} 0 0 0 ${w / 2} ${t / 2}`} strokeDasharray="5 4" /></>}
      {o.kind === 'window' && <path d={`M${-w / 2} ${-t / 2}H${w / 2}V${t / 2}H${-w / 2}ZM${-w / 2} 0H${w / 2}`} />}
      {o.kind === 'gap' && <path d={`M${-w / 2} ${-t / 2}H${w / 2}M${-w / 2} ${t / 2}H${w / 2}`} strokeDasharray="6 5" />}
      <rect x={-w / 2} y={-t / 2 - 4} width={w} height={t + 8} fill="transparent" stroke="none" />
    </g>
  );
}

/** Metres of every wire in a conduit, with the slack of the boxes: "2F 1N 1T 2,5 mm²". */
export function wireSummary(c: Conduit): string {
  const letters = { phase: 'F', neutral: 'N', earth: 'T', switched: 'R', traveler: 'V' };
  const bySection = new Map<number, Map<string, number>>();
  c.wires.forEach((w) => {
    const row = bySection.get(w.section) ?? new Map<string, number>();
    row.set(letters[w.role], (row.get(letters[w.role]) ?? 0) + w.count);
    bySection.set(w.section, row);
  });

  return [...bySection].map(([section, row]) => `${[...row].map(([l, n]) => `${n}${l}`).join(' ')} ${gauge(section)} mm²`).join(' + ');
}

export const wireMetres = (c: Conduit): number => c.wires.reduce((n, w) => n + w.count, 0) * (c.length + SLACK);

export function ItemMark({ item, picked, faint }: { item: Item; picked: boolean; faint?: boolean }): React.ReactNode {
  const k = ITEMS[item.type];
  const off = k.watts > 0 && !item.on;
  const size = Math.min(12, Math.max(k.w, k.d) / 5 + 4);

  return (
    <g transform={`translate(${item.x} ${item.y})`} data-id={item.id} className="item" opacity={faint ? 0.6 : 1}>
      <title>{`${item.name || k.label}${item.watts ? `, ${item.watts} W` : ''}`}</title>
      <g transform={`rotate(${item.turn})`} stroke={picked ? '#c76a2c' : '#6b7a72'} strokeWidth={picked ? 3 : 1.4} fill={off ? '#e3e6df' : k.watts ? '#fbf3e6' : '#e9ece5'} strokeDasharray={k.ceiling ? '6 4' : undefined}>
        {k.ceiling
          ? <><circle r={k.w / 2} fillOpacity=".25" />{[0, 90, 180, 270].map((a) => <path key={a} d={`M0 0L${k.w / 2 - 4} -7V7Z`} transform={`rotate(${a})`} strokeDasharray="none" />)}</>
          : <rect x={-k.w / 2} y={-k.d / 2} width={k.w} height={k.d} rx="3" />}
        {item.type === 'stairs' && Array.from({ length: 9 }, (_, n) => <path key={n} d={`M${-k.w / 2} ${-k.d / 2 + ((n + 1) * k.d) / 10}H${k.w / 2}`} strokeWidth="1" />)}
        {item.type.endsWith('bed') && <rect x={-k.w / 2 + 8} y={-k.d / 2 + 8} width={k.w - 16} height="32" rx="6" />}
      </g>
      <text y={size * 0.35} fontSize={size} textAnchor="middle" className="tag" pointerEvents="none">{item.name || k.label}</text>
    </g>
  );
}

type Drag =
  | { kind: 'box'; x: number; y: number }
  | { kind: 'group'; id: string; x: number; y: number }
  | { kind: 'pan'; x: number; y: number; vx: number; vy: number }
  | { kind: 'item'; id: string; x: number; y: number }
  | { kind: 'corner'; x: number; y: number };

interface View {
  x: number;
  y: number;
  /** cm per pixel */
  k: number;
}

export function planBounds(doc: HouseDoc): [number, number, number, number] {
  const xs = doc.walls.flatMap((w) => [w.x1, w.x2]);
  const ys = doc.walls.flatMap((w) => [w.y1, w.y2]);

  return xs.length === 0 ? [0, 0, 1000, 700] : [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function Plan({ store, floor, under, project, preview, setPreview, tool, setTool, layers, fit, problems, focus, onCut }: { onCut: (conduit: Conduit) => void; problems: Problem[] | null; focus: { id: string; n: number }; store: FloorStore; floor: number; under: Wall[]; project: Project; preview: HouseDoc | null; setPreview: (d: HouseDoc | null) => void; tool: HouseTool; setTool: (t: HouseTool) => void; layers: Set<Layer>; fit: number }): React.ReactNode {
  const doc = preview ?? store.doc;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const focused = useRef(focus.n);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState<[number, number]>([800, 600]);
  const [start, setStart] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [tape, setTape] = useState<Point[]>([]);
  /** First end of a connection being made by hand. */
  const [end, setEnd] = useState<string | null>(null);
  const [frame, setFrame] = useState<Point | null>(null);
  const rooms = project.rooms.filter((q) => q.floor === floor);
  const hidden = useMemo(() => hiddenIds(doc), [doc]);
  const locked = useMemo(() => lockedIds(doc), [doc]);
  const letters = useMemo(() => lightLetters(doc), [doc]);
  const circuitOf = useMemo(() => new Map(project.circuits.flatMap((c) => c.devices.map((d) => [d, c] as const))), [project]);

  useEffect(() => {
    const el = svg.current!;
    const o = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    o.observe(el);
    // React listens to the wheel passively, which would not stop the page zoom.
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) => {
        const k = Math.min(Math.max(v.k * Math.exp(e.deltaY * 0.0014), 0.15), 12);
        const [px, py] = [e.clientX - r.left, e.clientY - r.top];

        return { k, x: v.x + px * (v.k - k), y: v.y + py * (v.k - k) };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });

    return () => {
      o.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  useEffect(() => {
    const [a, b, c, d] = planBounds(store.doc);
    const el = svg.current!;
    const k = Math.max((c - a + 220) / el.clientWidth, (d - b + 200) / el.clientHeight);
    setView({ k, x: (a + c) / 2 - (el.clientWidth * k) / 2, y: (b + d) / 2 - (el.clientHeight * k) / 2 });
  }, [fit]);

  useEffect(() => setTape([]), [floor]);

  useEffect(() => {
    const at = focused.current === focus.n ? undefined : spotOf(focus.id)?.at;

    // The target may be on another floor, which only shows up a moment later.
    if (at) {
      focused.current = focus.n;
      setView((v) => ({ ...v, x: at[0] - (size[0] * v.k) / 2, y: at[1] - (size[1] * v.k) / 2 }));
    }
  }, [focus, floor]);

  useEffect(() => {
    if (tool.kind !== 'wall') {
      setStart(null);
    }

    if (tool.kind !== 'measure') {
      setTape([]);
    }

    setEnd(null);
  }, [tool]);

  const world = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect();

    return [view.x + (e.clientX - r.left) * view.k, view.y + (e.clientY - r.top) * view.k];
  };
  const reach = Math.max(12, 10 * view.k);

  /** Where a thing of this floor is, whatever its type. */
  function spotOf(id: string): Omit<Spot, 'problems'> | null {
    const device = doc.devices.find((d) => d.id === id);
    const item = doc.items.find((i) => i.id === id);
    const wall = doc.walls.find((w) => w.id === id);
    const room = rooms.find((r) => r.id === id || r.tag?.id === id);
    const conduit = project.conduits.find((c) => c.id === id);

    if (device) {
      return { id, at: devicePoint(doc, device, offWall(device) ? 0 : 8) };
    }

    if (item) {
      return { id, at: [item.x, item.y] };
    }

    if (wall) {
      const [t, len] = [wall.thick / 2 + 4, wallLength(wall)];

      return { id, at: wallPoint(wall, len / 2), shape: [wallPoint(wall, 0, -t), wallPoint(wall, len, -t), wallPoint(wall, len, t), wallPoint(wall, 0, t)] };
    }

    if (room) {
      return { id, at: room.center, shape: room.polygon, corner: room.polygon.reduce((a, b) => (b[0] + b[1] < a[0] + a[1] ? b : a)) };
    }

    return conduit ? spotOf(conduit.a) ?? spotOf(conduit.b) : null;
  }

  /** The house with the thing of the current tool placed at a spot. */
  const placeAt = (p: Point): { doc: HouseDoc; id: string } | null => {
    const base = store.doc;

    if (tool.kind === 'opening') {
      const id = nextHouseId(base, 'A');
      const o = placeOpening(base, { id, wall: '', kind: tool.opening, at: 0, ...OPENING_SIZES[tool.opening] }, ...p);

      return o && { id, doc: { ...base, openings: [...base.openings, o] } };
    }

    if (tool.kind === 'item') {
      const item = newItem(base, rooms, tool.item, snap(p[0]), snap(p[1]), tool.turn);

      return { id: item.id, doc: { ...base, items: [...base.items, item] } };
    }

    if (tool.kind === 'device') {
      const id = nextHouseId(base, PREFIX[tool.device]);
      const d = placeDevice(base, newDevice(tool.device, { ...tool.extra, id, feed: tool.device === 'board' ? 'auto' : base.settings.newPoints }), ...p);

      return d && { id, doc: { ...base, devices: [...base.devices, d] } };
    }

    return null;
  };
  const ghost = cursor && placeAt(cursor);

  /** Ids whose place falls inside a rectangle drawn on the plan. */
  const within = (a: Point, b: Point): string[] => {
    const ok = ([x, y]: Point): boolean => x >= Math.min(a[0], b[0]) && x <= Math.max(a[0], b[0]) && y >= Math.min(a[1], b[1]) && y <= Math.max(a[1], b[1]);
    const d = store.doc;

    return [
      ...d.walls.filter((w) => ok([w.x1, w.y1]) && ok([w.x2, w.y2])),
      ...d.openings.filter((o) => ok(wallPoint(d.walls.find((w) => w.id === o.wall)!, o.at))),
      ...d.rooms.filter((r) => ok([r.x, r.y])),
      ...d.devices.filter((q) => ok(devicePoint(d, q))),
      ...d.items.filter((i) => ok([i.x, i.y])),
    ].map((q) => q.id).filter((id) => !hidden.has(id) && !locked.has(id));
  };

  /** Point or gadget closest to the pointer. */
  const terminal = (p: Point): string | null => {
    const d = store.doc;
    const list = [...d.devices.map((q): [string, Point] => [q.id, devicePoint(d, q, offWall(q) ? 0 : 8)]), ...(layers.has('items') ? d.items.filter((i) => i.watts > 0).map((i): [string, Point] => [i.id, [i.x, i.y]]) : [])].filter(([id]) => !hidden.has(id)).map(([id, q]): [string, number] => [id, Math.hypot(q[0] - p[0], q[1] - p[1])]).sort((a, b) => a[1] - b[1]);

    return list[0] && list[0][1] < Math.max(26, 18 * view.k) ? list[0][0] : null;
  };

  const attach = (a: string, b: string): void => {
    const d = store.doc;
    // Pulling the same connection again undoes it. A run the app chose becomes a choice first.
    const next = tool.kind === 'unlink' ? unjoin(d, a, b, project.conduits) : unjoin(d, a, b) ?? join(d, a, b);
    setEnd(null);

    if (next) {
      store.selection = new Set([b]);
      store.commit(next);
    }
  };

  const down = (e: React.PointerEvent): void => {
    svg.current!.setPointerCapture(e.pointerId);
    const [x, y] = world(e);

    if (e.button === 1 || e.button === 2) {
      drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };

      return;
    }

    if (tool.kind === 'wall') {
      const p = snapCorner(store.doc, x, y, reach, start ?? undefined);

      if (start) {
        const closes = store.doc.walls.some((w) => (w.x1 === p[0] && w.y1 === p[1]) || (w.x2 === p[0] && w.y2 === p[1]));
        store.commit(addWall(store.doc, ...start, ...p));
        setStart(closes ? null : p);
      } else {
        setStart(p);
      }

      return;
    }

    if (tool.kind === 'link' || tool.kind === 'unlink') {
      const id = terminal([x, y]);
      const run = !id && !end && project.conduits.find((c) => c.id === (e.target as Element).closest('[data-id]')?.getAttribute('data-id'));

      if (run) {
        onCut(run);

        return;
      }

      // Both click, click and press, drag, release work.
      if (end && id && id !== end) {
        attach(end, id);
      } else {
        setEnd(id);
      }

      return;
    }

    if (tool.kind === 'measure') {
      const p = snapCorner(store.doc, x, y, reach);
      setTape(tape.length === 1 ? [tape[0], p] : [p]);

      return;
    }

    if (tool.kind === 'room') {
      const room = rooms.find((r) => inside(r.polygon, x, y));

      if (room?.tag) {
        store.select([room.tag.id]);
      } else if (room) {
        const id = nextHouseId(store.doc, 'C');
        store.selection = new Set([id]);
        store.commit({ ...store.doc, rooms: [...store.doc.rooms, { id, x: Math.round(x), y: Math.round(y), name: tr('New room'), use: 'other', floor }] });
      }

      setTool({ kind: 'select' });

      return;
    }

    // From the press itself: a tap or a quick click comes before the ghost is drawn there.
    const placed = placeAt([x, y]);

    if (placed) {
      drag.current = null;
      store.selection = new Set([placed.id]);
      store.commit(placed.doc);

      return;
    }

    if (tool.kind !== 'select') {
      return;
    }

    const el = (e.target as Element).closest('[data-id],[data-corner]');
    const corner = el?.getAttribute('data-corner');

    if (corner) {
      const [cx, cy] = corner.split(',').map(Number);
      drag.current = { kind: 'corner', x: cx, y: cy };

      return;
    }

    const hit = el?.getAttribute('data-id');
    const id = hit && locked.has(hit) ? null : hit;

    if (!id && e.shiftKey) {
      drag.current = { kind: 'box', x, y };
      setFrame([x, y]);

      return;
    }

    if (!id) {
      store.select([]);
      drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };

      return;
    }

    // With a switch selected, Shift + click on a light links or unlinks it.
    const sw = store.doc.devices.find((d) => d.kind === 'switch' && store.selection.has(d.id));

    if (e.shiftKey && sw && letters.has(id)) {
      store.commit({ ...store.doc, devices: store.doc.devices.map((d) => (d === sw ? { ...d, controls: d.controls.includes(id) ? d.controls.filter((c) => c !== id) : [...d.controls, id] } : d)) });

      return;
    }

    const gadget = store.doc.items.find((q) => store.selection.has(q.id));
    const socket = store.doc.devices.find((d) => d.id === id && (d.kind === 'outlet' || d.kind === 'light'));

    // With a gadget selected, Shift + click on an outlet plugs it in there.
    if (e.shiftKey && gadget && gadget.watts > 0 && socket) {
      store.commit({ ...store.doc, items: store.doc.items.map((q) => (q === gadget ? { ...q, plug: q.plug === id ? '' : id } : q)) });

      return;
    }

    const own = store.selection.size === 1 ? store.doc.devices.find((d) => store.selection.has(d.id)) : undefined;
    const source = store.doc.devices.find((d) => d.id === id);

    // With a point selected, Shift + click on another one takes the power from there.
    if (e.shiftKey && own && own.kind !== 'board' && source && source !== own) {
      if (!loops(store.doc.devices, own.id, id)) {
        const same = own.from === id;
        store.commit((!same && own.kind === 'switch' && source.kind !== 'board' && join(store.doc, id, own.id)) || { ...store.doc, devices: store.doc.devices.map((d) => (d === own ? { ...d, feed: same ? 'auto' : d.feed === 'splice' && source.kind !== 'board' ? 'splice' : 'path', from: same ? '' : id } : d)) });
      }

      return;
    }

    if (e.shiftKey && !source && store.doc.rooms.some((r) => r.id === id)) {
      drag.current = { kind: 'box', x, y };
      setFrame([x, y]);

      return;
    }

    if (e.ctrlKey || e.metaKey) {
      store.select(store.selection.has(id) ? [...store.selection].filter((q) => q !== id) : [...store.selection, id]);

      return;
    }

    if (store.selection.size > 1 && store.selection.has(id)) {
      drag.current = { kind: 'group', id, x, y };

      return;
    }

    store.select([id]);
    drag.current = { kind: 'item', id, x, y };
  };

  /** Walls of a locked layer stay put, even when a neighbour would stretch them. */
  const show = (next: HouseDoc): void => {
    const held = next.walls.every((w) => {
      const old = locked.has(w.id) && store.doc.walls.find((q) => q.id === w.id);

      return !old || (old.x1 === w.x1 && old.y1 === w.y1 && old.x2 === w.x2 && old.y2 === w.y2);
    });

    if (held) {
      setPreview(next);
    }
  };

  const move = (e: React.PointerEvent): void => {
    const p = world(e);
    const d = drag.current;
    setCursor(p);

    if (d?.kind === 'pan') {
      setView((v) => ({ ...v, x: d.vx - (e.clientX - d.x) * v.k, y: d.vy - (e.clientY - d.y) * v.k }));
    } else if (d?.kind === 'corner') {
      const others = { ...store.doc, walls: store.doc.walls.filter((w) => !((w.x1 === d.x && w.y1 === d.y) || (w.x2 === d.x && w.y2 === d.y))) };
      show(moveCorner(store.doc, d.x, d.y, ...snapCorner(others, ...p, reach)));
    } else if (d?.kind === 'group' && Math.hypot(p[0] - d.x, p[1] - d.y) > 4 * view.k) {
      show(moveMany(store.doc, store.selection, snap(p[0] - d.x), snap(p[1] - d.y)));
    } else if (d?.kind === 'item' && Math.hypot(p[0] - d.x, p[1] - d.y) > 4 * view.k) {
      const base = store.doc;
      const device = base.devices.find((q) => q.id === d.id);
      const opening = base.openings.find((q) => q.id === d.id);
      const tag = base.rooms.find((q) => q.id === d.id);
      const item = base.items.find((q) => q.id === d.id);

      if (device) {
        const next = placeDevice(base, device, ...p);
        setPreview(next && { ...base, devices: base.devices.map((q) => (q === device ? next : q)) });
      } else if (opening) {
        const next = placeOpening(base, opening, ...p);
        setPreview(next && { ...base, openings: base.openings.map((q) => (q === opening ? next : q)) });
      } else if (item) {
        setPreview({ ...base, items: base.items.map((q) => (q === item ? { ...q, x: snap(item.x + p[0] - d.x), y: snap(item.y + p[1] - d.y) } : q)) });
      } else if (tag) {
        setPreview({ ...base, rooms: base.rooms.map((q) => (q === tag ? { ...q, x: Math.round(p[0]), y: Math.round(p[1]) } : q)) });
      } else if (base.walls.some((q) => q.id === d.id)) {
        show(moveWall(base, d.id, p[0] - d.x, p[1] - d.y));
      }
    }
  };

  const up = (e: React.PointerEvent): void => {
    const d = drag.current;
    drag.current = null;

    if ((tool.kind === 'link' || tool.kind === 'unlink') && end) {
      const id = terminal(world(e));

      if (id && id !== end) {
        attach(end, id);
      } else if (tool.kind === 'unlink') {
        // A plain click lets go of the point itself.
        setEnd(null);

        if (id && store.doc.devices.find((q) => q.id === id)?.kind !== 'board') {
          store.selection = new Set([id]);
          store.commit(detach(store.doc, id));
        }
      }
    }

    if (d?.kind === 'box') {
      setFrame(null);
      store.select(cursor ? within([d.x, d.y], cursor) : []);
    } else if (d?.kind === 'group' && !preview) {
      store.select([d.id]);
    }

    if (preview) {
      store.commit(preview);
      setPreview(null);
    }
  };

  const whole = ghost?.doc ?? doc;
  const seen = <T extends { id: string }>(list: T[]): T[] => (hidden.size === 0 ? list : list.filter((q) => !hidden.has(q.id)));
  const shown = { ...whole, walls: seen(whole.walls), openings: seen(whole.openings), devices: seen(whole.devices), items: seen(whole.items) };
  const picked = store.selection;
  const wallsById = new Map(shown.walls.map((w) => [w.id, w]));
  const wallTip = tool.kind === 'wall' && cursor ? snapCorner(store.doc, ...cursor, reach, start ?? undefined) : null;
  const spots = [...new Set((problems ?? []).map((q) => q.target))].flatMap((id): Spot[] => {
    const spot = hidden.has(id) ? null : spotOf(id);

    return spot ? [{ ...spot, problems: problems!.filter((q) => q.target === id) }] : [];
  });
  const drop = layers.has('conduits') || layers.has('wires') || layers.has('lengths');

  return (
    <svg
      ref={svg}
      className="plan"
      data-drop=""
      viewBox={`${view.x} ${view.y} ${size[0] * view.k} ${size[1] * view.k}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => setCursor(null)}
      onContextMenu={(e) => e.preventDefault()}
      style={{ cursor: tool.kind === 'select' ? undefined : 'crosshair' }}
      role="application"
      aria-label={tr('Floor plan')}
    >
      <defs>
        <pattern id="g50" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="#dfe3da" strokeWidth={view.k} /></pattern>
        <pattern id="g100" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M100 0H0V100" fill="none" stroke="#cfd5ca" strokeWidth={view.k} /></pattern>
        <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#f6d9cd" /><path d="M0 0V7" stroke="#b4402a" strokeWidth="3" /></pattern>
      </defs>
      {view.k < 3 && <rect x={view.x} y={view.y} width={size[0] * view.k} height={size[1] * view.k} fill="url(#g50)" />}
      <rect x={view.x} y={view.y} width={size[0] * view.k} height={size[1] * view.k} fill="url(#g100)" />
      {rooms.map((r) => <RoomMark key={r.id} room={r} picked={!!r.tag && picked.has(r.tag.id)} />)}
      <g strokeLinecap="square" stroke="#c3cbbf" pointerEvents="none">{under.map((w) => <line key={w.id} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} strokeWidth={w.thick} />)}</g>
      {layers.has('items') && shown.items.map((i) => <ItemMark key={i.id} item={i} picked={picked.has(i.id)} />)}
      <g strokeLinecap="square">
        {shown.walls.map((w) => <line key={w.id} data-id={w.id} className="item" x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} strokeWidth={w.thick} stroke={picked.has(w.id) ? '#c76a2c' : w.structural ? '#1b2621' : '#54645b'} />)}
      </g>
      {layers.has('cuts') && project.cuts.map((c, k) => {
        const w = wallsById.get(c.wall);

        if (!w) {
          return null;
        }

        const [x, y] = wallPoint(w, (c.from + c.to) / 2, c.side * (w.thick / 2 - Math.min(c.depth, w.thick) / 2));

        return <rect key={k} x={-(c.to - c.from) / 2} y={-Math.min(c.depth, w.thick) / 2 - 1} width={(c.to - c.from)} height={Math.min(c.depth, w.thick) + 2} transform={`translate(${x} ${y}) rotate(${(Math.atan2(w.y2 - w.y1, w.x2 - w.x1) * 180) / Math.PI})`} fill="url(#hatch)" stroke="#b4402a" strokeWidth="1" pointerEvents="none" />;
      })}
      {shown.openings.map((o) => <OpeningMark key={o.id} wall={wallsById.get(o.wall)!} o={o} picked={picked.has(o.id)} />)}
      {layers.has('dims') && shown.walls.map((w) => {
        const len = wallLength(w);

        if (len < 150) {
          return null;
        }

        const angle = (Math.atan2(w.y2 - w.y1, w.x2 - w.x1) * 180) / Math.PI;
        const flip = angle > 90 || angle <= -90;
        const turned = flip ? angle + 180 : angle;
        const rad = (turned * Math.PI) / 180;
        const [cx, cy] = wallPoint(w, len / 2);
        const [a, b, c, d] = planBounds(shown);
        // The measure sits on the side of the wall that looks away from the middle of the house.
        const out = -Math.sin(rad) * (cx - (a + c) / 2) + Math.cos(rad) * (cy - (b + d) / 2) > 0;

        return <text key={w.id} transform={`translate(${cx} ${cy}) rotate(${turned})`} y={out ? w.thick / 2 + 17 : -w.thick / 2 - 7} textAnchor="middle" className="dim">{metres(len)}</text>;
      })}
      {drop && project.conduits.filter((c) => !hidden.has(c.a) && !hidden.has(c.b)).map((c) => {
        const a = doc.devices.find((d) => d.id === c.a);
        const b = doc.devices.find((d) => d.id === c.b);

        const own = a ?? b;

        // The other end is on the next floor: only the place where it crosses the slab shows here.
        if (own && c.via === 'riser') {
          const [x, y] = devicePoint(doc, own, 26);
          const other = c.a === own.id ? c.b : c.a;
          const up = own.floor === (project.floorOf.get(other) ?? 0) - 1;

          return (
            <g key={c.id} data-id={c.id} className="item" transform={`translate(${x} ${y})`} pointerEvents={['select', 'link', 'unlink'].includes(tool.kind) ? undefined : 'none'}>
              <title>{tr('{0}: {1} to {2}, DN {3}, {4} m', c.id, up ? tr('up') : tr('down'), other, c.dn, decimal(c.length))}</title>
              <circle r="11" fill="#fff" stroke={picked.has(c.id) ? '#c76a2c' : '#3a4a42'} strokeWidth={picked.has(c.id) ? 4 : 2} />
              <path d={up ? 'M0 6V-6M-4 -2L0 -6L4 -2' : 'M0 -6V6M-4 2L0 6L4 2'} fill="none" stroke="#3a4a42" strokeWidth="2" />
              {layers.has('lengths') && <text y="25" fontSize="11" textAnchor="middle" className="tag">{decimal(c.length)} m</text>}
            </g>
          );
        }

        if (!a || !b) {
          return null;
        }

        const p = devicePoint(doc, a);
        const q = devicePoint(doc, b);
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const bow = c.via === 'ceiling' ? Math.min(len * 0.12, 30) : c.via === 'floor' ? -Math.min(len * 0.12, 30) : 0;
        const mx = (p[0] + q[0]) / 2 - ((q[1] - p[1]) / len) * bow;
        const my = (p[1] + q[1]) / 2 + ((q[0] - p[0]) / len) * bow;
        const kinds = new Set(c.circuits.map((id) => project.circuits.find((s) => s.id === id)!.kind));
        const color = kinds.size === 1 ? KIND_COLORS[[...kinds][0]] : '#3a4a42';
        const tx = (p[0] + 2 * mx + q[0]) / 4;
        const ty = (p[1] + 2 * my + q[1]) / 4;

        return (
          <g key={c.id} pointerEvents={['select', 'link', 'unlink'].includes(tool.kind) ? undefined : 'none'} data-id={c.id} className="item conduit">
            <title>{tr('{0}: from {1} to {2}, DN {3}, {4} m\n{5}', c.id, c.a, c.b, c.dn, decimal(c.length), c.wires.map((w) => `${w.circuit}: ${w.count} ${ROLE_NAMES[w.role]} ${gauge(w.section)} mm²`).join('\n'))}</title>
            <path d={`M${p[0]} ${p[1]}Q${mx} ${my} ${q[0]} ${q[1]}`} fill="none" stroke="transparent" strokeWidth="14" />
            <path d={`M${p[0]} ${p[1]}Q${mx} ${my} ${q[0]} ${q[1]}`} fill="none" stroke={color} strokeWidth={picked.has(c.id) ? 6 : 2.6} strokeDasharray={c.via === 'wall' ? '9 5' : c.via === 'floor' ? '2 5' : undefined} />
            {layers.has('lengths') && len > 45 && <text x={tx} y={ty + 11} fontSize="10.5" textAnchor="middle" className="tag">{decimal(c.length)} m{len > 130 ? ` · ${wireSummary(c)}` : ''}</text>}
            {layers.has('wires') && len > 70 && <text x={tx} y={ty - 3} fontSize="11" textAnchor="middle" className="tag">{c.circuits.join(' ')} · ø{c.dn}</text>}
          </g>
        );
      })}
      {doc.devices.filter((d) => d.kind === 'switch' && (picked.has(d.id) || d.controls.some((c) => picked.has(c)))).flatMap((d) => d.controls.map((c) => {
        const light = doc.devices.find((q) => q.id === c);

        if (!light) {
          return null;
        }

        const [a, b] = devicePoint(doc, d);
        const [x, y] = devicePoint(doc, light);

        return <line key={d.id + c} x1={a} y1={b} x2={x} y2={y} stroke="#1c2a24" strokeWidth="2" strokeDasharray="3 6" pointerEvents="none" />;
      }))}
      {layers.has('items') && shown.items.filter((i) => i.plug && (picked.has(i.id) || picked.has(i.plug))).map((i) => {
        const d = shown.devices.find((q) => q.id === i.plug);

        if (!d) {
          return null;
        }

        const [x, y] = devicePoint(shown, d);

        return <path key={i.id} d={`M${i.x} ${i.y}L${x} ${y}`} stroke="#c76a2c" strokeWidth="2.5" strokeDasharray="2 5" strokeLinecap="round" pointerEvents="none" />;
      })}
      {rooms.map((r) => <RoomName key={r.id} room={r} />)}
      {layers.has('points') && shown.devices.map((d) => {
        const kind = circuitOf.get(d.id)?.kind;
        const viaLight = d.kind === 'switch' ? 'lighting' : kind;

        return <DeviceMark key={d.id} doc={shown} d={d} letters={letters} color={viaLight ? KIND_COLORS[viaLight] : '#33413a'} dead={project.dead.has(d.id)} picked={picked.has(d.id)} />;
      })}
      {problems && <ProblemMarks spots={spots} frame={[view.x, view.y, size[0] * view.k, size[1] * view.k]} picked={picked} k={view.k} />}
      {frame && cursor && <rect x={Math.min(frame[0], cursor[0])} y={Math.min(frame[1], cursor[1])} width={Math.abs(cursor[0] - frame[0])} height={Math.abs(cursor[1] - frame[1])} fill="#c76a2c" fillOpacity=".12" stroke="#c76a2c" strokeWidth={1.5 * view.k} strokeDasharray={`${6 * view.k} ${4 * view.k}`} pointerEvents="none" />}
      {tool.kind === 'select' && picked.size === 1 && shown.walls.filter((w) => picked.has(w.id) && !locked.has(w.id)).flatMap((w) => [[w.x1, w.y1], [w.x2, w.y2]].map(([x, y]) => <circle key={`${w.id}${x},${y}`} data-corner={`${x},${y}`} className="handle" cx={x} cy={y} r={7 * view.k} strokeWidth={2 * view.k} />))}
      {(tool.kind === 'link' || tool.kind === 'unlink') && cursor && ((): React.ReactNode => {
        const over = terminal(cursor);
        const a = end && spotOf(end)?.at;
        const b = (over && spotOf(over)?.at) || cursor;
        const off = tool.kind === 'unlink';
        const undo = end && over && over !== end && unjoin(store.doc, end, over, off ? project.conduits : []);
        const bad = end && over && over !== end && !undo && (off || !join(store.doc, end, over));
        const color = bad || undo || off ? '#c8321f' : '#c76a2c';

        return (
          <g pointerEvents="none">
            {a && <path d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} stroke={color} strokeWidth={4 * view.k} strokeDasharray={bad || undo || off ? `${6 * view.k} ${5 * view.k}` : undefined} />}
            {[a, over && b].map((q, n) => q && <circle key={n} cx={q[0]} cy={q[1]} r={Math.max(22, 13 * view.k)} fill="none" stroke={color} strokeWidth={3 * view.k} />)}
            {(bad || undo) && <text x={b[0]} y={b[1] - 26 * view.k} fontSize={14 * view.k} textAnchor="middle" className="tag strong">{undo ? tr('release to disconnect') : off ? tr('these two are not joined') : tr('this connection doesn\'t close')}</text>}
          </g>
        );
      })()}
      {wallTip && (
        <g pointerEvents="none">
          {start && <><line x1={start[0]} y1={start[1]} x2={wallTip[0]} y2={wallTip[1]} stroke="#c76a2c" strokeWidth="15" opacity=".7" /><text x={(start[0] + wallTip[0]) / 2 + 18} y={(start[1] + wallTip[1]) / 2 - 18} fontSize={15 * view.k} className="tag strong">{metres(Math.hypot(wallTip[0] - start[0], wallTip[1] - start[1]))} m</text></>}
          <circle cx={wallTip[0]} cy={wallTip[1]} r={6 * view.k} fill="#c76a2c" />
        </g>
      )}
      {tape.length > 0 && ((): React.ReactNode => {
        const [a] = tape;
        const b = tape[1] ?? (cursor ? snapCorner(store.doc, ...cursor, reach) : a);
        const cm = Math.hypot(b[0] - a[0], b[1] - a[1]);

        return (
          <g pointerEvents="none">
            <path d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} stroke="#c76a2c" strokeWidth={2.5 * view.k} />
            {[a, b].map(([x, y], n) => <circle key={n} cx={x} cy={y} r={4 * view.k} fill="#c76a2c" />)}
            <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - 10 * view.k} fontSize={15 * view.k} textAnchor="middle" className="tag strong">{metres(cm)} m</text>
          </g>
        );
      })()}
      {doc.walls.length === 0 && tool.kind !== 'wall' && <text x={view.x + (size[0] * view.k) / 2} y={view.y + (size[1] * view.k) / 2} fontSize={16 * view.k} textAnchor="middle" className="tag">{tr('Choose “Wall” on the left and click to mark each corner.')}</text>}
    </svg>
  );
}

function RoomMark({ room, picked }: { room: Room; picked: boolean }): React.ReactNode {
  return (
    <g data-id={room.tag?.id} className={room.tag ? 'item' : undefined}>
      <polygon points={room.polygon.map((p) => p.join(',')).join(' ')} fill={picked ? '#f3dfcf' : '#f7f8f4'} />
    </g>
  );
}

/** Drawn over the conduits, so the name stays readable. */
function RoomName({ room }: { room: Room }): React.ReactNode {
  const [x, y] = room.center;

  return (
    <g pointerEvents="none">
      <text x={x} y={y + 38} textAnchor="middle" fontSize="17" className="roomname">{room.tag ? room.name : tr('Unnamed')}</text>
      <text x={x} y={y + 55} textAnchor="middle" className="dim">{decimal(room.area, 2)} m²</text>
    </g>
  );
}

