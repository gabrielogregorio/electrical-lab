import { Armchair, BookOpenCheck, Box, BoxSelect, Building2, Cable, ChevronLeft, ChevronRight, CircleX, ClipboardList, Copy, CopyPlus, Download, Droplets, FilePlus2, FolderOpen, Hammer, Hand, House, Layers2, LayoutGrid, Lightbulb, MapPin, Maximize, MousePointer2, MousePointerClick, MouseRight, Move, MoveHorizontal, PencilRuler, Plug, Plus, Redo2, Rotate3d, RotateCw, Route, Ruler, Save, ShieldCheck, Sofa, Sparkles, Spline, SquareDashedMousePointer, Tag, Trash2, TriangleAlert, Undo2, Unplug, Zap, ZoomIn, type LucideIcon } from 'lucide-react';
import { tr } from '../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { duplicate, removeItems, reshapeWall, setPlace, splitWall } from '../house/edit';
import { ROLE_NAMES, SLACK, VIA_NAMES, circuitsCsv, conduitsCsv, cutsCsv, designProject, materialsCsv, type Project } from '../house/electrical';
import { addFloor, onFloor, removeFloor, withFloor } from '../house/floors';
import { detach } from '../house/feed';
import { ITEMS, nearestPlug, newItem, usage } from '../house/items';
import { APPLIANCES, LINKS, ROOM_USES, connectionOf, devicePoint, emptyHouse, inGround, offWall, onCeiling, readHouse, wallLength, type Device, type HouseDoc, type HouseSettings, type Link, type RoomUse } from '../house/model';
import { maxPull } from '../house/norm';
import { findProblems, type ProblemKind } from '../house/problems';
import { assign, hiddenIds, lockedIds, stamp } from '../house/sheets';
import { sampleHouse, sampleStudio, sampleThreeFloors, sampleTwoFloors } from '../house/samples';
import { suggestDevices } from '../house/suggest';
import { ModuleTabs } from './App';
import { Architecture, ArchPanel, ArchTools, ColorField } from './Architecture';
import type { ArchTool } from './archScene';
import { Board } from './Board';
import { carry } from './carry';
import { Elevation } from './Elevation';
import { Feeding, LightSwitches } from './Feeding';
import { Icon, ModelIcon, type IconName } from './Icons';
import { House3D, type House3DHandle } from './House3D';
import { KIND_COLORS, KIND_NAMES, Plan, decimal, gauge, lightLetters, planBounds, wireMetres, type FloorStore, type HouseTool, type Layer } from './Plan';
import { PROBLEMS } from './Marks';
import { SheetList } from './Sheets';
import { SizingSheet } from './Sizing';
import { Wiring } from './Wiring';
import { DocStore, download, pickFile, restore, slug, useStore } from './store';
import { MenuFilter, matches, CheckField, Dialog, ExportDialog, KeyBar, SelectField, TextField, ValueField, typing, type ExportRow, type KeyRow } from './widgets';

const KEY = 'house';
const store = new DocStore<HouseDoc>(restore(KEY, readHouse, sampleHouse), KEY);

type View = 'plan' | 'walls' | '3d' | 'architecture' | 'board' | 'standards';
const VIEWS: [View, LucideIcon, string, string][] = [['plan', PencilRuler, tr('Plan'), tr('Draw the house and place the points.')], ['walls', Hammer, tr('Where to cut'), tr('Each wall from the front, with the measures of the grooves.')], ['3d', Box, '3D', tr('The house standing, with conduits, wires and appliances.')], ['architecture', Sofa, tr('Architecture'), tr('The whole house with roof, colours, furniture, sun and shadows.')], ['board', ClipboardList, tr('Panel and materials'), tr('Loads, wire lengths, single-line diagram and shopping list.')], ['standards', BookOpenCheck, tr('Sizing and standards'), tr('Choose cable, breaker and conduit, see the fill and which rules apply.')]];
const LAYERS: [Layer, LucideIcon, string][] = [['dims', Ruler, tr('Dimensions')], ['points', MapPin, tr('Points')], ['conduits', Route, tr('Conduits')], ['wires', Tag, tr('Circuits on the line')], ['lengths', MoveHorizontal, tr('Lengths')], ['cuts', Hammer, tr('Where to cut')], ['items', Armchair, tr('Appliances and furniture')]];
const KIND_ICONS: Record<keyof typeof KIND_COLORS, LucideIcon> = { lighting: Lightbulb, outlets: Plug, wet: Droplets, dedicated: Zap };

interface ToolItem {
  label: string;
  icon?: IconName;
  /** Name of the 3D model that illustrates it. */
  model?: string;
  tool: HouseTool;
  hot?: string;
  tip?: string;
}

const STRUCTURE: ToolItem[] = [
  { label: tr('Select'), icon: 'select', tool: { kind: 'select' }, hot: 'V', tip: tr('Click selects, dragging moves.') },
  { label: tr('Wall'), icon: 'wall', tool: { kind: 'wall' }, hot: 'P', tip: tr('Click each corner. Closing the outline makes a room.') },
  { label: tr('Door'), icon: 'door', tool: { kind: 'opening', opening: 'door' }, hot: '1', tip: tr('Click the wall.') },
  { label: tr('Window'), icon: 'window', tool: { kind: 'opening', opening: 'window' }, hot: '2', tip: tr('Click the wall.') },
  { label: tr('Open gap'), icon: 'gap', tool: { kind: 'opening', opening: 'gap' }, hot: '3', tip: tr('Passage without a door.') },
  { label: tr('Room name'), icon: 'room', tool: { kind: 'room' }, hot: 'C', tip: tr('The use of the room sets the minimums of the standard.') },
  { label: tr('Tape measure'), icon: 'measure', tool: { kind: 'measure' }, hot: 'M', tip: tr('Click two points to measure the straight distance.') },
];
const ELECTRIC: ToolItem[] = [
  { label: tr('Join points'), icon: 'link', tool: { kind: 'link' }, hot: 'W', tip: tr('Drag from whoever has power to whoever will get it: from the panel to an outlet, from one outlet to another, from a switch to a lamp. Repeating the same connection undoes it.') },
  { label: tr('Disconnect'), icon: 'unlink', tool: { kind: 'unlink' }, hot: 'X', tip: tr('Click a line to cut that run, click a point to let it loose, or drag between two joined points.') },
  { label: tr('Panel'), icon: 'board', tool: { kind: 'device', device: 'board', extra: {} }, hot: 'Q', tip: tr('Where every circuit starts.') },
  { label: tr('Ceiling lamp'), icon: 'light', tool: { kind: 'device', device: 'light', extra: {} }, hot: 'L', tip: tr('Light point on the ceiling.') },
  { label: tr('Wall light'), icon: 'sconce', tool: { kind: 'device', device: 'sconce', extra: {} } },
  { label: tr('Light switch'), icon: 'switch', tool: { kind: 'device', device: 'switch', extra: {} }, hot: 'I', tip: tr('To switch from two places, put two and join both to the same lamp with Join points.') },
  { label: tr('Low outlet (30 cm)'), icon: 'low', tool: { kind: 'device', device: 'outlet', extra: { height: 30 } }, hot: 'T', tip: tr('General-purpose outlet.') },
  { label: tr('Middle outlet (110 cm)'), icon: 'middle', tool: { kind: 'device', device: 'outlet', extra: { height: 110 } } },
  { label: tr('High outlet (220 cm)'), icon: 'high', tool: { kind: 'device', device: 'outlet', extra: { height: 220 } } },
  { label: tr('Ceiling outlet'), icon: 'ceiling', tool: { kind: 'device', device: 'outlet', extra: { place: 'ceiling' } }, tip: tr('For a projector, a fixture or a track.') },
  { label: tr('Floor outlet'), icon: 'floor', tool: { kind: 'device', device: 'outlet', extra: { place: 'floor' } }, tip: tr('Floor box, for an island or a table in the middle of the room.') },
];
const MACHINES: ToolItem[] = APPLIANCES.map((appliance) => ({ label: appliance.name, model: appliance.name, tool: { kind: 'device', device: 'appliance', extra: appliance } }));

