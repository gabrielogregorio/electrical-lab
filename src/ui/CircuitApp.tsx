import { Box, BoxSelect, ChartLine, ChartSpline, CircleX, CircuitBoard, ClipboardPaste, Copy, CopyPlus, Download, FilePlus2, FlipHorizontal2, FolderOpen, Gauge, LayoutGrid, MapPin, Maximize, MousePointer2, MousePointerClick, MouseRight, Move, Pause, Play, Redo2, Rotate3d, RotateCcw, RotateCw, Save, Scissors, Spline, SquareDashedMousePointer, StepForward, Table2, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { csv } from '../csv';
import { localMark, tr } from '../i18n';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { carry } from './carry';
import { CATALOG, CATEGORIES, defaults, type PartDef } from '../circuit/catalog';
import { emptyCircuit, extract, readCircuit, type CircuitDoc, type Part, type ScopeSpec } from '../circuit/document';
import { EXAMPLES } from '../circuit/examples';
import { PART_HELP, PROP_HELP } from '../circuit/help';
import { toSpice } from '../circuit/spice';
import { formatValue } from '../circuit/units';
import { RATINGS } from '../engine/ratings';
import { bool, num } from '../engine/types';
import { Bode, Sweep, Truth } from './Analysis';
import { BoardPanel, BoardPart } from './BoardPanel';
import { BoardClient } from './boardClient';
import type { Handle3D } from './Circuit3D';
import { ModuleTabs } from './App';
import { CircuitView } from './circuitView';
import { Scope } from './Scope';
import { SimClient, failureText } from './simClient';
import { DocStore, download, pickFile, restore, slug, useStore } from './store';
import { drawPart } from './symbols';
import { MenuFilter, matches, CheckField, Dialog, ExportDialog, KeyBar, SelectField, TextField, ValueField, typing, type ExportRow, type KeyRow } from './widgets';

const Circuit3D = lazy(() => import('./Circuit3D').then((m) => ({ default: m.Circuit3D })));

const KEY = 'circuit';
const store = new DocStore<CircuitDoc>(restore(KEY, readCircuit, () => EXAMPLES.find((e) => e.title === tr('Blinker with a 555'))!.build()), KEY);

const SPEEDS: [string, number, string][] = [
  [tr('Real time'), 1, tr('One second of the circuit lasts one second on the clock. Good for watching a capacitor discharge.')],
  ['10×', 10, tr('Ten seconds of the circuit every second.')],
  ['1 min/s', 60, tr('One minute of the circuit every second.')],
  ['1 h/s', 3600, tr('One hour of the circuit every second. For very slow loads and batteries.')],
];
const AGING: [string, string][] = [['0', tr('Only the circuit\'s time')], ['0.25', tr('15 min per second')], ['1', tr('1 hour per second')], ['10', tr('10 hours per second')], ['100', tr('100 hours per second')], ['1000', tr('1000 hours per second')]];

function span(seconds: number): string {
  const [n, unit] = seconds >= 172800 ? [seconds / 86400, tr('days')] : seconds >= 7200 ? [seconds / 3600, 'h'] : seconds >= 120 ? [seconds / 60, 'min'] : [seconds, 's'];

  return unit === 's' ? formatValue(n, 's', 3) : `${localMark(n.toFixed(1))} ${unit}`;
}

function PartIcon({ def }: { def: PartDef }): React.ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext('2d')!;
    const ratio = 2;
    const props = defaults(def.type);
    const pins = def.pins(props);
    const [a, b, d, e] = def.box(props);
    const x0 = Math.min(a, ...pins.map((p) => p.x));
    const x1 = Math.max(d, ...pins.map((p) => p.x));
    const y0 = Math.min(b, ...pins.map((p) => p.y));
    const y1 = Math.max(e, ...pins.map((p) => p.y));
    const scale = Math.min(40 / (x1 - x0), 26 / (y1 - y0), 9);
    c.width = 44 * ratio;
    c.height = 30 * ratio;
    g.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * (22 - ((x0 + x1) / 2) * scale), ratio * (15 - ((y0 + y1) / 2) * scale));
    drawPart(g, { id: '', type: def.type, x: 0, y: 0, rot: 0, flip: false, props }, { stroke: '#d3d3d3', body: '#1f1f1f', text: '#e6e6e6', soft: '#9e9e9e' }, null, { scale: 6, labels: false });
  }, [def]);

  return <canvas ref={ref} width={88} height={60} aria-hidden="true" />;
}

