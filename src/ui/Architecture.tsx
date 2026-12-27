import { Pause, Sun as SunIcon } from 'lucide-react';
import { tr } from '../i18n';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ITEMS } from '../house/items';
import { CITIES, daylight, defaultLook, FLOOR_FINISHES, NATURAL, PALETTE, ROOFS, sunAt, sunHours, TILES, WALL_FINISHES, windName, monthDays, type Finish, type Look, type Roof, type Sun } from '../house/look';
import type { HouseDoc, Item } from '../house/model';
import { newItem } from '../house/items';
import type { Room } from '../house/rooms';
import { square, wallFaces } from '../house/shell';
import { ArchScene, type ArchTool, type ArchView, type Spot } from './archScene';
import { carry } from './carry';
import { Icon, ModelIcon } from './Icons';
import type { House3DHandle } from './House3D';
import { decimal } from './Plan';
import { MenuFilter, matches, CheckField, SelectField, ValueField } from './widgets';

const clock = (hour: number): string => {
  const minutes = Math.round((((hour % 24) + 24) % 24) * 60);

  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const MONTHS = [tr('January'), tr('February'), tr('March'), tr('April'), tr('May'), tr('June'), tr('July'), tr('August'), tr('September'), tr('October'), tr('November'), tr('December')];

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (wanted: string, quiet?: boolean) => void }): React.ReactNode {
  return (
    <div className="field color" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="swatches">
        {PALETTE.map(([color, name]) => <button key={color} type="button" aria-label={name} data-tip={name} aria-pressed={color === value.toLowerCase()} style={{ background: color }} onClick={() => onChange(color)} />)}
        <label data-tip={tr('Any other colour.')}><input type="color" aria-label={tr('{0}, another colour', label)} value={value} onChange={(event) => onChange(event.target.value, true)} />{tr(' Other')}</label>
      </div>
    </div>
  );
}

function FinishField({ label, kinds, value, onChange }: { label: string; kinds: [string, string][]; value: Finish; onChange: (finish: Finish, quiet?: boolean) => void }): React.ReactNode {
  return (
    <>
      <SelectField label={label} value={value.kind} options={kinds} onChange={(kind) => onChange({ kind, color: NATURAL[kind] ?? value.color })} />
      <ColorField label={tr('Colour')} value={value.color} onChange={(color, quiet) => onChange({ ...value, color }, quiet)} />
    </>
  );
}

type Commit = (house: HouseDoc, quiet?: boolean) => void;

const GROUPS = [...new Set(Object.values(ITEMS).map((kind) => kind.group))].map((group) => ({ group, items: Object.entries(ITEMS).filter(([, kind]) => kind.group === group) }));

