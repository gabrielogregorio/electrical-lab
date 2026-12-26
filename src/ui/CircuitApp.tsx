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

const KEY = 'bancada.circuito';
const store = new DocStore<CircuitDoc>(restore(KEY, readCircuit, () => EXAMPLES.find((e) => e.title === 'Pisca-pisca com 555')!.build()), KEY);

const SPEEDS: [string, number, string][] = [
  ['Tempo real', 1, 'Um segundo do circuito dura um segundo no relógio. Bom para ver um capacitor descarregar.'],
  ['10×', 10, 'Dez segundos do circuito a cada segundo.'],
  ['1 min/s', 60, 'Um minuto do circuito a cada segundo.'],
  ['1 h/s', 3600, 'Uma hora do circuito a cada segundo. Para cargas muito lentas e baterias.'],
];
const AGING: [string, string][] = [['0', 'Só o tempo do circuito'], ['0.25', '15 min por segundo'], ['1', '1 hora por segundo'], ['10', '10 horas por segundo'], ['100', '100 horas por segundo'], ['1000', '1000 horas por segundo']];

function span(seconds: number): string {
  const [n, unit] = seconds >= 172800 ? [seconds / 86400, 'dias'] : seconds >= 7200 ? [seconds / 3600, 'h'] : seconds >= 120 ? [seconds / 60, 'min'] : [seconds, 's'];

  return unit === 's' ? formatValue(n, 's', 3) : `${n.toFixed(1).replace('.', ',')} ${unit}`;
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
    drawPart(g, { id: '', type: def.type, x: 0, y: 0, rot: 0, flip: false, props }, { stroke: '#c9d6cf', body: '#26312c', text: '#dfe8e3', soft: '#8fa39a' }, null, { scale: 6, labels: false });
  }, [def]);

  return <canvas ref={ref} width={88} height={60} aria-hidden="true" />;
}

function Palette({ active, onPick, onDrop }: { active: string; onPick: (type: string) => void; onDrop: () => void }): React.ReactNode {
  const [query, setQuery] = useState('');
  const found = Object.values(CATALOG).filter((d) => matches(query, `${d.label} ${d.type} ${d.words ?? ''} ${d.category}`));

  return (
    <aside className="palette" aria-label="Componentes">
      <MenuFilter label="Buscar componente" value={query} onChange={setQuery} />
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
        {found.length === 0 && <p className="empty">Nada com “{query}”.</p>}
      </div>
    </aside>
  );
}