function Palette({ active, onPick, onDrop }: { active: string; onPick: (type: string) => void; onDrop: () => void }): React.ReactNode {
  const [query, setQuery] = useState('');
  const found = Object.values(CATALOG).filter((d) => matches(query, `${d.label} ${d.type} ${d.words ?? ''} ${d.category}`));

  return (
    <aside className="palette" aria-label={tr('Components')}>
      <MenuFilter label={tr('Search component')} value={query} onChange={setQuery} />
      <div className="list">
        {CATEGORIES.map((c) => {
          const items = found.filter((d) => d.category === c);

          return items.length === 0 ? null : (
            <details key={c} open>
              <summary>{c}</summary>
              {items.map((d) => (
                <button key={d.type} type="button" aria-pressed={active === d.type} data-tip={PART_HELP[d.type]} onClick={() => onPick(d.type)} onPointerDown={(e) => carry(e, () => onPick(d.type), onDrop)}>
                  <PartIcon def={d} />
                  {d.label}
                </button>
              ))}
            </details>
          );
        })}
        {found.length === 0 && <p className="empty">{tr('Nothing matches “')}{query}”.</p>}
      </div>
    </aside>
  );
}

function Reading({ sim, id }: { sim: SimClient; id: string }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 8));
  const r = sim.reading(id);

  return r ? (
    <dl className="stats">
      <div><dt>{tr('Voltage')}</dt><dd>{formatValue(r.v, 'V', 4)}</dd></div>
      <div><dt>{tr('Current')}</dt><dd>{formatValue(r.i, 'A', 4)}</dd></div>
      <div><dt>{tr('Power')}</dt><dd>{formatValue(r.p, 'W', 4)}</dd></div>
    </dl>
  ) : null;
}

/** Rated value, limit and present value of everything that can wear or break the part. */
function Nameplate({ sim, part }: { sim: SimClient; part: Part }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 8));
  const rating = RATINGS[part.type];
  const pins = sim.pins(part.id);
  const h = sim.health(part.id);

  if (!rating) {
    return null;
  }

  return (
    <section className="plate" aria-label={tr('Rated and now')}>
      <table>
        <thead><tr><th data-tip={tr('What the part measures or withstands.')}> </th><th className="n" data-tip={tr('Value at which the part works well.')}>Ideal</th><th className="n" data-tip={tr('Beyond this it overheats or breaks.')}>{tr('Maximum')}</th><th className="n" data-tip={tr('Value at this moment of the simulation.')}>{tr('Now')}</th></tr></thead>
        <tbody>{rating.limits(part.props).map((l) => {
          const now = pins ? l.read(pins.v, pins.i, part.props) : null;
          const share = now !== null && l.max ? now / l.max : 0;

          return (
            <tr key={l.label} className={share > 1 ? 'over' : share > 0.8 ? 'near' : undefined}>
              <th>{l.label}</th>
              <td className="n">{l.ideal === undefined ? '' : formatValue(l.ideal, l.unit, 3)}</td>
              <td className="n">{l.max === undefined ? '' : formatValue(l.max, l.unit, 3)}</td>
              <td className="n">{now === null ? '' : formatValue(now, l.unit, 3)}{l.max && now !== null ? <><meter min={0} max={1} value={Math.min(share, 1)} /><small>{Math.round(share * 100)}%</small></> : null}</td>
            </tr>
          );
        })}</tbody>
      </table>
      {h && (h.failure > 0
        ? <p className="alert" role="alert">{tr('This part ')}{failureText(part.type, part.props, h)}.</p>
        : <dl className="stats">
            <div data-tip={tr('How much of the thermal limit is in use, including the time it takes to heat up. Above 100% it starts to degrade.')}><dt>{tr('Stress')}</dt><dd>{Math.round(h.strain * 100)}%</dd></div>
            {(rating.life || part.props.life !== undefined) && <div data-tip={tr('Share of the lifetime already gone.')}><dt>{part.type === 'battery' ? tr('Charge used') : tr('Wear')}</dt><dd>{localMark((h.wear * 100).toFixed(h.wear < 0.01 ? 3 : 1))}%</dd></div>}
          </dl>)}
      {h && (h.failure > 0 || h.wear > 0.001) && <button type="button" onClick={() => sim.repair(part.id)} data-tip={tr('Puts a new, identical part in the same place.')}>{tr('Replace part')}</button>}
    </section>
  );
}

/** Charge of a capacitor and how long it still takes at the present current. */
function Charge({ sim, part }: { sim: SimClient; part: Part }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 8));
  const pins = sim.pins(part.id);

  if (part.type !== 'capacitor' || !pins) {
    return null;
  }

  const c = num(part.props, 'c', 1e-6);
  const v = pins.v[0] - pins.v[1];
  const i = pins.i[0];
  const tau = Math.abs(i) > 1e-12 ? (Math.abs(v) * c) / Math.abs(i) : Infinity;
  const emptying = v * i < 0;

  return (
    <dl className="stats">
      <div data-tip={tr('Half the capacitance times the voltage squared.')}><dt>{tr('Stored energy')}</dt><dd>{formatValue(0.5 * c * v * v, 'J', 3)}</dd></div>
      <div data-tip={tr('Volts per second right now: current divided by the capacitance.')}><dt>{emptying ? tr('Discharging') : tr('Charging')}</dt><dd>{formatValue(Math.abs(i / c), 'V/s', 3)}</dd></div>
      {emptying && Number.isFinite(tau) && <div data-tip={tr('One time constant takes the voltage to 37%. After five, less than 1% is left.')}><dt>{tr('Nearly empty in')}</dt><dd>{span(5 * tau)}</dd></div>}
    </dl>
  );
}