export function ArchTools({ tool, onPick }: { tool: ArchTool; onPick: (archTool: ArchTool) => void }): React.ReactNode {
  const [query, setQuery] = useState('');
  const groups = GROUPS.map((group) => ({ ...group, items: group.items.filter(([, kind]) => matches(query, `${kind.label} ${group.group}`)) })).filter((group) => group.items.length > 0);
  const parts = { select: matches(query, tr('Tool select and move')), wall: matches(query, tr('Paint walls wall room facade paint colour')), floor: matches(query, tr('Change floor ground')) };
  const [wall, setWall] = useState<Finish>({ kind: 'paint', color: '#8fb0a0' });
  const [floor, setFloor] = useState<Finish>({ kind: 'parquet', color: NATURAL.parquet });
  const brush = (surface: 'wall' | 'floor', reach: 'face' | 'room', finish: Finish): void => onPick({ kind: 'paint', surface, reach, finish });
  const on = (surface: string, reach: string): boolean => tool.kind === 'paint' && tool.surface === surface && tool.reach === reach;

  return (
    <aside className="palette plain" aria-label={tr('Paint and furniture')}>
      <MenuFilter label={tr('Search the menu')} value={query} onChange={setQuery} />
      <div className="list">
        {parts.select && <details open>
          <summary>{tr('Tool')}</summary>
          <button type="button" aria-pressed={tool.kind === 'select'} data-tip={tr('Click selects a piece of furniture, dragging moves it.')} onClick={() => onPick({ kind: 'select' })}><Icon name="select" />{tr('Select and move')}<kbd aria-hidden="true">V</kbd></button>
        </details>}
        {parts.wall && <details open>
          <summary>{tr('Paint walls')}</summary>
          <button type="button" aria-pressed={on('wall', 'face')} data-tip={tr('Paints only the clicked side.')} onClick={() => brush('wall', 'face', wall)}><Icon name="paint" />{tr('One wall')}</button>
          <button type="button" aria-pressed={on('wall', 'room')} data-tip={tr('Click inside a room to paint all its walls, or outside to paint the whole facade.')} onClick={() => brush('wall', 'room', wall)}><Icon name="bucket" />{tr('Whole room or facade')}</button>
          <div className="stack">
            <FinishField label={tr('Wall finish')} kinds={WALL_FINISHES} value={wall} onChange={(finish) => {
              setWall(finish);
              brush('wall', tool.kind === 'paint' && tool.surface === 'wall' ? tool.reach : 'face', finish);
            }} />
          </div>
        </details>}
        {parts.floor && <details open>
          <summary>{tr('Change floor')}</summary>
          <button type="button" aria-pressed={on('floor', 'room')} data-tip={tr('Click the floor of a room, or the ground.')} onClick={() => brush('floor', 'room', floor)}><Icon name="tile" />{tr('Floor or ground')}</button>
          <div className="stack">
            <FinishField label={tr('Floor type')} kinds={FLOOR_FINISHES} value={floor} onChange={(finish) => {
              setFloor(finish);
              brush('floor', 'room', finish);
            }} />
          </div>
        </details>}
        {groups.map(({ group, items }) => (
          <details key={group} open>
            <summary>{group}</summary>
            {items.map(([type, kind]) => <button key={type} type="button" aria-pressed={tool.kind === 'item' && tool.item === type} data-tip={tr('{0} by {1} cm{2}', kind.w, kind.d, kind.watts ? `, ${kind.watts} W` : '')} onClick={() => onPick({ kind: 'item', item: type, turn: 0 })} onPointerDown={(event) => carry(event, () => onPick({ kind: 'item', item: type, turn: 0 }), () => onPick({ kind: 'select' }))}><ModelIcon name={type} />{kind.label}</button>)}
          </details>
        ))}
        {groups.length === 0 && !Object.values(parts).some(Boolean) && <p className="empty">{tr('Nothing matches “')}{query}”.</p>}
      </div>
    </aside>
  );
}