const FIXED = [{ group: tr('Building'), items: STRUCTURE }, { group: tr('Electrical'), items: ELECTRIC }, { group: tr('Dedicated use'), items: MACHINES }];
const GADGETS = [...new Set(Object.values(ITEMS).map((kind) => kind.group))].map((group) => ({ group, items: Object.entries(ITEMS).filter(([, kind]) => kind.group === group).map(([type, kind]): ToolItem => ({ label: kind.label, model: type, tip: kind.watts ? tr('{0} W, typical value. Plugs into the nearest outlet of the room.', kind.watts) : tr('{0} by {1} cm. Just a mark.', kind.w, kind.d), tool: { kind: 'item', item: type, turn: 0 } })) }));

const SUPPLIES: [HouseSettings['supply'], string][] = [['127/220-2', tr('Two-phase 127/220 V')], ['127/220-3', tr('Three-phase 127/220 V')], ['220-1', tr('Single-phase 220 V')], ['220/380-3', tr('Three-phase 220/380 V')]];
const KIND_LABEL: Record<Device['kind'], string> = { light: tr('Ceiling lamp'), sconce: tr('Wall light'), switch: tr('Light switch'), outlet: tr('Outlet'), appliance: tr('Equipment'), board: tr('Distribution panel') };

function Tools({ tool, onPick }: { tool: HouseTool; onPick: (houseTool: HouseTool) => void }): React.ReactNode {
  const same = (houseTool: HouseTool): boolean => JSON.stringify(houseTool) === JSON.stringify(tool.kind === 'item' ? { ...tool, turn: 0 } : tool);
  const [query, setQuery] = useState('');
  const found = (title: string, items: ToolItem[]): ToolItem[] => items.filter((toolItem) => matches(query, `${toolItem.label} ${title}`));
  const none = [...FIXED, ...GADGETS].every((cluster) => found(cluster.group, cluster.items).length === 0);
  const group = (title: string, items: ToolItem[]): React.ReactNode => found(title, items).length > 0 && (
    <details key={title} open>
      <summary>{title}</summary>
      {found(title, items).map((toolItem) => <button key={toolItem.label} type="button" aria-pressed={same(toolItem.tool)} data-tip={toolItem.tip} onClick={() => onPick(toolItem.tool)} onPointerDown={(event) => !['select', 'wall', 'measure', 'link', 'unlink'].includes(toolItem.tool.kind) && carry(event, () => onPick(toolItem.tool), () => onPick({ kind: 'select' }))}>{toolItem.icon ? <Icon name={toolItem.icon} /> : <ModelIcon name={toolItem.model!} />}{toolItem.label}{toolItem.hot && <kbd aria-hidden="true">{toolItem.hot}</kbd>}</button>)}
    </details>
  );

  return (
    <aside className="palette plain" aria-label={tr('Tools')}>
      <MenuFilter label={tr('Search the menu')} value={query} onChange={setQuery} />
      <div className="list">
        {!query.trim() && <p className="hint">{tr('Drag to the plan, or click here and then there to place several.')}</p>}
        {FIXED.map((cluster) => group(cluster.group, cluster.items))}
        {!query.trim() && <p className="hint">{tr('Below, marks for testing the house. They don\'t change the sizing.')}</p>}
        {GADGETS.map((cluster) => group(cluster.group, cluster.items))}
        {none && <p className="empty">{tr('Nothing matches “')}{query}”.</p>}
      </div>
    </aside>
  );
}

function DeviceForm({ doc, d: otherDevice, project }: { doc: HouseDoc; d: Device; project: Project }): React.ReactNode {
  const set = (change: Partial<Device>): void => store.commit({ ...doc, devices: doc.devices.map((device) => (device.id === otherDevice.id ? { ...device, ...change } : device)) });
  const letters = lightLetters(doc);
  const circuit = project.circuits.find((otherCircuit) => otherCircuit.devices.includes(otherDevice.id));
  const load = project.loads.get(otherDevice.id);
  const use = usage(doc, project).points.find((otherUse) => otherUse.device.id === otherDevice.id);
  const spot = otherDevice.place !== 'wall' ? otherDevice.place : [30, 110, 220].includes(otherDevice.height) ? String(otherDevice.height) : 'free';
  const fits = Object.entries(ITEMS).filter(([, kind]) => kind.watts > 0 && Boolean(kind.ceiling) === (otherDevice.kind === 'light'));

  return (
    <>
      <h2>{KIND_LABEL[otherDevice.kind]} <code>{otherDevice.id}</code></h2>
      <dl className="stats">
        <div><dt>{tr('Room')}</dt><dd>{project.roomOf.get(otherDevice.id)?.name ?? tr('outside')}</dd></div>
        {load ? <div><dt>{tr('Load')}</dt><dd>{Math.round(load)} VA</dd></div> : null}
        {circuit && <div><dt>{tr('Circuit')}</dt><dd>{circuit.id}{circuit.sizing ? `, ${gauge(circuit.sizing.section)} mm², ${circuit.sizing.breaker} A` : ''}</dd></div>}
      </dl>
      <TextField label={tr('Name')} value={otherDevice.name} onChange={(name) => set({ name })} />
      {(otherDevice.kind === 'light' || otherDevice.kind === 'sconce') && <LightSwitches doc={doc} d={otherDevice} project={project} commit={(next) => store.commit(next)} />}
      <Feeding doc={doc} d={otherDevice} project={project} circuit={circuit} set={set} commit={(next) => store.commit(next)} />
      {otherDevice.kind === 'outlet' && <SelectField label={tr('Position')} value={spot} options={[['30', tr('Low, 30 cm')], ['110', tr('Middle, 110 cm')], ['220', tr('High, 220 cm')], ['floor', tr('On the floor')], ['ceiling', tr('On the ceiling')], ...(spot === 'free' ? [['free', tr('Another height, {0} cm', otherDevice.height)] as [string, string]] : [])]} onChange={(value) => value !== 'free' && set(value === 'floor' || value === 'ceiling' ? setPlace(doc, otherDevice, value) : setPlace(doc, otherDevice, 'wall', Number(value)))} />}
      {!offWall(otherDevice) && <ValueField label={tr('Height above the floor')} unit="cm" value={otherDevice.height} min={5} max={doc.settings.ceiling - 10} onChange={(height) => set({ height })} />}
      {!offWall(otherDevice) && <ValueField label={tr('Distance from the start of the wall')} unit="cm" value={otherDevice.at} min={5} max={wallLength(doc.walls.find((wall) => wall.id === otherDevice.wall)!) - 5} onChange={(at) => set({ at })} />}
      {otherDevice.kind === 'appliance' && (
        <>
          <ValueField label={tr('Power')} unit="W" value={otherDevice.watts} min={1} max={30000} onChange={(watts) => set({ watts })} />
          <SelectField label={tr('Voltage')} value={otherDevice.volts} options={[['phase', tr('Phase and neutral')], ['line', '220 V']]} onChange={(value) => set({ volts: value as Device['volts'] })} />
          <SelectField label={tr('Connection')} tip={tr('Which conductors reach the equipment. Without ground the check reports an error.')} value={otherDevice.link} options={LINKS} onChange={(value) => set({ link: value as Link })} />
        </>
      )}
      {otherDevice.kind === 'outlet' && <SelectField label={tr('Outlet current')} tip={tr('The 20 A one has wider holes and needs 2.5 mm² wire or more.')} value={String(otherDevice.rating)} options={[['10', tr('10 A (4 mm pin)')], ['20', tr('20 A (4.8 mm pin)')]]} onChange={(value) => set({ rating: value === '20' ? 20 : 10 })} />}
      {(otherDevice.kind === 'outlet' || otherDevice.kind === 'light') && (
        <fieldset>
          <legend>{otherDevice.kind === 'outlet' ? tr('Plugged into this outlet') : tr('At this lamp')}</legend>
          {use?.items.map((otherItem) => <CheckField key={otherItem.id} label={`${otherItem.name || ITEMS[otherItem.type].label}, ${otherItem.watts} W`} value={otherItem.on} onChange={(on) => store.commit({ ...doc, items: doc.items.map((item) => (item === otherItem ? { ...item, on } : item)) })} />)}
          {use && <p className={use.limit !== null && use.amps > use.limit ? 'alert' : 'hint'}>{Math.round(use.watts)} W, {decimal(use.amps)} A{use.limit === null ? '' : tr(' of {0} A', use.limit)}{use.limit !== null && use.amps > use.limit ? tr('. Over the limit: the outlet heats up.') : ''}</p>}
          <SelectField label={tr('Plug in one more')} value="" options={[['', tr('Choose the appliance')], ...fits.map(([type, kind]): [string, string] => [type, `${kind.label}, ${kind.watts} W`])]} onChange={(type) => {
            if (type) {
              const [x, y] = devicePoint(doc, otherDevice, 30);
              const near = doc.items.filter((otherItem) => otherItem.plug === otherDevice.id).length;
              const item = { ...newItem(doc, [], type, x + (otherDevice.kind === 'light' ? 0 : 25 * near), y), plug: otherDevice.id, floor: otherDevice.floor };
              store.commit({ ...doc, items: [...doc.items, item] });
            }
          }} />
        </fieldset>
      )}
      <Wiring doc={doc} d={otherDevice} circuit={circuit} />
      {otherDevice.kind === 'switch' && (
        <fieldset>
          <legend>{tr('Controls')}</legend>
          {doc.devices.filter((device) => letters.has(device.id)).map((device) => <CheckField key={device.id} label={`${letters.get(device.id)}: ${device.name || device.id}, ${project.roomOf.get(device.id)?.name ?? tr('outside')}`} value={otherDevice.controls.includes(device.id)} onChange={(on) => set({ controls: on ? [...otherDevice.controls, device.id] : otherDevice.controls.filter((control) => control !== device.id) })} />)}
          <p className="hint">{tr('Two switches on the same lamp become three-way, with the traveler wires already counted.')}</p>
        </fieldset>
      )}
    </>
  );
}

