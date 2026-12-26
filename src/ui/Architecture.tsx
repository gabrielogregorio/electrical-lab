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

const clock = (h: number): string => {
  const m = Math.round((((h % 24) + 24) % 24) * 60);

  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string, quiet?: boolean) => void }): React.ReactNode {
  return (
    <div className="field color" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="swatches">
        {PALETTE.map(([c, name]) => <button key={c} type="button" aria-label={name} data-tip={name} aria-pressed={c === value.toLowerCase()} style={{ background: c }} onClick={() => onChange(c)} />)}
        <label data-tip="Qualquer outra cor."><input type="color" aria-label={`${label}, outra cor`} value={value} onChange={(e) => onChange(e.target.value, true)} /> Outra</label>
      </div>
    </div>
  );
}

function FinishField({ label, kinds, value, onChange }: { label: string; kinds: [string, string][]; value: Finish; onChange: (f: Finish, quiet?: boolean) => void }): React.ReactNode {
  return (
    <>
      <SelectField label={label} value={value.kind} options={kinds} onChange={(kind) => onChange({ kind, color: NATURAL[kind] ?? value.color })} />
      <ColorField label="Cor" value={value.color} onChange={(color, quiet) => onChange({ ...value, color }, quiet)} />
    </>
  );
}

type Commit = (d: HouseDoc, quiet?: boolean) => void;

const GROUPS = [...new Set(Object.values(ITEMS).map((i) => i.group))].map((group) => ({ group, items: Object.entries(ITEMS).filter(([, i]) => i.group === group) }));

/** Brushes and furniture. */
export function ArchTools({ tool, onPick }: { tool: ArchTool; onPick: (t: ArchTool) => void }): React.ReactNode {
  const [query, setQuery] = useState('');
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter(([, i]) => matches(query, `${i.label} ${g.group}`)) })).filter((g) => g.items.length > 0);
  const parts = { select: matches(query, 'Ferramenta selecionar e mover'), wall: matches(query, 'Pintar paredes parede cômodo fachada tinta cor'), floor: matches(query, 'Trocar piso terreno') };
  const [wall, setWall] = useState<Finish>({ kind: 'tinta', color: '#8fb0a0' });
  const [floor, setFloor] = useState<Finish>({ kind: 'taco', color: NATURAL.taco });
  const brush = (surface: 'wall' | 'floor', reach: 'face' | 'room', finish: Finish): void => onPick({ kind: 'paint', surface, reach, finish });
  const on = (surface: string, reach: string): boolean => tool.kind === 'paint' && tool.surface === surface && tool.reach === reach;

  return (
    <aside className="palette plain" aria-label="Pintura e móveis">
      <MenuFilter label="Buscar no menu" value={query} onChange={setQuery} />
      <div className="list">
        {parts.select && <details open>
          <summary>Ferramenta</summary>
          <button type="button" aria-pressed={tool.kind === 'select'} data-tip="Clique seleciona um móvel, arrastar move." onClick={() => onPick({ kind: 'select' })}><Icon name="select" />Selecionar e mover<kbd aria-hidden="true">V</kbd></button>
        </details>}
        {parts.wall && <details open>
          <summary>Pintar paredes</summary>
          <button type="button" aria-pressed={on('wall', 'face')} data-tip="Pinta só o lado clicado." onClick={() => brush('wall', 'face', wall)}><Icon name="paint" />Uma parede</button>
          <button type="button" aria-pressed={on('wall', 'room')} data-tip="Clique dentro de um cômodo para pintar todas as paredes dele, ou por fora para pintar a fachada toda." onClick={() => brush('wall', 'room', wall)}><Icon name="bucket" />Cômodo ou fachada toda</button>
          <div className="stack">
            <FinishField label="Acabamento da parede" kinds={WALL_FINISHES} value={wall} onChange={(f) => {
              setWall(f);
              brush('wall', tool.kind === 'paint' && tool.surface === 'wall' ? tool.reach : 'face', f);
            }} />
          </div>
        </details>}
        {parts.floor && <details open>
          <summary>Trocar piso</summary>
          <button type="button" aria-pressed={on('floor', 'room')} data-tip="Clique no piso de um cômodo, ou no terreno." onClick={() => brush('floor', 'room', floor)}><Icon name="tile" />Piso ou terreno</button>
          <div className="stack">
            <FinishField label="Tipo de piso" kinds={FLOOR_FINISHES} value={floor} onChange={(f) => {
              setFloor(f);
              brush('floor', 'room', f);
            }} />
          </div>
        </details>}
        {groups.map(({ group, items }) => (
          <details key={group} open>
            <summary>{group}</summary>
            {items.map(([type, i]) => <button key={type} type="button" aria-pressed={tool.kind === 'item' && tool.item === type} data-tip={`${i.w} por ${i.d} cm${i.watts ? `, ${i.watts} W` : ''}`} onClick={() => onPick({ kind: 'item', item: type, turn: 0 })} onPointerDown={(e) => carry(e, () => onPick({ kind: 'item', item: type, turn: 0 }), () => onPick({ kind: 'select' }))}><ModelIcon name={type} />{i.label}</button>)}
          </details>
        ))}
        {groups.length === 0 && !Object.values(parts).some(Boolean) && <p className="empty">Nada com “{query}”.</p>}
      </div>
    </aside>
  );
}

