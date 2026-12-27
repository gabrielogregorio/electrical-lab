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
export const decimal = (value: number, digits = 1): string => localMark(value.toFixed(digits));

/** a, b, c... for each commanded light, as in a drawn plan. */
export function lightLetters(doc: HouseDoc): Map<string, string> {
  const letters = new Map<string, string>();
  doc.devices.filter((device) => device.kind === 'light' || device.kind === 'sconce').forEach((device, index) => letters.set(device.id, String.fromCharCode(97 + (index % 26)) + (index >= 26 ? Math.floor(index / 26) : '')));

  return letters;
}

/** Direction from the wall into the room, in degrees. */
function facing(doc: HouseDoc, device: Device): number {
  const otherWall = doc.walls.find((wall) => wall.id === device.wall);

  if (!otherWall) {
    return 0;
  }

  const [x, y] = wallPoint(otherWall, device.at, 0);
  const [startX, startY] = wallPoint(otherWall, device.at, device.side * 10);

  return (Math.atan2(startY - y, startX - x) * 180) / Math.PI;
}

export function DeviceMark({ doc, d: device, letters, color, picked, dead }: { doc: HouseDoc; d: Device; letters: Map<string, string>; color: string; picked: boolean; dead?: boolean }): React.ReactNode {
  const [x, y] = devicePoint(doc, device);
  const angle = facing(doc, device);
  const rad = (angle * Math.PI) / 180;
  const [tx, ty] = offWall(device) ? [0, 0] : [Math.cos(rad) * 17, Math.sin(rad) * 17];
  const label = (text: string, dx: number, dy: number, size = 13): React.ReactNode => <text x={dx} y={dy + size * 0.35} fontSize={size} textAnchor="middle" className="tag">{text}</text>;
  const stroke = picked ? '#161616' : color;

  return (
    <g transform={`translate(${x} ${y})`} data-id={device.id} className="item" stroke={stroke} strokeWidth={picked ? 4 : 2.4} strokeDasharray={dead ? '4 3' : undefined} fill="#f5f5f5">
      <title>{device.name || device.id}</title>
      {device.kind === 'light' && <><circle r="15" /><path d="M-10.6-10.6 10.6 10.6M-10.6 10.6 10.6-10.6" strokeWidth="1.4" /><g transform="translate(24 -12)">{label(letters.get(device.id) ?? '', 0, 0, 15)}</g></>}
      {device.kind === 'outlet' && offWall(device) && <>{onCeiling(device) ? <circle r="14" /> : <rect x="-13" y="-13" width="26" height="26" />}<path d="M-8 7H8L0-8Z" /></>}
      {!offWall(device) && (
        <g transform={`rotate(${angle})`}>
          {device.kind === 'sconce' && <path d="M0-11A11 11 0 0 1 0 11Z" />}
          {device.kind === 'switch' && <><path d="M0 0H6" /><circle cx="12" r="6.5" /></>}
          {device.kind === 'outlet' && <><path d="M0 0H5M5-9V9L20 0Z" />{device.height > 60 && <path d={device.height > 150 ? 'M5-9V9L20 0Z' : 'M5 0V9L20 0Z'} fill={stroke} />}</>}
          {device.kind === 'appliance' && <path d="M0-11H22V11H0Z" />}
          {device.kind === 'board' && <><path d="M0-22H13V22H0Z" /><path d="M0-22H13L0 22Z" fill={stroke} /></>}
        </g>
      )}
      {device.kind === 'switch' && label(device.controls.map((control) => letters.get(control) ?? '').join(''), tx * 1.75, ty * 1.75, 14)}
      {device.kind === 'sconce' && label(letters.get(device.id) ?? '', tx * 1.4, ty * 1.4, 13)}
      {device.kind === 'appliance' && <text x={tx * 1.7} y={ty * 2.1 + 4} fontSize="11" textAnchor={Math.abs(tx) < 5 ? 'middle' : tx > 0 ? 'start' : 'end'} className="tag">{device.name || device.id}</text>}
      {device.kind === 'board' && label('QD', tx * 1.7, ty * 1.7, 14)}
    </g>
  );
}