function Inspector({ doc, project, openWall, sheet, onSheet }: { doc: HouseDoc; project: Project; openWall: (id: string) => void; sheet: string; onSheet: (id: string) => void }): React.ReactNode {
  const id = [...store.selection][0] ?? '';
  const wall = doc.walls.find((otherWall) => otherWall.id === id);
  const opening = doc.openings.find((otherOpening) => otherOpening.id === id);
  const tag = doc.rooms.find((otherTag) => otherTag.id === id);
  const device = doc.devices.find((otherDevice) => otherDevice.id === id);
  const conduit = project.conduits.find((otherConduit) => otherConduit.id === id);
  const item = doc.items.find((otherItem) => otherItem.id === id);
  const settings = (change: Partial<HouseSettings>): void => store.commit({ ...doc, settings: { ...doc.settings, ...change } });
  const placed = [doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().filter((entity) => store.selection.has(entity.id));
  const sheets = new Set(placed.map((entity) => entity.sheet ?? ''));
  const stuck = lockedIds(doc);
  const held = placed.length > 0 && placed.every((entity) => stuck.has(entity.id));
  const erase = (
    <>
      <SelectField label={tr('Layer')} value={sheets.size === 1 ? [...sheets][0] : '?'} options={[...(sheets.size > 1 ? [['?', tr('More than one')] as [string, string]] : []), ...doc.sheets.map((otherSheet): [string, string] => [otherSheet.id, otherSheet.name])]} onChange={(value) => value !== '?' && store.commit(assign(doc, store.selection, value))} />
      {held && <p className="hint">{tr('The layer is locked. Unlock it on the house panel to move or delete.')}</p>}
      <div className="row">
        <button type="button" disabled={placed.every((entity) => 'kind' in entity && entity.kind === 'board')} onClick={() => duplicateSelection()}>{tr('Duplicate ')}<kbd>Ctrl+D</kbd></button>
        <button type="button" className="danger" disabled={held} onClick={() => eraseSelection()}>{tr('Delete')}</button>
      </div>
    </>
  );

  if (placed.length > 1) {
    const count = (amount: number, one: string, many: string): string | false => amount > 0 && `${amount} ${amount === 1 ? one : many}`;
    const own = (list: { id: string }[]): number => list.filter((entity) => store.selection.has(entity.id)).length;

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{placed.length}{tr(' selected items')}</h2>
        <p>{[count(own(doc.walls), 'walls', tr('walls')), count(own(doc.openings), tr('opening'), tr('openings')), count(own(doc.rooms), tr('room'), tr('rooms')), count(own(doc.devices), tr('electrical point'), tr('electrical points')), count(own(doc.items), tr('piece of furniture or appliance'), tr('furniture and appliances'))].filter(Boolean).join(', ')}</p>
        {own(doc.devices) > 0 && <SelectField label={tr('Connection of the points')} value="" options={[['', tr('Change all to')], ['auto', tr('The app chooses')], ['off', tr('Loose, not connected')]]} onChange={(value) => value && store.commit({ ...doc, devices: doc.devices.map((otherDevice) => (store.selection.has(otherDevice.id) && otherDevice.kind !== 'board' ? { ...otherDevice, feed: value as 'auto' | 'off', from: '' } : otherDevice)) })} />}
        {own(doc.devices) > 0 && <SelectField label={tr('Ground at the points')} value="" options={[['', tr('Change all to')], ['yes', tr('With ground')], ['no', tr('Without ground')], ['house', tr('Follow the rule of the house')]]} onChange={(value) => value && store.commit({ ...doc, devices: doc.devices.map((otherDevice) => {
          if (!store.selection.has(otherDevice.id) || otherDevice.kind === 'board' || otherDevice.kind === 'switch') {
            return otherDevice;
          }

          if (otherDevice.kind === 'appliance') {
            const name = connectionOf(doc.settings, otherDevice);
            const link = `${name.poles === 3 ? '3F' : name.poles === 2 ? 'FF' : 'F'}${name.neutral ? 'N' : ''}${value === 'yes' ? 'T' : ''}` as Link;

            return { ...otherDevice, link: value === 'house' ? 'auto' : LINKS.some(([otherLink]) => otherLink === link) ? link : otherDevice.link };
          }

          const { earth: _, ...others } = otherDevice.wires ?? {};

          return { ...otherDevice, wires: value === 'house' ? others : { ...others, earth: value === 'yes' } };
        }) })} />}
        <p className="hint">{tr('Drag any of them to move them all together.')}</p>
        {erase}
      </aside>
    );
  }

  if (wall) {
    const set = (change: Partial<typeof wall>): void => store.commit({ ...doc, walls: doc.walls.map((otherWall) => (otherWall === wall ? { ...otherWall, ...change } : otherWall)) });
    const cuts = project.cuts.filter((cut) => cut.wall === wall.id).length;
    const degrees = Math.round((Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 1800) / Math.PI) / 10;
    const reshape = (length: number, angle: number): void => store.commit(withFloor(doc, wall.floor, reshapeWall(onFloor(doc, wall.floor), wall.id, length, angle)));

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{tr('Wall ')}<code>{wall.id}</code></h2>
        <dl className="stats"><div><dt>{tr('Cuts')}</dt><dd>{cuts}</dd></div></dl>
        <ValueField label={tr('Length along the axis')} tip={tr('The start of the wall stays still and the end moves. The walls at the corner follow.')} unit="cm" value={Math.round(wallLength(wall) * 10) / 10} min={5} max={10000} onChange={(value) => reshape(value, degrees)} />
        <ValueField label={tr('Direction')} tip={tr('0 points right and 90 points down.')} unit="°" value={degrees} min={-360} max={360} onChange={(value) => reshape(wallLength(wall), value)} />
        <ValueField label={tr('Thickness')} unit="cm" value={wall.thick} min={5} max={60} onChange={(thick) => set({ thick })} />
        <CheckField label={tr('Structural (must not be cut)')} value={wall.structural} onChange={(structural) => set({ structural })} />
        <button type="button" onClick={() => openWall(wall.id)}>{tr('See where to cut')}</button>
        <button type="button" data-tip={tr('Becomes two walls, to move or delete just a piece.')} onClick={() => store.commit(withFloor(doc, wall.floor, splitWall(onFloor(doc, wall.floor), wall.id)))}>{tr('Split in two')}</button>
        {erase}
      </aside>
    );
  }

  if (opening) {
    const set = (change: Partial<typeof opening>): void => store.commit({ ...doc, openings: doc.openings.map((otherOpening) => (otherOpening === opening ? { ...otherOpening, ...change } : otherOpening)) });
    const len = wallLength(doc.walls.find((otherWall) => otherWall.id === opening.wall)!);

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{{ door: tr('Door'), window: tr('Window'), gap: tr('Open gap') }[opening.kind]} <code>{opening.id}</code></h2>
        <ValueField label={tr('Width')} unit="cm" value={opening.width} min={20} max={len - 10} onChange={(width) => set({ width })} />
        <ValueField label={tr('Height')} unit="cm" value={opening.height} min={20} max={doc.settings.ceiling - opening.sill} onChange={(height) => set({ height })} />
        {opening.kind === 'window' && <ValueField label={tr('Sill')} unit="cm" value={opening.sill} min={0} max={doc.settings.ceiling - opening.height} onChange={(sill) => set({ sill })} />}
        {erase}
      </aside>
    );
  }

  if (tag) {
    const set = (change: Partial<typeof tag>): void => store.commit({ ...doc, rooms: doc.rooms.map((otherTag) => (otherTag === tag ? { ...otherTag, ...change } : otherTag)) });
    const room = project.rooms.find((otherRoom) => otherRoom.tag?.id === tag.id);

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{tr('Room')}</h2>
        <TextField label={tr('Name')} value={tag.name} onChange={(name) => set({ name })} />
        <SelectField label={tr('Use (sets the minimums of the standard)')} value={tag.use} options={ROOM_USES} onChange={(use) => set({ use: use as RoomUse })} />
        {room && <dl className="stats"><div><dt>{tr('Area')}</dt><dd>{decimal(room.area, 2)} m²</dd></div><div><dt>{tr('Perimeter')}</dt><dd>{decimal(room.perimeter, 2)} m</dd></div></dl>}
        {erase}
      </aside>
    );
  }

  if (item) {
    const set = (change: Partial<typeof item>): void => store.commit({ ...doc, items: doc.items.map((otherItem) => (otherItem === item ? { ...otherItem, ...change } : otherItem)) });
    const kind = ITEMS[item.type];

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{kind.label} <code>{item.id}</code></h2>
        <TextField label={tr('Name')} value={item.name} onChange={(name) => set({ name })} />
        <ValueField label={tr('Rotation')} unit="°" value={item.turn} min={-360} max={360} onChange={(turn) => set({ turn })} />
        <button type="button" onClick={() => set({ turn: (item.turn + 90) % 360 })}>{tr('Turn 90° ')}<kbd>R</kbd></button>
        <ColorField label={tr('Colour')} value={item.color ?? kind.color} onChange={(color, quiet) => store.commit({ ...doc, items: doc.items.map((otherItem) => (otherItem === item ? { ...otherItem, color } : otherItem)) }, quiet)} />
        {kind.watts > 0 && (
          <>
            <ValueField label={tr('Power')} tip={tr('Typical value. Use the one on the label of your appliance.')} unit="W" value={item.watts} min={1} max={10000} onChange={(watts) => set({ watts })} />
            <SelectField label={tr('Plugged into')} value={item.plug} options={[['', tr('Unplugged')], ...doc.devices.filter((otherDevice) => otherDevice.kind === (kind.ceiling ? 'light' : 'outlet') && otherDevice.floor === item.floor).map((otherDevice): [string, string] => [otherDevice.id, `${otherDevice.name || otherDevice.id}, ${project.roomOf.get(otherDevice.id)?.name ?? tr('outside')}`])]} onChange={(plug) => set({ plug })} />
            {item.plug ? <button type="button" className="danger" onClick={() => store.commit(detach(doc, item.id))}>{tr('Unplug')}</button> : <button type="button" onClick={() => set({ plug: nearestPlug(onFloor(doc, item.floor), project.rooms.filter((room) => room.floor === item.floor), item.type, item.x, item.y) })}>{tr('Plug into the nearest outlet')}</button>}
            <CheckField label={tr('On now')} value={item.on} onChange={(on) => set({ on })} />
            <p className="hint">{tr('With it selected, Shift + click on an outlet also plugs it in. Several appliances can share the same one.')}</p>
          </>
        )}
        <p className="hint">{tr('Mark for testing. It is left out of the sizing.')}</p>
        {erase}
      </aside>
    );
  }

  if (device) {
    return <aside className="inspector" aria-label={tr('Properties')}><DeviceForm doc={doc} d={device} project={project} />{erase}</aside>;
  }

  if (conduit) {
    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{tr('Conduit ')}<code>{conduit.id}</code></h2>
        <dl className="stats">
          <div><dt>{tr('Joins')}</dt><dd>{tr('{0} to {1}', conduit.a, conduit.b)}</dd></div>
          <div><dt>{tr('Path')}</dt><dd>{VIA_NAMES[conduit.via]}</dd></div>
          <div><dt>{tr('Length')}</dt><dd>{decimal(conduit.length)} m</dd></div>
          <div><dt>{tr('Diameter')}</dt><dd>{conduit.dn} mm</dd></div>
          <div data-tip={tr('Part of the bore taken by the wires. The limit is 53% with one cable, 31% with two and 40% with three or more.')}><dt>{tr('Fill')}</dt><dd>{Math.round(conduit.fill * 100)}{tr('% of ')}{Math.round(conduit.limit * 100)}%</dd></div>
          <div><dt>{tr('Bends')}</dt><dd>{conduit.bends}{tr(', up to ')}{maxPull(conduit.bends)} m</dd></div>
          <div data-tip={tr('Sum of all conductors, with 30 cm of slack in each box.')}><dt>{tr('Wire in this run')}</dt><dd>{decimal(wireMetres(conduit))} m</dd></div>
        </dl>
        <table><thead><tr><th>{tr('Circuit')}</th><th>{tr('Wire')}</th><th className="n">mm²</th><th className="n">m</th></tr></thead><tbody>{conduit.wires.map((run) => <tr key={run.circuit + run.role}><td>{run.circuit}</td><td>{run.count} {ROLE_NAMES[run.role]}</td><td className="n">{gauge(run.section)}</td><td className="n">{decimal(run.count * (conduit.length + SLACK))}</td></tr>)}</tbody></table>
        {conduit.cables.map((cable) => <p key={cable.circuit} className="hint">{tr('Circuit ')}{cable.circuit}{tr(': one sheathed cable with ')}{cable.cores}{tr(' cores, ')}{gauge(cable.section)} mm².</p>)}
        <button type="button" className="danger" data-tip={tr('Lets {0} loose. Whatever came after it looks for another way.', conduit.b)} onClick={() => cutConduit(conduit)}>{tr('Cut this run')}</button>
        <p className="hint">{tr('The route is calculated. To change it, cut and join in another way, or move the points. The diameter is chosen under Sizing and standards.')}</p>
      </aside>
    );
  }

  const area = project.rooms.reduce((total, room) => total + room.area, 0);
  const use = usage(doc, project);

  return (
    <aside className="inspector" aria-label={tr('Properties')}>
      <h2><House />{tr('House')}</h2>
      <TextField label={tr('Name')} value={doc.name} onChange={(name) => store.commit({ ...doc, name })} />
      <SelectField label={tr('Power supply')} value={doc.settings.supply} options={SUPPLIES} onChange={(value) => settings({ supply: value as HouseSettings['supply'] })} />
      <SelectField label={tr('Cable type')} tip={tr('Loose wires: one conductor of each colour. Sheathed cable: all inside a single jacket, one cable per circuit. Lighting always uses loose wires.')} value={doc.settings.cabling} options={[['single', tr('Loose wires, one per conductor')], ['multi', tr('One sheathed cable per circuit')]]} onChange={(value) => settings({ cabling: value as HouseSettings['cabling'] })} />
      <SelectField label={tr('Ground wire')} tip={tr('Rule of the house. Each point can still take or drop its own ground.')} value={doc.settings.earth} options={[['all', tr('At every point')], ['power', tr('Only at outlets and equipment')], ['none', tr('At none, except where I mark it')]]} onChange={(value) => settings({ earth: value as HouseSettings['earth'] })} />
      <SelectField label={tr('A new point comes')} tip={tr('Applies to the lamps, switches, outlets and equipment you place on the plan.')} value={doc.settings.newPoints} options={[['auto', tr('Already connected, automatically')], ['off', tr('Not connected, for me to choose')]]} onChange={(value) => settings({ newPoints: value as HouseSettings['newPoints'] })} />
      <SheetList doc={doc} active={sheet} onActive={onSheet} commit={(house) => store.commit(house)} />
      <h3><Building2 />{tr('Floors')}</h3>
      {doc.floors.map((title, position) => (
        <div key={position} className="floor">
          <TextField label={position === 0 ? tr('Below') : tr('Level {0}', position)} value={title} onChange={(name) => store.commit({ ...doc, floors: doc.floors.map((floor, index) => (index === position ? name.trim() || floor : floor)) })} />
          {doc.floors.length > 1 && <button type="button" className="danger" data-tip={tr('Deletes the floor with everything on it. Undo brings it back.')} onClick={() => store.load(removeFloor(doc, position))}><Trash2 />{tr('Remove')}</button>}
        </div>
      ))}
      <div className="row">
        <button type="button" data-tip={tr('Copies walls, doors, windows and names from the top floor.')} onClick={() => store.commit(addFloor(doc, true))}><Copy />{tr('New identical floor')}</button>
        <button type="button" onClick={() => store.commit(addFloor(doc, false))}><Plus />{tr('New empty floor')}</button>
      </div>
      {doc.floors.length > 1 && <ValueField label={tr('Slab thickness')} unit="cm" value={doc.settings.slab} min={5} max={60} onChange={(slab) => settings({ slab })} />}
      <ValueField label={tr('Ceiling height')} unit="cm" value={doc.settings.ceiling} min={210} max={600} onChange={(ceiling) => store.commit({ ...doc, settings: { ...doc.settings, ceiling }, devices: doc.devices.map((otherDevice) => (inGround(otherDevice) ? otherDevice : onCeiling(otherDevice) ? { ...otherDevice, height: ceiling } : { ...otherDevice, height: Math.min(otherDevice.height, ceiling - 10) })) })} />
      <ValueField label={tr('Ambient temperature')} unit="°C" value={doc.settings.temperature} min={10} max={60} onChange={(temperature) => settings({ temperature })} />
      <ValueField label={tr('Circuits per conduit, at most')} value={doc.settings.maxCircuitsPerConduit} min={1} max={9} onChange={(count) => settings({ maxCircuitsPerConduit: Math.round(count) })} />
      <dl className="stats">
        <div><dt>{tr('Inner area')}</dt><dd>{decimal(area)} m²</dd></div>
        <div><dt>{tr('Circuits')}</dt><dd>{project.circuits.length}</dd></div>
        <div><dt>{tr('Demand')}</dt><dd>{decimal(project.demand / 1000)} kVA</dd></div>
        <div><dt>{tr('Main breaker')}</dt><dd>{project.mainBreaker} A</dd></div>
      </dl>
      {use.points.length > 0 && (
        <>
          <h3 data-tip={tr('Sum of the appliances marked as on and of the dedicated equipment.')}>{tr('On now: ')}{decimal(use.watts / 1000)} kW</h3>
          {use.alerts.length === 0 ? <p className="ok">{tr('No outlet or breaker above the limit.')}</p> : <ul className="checks">{use.alerts.map((alert) => <li key={alert.text} className="aviso"><button type="button" onClick={() => store.select([alert.target])}><strong>{tr('Use')}</strong> {alert.text}</button></li>)}</ul>}
        </>
      )}
      <h3><ShieldCheck />{tr('Check against NBR 5410')}</h3>
      {project.checks.length === 0 ? <p className="ok">{tr('Nothing pending.')}</p> : (
        <ul className="checks">
          {project.checks.map((check, index) => <li key={index} className={check.level}><button type="button" disabled={!check.target} onClick={() => check.target && store.select([check.target])}><strong>{check.level === 'error' ? tr('Error') : tr('Warning')}</strong> {check.text}{check.ref && <small> Item {check.ref}</small>}</button></li>)}
        </ul>
      )}
    </aside>
  );
}