/** Roof, façade and sun of the whole house. */
export function ArchPanel({ doc, commit }: { doc: HouseDoc; commit: Commit }): React.ReactNode {
  const { look } = doc;
  const set = (change: Partial<Look>, quiet = false): void => commit({ ...doc, look: { ...look, ...change } }, quiet);
  const roof = (change: Partial<Roof>, quiet = false): void => set({ roof: { ...look.roof, ...change } }, quiet);
  const sun = (change: Partial<Sun>, quiet = false): void => set({ sun: { ...look.sun, ...change } }, quiet);
  const s = look.sun;
  const hours = useMemo(() => ([['de baixo', 0, 1, 180], ['de cima', 0, -1, 0], ['da esquerda', -1, 0, 270], ['da direita', 1, 0, 90]] as const).map(([name, x, y, bearing]) => ({ name, wind: windName(bearing - s.north), h: sunHours(s, x, y) })), [s.north, s.latitude, s.month, s.day]);
  const pitched = look.roof.kind === 'quatro' || look.roof.kind === 'duas' || look.roof.kind === 'uma';
  const city = CITIES.find(([, v]) => v === s.latitude)?.[0] ?? '';
  const painted = Object.keys(look.walls).length + Object.keys(look.floors).length;

  return (
    <aside className="inspector" aria-label="Propriedades da arquitetura">
      <h2>Arquitetura</h2>
      <h3>Sol</h3>
      <SelectField label="Cidade" tip="Só define a latitude, que muda a altura do sol." value={city} options={[['', 'Outra latitude'], ...CITIES.map(([c]): [string, string] => [c, c])]} onChange={(c) => {
        const found = CITIES.find(([n]) => n === c);

        if (found) {
          sun({ latitude: found[1] });
        }
      }} />
      <ValueField label="Latitude" unit="°" tip="Negativa no hemisfério sul." value={s.latitude} min={-66} max={66} onChange={(latitude) => sun({ latitude })} />
      <label className="field" data-tip="Para onde o norte aponta na planta, a partir do alto dela, no sentido do relógio."><span>Norte: {Math.round(s.north)}°</span><input type="range" aria-label="Norte" min={0} max={359} step={1} value={((s.north % 360) + 360) % 360} onChange={(e) => sun({ north: Number(e.target.value) }, true)} /></label>
      <div className="row">
        <SelectField label="Mês" value={String(s.month)} options={MONTHS.map((m, k) => [String(k + 1), m])} onChange={(v) => sun({ month: Number(v), day: Math.min(s.day, monthDays(Number(v))) })} />
        <ValueField label="Dia" value={s.day} min={1} max={monthDays(s.month)} onChange={(day) => sun({ day: Math.round(day) })} />
      </div>
      <h4>Sol direto neste dia, por lado da planta</h4>
      <dl className="stats">{hours.map((h) => <div key={h.name}><dt>Lado {h.name} ({h.wind})</dt><dd>{decimal(h.h)} h</dd></div>)}</dl>
      <p className="hint">Conta só a parede livre, sem vizinho, árvore ou beiral na frente.</p>
      <h3>Telhado</h3>
      {square(doc) ? <SelectField label="Tipo" value={look.roof.kind} options={ROOFS} onChange={(v) => roof({ kind: v as Roof['kind'] })} /> : <p className="hint">Esta casa tem parede inclinada na planta. Por enquanto ela só recebe laje plana.</p>}
      {square(doc) && pitched && (
        <>
          <SelectField label="Telha" value={look.roof.tile} options={TILES} onChange={(v) => roof({ tile: v as Roof['tile'] })} />
          <ColorField label="Cor da telha" value={look.roof.color} onChange={(color, quiet) => roof({ color }, quiet)} />
          <label className="field"><span>Inclinação: {Math.round(look.roof.pitch)}%</span><input type="range" aria-label="Inclinação" min={5} max={100} step={1} value={look.roof.pitch} onChange={(e) => roof({ pitch: Number(e.target.value) }, true)} /></label>
          {look.roof.kind !== 'quatro' && <SelectField label={look.roof.kind === 'uma' ? 'Sobe para' : 'Cumeeira'} value={look.roof.ridge} options={look.roof.kind === 'uma' ? [['auto', 'O lado direito da planta'], ['x', 'O lado de baixo da planta']] : [['auto', 'No sentido mais comprido'], ['x', 'Da esquerda para a direita'], ['y', 'De cima para baixo']]} onChange={(v) => roof({ ridge: v as Roof['ridge'] })} />}
        </>
      )}
      {square(doc) && (pitched || look.roof.kind === 'laje') && <label className="field"><span>Beiral: {Math.round(look.roof.eave)} cm</span><input type="range" aria-label="Beiral" min={0} max={150} step={5} value={look.roof.eave} onChange={(e) => roof({ eave: Number(e.target.value) }, true)} /></label>}
      <h3>Fachada e terreno</h3>
      <FinishField label="Acabamento da fachada" kinds={WALL_FINISHES} value={look.facade} onChange={(facade, quiet) => set({ facade }, quiet)} />
      <ColorField label="Janelas e batentes" value={look.frames} onChange={(frames, quiet) => set({ frames }, quiet)} />
      <ColorField label="Portas" value={look.doors} onChange={(doors, quiet) => set({ doors }, quiet)} />
      <SelectField label="Terreno" value={look.ground.kind} options={FLOOR_FINISHES} onChange={(kind) => set({ ground: { kind, color: NATURAL[kind] } })} />
      <button type="button" disabled={painted === 0} data-tip="Tira a pintura e os pisos escolhidos um a um. Desfazer traz de volta." onClick={() => set({ walls: {}, floors: {} })}>Limpar pinturas ({painted})</button>
      <button type="button" onClick={() => set({ ...defaultLook(), sun: s })}>Voltar ao visual padrão</button>
      <p className="hint">Nada aqui muda o projeto elétrico. O telhado é desenho, não cálculo de estrutura.</p>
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
      setError('Este navegador está sem WebGL. A planta continua funcionando.');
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

    const timer = window.setInterval(() => setHour((h) => (h + 0.06) % 24), 50);

    return () => window.clearInterval(timer);
  }, [playing]);

  const keep = (h: number): void => {
    if (h !== doc.look.sun.hour) {
      commit({ ...doc, look: { ...doc.look, sun: { ...doc.look.sun, hour: h } } });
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
        const keys = wallFaces(doc, rooms).filter((f) => f.room?.id === spot.room).map((f) => f.key);
        commit({ ...doc, look: { ...look, walls: { ...look.walls, ...Object.fromEntries(keys.map((k) => [k, finish])) } } });
      } else {
        // The façade is one finish for all; the walls painted one by one outdoors give way to it.
        commit({ ...doc, look: { ...look, facade: finish, walls: Object.fromEntries(Object.entries(look.walls).filter(([k]) => !k.endsWith('|'))) } });
      }
    } else {
      setMiss(surface === 'wall' ? 'Clique numa parede. Para pintar por dentro, abra a casa em “Ver”.' : 'Clique num piso ou no terreno. Para chegar ao piso de dentro, abra a casa em “Ver”.');

      return;
    }

    setMiss('');
  };

  useEffect(() => {
    const s = scene.current;

    if (s) {
      s.onSpot = paint;
      s.onMiss = () => setMiss('Aqui não dá. Clique num piso ou no terreno. Para mobiliar por dentro, abra a casa em “Ver”.');
      s.onMove = (i: Item) => {
        commit({ ...doc, items: doc.items.map((q) => (q.id === i.id ? i : q)) });
        select(i.id);
      };
      s.onPlace = (type, x, y, turn, floor) => {
        const here = { ...doc, devices: doc.devices.filter((d) => d.floor === floor) };
        const item = { ...newItem(here, rooms.filter((r) => r.floor === floor), type, x, y, turn), id: newItem(doc, [], type, x, y).id, x, y, floor };
        commit({ ...doc, items: [...doc.items, item] });
        setMiss('');
      };
    }
  });

  useEffect(() => {
    scene.current?.update(doc, rooms, { ...view, open }, tool, picked, sun);
  }, [doc, rooms, view, open, tool, picked, sun]);

  useImperativeHandle(ref, () => ({ png: () => scene.current!.stage.png(), glb: () => scene.current!.glb() }));

  const text = miss || (tool.kind === 'item' ? `Clique onde pôr: ${ITEMS[tool.item].label.toLowerCase()}. R gira, Esc termina.` : tool.kind === 'paint' ? `${tool.surface === 'wall' ? 'Clique na parede para pintar.' : 'Clique no piso ou no terreno.'} Esc termina.` : 'Arraste um móvel para mudar de lugar, ou o vazio para girar a vista. Botão direito desloca, roda aproxima.');

  return (
    <div className="three">
      <div className="run">
        <SelectField label="Ver" value={String(open)} options={[['-1', 'Casa inteira'], ...doc.floors.map((f, k): [string, string] => [String(k), doc.floors.length > 1 ? `Aberta no ${f}` : 'Aberta, sem telhado'])]} onChange={(v) => {
          setView({ ...view, open: Number(v) });

          // Inside, a higher view clears the walls.
          if ((Number(v) < 0) !== (open < 0)) {
            scene.current?.fit(Number(v) < 0 ? 'corner' : 'open');
          }
        }} />
        <SelectField label="De onde" value="" options={[['', 'Escolha'], ['corner', 'De canto'], ['front', 'Lado de baixo da planta'], ['back', 'Lado de cima da planta'], ['left', 'Lado esquerdo'], ['right', 'Lado direito'], ['above', 'De cima']]} onChange={(v) => v && scene.current?.fit(v as 'corner')} />
        <CheckField label="Móveis" value={view.furniture} onChange={(furniture) => setView({ ...view, furniture })} />
        <CheckField label="Portas abertas" value={view.doorsOpen} onChange={(doorsOpen) => setView({ ...view, doorsOpen })} />
        <CheckField label="Bússola e caminho do sol" tip="N, S, L e O no chão. A linha é o caminho do sol neste dia." value={view.compass} onChange={(compass) => setView({ ...view, compass })} />
        <CheckField label="Luzes à noite" tip="Acende os cômodos que têm lâmpada." value={view.lights} onChange={(lights) => setView({ ...view, lights })} />
      </div>
      <div className="run sunbar">
        <button type="button" className="primary" onClick={() => {
          if (playing) {
            keep(hour);
          }

          setPlaying(!playing);
        }}>{playing ? 'Parar o sol' : 'Passar o dia'}</button>
        <label data-tip="Hora solar: ao meio-dia o sol está no ponto mais alto. O relógio pode diferir em até uma hora.">Hora <input type="range" aria-label="Hora do dia" min={0} max={23.95} step={0.05} value={hour} onChange={(e) => {
          setPlaying(false);
          setHour(Number(e.target.value));
        }} onPointerUp={() => keep(hour)} onKeyUp={() => keep(hour)} onBlur={() => keep(hour)} /> <output>{clock(hour)}</output></label>
        <span className="mono">{altitude > 0 ? `Sol a ${Math.round(altitude)}° de altura, vindo do ${windName(azimuth)}` : 'Noite'}</span>
        <span className="mono">Nasce {clock(rise)}, se põe {clock(set)}</span>
        <span className="hint" role="status">{text}</span>
      </div>
      {error ? <p className="empty">{error}</p> : <div ref={holder} className="stage" data-drop="" />}
    </div>
  );
}