export function OpeningMark({ wall, o: opening, picked }: { wall: Wall; o: Opening; picked: boolean }): React.ReactNode {
  const [x, y] = wallPoint(wall, opening.at);
  const angle = (Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180) / Math.PI;
  const width = opening.width;
  const thick = wall.thick;

  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} data-id={opening.id} className="item" stroke={picked ? '#c76a2c' : '#3e3e3e'} strokeWidth={picked ? 3 : 1.6} fill="none">
      <rect x={-width / 2} y={-thick / 2 - 0.6} width={width} height={thick + 1.2} fill="#f5f5f5" stroke="none" />
      {opening.kind === 'door' && <><path d={`M${-width / 2} ${thick / 2}V${thick / 2 + width}`} strokeWidth="3.4" /><path d={`M${-width / 2} ${thick / 2 + width}A${width} ${width} 0 0 0 ${width / 2} ${thick / 2}`} strokeDasharray="5 4" /></>}
      {opening.kind === 'window' && <path d={`M${-width / 2} ${-thick / 2}H${width / 2}V${thick / 2}H${-width / 2}ZM${-width / 2} 0H${width / 2}`} />}
      {opening.kind === 'gap' && <path d={`M${-width / 2} ${-thick / 2}H${width / 2}M${-width / 2} ${thick / 2}H${width / 2}`} strokeDasharray="6 5" />}
      <rect x={-width / 2} y={-thick / 2 - 4} width={width} height={thick + 8} fill="transparent" stroke="none" />
    </g>
  );
}

/** Metres of every wire in a conduit, with the slack of the boxes: "2F 1N 1T 2,5 mm²". */
export function wireSummary(conduit: Conduit): string {
  const letters = { phase: 'F', neutral: 'N', earth: 'T', switched: 'R', traveler: 'V' };
  const bySection = new Map<number, Map<string, number>>();
  conduit.wires.forEach((run) => {
    const row = bySection.get(run.section) ?? new Map<string, number>();
    row.set(letters[run.role], (row.get(letters[run.role]) ?? 0) + run.count);
    bySection.set(run.section, row);
  });

  return [...bySection].map(([section, row]) => `${[...row].map(([letter, count]) => `${count}${letter}`).join(' ')} ${gauge(section)} mm²`).join(' + ');
}

export const wireMetres = (conduit: Conduit): number => conduit.wires.reduce((total, run) => total + run.count, 0) * (conduit.length + SLACK);