function Reading({ sim, id }: { sim: SimClient; id: string }): React.ReactNode {
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 8));
  const r = sim.reading(id);

  return r ? (
    <dl className="stats">
      <div><dt>Tensão</dt><dd>{formatValue(r.v, 'V', 4)}</dd></div>
      <div><dt>Corrente</dt><dd>{formatValue(r.i, 'A', 4)}</dd></div>
      <div><dt>Potência</dt><dd>{formatValue(r.p, 'W', 4)}</dd></div>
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
    <section className="plate" aria-label="Nominal e agora">
      <table>
        <thead><tr><th data-tip="O que a peça mede ou aguenta."> </th><th className="n" data-tip="Valor em que a peça trabalha bem.">Ideal</th><th className="n" data-tip="Passando disto ela esquenta demais ou rompe.">Máximo</th><th className="n" data-tip="Valor neste instante da simulação.">Agora</th></tr></thead>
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
        ? <p className="alert" role="alert">Esta peça {failureText(part.type, part.props, h)}.</p>
        : <dl className="stats">
            <div data-tip="Quanto do limite térmico está em uso, já contando o tempo para esquentar. Acima de 100% ela começa a estragar."><dt>Esforço</dt><dd>{Math.round(h.strain * 100)}%</dd></div>
            {(rating.life || part.props.life !== undefined) && <div data-tip="Parte da vida útil que já foi embora."><dt>{part.type === 'battery' ? 'Carga usada' : 'Desgaste'}</dt><dd>{(h.wear * 100).toFixed(h.wear < 0.01 ? 3 : 1).replace('.', ',')}%</dd></div>}
          </dl>)}
      {h && (h.failure > 0 || h.wear > 0.001) && <button type="button" onClick={() => sim.repair(part.id)} data-tip="Põe uma peça nova, igual, no mesmo lugar.">Trocar peça</button>}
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
      <div data-tip="Metade da capacitância vezes a tensão ao quadrado."><dt>Energia guardada</dt><dd>{formatValue(0.5 * c * v * v, 'J', 3)}</dd></div>
      <div data-tip="Volts por segundo neste instante: corrente dividida pela capacitância."><dt>{emptying ? 'Descarregando' : 'Carregando'}</dt><dd>{formatValue(Math.abs(i / c), 'V/s', 3)}</dd></div>
      {emptying && Number.isFinite(tau) && <div data-tip="Uma constante de tempo leva a tensão a 37%. Com cinco, sobra menos de 1%."><dt>Quase vazio em</dt><dd>{span(5 * tau)}</dd></div>}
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
      <span><strong>{ids[0]}</strong> {part && h ? failureText(part.type, part.props, h) : 'queimou'}.{ids.length > 1 ? ` Mais ${ids.length - 1}: ${ids.slice(1, 6).join(', ')}${ids.length > 6 ? '…' : ''}.` : ''}</span>
      <button type="button" onClick={() => show(ids[0])}>Ver peça</button>
      <button type="button" onClick={() => sim.repair(ids[0])}>Trocar peça</button>
      {ids.length > 1 && <button type="button" onClick={() => sim.repair()}>Trocar todas</button>}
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
      <aside className="inspector" aria-label="Propriedades">
        <h2>Circuito</h2>
        <TextField label="Nome" value={doc.name} onChange={(name) => store.commit({ ...doc, name })} />
        <ValueField label="Nível lógico alto" tip="Tensão que as portas lógicas usam para o 1." unit="V" value={doc.logicVoltage} min={1} max={24} onChange={(logicVoltage) => store.commit({ ...doc, logicVoltage })} />
        <ValueField label="Passo máximo (0 = automático)" tip="Maior salto de tempo entre dois cálculos. Menor é mais preciso e mais lento." unit="s" value={doc.maxStep} min={0} onChange={(maxStep) => store.commit({ ...doc, maxStep })} />
        <CheckField label="Partir do ponto de operação DC" tip="Começa com capacitores já carregados, como se o circuito estivesse ligado há muito tempo." value={doc.steady} onChange={(steady) => {
          const next = { ...doc, steady };
          store.commit(next);
          sim.sync(next, true);
        }} />
        <h3>Queima e desgaste</h3>
        <CheckField label="Peças podem queimar" tip="Desligado, tudo é ideal e aguenta qualquer valor." value={doc.burn} onChange={(burn) => store.commit({ ...doc, burn })} />
        <CheckField label="Esquentar no tempo da tela" tip="Em câmera lenta uma peça levaria horas para queimar. Ligado, ela esquenta no ritmo do seu relógio." value={doc.screenHeat} onChange={(screenHeat) => store.commit({ ...doc, screenHeat })} />
        <SelectField label="Envelhecimento" tip="Acelera só o desgaste, para ver em segundos o que leva meses." value={String(doc.aging)} options={AGING} onChange={(v) => store.commit({ ...doc, aging: Number(v) })} />
        <button type="button" onClick={() => sim.repair()} data-tip="Zera queimas e desgaste do circuito inteiro.">Trocar todas as peças</button>
        <p className="hint">{doc.parts.length} componentes, {doc.wires.length} fios. Clique em um componente à esquerda e depois na área de desenho.</p>
      </aside>
    );
  }

  if (picked.length !== 1 || wires.length > 0) {
    const wire = picked.length === 0 && wires.length === 1 ? wires[0] : null;

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>{wire ? 'Fio' : `${picked.length + wires.length} itens`}</h2>
        {wire && <button type="button" disabled={full} onClick={() => addScope({ kind: 'point', x: wire.x1, y: wire.y1 })}>Ver tensão deste nó</button>}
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
    <aside className="inspector" aria-label="Propriedades">
      <h2 data-tip={PART_HELP[part.type]}>{def.label} <code>{part.id}</code></h2>
      <Reading sim={sim} id={part.id} />
      <Charge sim={sim} part={part} />
      {board && <BoardPart store={store} part={part} joint={joint} turn={turn} />}
      {def.models && <SelectField label="Modelo" tip="Preenche as especificações com valores típicos desse modelo. Depois você pode mudar cada uma." value={model} options={[['', 'Personalizado'], ...def.models.map(([name]): [string, string] => [name, name])]} onChange={(name) => {
        const found = def.models!.find(([n]) => n === name);

        if (found) {
          view()?.setProps(part.id, found[1]);
        }
      }} />}
      {def.props.filter((p) => !p.limit).map((p) => <PropField key={p.key} part={part} def={p} set={set} />)}
      <Nameplate sim={sim} part={part} />
      {limits.length > 0 && (
        <details>
          <summary data-tip="Mude o que a peça aguenta. São valores típicos: confira no datasheet.">Especificações: o que aguenta</summary>
          <div className="stack">{limits.map((p) => <PropField key={p.key} part={part} def={p} set={set} />)}<p className="hint">Valores típicos. Confira no datasheet da peça que você tem.</p></div>
        </details>
      )}
      {pins === 2 && (
        <div className="row">
          <button type="button" disabled={full} onClick={() => addScope({ kind: 'voltage', part: part.id })}>Ver tensão</button>
          <button type="button" disabled={full} onClick={() => addScope({ kind: 'current', part: part.id })}>Ver corrente</button>
        </div>
      )}
      {pins !== 2 && pins > 0 && <p className="hint">Para ver no osciloscópio, selecione um fio ligado a este componente.</p>}
      <button type="button" onClick={() => see3d(part.id)}>Ver em 3D</button>
      <Actions view={view} />
    </aside>
  );
}