function eraseSelection(): void {
  const stuck = lockedIds(store.doc);
  const ids = new Set([...store.selection].filter((id) => !stuck.has(id)));

  if (ids.size > 0) {
    const next = removeItems(store.doc, ids);
    store.selection = new Set();
    store.commit(next);
  }
}

/** Lets go of the point at the far end of a conduit; the ones after it find another way by themselves. */
function cutConduit(conduit: { b: string }): void {
  store.selection = new Set([conduit.b]);
  store.commit({ ...store.doc, devices: store.doc.devices.map((device) => (device.id === conduit.b ? { ...device, feed: 'off', from: '' } : device)) });
}

function duplicateSelection(): void {
  const floors = new Set([store.doc.walls, store.doc.rooms, store.doc.devices, store.doc.items].flat().filter((entity) => store.selection.has(entity.id)).map((entity) => entity.floor));
  const opening = store.doc.openings.find((otherOpening) => store.selection.has(otherOpening.id));
  const floor = [...floors][0] ?? store.doc.walls.find((wall) => wall.id === opening?.wall)?.floor;

  if (floor !== undefined) {
    const made = duplicate(onFloor(store.doc, floor), store.selection);

    if (made.ids.size > 0) {
      store.selection = made.ids;
      store.commit(withFloor(store.doc, floor, made.doc));
    }
  }
}