export function ItemMark({ item, picked, faint }: { item: Item; picked: boolean; faint?: boolean }): React.ReactNode {
  const kind = ITEMS[item.type];
  const off = kind.watts > 0 && !item.on;
  const size = Math.min(12, Math.max(kind.w, kind.d) / 5 + 4);

  return (
    <g transform={`translate(${item.x} ${item.y})`} data-id={item.id} className="item" opacity={faint ? 0.6 : 1}>
      <title>{`${item.name || kind.label}${item.watts ? `, ${item.watts} W` : ''}`}</title>
      <g transform={`rotate(${item.turn})`} stroke={picked ? '#c76a2c' : '#767676'} strokeWidth={picked ? 3 : 1.4} fill={off ? '#e5e5e5' : kind.watts ? '#fbf3e6' : '#ebebeb'} strokeDasharray={kind.ceiling ? '6 4' : undefined}>
        {kind.ceiling
          ? <><circle r={kind.w / 2} fillOpacity=".25" />{[0, 90, 180, 270].map((angle) => <path key={angle} d={`M0 0L${kind.w / 2 - 4} -7V7Z`} transform={`rotate(${angle})`} strokeDasharray="none" />)}</>
          : <rect x={-kind.w / 2} y={-kind.d / 2} width={kind.w} height={kind.d} rx="3" />}
        {item.type === 'stairs' && Array.from({ length: 9 }, (_, index) => <path key={index} d={`M${-kind.w / 2} ${-kind.d / 2 + ((index + 1) * kind.d) / 10}H${kind.w / 2}`} strokeWidth="1" />)}
        {item.type.endsWith('bed') && <rect x={-kind.w / 2 + 8} y={-kind.d / 2 + 8} width={kind.w - 16} height="32" rx="6" />}
      </g>
      <text y={size * 0.35} fontSize={size} textAnchor="middle" className="tag" pointerEvents="none">{item.name || kind.label}</text>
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
  const xs = doc.walls.flatMap((wall) => [wall.x1, wall.x2]);
  const ys = doc.walls.flatMap((wall) => [wall.y1, wall.y2]);

  return xs.length === 0 ? [0, 0, 1000, 700] : [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function Plan({ store, floor, under, project, preview, setPreview, tool, setTool, layers, fit, problems, focus, onCut }: { onCut: (conduit: Conduit) => void; problems: Problem[] | null; focus: { id: string; n: number }; store: FloorStore; floor: number; under: Wall[]; project: Project; preview: HouseDoc | null; setPreview: (house: HouseDoc | null) => void; tool: HouseTool; setTool: (houseTool: HouseTool) => void; layers: Set<Layer>; fit: number }): React.ReactNode {
  const doc = preview ?? store.doc;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const focused = useRef(focus.n);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState<[number, number]>([800, 600]);
  const [start, setStart] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [tape, setTape] = useState<Point[]>([]);
  const [end, setEnd] = useState<string | null>(null);
  const [frame, setFrame] = useState<Point | null>(null);
  const rooms = project.rooms.filter((room) => room.floor === floor);
  const hidden = useMemo(() => hiddenIds(doc), [doc]);
  const locked = useMemo(() => lockedIds(doc), [doc]);
  const letters = useMemo(() => lightLetters(doc), [doc]);
  const circuitOf = useMemo(() => new Map(project.circuits.flatMap((circuit) => circuit.devices.map((device) => [device, circuit] as const))), [project]);

  useEffect(() => {
    const el = svg.current!;
    const resizeObserver = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    resizeObserver.observe(el);
    // React listens to the wheel passively, which would not stop the page zoom.
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      const bounds = el.getBoundingClientRect();
      setView((otherView) => {
        const scale = Math.min(Math.max(otherView.k * Math.exp(event.deltaY * 0.0014), 0.15), 12);
        const [px, py] = [event.clientX - bounds.left, event.clientY - bounds.top];

        return { k: scale, x: otherView.x + px * (otherView.k - scale), y: otherView.y + py * (otherView.k - scale) };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });

    return () => {
      resizeObserver.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  useEffect(() => {
    const [left, top, right, bottom] = planBounds(store.doc);
    const el = svg.current!;
    const scale = Math.max((right - left + 220) / el.clientWidth, (bottom - top + 200) / el.clientHeight);
    setView({ k: scale, x: (left + right) / 2 - (el.clientWidth * scale) / 2, y: (top + bottom) / 2 - (el.clientHeight * scale) / 2 });
  }, [fit]);

  useEffect(() => setTape([]), [floor]);

  useEffect(() => {
    const at = focused.current === focus.n ? undefined : spotOf(focus.id)?.at;

    // The target may be on another floor, which only shows up a moment later.
    if (at) {
      focused.current = focus.n;
      setView((otherView) => ({ ...otherView, x: at[0] - (size[0] * otherView.k) / 2, y: at[1] - (size[1] * otherView.k) / 2 }));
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

  const world = (event: { clientX: number; clientY: number }): Point => {
    const bounds = svg.current!.getBoundingClientRect();

    return [view.x + (event.clientX - bounds.left) * view.k, view.y + (event.clientY - bounds.top) * view.k];
  };
  const reach = Math.max(12, 10 * view.k);

  function spotOf(id: string): Omit<Spot, 'problems'> | null {
    const device = doc.devices.find((otherDevice) => otherDevice.id === id);
    const item = doc.items.find((otherItem) => otherItem.id === id);
    const wall = doc.walls.find((otherWall) => otherWall.id === id);
    const room = rooms.find((otherRoom) => otherRoom.id === id || otherRoom.tag?.id === id);
    const conduit = project.conduits.find((otherConduit) => otherConduit.id === id);

    if (device) {
      return { id, at: devicePoint(doc, device, offWall(device) ? 0 : 8) };
    }

    if (item) {
      return { id, at: [item.x, item.y] };
    }

    if (wall) {
      const [offset, len] = [wall.thick / 2 + 4, wallLength(wall)];

      return { id, at: wallPoint(wall, len / 2), shape: [wallPoint(wall, 0, -offset), wallPoint(wall, len, -offset), wallPoint(wall, len, offset), wallPoint(wall, 0, offset)] };
    }

    if (room) {
      return { id, at: room.center, shape: room.polygon, corner: room.polygon.reduce((firstPoint, secondPoint) => (secondPoint[0] + secondPoint[1] < firstPoint[0] + firstPoint[1] ? secondPoint : firstPoint)) };
    }

    return conduit ? spotOf(conduit.a) ?? spotOf(conduit.b) : null;
  }

  const placeAt = (point: Point): { doc: HouseDoc; id: string } | null => {
    const base = store.doc;

    if (tool.kind === 'opening') {
      const id = nextHouseId(base, 'A');
      const opening = placeOpening(base, { id, wall: '', kind: tool.opening, at: 0, ...OPENING_SIZES[tool.opening] }, ...point);

      return opening && { id, doc: { ...base, openings: [...base.openings, opening] } };
    }

    if (tool.kind === 'item') {
      const item = newItem(base, rooms, tool.item, snap(point[0]), snap(point[1]), tool.turn);

      return { id: item.id, doc: { ...base, items: [...base.items, item] } };
    }

    if (tool.kind === 'device') {
      const id = nextHouseId(base, PREFIX[tool.device]);
      const device = placeDevice(base, newDevice(tool.device, { ...tool.extra, id, feed: tool.device === 'board' ? 'auto' : base.settings.newPoints }), ...point);

      return device && { id, doc: { ...base, devices: [...base.devices, device] } };
    }

    return null;
  };
  const ghost = cursor && placeAt(cursor);

  const within = (firstPoint: Point, secondPoint: Point): string[] => {
    const ok = ([x, y]: Point): boolean => x >= Math.min(firstPoint[0], secondPoint[0]) && x <= Math.max(firstPoint[0], secondPoint[0]) && y >= Math.min(firstPoint[1], secondPoint[1]) && y <= Math.max(firstPoint[1], secondPoint[1]);
    const house = store.doc;

    return [
      ...house.walls.filter((wall) => ok([wall.x1, wall.y1]) && ok([wall.x2, wall.y2])),
      ...house.openings.filter((opening) => ok(wallPoint(house.walls.find((wall) => wall.id === opening.wall)!, opening.at))),
      ...house.rooms.filter((tag) => ok([tag.x, tag.y])),
      ...house.devices.filter((device) => ok(devicePoint(house, device))),
      ...house.items.filter((item) => ok([item.x, item.y])),
    ].map((entity) => entity.id).filter((id) => !hidden.has(id) && !locked.has(id));
  };

  const terminal = (otherPoint: Point): string | null => {
    const house = store.doc;
    const list = [...house.devices.map((device): [string, Point] => [device.id, devicePoint(house, device, offWall(device) ? 0 : 8)]), ...(layers.has('items') ? house.items.filter((item) => item.watts > 0).map((item): [string, Point] => [item.id, [item.x, item.y]]) : [])].filter(([id]) => !hidden.has(id)).map(([id, point]): [string, number] => [id, Math.hypot(point[0] - otherPoint[0], point[1] - otherPoint[1])]).sort((left, right) => left[1] - right[1]);

    return list[0] && list[0][1] < Math.max(26, 18 * view.k) ? list[0][0] : null;
  };

  const attach = (from: string, to: string): void => {
    const house = store.doc;
    // Pulling the same connection again undoes it. A run the app chose becomes a choice first.
    const next = tool.kind === 'unlink' ? unjoin(house, from, to, project.conduits) : unjoin(house, from, to) ?? join(house, from, to);
    setEnd(null);

    if (next) {
      store.selection = new Set([to]);
      store.commit(next);
    }
  };

  const down = (event: React.PointerEvent): void => {
    svg.current!.setPointerCapture(event.pointerId);
    const [x, y] = world(event);

    if (event.button === 1 || event.button === 2) {
      drag.current = { kind: 'pan', x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };

      return;
    }

    if (tool.kind === 'wall') {
      const snapped = snapCorner(store.doc, x, y, reach, start ?? undefined);

      if (start) {
        const closes = store.doc.walls.some((wall) => (wall.x1 === snapped[0] && wall.y1 === snapped[1]) || (wall.x2 === snapped[0] && wall.y2 === snapped[1]));
        store.commit(addWall(store.doc, ...start, ...snapped));
        setStart(closes ? null : snapped);
      } else {
        setStart(snapped);
      }

      return;
    }

    if (tool.kind === 'link' || tool.kind === 'unlink') {
      const id = terminal([x, y]);
      const run = !id && !end && project.conduits.find((conduit) => conduit.id === (event.target as Element).closest('[data-id]')?.getAttribute('data-id'));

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
      const snapped = snapCorner(store.doc, x, y, reach);
      setTape(tape.length === 1 ? [tape[0], snapped] : [snapped]);

      return;
    }

    if (tool.kind === 'room') {
      const room = rooms.find((otherRoom) => inside(otherRoom.polygon, x, y));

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

    const el = (event.target as Element).closest('[data-id],[data-corner]');
    const corner = el?.getAttribute('data-corner');

    if (corner) {
      const [cx, cy] = corner.split(',').map(Number);
      drag.current = { kind: 'corner', x: cx, y: cy };

      return;
    }

    const hit = el?.getAttribute('data-id');
    const id = hit && locked.has(hit) ? null : hit;

    if (!id && event.shiftKey) {
      drag.current = { kind: 'box', x, y };
      setFrame([x, y]);

      return;
    }

    if (!id) {
      store.select([]);
      drag.current = { kind: 'pan', x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };

      return;
    }

    // With a switch selected, Shift + click on a light links or unlinks it.
    const sw = store.doc.devices.find((device) => device.kind === 'switch' && store.selection.has(device.id));

    if (event.shiftKey && sw && letters.has(id)) {
      store.commit({ ...store.doc, devices: store.doc.devices.map((device) => (device === sw ? { ...device, controls: device.controls.includes(id) ? device.controls.filter((control) => control !== id) : [...device.controls, id] } : device)) });

      return;
    }

    const gadget = store.doc.items.find((item) => store.selection.has(item.id));
    const socket = store.doc.devices.find((device) => device.id === id && (device.kind === 'outlet' || device.kind === 'light'));

    // With a gadget selected, Shift + click on an outlet plugs it in there.
    if (event.shiftKey && gadget && gadget.watts > 0 && socket) {
      store.commit({ ...store.doc, items: store.doc.items.map((item) => (item === gadget ? { ...item, plug: item.plug === id ? '' : id } : item)) });

      return;
    }

    const own = store.selection.size === 1 ? store.doc.devices.find((device) => store.selection.has(device.id)) : undefined;
    const source = store.doc.devices.find((device) => device.id === id);

    // With a point selected, Shift + click on another one takes the power from there.
    if (event.shiftKey && own && own.kind !== 'board' && source && source !== own) {
      if (!loops(store.doc.devices, own.id, id)) {
        const same = own.from === id;
        store.commit((!same && own.kind === 'switch' && source.kind !== 'board' && join(store.doc, id, own.id)) || { ...store.doc, devices: store.doc.devices.map((device) => (device === own ? { ...device, feed: same ? 'auto' : device.feed === 'splice' && source.kind !== 'board' ? 'splice' : 'path', from: same ? '' : id } : device)) });
      }

      return;
    }

    if (event.shiftKey && !source && store.doc.rooms.some((tag) => tag.id === id)) {
      drag.current = { kind: 'box', x, y };
      setFrame([x, y]);

      return;
    }

    if (event.ctrlKey || event.metaKey) {
      store.select(store.selection.has(id) ? [...store.selection].filter((entity) => entity !== id) : [...store.selection, id]);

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
    const held = next.walls.every((otherWall) => {
      const old = locked.has(otherWall.id) && store.doc.walls.find((wall) => wall.id === otherWall.id);

      return !old || (old.x1 === otherWall.x1 && old.y1 === otherWall.y1 && old.x2 === otherWall.x2 && old.y2 === otherWall.y2);
    });

    if (held) {
      setPreview(next);
    }
  };

  const move = (event: React.PointerEvent): void => {
    const point = world(event);
    const current = drag.current;
    setCursor(point);

    if (current?.kind === 'pan') {
      setView((otherView) => ({ ...otherView, x: current.vx - (event.clientX - current.x) * otherView.k, y: current.vy - (event.clientY - current.y) * otherView.k }));
    } else if (current?.kind === 'corner') {
      const others = { ...store.doc, walls: store.doc.walls.filter((wall) => !((wall.x1 === current.x && wall.y1 === current.y) || (wall.x2 === current.x && wall.y2 === current.y))) };
      show(moveCorner(store.doc, current.x, current.y, ...snapCorner(others, ...point, reach)));
    } else if (current?.kind === 'group' && Math.hypot(point[0] - current.x, point[1] - current.y) > 4 * view.k) {
      show(moveMany(store.doc, store.selection, snap(point[0] - current.x), snap(point[1] - current.y)));
    } else if (current?.kind === 'item' && Math.hypot(point[0] - current.x, point[1] - current.y) > 4 * view.k) {
      const base = store.doc;
      const device = base.devices.find((otherDevice) => otherDevice.id === current.id);
      const opening = base.openings.find((otherOpening) => otherOpening.id === current.id);
      const tag = base.rooms.find((otherTag) => otherTag.id === current.id);
      const item = base.items.find((otherItem) => otherItem.id === current.id);

      if (device) {
        const next = placeDevice(base, device, ...point);
        setPreview(next && { ...base, devices: base.devices.map((otherDevice) => (otherDevice === device ? next : otherDevice)) });
      } else if (opening) {
        const next = placeOpening(base, opening, ...point);
        setPreview(next && { ...base, openings: base.openings.map((otherOpening) => (otherOpening === opening ? next : otherOpening)) });
      } else if (item) {
        setPreview({ ...base, items: base.items.map((otherItem) => (otherItem === item ? { ...otherItem, x: snap(item.x + point[0] - current.x), y: snap(item.y + point[1] - current.y) } : otherItem)) });
      } else if (tag) {
        setPreview({ ...base, rooms: base.rooms.map((otherTag) => (otherTag === tag ? { ...otherTag, x: Math.round(point[0]), y: Math.round(point[1]) } : otherTag)) });
      } else if (base.walls.some((wall) => wall.id === current.id)) {
        show(moveWall(base, current.id, point[0] - current.x, point[1] - current.y));
      }
    }
  };

  const up = (event: React.PointerEvent): void => {
    const current = drag.current;
    drag.current = null;

    if ((tool.kind === 'link' || tool.kind === 'unlink') && end) {
      const id = terminal(world(event));

      if (id && id !== end) {
        attach(end, id);
      } else if (tool.kind === 'unlink') {
        // A plain click lets go of the point itself.
        setEnd(null);

        if (id && store.doc.devices.find((device) => device.id === id)?.kind !== 'board') {
          store.selection = new Set([id]);
          store.commit(detach(store.doc, id));
        }
      }
    }

    if (current?.kind === 'box') {
      setFrame(null);
      store.select(cursor ? within([current.x, current.y], cursor) : []);
    } else if (current?.kind === 'group' && !preview) {
      store.select([current.id]);
    }

    if (preview) {
      store.commit(preview);
      setPreview(null);
    }
  };

  const whole = ghost?.doc ?? doc;
  const seen = <T extends { id: string }>(list: T[]): T[] => (hidden.size === 0 ? list : list.filter((entity) => !hidden.has(entity.id)));
  const shown = { ...whole, walls: seen(whole.walls), openings: seen(whole.openings), devices: seen(whole.devices), items: seen(whole.items) };
  const picked = store.selection;
  const wallsById = new Map(shown.walls.map((wall) => [wall.id, wall]));
  const wallTip = tool.kind === 'wall' && cursor ? snapCorner(store.doc, ...cursor, reach, start ?? undefined) : null;
  const spots = [...new Set((problems ?? []).map((problem) => problem.target))].flatMap((id): Spot[] => {
    const spot = hidden.has(id) ? null : spotOf(id);

    return spot ? [{ ...spot, problems: problems!.filter((problem) => problem.target === id) }] : [];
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
      onContextMenu={(event) => event.preventDefault()}
      style={{ cursor: tool.kind === 'select' ? undefined : 'crosshair' }}
      role="application"
      aria-label={tr('Floor plan')}
    >
      <defs>
        <pattern id="g50" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="#e1e1e1" strokeWidth={view.k} /></pattern>
        <pattern id="g100" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M100 0H0V100" fill="none" stroke="#d3d3d3" strokeWidth={view.k} /></pattern>
        <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#f6d9cd" /><path d="M0 0V7" stroke="#b4402a" strokeWidth="3" /></pattern>
      </defs>
      {view.k < 3 && <rect x={view.x} y={view.y} width={size[0] * view.k} height={size[1] * view.k} fill="url(#g50)" />}
      <rect x={view.x} y={view.y} width={size[0] * view.k} height={size[1] * view.k} fill="url(#g100)" />
      {rooms.map((room) => <RoomMark key={room.id} room={room} picked={room.tag !== undefined && picked.has(room.tag.id)} />)}
      <g strokeLinecap="square" stroke="#c8c8c8" pointerEvents="none">{under.map((wall) => <line key={wall.id} x1={wall.x1} y1={wall.y1} x2={wall.x2} y2={wall.y2} strokeWidth={wall.thick} />)}</g>
      {layers.has('items') && shown.items.map((item) => <ItemMark key={item.id} item={item} picked={picked.has(item.id)} />)}
      <g strokeLinecap="square">
        {shown.walls.map((wall) => <line key={wall.id} data-id={wall.id} className="item" x1={wall.x1} y1={wall.y1} x2={wall.x2} y2={wall.y2} strokeWidth={wall.thick} stroke={picked.has(wall.id) ? '#c76a2c' : wall.structural ? '#161616' : '#2b2b2b'} />)}
      </g>
      {layers.has('cuts') && project.cuts.map((cut, index) => {
        const wall = wallsById.get(cut.wall);

        if (!wall) {
          return null;
        }

        const [x, y] = wallPoint(wall, (cut.from + cut.to) / 2, cut.side * (wall.thick / 2 - Math.min(cut.depth, wall.thick) / 2));

        return <rect key={index} x={-(cut.to - cut.from) / 2} y={-Math.min(cut.depth, wall.thick) / 2 - 1} width={(cut.to - cut.from)} height={Math.min(cut.depth, wall.thick) + 2} transform={`translate(${x} ${y}) rotate(${(Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180) / Math.PI})`} fill="url(#hatch)" stroke="#b4402a" strokeWidth="1" pointerEvents="none" />;
      })}
      {shown.openings.map((opening) => <OpeningMark key={opening.id} wall={wallsById.get(opening.wall)!} o={opening} picked={picked.has(opening.id)} />)}
      {layers.has('dims') && shown.walls.map((wall) => {
        const len = wallLength(wall);

        if (len < 150) {
          return null;
        }

        const angle = (Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180) / Math.PI;
        const flip = angle > 90 || angle <= -90;
        const turned = flip ? angle + 180 : angle;
        const rad = (turned * Math.PI) / 180;
        const [cx, cy] = wallPoint(wall, len / 2);
        const [left, top, right, bottom] = planBounds(shown);
        // The measure sits on the side of the wall that looks away from the middle of the house.
        const out = -Math.sin(rad) * (cx - (left + right) / 2) + Math.cos(rad) * (cy - (top + bottom) / 2) > 0;

        return <text key={wall.id} transform={`translate(${cx} ${cy}) rotate(${turned})`} y={out ? wall.thick / 2 + 17 : -wall.thick / 2 - 7} textAnchor="middle" className="dim">{metres(len)}</text>;
      })}
      {drop && project.conduits.filter((conduit) => !hidden.has(conduit.a) && !hidden.has(conduit.b)).map((conduit) => {
        const otherDevice = doc.devices.find((device) => device.id === conduit.a);
        const target = doc.devices.find((device) => device.id === conduit.b);

        const own = otherDevice ?? target;

        // The other end is on the next floor: only the place where it crosses the slab shows here.
        if (own && conduit.via === 'riser') {
          const [x, y] = devicePoint(doc, own, 26);
          const other = conduit.a === own.id ? conduit.b : conduit.a;
          const rises = own.floor === (project.floorOf.get(other) ?? 0) - 1;

          return (
            <g key={conduit.id} data-id={conduit.id} className="item" transform={`translate(${x} ${y})`} pointerEvents={['select', 'link', 'unlink'].includes(tool.kind) ? undefined : 'none'}>
              <title>{tr('{0}: {1} to {2}, DN {3}, {4} m', conduit.id, rises ? tr('up') : tr('down'), other, conduit.dn, decimal(conduit.length))}</title>
              <circle r="11" fill="#fff" stroke={picked.has(conduit.id) ? '#c76a2c' : '#464646'} strokeWidth={picked.has(conduit.id) ? 4 : 2} />
              <path d={rises ? 'M0 6V-6M-4 -2L0 -6L4 -2' : 'M0 -6V6M-4 2L0 6L4 2'} fill="none" stroke="#464646" strokeWidth="2" />
              {layers.has('lengths') && <text y="25" fontSize="11" textAnchor="middle" className="tag">{decimal(conduit.length)} m</text>}
            </g>
          );
        }

        if (!otherDevice || !target) {
          return null;
        }

        const from = devicePoint(doc, otherDevice);
        const to = devicePoint(doc, target);
        const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
        const bow = conduit.via === 'ceiling' ? Math.min(len * 0.12, 30) : conduit.via === 'floor' ? -Math.min(len * 0.12, 30) : 0;
        const mx = (from[0] + to[0]) / 2 - ((to[1] - from[1]) / len) * bow;
        const my = (from[1] + to[1]) / 2 + ((to[0] - from[0]) / len) * bow;
        const kinds = new Set(conduit.circuits.map((id) => project.circuits.find((circuit) => circuit.id === id)!.kind));
        const color = kinds.size === 1 ? KIND_COLORS[[...kinds][0]] : '#464646';
        const tx = (from[0] + 2 * mx + to[0]) / 4;
        const ty = (from[1] + 2 * my + to[1]) / 4;

        return (
          <g key={conduit.id} pointerEvents={['select', 'link', 'unlink'].includes(tool.kind) ? undefined : 'none'} data-id={conduit.id} className="item conduit">
            <title>{tr('{0}: from {1} to {2}, DN {3}, {4} m\n{5}', conduit.id, conduit.a, conduit.b, conduit.dn, decimal(conduit.length), conduit.wires.map((run) => `${run.circuit}: ${run.count} ${ROLE_NAMES[run.role]} ${gauge(run.section)} mm²`).join('\n'))}</title>
            <path d={`M${from[0]} ${from[1]}Q${mx} ${my} ${to[0]} ${to[1]}`} fill="none" stroke="transparent" strokeWidth="14" />
            <path d={`M${from[0]} ${from[1]}Q${mx} ${my} ${to[0]} ${to[1]}`} fill="none" stroke={color} strokeWidth={picked.has(conduit.id) ? 6 : 2.6} strokeDasharray={conduit.via === 'wall' ? '9 5' : conduit.via === 'floor' ? '2 5' : undefined} />
            {layers.has('lengths') && len > 45 && <text x={tx} y={ty + 11} fontSize="10.5" textAnchor="middle" className="tag">{decimal(conduit.length)} m{len > 130 ? ` · ${wireSummary(conduit)}` : ''}</text>}
            {layers.has('wires') && len > 70 && <text x={tx} y={ty - 3} fontSize="11" textAnchor="middle" className="tag">{conduit.circuits.join(' ')} · ø{conduit.dn}</text>}
          </g>
        );
      })}
      {doc.devices.filter((device) => device.kind === 'switch' && (picked.has(device.id) || device.controls.some((control) => picked.has(control)))).flatMap((otherDevice) => otherDevice.controls.map((control) => {
        const light = doc.devices.find((device) => device.id === control);

        if (!light) {
          return null;
        }

        const [spotX, spotY] = devicePoint(doc, otherDevice);
        const [x, y] = devicePoint(doc, light);

        return <line key={otherDevice.id + control} x1={spotX} y1={spotY} x2={x} y2={y} stroke="#161616" strokeWidth="2" strokeDasharray="3 6" pointerEvents="none" />;
      }))}
      {layers.has('items') && shown.items.filter((item) => item.plug && (picked.has(item.id) || picked.has(item.plug))).map((item) => {
        const otherDevice = shown.devices.find((device) => device.id === item.plug);

        if (!otherDevice) {
          return null;
        }

        const [x, y] = devicePoint(shown, otherDevice);

        return <path key={item.id} d={`M${item.x} ${item.y}L${x} ${y}`} stroke="#c76a2c" strokeWidth="2.5" strokeDasharray="2 5" strokeLinecap="round" pointerEvents="none" />;
      })}
      {rooms.map((room) => <RoomName key={room.id} room={room} />)}
      {layers.has('points') && shown.devices.map((device) => {
        const kind = circuitOf.get(device.id)?.kind;
        const viaLight = device.kind === 'switch' ? 'lighting' : kind;

        return <DeviceMark key={device.id} doc={shown} d={device} letters={letters} color={viaLight ? KIND_COLORS[viaLight] : '#3e3e3e'} dead={project.dead.has(device.id)} picked={picked.has(device.id)} />;
      })}
      {problems && <ProblemMarks spots={spots} frame={[view.x, view.y, size[0] * view.k, size[1] * view.k]} picked={picked} k={view.k} />}
      {frame && cursor && <rect x={Math.min(frame[0], cursor[0])} y={Math.min(frame[1], cursor[1])} width={Math.abs(cursor[0] - frame[0])} height={Math.abs(cursor[1] - frame[1])} fill="#c76a2c" fillOpacity=".12" stroke="#c76a2c" strokeWidth={1.5 * view.k} strokeDasharray={`${6 * view.k} ${4 * view.k}`} pointerEvents="none" />}
      {tool.kind === 'select' && picked.size === 1 && shown.walls.filter((wall) => picked.has(wall.id) && !locked.has(wall.id)).flatMap((wall) => [[wall.x1, wall.y1], [wall.x2, wall.y2]].map(([x, y]) => <circle key={`${wall.id}${x},${y}`} data-corner={`${x},${y}`} className="handle" cx={x} cy={y} r={7 * view.k} strokeWidth={2 * view.k} />))}
      {(tool.kind === 'link' || tool.kind === 'unlink') && cursor && ((): React.ReactNode => {
        const over = terminal(cursor);
        const origin = end && spotOf(end)?.at;
        const point = (over && spotOf(over)?.at) || cursor;
        const off = tool.kind === 'unlink';
        const undo = end && over && over !== end && unjoin(store.doc, end, over, off ? project.conduits : []);
        const bad = end && over && over !== end && !undo && (off || !join(store.doc, end, over));
        const color = bad || undo || off ? '#c8321f' : '#c76a2c';

        return (
          <g pointerEvents="none">
            {origin && <path d={`M${origin[0]} ${origin[1]}L${point[0]} ${point[1]}`} stroke={color} strokeWidth={4 * view.k} strokeDasharray={bad || undo || off ? `${6 * view.k} ${5 * view.k}` : undefined} />}
            {[origin, over && point].map((spot, index) => spot && <circle key={index} cx={spot[0]} cy={spot[1]} r={Math.max(22, 13 * view.k)} fill="none" stroke={color} strokeWidth={3 * view.k} />)}
            {(bad || undo) && <text x={point[0]} y={point[1] - 26 * view.k} fontSize={14 * view.k} textAnchor="middle" className="tag strong">{undo ? tr('release to disconnect') : off ? tr('these two are not joined') : tr('this connection doesn\'t close')}</text>}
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
        const [point] = tape;
        const otherPoint = tape[1] ?? (cursor ? snapCorner(store.doc, ...cursor, reach) : point);
        const cm = Math.hypot(otherPoint[0] - point[0], otherPoint[1] - point[1]);

        return (
          <g pointerEvents="none">
            <path d={`M${point[0]} ${point[1]}L${otherPoint[0]} ${otherPoint[1]}`} stroke="#c76a2c" strokeWidth={2.5 * view.k} />
            {[point, otherPoint].map(([x, y], index) => <circle key={index} cx={x} cy={y} r={4 * view.k} fill="#c76a2c" />)}
            <text x={(point[0] + otherPoint[0]) / 2} y={(point[1] + otherPoint[1]) / 2 - 10 * view.k} fontSize={15 * view.k} textAnchor="middle" className="tag strong">{metres(cm)} m</text>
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
      <polygon points={room.polygon.map((point) => point.join(',')).join(' ')} fill={picked ? '#f3dfcf' : '#f7f7f7'} />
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