export function ArchPanel({ doc, commit }: { doc: HouseDoc; commit: Commit }): React.ReactNode {
  const { look } = doc;
  const set = (change: Partial<Look>, quiet = false): void => commit({ ...doc, look: { ...look, ...change } }, quiet);
  const roof = (change: Partial<Roof>, quiet = false): void => set({ roof: { ...look.roof, ...change } }, quiet);
  const sun = (change: Partial<Sun>, quiet = false): void => set({ sun: { ...look.sun, ...change } }, quiet);
  const otherSun = look.sun;
  const hours = useMemo(() => ([[tr('bottom'), 0, 1, 180], [tr('top'), 0, -1, 0], [tr('left'), -1, 0, 270], [tr('right'), 1, 0, 90]] as const).map(([name, x, y, bearing]) => ({ name, wind: windName(bearing - otherSun.north), h: sunHours(otherSun, x, y) })), [otherSun.north, otherSun.latitude, otherSun.month, otherSun.day]);
  const pitched = look.roof.kind === 'hip' || look.roof.kind === 'gable' || look.roof.kind === 'shed';
  const city = CITIES.find(([, latitude]) => latitude === otherSun.latitude)?.[0] ?? '';
  const painted = Object.keys(look.walls).length + Object.keys(look.floors).length;

  return (
    <aside className="inspector" aria-label={tr('Architecture properties')}>
      <h2>{tr('Architecture')}</h2>
      <h3>{tr('Sun')}</h3>
      <SelectField label={tr('City')} tip={tr('It only sets the latitude, which changes the height of the sun.')} value={city} options={[['', tr('Another latitude')], ...CITIES.map(([place]): [string, string] => [place, place])]} onChange={(place) => {
        const found = CITIES.find(([name]) => name === place);

        if (found) {
          sun({ latitude: found[1] });
        }
      }} />
      <ValueField label="Latitude" unit="°" tip={tr('Negative in the southern hemisphere.')} value={otherSun.latitude} min={-66} max={66} onChange={(latitude) => sun({ latitude })} />
      <label className="field" data-tip={tr('Where north points on the plan, from its top, clockwise.')}><span>{tr('North: ')}{Math.round(otherSun.north)}°</span><input type="range" aria-label={tr('North')} min={0} max={359} step={1} value={((otherSun.north % 360) + 360) % 360} onChange={(event) => sun({ north: Number(event.target.value) }, true)} /></label>
      <div className="row">
        <SelectField label={tr('Month')} value={String(otherSun.month)} options={MONTHS.map((month, index) => [String(index + 1), month])} onChange={(value) => sun({ month: Number(value), day: Math.min(otherSun.day, monthDays(Number(value))) })} />
        <ValueField label={tr('Day')} value={otherSun.day} min={1} max={monthDays(otherSun.month)} onChange={(day) => sun({ day: Math.round(day) })} />
      </div>
      <h4>{tr('Direct sun on this day, by side of the plan')}</h4>
      <dl className="stats">{hours.map((hour) => <div key={hour.name}><dt>{tr('Side: ')}{hour.name} ({hour.wind})</dt><dd>{decimal(hour.h)} h</dd></div>)}</dl>
      <p className="hint">{tr('Counts only the free wall, with no neighbour, tree or eave in front.')}</p>
      <h3>{tr('Roof')}</h3>
      {square(doc) ? <SelectField label={tr('Type')} value={look.roof.kind} options={ROOFS} onChange={(value) => roof({ kind: value as Roof['kind'] })} /> : <p className="hint">{tr('This house has a slanted wall on the plan. For now it can only take a flat slab.')}</p>}
      {square(doc) && pitched && (
        <>
          <SelectField label={tr('Tile')} value={look.roof.tile} options={TILES} onChange={(value) => roof({ tile: value as Roof['tile'] })} />
          <ColorField label={tr('Tile colour')} value={look.roof.color} onChange={(color, quiet) => roof({ color }, quiet)} />
          <label className="field"><span>{tr('Slope: ')}{Math.round(look.roof.pitch)}%</span><input type="range" aria-label={tr('Slope')} min={5} max={100} step={1} value={look.roof.pitch} onChange={(event) => roof({ pitch: Number(event.target.value) }, true)} /></label>
          {look.roof.kind !== 'hip' && <SelectField label={look.roof.kind === 'shed' ? tr('Rises towards') : tr('Ridge')} value={look.roof.ridge} options={look.roof.kind === 'shed' ? [['auto', tr('The right side of the plan')], ['x', tr('The bottom side of the plan')]] : [['auto', tr('Along the longest side')], ['x', tr('From left to right')], ['y', tr('From top to bottom')]]} onChange={(value) => roof({ ridge: value as Roof['ridge'] })} />}
        </>
      )}
      {square(doc) && (pitched || look.roof.kind === 'slab') && <label className="field"><span>{tr('Eaves: ')}{Math.round(look.roof.eave)} cm</span><input type="range" aria-label={tr('Eaves')} min={0} max={150} step={5} value={look.roof.eave} onChange={(event) => roof({ eave: Number(event.target.value) }, true)} /></label>}
      <h3>{tr('Facade and ground')}</h3>
      <FinishField label={tr('Facade finish')} kinds={WALL_FINISHES} value={look.facade} onChange={(facade, quiet) => set({ facade }, quiet)} />
      <ColorField label={tr('Windows and frames')} value={look.frames} onChange={(frames, quiet) => set({ frames }, quiet)} />
      <ColorField label={tr('Doors')} value={look.doors} onChange={(doors, quiet) => set({ doors }, quiet)} />
      <SelectField label={tr('Terrain')} value={look.ground.kind} options={FLOOR_FINISHES} onChange={(kind) => set({ ground: { kind, color: NATURAL[kind] } })} />
      <button type="button" disabled={painted === 0} data-tip={tr('Removes the paint and the floors chosen one by one. Undo brings them back.')} onClick={() => set({ walls: {}, floors: {} })}>{tr('Clear paint (')}{painted})</button>
      <button type="button" onClick={() => set({ ...defaultLook(), sun: otherSun })}>{tr('Back to the default look')}</button>
      <p className="hint">{tr('Nothing here changes the electrical project. The roof is a drawing, not a structural calculation.')}</p>
    </aside>
  );
}