function planSvg(doc: HouseDoc): string {
  const svg = document.querySelector<SVGSVGElement>('svg.plan')!.cloneNode(true) as SVGSVGElement;
  const [left, top, right, bottom] = planBounds(doc);
  const [width, height] = [right - left + 160, bottom - top + 160];
  svg.setAttribute('viewBox', `${left - 80} ${top - 80} ${width} ${height}`);
  svg.setAttribute('width', String(width * 2));
  svg.setAttribute('height', String(height * 2));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.querySelectorAll(':scope > rect').forEach((element) => element.remove());
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = 'svg{background:#fff}text{font-family:monospace;stroke:none}.dim{fill:#585858;font-size:12.5px}.tag,.roomname{fill:#161616}.roomname{font-family:sans-serif;font-weight:600}.handle{display:none}.tag,.dim,.roomname{paint-order:stroke;stroke:#fff;stroke-width:3px}';
  svg.prepend(style);

  return new XMLSerializer().serializeToString(svg);
}

async function rasterize(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));

  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const otherCanvas = canvas.getContext('2d')!;
    otherCanvas.fillStyle = '#fff';
    otherCanvas.fillRect(0, 0, canvas.width, canvas.height);
    otherCanvas.drawImage(image, 0, 0);

    return await new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(tr('the browser did not produce the image.')))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const settle = (ms = 60): Promise<void> => new Promise((done) => window.setTimeout(done, ms));