function PropField({ part, def, set }: { part: Part; def: PartDef['props'][number]; set: (key: string, v: string | number | boolean, quiet?: boolean) => void }): React.ReactNode {
  const value = part.props[def.key] ?? def.def;
  const tip = PROP_HELP[def.key];

  if (def.kind === 'bool') {
    return <CheckField label={def.label} tip={tip} value={bool(part.props, def.key)} onChange={(v) => set(def.key, v)} />;
  }

  if (def.kind === 'select') {
    return <SelectField label={def.label} tip={tip} value={String(value)} options={def.options!} onChange={(v) => set(def.key, v)} />;
  }

  if (def.kind === 'text' || def.kind === 'memory') {
    return <TextField label={def.label} tip={tip} value={String(value)} area={def.kind === 'memory'} onChange={(v) => set(def.key, v)} />;
  }

  const n = num(part.props, def.key, Number(def.def));

  return (
    <div>
      <ValueField label={def.label} tip={tip} unit={def.unit} value={n} onChange={(v) => set(def.key, v)} />
      {def.range && <input type="range" aria-label={def.label} min={def.range[0]} max={def.range[1]} step={(def.range[1] - def.range[0]) / 200} value={n} onChange={(e) => set(def.key, Number(e.target.value), true)} />}
    </div>
  );
}

/** Tells what broke, why, and lets the user look at it or put a new one. */
function Burnt({ sim, show }: { sim: SimClient; show: (id: string) => void }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => sim.burnt().join());
  const ids = sim.burnt();

  if (ids.length === 0) {
    return null;
  }

  const part = store.doc.parts.find((p) => p.id === ids[0]);
  const h = sim.health(ids[0]);

  return (
    <p className="burnt" role="alert">
      <span><strong>{ids[0]}</strong> {part && h ? failureText(part.type, part.props, h) : tr('burned')}.{ids.length > 1 ? tr(' {0} more: {1}{2}.', ids.length - 1, ids.slice(1, 6).join(', '), ids.length > 6 ? '…' : '') : ''}</span>
      <button type="button" onClick={() => show(ids[0])}>{tr('See part')}</button>
      <button type="button" onClick={() => sim.repair(ids[0])}>{tr('Replace part')}</button>
      {ids.length > 1 && <button type="button" onClick={() => sim.repair()}>{tr('Replace all')}</button>}
    </p>
  );
}