function Actions({ view }: { view: () => CircuitView | null }): React.ReactNode {
  return (
    <div className="row">
      <button type="button" onClick={() => view()?.rotate()}>Girar</button>
      <button type="button" onClick={() => view()?.flip()}>Espelhar</button>
      <button type="button" onClick={() => view()?.duplicate()}>Duplicar</button>
      <button type="button" className="danger" onClick={() => view()?.erase()}>Apagar</button>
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
      <span>{text || 'Passe o mouse em um fio ou componente para ler tensão e corrente.'}</span>
      {open > 0 && <span className="warn">{open} {open === 1 ? 'terminal solto' : 'terminais soltos'}</span>}
      {f && <span className="mono">t = {formatValue(f.time, 's', 4)} · {sim.running ? `${formatValue(f.rate, 's/s', 2)}` : 'pausado'} · {sim.extraction.net.nodeCount} nós</span>}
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
  const [mode, setMode] = useState<'esquema' | '3d'>('esquema');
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
      throw new Error('a vista 3D não abriu.');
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

  const save = (): void => download(`${slug(doc.name)}.circuito.json`, JSON.stringify(store.doc, null, 1));

  const open = async (): Promise<void> => {
    const text = await pickFile();

    if (text) {
      try {
        load(readCircuit(JSON.parse(text)));
        setNotice('');
      } catch (e) {
        setNotice(e instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : (e as Error).message);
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
    ...(mode === '3d' ? ([
      ...(onBoard ? [['Arrastar peça', 'muda de lugar na placa'], ['Clique na solda', 'mostra os pinos da peça'], ['R', 'gira a peça na placa', () => three.current?.turn()]] : []),
      ['Clique', 'seleciona; em chave, liga e desliga'],
      ['Arrastar no vazio', 'gira a vista'],
      ['Botão direito', 'desloca a vista'],
      ['Roda', 'aproxima e afasta'],
      ['Delete', 'apaga a peça', () => get()?.erase()],
    ] as KeyRow[]) : ([
    ['Clique', 'seleciona; em chave ou entrada lógica, liga e desliga'],
    ['Arrastar peça', 'move, com os fios junto'],
    ['Arrastar de um terminal', 'puxa um fio'],
    ['Arrastar no vazio', 'seleciona por área'],
    ['Shift + clique', 'soma à seleção'],
    ['Botão direito ou do meio', 'arrasta a vista'],
    ['Roda', 'zoom'],
    ['Ctrl+X', 'recorta', () => get()?.cut()],
    ['Ctrl+A', 'seleciona tudo', () => get()?.selectAll()],
    ] as KeyRow[])),
    ['Ctrl+Z', 'desfaz', () => store.undo()],
    ['Ctrl+Y', 'refaz', () => store.redo()],
    ['Espaço', 'roda ou pausa', () => sim.setRunning(!running)],
    ['.', 'avança um passo', () => sim.step()],
    ['Ctrl+S', 'salva em arquivo', save],
    ['Esc', 'cancela', () => get()?.cancel()],
  ];
  const name = slug(doc.name);
  const comma = (v: number): string => String(v).replace('.', ',');
  const exports: ExportRow[] = [
    { label: 'Projeto (JSON)', text: 'O circuito completo, para abrir de novo aqui.', run: save },
    { label: 'Imagem do esquema (PNG)', text: 'O desenho, para colar em documento.', run: async () => download(`${name}.png`, await view.current!.picture()) },
    { label: 'Imagem 3D (PNG)', text: 'A vista 3D do ângulo em que está.', run: async () => download(`${name}-3d.png`, await (await in3d()).png()) },
    { label: 'Modelo 3D (GLB)', text: 'As peças em três dimensões, para Blender e outros visualizadores.', run: async () => download(`${name}.glb`, await (await in3d()).glb()) },
    { label: 'Lista de peças (CSV)', text: 'Cada componente com seus valores, para planilha.', run: () => download(`${name}-pecas.csv`, `\ufeff${['Peça;Tipo;Valores', ...doc.parts.filter((p) => p.type !== 'text').map((p) => `${p.id};${CATALOG[p.type].label};${CATALOG[p.type].props.filter((q) => q.kind !== 'memory').map((q) => `${q.label}: ${typeof p.props[q.key] === 'number' ? formatValue(Number(p.props[q.key]), q.unit ?? '') : String(p.props[q.key] ?? q.def)}`).join(', ').replace(/;/g, ',')}`)].join('\r\n')}`, 'text/csv') },
    { label: 'Osciloscópio (CSV)', text: 'Tempo, mínimo e máximo de cada canal na janela atual.', run: () => {
      if (sim.traces.length === 0) {
        throw new Error('nenhum canal ligado. Selecione uma peça e use Ver tensão.');
      }

      download(`${name}-osciloscopio.csv`, `\ufeff${['Canal;Tempo (s);Mínimo;Máximo', ...sim.traces.flatMap((t) => Array.from({ length: t.samples.length / 3 }, (_, k) => [t.label, ...t.samples.slice(3 * k, 3 * k + 3).map(comma)].join(';')))].join('\r\n')}`, 'text/csv');
    } },
    { label: 'Netlist SPICE (.cir)', text: 'SPICE é o formato de texto que os simuladores profissionais leem, como LTspice e ngspice. Leva as ligações e os valores, sem o desenho.', run: () => download(`${name}.cir`, toSpice(extract(doc).net, doc.name), 'text/plain') },
  ];
  const groups = useMemo(() => [...new Set(EXAMPLES.map((e) => e.group))], []);

  return (
    <div className="app circuit">
      <header className="top">
        <h1>Bancada</h1>
        <ModuleTabs current="circuitos" />
        <div className="menu">
          <button type="button" data-tip="Começa um circuito vazio. Desfazer traz o atual de volta." onClick={() => load(emptyCircuit())}>Novo</button>
          <button type="button" data-tip="Abre um circuito salvo em arquivo .circuito.json." onClick={() => void open()}>Abrir</button>
          <button type="button" data-tip="Baixa o circuito em arquivo (Ctrl+S). O navegador também guarda sozinho o último estado." onClick={save}>Salvar</button>
          <button type="button" data-tip="Imagem, 3D, lista de peças, dados do osciloscópio e SPICE." onClick={() => setPanel('export')}>Exportar</button>
          <button type="button" data-tip="Circuitos prontos para rodar e mexer." onClick={() => setPanel('examples')}>Exemplos</button>
          <span className="gap" />
          <button type="button" disabled={!store.canUndo} data-tip="Desfazer (Ctrl+Z)" onClick={() => store.undo()}>Desfazer</button>
          <button type="button" disabled={!store.canRedo} data-tip="Refazer (Ctrl+Y)" onClick={() => store.redo()}>Refazer</button>
          <span className="gap" />
          <button type="button" data-tip="Resposta em frequência: quanto o circuito amplifica ou corta em cada frequência, e quanto atrasa. Serve para filtros e amplificadores." onClick={() => setPanel('bode')}>Bode</button>
          <button type="button" data-tip="Varia uma fonte aos poucos e desenha o que acontece com uma tensão. Mostra a curva de um diodo ou de um transistor." onClick={() => setPanel('sweep')}>Varredura DC</button>
          <button type="button" data-tip="Testa todas as combinações de 0 e 1 das entradas lógicas e lista as saídas." onClick={() => setPanel('truth')}>Tabela verdade</button>
        </div>
      </header>
      {notice && <p className="notice" role="alert">{notice} <button type="button" onClick={() => setNotice('')}>Entendi</button></p>}
      <Palette active={tool.kind === 'place' ? tool.type : ''} onPick={(type) => get()?.setTool({ kind: 'place', type, rot: 0, flip: false })} onDrop={() => get()?.setTool({ kind: 'select' })} />
      <main>
        <div className="run">
          <div className="switch" role="tablist" aria-label="Vista do circuito">
            <button type="button" role="tab" aria-selected={mode === 'esquema'} onClick={() => setMode('esquema')}>Esquema</button>
            <button type="button" role="tab" aria-selected={mode === '3d'} data-tip="As mesmas peças em três dimensões, funcionando." onClick={() => setMode('3d')}>3D</button>
          </div>
          <button type="button" className="primary" data-tip="Roda ou pausa a simulação (Espaço)." onClick={() => sim.setRunning(!running)}>{running ? 'Pausar' : 'Rodar'}</button>
          <button type="button" disabled={running} data-tip="Avança um cálculo por vez (tecla ponto). Precisa estar pausado." onClick={() => sim.step()}>Passo</button>
          <button type="button" data-tip="Volta ao tempo zero, com peças novas e capacitores no valor inicial." onClick={() => sim.sync(doc, true)}>Reiniciar</button>
          <label data-tip="Tempo do circuito que passa a cada segundo do relógio. Um 555 pede câmera lenta; um capacitor grande pede pressa.">
            Velocidade
            <input type="range" min={-7} max={4} step={0.1} value={Math.log10(doc.speed)} onChange={(e) => store.commit({ ...doc, speed: Number((10 ** Number(e.target.value)).toPrecision(2)) }, true)} />
            <output>{formatValue(doc.speed, 's/s', 2)}</output>
          </label>
          {SPEEDS.map(([name, speed, tip]) => <button key={name} type="button" aria-pressed={doc.speed === speed} data-tip={tip} onClick={() => pace(speed)}>{name}</button>)}
        </div>
        {mode === 'esquema' && (
          <div className="run tools" role="toolbar" aria-label="Edição">
            <button type="button" aria-pressed={tool.kind === 'select'} data-tip="Clique seleciona, arrastar move. Puxe de um terminal para fazer um fio." onClick={() => get()?.setTool({ kind: 'select' })}>Selecionar <kbd aria-hidden="true">V</kbd></button>
            <button type="button" aria-pressed={tool.kind === 'wire'} data-tip="Clique onde o fio começa e onde termina." onClick={() => get()?.setTool({ kind: 'wire' })}>Fio <kbd aria-hidden="true">W</kbd></button>
            <button type="button" aria-pressed={tool.kind === 'cut'} data-tip="Clique num trecho para apagar só ele, ou arraste atravessando vários fios. As peças ficam." onClick={() => get()?.setTool({ kind: 'cut' })}>Cortar fio <kbd aria-hidden="true">K</kbd></button>
            <span className="gap" />
            <button type="button" disabled={!canTurn} data-tip="Gira 90 graus a seleção ou a peça que você está colocando." onClick={() => get()?.rotate()}>Girar <kbd aria-hidden="true">R</kbd></button>
            <button type="button" disabled={!canTurn} data-tip="Espelha a seleção." onClick={() => get()?.flip()}>Espelhar <kbd aria-hidden="true">F</kbd></button>
            <button type="button" disabled={!chosen} data-tip="Faz uma cópia ao lado." onClick={() => get()?.duplicate()}>Duplicar <kbd aria-hidden="true">Ctrl+D</kbd></button>
            <button type="button" disabled={!chosen} onClick={() => get()?.copy()}>Copiar <kbd aria-hidden="true">Ctrl+C</kbd></button>
            <button type="button" onClick={() => get()?.paste()}>Colar <kbd aria-hidden="true">Ctrl+V</kbd></button>
            <button type="button" className="danger" disabled={!chosen} onClick={() => get()?.erase()}>Apagar <kbd aria-hidden="true">Del</kbd></button>
            <span className="gap" />
            <button type="button" onClick={() => get()?.zoom(0.8)} aria-label="Afastar" data-tip="Afastar">−</button>
            <button type="button" onClick={() => get()?.zoom(1.25)} aria-label="Aproximar" data-tip="Aproximar">+</button>
            <button type="button" data-tip="Mostra o circuito inteiro." onClick={() => get()?.fit()}>Enquadrar <kbd aria-hidden="true">0</kbd></button>
          </div>
        )}
        <Burnt sim={sim} show={(id) => store.select([id])} />
        <div className="work">
        <canvas ref={canvas} className="board" data-drop="" tabIndex={0} aria-label="Desenho do circuito" />
          {mode === '3d' && <Suspense fallback={<p className="empty">Montando as peças…</p>}><Circuit3D ref={three} store={store} sim={sim} view={get} focus={focus} board={board} onJoint={setJoint} /></Suspense>}
        </div>
        <Status sim={sim} text={status} />
        <Scope store={store} sim={sim} />
      </main>
      <Inspector doc={doc} sim={sim} view={get} see3d={see3d} board={mode === '3d' && doc.board.on ? board : null} joint={joint} turn={() => three.current?.turn()} />
      <KeyBar rows={rows} open={keys} onToggle={() => setKeys(!keys)} />
      {panel === 'export' && <ExportDialog rows={exports} onClose={() => setPanel(null)} />}
      {panel === 'examples' && (
        <Dialog title="Exemplos" onClose={() => setPanel(null)}>
          {groups.map((g) => (
            <section key={g} className="examples">
              <h3>{g}</h3>
              {EXAMPLES.filter((e) => e.group === g).map((e) => <button key={e.title} type="button" onClick={() => load({ ...e.build(), board: { ...doc.board, joints: {}, place: {} } })}>{e.title}</button>)}
            </section>
          ))}
          <p className="hint">Abrir um exemplo troca o circuito atual. Dá para voltar com Desfazer.</p>
        </Dialog>
      )}
      {panel === 'bode' && <Dialog wide title="Diagrama de Bode" onClose={() => setPanel(null)}><Bode doc={doc} /></Dialog>}
      {panel === 'sweep' && <Dialog wide title="Varredura DC" onClose={() => setPanel(null)}><Sweep doc={doc} /></Dialog>}
      {panel === 'truth' && <Dialog title="Tabela verdade" onClose={() => setPanel(null)}><Truth doc={doc} /></Dialog>}
    </div>
  );
}