export function HouseApp(): React.ReactNode {
  const doc = useStore(store);
  const [view, setView] = useState<View>('plan');
  const [tool, setTool] = useState<HouseTool>({ kind: 'select' });
  const [layers, setLayers] = useState<Set<Layer>>(new Set(['dims', 'points', 'conduits', 'items']));
  const [preview, setPreview] = useState<HouseDoc | null>(null);
  const [fit, setFit] = useState(0);
  const [marks, setMarks] = useState<Set<ProblemKind> | null>(null);
  const [focus, setFocus] = useState({ id: '', n: 0 });
  const [wantedSheet, setSheet] = useState('');
  const sheetId = doc.sheets.some((otherSheet) => otherSheet.id === wantedSheet) ? wantedSheet : '';
  const [face, setFace] = useState<{ wall: string; side: 1 | -1 }>({ wall: '', side: 1 });
  const [keys, setKeys] = useState(true);
  const [notice, setNotice] = useState('');
  const [panel, setPanel] = useState<'export' | 'examples' | null>(null);
  const [wantedFloor, setFloor] = useState(0);
  const floor = Math.min(wantedFloor, doc.floors.length - 1);
  const three = useRef<House3DHandle>(null);
  const shown = useMemo(() => (preview ? withFloor(doc, floor, preview) : doc), [preview, doc, floor]);
  const slice = useMemo(() => onFloor(shown, floor), [shown, floor]);
  const under = useMemo(() => (floor > 0 ? doc.walls.filter((wall) => wall.floor === floor - 1) : []), [doc, floor]);
  const plan = useMemo<FloorStore>(() => ({
    get doc() {
      return onFloor(store.doc, floor);
    },
    get selection() {
      return store.selection;
    },
    set selection(ids) {
      store.selection = ids;
    },
    commit: (next) => store.commit(withFloor(store.doc, floor, stamp(onFloor(store.doc, floor), next, sheetId))),
    select: (ids) => store.select(ids),
  }), [floor, sheetId]);
  const goTo = (level: number): void => {
    store.select([]);
    setFloor(level);
  };
  // Paint, sun and furniture never reach the electrical project, so they do not redo it.
  const project = useMemo(() => designProject(shown), [shown.walls, shown.openings, shown.rooms, shown.devices, shown.floors, shown.settings, shown.overrides]);
  const problems = useMemo(() => findProblems(shown, project), [shown, project]);
  const marked = marks && problems.filter((problem) => marks.has(problem.kind));
  const nextProblem = (step: 1 | -1): void => {
    const ids = [...new Set((marked ?? []).map((problem) => problem.target))];

    if (ids.length > 0) {
      const at = ids.indexOf(focus.id);
      const id = ids[at < 0 ? 0 : (at + step + ids.length) % ids.length];
      store.select([id]);
      setFocus({ id, n: focus.n + 1 });
    }
  };
  const highlight = (): void => setMarks(marks ? null : new Set(Object.keys(PROBLEMS) as ProblemKind[]));
  const [arch, setArch] = useState<ArchTool>({ kind: 'select' });
  const busiest = useRef('');
  const first = [...store.selection][0] ?? '';

  // Something picked in a list or in 3D brings its floor along.
  useEffect(() => {
    const own = doc.walls.find((wall) => wall.id === first) ?? doc.devices.find((device) => device.id === first) ?? doc.items.find((item) => item.id === first) ?? doc.rooms.find((tag) => tag.id === first);
    const otherConduit = project.conduits.find((conduit) => conduit.id === first);
    const ends = otherConduit ? [project.floorOf.get(otherConduit.a)!, project.floorOf.get(otherConduit.b)!] : own ? [own.floor] : [];

    if (ends.length > 0 && !ends.includes(floor)) {
      setFloor(ends[0]);
    }
  }, [first]);

  const commit = useCallback((house: HouseDoc, quiet?: boolean) => store.commit(house, quiet), []);
  const pick3d = useCallback((id: string) => store.select(id ? [id] : []), []);

  if (!face.wall || !doc.walls.some((wall) => wall.id === face.wall)) {
    const count = new Map<string, number>();
    project.cuts.forEach((cut) => count.set(cut.wall, (count.get(cut.wall) ?? 0) + 1));
    busiest.current = [...count].sort((left, right) => right[1] - left[1])[0]?.[0] ?? doc.walls[0]?.id ?? '';
  } else {
    busiest.current = face.wall;
  }

  const openWall = (wall: string): void => {
    const cuts = project.cuts.filter((cut) => cut.wall === wall);
    setFace({ wall, side: cuts.filter((cut) => cut.side === 1).length >= cuts.length / 2 ? 1 : -1 });
    setView('walls');
  };
  const load = (next: HouseDoc): void => {
    store.load(next);
    setTool({ kind: 'select' });
    setView('plan');
    setFloor(0);
    setPanel(null);
    setFit((count) => count + 1);
  };
  const save = (): void => download(`${slug(doc.name)}.house.json`, JSON.stringify(store.doc, null, 1));

  const open = async (): Promise<void> => {
    const text = await pickFile();

    if (text) {
      try {
        load(readHouse(JSON.parse(text)));
        setNotice('');
      } catch (error) {
        setNotice(error instanceof SyntaxError ? tr('The file is not valid JSON.') : (error as Error).message);
      }
    }
  };

  const suggest = (): void => {
    if (project.rooms.length === 0) {
      setNotice(tr('Close at least one room with walls before suggesting the points.'));

      return;
    }

    const next = suggestDevices(doc);
    const added = next.devices.length - doc.devices.length;
    store.commit(next);
    setNotice(added > 0 ? tr('{0} points placed. The ones already there stayed where they were.', added) : tr('The minimum points of the standard are already in place.'));
  };

  const turn = (): void => {
    if (view === 'architecture' && arch.kind === 'item') {
      setArch({ ...arch, turn: (arch.turn + 90) % 360 });

      return;
    }

    if (tool.kind === 'item') {
      setTool({ ...tool, turn: (tool.turn + 90) % 360 });
    } else if (doc.items.some((item) => store.selection.has(item.id))) {
      store.commit({ ...doc, items: doc.items.map((item) => (store.selection.has(item.id) ? { ...item, turn: (item.turn + 90) % 360 } : item)) });
    }
  };
  const name = slug(doc.name);
  const inPlan = async (): Promise<string> => {
    setView('plan');
    store.select([]);
    await settle(200);

    return planSvg(onFloor(store.doc, floor));
  };
  const in3d = async (which: '3d' | 'architecture' = '3d'): Promise<House3DHandle> => {
    setView(which);
    await settle();

    for (let index = 0; index < 50 && !three.current; index += 1) {
      await settle(100);
    }

    await settle(300);

    if (!three.current) {
      throw new Error(tr('the 3D view didn\'t open.'));
    }

    return three.current;
  };
  const sheet = (suffix: string, text: string) => (): void => download(`${name}-${suffix}.csv`, text, 'text/csv');
  const suffix = doc.floors.length > 1 ? `-${slug(doc.floors[floor])}` : '';
  const exports: ExportRow[] = [
    { label: tr('Project (JSON)'), text: tr('The complete house, to open here again.'), run: save },
    { label: tr('Plan (SVG)'), text: tr('Vector drawing of the current floor, with the layers shown now.'), run: async () => download(`${name}${suffix}-${tr('plan')}.svg`, await inPlan(), 'image/svg+xml') },
    { label: tr('Plan (PNG)'), text: tr('The same drawing as an image.'), run: async () => download(`${name}${suffix}-${tr('plan')}.png`, await rasterize(await inPlan())) },
    { label: tr('3D image (PNG)'), text: tr('The 3D view.'), run: async () => download(`${name}-3d.png`, await (await in3d()).png()) },
    { label: tr('3D model (GLB)'), text: tr('The house in three dimensions, for Blender and other viewers.'), run: async () => download(`${name}.glb`, await (await in3d()).glb()) },
    { label: tr('Architecture (PNG)'), text: tr('The house with colours, roof and sun, as on the Architecture tab.'), run: async () => download(`${name}-${tr('architecture')}.png`, await (await in3d('architecture')).png()) },
    { label: tr('Architecture (GLB)'), text: tr('The same model with furniture and textures, for Blender and others.'), run: async () => download(`${name}-${tr('architecture')}.glb`, await (await in3d('architecture')).glb()) },
    { label: tr('Circuits (CSV)'), text: tr('Load table with cable, breaker, drop and metres of wire.'), run: sheet('circuits', circuitsCsv(project)) },
    { label: tr('Conduits and wires (CSV)'), text: tr('Each run with length, fill and wires.'), run: sheet(tr('conduits'), conduitsCsv(project)) },
    { label: tr('Where to cut (CSV)'), text: tr('Each groove and box, with measures.'), run: sheet(tr('cuts'), cutsCsv(project)) },
    { label: tr('Materials (CSV)'), text: tr('The shopping list.'), run: sheet(tr('materials'), materialsCsv(project)) },
    { label: tr('Print or PDF'), text: tr('The open tab, through the browser dialog. You can save it as PDF there.'), run: async () => {
      setPanel(null);
      await settle(200);
      window.print();
    } },
  ];
  const selectAll = (): void => {
    const here = onFloor(store.doc, floor);
    const out = new Set([...hiddenIds(here), ...lockedIds(here)]);
    store.select([here.walls, here.openings, here.rooms, here.devices, here.items].flat().map((entity) => entity.id).filter((id) => !out.has(id)));
  };
  const erase = (): void => {
    const conduit = project.conduits.find((otherConduit) => store.selection.has(otherConduit.id));

    if (conduit && store.selection.size === 1) {
      cutConduit(conduit);
    } else {
      eraseSelection();
    }
  };
  const file: KeyRow[] = [
    { keys: 'Ctrl+Z', label: tr('Undo'), icon: Undo2, run: () => store.undo() },
    { keys: 'Ctrl+Y', label: tr('Redo'), icon: Redo2, run: () => store.redo() },
    { keys: 'Ctrl+S', label: tr('Save'), icon: Save, tip: tr('Downloads the house as a file (Ctrl+S). The browser also keeps the last state by itself.'), run: save },
  ];
  const archRows: KeyRow[] = [
    { keys: tr('Click'), label: arch.kind === 'paint' ? tr('Paints') : arch.kind === 'item' ? tr('Places the furniture') : tr('Selects the furniture'), icon: MousePointerClick },
    { keys: tr('Drag from the menu'), label: tr('Places in the house'), icon: Hand },
    { keys: tr('Drag furniture'), label: tr('Moves it along the wall'), icon: Move },
    { keys: tr('Drag an empty spot'), label: tr('Turns the view'), icon: Rotate3d },
    { keys: tr('Right button'), label: tr('Pans the view'), icon: MouseRight },
    { keys: tr('Wheel'), label: 'Zoom', icon: ZoomIn },
    { keys: 'V', label: tr('Select'), icon: MousePointer2, run: () => setArch({ kind: 'select' }) },
    { keys: 'R', label: tr('Turn'), icon: RotateCw, tip: tr('Turns the selected furniture by 90 degrees.'), run: turn },
    { keys: 'Delete', label: tr('Delete'), icon: Trash2, run: eraseSelection },
    ...file,
    { keys: 'Esc', label: tr('Cancel'), icon: CircleX, tip: tr('Drops the tool, or clears the selection.'), run: () => (arch.kind === 'select' ? store.select([]) : setArch({ kind: 'select' })) },
  ];
  const rows: KeyRow[] = [
    { keys: tr('Click'), label: tr('Selects'), icon: MousePointerClick },
    { keys: tr('Drag from the menu'), label: tr('Places on the plan'), icon: Hand },
    { keys: tr('Drag'), label: tr('Moves the thing or the view'), icon: Move, tip: tr('Moves a point, appliance, door, window or wall. On an empty spot, moves the view.') },
    { keys: tr('Drag the end of a wall'), label: tr('Moves the corner'), icon: Spline },
    { keys: tr('Shift + click on a lamp'), label: tr('Joins it to the switch'), icon: Lightbulb, tip: tr('Connects the lamp to the selected switch, or disconnects it.') },
    { keys: tr('Shift + click on an outlet'), label: tr('Plugs the appliance'), icon: Plug, tip: tr('Plugs the selected appliance into that outlet.') },
    { keys: tr('Shift + click on another point'), label: tr('Takes power from it'), icon: Zap, tip: tr('The selected point is then fed from the clicked one.') },
    { keys: tr('Shift + drag an empty spot'), label: tr('Selects an area'), icon: SquareDashedMousePointer },
    { keys: tr('Ctrl + click'), label: tr('Adds to the selection'), icon: CopyPlus, tip: tr('Clicking what is already selected removes it.') },
    { keys: tr('Wheel'), label: 'Zoom', icon: ZoomIn },
    { keys: 'W', label: tr('Join'), icon: Cable, tip: tr('Joins one point to another. Doing it again separates them.'), run: () => setTool({ kind: 'link' }) },
    { keys: 'X', label: tr('Disconnect'), icon: Unplug, tip: tr('Then click the line or the point.'), run: () => setTool({ kind: 'unlink' }) },
    { keys: 'R', label: tr('Turn'), icon: RotateCw, tip: tr('Turns the selected appliance by 90 degrees.'), run: turn },
    { keys: 'Ctrl+D', label: tr('Duplicate'), icon: Copy, run: duplicateSelection },
    { keys: 'Delete', label: tr('Delete'), icon: Trash2, tip: tr('On a conduit, cuts the run.'), run: erase },
    { keys: 'Ctrl+A', label: tr('Select all'), icon: BoxSelect, tip: tr('Everything on this floor.'), run: selectAll },
    { keys: 'D', label: tr('Problems'), icon: TriangleAlert, tip: tr('Dims the rest and marks whatever has an error, a warning, is orphan or was spliced by hand (D).'), run: highlight },
    { keys: '0', label: tr('Fit'), icon: Maximize, tip: tr('Shows the whole floor.'), run: () => setFit((count) => count + 1) },
    ...file,
    { keys: 'Esc', label: tr('Cancel'), icon: CircleX, tip: tr('Drops the tool, or clears the selection.'), run: () => (tool.kind === 'select' ? store.select([]) : setTool({ kind: 'select' })) },
  ];

  useEffect(() => {
    const press = (event: KeyboardEvent): void => {
      if (typing(event) || document.querySelector('dialog[open]')) {
        return;
      }

      const device = (kind: Device['kind'], extra: Partial<Device> = {}) => (): void => setTool({ kind: 'device', device: kind, extra });
      const table: Record<string, () => void> = event.ctrlKey || event.metaKey
        ? { z: () => (event.shiftKey ? store.redo() : store.undo()), y: () => store.redo(), s: save, ...(view === 'plan' ? { a: selectAll, d: duplicateSelection } : {}) }
        : { v: () => setTool({ kind: 'select' }), d: highlight, w: () => setTool({ kind: 'link' }), x: () => setTool({ kind: 'unlink' }), m: () => setTool({ kind: 'measure' }), c: () => setTool({ kind: 'room' }), r: turn, p: () => setTool({ kind: 'wall' }), 1: () => setTool({ kind: 'opening', opening: 'door' }), 2: () => setTool({ kind: 'opening', opening: 'window' }), 3: () => setTool({ kind: 'opening', opening: 'gap' }), l: device('light'), i: device('switch'), t: device('outlet', { height: 30 }), q: device('board'), delete: erase, backspace: erase, 0: () => setFit((count) => count + 1), h: () => setKeys((shortcuts) => !shortcuts), escape: () => (tool.kind === 'select' ? store.select([]) : setTool({ kind: 'select' })) };
      const own: Record<string, () => void> = { v: () => setArch({ kind: 'select' }), r: turn, delete: eraseSelection, backspace: eraseSelection, h: () => setKeys((shortcuts) => !shortcuts), escape: () => (arch.kind === 'select' ? store.select([]) : setArch({ kind: 'select' })) };
      const run = (view === 'architecture' && !event.ctrlKey && !event.metaKey ? own : table)[event.key.toLowerCase()];

      if (run) {
        event.preventDefault();
        run();
      }
    };
    window.addEventListener('keydown', press);

    return () => window.removeEventListener('keydown', press);
  });

  return (
    <div className={`app house view-${view}`}>
      <header className="top">
        <h1>{tr('Electrical Lab')}</h1>
        <ModuleTabs current="house" />
        <div className="views" role="tablist" aria-label={tr('House views')}>
          {VIEWS.map(([otherView, Mark, label, tip]) => <button key={otherView} type="button" role="tab" data-tip={tip} aria-selected={view === otherView} onClick={() => setView(otherView)}><Mark />{label}</button>)}
        </div>
        <div className="menu">
          <button type="button" data-tip={tr('Starts an empty house. Undo brings the current one back.')} onClick={() => load(emptyHouse())}><FilePlus2 />{tr('New')}</button>
          <button type="button" data-tip={tr('Opens a house saved as a .house.json file.')} onClick={() => void open()}><FolderOpen />{tr('Open')}</button>
          <button type="button" data-tip={tr('Downloads the house as a file (Ctrl+S). The browser also keeps the last state by itself.')} onClick={save}><Save />{tr('Save')}</button>
          <button type="button" data-tip={tr('Plan, 3D, spreadsheets and printing.')} onClick={() => setPanel('export')}><Download />{tr('Export')}</button>
          <button type="button" onClick={() => setPanel('examples')}><LayoutGrid />{tr('Examples')}</button>
          <span className="gap" />
          <button type="button" aria-label={tr('Undo')} data-tip={tr('Undo (Ctrl+Z)')} disabled={!store.canUndo} onClick={() => store.undo()}><Undo2 /></button>
          <button type="button" aria-label={tr('Redo')} data-tip={tr('Redo (Ctrl+Y)')} disabled={!store.canRedo} onClick={() => store.redo()}><Redo2 /></button>
        </div>
      </header>
      {notice && <p className="notice info" role="status">{notice} <button type="button" onClick={() => setNotice('')}>{tr('Got it')}</button></p>}
      {view === 'plan' && <Tools tool={tool} onPick={setTool} />}
      {view === 'architecture' && <ArchTools tool={arch} onPick={setArch} />}
      <main>
        {view === 'plan' && (
          <>
            <div className="run">
              <div className="switch" role="tablist" aria-label={tr('Storey')}>{doc.floors.map((title, index) => <button key={index} type="button" role="tab" aria-selected={index === floor} onClick={() => goTo(index)}>{title}</button>)}</div>
              <button type="button" data-tip={tr('Copies the walls of the top floor to a new one above it. There are more options on the house panel.')} onClick={() => {
                store.commit(addFloor(doc, true));
                goTo(doc.floors.length);
              }}><Building2 />{tr('+ Floor')}</button>
              <button type="button" className="primary" data-tip={tr('Places the minimum of lights, switches, outlets and panel the standard asks for, without touching what is already there.')} onClick={suggest}><Sparkles />{tr('Suggest points')}</button>
              <button type="button" className="withicon" aria-pressed={tool.kind === 'link'} data-tip={tr('Drag from whoever has power to whoever will get it (W). Click here again to stop.')} onClick={() => setTool({ kind: tool.kind === 'link' ? 'select' : 'link' })}><Icon name="link" />{tr('Join')}</button>
              <button type="button" className="withicon" aria-pressed={tool.kind === 'unlink'} data-tip={tr('Click the line or the point you want to disconnect (X). Click here again to stop.')} onClick={() => setTool({ kind: tool.kind === 'unlink' ? 'select' : 'unlink' })}><Icon name="unlink" />{tr('Disconnect')}</button>
              <span className="split" />
              {LAYERS.map(([otherLayer, icon, label]) => <CheckField key={otherLayer} icon={icon} label={label} value={layers.has(otherLayer)} onChange={(on) => setLayers(new Set(on ? [...layers, otherLayer] : [...layers].filter((layer) => layer !== otherLayer)))} />)}
            </div>
            {marks && (
              <div className="run marks" aria-label={tr('Highlighted problems')}>
                {(Object.keys(PROBLEMS) as ProblemKind[]).map((otherProblemKind) => <span key={otherProblemKind} className="mark" style={{ '--mark': PROBLEMS[otherProblemKind].color } as React.CSSProperties}><b aria-hidden="true">{PROBLEMS[otherProblemKind].sign}</b><CheckField label={`${PROBLEMS[otherProblemKind].label} (${problems.filter((problem) => problem.kind === otherProblemKind).length})`} tip={PROBLEMS[otherProblemKind].tip} value={marks.has(otherProblemKind)} onChange={(on) => setMarks(new Set(on ? [...marks, otherProblemKind] : [...marks].filter((problemKind) => problemKind !== otherProblemKind)))} /></span>)}
                <button type="button" disabled={!marked?.length} onClick={() => nextProblem(-1)}><ChevronLeft />{tr('Previous')}</button>
                <button type="button" disabled={!marked?.length} onClick={() => nextProblem(1)}><ChevronRight />{tr('Next')}</button>
                <output>{marked?.length === 0 ? tr('Nothing to highlight.') : marked?.filter((problem) => problem.target === first).map((problem) => problem.text.replace(/\.?$/, '.')).join(' ') || tr('Click Next to go one by one.')}</output>
              </div>
            )}
            <Plan onCut={cutConduit} problems={marked} focus={focus} store={plan} floor={floor} under={under} project={project} preview={preview && slice} setPreview={setPreview} tool={tool} setTool={setTool} layers={layers} fit={fit} />
            <div className="legend">
              {(Object.keys(KIND_COLORS) as (keyof typeof KIND_COLORS)[]).map((circuitKind) => {
                const Mark = KIND_ICONS[circuitKind];

                return <span key={circuitKind}><b style={{ background: KIND_COLORS[circuitKind] }}><Mark /></b>{KIND_NAMES[circuitKind]}</span>;
              })}
              <span><b style={{ background: '#5e5e5e' }}><Layers2 /></b>{tr('More than one use')}</span>
              <span><i className="dash" />{tr('Through the wall')}</span>
              <span><i className="dash dots" />{tr('Through the floor')}</span>
              <button type="button" aria-pressed={marks !== null} data-tip={tr('Dims the rest and marks whatever has an error, a warning, is orphan or was spliced by hand (D).')} onClick={highlight}><TriangleAlert />{tr('Highlight problems (')}{new Set(problems.map((problem) => problem.target)).size})</button>
              <button type="button" data-tip={tr('Shows the whole floor.')} onClick={() => setFit((count) => count + 1)}><Maximize />{tr('Fit')}</button>
            </div>
          </>
        )}
        {view === 'walls' && <Elevation doc={doc} project={project} wall={busiest.current} side={face.side} onWall={openWall} onSide={(side) => setFace({ wall: busiest.current, side })} />}
        {view === '3d' && <House3D ref={three} doc={doc} project={project} picked={first} select={pick3d} />}
        {view === 'architecture' && <Architecture ref={three} doc={doc} rooms={project.rooms} tool={arch} picked={first} select={pick3d} commit={commit} />}
        {view === 'standards' && <SizingSheet doc={doc} project={project} commit={(house) => store.commit(house)} show={(id) => {
          store.select([id]);
          setView('plan');
        }} />}
        {view === 'board' && <Board doc={doc} project={project} />}
      </main>
      {view === 'architecture' && !doc.items.some((item) => item.id === first) && <ArchPanel doc={doc} commit={commit} />}
      {(view === 'plan' || view === '3d' || (view === 'architecture' && doc.items.some((item) => item.id === first))) && <Inspector doc={doc} project={project} openWall={openWall} sheet={sheetId} onSheet={setSheet} />}
      {(view === 'plan' || view === 'architecture') && <KeyBar rows={view === 'plan' ? rows : archRows} open={keys} onToggle={() => setKeys(!keys)} />}
      {panel === 'export' && <ExportDialog rows={exports} onClose={() => setPanel(null)} />}
      {panel === 'examples' && (
        <Dialog title={tr('Examples')} onClose={() => setPanel(null)}>
          <section className="examples">
            <button type="button" onClick={() => load(sampleHouse())}>{tr('63 m² single-storey house')}</button>
            <button type="button" onClick={() => load(sampleTwoFloors())}>{tr('Two-storey house with furniture and appliances')}</button>
            <button type="button" onClick={() => load(sampleStudio())}>{tr('Studio with an overloaded outlet')}</button>
            <button type="button" onClick={() => load(sampleThreeFloors())}>{tr('Three-storey house with garage')}</button>
          </section>
          <p className="hint">{tr('Opening an example replaces the current house. Undo brings it back.')}</p>
        </Dialog>
      )}
    </div>
  );
}