function Inspector({ doc, sim, view, see3d, board, joint, turn }: { doc: CircuitDoc; sim: SimClient; view: () => CircuitView | null; see3d: (id: string) => void; board: BoardClient | null; joint: string; turn: () => void }): React.ReactNode {
  const picked = doc.parts.filter((p) => store.selection.has(p.id));
  const wires = doc.wires.filter((w) => store.selection.has(w.id));
  const full = doc.scopes.length >= 4;
  const addScope = (s: Omit<ScopeSpec, 'id'>): void => {
    let k = 1;

    while (doc.scopes.some((q) => q.id === `s${k}`)) {
      k += 1;
    }

    store.commit({ ...doc, scopes: [...doc.scopes, { ...s, id: `s${k}` }] });
  };

  if (picked.length + wires.length === 0) {
    return board ? <BoardPanel store={store} board={board} sim={sim} /> : (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{tr('Circuit')}</h2>
        <TextField label={tr('Name')} value={doc.name} onChange={(name) => store.commit({ ...doc, name })} />
        <ValueField label={tr('Logic high level')} tip={tr('Voltage the logic gates use for 1.')} unit="V" value={doc.logicVoltage} min={1} max={24} onChange={(logicVoltage) => store.commit({ ...doc, logicVoltage })} />
        <ValueField label={tr('Maximum step (0 = automatic)')} tip={tr('Largest jump in time between two calculations. Smaller is more accurate and slower.')} unit="s" value={doc.maxStep} min={0} onChange={(maxStep) => store.commit({ ...doc, maxStep })} />
        <CheckField label={tr('Start from the DC operating point')} tip={tr('Starts with the capacitors already charged, as if the circuit had been on for a long time.')} value={doc.steady} onChange={(steady) => {
          const next = { ...doc, steady };
          store.commit(next);
          sim.sync(next, true);
        }} />
        <h3>{tr('Burning and wear')}</h3>
        <CheckField label={tr('Parts can burn')} tip={tr('When off, everything is ideal and withstands any value.')} value={doc.burn} onChange={(burn) => store.commit({ ...doc, burn })} />
        <CheckField label={tr('Heat up in screen time')} tip={tr('In slow motion a part would take hours to burn. When on, it heats up at the pace of your clock.')} value={doc.screenHeat} onChange={(screenHeat) => store.commit({ ...doc, screenHeat })} />
        <SelectField label={tr('Ageing')} tip={tr('Speeds up only the wear, to see in seconds what takes months.')} value={String(doc.aging)} options={AGING} onChange={(v) => store.commit({ ...doc, aging: Number(v) })} />
        <button type="button" onClick={() => sim.repair()} data-tip={tr('Clears the burns and wear of the whole circuit.')}>{tr('Replace all parts')}</button>
        <p className="hint">{doc.parts.length}{tr(' components, ')}{doc.wires.length}{tr(' wires. Click a component on the left and then the drawing area.')}</p>
      </aside>
    );
  }

  if (picked.length !== 1 || wires.length > 0) {
    const wire = picked.length === 0 && wires.length === 1 ? wires[0] : null;

    return (
      <aside className="inspector" aria-label={tr('Properties')}>
        <h2>{wire ? tr('Wire') : tr('{0} items', picked.length + wires.length)}</h2>
        {wire && <button type="button" disabled={full} onClick={() => addScope({ kind: 'point', x: wire.x1, y: wire.y1 })}>{tr('See this node\'s voltage')}</button>}
        <Actions view={view} />
      </aside>
    );
  }

  const part: Part = picked[0];
  const def = CATALOG[part.type];
  const set = (key: string, v: string | number | boolean, quiet = false): void => view()?.setProp(part.id, key, v, quiet);
  const pins = def.pins(part.props).length;
  const limits = def.props.filter((p) => p.limit);
  const model = def.models?.find(([, props]) => Object.entries(props).every(([k, v]) => part.props[k] === v))?.[0] ?? '';

  return (
    <aside className="inspector" aria-label={tr('Properties')}>
      <h2 data-tip={PART_HELP[part.type]}>{def.label} <code>{part.id}</code></h2>
      <Reading sim={sim} id={part.id} />
      <Charge sim={sim} part={part} />
      {board && <BoardPart store={store} part={part} joint={joint} turn={turn} />}
      {def.models && <SelectField label={tr('Model')} tip={tr('Fills the ratings with typical values for this model. You can change each one afterwards.')} value={model} options={[['', tr('Custom')], ...def.models.map(([name]): [string, string] => [name, name])]} onChange={(name) => {
        const found = def.models!.find(([n]) => n === name);

        if (found) {
          view()?.setProps(part.id, found[1]);
        }
      }} />}
      {def.props.filter((p) => !p.limit).map((p) => <PropField key={p.key} part={part} def={p} set={set} />)}
      <Nameplate sim={sim} part={part} />
      {limits.length > 0 && (
        <details>
          <summary data-tip={tr('Change what the part withstands. These are typical values: check the datasheet.')}>{tr('Ratings: what it withstands')}</summary>
          <div className="stack">{limits.map((p) => <PropField key={p.key} part={part} def={p} set={set} />)}<p className="hint">{tr('Typical values. Check the datasheet of the part you have.')}</p></div>
        </details>
      )}
      {pins === 2 && (
        <div className="row">
          <button type="button" disabled={full} onClick={() => addScope({ kind: 'voltage', part: part.id })}>{tr('See voltage')}</button>
          <button type="button" disabled={full} onClick={() => addScope({ kind: 'current', part: part.id })}>{tr('See current')}</button>
        </div>
      )}
      {pins !== 2 && pins > 0 && <p className="hint">{tr('To see it on the oscilloscope, select a wire connected to this component.')}</p>}
      <button type="button" onClick={() => see3d(part.id)}>{tr('See in 3D')}</button>
      <Actions view={view} />
    </aside>
  );
}

function Actions({ view }: { view: () => CircuitView | null }): React.ReactNode {
  return (
    <div className="row">
      <button type="button" onClick={() => view()?.rotate()}>{tr('Turn')}</button>
      <button type="button" onClick={() => view()?.flip()}>{tr('Mirror')}</button>
      <button type="button" onClick={() => view()?.duplicate()}>{tr('Duplicate')}</button>
      <button type="button" className="danger" onClick={() => view()?.erase()}>{tr('Delete')}</button>
    </div>
  );
}