export function Architecture({ doc, rooms, tool, picked, select, commit, ref }: { doc: HouseDoc; rooms: Room[]; tool: ArchTool; picked: string; select: (id: string) => void; commit: Commit; ref: React.Ref<House3DHandle> }): React.ReactNode {
  const holder = useRef<HTMLDivElement>(null);
  const scene = useRef<ArchScene | null>(null);
  const [view, setView] = useState<ArchView>({ open: -1, furniture: true, doorsOpen: false, compass: true, lights: true });
  const [error, setError] = useState('');
  const [miss, setMiss] = useState('');
  /** Hour while the day plays or the slider moves; the file only gets the last one. */
  const [hour, setHour] = useState(doc.look.sun.hour);
  const [playing, setPlaying] = useState(false);
  const sun = useMemo(() => ({ ...doc.look.sun, hour }), [doc.look.sun, hour]);
  const { altitude, azimuth } = sunAt(sun);
  const [rise, set] = daylight(sun);
  const open = Math.min(view.open, doc.floors.length - 1);

  useEffect(() => {
    try {
      scene.current = new ArchScene(holder.current!, doc);
    } catch {
      setError(tr('This browser has no WebGL. The plan still works.'));
    }

    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
    // The camera is framed once, when the view opens.
  }, []);

  useEffect(() => setHour(doc.look.sun.hour), [doc.look.sun.hour]);

  useEffect(() => {
    if (!playing) {
      return undefined;
    }

    const timer = window.setInterval(() => setHour((current) => (current + 0.06) % 24), 50);

    return () => window.clearInterval(timer);
  }, [playing]);

  const keep = (chosen: number): void => {
    if (chosen !== doc.look.sun.hour) {
      commit({ ...doc, look: { ...doc.look, sun: { ...doc.look.sun, hour: chosen } } });
    }
  };

  const paint = (spot: Spot): void => {
    if (tool.kind !== 'paint') {
      select(spot.kind === 'item' ? spot.id : '');

      return;
    }

    const { finish, reach, surface } = tool;
    const { look } = doc;

    if (surface === 'floor' && (spot.kind === 'floor' || spot.kind === 'ground')) {
      commit({ ...doc, look: spot.kind === 'floor' ? { ...look, floors: { ...look.floors, [spot.room]: finish } } : { ...look, ground: finish } });
    } else if (surface === 'wall' && spot.kind === 'wall') {
      if (reach === 'face') {
        commit({ ...doc, look: { ...look, walls: { ...look.walls, [spot.key]: finish } } });
      } else if (spot.room) {
        const keys = wallFaces(doc, rooms).filter((face) => face.room?.id === spot.room).map((face) => face.key);
        commit({ ...doc, look: { ...look, walls: { ...look.walls, ...Object.fromEntries(keys.map((key) => [key, finish])) } } });
      } else {
        // The façade is one finish for all; the walls painted one by one outdoors give way to it.
        commit({ ...doc, look: { ...look, facade: finish, walls: Object.fromEntries(Object.entries(look.walls).filter(([key]) => !key.endsWith('|'))) } });
      }
    } else {
      setMiss(surface === 'wall' ? tr('Click a wall. To paint inside, open the house under “View”.') : tr('Click a floor or the ground. To reach the floor inside, open the house under “View”.'));

      return;
    }

    setMiss('');
  };

  useEffect(() => {
    const archScene = scene.current;

    if (archScene) {
      archScene.onSpot = paint;
      archScene.onMiss = () => setMiss(tr('It doesn\'t fit here. Click a floor or the ground. To furnish inside, open the house under “View”.'));
      archScene.onMove = (otherItem: Item) => {
        commit({ ...doc, items: doc.items.map((item) => (item.id === otherItem.id ? otherItem : item)) });
        select(otherItem.id);
      };
      archScene.onPlace = (type, x, y, turn, floor) => {
        const here = { ...doc, devices: doc.devices.filter((device) => device.floor === floor) };
        const item = { ...newItem(here, rooms.filter((room) => room.floor === floor), type, x, y, turn), id: newItem(doc, [], type, x, y).id, x, y, floor };
        commit({ ...doc, items: [...doc.items, item] });
        setMiss('');
      };
    }
  });

  useEffect(() => {
    scene.current?.update(doc, rooms, { ...view, open }, tool, picked, sun);
  }, [doc, rooms, view, open, tool, picked, sun]);

  useImperativeHandle(ref, () => ({ png: () => scene.current!.stage.png(), glb: () => scene.current!.glb() }));

  const text = miss || (tool.kind === 'item' ? tr('Click where to put it: {0}. R turns, Esc finishes.', ITEMS[tool.item].label.toLowerCase()) : tool.kind === 'paint' ? tr('{0} Esc finishes.', tool.surface === 'wall' ? tr('Click the wall to paint it.') : tr('Click the floor or the ground.')) : tr('Drag a piece of furniture to move it, or an empty spot to turn the view. Right button pans, wheel zooms.'));

  return (
    <div className="three">
      <div className="run">
        <SelectField label={tr('View')} value={String(open)} options={[['-1', tr('Whole house')], ...doc.floors.map((floor, index): [string, string] => [String(index), doc.floors.length > 1 ? tr('Open at {0}', floor) : tr('Open, without roof')])]} onChange={(value) => {
          setView({ ...view, open: Number(value) });

          // Inside, a higher view clears the walls.
          if ((Number(value) < 0) !== (open < 0)) {
            scene.current?.fit(Number(value) < 0 ? 'corner' : 'open');
          }
        }} />
        <SelectField label={tr('Seen from')} value="" options={[['', tr('Choose')], ['corner', tr('Corner')], ['front', tr('Bottom side of the plan')], ['back', tr('Top side of the plan')], ['left', tr('Left side')], ['right', tr('Right side')], ['above', tr('From above')]]} onChange={(value) => value && scene.current?.fit(value as 'corner')} />
        <CheckField label={tr('Furniture')} value={view.furniture} onChange={(furniture) => setView({ ...view, furniture })} />
        <CheckField label={tr('Doors open')} value={view.doorsOpen} onChange={(doorsOpen) => setView({ ...view, doorsOpen })} />
        <CheckField label={tr('Compass and sun path')} tip={tr('N, S, E and W on the ground. The line is the path of the sun on this day.')} value={view.compass} onChange={(compass) => setView({ ...view, compass })} />
        <CheckField label={tr('Lights at night')} tip={tr('Lights up the rooms that have a lamp.')} value={view.lights} onChange={(lights) => setView({ ...view, lights })} />
      </div>
      <div className="run sunbar">
        <button type="button" className="primary" onClick={() => {
          if (playing) {
            keep(hour);
          }

          setPlaying(!playing);
        }}>{playing ? <Pause /> : <SunIcon />}{playing ? tr('Stop the sun') : tr('Play the day')}</button>
        <label data-tip={tr('Solar time: at noon the sun is at its highest. The clock may differ by up to an hour.')}>{tr('Time ')}<input type="range" aria-label={tr('Time of day')} min={0} max={23.95} step={0.05} value={hour} onChange={(event) => {
          setPlaying(false);
          setHour(Number(event.target.value));
        }} onPointerUp={() => keep(hour)} onKeyUp={() => keep(hour)} onBlur={() => keep(hour)} /> <output>{clock(hour)}</output></label>
        <span className="mono">{altitude > 0 ? tr('Sun {0}° high, coming from the {1}', Math.round(altitude), windName(azimuth)) : tr('Night')}</span>
        <span className="mono">{tr('Rises ')}{clock(rise)}{tr(', sets ')}{clock(set)}</span>
        <span className="hint" role="status">{text}</span>
      </div>
      {error ? <p className="empty">{error}</p> : <div ref={holder} className="stage" data-drop="" />}
    </div>
  );
}