function Status({ sim, text }: { sim: SimClient; text: string }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 12));
  const f = sim.frame;
  const open = sim.extraction.open.length;

  if (sim.error) {
    return <p className="status alert" role="alert">{sim.error.message}</p>;
  }

  return (
    <p className="status">
      <span>{text || tr('Hover a wire or a component to read voltage and current.')}</span>
      {open > 0 && <span className="warn">{open} {open === 1 ? tr('loose terminal') : tr('loose terminals')}</span>}
      {f && <span className="mono">t = {formatValue(f.time, 's', 4)} · {sim.running ? `${formatValue(f.rate, 's/s', 2)}` : tr('paused')} · {sim.extraction.net.nodeCount}{tr(' nodes')}</span>}
    </p>
  );
}

type Panel = 'export' | 'examples' | 'bode' | 'sweep' | 'truth' | null;

export function CircuitApp(): React.ReactNode {
  const doc = useStore(store);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<CircuitView | null>(null);
  const [sim] = useState(() => new SimClient());
  const [board] = useState(() => new BoardClient());
  const [joint, setJoint] = useState('');
  const [status, setStatus] = useState('');
  const [, setTool] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [keys, setKeys] = useState(true);
  const [notice, setNotice] = useState('');
  const running = useSyncExternalStore(sim.subscribe, () => sim.running);
  const three = useRef<Handle3D>(null);
  const [mode, setMode] = useState<'schematic' | '3d'>('schematic');
  const [focus, setFocus] = useState('');
  const [get] = useState(() => (): CircuitView | null => view.current);
  const see3d = (id: string): void => {
    setFocus('');
    setMode('3d');
    window.setTimeout(() => setFocus(id), 300);
  };
  /** Opens the 3D view when needed and waits for it. */
  const in3d = async (): Promise<Handle3D> => {
    setMode('3d');

    for (let k = 0; k < 100 && !three.current; k += 1) {
      await new Promise((done) => window.setTimeout(done, 100));
    }

    if (!three.current) {
      throw new Error(tr('the 3D view didn\'t open.'));
    }

    await new Promise((done) => window.setTimeout(done, 200));

    return three.current;
  };

  useEffect(() => {
    sim.sync(doc);
    board.update(doc);
  }, [doc, sim, board]);

  useEffect(() => {
    sim.setSpeed(doc.speed);
  }, [doc.speed, sim]);

  useEffect(() => {
    sim.setPace(doc.screenHeat, doc.aging);
  }, [doc.screenHeat, doc.aging, doc.speed, sim]);

  useEffect(() => {
    const v = new CircuitView(canvas.current!, store, sim);
    v.onStatus = setStatus;
    v.onTool = () => setTool((n) => n + 1);
    view.current = v;
    v.fit();

    return () => v.dispose();
  }, [sim]);

  const load = (next: CircuitDoc): void => {
    store.load(next);
    sim.sync(next, true);
    sim.setRunning(true);
    view.current?.setTool({ kind: 'select' });
    window.requestAnimationFrame(() => {
      view.current?.fit();
      three.current?.fit();
    });
    setPanel(null);
  };

  const save = (): void => download(`${slug(doc.name)}.circuit.json`, JSON.stringify(store.doc, null, 1));

  const open = async (): Promise<void> => {
    const text = await pickFile();

    if (text) {
      try {
        load(readCircuit(JSON.parse(text)));
        setNotice('');
      } catch (e) {
        setNotice(e instanceof SyntaxError ? tr('The file is not valid JSON.') : (e as Error).message);
      }
    }
  };

  useEffect(() => {
    const press = (e: KeyboardEvent): void => {
      const v = view.current;

      if (!v || typing(e) || document.querySelector('dialog[open]')) {
        return;
      }

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const table: Record<string, () => void> = ctrl
        ? { z: () => (e.shiftKey ? store.redo() : store.undo()), y: () => store.redo(), c: () => v.copy(), x: () => v.cut(), v: () => v.paste(), d: () => v.duplicate(), a: () => v.selectAll(), s: save }
        : { r: () => (mode === '3d' && doc.board.on ? three.current?.turn() : v.rotate()), f: () => v.flip(), w: () => v.setTool({ kind: 'wire' }), k: () => v.setTool({ kind: 'cut' }), v: () => v.setTool({ kind: 'select' }), delete: () => v.erase(), backspace: () => v.erase(), escape: () => v.cancel(), ' ': () => sim.setRunning(!sim.running), '.': () => sim.step(), 0: () => v.fit(), h: () => setKeys((k) => !k) };
      const run = table[key];

      if (run) {
        e.preventDefault();
        run();
      }
    };
    window.addEventListener('keydown', press);

    return () => window.removeEventListener('keydown', press);
  });

  const tool = view.current?.tool ?? { kind: 'select' };
  const chosen = store.selection.size > 0;
  const canTurn = chosen || tool.kind === 'place';
  /** A speed picked by name also fits ten seconds of the screen in the scope. */
  const pace = (speed: number): void => {
    store.commit({ ...doc, speed, window: 10 * speed });
    sim.setWindow(10 * speed);
  };
  const onBoard = mode === '3d' && doc.board.on;
  const rows: KeyRow[] = [
    ...(mode === '3d' ? [
      ...(onBoard ? [
        { keys: tr('Drag a part'), label: tr('Moves it on the board'), icon: Move },
        { keys: tr('Click a joint'), label: tr('Shows the pins of the part'), icon: MapPin },
        { keys: 'R', label: tr('Turn'), icon: RotateCw, tip: tr('Turns the part on the board.'), run: () => three.current?.turn() },
      ] : []),
      { keys: tr('Click'), label: tr('Selects, or works a switch'), icon: MousePointerClick },
      { keys: tr('Drag an empty spot'), label: tr('Turns the view'), icon: Rotate3d },
      { keys: tr('Right button'), label: tr('Pans the view'), icon: MouseRight },
      { keys: tr('Wheel'), label: 'Zoom', icon: ZoomIn },
      { keys: 'Delete', label: tr('Delete'), icon: Trash2, run: () => get()?.erase() },
    ] : [
      { keys: tr('Click'), label: tr('Selects, or works a switch'), icon: MousePointerClick, tip: tr('On a switch or a logic input, turns it on and off.') },
      { keys: tr('Drag a part'), label: tr('Moves it, wires included'), icon: Move },
      { keys: tr('Drag from a terminal'), label: tr('Pulls a wire'), icon: Spline },
      { keys: tr('Drag an empty spot'), label: tr('Selects an area'), icon: SquareDashedMousePointer },
      { keys: tr('Shift + click'), label: tr('Adds to the selection'), icon: CopyPlus },
      { keys: tr('Right or middle button'), label: tr('Pans the view'), icon: MouseRight },
      { keys: tr('Wheel'), label: 'Zoom', icon: ZoomIn },
      { keys: 'Ctrl+X', label: tr('Cut out'), icon: Scissors, tip: tr('Removes the selection and keeps a copy to paste.'), run: () => get()?.cut() },
      { keys: 'Ctrl+A', label: tr('Select all'), icon: BoxSelect, run: () => get()?.selectAll() },
    ]),
    { keys: 'Ctrl+Z', label: tr('Undo'), icon: Undo2, run: () => store.undo() },
    { keys: 'Ctrl+Y', label: tr('Redo'), icon: Redo2, run: () => store.redo() },
    { keys: tr('Space'), label: running ? tr('Pause') : tr('Run'), icon: running ? Pause : Play, run: () => sim.setRunning(!running) },
    { keys: '.', label: tr('One step'), icon: StepForward, tip: tr('Advances one calculation at a time (period key). It must be paused.'), run: () => sim.step() },
    { keys: 'Ctrl+S', label: tr('Save'), icon: Save, run: save },
    { keys: 'Esc', label: tr('Cancel'), icon: CircleX, run: () => get()?.cancel() },
  ];
  const name = slug(doc.name);
  const exports: ExportRow[] = [
    { label: tr('Project (JSON)'), text: tr('The complete circuit, to open here again.'), run: save },
    { label: tr('Schematic image (PNG)'), text: tr('The drawing, to paste into a document.'), run: async () => download(`${name}.png`, await view.current!.picture()) },
    { label: tr('3D image (PNG)'), text: tr('The 3D view from its current angle.'), run: async () => download(`${name}-3d.png`, await (await in3d()).png()) },
    { label: tr('3D model (GLB)'), text: tr('The parts in three dimensions, for Blender and other viewers.'), run: async () => download(`${name}.glb`, await (await in3d()).glb()) },
    { label: tr('Part list (CSV)'), text: tr('Each component with its values, for a spreadsheet.'), run: () => download(`${name}-${tr('parts')}.csv`, csv([[tr('Part'), tr('Type'), tr('Values')], ...doc.parts.filter((p) => p.type !== 'text').map((p) => [p.id, CATALOG[p.type].label, CATALOG[p.type].props.filter((q) => q.kind !== 'memory').map((q) => `${q.label}: ${typeof p.props[q.key] === 'number' ? formatValue(Number(p.props[q.key]), q.unit ?? '') : String(p.props[q.key] ?? q.def)}`).join('; ')])]), 'text/csv') },
    { label: tr('Oscilloscope (CSV)'), text: tr('Time, minimum and maximum of each channel in the current window.'), run: () => {
      if (sim.traces.length === 0) {
        throw new Error(tr('no channel connected. Select a part and use See voltage.'));
      }

      download(`${name}-${tr('oscilloscope')}.csv`, csv([[tr('Channel'), tr('Time (s)'), tr('Minimum'), tr('Maximum')], ...sim.traces.flatMap((t) => Array.from({ length: t.samples.length / 3 }, (_, k): (string | number)[] => [t.label, ...t.samples.slice(3 * k, 3 * k + 3)]))]), 'text/csv');
    } },
    { label: 'Netlist SPICE (.cir)', text: tr('SPICE is the text format professional simulators read, such as LTspice and ngspice. It takes the connections and values, without the drawing.'), run: () => download(`${name}.cir`, toSpice(extract(doc).net, doc.name), 'text/plain') },
  ];
  const groups = useMemo(() => [...new Set(EXAMPLES.map((e) => e.group))], []);

  return (
    <div className="app circuit">
      <header className="top">
        <h1>{tr('Electrical Lab')}</h1>
        <ModuleTabs current="circuits" />
        <div className="menu">
          <button type="button" data-tip={tr('Starts an empty circuit. Undo brings the current one back.')} onClick={() => load(emptyCircuit())}><FilePlus2 />{tr('New')}</button>
          <button type="button" data-tip={tr('Opens a circuit saved as a .circuit.json file.')} onClick={() => void open()}><FolderOpen />{tr('Open')}</button>
          <button type="button" data-tip={tr('Downloads the circuit as a file (Ctrl+S). The browser also keeps the last state by itself.')} onClick={save}><Save />{tr('Save')}</button>
          <button type="button" data-tip={tr('Image, 3D, part list, oscilloscope data and SPICE.')} onClick={() => setPanel('export')}><Download />{tr('Export')}</button>
          <button type="button" data-tip={tr('Circuits ready to run and change.')} onClick={() => setPanel('examples')}><LayoutGrid />{tr('Examples')}</button>
          <span className="gap" />
          <button type="button" aria-label={tr('Undo')} disabled={!store.canUndo} data-tip={tr('Undo (Ctrl+Z)')} onClick={() => store.undo()}><Undo2 /></button>
          <button type="button" aria-label={tr('Redo')} disabled={!store.canRedo} data-tip={tr('Redo (Ctrl+Y)')} onClick={() => store.redo()}><Redo2 /></button>
          <span className="gap" />
          <button type="button" data-tip={tr('Frequency response: how much the circuit amplifies or cuts at each frequency, and how much it lags. Good for filters and amplifiers.')} onClick={() => setPanel('bode')}><ChartLine />Bode</button>
          <button type="button" data-tip={tr('Sweeps a source little by little and plots what happens to a voltage. Shows the curve of a diode or a transistor.')} onClick={() => setPanel('sweep')}><ChartSpline />{tr('DC sweep')}</button>
          <button type="button" data-tip={tr('Tests every combination of 0 and 1 on the logic inputs and lists the outputs.')} onClick={() => setPanel('truth')}><Table2 />{tr('Truth table')}</button>
        </div>
      </header>
      {notice && <p className="notice" role="alert">{notice} <button type="button" onClick={() => setNotice('')}>{tr('Got it')}</button></p>}
      <Palette active={tool.kind === 'place' ? tool.type : ''} onPick={(type) => get()?.setTool({ kind: 'place', type, rot: 0, flip: false })} onDrop={() => get()?.setTool({ kind: 'select' })} />
      <main>
        <div className="run">
          <div className="switch" role="tablist" aria-label={tr('Circuit view')}>
            <button type="button" role="tab" aria-selected={mode === 'schematic'} onClick={() => setMode('schematic')}><CircuitBoard />{tr('Schematic')}</button>
            <button type="button" role="tab" aria-selected={mode === '3d'} data-tip={tr('The same parts in three dimensions, working.')} onClick={() => setMode('3d')}><Box />3D</button>
          </div>
          <button type="button" className="primary" data-tip={tr('Runs or pauses the simulation (Space).')} onClick={() => sim.setRunning(!running)}>{running ? <Pause /> : <Play />}{running ? tr('Pause') : tr('Run')}</button>
          <button type="button" disabled={running} data-tip={tr('Advances one calculation at a time (period key). It must be paused.')} onClick={() => sim.step()}><StepForward />{tr('Step')}</button>
          <button type="button" data-tip={tr('Back to time zero, with new parts and capacitors at their initial value.')} onClick={() => sim.sync(doc, true)}><RotateCcw />{tr('Restart')}</button>
          <label data-tip={tr('Circuit time that passes in each second of the clock. A 555 asks for slow motion; a large capacitor asks for speed.')}>
            <Gauge />{tr('Speed')}
            <input type="range" min={-7} max={4} step={0.1} value={Math.log10(doc.speed)} onChange={(e) => store.commit({ ...doc, speed: Number((10 ** Number(e.target.value)).toPrecision(2)) }, true)} />
            <output>{formatValue(doc.speed, 's/s', 2)}</output>
          </label>
          {SPEEDS.map(([name, speed, tip]) => <button key={name} type="button" aria-pressed={doc.speed === speed} data-tip={tip} onClick={() => pace(speed)}>{name}</button>)}
        </div>
        {mode === 'schematic' && (
          <div className="run tools" role="toolbar" aria-label={tr('Editing')}>
            <button type="button" aria-pressed={tool.kind === 'select'} data-tip={tr('Click selects, dragging moves. Pull from a terminal to make a wire.')} onClick={() => get()?.setTool({ kind: 'select' })}><MousePointer2 />{tr('Select ')}<kbd aria-hidden="true">V</kbd></button>
            <button type="button" aria-pressed={tool.kind === 'wire'} data-tip={tr('Click where the wire starts and where it ends.')} onClick={() => get()?.setTool({ kind: 'wire' })}><Spline />{tr('Wire ')}<kbd aria-hidden="true">W</kbd></button>
            <button type="button" aria-pressed={tool.kind === 'cut'} data-tip={tr('Click a segment to delete only that one, or drag across several wires. The parts stay.')} onClick={() => get()?.setTool({ kind: 'cut' })}><Scissors />{tr('Cut wire ')}<kbd aria-hidden="true">K</kbd></button>
            <span className="gap" />
            <button type="button" disabled={!canTurn} data-tip={tr('Turns the selection, or the part you are placing, by 90 degrees.')} onClick={() => get()?.rotate()}><RotateCw />{tr('Turn ')}<kbd aria-hidden="true">R</kbd></button>
            <button type="button" disabled={!canTurn} data-tip={tr('Mirrors the selection.')} onClick={() => get()?.flip()}><FlipHorizontal2 />{tr('Mirror ')}<kbd aria-hidden="true">F</kbd></button>
            <button type="button" disabled={!chosen} data-tip={tr('Makes a copy beside it.')} onClick={() => get()?.duplicate()}><CopyPlus />{tr('Duplicate ')}<kbd aria-hidden="true">Ctrl+D</kbd></button>
            <button type="button" disabled={!chosen} onClick={() => get()?.copy()}><Copy />{tr('Copy ')}<kbd aria-hidden="true">Ctrl+C</kbd></button>
            <button type="button" onClick={() => get()?.paste()}><ClipboardPaste />{tr('Paste ')}<kbd aria-hidden="true">Ctrl+V</kbd></button>
            <button type="button" className="danger" disabled={!chosen} onClick={() => get()?.erase()}><Trash2 />{tr('Delete ')}<kbd aria-hidden="true">Del</kbd></button>
            <span className="gap" />
            <button type="button" onClick={() => get()?.zoom(0.8)} aria-label={tr('Zoom out')} data-tip={tr('Zoom out')}><ZoomOut /></button>
            <button type="button" onClick={() => get()?.zoom(1.25)} aria-label={tr('Zoom in')} data-tip={tr('Zoom in')}><ZoomIn /></button>
            <button type="button" data-tip={tr('Shows the whole circuit.')} onClick={() => get()?.fit()}><Maximize />{tr('Fit ')}<kbd aria-hidden="true">0</kbd></button>
          </div>
        )}
        <Burnt sim={sim} show={(id) => store.select([id])} />
        <div className="work">
        <canvas ref={canvas} className="board" data-drop="" tabIndex={0} aria-label={tr('Circuit drawing')} />
          {mode === '3d' && <Suspense fallback={<p className="empty">{tr('Assembling the parts…')}</p>}><Circuit3D ref={three} store={store} sim={sim} view={get} focus={focus} board={board} onJoint={setJoint} /></Suspense>}
        </div>
        <Status sim={sim} text={status} />
        <Scope store={store} sim={sim} />
      </main>
      <Inspector doc={doc} sim={sim} view={get} see3d={see3d} board={mode === '3d' && doc.board.on ? board : null} joint={joint} turn={() => three.current?.turn()} />
      <KeyBar rows={rows} open={keys} onToggle={() => setKeys(!keys)} />
      {panel === 'export' && <ExportDialog rows={exports} onClose={() => setPanel(null)} />}
      {panel === 'examples' && (
        <Dialog title={tr('Examples')} onClose={() => setPanel(null)}>
          {groups.map((g) => (
            <section key={g} className="examples">
              <h3>{g}</h3>
              {EXAMPLES.filter((e) => e.group === g).map((e) => <button key={e.title} type="button" onClick={() => load({ ...e.build(), board: { ...doc.board, joints: {}, place: {} } })}>{e.title}</button>)}
            </section>
          ))}
          <p className="hint">{tr('Opening an example replaces the current circuit. Undo brings it back.')}</p>
        </Dialog>
      )}
      {panel === 'bode' && <Dialog wide title={tr('Bode plot')} onClose={() => setPanel(null)}><Bode doc={doc} /></Dialog>}
      {panel === 'sweep' && <Dialog wide title={tr('DC sweep')} onClose={() => setPanel(null)}><Sweep doc={doc} /></Dialog>}
      {panel === 'truth' && <Dialog title={tr('Truth table')} onClose={() => setPanel(null)}><Truth doc={doc} /></Dialog>}
    </div>
  );
}
